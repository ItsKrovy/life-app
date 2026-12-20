import { openShadow, parseShadow, sealShadow, shadowDigest } from "../../../security-v2/shadow.ts";
import type { Edit } from "./store";

// Keep a per-tab encrypted draft separate from the immutable upload journal.
// Only the exact authenticated revision on which it was made can restore it.
const purpose = { kind: "pending", recordId: "browser-edits", keyEpoch: 1 } as const;
export function browserDraft(account: string, key: Uint8Array<ArrayBuffer>) {
  const scope = "life:shadow-v1:" + account;
  const slot = scope + ":browser-draft";
  let sequence = 0;
  async function parent(revision: number) {
    const pin = parseShadow(JSON.parse(localStorage.getItem(scope + ":snapshot") ?? "null"));
    if (pin.recordId !== "life-private" || pin.revision !== revision) throw new Error("shadow_stale");
    return shadowDigest(pin);
  }
  return {
    clear() { sequence++; sessionStorage.removeItem(slot); },
    async restore(revision: number) {
      const saved = sessionStorage.getItem(slot);
      if (!saved) return [];
      const envelope = parseShadow(JSON.parse(saved));
      if (envelope.revision !== revision + 1 || envelope.previous !== await parent(revision))
        throw new Error("shadow_stale");
      const bytes = await openShadow(key, account, purpose, envelope);
      try { return JSON.parse(new TextDecoder().decode(bytes)) as Edit[]; }
      finally { bytes.fill(0); }
    },
    async write(revision: number, edits: Edit[], check: () => void) {
      const ticket = ++sequence;
      const previous = await parent(revision);
      if (sequence !== ticket) return;
      check();
      const bytes = new TextEncoder().encode(JSON.stringify(edits.map(({ path, after }) => ({ path, after }))));
      try {
        const envelope = await sealShadow(key, account, {
          ...purpose, previous, revision: revision + 1, operationId: crypto.randomUUID(),
        }, bytes);
        check();
        if (sequence === ticket) sessionStorage.setItem(slot, JSON.stringify(envelope));
      } finally { bytes.fill(0); }
    },
  };
}
