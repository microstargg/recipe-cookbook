/**
 * Match shopping-list items to cached supermarket prices and work out which shop is cheapest.
 * Pure and client-safe.
 *
 * The basket is "one pack of each item": recipe amounts (e.g. 2 tbsp) don't map onto pack sizes
 * reliably, and you buy whole packs anyway.
 */

import { normalizeIngredientName } from "@/lib/shopping/aggregate";
import type { StoreKey } from "@/lib/shopping/aisles";

export type CachedPrice = {
  store: StoreKey;
  productName: string;
  packSize: string | null;
  categories: string[];
  pricePence: number;
  seenOn: string;
};

export type PriceMatch = {
  productName: string;
  packSize: string | null;
  pricePence: number;
  seenOn: string;
};

export type ItemPrices = {
  key: string;
  name: string;
  byStore: Partial<Record<StoreKey, PriceMatch>>;
};

export type StoreBasket = {
  store: StoreKey;
  /**
   * Estimated cost of every item that any shop has a price for: this shop's own prices where
   * it has them, otherwise the other shops' average price scaled by how pricey this shop is.
   */
  estimatedTotalPence: number;
  /** Items this shop has its own price for. */
  pricedCount: number;
  /** Of those, items another shop also has a price for (what the comparison rests on). */
  comparableCount: number;
  /** Enough overlap with the other shops to take part in "cheapest". */
  eligible: boolean;
  oldestSeenOn: string | null;
  newestSeenOn: string | null;
};

export type PriceComparison = {
  stores: StoreBasket[];
  items: ItemPrices[];
  /** Items at least one shop has a price for; every basket total covers exactly these. */
  pricedCount: number;
  /** Items no shop has a price for (left out of the totals). */
  unpriced: string[];
  cheapest: StoreKey | null;
  /** How much the cheapest saves over the next cheapest eligible shop (estimated). */
  savingPence: number;
};

/** A shop needs this many items in common with other shops before we'll call it cheapest. */
export const MIN_COMPARABLE = 3;
/** Prices older than this are only used when nothing newer matches. */
const PREFER_WITHIN_DAYS = 365;
/** A product name may add at most this many words to the item ("Brown onions" for "onion"). */
const MAX_EXTRA_WORDS = 3;

/**
 * Extra words that make a product something else: "Coconut milk" isn't milk, "Banana chips"
 * aren't bananas, "Chicken pesto pasta" is a ready meal. Only counts when the item lacks the word.
 */
const CHANGES_PRODUCT = new Set(
  [
    "evaporated", "condensed", "powder", "coconut", "oat", "almond", "soya", "soy", "rice",
    "chips", "crisps", "rings", "bites", "bar", "cake", "biscuit", "cookie", "chocolate",
    "flavour", "flavoured", "mini", "bbq", "vegetarian", "vegan", "plant", "meat",
    "meal", "ready", "pot", "salad", "sandwich", "wrap", "pie", "bake", "soup", "lasagne",
    "cannelloni", "dauphinoise", "gratin", "pizza", "curry", "kiev", "nugget", "dip", "sauce",
    "chicken", "beef", "pork", "lamb", "fish", "salmon", "tuna", "prawn", "ham", "bacon",
    "sausage", "ricotta", "mozzarella", "pesto", "juice", "drink", "smoothie",
  ].map((w) => normalizeIngredientName(w)),
);

const NOISE = new Set([
  "and", "with", "of", "the", "in", "a", "x", "pack", "british", "uk", "fresh", "organic",
  "g", "kg", "ml", "l", "cl", "pk", "loose", "essential", "everyday", "value", "finest",
]);

function words(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/&/g, " and ")
    .split(/[^a-zà-ÿ]+/)
    .filter((w) => w.length > 1 && !NOISE.has(w))
    .map((w) => normalizeIngredientName(w))
    .filter(Boolean);
}

function categoryHeads(categories: string[]): Set<string> {
  const heads = new Set<string>();
  for (const c of categories) {
    const parts = words(c.replace(/^[a-z]{2}:/, "").replace(/-/g, " "));
    if (parts.length) heads.add(parts[parts.length - 1]);
  }
  return heads;
}

/**
 * Lower is a closer match; null means no match. Every word of the item must be in the product
 * name, and the product must actually *be* the item: same last word ("Brown Onions" for onion),
 * or a category ending in it ("Chicken Breast Fillets" is in en:chicken-breasts). That keeps
 * "Cheese & Onion Crisps" from counting as onions.
 */
export function matchScore(itemKey: string, price: Pick<CachedPrice, "productName" | "categories">): number | null {
  const item = words(itemKey);
  if (!item.length) return null;
  const product = words(price.productName);
  if (!product.length) return null;
  const productSet = new Set(product);
  if (!item.every((w) => productSet.has(w))) return null;
  const itemSet = new Set(item);
  const extras = [...productSet].filter((w) => !itemSet.has(w));
  if (extras.length > MAX_EXTRA_WORDS || extras.some((w) => CHANGES_PRODUCT.has(w))) return null;
  const head = item[item.length - 1];
  if (product[product.length - 1] === head) return extras.length;
  if (extras.length <= 1 && categoryHeads(price.categories).has(head)) return extras.length + 1;
  return null;
}

function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);
}

/** Closest match, then prefer recent prices, then the cheapest pack. */
function bestMatch(itemKey: string, prices: CachedPrice[], today: string): PriceMatch | undefined {
  let bestScore = Infinity;
  let candidates: CachedPrice[] = [];
  for (const p of prices) {
    const s = matchScore(itemKey, p);
    if (s == null || s > bestScore) continue;
    if (s < bestScore) {
      bestScore = s;
      candidates = [];
    }
    candidates.push(p);
  }
  if (!candidates.length) return undefined;
  const recent = candidates.filter((p) => daysBetween(p.seenOn, today) <= PREFER_WITHIN_DAYS);
  const pool = recent.length ? recent : candidates;
  const pick = pool.reduce((a, b) =>
    b.pricePence < a.pricePence || (b.pricePence === a.pricePence && b.seenOn > a.seenOn) ? b : a,
  );
  return {
    productName: pick.productName,
    packSize: pick.packSize,
    pricePence: pick.pricePence,
    seenOn: pick.seenOn,
  };
}

export function comparePrices(
  items: { key: string; name: string }[],
  prices: CachedPrice[],
  stores: StoreKey[],
  today: string,
): PriceComparison {
  const byStore = new Map<StoreKey, CachedPrice[]>(stores.map((s) => [s, []]));
  for (const p of prices) byStore.get(p.store)?.push(p);

  const itemPrices: ItemPrices[] = items.map((i) => {
    const row: ItemPrices = { key: i.key, name: i.name, byStore: {} };
    for (const s of stores) {
      const m = bestMatch(i.key, byStore.get(s)!, today);
      if (m) row.byStore[s] = m;
    }
    return row;
  });

  // Only shops with at least one price for this list take part.
  const compared = stores.filter((s) => itemPrices.some((i) => i.byStore[s]));
  const priced = itemPrices.filter((i) => compared.some((s) => i.byStore[s]));
  const mean = new Map(
    priced.map((i) => {
      const ps = compared.flatMap((s) => (i.byStore[s] ? [i.byStore[s]!.pricePence] : []));
      return [i.key, ps.reduce((a, b) => a + b, 0) / ps.length];
    }),
  );
  const pricedElsewhere = (i: ItemPrices, s: StoreKey) =>
    compared.some((o) => o !== s && i.byStore[o]);

  const baskets: StoreBasket[] = compared.map((s) => {
    const own = priced.filter((i) => i.byStore[s]);
    const comparable = own.filter((i) => pricedElsewhere(i, s));
    // Price level vs the average shop on shared items: 0.9 means about 10% cheaper.
    const sumOwn = comparable.reduce((t, i) => t + i.byStore[s]!.pricePence, 0);
    const sumMean = comparable.reduce((t, i) => t + mean.get(i.key)!, 0);
    const level = comparable.length && sumMean > 0 ? sumOwn / sumMean : 1;
    const estimate =
      own.reduce((t, i) => t + i.byStore[s]!.pricePence, 0) +
      priced.filter((i) => !i.byStore[s]).reduce((t, i) => t + mean.get(i.key)! * level, 0);
    const dates = own.map((i) => i.byStore[s]!.seenOn).sort();
    return {
      store: s,
      estimatedTotalPence: Math.round(estimate),
      pricedCount: own.length,
      comparableCount: comparable.length,
      eligible: comparable.length >= MIN_COMPARABLE,
      oldestSeenOn: dates[0] ?? null,
      newestSeenOn: dates[dates.length - 1] ?? null,
    };
  });

  baskets.sort(
    (a, b) => Number(b.eligible) - Number(a.eligible) || a.estimatedTotalPence - b.estimatedTotalPence,
  );

  let cheapest: StoreKey | null = null;
  let savingPence = 0;
  const eligible = baskets.filter((b) => b.eligible);
  if (eligible.length >= 2 && eligible[0].estimatedTotalPence < eligible[1].estimatedTotalPence) {
    cheapest = eligible[0].store;
    savingPence = eligible[1].estimatedTotalPence - eligible[0].estimatedTotalPence;
  }

  return {
    stores: baskets,
    items: itemPrices,
    pricedCount: priced.length,
    unpriced: itemPrices.filter((i) => Object.keys(i.byStore).length === 0).map((i) => i.name),
    cheapest,
    savingPence,
  };
}

export function formatPence(p: number): string {
  return `£${(p / 100).toFixed(2)}`;
}
