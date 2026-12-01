/** Dollars: whole from $100 up, two decimals under it. */
export function usd(amount: number): string {
  return `$${Math.abs(amount) >= 100 ? Math.round(amount) : amount.toFixed(2)}`;
}

const compact = (value: number) => (value >= 100 ? Math.round(value) : Math.round(value * 10) / 10);

/** An estimated token count, as ~12.4M. */
export function tokens(count: number): string {
  if (count >= 1e9) return `~${compact(count / 1e9)}B`;
  if (count >= 1e6) return `~${compact(count / 1e6)}M`;
  if (count >= 1e3) return `~${compact(count / 1e3)}K`;
  return `~${Math.round(count)}`;
}

/** A file size, as 3.2 GB. */
export function size(bytes: number): string {
  if (bytes >= 1e9) return `${compact(bytes / 1e9)} GB`;
  if (bytes >= 1e6) return `${compact(bytes / 1e6)} MB`;
  return `${compact(bytes / 1e3)} KB`;
}

/** A share, as 31% (under 1% as <1%). */
export function percent(share: number): string {
  return share > 0 && share < 0.01 ? "<1%" : `${Math.round(share * 100)}%`;
}
