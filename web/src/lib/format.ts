/** Format MNT with thousand separators and ₮ suffix */
export function formatMNT(value: number, options?: { decimals?: number; compact?: boolean }): string {
  const decimals = options?.decimals ?? 2;
  if (options?.compact && Math.abs(value) >= 1_000_000) {
    if (Math.abs(value) >= 1_000_000_000) {
      return `${(value / 1_000_000_000).toFixed(2)}B ₮`;
    }
    return `${(value / 1_000_000).toFixed(2)}M ₮`;
  }
  return (
    new Intl.NumberFormat("en-US", {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    }).format(value) + " ₮"
  );
}

export function formatMNTShort(value: number): string {
  return formatMNT(value, { compact: true });
}

export function formatPercent(value: number, decimals = 2): string {
  return `${value.toFixed(decimals)}%`;
}

export function formatAge(years: number, months?: number): string {
  if (months !== undefined && months > 0) {
    return `${years}y ${months}m`;
  }
  return `${years} years`;
}
