import type { Concept, Kind, Question, Word } from "../lib/types";

/** Reviewed, deliberately constrained noun curriculum. Stable IDs survive wording changes. */
const entries = [
  ["water","물","water","mul"], ["rice","밥","cooked rice / a meal","bap"], ["tea","차","tea","cha"],
  ["person","사람","person","saram"], ["friend","친구","friend","chingu"], ["school","학교","school","hakgyo"],
  ["book","책","book","chaek"], ["house","집","house / home","jip"], ["coffee","커피","coffee","keopi"],
  ["apple","사과","apple","sagwa"], ["milk","우유","milk","uyu"], ["bread","빵","bread","ppang"],
  ["bag","가방","bag","gabang"], ["chair","의자","chair","uija"], ["table","탁자","table","takja"],
  ["student","학생","student","haksaeng"], ["teacher","선생님","teacher","seonsaengnim"], ["doctor","의사","doctor","uisa"],
  ["cat","고양이","cat","goyangi"], ["dog","개","dog","gae"], ["flower","꽃","flower","kkot"],
  ["mountain","산","mountain","san"], ["sea","바다","sea","bada"], ["river","강","river","gang"],
  ["bus","버스","bus","beoseu"], ["train","기차","train","gicha"], ["bicycle","자전거","bicycle","jajeongeo"],
  ["mother","어머니","mother","eomeoni"], ["father","아버지","father","abeoji"], ["family","가족","family","gajok"],
  ["time","시간","time","sigan"], ["day","날","day","nal"], ["night","밤","night","bam"],
  ["food","음식","food","eumsik"], ["fruit","과일","fruit","gwail"], ["vegetable","채소","vegetable","chaeso"],
  ["hospital","병원","hospital","byeongwon"], ["shop","가게","shop","gage"], ["park","공원","park","gongwon"],
  ["phone","전화","telephone","jeonhwa"], ["computer","컴퓨터","computer","keompyuteo"], ["photo","사진","photo","sajin"],
  ["music","음악","music","eumak"], ["movie","영화","movie","yeonghwa"], ["song","노래","song","norae"],
  ["money","돈","money","don"], ["clothes","옷","clothes","ot"], ["shoes","신발","shoes","sinbal"],
  ["weather","날씨","weather","nalssi"], ["rain","비","rain","bi"], ["snow","눈","snow","nun"],
  ["country","나라","country","nara"], ["city","도시","city","dosi"], ["street","길","road / path","gil"],
  ["pencil","연필","pencil","yeonpil"], ["paper","종이","paper","jongi"], ["clock","시계","clock / watch","sigye"],
  ["window","창문","window","changmun"], ["door","문","door","mun"], ["room","방","room","bang"],
] as const;
export function hasBatchim(text: string): boolean { return (text.charCodeAt(text.length - 1) - 0xac00) % 28 !== 0; }
export function copula(noun: string): string { return noun + (hasBatchim(noun) ? "이에요" : "예요"); }
export const CATALOG: Word[] = entries.map(([id, hangul, meaning, romanization]) => ({
  id: "word:" + id, hangul, meaning, romanization,
  explanation: `A common noun meaning ${meaning}. Learn it in Hangul first.`,
  example: copula(hangul) + ".", translation: (()=>{
    const noun=meaning.split(" / ")[0];
    const mass=["water","cooked rice","tea","coffee","milk","bread","time","night","food","fruit","music","money","clothes","shoes","weather","rain","snow","paper"];
    return `It is ${mass.includes(noun)?"":/^[aeiou]/i.test(noun)?"an ":"a "}${noun}.`;
  })(),
}));
export const CONCEPTS: Concept[] = [
  { id: "concept:hangul", title: "Hangul syllable blocks", explanation: "Read each block as one syllable. A final consonant is called batchim. Romanization is an optional aid, not a replacement for Hangul." },
  { id: "concept:copula", title: "Polite ‘is’ endings", explanation: "Attach 이에요 after a noun ending in a consonant and 예요 after a noun ending in a vowel. Korean can omit ‘it’ when context is clear. Keep the ending attached to the noun." },
  { id: "concept:topic", title: "Topic particles 은 / 는", explanation: "Use 은 after a final consonant and 는 after a vowel to mark a topic. Write the particle attached to its noun. A noun followed by the polite ‘is’ ending can describe the topic." },
];
export type Guidance = { questionId: string; accepted: string[]; rubric: string; materialIds: string[] };
export type Content = { words: Word[]; concepts: Concept[]; questions: Question[]; note: string };
export type Plan = { content: Content; guidance: Guidance[]; scope: string[] };
export function planActivity(kind: Kind, wordIds: string[], concepts: string[], reviewWords: string[] = []): Plan {
  const words = wordIds.map(id => CATALOG.find(w => w.id === id)!).filter(Boolean);
  const grammar = CONCEPTS.filter(c => concepts.includes(c.id));
  const questions: Question[] = []; const guidance: Guidance[] = [];
  const add = (word: Word, type: string, prompt: string, accepted: string[], conceptIds: string[] = []) => {
    const id = "q" + (questions.length + 1); const materialIds = [word.id, ...conceptIds];
    questions.push({ id, type, prompt, hint: type === "translation" ? "Recall the word from the vocabulary cards. Try writing it without romanization." : "Check the final consonant and the polite ending taught in this lesson.", materialIds, maxPoints: 10 });
    guidance.push({ questionId: id, accepted, materialIds, rubric: "Meaning first. Accept valid Korean variants and equivalent English meanings. Grade only the named concepts. 10 correct, 7 minor spelling/spacing issue, 4 partly correct, 0 unrelated. An ambiguous/flawed question earns 10 and is flagged." });
  };
  if (kind === "daily") {
    words.forEach((w, i) => {
      if (i === 2 && reviewWords.length) {
        const old = CATALOG.find(v => v.id === reviewWords[0]);
        if (old && concepts.includes("concept:topic")) {
          add(w, "short sentence production", `Write ‘It is ${w.meaning}’ in polite Korean, with the subject omitted. Review the polite-ending pattern you learned with ${old.hangul} (${old.meaning}).`, [copula(w.hangul)], ["concept:copula"]);
          questions[questions.length - 1].materialIds.push(old.id); guidance[guidance.length - 1].materialIds.push(old.id);
          return;
        }
      }
      add(w, "translation", `Write the Korean noun for ‘${w.meaning}’.`, [w.hangul]);
    });
  } else {
    const count = kind === "weekly" ? Math.min(10, words.length * (concepts.includes("concept:copula") ? 3 : 1)) : Math.min(3, words.length);
    for (let i = 0; i < count; i++) {
      const w = words[i % words.length]; const category = kind === "weekly" ? Math.floor(i / 2) : 0;
      if (category === 1 && concepts.includes("concept:copula")) add(w, "conjugation", `Attach the appropriate polite ‘is’ ending to ${w.hangul}.`, [copula(w.hangul)], ["concept:copula"]);
      else if (category === 2 && concepts.includes("concept:topic")) add(w, "particle choice", `Choose the topic particle for ${w.hangul}: 은 or 는. Write only the particle.`, [hasBatchim(w.hangul) ? "은" : "는"], ["concept:topic"]);
      else if (category === 3 && concepts.includes("concept:copula")) add(w, "error correction", `Correct the ending: ${w.hangul + (hasBatchim(w.hangul) ? "예요" : "이에요")}.`, [copula(w.hangul)], ["concept:copula"]);
      else if (category === 4 && concepts.includes("concept:copula")) add(w, "short sentence production", `Write ‘It is ${w.meaning}’ in polite Korean, with the subject omitted.`, [copula(w.hangul)], ["concept:copula"]);
      else add(w, "translation", i % 2 === 0 ? `Translate ${w.hangul} into English.` : `Write the Korean noun for ‘${w.meaning}’.`, i % 2 === 0 ? [w.meaning] : [w.hangul]);
    }
  }
  const scope = [...new Set([...wordIds, ...concepts, ...questions.flatMap(q => q.materialIds)])];
  return { content: { words: kind === "daily" ? words : [], concepts: kind === "daily" ? grammar : [], questions,
    note: kind === "weekly" ? `Frozen scope: ${words.length} words and ${grammar.length} taught concepts from completed lessons this week. ${questions.length} questions. Unsupported categories are omitted; verb conjugation beyond the taught copula is not tested.` : "Exactly three new words. Supporting Korean uses these words and explicitly taught endings/particles." }, guidance, scope };
}
