import { randomBytes } from "node:crypto";
import { lstat, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { ready, server } from "@serenity-kit/opaque";
import { installAccount } from "../authority/auth.ts";
import { configuration, connect } from "./runtime.ts";

async function main() {
  const config = configuration();
  const directory = process.argv[2];
  if (!directory || process.argv.length !== 3) throw new Error("Expected a private provisioning directory");
  const info = await lstat(directory);
  if (!info.isDirectory() || (info.mode & 0o077) !== 0) throw new Error("Expected an owner-only directory");
  await ready;
  const bootstrap = randomBytes(32).toString("base64url");
  const recovery = randomBytes(32).toString("base64url");
  const [schema, lifecycle, authority, machine, trustedDevice] = await Promise.all([
    readFile(new URL("../staging/schema.sql", import.meta.url), "utf8"),
    readFile(new URL("./lifecycle.sql", import.meta.url), "utf8"),
    readFile(new URL("./authority.sql", import.meta.url), "utf8"),
    readFile(new URL("./machine.sql", import.meta.url), "utf8"),
    readFile(new URL("./trusted-device.sql", import.meta.url), "utf8"),
  ]);
  const sql = await connect(config);
  try {
    await sql.begin(async tx => {
      const [existing] = await tx`select to_regnamespace('life_auth') is not null as initialized`;
      if (existing.initialized) throw new Error("Authority schema already exists");
      await tx.unsafe(schema);
      await tx.unsafe(lifecycle);
      await tx.unsafe(authority);
      await tx.unsafe(machine);
      await tx.unsafe(trustedDevice);
      await tx`insert into life_auth.deployment(id) values (${config.authority})`;
      // Exclusive files are created before committing the enrollment digests.
      await writeFile(join(directory, "issuer-state.json"), JSON.stringify({
        setup: server.createSetup(), stateKey: randomBytes(32).toString("hex"),
      }) + "\n", { mode: 0o600, flag: "wx" });
      await writeFile(join(directory, "bootstrap.txt"), bootstrap + "\n", { mode: 0o600, flag: "wx" });
      await writeFile(join(directory, "account-recovery.txt"), recovery + "\n", { mode: 0o600, flag: "wx" });
      await installAccount(tx, bootstrap, recovery);
    });
    console.log("Provisioned a new authority and wrote separate owner-only files");
  } finally {
    await sql.end({ timeout: 5 });
  }
}

main().catch(() => {
  console.error("Provisioning failed. Verify the target database, authority ID and exclusive owner-only files.");
  process.exitCode = 1;
});
