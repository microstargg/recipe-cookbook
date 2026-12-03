/** Server-side loader for the shopping page's price comparison. */

import { inArray } from "drizzle-orm";
import { after } from "next/server";
import { db } from "@/db";
import { storePrices, storePriceSyncs } from "@/db/schema";
import { STORES, type StoreKey } from "@/lib/shopping/aisles";
import { PRICE_SYNC_MAX_AGE_MS, syncStorePrices } from "@/lib/shopping/open-prices";
import { comparePrices, type PriceComparison } from "@/lib/shopping/price-compare";
import { todayIso } from "@/lib/week";

const SYNC_TIMEOUT_MS = 60_000;
const PRICE_STORES = Object.keys(STORES) as StoreKey[];

export type PriceComparisonView =
  | (PriceComparison & {
      status: "ok";
      /** Oldest of the per-shop "last checked Open Prices" times, ISO; null if never. */
      checkedAt: string | null;
      /** A background refresh from Open Prices has been started. */
      refreshing: boolean;
    })
  | { status: "unavailable" };

/** One refresh at a time per server instance. */
let inFlight: Promise<void> | null = null;

function refreshInBackground(stores: StoreKey[]) {
  if (inFlight || !stores.length) return false;
  const run = async () => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), SYNC_TIMEOUT_MS);
    try {
      for (const s of stores) {
        try {
          await syncStorePrices(s, ctrl.signal);
        } catch (err) {
          console.warn(`[prices] Open Prices refresh failed for ${s}`, err);
        }
      }
    } finally {
      clearTimeout(timer);
      inFlight = null;
    }
  };
  inFlight = run();
  after(() => inFlight ?? undefined);
  return true;
}

export async function getPriceComparison(
  items: { key: string; name: string; aisle: string }[],
): Promise<PriceComparisonView> {
  try {
    const [syncs, prices] = await Promise.all([
      db.select().from(storePriceSyncs).where(inArray(storePriceSyncs.store, PRICE_STORES)),
      db
        .select({
          store: storePrices.store,
          productName: storePrices.productName,
          packSize: storePrices.packSize,
          categories: storePrices.categories,
          pricePence: storePrices.pricePence,
          seenOn: storePrices.seenOn,
        })
        .from(storePrices)
        .where(inArray(storePrices.store, PRICE_STORES)),
    ]);

    const syncedAt = new Map(syncs.map((s) => [s.store, s.syncedAt]));
    const stale = PRICE_STORES.filter((s) => {
      const at = syncedAt.get(s);
      return !at || Date.now() - at.getTime() > PRICE_SYNC_MAX_AGE_MS;
    });
    const refreshing = refreshInBackground(stale) || inFlight !== null;

    const times = PRICE_STORES.map((s) => syncedAt.get(s)?.getTime());
    const checkedAt = times.every((t) => t != null)
      ? new Date(Math.min(...(times as number[]))).toISOString()
      : null;

    const toPrice = items.filter((i) => i.aisle !== "pantry");
    const comparison = comparePrices(
      toPrice,
      prices.map((p) => ({ ...p, store: p.store as StoreKey })),
      PRICE_STORES,
      todayIso(),
    );
    return { status: "ok", ...comparison, checkedAt, refreshing };
  } catch (err) {
    // E.g. the price tables haven't been created yet. The list itself must still work.
    console.warn("[prices] comparison unavailable", err);
    return { status: "unavailable" };
  }
}
