import { loadModule } from "hunspell-asm";
import { decodeDictionary, findMisspellings, type SpellingRequest, type SpellingResponse } from "./spelling";

function reply(message: SpellingResponse) {
  self.postMessage(message);
}

async function dictionaryFile(url: string) {
  const response = await fetch(url, { cache: "force-cache" });
  if (!response.ok) throw new Error("Гэгээрлийн толь бичиг ачаалалгүй байна");
  return decodeDictionary(await response.arrayBuffer());
}

async function start() {
  const [factory, aff, dic] = await Promise.all([
    loadModule(),
    dictionaryFile("/dictionaries/korean/2.0.0/index.aff.gz"),
    dictionaryFile("/dictionaries/korean/2.0.0/index.dic.gz"),
  ]);
  const affPath = factory.mountBuffer(aff);
  const dicPath = factory.mountBuffer(dic);
  const checker = factory.create(affPath, dicPath);
  factory.unmount(affPath);
  factory.unmount(dicPath);
  const cache = new Map<string, boolean>();
  self.onmessage = (event: MessageEvent<SpellingRequest>) => {
    try {
      const ranges = findMisspellings(event.data.text, word => {
        const cached = cache.get(word);
        if (cached !== undefined) return cached;
        const correct = checker.spell(word);
        if (cache.size >= 4000) cache.clear();
        cache.set(word, correct);
        return correct;
      });
      reply({ type: "result", id: event.data.id, ranges });
    } catch {
      reply({ type: "error" });
    }
  };
  reply({ type: "ready" });
}

// This worker is owned by the practice page; terminating it releases the WASM
// instance and dictionary. Only static assets are fetched, never answer text.
void start().catch(error => {
  console.error("Korean spelling dictionary initialization failed", error);
  reply({ type: "error" });
});
