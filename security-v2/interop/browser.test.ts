import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { chromium } from "playwright";
import { FictionalAccount } from "../fictional-account.ts";
import { GoogleOwnerProof } from "../owner.ts";
import { decodeBalance, decodeBase64Url, deriveAccountKeys, open, unwrapVaultKey, type RecordContext } from "../vault.ts";

type Vault = typeof import("../vault.ts");
type Pake = typeof import("../pake-client.ts");
declare global {
  var syntheticLab: { vault: Vault; pake: Pake };
  var syntheticSession: {
    keys: Awaited<ReturnType<Vault["deriveAccountKeys"]>>;
    register: Awaited<ReturnType<Pake["startRegistration"]>>;
    vaultKey?: Uint8Array<ArrayBuffer>;
    login?: Awaited<ReturnType<Pake["startLogin"]>>;
  };
}

const wrapContext: RecordContext = { purpose: "vault-key", accountId: "fictional", recordId: "default-vault", keyEpoch: 1, revision: 1 };
const balanceContext: RecordContext = { purpose: "balance", accountId: "fictional", recordId: "spending", keyEpoch: 1, revision: 1 };

test("Chromium WebCrypto and OPAQUE register, authenticate, seal, and open a fictional balance", { timeout: 30_000 }, async () => {
  const labPath = fileURLToPath(new URL("../", import.meta.url));
  const bundle = await build({
    stdin: { contents: 'export * as vault from "./vault.ts"; export * as pake from "./pake-client.ts";', resolveDir: labPath },
    bundle: true, format: "iife", globalName: "syntheticLab", write: false, target: "chrome136",
  });
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.route("**/*", route => route.fulfill({ status: 200, contentType: "text/html", body: "<title>Fictional vault</title>" }));
    await page.goto("http://localhost/");
    await page.addScriptTag({ content: bundle.outputFiles[0].text });
    const { account, bootstrapToken } = await FictionalAccount.create(new GoogleOwnerProof("fictional-audience"));
    const password = "only a fictional password";
    const started = await page.evaluate(async ({ password, salt }) => {
      const { vault, pake } = syntheticLab;
      const secret = vault.generateSecretKey();
      const keys = await vault.deriveAccountKeys(password, secret, vault.decodeBase64Url(salt));
      const register = await pake.startRegistration(keys.authentication);
      syntheticSession = { keys, register };
      // Captured here only to simulate entering the fictional Emergency Kit on another device.
      return { secret, request: register.registrationRequest };
    }, { password, salt: account.salt });
    const response = account.startRegistration(bootstrapToken, started.request);
    const record = await page.evaluate(async ({ response, wrapContext }) => {
      const { vault, pake } = syntheticLab;
      const { keys, register } = syntheticSession;
      const vaultKey = vault.newVaultKey();
      const wrapped = await vault.wrapVaultKey(keys.unlock, wrapContext, vaultKey);
      syntheticSession.vaultKey = vaultKey;
      const login = await pake.startLogin(keys.authentication);
      syntheticSession.login = login;
      return { credential: register.finish(response), wrapped, request: login.startLoginRequest };
    }, { response, wrapContext });
    account.finishRegistration(bootstrapToken, record.credential, record.wrapped);
    const { challenge, loginResponse } = account.startLogin(record.request);
    const proof = await page.evaluate(
      loginResponse => syntheticSession.login!.finish(loginResponse), loginResponse,
    );
    const session = account.finishLogin(challenge, proof, "web");
    const encrypted = await page.evaluate(balanceContext => {
      const { vault } = syntheticLab;
      return vault.seal(syntheticSession.vaultKey!, balanceContext, vault.encodeBalance(74216829n));
    }, balanceContext);
    account.saveFictionalBalance(session.access, 1, encrypted);
    const stored = account.readVault(session.access);
    assert.ok(!JSON.stringify(stored).includes("74216829"));
    const freshKeys = await deriveAccountKeys(password, started.secret, decodeBase64Url(account.salt));
    const recovered = await unwrapVaultKey(freshKeys.unlock, wrapContext, stored.wrapper);
    assert.equal(decodeBalance(await open(recovered, balanceContext, stored.balance!.ciphertext)), 74216829n);
  } finally {
    await browser.close();
  }
});
