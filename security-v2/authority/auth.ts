import { publicVault, rewrap, validInitialVault, type VaultRecord, type VaultChange } from "./vault.ts";
import { createCipheriv, createDecipheriv, createHash, createPublicKey, randomBytes, randomUUID, timingSafeEqual, verify } from "node:crypto";
import { ready, server } from "@serenity-kit/opaque";
import type { Sql, TransactionSql } from "postgres";
import { decodeBase64Url } from "../vault.ts";
import { GoogleUnavailable, type GoogleOwnerProof } from "../owner.ts";
import { stagingIdentity, stagingMarker } from "../staging/profile.ts";
import { kdfProfile, productionIdentity, productionMarker } from "./profile.ts";

export type Platform = "web" | "android" | "windows" | "tauri";
export type NativePlatform = Exclude<Platform, "web">;
export type SessionTokens = { access: string; refresh: string };
export class AuthError extends Error {
  readonly status: number;

  constructor(status: number, code: string) {
    super(code);
    this.status = status;
  }
}

type Account = {
  vault?: VaultRecord | null;
  salt: string;
  opaque_record: string | null;
  bootstrap_digest: Buffer | null;
  credential_epoch: number;
  recovery_digest: Buffer | null;
};
type Challenge = { value: string };
type Active = { device: string; authenticated_at: Date; access_expires_at: Date };
const token = () => randomBytes(32).toString("base64url");
const digest = (value: string) => createHash("sha256").update(value, "utf8").digest();
const denied = () => new AuthError(401, "authentication_failed");
const matchingDigest = (stored: Buffer | null, expected: Buffer) => stored !== null && timingSafeEqual(stored, expected);
const trustedPurpose = (platform: Platform, forget: boolean) => `device-key:${platform}:${forget ? "forget" : "resume"}`;

function devicePublicKey(value: string) {
  try {
    fixedSize(value, 91);
    const key = createPublicKey({ key: Buffer.from(value, "base64url"), format: "der", type: "spki" });
    if (key.asymmetricKeyType === "ec" && key.asymmetricKeyDetails?.namedCurve === "prime256v1" &&
        key.export({ format: "der", type: "spki" }).toString("base64url") === value) return key;
  } catch { /* Reject malformed and non-canonical public keys. */ }
  throw new AuthError(400, "invalid_device_key");
}

function verifyDeviceSignature(publicKey: string, message: string, signature: string) {
  if (!/^[A-Za-z0-9_-]+$/u.test(signature) || !verify("sha256", Buffer.from(message, "ascii"),
    { key: devicePublicKey(publicKey), dsaEncoding: message.startsWith("device-key:web:") ? "ieee-p1363" : "der" },
    Buffer.from(signature, "base64url"))) throw denied();
}
const fixedSize = (value: string, bytes: number) => {
  try {
    if (value.length !== Math.ceil(bytes * 4 / 3) || decodeBase64Url(value).length !== bytes) throw denied();
  } catch {
    throw denied();
  }
};

export async function installAccount(sql: Sql | TransactionSql, bootstrap: string, recovery?: string) {
  fixedSize(bootstrap, 32);
  if (recovery) {
    fixedSize(recovery, 32);
    if (recovery === bootstrap) throw denied();
    await sql`insert into life_auth.account(salt, bootstrap_digest, recovery_digest)
      values (${randomBytes(16).toString("base64url")}, ${digest(bootstrap)}, ${digest(recovery)})`;
    return;
  }
  await sql`insert into life_auth.account(salt, bootstrap_digest)
    values (${randomBytes(16).toString("base64url")}, ${digest(bootstrap)}) on conflict do nothing`;
}

export class AuthAuthority {
  private readonly sql: Sql;
  private readonly setup: string;
  private readonly stateKey: Buffer;
  private readonly google?: GoogleOwnerProof;
  private readonly audience?: string;
  private readonly production: boolean;
  private readonly identity: typeof productionIdentity;
  readonly environment: string;
  readonly vaultEnabled: boolean;
  readonly encryptedOnly: boolean;

  constructor(sql: Sql, setup: string, stateKey: Buffer, google?: { audience: string; proof: GoogleOwnerProof },
    profile: "staging" | "production" = "staging", vaultPilot = false, encryptedOnly = false) {
    if (stateKey.length !== 32) throw new Error("Invalid authentication state key");
    this.sql = sql;
    this.setup = setup;
    this.stateKey = stateKey;
    this.google = google?.proof;
    this.audience = google?.audience;
    this.production = profile === "production";
    this.encryptedOnly = this.production && encryptedOnly;
    this.vaultEnabled = this.production && (vaultPilot || encryptedOnly);
    this.identity = this.production ? productionIdentity : stagingIdentity;
    this.environment = this.production ? productionMarker : stagingMarker;
  }

  async status() {
    const account = await this.account();
    return { environment: this.environment, profile: kdfProfile, salt: account.salt, registered: Boolean(account.opaque_record),
      ...(this.vaultEnabled && { vaultEnabled: true }), ...(this.encryptedOnly && { encryptedOnly: true }), googleClientId: this.audience ?? null };
  }

  private async account() {
    const [account] = await this.sql<Account[]>`select * from life_auth.account where singleton`;
    if (!account) throw new AuthError(503, "authority_unavailable");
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
    if (!previous) throw new AuthError(429, "try_again_later");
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
      response = server.createRegistrationResponse({ serverSetup: this.setup, userIdentifier: this.identity.client,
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

  async readVault(platform: Platform, access: string) {
    if (!this.vaultEnabled) throw new AuthError(404, "not_found");
    // Check access after the read so a revoked session cannot see a newer wrapper.
    const account = await this.account();
    await this.access(platform, access);
    return { salt: account.salt, vault: publicVault(account.vault) };
  }

  async importAccount(access: string) {
    if (!this.encryptedOnly) throw new AuthError(404, "not_found");
    const account = await this.account();
    await this.recent(access);
    if (!account.vault) throw new AuthError(409, "vault_required");
    return { accountId: account.vault.accountId };
  }

  async createVault(access: string, challenge: string, proof: string, vault: VaultRecord) {
    if (!this.vaultEnabled) throw new AuthError(404, "not_found");
    if (!validInitialVault(vault)) throw new AuthError(400, "invalid_vault");
    const epoch = await this.verifyLogin("web", challenge, proof);
    await this.sql.begin(async tx => {
      const [current] = await tx<Account[]>`select * from life_auth.account where singleton for update`;
      if (current?.credential_epoch !== epoch) throw denied();
      await this.recent(access, tx);
      if (current.vault) throw new AuthError(409, "vault_exists");
      await tx`update life_auth.account set vault = ${tx.json(vault)} where singleton`;
    });
  }

  async replacementStart(request: string, authorization: { recovery: string } |
    { access: string; challenge: string; proof: string }) {
    if (!this.production) throw new AuthError(404, "not_found");
    await ready;
    await this.limit("credential-replacement", 8);
    fixedSize(request, 32);
    const account = await this.account();
    if (!account.opaque_record) throw denied();
    let approval: { session: string; device: string } | undefined;
    let recoveryDigest: string | undefined;
    if ("recovery" in authorization) {
      fixedSize(authorization.recovery, 32);
      const hash = digest(authorization.recovery);
      if (!matchingDigest(account.recovery_digest, hash)) throw denied();
      recoveryDigest = hash.toString("hex");
    } else {
      const active = await this.recent(authorization.access);
      const epoch = await this.verifyLogin("web", authorization.challenge, authorization.proof);
      if (epoch !== account.credential_epoch) throw denied();
      approval = { session: digest(authorization.access).toString("hex"), device: active.device };
    }
    let response: string;
    try {
      response = server.createRegistrationResponse({ serverSetup: this.setup, userIdentifier: this.identity.client,
        registrationRequest: request }).registrationResponse;
    } catch {
      throw denied();
    }
    const challenge = await this.challenge("replace:web", JSON.stringify({
      epoch: account.credential_epoch, approval, recoveryDigest, vaultRevision: account.vault?.revision ?? 0,
    }), 180);
    return { challenge, response, ...(this.vaultEnabled && { vault: publicVault(account.vault) }) };
  }

  async replacementFinish(id: string, record: string, nextRecovery?: string, change?: VaultChange) {
    if (!this.production) throw new AuthError(404, "not_found");
    fixedSize(record, 192);
    const pending = JSON.parse(await this.consume(id, "replace:web"));
    let newDigest: Buffer | undefined;
    if (pending.recoveryDigest) {
      fixedSize(nextRecovery ?? "", 32);
      newDigest = digest(nextRecovery!);
      if (newDigest.toString("hex") === pending.recoveryDigest) throw denied();
    } else if (nextRecovery) {
      throw new AuthError(400, "invalid_request");
    }
    await this.sql.begin(async tx => {
      const [current] = await tx<Account[]>`select * from life_auth.account where singleton for update`;
      if (current?.credential_epoch !== pending.epoch) throw denied();
      if (pending.approval) await this.approvingSession(tx, pending.approval);
      if (pending.recoveryDigest && !matchingDigest(current.recovery_digest, Buffer.from(pending.recoveryDigest, "hex"))) throw denied();
      if ((current.vault?.revision ?? 0) !== (pending.vaultRevision ?? 0)) throw denied();
      if (current.vault) {
        if (!this.vaultEnabled || !change) throw new AuthError(409, "vault_rewrap_required");
        const next = rewrap(current.vault, change);
        if (!next) throw denied();
        await tx`update life_auth.account set vault = ${tx.json(next)} where singleton`;
      } else if (change) throw new AuthError(400, "invalid_vault");
      await tx`update life_auth.account set opaque_record = ${record}, credential_epoch = credential_epoch + 1,
        recovery_digest = coalesce(${newDigest ?? null}, recovery_digest) where singleton`;
      await tx`delete from life_auth.device`;
      await tx`delete from life_auth.challenge`;
    });
  }

  async loginStart(platform: Platform, request: string) {
    await ready;
    await this.limit("login", 20);
    fixedSize(request, 96);
    const account = await this.account();
    let result;
    try {
      result = server.startLogin({ serverSetup: this.setup, registrationRecord: account.opaque_record,
        startLoginRequest: request, userIdentifier: this.identity.client, identifiers: this.identity });
    } catch {
      throw denied();
    }
    const challenge = await this.challenge(`login:${platform}`, JSON.stringify({
      state: result.serverLoginState, epoch: account.credential_epoch ?? 0,
    }), 120);
    return { challenge, response: result.loginResponse };
  }

  private async verifyLogin(platform: Platform, id: string, proof: string) {
    const stored = await this.consume(id, `login:${platform}`);
    const { state, epoch } = stored.startsWith("{") ? JSON.parse(stored) : { state: stored, epoch: 0 };
    fixedSize(proof, 64);
    try {
      server.finishLogin({ serverLoginState: state, finishLoginRequest: proof, identifiers: this.identity });
    } catch {
      throw denied();
    }
    return Number(epoch);
  }

  async loginFinish(platform: Platform, id: string, proof: string, googleGrant?: string, deviceGrant?: string,
    browser?: { publicKey: string; signature: string }) {
    // Browser enrollment always requires a fresh OPAQUE login. Neither an
    // access cookie nor a rotating refresh cookie can register another key.
    if (browser) {
      if (!this.production || platform !== "web") throw denied();
      verifyDeviceSignature(browser.publicKey, `device-key:web:login:${id}`, browser.signature);
    }
    const epoch = await this.verifyLogin(platform, id, proof);
    const googleProof = platform === "android" && googleGrant ? await this.consume(googleGrant, "google-grant") : null;
    const google = googleProof && this.production ? JSON.parse(googleProof) : null;
    const subject = google?.subject ?? googleProof;
    if (platform === "android" && !subject) throw denied();
    const approval = this.production && platform !== "web"
      ? JSON.parse(await this.consume(deviceGrant ?? "", `device-grant:${platform}`))
      : null;
    const credentials = { access: token(), refresh: token() };
    await this.sql.begin(async tx => {
      if (this.production) {
        const [current] = await tx`select credential_epoch from life_auth.account where singleton for share`;
        if (current?.credential_epoch !== epoch) throw denied();
        if (approval) await this.approvingSession(tx, approval);
      }
      const device = randomUUID();
      if (browser) {
        // Reauthentication in the management portal must keep the existing
        // workspace binding. A new key gets a new, separately revocable ID.
        const [trusted] = await tx`select id from life_auth.device where platform = 'web'
          and trusted_key = ${browser.publicKey} for update`;
        if (trusted) {
          const [updated] = await tx`update life_auth.session set access_digest = ${digest(credentials.access)},
            refresh_digest = ${digest(credentials.refresh)}, authenticated_at = clock_timestamp(),
            access_expires_at = clock_timestamp() + interval '15 minutes',
            refresh_expires_at = clock_timestamp() + interval '7 days'
            where device = ${trusted.id} returning device`;
          if (!updated) throw denied();
          return;
        } else {
          await tx`insert into life_auth.device(id, platform, trusted_key) values (${device}, 'web', ${browser.publicKey})`;
        }
      }
      if (subject) {
        const [owner] = this.production
          ? await tx`select subject from life_auth.owner where subject = ${subject} and generation = ${google.generation} for key share`
          : await tx`select subject from life_auth.owner where subject = ${subject} for key share`;
        if (!owner) throw denied();
      }
      if (!browser) await tx`insert into life_auth.device(id, platform, subject, owner_expires_at)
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
      select s.device, s.authenticated_at, least(s.access_expires_at, d.owner_expires_at) as access_expires_at
        from life_auth.session s join life_auth.device d on d.id = s.device
       where s.access_digest = ${digest(access)} and d.platform = ${platform}
         and s.access_expires_at > clock_timestamp()
         and s.refresh_expires_at > clock_timestamp()
         and (d.owner_expires_at is null or d.owner_expires_at > clock_timestamp())`;
    if (!session) throw denied();
    return session;
  }

  async refresh(platform: Platform, refresh: string) {
    fixedSize(refresh, 32);
    const credentials = { access: token(), refresh: token() };
    const previous = digest(refresh);
    const rotated = await this.sql.begin(async tx => {
      const [row] = await tx`
      update life_auth.session s set access_digest = ${digest(credentials.access)}, refresh_digest = ${digest(credentials.refresh)},
         access_expires_at = least(clock_timestamp() + interval '15 minutes', s.refresh_expires_at)
      from life_auth.device d where d.id = s.device and d.platform = ${platform}
        and s.refresh_digest = ${previous} and s.refresh_expires_at > clock_timestamp()
        and (d.owner_expires_at is null or d.owner_expires_at > clock_timestamp())
      returning s.device`;
      if (!this.production) return row ? "rotated" : "denied";
      if (row) {
        await tx`insert into life_auth.used_refresh(digest, device) values (${previous}, ${row.device})`;
        return "rotated";
      }
      await tx`delete from life_auth.session s using life_auth.used_refresh r, life_auth.device d
        where r.digest = ${previous} and r.device = s.device and d.id = s.device and d.platform = ${platform}`;
      if (platform === "android") {
        const [ownerExpired] = await tx`select s.device from life_auth.session s join life_auth.device d on d.id = s.device
          where d.platform = 'android' and s.refresh_digest = ${previous} and s.refresh_expires_at > clock_timestamp()
            and d.owner_expires_at <= clock_timestamp()`;
        if (ownerExpired) return "google_required";
      }
      return "denied";
    });
    if (rotated === "google_required") throw new AuthError(403, "google_reverification_required");
    if (rotated !== "rotated") throw denied();
    return credentials;
  }

  private checkTrustedPlatform(platform: Platform) {
    if (!this.production || !["android", "windows", "tauri", "web"].includes(platform)) throw new AuthError(404, "not_found");
  }

  async trustDevice(platform: Platform, refresh: string, publicKey: string, signature: string) {
    this.checkTrustedPlatform(platform);
    if (platform === "web") throw denied();
    fixedSize(refresh, 32);
    verifyDeviceSignature(publicKey, `device-key:${platform}:trust:${refresh}`, signature);
    const previous = digest(refresh);
    await this.sql.begin(async tx => {
      // Serialize enrollment with device, owner and account revocation.
      await tx`select singleton from life_auth.account where singleton for share`;
      const [session] = await tx`select s.device from life_auth.session s join life_auth.device d on d.id = s.device
        where d.platform = ${platform} and d.trusted_key is null and s.refresh_digest = ${previous}
          and s.refresh_expires_at > clock_timestamp()
          and (d.platform <> 'android' or exists (select 1 from life_auth.owner o where o.subject = d.subject))
        for update of s`;
      if (!session) throw denied();
      await tx`update life_auth.device set trusted_key = ${publicKey},
        owner_expires_at = case when platform = 'android' then 'infinity'::timestamptz end
        where id = ${session.device}`;
      // Retire the entire bearer refresh family. Only signed challenges can renew this device.
      await tx`delete from life_auth.used_refresh where device = ${session.device}`;
      await tx`update life_auth.session set refresh_digest = ${digest(token())}
        where device = ${session.device}`;
    });
  }

  async trustedChallenge(platform: Platform, publicKey: string, forget: boolean) {
    this.checkTrustedPlatform(platform);
    devicePublicKey(publicKey);
    const [device] = await this.sql`select d.id from life_auth.device d join life_auth.session s on s.device = d.id
      where d.trusted_key = ${publicKey} and d.platform = ${platform}`;
    if (!device) throw new AuthError(404, "device_not_trusted");
    await this.limit(`device-key:${device.id}`, 20);
    const purpose = trustedPurpose(platform, forget);
    return { challenge: await this.challenge(purpose, JSON.stringify({ device: device.id, publicKey }), 60) };
  }

  async trustedFinish(platform: Platform, challenge: string, signature: string, forget: boolean) {
    this.checkTrustedPlatform(platform);
    const purpose = trustedPurpose(platform, forget);
    const { device, publicKey } = JSON.parse(await this.consume(challenge, purpose));
    verifyDeviceSignature(publicKey, `${purpose}:${challenge}`, signature);
    if (forget) {
      await this.sql`delete from life_auth.device where id = ${device} and platform = ${platform} and trusted_key = ${publicKey}`;
      return { ok: true };
    }
    const access = token();
    const [session] = await this.sql`update life_auth.session s
      set access_digest = ${digest(access)}, access_expires_at = clock_timestamp() + interval '15 minutes',
        refresh_expires_at = clock_timestamp() + interval '7 days'
      from life_auth.device d where d.id = s.device and d.id = ${device} and d.platform = ${platform} and d.trusted_key = ${publicKey}
      returning s.device`;
    if (!session) throw new AuthError(404, "device_not_trusted");
    return { access };
  }

  async renewGoogle(refresh: string, grant: string) {
    if (!this.production) throw new AuthError(404, "not_found");
    fixedSize(refresh, 32);
    const proof: { subject: string; generation: string } = JSON.parse(await this.consume(grant, "google-grant"));
    const previous = digest(refresh);
    const credentials = { access: token(), refresh: token() };
    await this.sql.begin(async tx => {
      await tx`select singleton from life_auth.account where singleton for share`;
      const [owner] = await tx`select subject from life_auth.owner where subject = ${proof.subject}
        and generation = ${proof.generation} for key share`;
      if (!owner) throw denied();
      const [session] = await tx`update life_auth.session s
        set access_digest = ${digest(credentials.access)}, refresh_digest = ${digest(credentials.refresh)},
          access_expires_at = least(clock_timestamp() + interval '15 minutes', s.refresh_expires_at)
        from life_auth.device d where d.id = s.device and d.platform = 'android' and d.subject = ${proof.subject}
          and s.refresh_digest = ${previous} and s.refresh_expires_at > clock_timestamp() returning s.device`;
      if (!session) throw denied();
      await tx`update life_auth.device set owner_expires_at = clock_timestamp() + interval '1 day' where id = ${session.device}`;
      await tx`insert into life_auth.used_refresh(digest, device) values (${previous}, ${session.device})`;
    });
    return credentials;
  }

  async logout(platform: Platform, access: string, refresh: string) {
    await this.sql`delete from life_auth.device d using life_auth.session s
      where d.id = s.device and d.platform = ${platform}
        and (s.access_digest = ${digest(access)} or s.refresh_digest = ${digest(refresh)})`;
  }

  private async recent(access: string, sql: Sql | TransactionSql = this.sql) {
    fixedSize(access, 32);
    const [active] = await sql<(Active & { recent: boolean })[]>`
      select s.device, s.authenticated_at, s.access_expires_at, s.authenticated_at > clock_timestamp() - interval '5 minutes' as recent
        from life_auth.session s join life_auth.device d on d.id = s.device
        where s.access_digest = ${digest(access)} and d.platform = 'web'
          and s.access_expires_at > clock_timestamp() and s.refresh_expires_at > clock_timestamp()
        for update of s`;
    if (!active) throw denied();
    if (!active.recent) throw new AuthError(403, "reauthentication_required");
    return active;
  }

  private async approvingSession(tx: TransactionSql, approval: { session: string; device: string }) {
    const [row] = await tx`select s.device from life_auth.session s join life_auth.device d on d.id = s.device
      where s.device = ${approval.device} and s.access_digest = ${Buffer.from(approval.session, "hex")}
        and d.platform = 'web' and s.authenticated_at > clock_timestamp() - interval '5 minutes'
        and s.access_expires_at > clock_timestamp() and s.refresh_expires_at > clock_timestamp()
      for update of s`;
    if (!row) throw denied();
  }

  async approveDevice(access: string, platform: NativePlatform) {
    if (!this.production) throw new AuthError(404, "not_found");
    await this.limit("device-approval", 12);
    const active = await this.recent(access);
    return this.challenge(`device-grant:${platform}`, JSON.stringify({
      session: digest(access).toString("hex"), device: active.device,
    }), 300);
  }

  async issueSmsMachine(access: string, label: string) {
    if (this.encryptedOnly) throw new AuthError(404, "not_found");
    if (!this.production) throw new AuthError(404, "not_found");
    if (!label || label.length > 48 || label.trim() !== label) throw new AuthError(400, "invalid_request");
    await this.limit("machine-issue", 8);
    const credential = token();
    await this.sql.begin(async tx => {
      await this.recent(access, tx);
      await tx`insert into life_auth.machine(digest, scope, label, expires_at)
        values (${digest(credential)}, 'sms:ingest', ${label}, clock_timestamp() + interval '90 days')`;
    });
    return { credential };
  }

  async smsMachines(access: string) {
    if (!this.production) throw new AuthError(404, "not_found");
    await this.recent(access);
    return this.sql`select id, label, expires_at from life_auth.machine order by expires_at desc`;
  }

  async revokeMachine(access: string, id: string) {
    if (!this.production) throw new AuthError(404, "not_found");
    if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u.test(id)) throw new AuthError(400, "invalid_request");
    await this.sql.begin(async tx => {
      await this.recent(access, tx);
      await tx`delete from life_auth.machine where id = ${id}`;
    });
  }

  async devices(access: string) {
    const active = await this.access("web", access);
    // A device row can outlive its session. A trusted key, in turn, can resume
    // after the refresh window. Older authority schemas don't have trusted_key.
    return this.sql`with roster as (
      select d.id, d.platform, d.enrolled_at, d.id = ${active.device} as current,
        s.device is not null and (to_jsonb(d)->>'trusted_key') is not null as trusted,
        s.refresh_expires_at, d.owner_expires_at, s.authenticated_at,
        least(s.access_expires_at, s.refresh_expires_at, d.owner_expires_at) as deadline,
        statement_timestamp() as server_time
      from life_auth.device d left join life_auth.session s on s.device = d.id
    )
    select id, platform, enrolled_at, current, trusted, server_time,
      case
        when refresh_expires_at is null then 'expired'
        when deadline > server_time then 'active'
        when trusted then 'idle'
        when refresh_expires_at <= server_time then 'expired'
        when owner_expires_at <= server_time then 'verify'
        else 'idle'
      end as state,
      case when refresh_expires_at is not null and deadline > server_time then deadline end as access_until,
      case when current then authenticated_at + interval '5 minutes' end as manage_until
    from roster order by current desc, enrolled_at desc`;
  }

  async revokeDevice(access: string, device: string) {
    if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u.test(device)) throw new AuthError(400, "invalid_request");
    await this.sql.begin(async tx => {
      await tx`select singleton from life_auth.account where singleton for update`;
      await this.recent(access, tx);
      await tx`delete from life_auth.device where id = ${device}`;
    });
  }

  async owners(access: string) {
    await this.recent(access);
    return this.sql`select subject, label, enrolled_at from life_auth.owner order by enrolled_at`;
  }

  async revokeOwner(access: string, subject: string) {
    await this.sql.begin(async tx => {
      await tx`select singleton from life_auth.account where singleton for update`;
      await this.recent(access, tx);
      await tx`delete from life_auth.owner where subject = ${subject}`;
    });
  }

  async pair(access: string, email: string, label: string) {
    if (!this.google) throw new AuthError(503, "google_not_configured");
    const active = await this.recent(access);
    await this.limit("pair", 8);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(email) || label.trim() !== label || !label) {
      throw new AuthError(400, "invalid_enrollment");
    }
    return this.challenge("google-pair", JSON.stringify({ email, label, session: digest(access).toString("hex"),
      device: active.device }), 300);
  }

  async googleStart(pairingCode?: string) {
    if (!this.google) throw new AuthError(503, "google_not_configured");
    await this.limit("google", 20);
    const pairing = pairingCode ? await this.consume(pairingCode, "google-pair") : "";
    const nonce = await this.challenge("google-nonce", pairing, 180);
    return { nonce, clientId: this.audience };
  }

  async googleFinish(nonce: string, idToken: string) {
    if (!this.google) throw new AuthError(503, "google_not_configured");
    const pending = await this.consume(nonce, "google-nonce");
    let proof;
    try {
      proof = await this.google.prove(idToken, nonce, Date.now());
    } catch (error) {
      if (error instanceof GoogleUnavailable) throw new AuthError(503, "google_unavailable");
      throw new AuthError(401, "google_verification_failed");
    }
    if (pending) {
      const { email, label, session, device } = JSON.parse(pending);
      if (!proof.verifiedEmail || proof.verifiedEmail.toLowerCase() !== String(email).toLowerCase()) {
        throw new AuthError(403, "google_identity_mismatch");
      }
      await this.sql.begin(async tx => {
        await tx`select singleton from life_auth.account where singleton for update`;
        await this.approvingSession(tx, { session, device });
        if (this.production) {
          const [roster] = await tx`select count(*)::int as entries,
            coalesce(bool_or(subject = ${proof.subject}), false) as enrolled from life_auth.owner`;
          if (roster.entries >= 3 && !roster.enrolled) throw new AuthError(403, "owner_limit_reached");
        }
        await tx`insert into life_auth.owner(subject, label) values (${proof.subject}, ${label})
          on conflict (subject) do update set label = excluded.label`;
      });
    }
    const [owner] = this.production
      ? await this.sql`select subject, generation from life_auth.owner where subject = ${proof.subject}`
      : await this.sql`select subject from life_auth.owner where subject = ${proof.subject}`;
    if (!owner) throw new AuthError(403, "google_account_not_enrolled");
    return { grant: await this.challenge("google-grant", this.production ? JSON.stringify(owner) : proof.subject, 180) };
  }
}
