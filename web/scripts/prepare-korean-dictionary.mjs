import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { gzipSync } from "node:zlib";

// Serve dictionary data as static files, separate from the JS bundle. In dev,
// TanStack routes /node_modules asset URLs through the application router.
const source = new URL("../node_modules/dictionary-ko/", import.meta.url);
const { version } = JSON.parse(await readFile(new URL("package.json", source), "utf8"));
if (version !== "2.0.0") throw new Error("Update the Korean worker URLs and license notices for the new dictionary version.");
const destination = new URL(`../public/dictionaries/korean/${version}/`, import.meta.url);
await mkdir(destination, { recursive: true });
await Promise.all(["index.aff", "index.dic"].map(async file => {
  const bytes = await readFile(new URL(file, source));
  await writeFile(new URL(`${file}.gz`, destination), gzipSync(bytes, { level: 9 }));
}));
await copyFile(new URL("license", source), new URL("license", destination));
