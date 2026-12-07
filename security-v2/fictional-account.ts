import { createHash, randomBytes } from "node:crypto";
import { ready, server } from "@serenity-kit/opaque";
import { identifiers } from "./pake-client.ts";
import { decodeBase64Url, parseEnvelope } from "./vault.ts";
import type { GoogleOwnerProof } from "./owner.ts";

const minute = 60_000;
const hour = 60 * minute;
const token = () => randomBytes(32).toString("base64url");
const hash = (value: string) => createHash("sha256").update(value).digest("base64url");

type Device = { id: string; platform: "web" | "android" | "windows"; subject?: string; ownerUntil?: number };
type Session = { device: Device; accessUntil: number; refreshUntil: number; authenticatedAt: number };
type Credentials = { access: string; refresh: string };
type StoredBalance = { revision: number; ciphertext: string };
type Pending<T> = { until: number; value: T };
type Credential = { revision: number; salt: string; record: string; wrapper: string };
type PasswordChange = { session: string; baseRevision: number; salt: string; started: boolean };
const newSalt = () => randomBytes(16).toString("base64url");

function validateCredential(record: string, wrapper: string) {
  if (decodeBase64Url(record).length !== 192 || parseEnvelope(wrapper).ciphertext.length !== 48) {
    throw new Error("Invalid registration");
  }
}

/**
 * Component test harness. State is single-process, in memory and fictional.
 * Production requires transactional persistence and an HTTP authorization layer.
 */
export class FictionalAccount {
  private readonly initialSalt = newSalt();
  private readonly setup: string;
  private readonly now: () => number;
  private readonly ownerProof: GoogleOwnerProof;
  private bootstrap: { digest: string; expiresAt: number; started: boolean } | null;
  private credential: Credential | null = null;
  private balance: StoredBalance | null = null;
  private readonly balanceIvs = new Set<string>();
  private readonly registeredSubjects = new Set<string>();
  private readonly devices = new Map<string, Device>();
  private readonly loginChallenges = new Map<string, Pending<string>>();
  private readonly passwordChanges = new Map<string, Pending<PasswordChange>>();
  private readonly googleChallenges = new Map<string, Pending<string | null>>();
  private readonly googleGrants = new Map<string, Pending<string>>();
  private readonly sessions = new Map<string, { access: string; refresh: string; session: Session }>();
  private attempts: number[] = [];

  private constructor(setup: string, ownerProof: GoogleOwnerProof, bootstrapToken: string, now: () => number) {
    this.setup = setup;
    this.ownerProof = ownerProof;
    this.now = now;
    this.bootstrap = { digest: hash(bootstrapToken), expiresAt: now() + 5 * minute, started: false };
  }

  static async create(ownerProof: GoogleOwnerProof, now = Date.now) {
    await ready;
    const bootstrapToken = token();
    return { account: new FictionalAccount(server.createSetup(), ownerProof, bootstrapToken, now), bootstrapToken };
  }

  get salt() {
    return this.credential?.salt ?? this.initialSalt;
  }

  private checkBootstrap(value: string) {
    if (!this.bootstrap || this.bootstrap.digest !== hash(value) || this.bootstrap.expiresAt <= this.now()) {
      throw new Error("Bootstrap denied");
    }
    return this.bootstrap;
  }

  startRegistration(bootstrapToken: string, registrationRequest: string) {
    const bootstrap = this.checkBootstrap(bootstrapToken);
    const { registrationResponse } = server.createRegistrationResponse({
      serverSetup: this.setup, userIdentifier: identifiers.client, registrationRequest,
    });
    bootstrap.started = true;
    return registrationResponse;
  }

  finishRegistration(bootstrapToken: string, record: string, wrapper: string) {
    if (!this.checkBootstrap(bootstrapToken).started) throw new Error("Invalid registration");
    validateCredential(record, wrapper);
    this.credential = { revision: 1, salt: this.initialSalt, record, wrapper };
    this.bootstrap = null;
  }

  beginPasswordChange(access: string) {
    this.requireRecentLogin(access);
    const baseRevision = this.credential!.revision;
    const salt = newSalt();
    const id = this.putPending(this.passwordChanges, { session: hash(access), baseRevision, salt, started: false }, 2 * minute);
    return { id, salt, revision: baseRevision + 1 };
  }

  startPasswordChangeRegistration(access: string, id: string, registrationRequest: string) {
    this.requireRecentLogin(access);
    const pending = this.passwordChanges.get(hash(id));
    if (!pending || pending.until <= this.now() || pending.value.session !== hash(access)) {
      throw new Error("Invalid password change");
    }
    const { registrationResponse } = server.createRegistrationResponse({
      serverSetup: this.setup, userIdentifier: identifiers.client, registrationRequest,
    });
    pending.value.started = true;
    return registrationResponse;
  }

  finishPasswordChange(access: string, id: string, record: string, wrapper: string) {
    this.requireRecentLogin(access);
    const change = this.takePending(this.passwordChanges, id);
    if (!change.started || change.session !== hash(access) || change.baseRevision !== this.credential!.revision) {
      throw new Error("Invalid password change");
    }
    validateCredential(record, wrapper);
    // The lab keeps this transition synchronous. The production adapter must use one database transaction.
    this.credential = { revision: change.baseRevision + 1, salt: change.salt, record, wrapper };
    this.loginChallenges.clear();
    this.sessions.clear();
    this.passwordChanges.clear();
  }

  startLogin(startLoginRequest: string) {
    const now = this.now();
    this.attempts = this.attempts.filter(time => time > now - minute);
    if (this.attempts.length >= 10) throw new Error("Try again later");
    this.attempts.push(now);
    const { loginResponse, serverLoginState } = server.startLogin({
      serverSetup: this.setup, registrationRecord: this.credential?.record, startLoginRequest,
      userIdentifier: identifiers.client, identifiers,
    });
    const challenge = this.putPending(this.loginChallenges, serverLoginState, 2 * minute);
    return { challenge, loginResponse };
  }

  finishLogin(challenge: string, finishLoginRequest: string, platform: Device["platform"], googleGrant?: string) {
    const serverLoginState = this.takePending(this.loginChallenges, challenge);
    const subject = platform === "android" && googleGrant ? this.takePending(this.googleGrants, googleGrant) : undefined;
    if (!this.credential || (platform === "android" && (!subject || !this.registeredSubjects.has(subject)))) {
      throw new Error("Authentication failed");
    }
    server.finishLogin({ serverLoginState, finishLoginRequest, identifiers });
    const now = this.now();
    const device: Device = { id: token(), platform,
      ...(subject && { subject, ownerUntil: now + 24 * hour }),
    };
    this.devices.set(device.id, device);
    return { deviceId: device.id, ...this.issue(device, now, now + 7 * 24 * hour) };
  }

  private issue(device: Device, authenticatedAt: number, refreshUntil: number): Credentials {
    const access = token(), refresh = token();
    this.sessions.set(device.id, {
      access: hash(access), refresh: hash(refresh),
      session: { device, authenticatedAt, refreshUntil, accessUntil: Math.min(this.now() + 15 * minute, refreshUntil) },
    });
    return { access, refresh };
  }

  private findSession(value: string, kind: "access" | "refresh") {
    const digest = hash(value);
    const grant = Array.from(this.sessions.values()).find(entry => entry[kind] === digest)?.session;
    if (!grant || (kind === "access" ? grant.accessUntil : grant.refreshUntil) <= this.now()
        || (grant.device.subject && (!this.registeredSubjects.has(grant.device.subject) || grant.device.ownerUntil! <= this.now()))) {
      throw new Error("Invalid session");
    }
    return grant;
  }

  refresh(value: string) {
    const grant = this.findSession(value, "refresh");
    return this.issue(grant.device, grant.authenticatedAt, grant.refreshUntil);
  }

  logout(access: string) {
    this.sessions.delete(this.findSession(access, "access").device.id);
  }

  private requireRecentLogin(access: string) {
    if (this.findSession(access, "access").authenticatedAt + 5 * minute <= this.now()) {
      throw new Error("Reauthentication required");
    }
  }

  listDevices(access: string) {
    this.findSession(access, "access");
    return Array.from(this.devices.values(), ({ id, platform }) => ({ id, platform }));
  }

  revokeDevice(access: string, deviceId: string) {
    this.requireRecentLogin(access);
    this.removeDevice(deviceId);
  }

  private removeDevice(deviceId: string) {
    this.devices.delete(deviceId);
    this.sessions.delete(deviceId);
  }

  beginGoogleVerification() {
    return this.putPending(this.googleChallenges, null, 2 * minute);
  }

  async verifyOwner(nonce: string, idToken: string) {
    if (this.takePending(this.googleChallenges, nonce) !== null) throw new Error("Invalid Google challenge");
    const { subject } = await this.ownerProof.prove(idToken, nonce, this.now());
    if (!this.registeredSubjects.has(subject)) throw new Error("Unauthorized Google identity");
    return this.putPending(this.googleGrants, subject, 2 * minute);
  }

  beginOwnerEnrollment(access: string) {
    this.requireRecentLogin(access);
    return this.putPending(this.googleChallenges, hash(access), 2 * minute);
  }

  async finishOwnerEnrollment(access: string, nonce: string, idToken: string, expectedEmail: string) {
    this.requireRecentLogin(access);
    if (this.takePending(this.googleChallenges, nonce) !== hash(access)) throw new Error("Invalid Google challenge");
    const identity = await this.ownerProof.prove(idToken, nonce, this.now());
    this.requireRecentLogin(access);
    if (!expectedEmail || identity.verifiedEmail !== expectedEmail) throw new Error("Enrollment identity mismatch");
    this.registeredSubjects.add(identity.subject);
  }

  listOwners(access: string) {
    this.requireRecentLogin(access);
    return [...this.registeredSubjects];
  }

  removeOwner(access: string, subject: string) {
    this.requireRecentLogin(access);
    this.registeredSubjects.delete(subject);
    for (const device of this.devices.values()) {
      if (device.subject === subject) this.removeDevice(device.id);
    }
  }

  private putPending<T>(entries: Map<string, Pending<T>>, value: T, ttl: number) {
    const now = this.now();
    for (const [key, entry] of entries) {
      if (entry.until <= now) entries.delete(key);
    }
    if (entries.size >= 32) throw new Error("Try again later");
    const id = token();
    entries.set(hash(id), { value, until: now + ttl });
    return id;
  }

  private takePending<T>(entries: Map<string, Pending<T>>, id: string): T {
    const digest = hash(id);
    const pending = entries.get(digest);
    entries.delete(digest);
    if (!pending || pending.until <= this.now()) throw new Error("Invalid or expired challenge");
    return pending.value;
  }

  readVault(access: string) {
    this.findSession(access, "access");
    return { credentialRevision: this.credential!.revision, wrapper: this.credential!.wrapper, balance: this.balance && { ...this.balance } };
  }

  saveFictionalBalance(access: string, revision: number, ciphertext: string) {
    this.findSession(access, "access");
    // Keep the lab deliberately small. Production must account for invocations across devices and rotations.
    if (revision !== (this.balance?.revision ?? 0) + 1 || revision > 100) throw new Error("Balance revision conflict");
    const envelope = parseEnvelope(ciphertext);
    const iv = Buffer.from(envelope.iv).toString("base64url");
    if (envelope.ciphertext.length < 21 || envelope.ciphertext.length > 40 || this.balanceIvs.has(iv)) {
      throw new Error("Invalid fictional balance");
    }
    this.balanceIvs.add(iv);
    this.balance = { revision, ciphertext };
  }
}
