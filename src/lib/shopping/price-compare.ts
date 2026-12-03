/**
 * Match shopping-list items to cached supermarket prices and work out which shop is cheapest.
 * Pure and client-safe.
 *
 * The basket is "one pack of each item": recipe amounts (e.g. 2 tbsp) don't map onto pack sizes
 * reliably, and you buy whole packs anyway. Gaps are filled with estimates: another shop's price
 * adjusted for how pricey this shop is, or for items no shop has, the ONS UK average price.
 */

import { normalizeIngredientName } from "@/lib/shopping/aggregate";
import type { StoreKey } from "@/lib/shopping/aisles";
import type { OnsMatch } from "@/lib/shopping/ons-prices";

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
  quantity: string;
  /** Real prices seen at each shop. */
  byStore: Partial<Record<StoreKey, PriceMatch>>;
  /** Estimated price at shops with no real price (all shops when `estimateFrom` is "ons"). */
  estimates: Partial<Record<StoreKey, number>>;
  /** "shops": from other shops' prices; "ons": from the ONS UK average; null: not in totals. */
  estimateFrom: "shops" | "ons" | null;
  /** For ONS estimates: which ONS item and amount the estimate is for. */
  ons?: OnsMatch;
};

export type StoreBasket = {
  store: StoreKey;
  /** Real prices plus estimates for every item in `coveredCount`. */
  estimatedTotalPence: number;
  /** Items this shop has a real price for. */
  pricedCount: number;
  /** Items in the total that are estimates. */
  estimatedCount: number;
  /** Real prices this shop shares with another shop. */
  comparableCount: number;
  /** Price level vs an average shop (0.9 = about 10% cheaper) and where it came from. */
  level: number;
  levelFrom: "which" | "open-prices" | "none";
  /** Enough evidence to take part in "cheapest". */
  eligible: boolean;
  oldestSeenOn: string | null;
  newestSeenOn: string | null;
};

export type PriceComparison = {
  stores: StoreBasket[];
  items: ItemPrices[];
  /** Items in every shop's total (real price somewhere, or an ONS average). */
  coveredCount: number;
  /** Of those, items priced only from the ONS average. */
  onsCount: number;
  /** Items with no price anywhere (left out of the totals). */
  unpriced: string[];
  cheapest: StoreKey | null;
  /** How much the cheapest saves over the next cheapest eligible shop (estimated). */
  savingPence: number;
};

export type CompareOptions = {
  /** Fallback price for items no shop has a price for. */
  ons?: (key: string, quantity: string) => OnsMatch | null;
  /** Shop price levels from Which?'s monthly comparison (see which-levels.ts). */
  whichLevels?: Partial<Record<StoreKey, number>>;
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
  items: { key: string; name: string; quantity: string }[],
  prices: CachedPrice[],
  stores: StoreKey[],
  today: string,
  options: CompareOptions = {},
): PriceComparison {
  const which = options.whichLevels ?? {};
  const byStore = new Map<StoreKey, CachedPrice[]>(stores.map((s) => [s, []]));
  for (const p of prices) byStore.get(p.store)?.push(p);

  const rows: ItemPrices[] = items.map((i) => {
    const row: ItemPrices = {
      key: i.key,
      name: i.name,
      quantity: i.quantity,
      byStore: {},
      estimates: {},
      estimateFrom: null,
    };
    for (const s of stores) {
      const m = bestMatch(i.key, byStore.get(s)!, today);
      if (m) row.byStore[s] = m;
    }
    return row;
  });

  const hasReal = (i: ItemPrices) => Object.keys(i.byStore).length > 0;
  // Shops take part if they have real prices for this list or a Which? price level.
  const compared = stores.filter((s) => which[s] != null || rows.some((i) => i.byStore[s]));

  // Open Prices level: this shop's real prices vs the average real price on items it shares.
  const rawMean = new Map(
    rows.filter(hasReal).map((i) => {
      const ps = Object.values(i.byStore).map((m) => m!.pricePence);
      return [i.key, ps.reduce((a, b) => a + b, 0) / ps.length];
    }),
  );
  const levels = new Map<StoreKey, { level: number; from: StoreBasket["levelFrom"]; comparable: number }>();
  for (const s of compared) {
    const comparable = rows.filter(
      (i) => i.byStore[s] && Object.keys(i.byStore).some((o) => o !== s),
    );
    const sumOwn = comparable.reduce((t, i) => t + i.byStore[s]!.pricePence, 0);
    const sumMean = comparable.reduce((t, i) => t + rawMean.get(i.key)!, 0);
    if (which[s] != null) levels.set(s, { level: which[s]!, from: "which", comparable: comparable.length });
    else if (comparable.length && sumMean > 0)
      levels.set(s, { level: sumOwn / sumMean, from: "open-prices", comparable: comparable.length });
    else levels.set(s, { level: 1, from: "none", comparable: comparable.length });
  }
  const levelOf = (s: StoreKey) => levels.get(s)?.level ?? 1;

  for (const i of rows) {
    if (hasReal(i)) {
      // Level-neutral price: each real price divided by its shop's level, averaged.
      const seen = Object.entries(i.byStore) as [StoreKey, PriceMatch][];
      const base = seen.reduce((t, [o, m]) => t + m.pricePence / levelOf(o), 0) / seen.length;
      for (const s of compared) if (!i.byStore[s]) i.estimates[s] = Math.round(base * levelOf(s));
      if (compared.some((s) => !i.byStore[s])) i.estimateFrom = "shops";
    } else {
      const ons = options.ons?.(i.key, i.quantity);
      if (!ons) continue;
      i.ons = ons;
      i.estimateFrom = "ons";
      for (const s of compared) i.estimates[s] = Math.round(ons.pence * levelOf(s));
    }
  }
  const covered = rows.filter((i) => hasReal(i) || i.estimateFrom === "ons");

  const baskets: StoreBasket[] = compared.map((s) => {
    const own = covered.filter((i) => i.byStore[s]);
    const total = covered.reduce((t, i) => t + (i.byStore[s]?.pricePence ?? i.estimates[s] ?? 0), 0);
    const dates = own.map((i) => i.byStore[s]!.seenOn).sort();
    const lv = levels.get(s)!;
    return {
      store: s,
      estimatedTotalPence: total,
      pricedCount: own.length,
      estimatedCount: covered.length - own.length,
      comparableCount: lv.comparable,
      level: lv.level,
      levelFrom: lv.from,
      eligible: covered.length > 0 && (lv.from === "which" || lv.comparable >= MIN_COMPARABLE),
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
    items: rows,
    coveredCount: covered.length,
    onsCount: covered.filter((i) => i.estimateFrom === "ons").length,
    unpriced: rows.filter((i) => !covered.includes(i)).map((i) => i.name),
    cheapest,
    savingPence,
  };
}

export function formatPence(p: number): string {
  return `£${(p / 100).toFixed(2)}`;
}
