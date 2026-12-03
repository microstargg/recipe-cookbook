/**
 * How pricey each chain is overall, from Which?'s monthly supermarket price comparison
 * (the same basket of everyday items priced at each chain). Only the published headline basket
 * totals are used, typed in by hand: update this once a month from
 * https://www.which.co.uk/reviews/supermarkets/article/supermarket-price-comparison-aPpYp9j1MFin
 *
 * Which? doesn't cover M&S; shops missing here fall back to the level worked out from Open Prices.
 * Client-safe.
 */

import type { StoreKey } from "@/lib/shopping/aisles";

export const WHICH_BASKET = {
  /** Month the totals are for. */
  month: "2026-10",
  itemCount: 87,
  /** Basket totals in pounds, without loyalty-card prices. */
  totals: {
    lidl: 157.21,
    morrisons: 186.77,
  } as Partial<Record<StoreKey, number>>,
  url: "https://www.which.co.uk/reviews/supermarkets/article/supermarket-price-comparison-aPpYp9j1MFin",
};

/**
 * Each listed shop's basket total over the average of the listed shops: under 1 is cheaper than
 * average. ONS average prices are a whole-market average, so this scales them sensibly.
 */
export function whichLevels(): Partial<Record<StoreKey, number>> {
  const entries = Object.entries(WHICH_BASKET.totals) as [StoreKey, number][];
  if (entries.length < 2) return {};
  const mean = entries.reduce((t, [, v]) => t + v, 0) / entries.length;
  return Object.fromEntries(entries.map(([s, v]) => [s, v / mean]));
}
