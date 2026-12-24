import { toCrossJSON } from "seroval";

export function serverResult(result: unknown) {
  // TanStack Start treats the presence of an error key, even undefined, as a thrown value.
  return JSON.stringify(toCrossJSON({ result, context: {} }));
}
