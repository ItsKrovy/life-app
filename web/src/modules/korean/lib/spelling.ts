export type SpellingRange = { start: number; end: number };
export type SpellingRequest = { id: number; text: string };
export type SpellingResponse =
  | { type: "ready" }
  | { type: "error" }
  | { type: "result"; id: number; ranges: SpellingRange[] };

export async function decodeDictionary(buffer: ArrayBuffer): Promise<Uint8Array> {
  const bytes = new Uint8Array(buffer);
  // Some hosts serve .gz files with Content-Encoding: gzip, so fetch has already
  // decoded them. Detect the actual payload to avoid decompressing twice.
  if (bytes[0] !== 0x1f || bytes[1] !== 0x8b) return bytes;
  const stream = new Blob([buffer]).stream().pipeThrough(new DecompressionStream("gzip"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

// Keep offsets in the original string so normalization never changes the answer.
// Check complete Hangul words, including attached particles/endings. Skip mixed
// scripts, numbers, and unfinished compatibility jamo rather than flagging them.
export function findMisspellings(text: string, spell: (word: string) => boolean): SpellingRange[] {
  const ranges: SpellingRange[] = [];
  for (const match of text.matchAll(/[\p{L}\p{M}\p{N}_]+/gu)) {
    const word = match[0].normalize("NFC");
    if (!/^[가-힣]+$/u.test(word) || word.length > 64) continue;
    if (!spell(word)) ranges.push({ start: match.index, end: match.index + match[0].length });
  }
  return ranges;
}
