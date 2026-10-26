/** Currencies that usually show whole units (no cents). */
const ZERO_DECIMAL = new Set(["MNT", "JPY", "KRW", "VND", "IDR", "HUF", "CLP"]);

export function formatMoney(
  amount: number,
  currency = "MNT",
  options?: { compact?: boolean; precise?: boolean },
): string {
  const zeroDecimal = ZERO_DECIMAL.has(currency.toUpperCase()) && !options?.precise;
  try {
    return new Intl.NumberFormat(undefined, {
      style: "currency",
      currencyDisplay: "narrowSymbol",
      currency,
      notation: options?.compact ? "compact" : "standard",
      maximumFractionDigits: options?.compact ? 1 : zeroDecimal ? 0 : 2,
      minimumFractionDigits: zeroDecimal || options?.precise ? 0 : undefined,
    }).format(amount);
  } catch {
    const n = zeroDecimal
      ? Math.round(amount).toLocaleString()
      : amount.toFixed(2);
    return `${n} ${currency}`;
  }
}

export function formatPercent(value: number): string {
  const sign = value > 0 ? "+" : "";
  return `${sign}${value.toFixed(0)}%`;
}

export function pluralDays(n: number): string {
  return n === 1 ? "1 day" : `${n} days`;
}

/** Informal compact amount: 7500 → "7.5k", 50000 → "50k". */
export function formatShortAmount(amount: number): string {
  const abs = Math.abs(amount);
  const sign = amount < 0 ? "-" : "";
  if (abs >= 1_000_000) {
    return `${sign}${trimShort(abs / 1_000_000)}m`;
  }
  if (abs >= 1000) {
    return `${sign}${trimShort(abs / 1000)}k`;
  }
  return `${sign}${Math.round(abs)}`;
}

function trimShort(n: number): string {
  return n.toFixed(1).replace(/\.0$/, "");
}
