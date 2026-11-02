import assert from "node:assert/strict";
import { test } from "node:test";
import { gzipSync } from "node:zlib";
import { loadModule } from "hunspell-asm";
import ko from "dictionary-ko";
import { decodeDictionary, findMisspellings } from "./spelling";

test("dictionary downloads support raw gzip and HTTP-decoded responses", async () => {
  const original = new TextEncoder().encode("SET UTF-8\n한국어");
  const compressed = Uint8Array.from(gzipSync(original));
  assert.deepEqual(await decodeDictionary(compressed.buffer), original);
  assert.deepEqual(await decodeDictionary(original.buffer), original);
});

test("the real Korean dictionary checks words and endings without evaluating sentence grammar", async () => {
  const factory = await loadModule();
  const aff = factory.mountBuffer(ko.aff);
  const dic = factory.mountBuffer(ko.dic);
  const checker = factory.create(aff, dic);
  try {
    const text = "안녕하세요! 학교에 가요. 안녕하세욯, 됬어요 / 됐어요.";
    const ranges = findMisspellings(text, word => checker.spell(word));
    assert.deepEqual(ranges.map(({ start, end }) => text.slice(start, end)), ["안녕하세욯", "됬어요"]);
    assert.deepEqual(findMisspellings("먹어요 밥을 나는", word => checker.spell(word)), []);
  } finally {
    checker.dispose();
    factory.unmount(aff);
    factory.unmount(dic);
  }
});

test("tokenization preserves original offsets and skips unfinished or mixed words", () => {
  const decomposed = "사괗".normalize("NFD");
  const text = `🙂 ${decomposed}\n사괗! abc 한글ABC 123 ㅋㅋ ㅎ ${"가".repeat(65)}`;
  const seen: string[] = [];
  const ranges = findMisspellings(text, word => { seen.push(word); return false; });
  assert.deepEqual(seen, ["사괗", "사괗"]);
  assert.deepEqual(ranges.map(({ start, end }) => text.slice(start, end)), [decomposed, "사괗"]);
});
