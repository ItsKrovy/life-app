import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { randomBytes } from "node:crypto";
import { createInterface } from "node:readline";
import { ready, server } from "@serenity-kit/opaque";
import { startRegistration } from "../../pake-client.ts";
import { stagingIdentity } from "../profile.ts";

const [adb, serial, remotePath, port] = process.argv.slice(2);
if (!adb || !/^(emulator-|127\.0\.0\.1:)[0-9]+$/u.test(serial ?? "")
    || !/^\/data\/local\/tmp\/life-auth-probe-[A-Za-z0-9]+$/u.test(remotePath ?? "")) {
  throw new Error("Use the dedicated staging emulator and probe path.");
}
await ready;
const authentication = randomBytes(32);
const serverSetup = server.createSetup();
const userIdentifier = stagingIdentity.client;
const registration = await startRegistration(authentication, stagingIdentity);
const response = server.createRegistrationResponse({ serverSetup, userIdentifier, registrationRequest: registration.registrationRequest });
const registrationRecord = registration.finish(response.registrationResponse);
const child = spawn(adb, [...(port ? ["-P", port] : []), "-s", serial, "shell", "-T",
  `CLASSPATH=${remotePath}/probe.jar app_process /system/bin life.security.stage.NativePake ${remotePath}/liblife_security_pake.so`],
{ stdio: ["pipe", "pipe", "inherit"] });
const closed = once(child, "close");
const output = createInterface({ input: child.stdout });
const lines = output[Symbol.asyncIterator]();
try {
  child.stdin.write(authentication.toString("base64url") + "\n");
  const first = await lines.next();
  assert.equal(first.done, false);
  const login = server.startLogin({ serverSetup, userIdentifier, registrationRecord,
    startLoginRequest: first.value, identifiers: stagingIdentity });
  child.stdin.end(login.loginResponse + "\n");
  const last = await lines.next();
  assert.equal(last.done, false);
  assert.ok(server.finishLogin({ serverLoginState: login.serverLoginState,
    finishLoginRequest: last.value, identifiers: stagingIdentity }).sessionKey);
  assert.deepEqual(await closed, [0, null]);
  console.log("Android JNI OPAQUE exchange passed on the staging emulator.");
} finally {
  authentication.fill(0);
  output.close();
  if (child.exitCode === null) child.kill();
  await closed;
}
