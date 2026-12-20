const utf8 = new TextEncoder();
const decodeUtf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
const iterations = 600_000;
const maxPlaintextSize = 65_536;
const maxEnvelopeSize = 19 + Math.ceil((maxPlaintextSize + 16) * 4 / 3);

export function encodeBase64Url(value: Uint8Array): string {
  let binary = "";
  for (const byte of value) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/u, "");
}

export function decodeBase64Url(value: string): Uint8Array<ArrayBuffer> {
  if (typeof value !== "string" || /[^A-Za-z0-9_-]/u.test(value)) {
    throw new Error("Invalid base64url");
  }
  const bytes = Uint8Array.from(atob(value.replaceAll("-", "+").replaceAll("_", "/")), byte => byte.charCodeAt(0));
  if (encodeBase64Url(bytes) !== value) throw new Error("Noncanonical base64url");
  return bytes;
}

const random = (size: number) => crypto.getRandomValues(new Uint8Array(size));
export const newCredentialSalt = () => random(16);
export const newVaultKey = () => random(32);

export function generateSecretKey(): string {
  const hex = Array.from(random(20), byte => byte.toString(16).padStart(2, "0")).join("").toUpperCase();
  return `LA1-${hex.match(/.{5}/gu)!.join("-")}`;
}

export async function deriveAccountKeys(password: string, secretKey: string, salt: Uint8Array<ArrayBuffer>) {
  if (!password || !password.isWellFormed() || utf8.encode(password).length > 1024) {
    throw new Error("Invalid account password format");
  }
  if (secretKey.length !== 51 || !/^LA1(?:-[\dA-F]{5}){8}$/u.test(secretKey) || salt.length !== 16) {
    throw new Error("Invalid account credential format");
  }
  const secretHex = secretKey.slice(4).replaceAll("-", "");
  const secretBytes = Uint8Array.from(secretHex.match(/../gu)!, byte => Number.parseInt(byte, 16));
  const passwordBytes = utf8.encode(password);
  try {
    const passwordKey = await crypto.subtle.importKey("raw", passwordBytes, "PBKDF2", false, ["deriveBits"]);
    const stretched = new Uint8Array(await crypto.subtle.deriveBits(
      { name: "PBKDF2", hash: "SHA-256", iterations, salt }, passwordKey, 256,
    ));
    try {
      const master = await crypto.subtle.importKey("raw", stretched, "HKDF", false, ["deriveBits"]);
      const derive = async (purpose: "auth" | "unlock") => new Uint8Array(await crypto.subtle.deriveBits(
        { name: "HKDF", hash: "SHA-256", salt: secretBytes, info: utf8.encode(`life-security-v2/${purpose}/v1`) },
        master, 256,
      ));
      return { authentication: await derive("auth"), unlock: await derive("unlock") };
    } finally {
      stretched.fill(0);
    }
  } finally {
    passwordBytes.fill(0);
    secretBytes.fill(0);
  }
}

export type RecordContext = {
  purpose: "vault-key" | "balance" | "document";
  accountId: string;
  recordId: string;
  keyEpoch: number;
  revision: number;
};

function recordAad({ purpose, accountId, recordId, keyEpoch, revision }: RecordContext) {
  const validId = (id: string) => id.length >= 1 && id.length <= 64 && !/[^a-z0-9-]/u.test(id);
  const validCounter = (value: number) => Number.isInteger(value) && value >= 1 && value <= 2_147_483_647;
  if ((purpose !== "vault-key" && purpose !== "balance" && purpose !== "document") || !validId(accountId) || !validId(recordId)
      || !validCounter(keyEpoch) || !validCounter(revision)) {
    throw new Error("Invalid encrypted record context");
  }
  return utf8.encode(["life-security-v2", "1", purpose, accountId, recordId, keyEpoch, revision].join("\n"));
}

export function parseEnvelope(wire: string) {
  if (typeof wire !== "string" || wire.length > maxEnvelopeSize) throw new Error("Invalid envelope size");
  const fields = wire.split(".");
  if (fields.length !== 3 || fields[0] !== "1") throw new Error("Unsupported envelope");
  const iv = decodeBase64Url(fields[1]);
  const ciphertext = decodeBase64Url(fields[2]);
  if (iv.length !== 12 || ciphertext.length < 16 || ciphertext.length > maxPlaintextSize + 16) {
    throw new Error("Invalid encrypted record lengths");
  }
  return { iv, ciphertext };
}

export async function seal(key: Uint8Array<ArrayBuffer>, context: RecordContext, plaintext: Uint8Array<ArrayBuffer>) {
  if (key.length !== 32 || plaintext.length > maxPlaintextSize) throw new Error("Invalid encryption input");
  const additionalData = recordAad(context);
  const iv = random(12);
  const aes = await crypto.subtle.importKey("raw", key, "AES-GCM", false, ["encrypt"]);
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData, tagLength: 128 }, aes, plaintext,
  ));
  return `1.${encodeBase64Url(iv)}.${encodeBase64Url(ciphertext)}`;
}

export async function open(key: Uint8Array<ArrayBuffer>, context: RecordContext, wire: string) {
  if (key.length !== 32) throw new Error("Invalid AES-256 key");
  const { iv, ciphertext } = parseEnvelope(wire);
  const additionalData = recordAad(context);
  const aes = await crypto.subtle.importKey("raw", key, "AES-GCM", false, ["decrypt"]);
  return new Uint8Array(await crypto.subtle.decrypt(
    { name: "AES-GCM", iv, additionalData, tagLength: 128 }, aes, ciphertext,
  ));
}

export async function wrapVaultKey(unlock: Uint8Array<ArrayBuffer>, context: RecordContext, vaultKey: Uint8Array<ArrayBuffer>) {
  if (context.purpose !== "vault-key" || vaultKey.length !== 32) throw new Error("Invalid vault key wrap");
  return seal(unlock, context, vaultKey);
}

export async function unwrapVaultKey(unlock: Uint8Array<ArrayBuffer>, context: RecordContext, wire: string) {
  if (context.purpose !== "vault-key") throw new Error("Invalid vault key purpose");
  const vaultKey = await open(unlock, context, wire);
  if (vaultKey.length !== 32) throw new Error("Invalid vault key length");
  return vaultKey;
}

export function encodeBalance(minorUnits: bigint) {
  if (minorUnits !== BigInt.asIntN(64, minorUnits)) throw new Error("Balance is out of range");
  return utf8.encode(`MNT\n${minorUnits}`);
}

export function decodeBalance(plaintext: Uint8Array<ArrayBuffer>): bigint {
  if (plaintext.length > 24) throw new Error("Invalid balance format");
  const value = decodeUtf8.decode(plaintext);
  const match = /^MNT\n(0|-?[1-9][0-9]*)$/u.exec(value);
  if (!match || match[0].length !== value.length) throw new Error("Invalid balance format");
  const minorUnits = BigInt(match[1]);
  if (minorUnits !== BigInt.asIntN(64, minorUnits)) throw new Error("Balance is out of range");
  return minorUnits;
}
