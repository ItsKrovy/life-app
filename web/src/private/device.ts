import { browserLogin, browserRecord, browserSigner, logoutBrowser, renewBrowser, serialized } from "../../../security-v2/production/browser-device.ts";
import { startLogin } from "../../../security-v2/pake-client.ts";
import { productionIdentity, productionMarker, kdfProfile } from "../../../security-v2/authority/profile.ts";
import { decodeBase64Url, deriveAccountKeys } from "../../../security-v2/vault.ts";
import { openVault, type VaultRecord } from "../../../security-v2/production/portal-vault.ts";

type Key = Uint8Array<ArrayBuffer>;
type Session = { device: string; platform: string; environment: string; serverTime: string; expiresAt: string };
type Credentials = { password: string; secret: string };
type Profile = { environment: string; profile: string; encryptedOnly: boolean; vaultEnabled: boolean;
  browserDevice?: boolean; importing?: boolean; registered: boolean; salt: string };

export const forgetBrowser = () => serialized(() => browserRecord("current", "delete"));

async function request<T>(path: string, data?: object): Promise<T> {
  const response = await fetch("/api/security-v2/" + path, {
    cache: "no-store", redirect: "error", signal: AbortSignal.timeout(15_000),
    ...(data && { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) }),
  });
  if (response.status === 401 || response.status === 403) throw new Error("authentication_failed");
  if (response.status === 404 && (await response.json()).error === "device_not_trusted") throw new Error("device_not_trusted");
  if (!response.ok) throw new Error("authority_unavailable");
  return response.json();
}

export const signOutBrowser = () => logoutBrowser(request);

function validated(session: Session, start: number) {
  const remaining = Date.parse(session.expiresAt) - Date.parse(session.serverTime);
  if (session.environment !== productionMarker || session.platform !== "web" ||
      !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u.test(session.device) ||
      !Number.isFinite(remaining) || remaining <= 0 || remaining > 900_000) throw new Error("invalid_session");
  return { id: session.device, deadline: start + remaining };
}

async function session(check: () => void, authentication?: Key, enroll = false) {
  return serialized(async () => {
    check();
    // On an older installation, upgrade at the next explicit credential
    // unlock. The existing bearer session stays usable until then.
    const register = !!authentication && enroll && !(await browserSigner());
    if (!register) {
      try {
        const start = performance.now();
        const active = validated(await request<Session>("me"), start);
        if (!navigator.locks || active.deadline - performance.now() > 30_000) return active;
      } catch (error) {
        if (!(error instanceof Error) || error.message !== "authentication_failed") throw error;
      }
    }
    check();
    let login = register || !navigator.locks;
    if (!login) {
      try { await renewBrowser(request); }
      catch (error) {
        if (!(error instanceof Error) || error.message !== "authentication_failed") throw error;
        login = true;
      }
    }
    if (login) {
      if (!authentication) throw new Error("authentication_failed");
      check();
      const attempt = await startLogin(authentication, productionIdentity);
      const pending = await request<{ challenge: string; response: string }>("login/start", { request: attempt.startLoginRequest });
      check();
      await browserLogin(request, { challenge: pending.challenge, proof: attempt.finish(pending.response) }, enroll);
    }
    const start = performance.now();
    return validated(await request<Session>("me"), start);
  });
}

export async function openBrowser(check: () => void, credentials?: Credentials) {
  const saved = credentials ? undefined : await browserRecord("current", "get").catch(() => undefined);
  if (!credentials && !saved) return;
  check();
  const profile = await request<Profile>("status");
  if (profile.environment !== productionMarker || profile.profile !== kdfProfile || !profile.registered ||
      !profile.encryptedOnly || !profile.vaultEnabled || profile.importing) throw new Error("invalid_profile");
  const keys = credentials && await deriveAccountKeys(credentials.password, credentials.secret, decodeBase64Url(profile.salt));
  let key: Key | undefined;
  try {
    const active = await session(check, keys?.authentication, profile.browserDevice === true && !!navigator.locks);
    check();
    const [response, state] = await Promise.all([
      request<{ vault: VaultRecord | null; salt: string }>("vault"),
      request<{ privateOnly: boolean; realtime: unknown }>("vault-state"),
    ]);
    const vault = response.vault;
    if (!vault || !state.privateOnly || response.salt !== profile.salt) throw new Error("vault_unavailable");
    const aad = new TextEncoder().encode(JSON.stringify([location.origin, active.id, profile.salt,
      vault.accountId, vault.revision, vault.wrappedKey]));
    check();
    let remembered = false;
    if (keys) {
      key = await openVault(vault, keys.unlock);
      try {
        const protector = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
        const iv = crypto.getRandomValues(new Uint8Array(12));
        const sealed = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: aad }, protector, key);
        check();
        await serialized(() => { check(); return browserRecord("current", { protector, iv, sealed }); });
        remembered = true;
      } catch { check(); } // Private browsing can disable persistent storage.
    } else if (saved) {
      if (saved.protector.extractable) throw new Error("device_store");
      key = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: saved.iv, additionalData: aad },
        saved.protector, saved.sealed));
      remembered = true;
    }
    check();
    if (!key || key.length !== 32 || active.deadline <= performance.now()) throw new Error("invalid_session");
    const result = { key, account: vault.accountId, realtime: state.realtime, remembered, deadline: active.deadline,
      renew: renewSession(active.id, check) };
    key = undefined;
    return result;
  } finally {
    keys?.authentication.fill(0);
    keys?.unlock.fill(0);
    key?.fill(0);
  }
}

function renewSession(device: string, check: () => void) {
  return async () => {
    const active = await session(check);
    check();
    if (active.id !== device) throw new Error("session_replaced");
    return active.deadline;
  };
}
