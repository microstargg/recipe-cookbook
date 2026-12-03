import type { Metadata } from "next";
import { getShoppingList } from "@/actions/shopping";
import { PriceComparisonCard } from "@/components/shopping/price-comparison";
import { ShoppingList } from "@/components/shopping/shopping-list";
import { getPriceComparison } from "@/lib/shopping/store-prices";

export const metadata: Metadata = { title: "Shopping list" };

export default async function ShoppingPage({
  searchParams,
}: {
  searchParams: Promise<{ week?: string }>;
}) {
  const { week } = await searchParams;
  const list = await getShoppingList(week);
  const prices = list.items.length ? await getPriceComparison(list.items) : null;
  return (
    <ShoppingList
      list={list}
      priceComparison={prices ? <PriceComparisonCard comparison={prices} /> : null}
    />
  );
}
