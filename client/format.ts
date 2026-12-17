/** Dollars: whole from $100 up, two decimals under it. `estimated` puts a "~" in front. */
export function usd(amount: number, estimated = false): string {
  return `${estimated ? "~" : ""}$${Math.abs(amount) >= 100 ? Math.round(amount) : amount.toFixed(2)}`;
}

/** A plan's price: always whole dollars. */
export const planUsd = (amount: number): string => `$${Math.round(amount)}`;

const compact = (value: number) => (value >= 100 ? Math.round(value) : Math.round(value * 10) / 10);

/** A token count, as 12.4M. */
export function tokens(count: number): string {
  if (count >= 1e9) return `${compact(count / 1e9)}B`;
  if (count >= 1e6) return `${compact(count / 1e6)}M`;
  if (count >= 1e3) return `${compact(count / 1e3)}K`;
  return `${Math.round(count)}`;
}

/** A share, as 31% (under 1% as <1%). */
export function percent(share: number): string {
  return share > 0 && share < 0.01 ? "<1%" : `${Math.round(share * 100)}%`;
}
