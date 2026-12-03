/**
 * UK average prices from the Office for National Statistics (ONS) shopping prices comparison
 * tool, used as a fallback for items no supermarket has a crowd-sourced price for.
 * Data: https://github.com/onsdigital/cpi-items-actions (Open Government Licence v3.0),
 * updated monthly from the consumer prices survey. Parsing and matching are pure.
 */

import { normalizeIngredientName } from "@/lib/shopping/aggregate";

export const ONS_DATA_BASE = "https://raw.githubusercontent.com/onsdigital/cpi-items-actions/main";
export const ONS_SOURCE_URL =
  "https://www.ons.gov.uk/economy/inflationandpriceindices/articles/shoppingpricescomparisontool/latest";

export type OnsItem = {
  name: string;
  /** As the ONS quotes it: "1000 g", "each", "12 pack", "400 g". */
  size: string;
  pence: number;
};

export type OnsTable = {
  /** First day of the latest month with prices, e.g. "2026-10-01". */
  month: string;
  items: Map<string, OnsItem>;
};

export type OnsMatch = {
  onsName: string;
  /** What the estimate is for, e.g. "500 g" or "3 × each". */
  basis: string;
  pence: number;
};

/** Minimal RFC 4180 CSV parser (quoted fields, doubled quotes, CRLF). */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else field += ch;
  }
  if (field || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

/**
 * Build the table from `avgprice.csv` (ID_NAME, code, one column per month) and `metadata.csv`
 * (ID_NAME, ..., WEIGHT_SIZE, AVERAGE_PRICE). Uses each item's latest monthly price.
 */
export function buildOnsTable(avgPriceCsv: string, metadataCsv: string): OnsTable {
  const meta = parseCsv(metadataCsv);
  const mh = meta[0] ?? [];
  const mName = mh.indexOf("ID_NAME");
  const mSize = mh.indexOf("WEIGHT_SIZE");
  const mCat = mh.indexOf("Category1");
  const sizes = new Map<string, string>();
  for (const r of meta.slice(1)) {
    if (mCat >= 0 && r[mCat] !== "Groceries") continue;
    if (r[mName]) sizes.set(r[mName], r[mSize] ?? "");
  }

  const avg = parseCsv(avgPriceCsv);
  const header = avg[0] ?? [];
  const items = new Map<string, OnsItem>();
  let month = "";
  for (const r of avg.slice(1)) {
    const name = r[0];
    const size = sizes.get(name);
    if (!name || size == null) continue;
    for (let c = r.length - 1; c >= 2; c--) {
      const v = Number.parseFloat(r[c]);
      if (Number.isFinite(v) && v > 0) {
        items.set(name, { name, size, pence: Math.round(v * 100) });
        if (header[c] > month) month = header[c];
        break;
      }
    }
  }
  return { month, items };
}

/**
 * Shopping-list item → ONS item, for names that don't match on their own. Keys are normalized
 * ingredient names (singular, lowercase), as stored on shopping items.
 */
const ALIASES: Record<string, string> = {
  apple: "Apples - not cooking",
  bacon: "Pork - bacon (e.g. joint, rasher)",
  "smoked bacon": "Pork - bacon (e.g. joint, rasher)",
  "streaky bacon": "Pork - bacon (e.g. joint, rasher)",
  "back bacon": "Pork - bacon (e.g. joint, rasher)",
  pancetta: "Pork - bacon (e.g. joint, rasher)",
  "baked bean": "Baked beans",
  "kidney bean": "Beans - canned or jarred (excl. baked beans)",
  "black bean": "Beans - canned or jarred (excl. baked beans)",
  "cannellini bean": "Beans - canned or jarred (excl. baked beans)",
  "butter bean": "Beans - canned or jarred (excl. baked beans)",
  chickpeas: "Beans - canned or jarred (excl. baked beans)",
  "green bean": "Beans - fresh (excl. soya or edamame)",
  "beef mince": "Beef - minced or diced",
  "minced beef": "Beef - minced or diced",
  "lean beef mince": "Beef - minced or diced",
  "diced beef": "Beef - minced or diced",
  "stewing beef": "Beef - minced or diced",
  "braising steak": "Beef - minced or diced",
  steak: "Beef - steak or chops",
  "sirloin steak": "Beef - steak or chops",
  "rump steak": "Beef - steak or chops",
  "beef burger": "Beef - burgers",
  bread: "Bread - sliced white",
  "white bread": "Bread - sliced white",
  "wholemeal bread": "Bread - sliced wholemeal or brown",
  "brown bread": "Bread - sliced wholemeal or brown",
  sourdough: "Bread - gluten-free or premium (e.g. sourdough)",
  "sourdough bread": "Bread - gluten-free or premium (e.g. sourdough)",
  "burger bun": "Bread - rolls, baps or buns",
  "bread roll": "Bread - rolls, baps or buns",
  bun: "Bread - rolls, baps or buns",
  butter: "Butter - dairy (block or tub)",
  "unsalted butter": "Butter - dairy (block or tub)",
  "salted butter": "Butter - dairy (block or tub)",
  cheddar: "Cheese - Cheddar",
  "cheddar cheese": "Cheese - Cheddar",
  "mature cheddar": "Cheese - Cheddar",
  "grated cheese": "Cheese - Cheddar",
  cheese: "Cheese - Cheddar",
  brie: "Cheese - Brie",
  parmesan: "Cheese - parmesan and similar products",
  "parmigiano reggiano": "Cheese - parmesan and similar products",
  "grana padano": "Cheese - parmesan and similar products",
  "cream cheese": "Cheese - spreadable",
  "chicken breast": "Chicken - fillet or steak",
  "chicken fillet": "Chicken - fillet or steak",
  "chicken thigh": "Chicken - fillet or steak",
  "chicken thigh fillet": "Chicken - fillet or steak",
  chicken: "Chicken - whole",
  "whole chicken": "Chicken - whole",
  "cooked chicken": "Chicken - cooked (e.g. slices, chunks, or pieces)",
  ham: "Pork or ham - cooked (e.g. slices, chunks, or pieces)",
  "cooked ham": "Pork or ham - cooked (e.g. slices, chunks, or pieces)",
  chorizo: "Deli meats - continental (e.g. cured meats, salami, prosciutto)",
  salami: "Deli meats - continental (e.g. cured meats, salami, prosciutto)",
  prosciutto: "Deli meats - continental (e.g. cured meats, salami, prosciutto)",
  tuna: "Fish - canned tuna",
  "tinned tuna": "Fish - canned tuna",
  cod: "Fish - fresh cod",
  "cod fillet": "Fish - fresh cod",
  "white fish": "Fish - fresh cod",
  salmon: "Fish - fresh salmon",
  "salmon fillet": "Fish - fresh salmon",
  "smoked salmon": "Fish - smoked salmon or trout",
  prawn: "Seafood - frozen prawns and shrimps",
  "king prawn": "Seafood - frozen prawns and shrimps",
  "cooking sauce": "Sauces - cook-in or marinades",
  "double cream": "Cream - pouring and cooking (e.g. single, whipping)",
  "single cream": "Cream - pouring and cooking (e.g. single, whipping)",
  "whipping cream": "Cream - pouring and cooking (e.g. single, whipping)",
  cream: "Cream - pouring and cooking (e.g. single, whipping)",
  couscous: "Couscous - dry",
  egg: "Eggs - free-range",
  "free-range egg": "Eggs - free-range",
  "free range egg": "Eggs - free-range",
  flour: "Flour - self-raising",
  "self-raising flour": "Flour - self-raising",
  "plain flour": "Flour - self-raising",
  "frozen pea": "Peas - frozen",
  pea: "Peas - frozen",
  peas: "Peas - frozen",
  "mixed herb": "Herbs - dried",
  "dried oregano": "Herbs - dried",
  oregano: "Herbs - dried",
  "dried thyme": "Herbs - dried",
  "dried basil": "Herbs - dried",
  hummus: "Houmous",
  lamb: "Lamb - steaks, chops or fillets",
  "lamb chop": "Lamb - steaks, chops or fillets",
  "lamb steak": "Lamb - steaks, chops or fillets",
  "salad leaf": "Leafy salad bag",
  "mixed salad leaf": "Leafy salad bag",
  rocket: "Leafy salad bag",
  spinach: "Leafy salad bag",
  "baby spinach": "Leafy salad bag",
  mayonnaise: "Condiments - mayonnaise",
  mayo: "Condiments - mayonnaise",
  ketchup: "Condiments - tomato ketchup",
  "tomato ketchup": "Condiments - tomato ketchup",
  milk: "Milk - cow's (semi-skimmed, fresh)",
  "semi-skimmed milk": "Milk - cow's (semi-skimmed, fresh)",
  "whole milk": "Milk - cow's (whole, fresh)",
  "oat milk": "Milk - oat",
  mushroom: "Mushrooms",
  "chestnut mushroom": "Mushrooms",
  noodle: "Noodles - Asian-style",
  noodles: "Noodles - Asian-style",
  "egg noodle": "Noodles - Asian-style",
  "rice noodle": "Noodles - Asian-style",
  oats: "Oats or porridge",
  "porridge oats": "Oats or porridge",
  "rolled oats": "Oats or porridge",
  "red onion": "Onions",
  "brown onion": "Onions",
  "white onion": "Onions",
  "spring onion": "Onions",
  shallot: "Onions",
  pasta: "Pasta - dry",
  spaghetti: "Pasta - dry",
  penne: "Pasta - dry",
  fusilli: "Pasta - dry",
  rigatoni: "Pasta - dry",
  linguine: "Pasta - dry",
  tagliatelle: "Pasta - dry",
  macaroni: "Pasta - dry",
  orzo: "Pasta - dry",
  "red pepper": "Peppers",
  "yellow pepper": "Peppers",
  "green pepper": "Peppers",
  "bell pepper": "Peppers",
  "pork chop": "Pork - steak or chops",
  "pork steak": "Pork - steak or chops",
  "pork loin": "Pork - steak or chops",
  "pork tenderloin": "Pork - steak or chops",
  gammon: "Pork - gammon (e.g. joint, rasher)",
  sausage: "Pork sausages",
  "pork sausage": "Pork sausages",
  potato: "Potatoes - white",
  "baking potato": "Potatoes - baking (excl. frozen)",
  "new potato": "Potatoes - baby, new or salad",
  "baby potato": "Potatoes - baby, new or salad",
  "salad potato": "Potatoes - baby, new or salad",
  "sweet potato": "Potatoes - sweet",
  "maris piper potato": "Potatoes - white",
  rice: "Rice - basmati or jasmine",
  "basmati rice": "Rice - basmati or jasmine",
  "jasmine rice": "Rice - basmati or jasmine",
  "long grain rice": "Rice - basmati or jasmine",
  "microwave rice": "Rice - microwave",
  sugar: "Sugar - white",
  "caster sugar": "Sugar - white",
  "granulated sugar": "Sugar - white",
  sweetcorn: "Sweetcorn - canned or jarred",
  tomato: "Tomatoes",
  "cherry tomato": "Tomatoes",
  "plum tomato": "Tomatoes",
  "chopped tomato": "Tomatoes - canned or jarred",
  "chopped tomatoes": "Tomatoes - canned or jarred",
  "tinned tomato": "Tomatoes - canned or jarred",
  "canned tomato": "Tomatoes - canned or jarred",
  "plum tomatoes": "Tomatoes - canned or jarred",
  passata: "Tomatoes - canned or jarred",
  tortilla: "Wraps and tortillas (without filling)",
  "tortilla wrap": "Wraps and tortillas (without filling)",
  wrap: "Wraps and tortillas (without filling)",
  yogurt: "Yoghurt - flavoured",
  yoghurt: "Yoghurt - flavoured",
  "olive oil": "Oil - olive",
  "rapeseed oil": "Oil - rapeseed",
  "peanut butter": "Peanut butter",
  honey: "Honey",
  jam: "Jam or conserve",
  "stir fry vegetable": "Stir-fry pack",
  "stir-fry vegetable": "Stir-fry pack",
  "frozen mixed vegetable": "Mixed vegetables - frozen",
  "mixed vegetable": "Mixed vegetables - frozen",
  "frozen berry": "Fruit - frozen",
  "frozen fruit": "Fruit - frozen",
  clementine: "Clementines and mandarins",
  satsuma: "Clementines and mandarins",
  mandarin: "Clementines and mandarins",
  mango: "Mangoes (fresh)",
  pineapple: "Pineapple (fresh)",
  "seed": "Seeds - singular or mixed",
  "mixed seed": "Seeds - singular or mixed",
  "mixed nut": "Nuts preparations (not chocolate, e.g. mixed, salted)",
  "gherkin": "Pickled vegetables",
  "pickled onion": "Pickled vegetables",
};

/** ONS name → the bit before " - " or "(", singular: "Lemons" → "lemon", "Peppers" → "pepper". */
function onsHead(name: string): string {
  return normalizeIngredientName(name.split(/ - |\(/)[0]);
}

/**
 * How much the estimate covers. ONS quotes loose produce and meat per kilo ("1000 g"); a whole
 * kilo of beef mince overstates a typical shop, so use the list's own weight when it has one,
 * else 500 g for dearer per-kilo items. "each" items follow the list's count.
 */
function sizedPrice(item: OnsItem, quantity: string): { basis: string; pence: number } {
  const qty = quantity.trim().toLowerCase();
  if (item.size === "1000 g") {
    const m = qty.match(/^(\d+(?:\.\d+)?)\s*(g|kg)$/);
    if (m) {
      const grams = Math.min(2000, Math.max(100, Number(m[1]) * (m[2] === "kg" ? 1000 : 1)));
      return { basis: grams >= 1000 ? `${grams / 1000} kg` : `${grams} g`, pence: Math.round((item.pence * grams) / 1000) };
    }
    if (item.pence > 500) return { basis: "500 g", pence: Math.round(item.pence / 2) };
    return { basis: "1 kg", pence: item.pence };
  }
  if (item.size === "each") {
    const n = /^\d+$/.test(qty) ? Math.min(12, Math.max(1, Number(qty))) : 1;
    return { basis: n === 1 ? "1" : `${n}`, pence: item.pence * n };
  }
  return { basis: item.size, pence: item.pence };
}

export function matchOnsItem(table: OnsTable, key: string, quantity: string): OnsMatch | null {
  let item: OnsItem | undefined;
  const alias = ALIASES[key];
  if (alias) item = table.items.get(alias);
  if (!item) {
    // Plain names only: "lemon" ↔ "Lemons", "broccoli" ↔ "Broccoli", "cucumber" ↔ "Cucumber".
    for (const candidate of table.items.values()) {
      if (!/ - |\(/.test(candidate.name) && onsHead(candidate.name) === key) {
        item = candidate;
        break;
      }
    }
  }
  if (!item) return null;
  const { basis, pence } = sizedPrice(item, quantity);
  return { onsName: item.name, basis, pence };
}
