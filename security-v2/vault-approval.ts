import { encodeBase64Url } from "./vault.ts";

// A reset must demonstrate possession of the old vault key. Each approval
// is single-revision and separate from both AES wrapping keys and login.
export async function vaultApproval(key: Uint8Array<ArrayBuffer>, accountId: string, revision: number) {
  if (key.length !== 32 || !Number.isSafeInteger(revision) || revision < 1) throw new Error("Invalid vault approval");
  const material = await crypto.subtle.importKey("raw", key, "HKDF", false, ["deriveBits"]);
  const utf8 = new TextEncoder();
  const bytes = new Uint8Array(await crypto.subtle.deriveBits({
    name: "HKDF", hash: "SHA-256", salt: utf8.encode(accountId),
    info: utf8.encode(`life-security-v2/vault-approval/v1\n${revision}`),
  }, material, 256));
  try {
    const approval = encodeBase64Url(bytes);
    const verifier = encodeBase64Url(new Uint8Array(await crypto.subtle.digest("SHA-256", utf8.encode(approval))));
    return { approval, verifier };
  } finally { bytes.fill(0); }
}
