import { coordinatorEnabled, readCoordinatedHead } from "@/lib/coordinator-client";
import { loadDocument } from "@/lib/db/storage";
import { normalizeSchedule } from "./schedule";

export const HEATER_PATH = "status/data.json";

export function unpackHeaterSchedule(payload: unknown) {
  return normalizeSchedule(payload && typeof payload === "object" && "data" in payload ? payload.data : payload);
}

export async function loadHeaterSchedule() {
  const row = coordinatorEnabled() ? await readCoordinatedHead(HEATER_PATH) : await loadDocument(HEATER_PATH);
  return unpackHeaterSchedule(row?.deleted ? null : row?.payload);
}
