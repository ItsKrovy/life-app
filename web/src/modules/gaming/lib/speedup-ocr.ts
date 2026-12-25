import type { Block, Worker } from "tesseract.js";
import { parseSpeedupText, type SpeedupAmounts, type SpeedupType } from "./speedups";

const ASSET_PATH = "/ocr/speedups-v2";
export const MAX_SCREENSHOT_BYTES = 15 * 1024 * 1024;

export function validateSpeedupImage(file: File): string | undefined {
  if (!["image/png", "image/jpeg", "image/webp"].includes(file.type)) return "Choose a PNG, JPEG, or WebP screenshot.";
  if (file.size > MAX_SCREENSHOT_BYTES) return "Choose a screenshot smaller than 15 MB.";
  if (!file.size) return "This image is empty. Choose another screenshot.";
}

async function prepareImage(file: File): Promise<HTMLCanvasElement> {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    if (image.naturalWidth * image.naturalHeight > 24_000_000) throw new Error("24 саяас цөөн пикселтэй дэлгэцийн зураг сонгоно уу.");
    const scale = Math.min(3, 2400 / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(image.naturalWidth * scale) + 40;
    canvas.height = Math.round(image.naturalHeight * scale) + 40;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) throw new Error("Таны хөтөч дэлгэцийн зургийг бэлтгэж чадаагүй.");
    context.fillStyle = "#000";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 20, 20, canvas.width - 40, canvas.height - 40);
    // The totals screen uses light text on dark blue. A fixed luminance
    // threshold removes the background and yields black text on white.
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
    for (let i = 0; i < pixels.data.length; i += 4) {
      const brightness = pixels.data[i] * 0.299 + pixels.data[i + 1] * 0.587 + pixels.data[i + 2] * 0.114;
      const value = brightness > 160 && pixels.data[i + 3] > 128 ? 0 : 255;
      pixels.data[i] = pixels.data[i + 1] = pixels.data[i + 2] = value;
      pixels.data[i + 3] = 255;
    }
    context.putImageData(pixels, 0, 0);
    return canvas;
  } finally { URL.revokeObjectURL(url); }
}

/** Sparse OCR may split labels and totals into separate columns. Rejoin by Y,
 * never by category order, so a missing row cannot shift every later amount. */
function wordsByRows(blocks: Block[] | null) {
  const words = (blocks ?? []).flatMap(block => block.paragraphs.flatMap(paragraph => paragraph.lines.flatMap(line => line.words)))
    .filter(word => word.text.trim()).sort((a, b) => a.bbox.y0 - b.bbox.y0);
  const rows: { y: number; height: number; words: typeof words }[] = [];
  for (const word of words) {
    const height = word.bbox.y1 - word.bbox.y0;
    const y = (word.bbox.y0 + word.bbox.y1) / 2;
    const row = rows.find(row => Math.abs(row.y - y) < Math.max(8, Math.min(row.height, height) * 0.6));
    if (row) row.words.push(word);
    else rows.push({ y, height, words: [word] });
  }
  return rows.sort((a, b) => a.y - b.y).map(row => ({ ...row, words: row.words.sort((a, b) => a.bbox.x0 - b.bbox.x0) }));
}

async function readScreenshot<T>(file: File, signal: AbortSignal, onProgress: (message: string) => void,
  read: (worker: Worker, image: HTMLCanvasElement, psm: typeof import("tesseract.js").PSM, stopped: () => boolean) => Promise<T>): Promise<T> {
  const invalid = validateSpeedupImage(file);
  if (invalid) throw new Error(invalid);
  let worker: Worker | undefined;
  let stopped = false;
  let interrupt!: (reason: Error) => void;
  const interruption = new Promise<never>((_resolve, reject) => { interrupt = reject; });
  const abort = () => interrupt(new DOMException("Recognition cancelled.", "AbortError"));
  const timeout = window.setTimeout(() => interrupt(new Error("Таних нь хэтэрхий удаан үргэлжилсэн. Угаалсан дэлгэцийн зургийг туршаад үзээрэй эсвэл минут руу гар аргаар оруул.")), 90_000);
  signal.addEventListener("abort", abort, { once: true });
  if (signal.aborted) abort();
  try {
    return await Promise.race([interruption, (async () => {
      onProgress("Preparing screenshot…");
      const image = await prepareImage(file);
      if (signal.aborted || stopped) throw new DOMException("Recognition cancelled.", "AbortError");
      const { createWorker, OEM, PSM } = await import("tesseract.js");
      if (signal.aborted || stopped) throw new DOMException("Recognition cancelled.", "AbortError");
      onProgress("Loading text recognition…");
      worker = await createWorker("eng", OEM.LSTM_ONLY, {
        workerPath: `${ASSET_PATH}/worker.min.js`, corePath: ASSET_PATH, langPath: ASSET_PATH,
        workerBlobURL: false, cachePath: "life-speedups-lstm-eng-v2",
        logger: message => {
          if (!stopped && !signal.aborted && message.status === "recognizing text") {
            onProgress(`Reading speedups… ${Math.round(message.progress * 100)}%`);
          }
        },
        errorHandler: () => { /* The job rejection is displayed by the importer. */ },
      });
      if (signal.aborted || stopped) {
        await worker.terminate();
        throw new DOMException("Recognition cancelled.", "AbortError");
      }
      return read(worker, image, PSM, () => stopped);
    })()]);
  } finally {
    stopped = true;
    clearTimeout(timeout);
    signal.removeEventListener("abort", abort);
    if (worker) await worker.terminate().catch(() => {});
  }
}

export function recognizeGoldHeadCount(file: File, signal: AbortSignal) {
  return readScreenshot(file, signal, () => {}, async (worker, image, PSM) => {
    await worker.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_LINE, user_defined_dpi: "150" });
    return (await worker.recognize(image)).data.text.trim();
  });
}

export async function recognizeSpeedups(file: File, signal: AbortSignal, onProgress: (message: string) => void): Promise<Partial<SpeedupAmounts>> {
  return readScreenshot(file, signal, onProgress, async (worker, image, PSM, stopped) => {
    await worker.setParameters({ tessedit_pageseg_mode: PSM.SPARSE_TEXT, preserve_interword_spaces: "1", user_defined_dpi: "150" });
    const { data } = await worker.recognize(image, {}, { text: true, blocks: true });
    const rows = wordsByRows(data.blocks);
    const candidates = rows.flatMap(({ words }) => {
      let labelEnd = -1;
      words.forEach((word, index) => { if (/\b(?:speedups?|up)\b/i.test(word.text)) labelEnd = index; });
      if (labelEnd < 0) return [];

      // The game icon is separated from the label by more than a line height.
      // Ignore text OCR finds there while retaining words within the label.
      let labelStart = labelEnd;
      while (labelStart > 0) {
        const { bbox } = words[labelStart];
        const gap = bbox.x0 - words[labelStart - 1].bbox.x1;
        if (gap > bbox.y1 - bbox.y0) break;
        labelStart--;
      }
      const label = words.slice(labelStart, labelEnd + 1).map(word => word.text).join(" ");
      const category = Object.keys(parseSpeedupText(`${label}\n0m`))[0] as SpeedupType | undefined;
      return category ? [{ label, category, number: words.slice(labelEnd + 1) }] : [];
    });
    const text = candidates.filter(({ number }) => number.length > 0)
      .map(({ label, number }) => `${label} ${number.map(word => word.text).join(" ")}`).join("\n");
    const amounts = parseSpeedupText(rows.length ? text : data.text);

    // Re-read an unreadable total in isolation with a numeric alphabet.
    for (const { label, category, number } of candidates) {
      if (signal.aborted || stopped()) throw new DOMException("Recognition cancelled.", "AbortError");
      // Two conflicting rows must remain unresolved, including on retry.
      if (amounts[category] !== undefined || candidates.filter(value => value.category === category).length !== 1) continue;
      if (!number.length) continue;
      const left = Math.max(0, Math.min(...number.map(word => word.bbox.x0)) - 10);
      const top = Math.max(0, Math.min(...number.map(word => word.bbox.y0)) - 15);
      const bottom = Math.min(image.height, Math.max(...number.map(word => word.bbox.y1)) + 15);
      const crop = document.createElement("canvas");
      crop.width = image.width - left + 40;
      crop.height = bottom - top + 40;
      const context = crop.getContext("2d");
      if (!context) continue;
      context.fillStyle = "#fff";
      context.fillRect(0, 0, crop.width, crop.height);
      context.drawImage(image, left, top, image.width - left, bottom - top, 20, 20, image.width - left, bottom - top);
      await worker.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_LINE, tessedit_char_whitelist: "0123456789,m" });
      const result = await worker.recognize(crop);
      Object.assign(amounts, parseSpeedupText(`${label}\n${result.data.text}`));
    }
    return amounts;
  });
}
