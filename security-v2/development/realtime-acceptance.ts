import { constants } from "node:fs";
import { open } from "node:fs/promises";
import { createServer } from "node:http";
import { connect } from "node:net";

export const realtimeProfile = "life-realtime-acceptance-v1";
export const realtimeProxy = {
  NODE_USE_ENV_PROXY: "1",
  HTTPS_PROXY: "http://127.0.0.1:58791",
  NO_PROXY: "localhost,127.0.0.1",
};

export type TestPusherApp = { appId: string; key: string; secret: string; cluster: string };

export async function readTestPusherApp(filename: string): Promise<TestPusherApp> {
  const file = await open(filename, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = await file.stat();
    if (!info.isFile() || info.uid !== process.getuid?.() || (info.mode & 0o077) || info.size > 4096) {
      throw new Error("Expected an owner-only Pusher acceptance configuration");
    }
    const { appId, key, secret, cluster } = JSON.parse(await file.readFile("utf8"));
    if (typeof appId !== "string" || !/^[1-9]\d*$/u.test(appId) ||
        typeof key !== "string" || !/^[a-z0-9]{16,64}$/iu.test(key) ||
        typeof secret !== "string" || !/^[a-z0-9]{16,64}$/iu.test(secret) ||
        typeof cluster !== "string" || !/^[a-z][a-z0-9]{0,12}$/u.test(cluster)) {
      throw new Error("Invalid test Pusher application configuration");
    }
    return { appId, key, secret, cluster };
  } finally {
    await file.close();
  }
}

// TLS passes through unchanged. The client verifies Pusher's public certificate.
export function createTestPusherProxy(cluster: string) {
  const host = "api-" + cluster + ".pusher.com";
  const server = createServer({ requestTimeout: 5_000 }, (_request, response) => {
    response.writeHead(405, { Connection: "close" }).end();
  });
  server.on("connect", (request, client, head) => {
    if (request.url !== host + ":443") {
      client.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
      return;
    }
    const upstream = connect(443, host);
    upstream.setTimeout(15_000, () => upstream.destroy());
    for (const peer of [client, upstream]) {
      peer.on("error", () => peer.destroy());
      peer.on("close", () => { client.destroy(); upstream.destroy(); });
    }
    upstream.once("connect", () => {
      client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      if (head.length) upstream.write(head);
      client.pipe(upstream).pipe(client);
    });
  });
  return server;
}
