import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { ready, server } from "@serenity-kit/opaque";
import { identifiers, startLogin, startRegistration } from "../pake-client.ts";
import { productionIdentity } from "../authority/profile.ts";
import { encodeBase64Url, newVaultKey } from "../vault.ts";

const nativeProbe = fileURLToPath(new URL("../rust/target/release/life-security-pake-probe", import.meta.url));

async function probe(operation: "register" | "login" | "login-production", authentication: Uint8Array, respond: (request: string) => string) {
  const process = spawn(nativeProbe, [], { stdio: ["pipe", "pipe", "inherit"] });
  const closed = once(process, "close");
  const output = createInterface({ input: process.stdout });
  const lines = output[Symbol.asyncIterator]();
  try {
    process.stdin.write(`${operation}\n${encodeBase64Url(authentication)}\n`);
    const start = await lines.next();
    assert.equal(start.done, false);
    process.stdin.end(respond(start.value) + "\n");
    const finish = await lines.next();
    assert.equal(finish.done, false);
    assert.deepEqual(await closed, [0, null]);
    return finish.value;
  } finally {
    output.close();
    if (process.exitCode === null) process.kill();
    await closed;
  }
}

test("native Rust and JS/WASM OPAQUE clients can open each other's registrations", { timeout: 20_000 }, async () => {
  await ready;
  const authentication = newVaultKey();
  const serverSetup = server.createSetup();
  const userIdentifier = identifiers.client;
  const register = (registrationRequest: string) =>
    server.createRegistrationResponse({ serverSetup, userIdentifier, registrationRequest }).registrationResponse;

  const rustRecord = await probe("register", authentication, register);
  const jsLogin = await startLogin(authentication);
  const response = server.startLogin({
    serverSetup, userIdentifier, identifiers, registrationRecord: rustRecord, startLoginRequest: jsLogin.startLoginRequest,
  });
  assert.ok(server.finishLogin({
    serverLoginState: response.serverLoginState, finishLoginRequest: jsLogin.finish(response.loginResponse), identifiers,
  }).sessionKey);

  const jsRegistration = await startRegistration(authentication);
  const jsRecord = jsRegistration.finish(register(jsRegistration.registrationRequest));
  let state: string | undefined;
  const proof = await probe("login", authentication, startLoginRequest => {
    const result = server.startLogin({ serverSetup, userIdentifier, identifiers, registrationRecord: jsRecord, startLoginRequest });
    state = result.serverLoginState;
    return result.loginResponse;
  });
  assert.ok(state);
  assert.ok(server.finishLogin({ serverLoginState: state, finishLoginRequest: proof, identifiers }).sessionKey);
});

test("the shipping Rust client accepts a production-profile WASM registration", { timeout: 20_000 }, async () => {
  await ready;
  const authentication = newVaultKey();
  const serverSetup = server.createSetup();
  const userIdentifier = productionIdentity.client;
  const init = await startRegistration(authentication, productionIdentity);
  const { registrationResponse } = server.createRegistrationResponse({
    serverSetup, userIdentifier, registrationRequest: init.registrationRequest,
  });
  const registrationRecord = init.finish(registrationResponse);
  let state: string | undefined;
  const proof = await probe("login-production", authentication, startLoginRequest => {
    const pending = server.startLogin({ serverSetup, userIdentifier, identifiers: productionIdentity,
      registrationRecord, startLoginRequest });
    state = pending.serverLoginState;
    return pending.loginResponse;
  });
  assert.ok(state);
  assert.ok(server.finishLogin({
    serverLoginState: state, finishLoginRequest: proof, identifiers: productionIdentity,
  }).sessionKey);
  authentication.fill(0);
});
