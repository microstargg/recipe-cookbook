"use client";

import { useState } from "react";
import { STORES, type StoreKey } from "@/lib/shopping/aisles";
import { formatPence, MIN_COMPARABLE } from "@/lib/shopping/price-compare";
import type { PriceComparisonView } from "@/lib/shopping/store-prices";

/** Prices seen longer ago than this get flagged as possibly out of date. */
const OLD_AFTER_DAYS = 180;

function daysAgo(iso: string): number {
  return Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 86_400_000));
}

function ago(iso: string): string {
  const d = daysAgo(iso);
  if (d === 0) return "today";
  if (d === 1) return "yesterday";
  if (d < 14) return `${d} days ago`;
  if (d < 60) return `${Math.round(d / 7)} weeks ago`;
  if (d < 365) return `${Math.round(d / 30)} months ago`;
  return "over a year ago";
}

function checkedAgo(iso: string): string {
  const mins = Math.floor((Date.now() - Date.parse(iso)) / 60_000);
  if (mins < 60) return "under an hour ago";
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? "" : "s"} ago`;
  return ago(iso);
}

function shortDate(iso: string): string {
  return new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
}

export function PriceComparisonCard({ comparison: c }: { comparison: PriceComparisonView }) {
  const [open, setOpen] = useState(false);

  if (c.status !== "ok") {
    return (
      <p className="mt-3 rounded-xl border border-stone-200 bg-white px-4 py-3 text-sm text-stone-500">
        Shop price comparison isn&apos;t available right now.
      </p>
    );
  }

  const allStores = Object.keys(STORES) as StoreKey[];
  const missing = allStores.filter((s) => !c.stores.some((b) => b.store === s));
  const itemCount = c.items.length;
  const winner = c.cheapest ? c.stores.find((b) => b.store === c.cheapest) : undefined;
  const runnerUp = c.cheapest ? c.stores.find((b) => b.store !== c.cheapest && b.eligible) : undefined;

  let headline: string;
  if (!c.stores.length) {
    headline =
      c.refreshing && !c.checkedAt
        ? "Fetching supermarket prices…"
        : "No shop prices found for these items yet.";
  } else if (winner && runnerUp) {
    headline = `${STORES[winner.store]} looks cheapest: about ${formatPence(c.savingPence)} less than ${STORES[runnerUp.store]}.`;
  } else if (c.stores.length === 1) {
    headline = `Only ${STORES[c.stores[0].store]} has prices for these items so far.`;
  } else if (c.stores.filter((b) => b.eligible).length < 2) {
    headline = "Not enough overlapping prices yet to say which shop is cheapest.";
  } else {
    headline = "These shops come out about the same for this list.";
  }

  return (
    <section className="mt-3 rounded-xl border border-stone-200 bg-white p-4" aria-label="Cheapest shop">
      <h2 className="text-sm font-semibold uppercase tracking-wide text-stone-500">Cheapest shop this week</h2>
      <p className="mt-1 text-ink">{headline}</p>
      {c.stores.length > 0 && (
        <p className="mt-0.5 text-xs text-stone-500">
          Estimated cost of {c.pricedCount} of {itemCount} items. Where a shop has no price for an item, we use
          the other shops&apos; average, adjusted for how pricey that shop is on the items they share.
        </p>
      )}

      {c.stores.length > 0 && (
        <ul className="mt-3 space-y-2">
          {c.stores.map((b) => {
            const best = b.store === c.cheapest;
            const old = b.oldestSeenOn && daysAgo(b.oldestSeenOn) > OLD_AFTER_DAYS;
            return (
              <li
                key={b.store}
                className={`rounded-lg border px-3 py-2 ${best ? "border-sage bg-sage/10" : "border-stone-200"}`}
              >
                <div className="flex items-baseline justify-between gap-2">
                  <span className="font-medium text-ink">
                    {STORES[b.store]}
                    {best && (
                      <span className="ml-2 rounded-full bg-sage px-2 py-0.5 text-xs font-medium text-white">
                        Cheapest
                      </span>
                    )}
                  </span>
                  <span className="tabular-nums text-ink">~{formatPence(b.estimatedTotalPence)}</span>
                </div>
                <p className="mt-0.5 text-xs text-stone-500">
                  Own prices for {b.pricedCount} of {c.pricedCount}
                  {!b.eligible && c.stores.length > 1 && (
                    <span className="text-amber-700">
                      {" "}
                      · too few prices in common (needs {MIN_COMPARABLE}) to rank
                    </span>
                  )}
                  {b.oldestSeenOn && b.newestSeenOn && (
                    <>
                      {" · seen "}
                      {b.oldestSeenOn === b.newestSeenOn
                        ? ago(b.newestSeenOn)
                        : `${shortDate(b.oldestSeenOn)} – ${shortDate(b.newestSeenOn)}`}
                    </>
                  )}
                  {old && <span className="text-amber-700"> · some prices may be out of date</span>}
                </p>
              </li>
            );
          })}
        </ul>
      )}

      {missing.length > 0 && c.stores.length > 0 && (
        <p className="mt-2 text-xs text-stone-500">
          No prices yet for: {missing.map((s) => STORES[s]).join(", ")}.
        </p>
      )}

      {c.unpriced.length > 0 && c.stores.length > 0 && (
        <p className="mt-2 text-xs text-stone-500">
          Left out (no price at any shop): {c.unpriced.length} item{c.unpriced.length === 1 ? "" : "s"}.
        </p>
      )}

      {c.stores.length > 0 && (
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
          className="mt-2 min-h-[40px] text-sm text-accent"
        >
          {open ? "Hide item prices" : "Show item prices"}
        </button>
      )}

      {open && (
        <ul className="mt-1 divide-y divide-stone-100 text-sm">
          {c.items.map((i) => (
            <li key={i.key} className="py-2">
              <span className="text-ink">{i.name}</span>
              {Object.keys(i.byStore).length === 0 ? (
                <span className="block text-xs text-stone-400">No price found</span>
              ) : (
                <ul className="mt-0.5 space-y-0.5">
                  {c.stores.map((b) => {
                    const m = i.byStore[b.store];
                    return (
                      <li key={b.store} className="flex justify-between gap-2 text-xs text-stone-600">
                        <span className="min-w-0 truncate">
                          {STORES[b.store]}:{" "}
                          {m ? `${m.productName}${m.packSize ? ` (${m.packSize})` : ""}, seen ${ago(m.seenOn)}` : "no price"}
                        </span>
                        <span className="shrink-0 tabular-nums">{m ? formatPence(m.pricePence) : "–"}</span>
                      </li>
                    );
                  })}
                </ul>
              )}
            </li>
          ))}
        </ul>
      )}

      <p className="mt-3 text-xs text-stone-500">
        Estimate for one pack of each item, using crowd-sourced prices from{" "}
        <a
          href="https://prices.openfoodfacts.org"
          target="_blank"
          rel="noopener noreferrer"
          className="text-accent underline"
        >
          Open Food Facts Open Prices
        </a>{" "}
        (ODbL).{" "}
        {c.refreshing
          ? "Updating prices now…"
          : c.checkedAt
            ? `Prices checked ${checkedAgo(c.checkedAt)}.`
            : ""}{" "}
        Missing a price? You can add one from a receipt there.
      </p>
    </section>
  );
}
