import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { ready, server } from "@serenity-kit/opaque";
import type { Sql } from "postgres";
import { decodeBase64Url } from "../vault.ts";
import type { GoogleOwnerProof } from "../owner.ts";
import { kdfProfile, stagingIdentity, stagingMarker } from "./profile.ts";

export type Platform = "web" | "android" | "windows";
export type SessionTokens = { access: string; refresh: string };
export class StageError extends Error {
  readonly status: number;

  constructor(status: number, code: string) {
    super(code);
    this.status = status;
  }
}

type Account = { salt: string; opaque_record: string | null; bootstrap_digest: Buffer | null };
type Challenge = { value: string };
type Active = { device: string; authenticated_at: Date };
const token = () => randomBytes(32).toString("base64url");
const digest = (value: string) => createHash("sha256").update(value, "utf8").digest();
const denied = () => new StageError(401, "authentication_failed");
const fixedSize = (value: string, bytes: number) => {
  try {
    if (value.length !== Math.ceil(bytes * 4 / 3) || decodeBase64Url(value).length !== bytes) throw denied();
  } catch {
    throw denied();
  }
};

export async function installAccount(sql: Sql, bootstrap: string) {
  fixedSize(bootstrap, 32);
  await sql`insert into life_auth.account(salt, bootstrap_digest)
    values (${randomBytes(16).toString("base64url")}, ${digest(bootstrap)}) on conflict do nothing`;
}

export class StagingAuth {
  private readonly sql: Sql;
  private readonly setup: string;
  private readonly stateKey: Buffer;
  private readonly google?: GoogleOwnerProof;
  private readonly audience?: string;

  constructor(sql: Sql, setup: string, stateKey: Buffer, google?: { audience: string; proof: GoogleOwnerProof }) {
    if (stateKey.length !== 32) throw new Error("Invalid staging authentication state key");
    this.sql = sql;
    this.setup = setup;
    this.stateKey = stateKey;
    this.google = google?.proof;
    this.audience = google?.audience;
  }

  async status() {
    const account = await this.account();
    return { environment: stagingMarker, profile: kdfProfile, salt: account.salt, registered: Boolean(account.opaque_record),
      googleClientId: this.audience ?? null };
  }

  private async account() {
    const [account] = await this.sql<Account[]>`select * from life_auth.account where singleton`;
    if (!account) throw new StageError(503, "staging_unavailable");
    return account;
  }

  async limit(bucket: string, count: number) {
    const [previous] = await this.sql<{ uses: number }[]>`
      insert into life_auth.rate_limit(bucket, started_at, uses) values (${bucket}, clock_timestamp(), 1)
      on conflict (bucket) do update set
        started_at = case when rate_limit.started_at <= clock_timestamp() - interval '1 minute' then clock_timestamp() else rate_limit.started_at end,
        uses = case when rate_limit.started_at <= clock_timestamp() - interval '1 minute' then 1 else rate_limit.uses + 1 end
      where rate_limit.uses < ${count} or rate_limit.started_at <= clock_timestamp() - interval '1 minute'
      returning uses`;
    if (!previous) throw new StageError(429, "try_again_later");
  }

  private async challenge(purpose: string, value: string, seconds: number) {
    const id = token();
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.stateKey, iv);
    const hash = digest(id);
    cipher.setAAD(Buffer.concat([hash, Buffer.from(purpose)]));
    const state = Buffer.concat([iv, cipher.update(value, "utf8"), cipher.final(), cipher.getAuthTag()]).toString("base64url");
    await this.sql.begin(async tx => {
      await tx`delete from life_auth.challenge where expires_at <= clock_timestamp()`;
      await tx`insert into life_auth.challenge(digest, purpose, state, expires_at)
        values (${hash}, ${purpose}, ${state}, clock_timestamp() + make_interval(secs => ${seconds}))`;
    });
    return id;
  }

  private async consume(id: string, purpose: string) {
    fixedSize(id, 32);
    const hash = digest(id);
    const [row] = await this.sql<Challenge[]>`
      delete from life_auth.challenge where digest = ${hash} and purpose = ${purpose}
        and expires_at > clock_timestamp() returning state as value`;
    if (!row) throw denied();
    const state = Buffer.from(row.value, "base64url");
    const cipher = createDecipheriv("aes-256-gcm", this.stateKey, state.subarray(0, 12));
    cipher.setAAD(Buffer.concat([hash, Buffer.from(purpose)]));
    cipher.setAuthTag(state.subarray(-16));
    return Buffer.concat([cipher.update(state.subarray(12, -16)), cipher.final()]).toString("utf8");
  }

  async registerStart(bootstrap: string, request: string) {
    await ready;
    await this.limit("bootstrap", 8);
    fixedSize(bootstrap, 32);
    fixedSize(request, 32);
    const { bootstrap_digest } = await this.account();
    const hash = digest(bootstrap);
    if (!bootstrap_digest || !timingSafeEqual(bootstrap_digest, hash)) throw denied();
    let response: string;
    try {
      response = server.createRegistrationResponse({ serverSetup: this.setup, userIdentifier: stagingIdentity.client,
        registrationRequest: request }).registrationResponse;
    } catch {
      throw denied();
    }
    const challenge = await this.challenge("register:web", hash.toString("hex"), 180);
    return { challenge, response };
  }

  async registerFinish(id: string, record: string) {
    fixedSize(record, 192);
    const hash = Buffer.from(await this.consume(id, "register:web"), "hex");
    const [result] = await this.sql`
      update life_auth.account set opaque_record = ${record}, bootstrap_digest = null
        where singleton and bootstrap_digest = ${hash} and opaque_record is null returning singleton`;
    if (!result) throw denied();
  }

  async loginStart(platform: Platform, request: string) {
    await ready;
    await this.limit("login", 20);
    fixedSize(request, 96);
    const account = await this.account();
    let result;
    try {
      result = server.startLogin({ serverSetup: this.setup, registrationRecord: account.opaque_record,
        startLoginRequest: request, userIdentifier: stagingIdentity.client, identifiers: stagingIdentity });
    } catch {
      throw denied();
    }
    const challenge = await this.challenge(`login:${platform}`, result.serverLoginState, 120);
    return { challenge, response: result.loginResponse };
  }

  async loginFinish(platform: Platform, id: string, proof: string, googleGrant?: string) {
    const state = await this.consume(id, `login:${platform}`);
    fixedSize(proof, 64);
    try {
      server.finishLogin({ serverLoginState: state, finishLoginRequest: proof, identifiers: stagingIdentity });
    } catch {
      throw denied();
    }
    const subject = platform === "android" && googleGrant ? await this.consume(googleGrant, "google-grant") : null;
    if (platform === "android" && !subject) throw denied();
    const credentials = { access: token(), refresh: token() };
    await this.sql.begin(async tx => {
      const device = randomUUID();
      if (subject) {
        const [owner] = await tx`select subject from life_auth.owner where subject = ${subject} for key share`;
        if (!owner) throw denied();
      }
      await tx`insert into life_auth.device(id, platform, subject, owner_expires_at)
        values (${device}, ${platform}, ${subject},
          case when ${platform} = 'android' then clock_timestamp() + interval '1 day' end)`;
      await tx`insert into life_auth.session(device, access_digest, refresh_digest, access_expires_at, refresh_expires_at)
        values (${device}, ${digest(credentials.access)}, ${digest(credentials.refresh)},
          clock_timestamp() + interval '15 minutes', clock_timestamp() + interval '7 days')`;
    });
    return credentials;
  }

  async access(platform: Platform, access: string): Promise<Active> {
    fixedSize(access, 32);
    const [session] = await this.sql<Active[]>`
      select s.device, s.authenticated_at from life_auth.session s join life_auth.device d on d.id = s.device
       where s.access_digest = ${digest(access)} and d.platform = ${platform}
         and s.access_expires_at > clock_timestamp()
         and (d.owner_expires_at is null or d.owner_expires_at > clock_timestamp())`;
    if (!session) throw denied();
    return session;
  }

  async refresh(platform: Platform, refresh: string) {
    fixedSize(refresh, 32);
    const credentials = { access: token(), refresh: token() };
    const [row] = await this.sql`
      update life_auth.session s set access_digest = ${digest(credentials.access)}, refresh_digest = ${digest(credentials.refresh)},
         access_expires_at = least(clock_timestamp() + interval '15 minutes', s.refresh_expires_at)
      from life_auth.device d where d.id = s.device and d.platform = ${platform}
        and s.refresh_digest = ${digest(refresh)} and s.refresh_expires_at > clock_timestamp()
        and (d.owner_expires_at is null or d.owner_expires_at > clock_timestamp())
      returning s.device`;
    if (!row) throw denied();
    return credentials;
  }

  async logout(platform: Platform, access: string, refresh: string) {
    await this.sql`delete from life_auth.device d using life_auth.session s
      where d.id = s.device and d.platform = ${platform}
        and (s.access_digest = ${digest(access)} or s.refresh_digest = ${digest(refresh)})`;
  }

  private async recent(access: string) {
    const active = await this.access("web", access);
    if (Date.now() - active.authenticated_at.getTime() > 5 * 60_000) throw new StageError(403, "reauthentication_required");
    return active;
  }

  async devices(access: string) {
    const active = await this.access("web", access);
    return this.sql`select id, platform, enrolled_at, id = ${active.device} as current from life_auth.device
      order by enrolled_at desc`;
  }

  async revokeDevice(access: string, device: string) {
    await this.recent(access);
    if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u.test(device)) throw new StageError(400, "invalid_request");
    await this.sql`delete from life_auth.device where id = ${device}`;
  }

  async owners(access: string) {
    await this.recent(access);
    return this.sql`select subject, label, enrolled_at from life_auth.owner order by enrolled_at`;
  }

  async revokeOwner(access: string, subject: string) {
    await this.recent(access);
    await this.sql`delete from life_auth.owner where subject = ${subject}`;
  }

  async pair(access: string, email: string, label: string) {
    if (!this.google) throw new StageError(503, "google_not_configured");
    const active = await this.recent(access);
    await this.limit("pair", 8);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(email) || label.trim() !== label || !label) {
      throw new StageError(400, "invalid_enrollment");
    }
    return this.challenge("google-pair", JSON.stringify({ email, label, session: digest(access).toString("hex"),
      device: active.device }), 300);
  }

  async googleStart(pairingCode?: string) {
    if (!this.google) throw new StageError(503, "google_not_configured");
    await this.limit("google", 20);
    const pairing = pairingCode ? await this.consume(pairingCode, "google-pair") : "";
    const nonce = await this.challenge("google-nonce", pairing, 180);
    return { nonce, clientId: this.audience };
  }

  async googleFinish(nonce: string, idToken: string) {
    if (!this.google) throw new StageError(503, "google_not_configured");
    const pending = await this.consume(nonce, "google-nonce");
    let proof;
    try {
      proof = await this.google.prove(idToken, nonce, Date.now());
    } catch {
      throw new StageError(401, "google_verification_failed");
    }
    if (pending) {
      const { email, label, session, device } = JSON.parse(pending);
      if (!proof.verifiedEmail || proof.verifiedEmail.toLowerCase() !== String(email).toLowerCase()) {
        throw new StageError(403, "google_identity_mismatch");
      }
      const [authorized] = await this.sql`
        insert into life_auth.owner(subject, label)
        select ${proof.subject}, ${label} from life_auth.session
        where device = ${device} and access_digest = ${Buffer.from(session, "hex")}
          and authenticated_at > clock_timestamp() - interval '5 minutes' and access_expires_at > clock_timestamp()
        on conflict (subject) do update set label = excluded.label returning subject`;
      if (!authorized) throw denied();
    }
    const [owner] = await this.sql`select subject from life_auth.owner where subject = ${proof.subject}`;
    if (!owner) throw new StageError(403, "google_account_not_enrolled");
    return { grant: await this.challenge("google-grant", proof.subject, 180) };
  }
}
