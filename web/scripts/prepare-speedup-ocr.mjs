import { copyFile, mkdir, readFile } from "node:fs/promises";

// Keep OCR entirely on our origin. Nothing uploads the user's screenshot, and
// recognition does not depend on a public CDN being reachable at runtime.
const packages = new URL("../node_modules/", import.meta.url);
const version = async name => JSON.parse(await readFile(new URL(`${name}/package.json`, packages), "utf8")).version;
if (await version("tesseract.js") !== "7.0.0" || await version("tesseract.js-core") !== "7.0.0" ||
  await version("@tesseract.js-data/eng") !== "1.0.0") throw new Error("Update the speedup OCR asset version and URLs before upgrading Tesseract.");
const destination = new URL("../public/ocr/speedups-v1/", import.meta.url);
await mkdir(destination, { recursive: true });
const files = [
  ["tesseract.js/dist/worker.min.js", "worker.min.js"],
  ["tesseract.js/LICENSE.md", "TESSERACT-LICENSE.md"],
  ["tesseract.js-core/LICENSE", "CORE-LICENSE"],
  ["@tesseract.js-data/eng/4.0.0/eng.traineddata.gz", "eng.traineddata.gz"],
  // OEM.TESSERACT_ONLY uses the classic engine, with SIMD when available.
  ...["tesseract-core", "tesseract-core-simd", "tesseract-core-relaxedsimd"].flatMap(name =>
    ["wasm.js", "wasm"].map(extension => [`tesseract.js-core/${name}.${extension}`, `${name}.${extension}`])),
];
await Promise.all(files.map(([source, target]) => copyFile(new URL(source, packages), new URL(target, destination))));
