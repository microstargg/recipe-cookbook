/** Server-side loader for the shopping page's price comparison. */

import { inArray } from "drizzle-orm";
import { after } from "next/server";
import { db } from "@/db";
import { storePrices, storePriceSyncs } from "@/db/schema";
import { STORES, type StoreKey } from "@/lib/shopping/aisles";
import { PRICE_SYNC_MAX_AGE_MS, syncStorePrices } from "@/lib/shopping/open-prices";
import { buildOnsTable, matchOnsItem, ONS_DATA_BASE, type OnsTable } from "@/lib/shopping/ons-prices";
import { comparePrices, type PriceComparison } from "@/lib/shopping/price-compare";
import { WHICH_BASKET, whichLevels } from "@/lib/shopping/which-levels";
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
      /** Month of the ONS average prices used, "YYYY-MM"; null if they couldn't be loaded. */
      onsMonth: string | null;
      /** Month of the Which? comparison used for shop price levels, "YYYY-MM". */
      whichMonth: string;
    })
  | { status: "unavailable" };

const ONS_TIMEOUT_MS = 5000;

/** ONS average prices; the files change monthly, so Next's data cache keeps them for a day. */
let onsCache: { at: number; table: OnsTable } | null = null;

async function loadOnsTable(): Promise<OnsTable | null> {
  // The page refreshes every few seconds while shopping; don't re-parse the CSVs each time.
  if (onsCache && Date.now() - onsCache.at < 3_600_000) return onsCache.table;
  try {
    const get = async (file: string) => {
      const res = await fetch(`${ONS_DATA_BASE}/${file}`, {
        next: { revalidate: 86_400 },
        signal: AbortSignal.timeout(ONS_TIMEOUT_MS),
      });
      if (!res.ok) throw new Error(`${file}: ${res.status}`);
      return res.text();
    };
    const [avg, meta] = await Promise.all([get("avgprice.csv"), get("metadata.csv")]);
    const table = buildOnsTable(avg, meta);
    if (!table.items.size) return null;
    onsCache = { at: Date.now(), table };
    return table;
  } catch (err) {
    console.warn("[prices] ONS average prices unavailable", err);
    return null;
  }
}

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
  items: { key: string; name: string; quantity: string; aisle: string }[],
): Promise<PriceComparisonView> {
  try {
    const [syncs, prices, ons] = await Promise.all([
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
      loadOnsTable(),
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
      {
        ons: ons ? (key, quantity) => matchOnsItem(ons, key, quantity) : undefined,
        whichLevels: whichLevels(),
      },
    );
    return {
      status: "ok",
      ...comparison,
      checkedAt,
      refreshing,
      onsMonth: ons ? ons.month.slice(0, 7) : null,
      whichMonth: WHICH_BASKET.month,
    };
  } catch (err) {
    // E.g. the price tables haven't been created yet. The list itself must still work.
    console.warn("[prices] comparison unavailable", err);
    return { status: "unavailable" };
  }
}
