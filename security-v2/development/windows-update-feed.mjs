import { createReadStream } from "node:fs";
import { lstat, readFile } from "node:fs/promises";
import { createServer as http } from "node:http";
import { createServer as https } from "node:https";
import { isAbsolute, join } from "node:path";
import { pipeline } from "node:stream/promises";

const root = process.argv[2];
if (!root || !isAbsolute(root) || process.argv.length !== 3) throw new Error("Supply the isolated Windows feed directory");
const metadata = await lstat(root);
if (!metadata.isDirectory() || metadata.uid !== process.getuid() || (metadata.mode & 0o077) !== 0) {
  throw new Error("The Windows feed requires an owner-only directory");
}

// Exact routes accept no uploads, redirects, client credentials or release keys.
const wpfPrefix = "/desktop-v2/packages/3.0.2/1-1-0123456789abcdef/";
const wpfPackage = "LifeWpfSecurityPilot-3.0.2-security-pilot-full.nupkg";
const targets = [
  { make: http, port: 8792, platform: "wpf", manifest: "/desktop-v2/latest.json", download: wpfPrefix + wpfPackage, asset: wpfPackage },
  { make: https, port: 8793, platform: "tauri", manifest: "/tauri/latest.json", download: "/tauri/update.exe",
    asset: "Life-Tauri-Security-Pilot-3.0.0-rc.4-x64-setup.exe" },
];

for (const { make, port, platform, manifest, download, asset } of targets) {
  const options = platform === "tauri" ? {
    cert: await readFile(join(root, "server.pem")), key: await readFile(join(root, "server-key.pem")),
  } : {};
  const server = make(options, async (request, response) => {
    try {
      const phase = (await readFile(join(root, `${platform}.phase`), "utf8")).trim();
      const pathname = request.url?.split("?", 1)[0];
      if (request.method !== "GET" || !["invalid", "signed"].includes(phase)) {
        response.writeHead(404).end();
      } else if (pathname === manifest) {
        const body = await readFile(join(root, `${platform}-${phase}.json`));
        response.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" }).end(body);
        console.log(`${platform} ${phase} manifest served`);
      } else if (pathname === download) {
        const file = join(root, asset);
        const { size } = await lstat(file);
        response.writeHead(200, { "Content-Type": "application/octet-stream", "Content-Length": size });
        await pipeline(createReadStream(file), response);
        console.log(`${platform} ${phase} update downloaded`);
      } else {
        response.writeHead(404).end();
      }
    } catch {
      if (response.headersSent) response.destroy();
      else response.writeHead(503).end();
    }
  });
  server.listen(port, "127.0.0.1", () => console.log(`${platform} update feed on loopback port ${port}`));
}
