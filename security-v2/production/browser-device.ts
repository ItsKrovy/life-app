import { encodeBase64Url } from "../vault.ts";

type Signer = { publicKey: string; privateKey: CryptoKey };
type Request = <T>(path: string, body?: object) => Promise<T>;
type Proof = { challenge: string; proof: string };
export type ProtectedWorkspace = { protector: CryptoKey; iv: Uint8Array<ArrayBuffer>; sealed: ArrayBuffer };
type Records = { current: ProtectedWorkspace; signer: Signer };

// Keep the signing key separate from the local vault unlock. Manual lock
// deletes only the unlock. Signing out deletes both in the same transaction.
export function browserRecord<K extends keyof Records>(name: K, action: "get" | "delete" | "clear" | Records[K]) {
  return new Promise<Records[K] | undefined>((resolve, reject) => {
    const request = indexedDB.open("life-protected-workspace", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("device");
    request.onerror = request.onblocked = () => reject(new Error("device_store"));
    request.onsuccess = () => {
      const db = request.result;
      try {
        const tx = db.transaction("device", action === "get" ? "readonly" : "readwrite");
        const store = tx.objectStore("device");
        const read = action === "get" ? store.get(name) : undefined;
        if (action === "delete") store.delete(name);
        if (action === "clear") store.clear();
        if (typeof action === "object") store.put(action, name);
        tx.oncomplete = () => resolve(read?.result);
        tx.onabort = () => reject(new Error("device_store"));
      } catch { reject(new Error("device_store")); }
      finally { db.close(); }
    };
  });
}

export function serialized<T>(task: () => Promise<T>): Promise<T> {
  return navigator.locks ? navigator.locks.request("life-v2-session", task) : task();
}

export const browserSigner = () => browserRecord("signer", "get").catch(() => undefined);

async function createSigner() {
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, ["sign", "verify"]);
  const publicKey = encodeBase64Url(new Uint8Array(await crypto.subtle.exportKey("spki", pair.publicKey)));
  // Persist and read back before asking the issuer to retire bearer renewal.
  await browserRecord("signer", { publicKey, privateKey: pair.privateKey });
  return browserSigner();
}

async function signed(key: Signer, action: "login" | "resume" | "forget", challenge: string) {
  if (key.privateKey.extractable || !/^[A-Za-z0-9_-]{43}$/u.test(challenge)) throw new Error("invalid_device_proof");
  const message = new TextEncoder().encode(`device-key:web:${action}:${challenge}`);
  const signature = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key.privateKey, message);
  return { challenge, signature: encodeBase64Url(new Uint8Array(signature)) };
}

export async function browserLogin(api: Request, proof: Proof, enroll: boolean) {
  const key = await browserSigner() ?? (enroll ? await createSigner().catch(() => undefined) : undefined);
  await api("login/finish", key ? { ...proof, publicKey: key.publicKey, ...await signed(key, "login", proof.challenge) } : proof);
}

async function prove(api: Request, signer: Signer, action: "resume" | "forget") {
  const { challenge } = await api<{ challenge: string }>(`device/${action}/start`, { publicKey: signer.publicKey });
  await api(`device/${action}/finish`, await signed(signer, action, challenge));
}

// Call inside the shared Web Lock, after checking /me again in this tab.
export async function renewBrowser(api: Request) {
  const signer = await browserSigner();
  if (!signer) return api("session/refresh", {});
  try {
    await prove(api, signer, "resume");
  } catch (error) {
    if (!(error instanceof Error) || error.message !== "device_not_trusted") throw error;
    await browserRecord("signer", "clear");
    throw new Error("authentication_failed");
  }
}

export async function clearBrowser() {
  try { await browserRecord("signer", "clear"); }
  finally {
    if (typeof BroadcastChannel === "function") {
      const channel = new BroadcastChannel("life-workspace-lock");
      channel.postMessage("lock");
      channel.close();
    }
  }
}

export async function logoutBrowser(api: Request) {
  await serialized(async () => {
    const signer = await browserSigner();
    try {
      if (signer) {
        try { await prove(api, signer, "forget"); }
        catch (error) {
          if (!(error instanceof Error) || error.message !== "device_not_trusted") throw error;
        }
      }
      await api("session/logout", {});
    } finally {
      await clearBrowser().catch(() => { if (signer) throw new Error("device_store"); });
    }
  });
}
