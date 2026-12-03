"use client";

import { useState } from "react";
import { STORES, type StoreKey } from "@/lib/shopping/aisles";
import { ONS_SOURCE_URL } from "@/lib/shopping/ons-prices";
import { formatPence, MIN_COMPARABLE } from "@/lib/shopping/price-compare";
import type { PriceComparisonView } from "@/lib/shopping/store-prices";
import { WHICH_BASKET } from "@/lib/shopping/which-levels";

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

function monthName(yyyyMm: string): string {
  return new Date(`${yyyyMm}-15T12:00:00Z`).toLocaleDateString("en-GB", { month: "long", year: "numeric" });
}

function levelText(level: number): string {
  const pct = Math.round((level - 1) * 100);
  if (pct === 0) return "about average";
  return pct < 0 ? `about ${-pct}% below average` : `about ${pct}% above average`;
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
  const hasShopPrices = c.stores.some((b) => b.pricedCount > 0);
  const usesWhich = c.stores.some((b) => b.levelFrom === "which");

  let headline: string;
  if (!c.stores.length || !c.coveredCount) {
    headline =
      c.refreshing && !c.checkedAt
        ? "Fetching supermarket prices…"
        : "No shop prices found for these items yet.";
  } else if (winner && runnerUp) {
    headline = `${STORES[winner.store]} looks cheapest: about ${formatPence(c.savingPence)} less than ${STORES[runnerUp.store]}.`;
  } else if (c.stores.length === 1) {
    headline = `Only ${STORES[c.stores[0].store]} has prices for these items so far.`;
  } else if (c.stores.filter((b) => b.eligible).length < 2) {
    headline = "Not enough prices yet to say which shop is cheapest.";
  } else {
    headline = "These shops come out about the same for this list.";
  }

  return (
    <section className="mt-3 rounded-xl border border-stone-200 bg-white p-4" aria-label="Cheapest shop">
      <h2 className="text-sm font-semibold uppercase tracking-wide text-stone-500">Cheapest shop this week</h2>
      <p className="mt-1 text-ink">{headline}</p>
      {c.coveredCount > 0 && (
        <p className="mt-0.5 text-xs text-stone-500">
          Estimated cost of {c.coveredCount} of {itemCount} items, one pack of each. Gaps are filled with
          estimates (marked “est.”), so treat totals as a rough guide.
        </p>
      )}

      {c.coveredCount > 0 && c.stores.length > 0 && (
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
                  {b.pricedCount} shop price{b.pricedCount === 1 ? "" : "s"}, {b.estimatedCount} est.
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
                <p className="text-xs text-stone-500">
                  Price level {levelText(b.level)}
                  {b.levelFrom === "which"
                    ? " (Which?)"
                    : b.levelFrom === "open-prices"
                      ? ` (from ${b.comparableCount} shared price${b.comparableCount === 1 ? "" : "s"})`
                      : " (unknown, assumed average)"}
                  {!b.eligible && c.stores.length > 1 && (
                    <span className="text-amber-700">
                      {" "}
                      · not ranked: needs {MIN_COMPARABLE} prices in common with other shops
                    </span>
                  )}
                </p>
              </li>
            );
          })}
        </ul>
      )}

      {missing.length > 0 && c.coveredCount > 0 && (
        <p className="mt-2 text-xs text-stone-500">
          No prices yet for: {missing.map((s) => STORES[s]).join(", ")}.
        </p>
      )}

      {c.unpriced.length > 0 && c.coveredCount > 0 && (
        <p className="mt-2 text-xs text-stone-500">
          Left out (no price anywhere): {c.unpriced.join(", ")}.
        </p>
      )}

      {c.coveredCount > 0 && (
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
          {c.items
            .filter((i) => i.estimateFrom || Object.keys(i.byStore).length)
            .map((i) => (
              <li key={i.key} className="py-2">
                <span className="text-ink">{i.name}</span>
                {i.ons && (
                  <span className="block text-xs text-stone-400">
                    No shop prices. UK average for “{i.ons.onsName}” ({i.ons.basis}): {formatPence(i.ons.pence)}
                  </span>
                )}
                <ul className="mt-0.5 space-y-0.5">
                  {c.stores.map((b) => {
                    const m = i.byStore[b.store];
                    const est = i.estimates[b.store];
                    return (
                      <li key={b.store} className="flex justify-between gap-2 text-xs text-stone-600">
                        <span className="min-w-0 truncate">
                          {STORES[b.store]}:{" "}
                          {m
                            ? `${m.productName}${m.packSize ? ` (${m.packSize})` : ""}, seen ${ago(m.seenOn)}`
                            : est != null
                              ? "estimated"
                              : "no price"}
                        </span>
                        <span className={`shrink-0 tabular-nums ${m ? "" : "text-stone-400"}`}>
                          {m ? formatPence(m.pricePence) : est != null ? `est. ${formatPence(est)}` : "–"}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              </li>
            ))}
        </ul>
      )}

      <p className="mt-3 text-xs text-stone-500">
        {hasShopPrices && (
          <>
            Shop prices are crowd-sourced from{" "}
            <a href="https://prices.openfoodfacts.org" target="_blank" rel="noopener noreferrer" className="text-accent underline">
              Open Food Facts Open Prices
            </a>{" "}
            (ODbL).{" "}
          </>
        )}
        {c.onsCount > 0 && c.onsMonth && (
          <>
            UK averages from the{" "}
            <a href={ONS_SOURCE_URL} target="_blank" rel="noopener noreferrer" className="text-accent underline">
              ONS
            </a>{" "}
            ({monthName(c.onsMonth)}, Open Government Licence).{" "}
          </>
        )}
        {usesWhich && (
          <>
            Shop price levels from{" "}
            <a href={WHICH_BASKET.url} target="_blank" rel="noopener noreferrer" className="text-accent underline">
              Which?
            </a>{" "}
            ({monthName(c.whichMonth)}, {WHICH_BASKET.itemCount}-item basket).{" "}
          </>
        )}
        {c.refreshing
          ? "Updating shop prices now…"
          : c.checkedAt
            ? `Shop prices checked ${checkedAgo(c.checkedAt)}.`
            : ""}
      </p>
    </section>
  );
}
