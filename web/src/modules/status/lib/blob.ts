import { loadDocument } from "@/lib/db/storage";
import { normalizeSchedule } from "./schedule";
export async function loadHeaterSchedule() {
  const row = await loadDocument("status/data.json");
  const payload = row?.payload;
  return normalizeSchedule(payload && typeof payload === "object" && "data" in payload ? payload.data : payload);
}
