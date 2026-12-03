/**
 * Pulls UK supermarket prices from Open Food Facts' Open Prices into the `store_prices` cache.
 * Open Prices is a free, open (ODbL), crowd-sourced database: https://prices.openfoodfacts.org
 * Server-only.
 */

import { eq } from "drizzle-orm";
import { db } from "@/db";
import { storePrices, storePriceSyncs } from "@/db/schema";
import type { StoreKey } from "@/lib/shopping/aisles";
import { addDays, todayIso } from "@/lib/week";

const API = "https://prices.openfoodfacts.org/api/v1/prices";
const USER_AGENT = "recipe-cookbook/0.1 (household meal planner)";
const PAGE_SIZE = 100;
const MAX_PAGES = 10;
/** Older prices aren't worth comparing on. */
const LOOKBACK_DAYS = 730;
export const PRICE_SYNC_MAX_AGE_MS = 24 * 60 * 60 * 1000;

/**
 * How each chain's shops are named in OpenStreetMap (Open Prices matches the name as a
 * substring). Results are re-checked against these names so a stray match can't slip in.
 */
export const STORE_LOCATION_NAMES: Record<StoreKey, string[]> = {
  lidl: ["Lidl"],
  morrisons: ["Morrisons"],
  mands: ["Marks & Spencer", "Marks and Spencer", "M&S"],
};

type OpenPrice = {
  id: number;
  type: string;
  price: number;
  currency: string;
  date: string | null;
  price_is_discounted: boolean;
  product_code: string | null;
  product: {
    product_name: string | null;
    quantity: string | null;
    categories_tags: string[] | null;
  } | null;
  location: { osm_name: string | null } | null;
};

async function fetchPage(nameLike: string, page: number, signal: AbortSignal) {
  const params = new URLSearchParams({
    location__osm_address_country_code: "GB",
    location__osm_name__like: nameLike,
    currency: "GBP",
    type: "PRODUCT",
    // Yellow-sticker and short-lived offers would make a shop look cheaper than it is.
    price_is_discounted: "false",
    date__gte: addDays(todayIso(), -LOOKBACK_DAYS),
    order_by: "-date",
    size: String(PAGE_SIZE),
    page: String(page),
  });
  const res = await fetch(`${API}?${params}`, {
    headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
    signal,
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`Open Prices returned ${res.status}`);
  return (await res.json()) as { items: OpenPrice[]; pages: number };
}

function belongsTo(store: StoreKey, locationName: string | null | undefined): boolean {
  const n = (locationName ?? "").toLowerCase();
  return STORE_LOCATION_NAMES[store].some((s) => n.includes(s.toLowerCase()));
}

/** Fetch one store's recent prices and replace its cached rows. */
export async function syncStorePrices(store: StoreKey, signal: AbortSignal) {
  const rows = new Map<number, typeof storePrices.$inferInsert>();
  for (const nameLike of STORE_LOCATION_NAMES[store]) {
    for (let page = 1; page <= MAX_PAGES; page++) {
      const data = await fetchPage(nameLike, page, signal);
      for (const p of data.items) {
        const name = p.product?.product_name?.trim();
        if (!name || !p.date || p.currency !== "GBP" || p.price_is_discounted) continue;
        if (!(p.price > 0) || !belongsTo(store, p.location?.osm_name)) continue;
        rows.set(p.id, {
          id: p.id,
          store,
          productName: name,
          productCode: p.product_code,
          packSize: p.product?.quantity?.trim() || null,
          categories: p.product?.categories_tags ?? [],
          pricePence: Math.round(p.price * 100),
          seenOn: p.date,
          locationName: p.location?.osm_name ?? null,
        });
      }
      if (page >= data.pages) break;
    }
  }

  const values = [...rows.values()];
  const now = new Date();
  await db.batch([
    db.delete(storePrices).where(eq(storePrices.store, store)),
    ...(values.length ? [db.insert(storePrices).values(values).onConflictDoNothing()] : []),
    db
      .insert(storePriceSyncs)
      .values({ store, syncedAt: now, priceCount: values.length })
      .onConflictDoUpdate({
        target: storePriceSyncs.store,
        set: { syncedAt: now, priceCount: values.length },
      }),
  ]);
  return values.length;
}
