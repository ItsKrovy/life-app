// The signed-in host owns the key and the network. The original React screens
// run in an opaque-origin frame with no network, persistent storage or backend.
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import tailwindcss from "@tailwindcss/vite";
import viteReact from "@vitejs/plugin-react";
import { build } from "vite";

const out = resolve("public/life-private");
await mkdir(out, { recursive: true });
const base = {
  configFile: false, envDir: false, publicDir: false,
  resolve: { tsconfigPaths: true },
  define: { "process.env.NODE_ENV": '"production"' },
  logLevel: "warn",
};
function bundle(entry) {
  return {
    target: "es2022", write: false, cssCodeSplit: false,
    lib: { entry: resolve("src/private", entry), name: "LifePrivate", formats: ["iife"] },
  };
}
const [frame] = await build({
  ...base,
  resolve: { alias: { "@/lib/module-store": resolve("src/private/store.ts"), "@": resolve("src") } },
  plugins: [
    tailwindcss(), viteReact(),
    {
      name: "private-client-only", enforce: "pre",
      async load(id) {
        if (id.endsWith(".server.ts") || id.endsWith("/module-store.ts") || id.endsWith("/module-store-core.ts"))
          throw new Error("Unexpected backend or persistent store in the private frame: " + id);
        if (id.endsWith("/life-inbox/lib/functions.ts") || id.endsWith("/quick-command/functions.ts"))
          return 'export * from "@/private/inbox";';
        if (!id.endsWith(".functions.ts") && !id.endsWith("/functions.ts")) return;
        // Never bundle a server function or its transitive dependencies.
        const source = await readFile(id, "utf8");
        const names = [...source.matchAll(/export (?:const|(?:async )?function) (\w+)/gu)];
        return names.map(([, name]) =>
          `export async function ${name}(){return {ok:false,enabled:false,error:"Энэ үйлдэл шифрлэсэн горимд боломжгүй."}}`).join("\n");
      },
    },
  ],
  build: bundle("frame.tsx"),
});
let script = frame.output.find(f => f.type === "chunk").code.replaceAll("\x00", "\\x00").replace(/<\/script/gi, "<\\/script");
for (const [file, mime] of [["tmdb-logo.svg", "image/svg+xml"], ["gaming/kingdom.webp", "image/webp"]]) {
  const bytes = await readFile(resolve("public", file));
  script = script.replaceAll("/" + file, `data:${mime};base64,${bytes.toString("base64")}`);
}
const css = frame.output.filter(f => f.fileName.endsWith(".css")).map(f => f.source).join("\n");
if (!css || frame.output.some(f => f.type === "chunk" && !f.isEntry)) throw new Error("Incomplete private frame");
const digest = createHash("sha256").update(script).digest("base64");
const policy = `default-src 'none'; script-src 'sha256-${digest}'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'none'; base-uri 'none'; form-action 'none'`;
await writeFile(resolve(out, "frame.html"), `<!doctype html><html lang="mn"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${policy}"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Life</title><style>${css}</style></head><body><div id="root"></div><script>${script}</script></body></html>`);
const [host] = await build({ ...base,
  resolve: { ...base.resolve, alias: { "@serenity-kit/opaque": resolve("node_modules/@serenity-kit/opaque/esm/index.js") } },
  build: bundle("host.ts"),
});
await writeFile(resolve(out, "workspace.js"), host.output.find(f => f.type === "chunk").code);
await writeFile(resolve(out, "workspace.css"), await readFile("src/private/workspace.css"));
