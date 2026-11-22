import { copyFile, mkdir, readFile } from "node:fs/promises";

// Keep OCR entirely on our origin. Nothing uploads the user's screenshot, and
// recognition does not depend on a public CDN being reachable at runtime.
const packages = new URL("../node_modules/", import.meta.url);
const version = async name => JSON.parse(await readFile(new URL(`${name}/package.json`, packages), "utf8")).version;
if (await version("tesseract.js") !== "7.0.0" || await version("tesseract.js-core") !== "7.0.0" ||
  await version("@tesseract.js-data/eng") !== "1.0.0") throw new Error("Update the speedup OCR asset version and URLs before upgrading Tesseract.");
const destination = new URL("../public/ocr/speedups-v2/", import.meta.url);
await mkdir(destination, { recursive: true });
const files = [
  ["tesseract.js/dist/worker.min.js", "worker.min.js"],
  ["tesseract.js/LICENSE.md", "TESSERACT-LICENSE.md"],
  ["tesseract.js-core/LICENSE", "CORE-LICENSE"],
  ["@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz", "eng.traineddata.gz"],
  ...["tesseract-core-lstm", "tesseract-core-simd-lstm", "tesseract-core-relaxedsimd-lstm"].flatMap(name =>
    ["wasm.js", "wasm"].map(extension => [`tesseract.js-core/${name}.${extension}`, `${name}.${extension}`])),
];
await Promise.all(files.map(([source, target]) => copyFile(new URL(source, packages), new URL(target, destination))));
