// Apply the domain calculation's changes to the original document. Normalizers
// supply defaults and omit fields from newer clients, so never save their whole
// output as a substitute for the source. Unchanged slots keep exact JSON text.
type Fields = Record<string, unknown>;
const object = (value: unknown): value is Fields =>
  value !== null && typeof value === "object" && !Array.isArray(value);

function byId(rows: unknown[]) {
  const map = new Map<string, Fields>();
  for (const row of rows) {
    if (!object(row)) throw new Error("invalid_shadow");
    // Electricity invoices are keyed by the original SMS, not a generated row ID.
    const id = row.id ?? (typeof row.cycleEnd === "string" ? row.smsId : undefined);
    if (typeof id !== "string" || !id || map.has(id)) throw new Error("invalid_shadow");
    map.set(id, row);
  }
  return map;
}

function changes(raw: unknown, before: unknown, after: unknown): unknown {
  if (before === after || JSON.stringify(before) === JSON.stringify(after)) return raw;
  if (Array.isArray(before) && Array.isArray(after) && Array.isArray(raw) &&
      [...before, ...after, ...raw].some(object)) {
    // Ordered, unkeyed schedules can be replaced only if normalization
    // preserved every original field and array position.
    if (JSON.stringify(raw) === JSON.stringify(before) &&
        [...before, ...after].every(row => object(row) && !("id" in row) && !("smsId" in row))) return after;
    const original = byId(raw), base = byId(before);
    if (original.size !== base.size || [...base.keys()].some(id => !original.has(id))) throw new Error("invalid_shadow");
    return [...byId(after)].map(([id, row]) => base.has(id) ? changes(original.get(id), base.get(id), row) : row);
  }
  if (object(before) && object(after)) {
    const original = object(raw) ? raw : {};
    const next = { ...original };
    for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
      if (key === "__proto__") throw new Error("invalid_shadow");
      if (Object.hasOwn(after, key)) next[key] = changes(original[key], before[key], after[key]);
      else delete next[key];
    }
    return next;
  }
  return after;
}

// Refuse an edit if an untouched JSON number would change value during a JS
// round trip. PostgreSQL JSONB uses ordinary decimals, including trailing zeros.
export function checkShadowNumbers(text: string) {
  for (const [token] of text.matchAll(/"(?:[^"\\]|\\.)*"|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/gu)) {
    if (token.startsWith('"')) continue;
    const decimal = (input: string) => {
      const [mantissa, exp] = input.toLowerCase().split("e");
      const digits = mantissa.replace("-", "").replace(".", "").replace(/^0+/u, "");
      const significant = digits.replace(/0+$/u, "");
      const power = Number(exp ?? 0) - (mantissa.split(".")[1]?.length ?? 0) + digits.length - significant.length;
      return significant ? [input.startsWith("-"), significant, power].join("/") : "0";
    };
    if (!Number.isFinite(Number(token)) || decimal(token) !== decimal(String(Number(token)))) throw new Error("invalid_shadow");
  }
}

export function patchShadowDocument(text: string, before: unknown, after: unknown, updatedAt: string, field: "data" | "settings" = "data") {
  if (before === after) return text;
  checkShadowNumbers(text);
  const source = JSON.parse(text);
  const wrapped = Object.hasOwn(source, field);
  if (!wrapped && field === "settings") throw new Error("invalid_shadow");
  const next = changes(wrapped ? source[field] : source, before, after);
  if (!object(next)) throw new Error("invalid_shadow");
  const data = field === "settings" ? next : { ...next, updatedAt };
  return JSON.stringify(wrapped ? { ...source, updatedAt, [field]: data } : data);
}
