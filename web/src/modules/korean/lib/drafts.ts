import type { Activity, Dashboard } from "./types";
const PREFIX="life:korean:draft:";
export type LocalDraft={revision:number;answers:Record<string,string>;savedAt:string};
function key(d:Dashboard,a:Activity) { return `${PREFIX}${d.ownerId}:${d.generation}:${a.id}`; }
export function readDraft(d:Dashboard,a:Activity):LocalDraft|null {
  try { const raw=localStorage.getItem(key(d,a)); if(!raw)return null; const v=JSON.parse(raw) as LocalDraft; return typeof v.revision==="number" && v.answers && Object.values(v.answers).every(x=>typeof x==="string") ? v : null; } catch { return null; }
}
export function writeDraft(d:Dashboard,a:Activity,answers:Record<string,string>) {
  try { localStorage.setItem(key(d,a),JSON.stringify({revision:a.revision,answers,savedAt:new Date().toISOString()})); } catch { /* UI still keeps the draft until navigation. */ }
}
export function removeDraft(d:Dashboard,a:Activity) { try {localStorage.removeItem(key(d,a));}catch{/* unavailable */} }
export function clearKoreanDrafts() {
  if(typeof localStorage==="undefined")return;
  try { for(let i=localStorage.length-1;i>=0;i--) {const k=localStorage.key(i);if(k?.startsWith(PREFIX))localStorage.removeItem(k);} }catch{/* unavailable */}
}
export function pruneDrafts(d:Dashboard) {
  try { const prefix=`${PREFIX}${d.ownerId}:${d.generation}:`;for(let i=localStorage.length-1;i>=0;i--) {const k=localStorage.key(i);if(k?.startsWith(PREFIX)&&!k.startsWith(prefix))localStorage.removeItem(k);} }catch{/* unavailable */}
}
