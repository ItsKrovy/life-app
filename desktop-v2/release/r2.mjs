import { DeleteObjectsCommand, GetObjectCommand, ListObjectsV2Command, S3Client } from "@aws-sdk/client-s3";
import { manifestKey as windowsManifest, readManifest } from "./format.mjs";
import { androidManifest, readAndroidManifest } from "./storage.mjs";

export const bucket = "software-releases";

export function required(name) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Missing ${name}.`);
  return value;
}

export function createR2Client() {
  const account = required("CLOUDFLARE_ACCOUNT_ID");
  if (!/^[a-f0-9]{32}$/.test(account)) throw new Error("Invalid R2 account ID.");
  return new S3Client({
    region: "auto",
    endpoint: `https://${account}.r2.cloudflarestorage.com`,
    forcePathStyle: true,
    credentials: {
      accessKeyId: required("AWS_ACCESS_KEY_ID"),
      secretAccessKey: required("AWS_SECRET_ACCESS_KEY"),
    },
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
    maxAttempts: 4,
  });
}

export async function readManifestObject(client, key, limit, parse) {
  try {
    const response = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
    try {
      if (response.ContentLength > limit || !response.ETag) throw new Error("Invalid R2 manifest response.");
      const chunks = [];
      let size = 0;
      for await (const chunk of response.Body) {
        size += chunk.length;
        if (size > limit) throw new Error("R2 manifest exceeds its size limit.");
        chunks.push(chunk);
      }
      const bytes = Buffer.concat(chunks, size);
      return { release: parse(bytes), etag: response.ETag, bytes };
    } finally {
      response.Body?.destroy();
    }
  } catch (error) {
    if (error.name === "NoSuchKey") return null;
    throw error;
  }
}

export function readWindowsRelease(client, publicKey) {
  return readManifestObject(client, windowsManifest, 64 * 1024, bytes => {
    if (!publicKey) throw new Error("Missing DESKTOP_RELEASE_PUBLIC_KEY.");
    return readManifest(bytes, publicKey);
  });
}

export function releaseStore(client, publicKey) {
  return {
    async listObjects() {
      const objects = [];
      const tokens = new Set();
      let token;
      do {
        const page = await client.send(new ListObjectsV2Command({ Bucket: bucket, ContinuationToken: token }));
        objects.push(...(page.Contents ?? []));
        if (!page.IsTruncated) break;
        token = page.NextContinuationToken;
        if (!token || tokens.has(token)) throw new Error("Incomplete R2 inventory (invalid continuation token).");
        tokens.add(token);
      } while (token);
      return objects;
    },
    readActive(platform) {
      return platform === "Windows"
        ? readWindowsRelease(client, publicKey)
        : readManifestObject(client, androidManifest, 4096, readAndroidManifest);
    },
    async deleteObjects(keys) {
      return client.send(new DeleteObjectsCommand({
        Bucket: bucket, Delete: { Objects: keys.map(Key => ({ Key })) },
      }));
    },
  };
}
