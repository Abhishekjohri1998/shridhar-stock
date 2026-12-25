import { round2, round4 } from './money';
import { findUnit, sellUnitOf } from './units';
import type { Item, ItemUnit, Slab } from './types';

export interface Price {
  unit: string;
  /** Rate for one of the unit. */
  rate: number;
  amount: number;
  /** The quantity in base units, which is what stock moves by. */
  baseQty: number;
  /** The slab that set the rate, if one did. */
  slab?: Slab;
}

/** The slab with the highest threshold the quantity has reached, if any. */
export function slabFor(unit: ItemUnit, qty: number): Slab | undefined {
  let best: Slab | undefined;
  for (const s of unit.slabs ?? []) {
    if (qty >= s.minQty && (!best || s.minQty > best.minQty)) best = s;
  }
  return best;
}

/**
 * What `qty` of an item in a unit costs.
 *
 * A pack of 24 Parle-G is ₹110, not 24 × ₹5: the pack is its own unit with its own price, so this
 * never multiplies up from pieces. Slabs lower the rate from a quantity upwards (5 lines of Clinic
 * Plus or more at ₹28 a line), and one unit's slabs count for all of them (slabsFor).
 */
export function priceFor(item: Pick<Item, 'units'>, unitCode: string, qty: number): Price {
  const unit = findUnit(item, unitCode);
  if (!unit) throw new Error('No unit "' + unitCode + '" on this item');
  const slab = slabFor({ ...unit, slabs: slabsFor(item, unit) }, qty);
  const rate = slab ? slab.rate : unit.price;
  return {
    unit: unit.code,
    rate: round4(rate),
    amount: round2(rate * qty),
    baseQty: Math.round(qty * unit.perBase * 1000) / 1000,
    ...(slab ? { slab } : {}),
  };
}

/**
 * Whether a rate someone billed is outside what the shop allows for that unit.
 *
 * Bargaining is normal, so this never refuses anything. It is how a bill that went too low is
 * found afterwards.
 */
export function rateRange(unit: ItemUnit, rate: number): 'low' | 'high' | null {
  if (unit.min != null && rate < unit.min) return 'low';
  if (unit.max != null && rate > unit.max) return 'high';
  return null;
}

/** A range that lowers the rate by less than this is only rounding (rates are kept to 4 places). */
const RATE_NOISE = 0.0015;

/**
 * A range's rate for one base unit. The pack-size helper writes a pack's rate rounded (a Box of 144
 * at 640 is 4.4444 a piece); where a unit of the item is that pack, its exact rate is used, so 6
 * packets of 24 come to 640 and not 639.99.
 */
function perBaseRate(item: Pick<Item, 'units'>, unit: ItemUnit, slab: Slab): number {
  const rate = slab.rate / unit.perBase;
  const same = item.units.filter((u) => u.price > 0 && u.perBase > 0 && round4(u.price / u.perBase) === round4(rate));
  const from = slab.minQty * unit.perBase;
  const pack = same.find((u) => u.perBase === from) ?? same[0];
  return pack ? pack.price / pack.perBase : rate;
}

/**
 * The ranges a unit is sold by: its own, and every other unit's worked out in this one (the shop's
 * asking, 2026-12-25). "From 2.5 Kg at 42" on the Kg is "from 5 at 21" on the 500 g packet: the same
 * goods in the same amount cost the same, whichever unit is billed.
 *
 * - One of the unit always costs its own price: a range that starts at one of it or below is left out.
 * - Another unit's range only ever lowers the rate. The unit's own price and its own ranges stand
 *   where they are cheaper, or start at the same quantity.
 * - A rate under half the unit's own is taken for a slip of the pen (0.004 for 0.6) and left out.
 */
export function slabsFor(item: Pick<Item, 'units'>, unit: ItemUnit): Slab[] {
  const own = unit.slabs ?? [];
  if (!(unit.perBase > 0)) return own;
  const found: Slab[] = [];
  for (const other of item.units) {
    if (other === unit || other.code === unit.code || !(other.perBase > 0)) continue;
    for (const s of other.slabs ?? []) {
      if (!(s.minQty > 0) || !(s.rate > 0)) continue;
      const from = (s.minQty * other.perBase) / unit.perBase;
      if (!(from > 1)) continue;
      found.push({ minQty: Math.ceil(from * 10000 - 1e-6) / 10000, rate: round4(perBaseRate(item, other, s) * unit.perBase) });
    }
  }
  if (!found.length) return own;
  found.sort((a, b) => a.minQty - b.minQty || a.rate - b.rate);
  const all = [...own];
  for (const s of found) {
    if (all.some((x) => x.minQty === s.minQty)) continue;
    const mine = slabFor(unit, s.minQty)?.rate ?? unit.price;
    if (!(s.rate < mine * (1 - RATE_NOISE)) || s.rate < mine / 2) continue;
    // Nothing new at this quantity: the range before it already gives this rate.
    if (slabFor({ ...unit, slabs: all }, s.minQty)?.rate === s.rate) continue;
    all.push(s);
  }
  return all.sort((a, b) => a.minQty - b.minQty);
}

/**
 * What one of a unit cost the shop: its own cost, else worked out from the nearest unit that has
 * one, the next bigger first (a Box at 23040 is a Pkt at 256). Undefined when no unit has a cost.
 */
export function costOfUnit(item: Pick<Item, 'units'>, unit: ItemUnit): number | undefined {
  if (unit.cost != null && unit.cost > 0) return unit.cost;
  if (!(unit.perBase > 0)) return undefined;
  const known = item.units.filter((u) => u.cost != null && u.cost > 0 && u.perBase > 0).sort((a, b) => a.perBase - b.perBase);
  const from = known.find((u) => u.perBase >= unit.perBase) ?? known[known.length - 1];
  return from ? round4((from.cost! / from.perBase) * unit.perBase) : undefined;
}

/** What one of a unit costs: its own price, or the slab that already starts at 1 or below. */
export function unitRate1(unit: ItemUnit): number {
  return round4(slabFor(unit, 1)?.rate ?? unit.price);
}

/** The price of one of the item's selling unit, and its slabs (the other units' too), for lists that show a price. */
export function sellPriceOf(item: Pick<Item, 'units'> & { defaultUnit?: string; sellUnit?: string }): { unit: ItemUnit; rate: number; slabs: Slab[] } {
  const unit = sellUnitOf(item);
  return { unit, rate: unitRate1(unit), slabs: slabsFor(item, unit) };
}

/** One row of the "price by pack size" helper: a pack's size in the base unit, its price, and the quantity its rate starts from. */
export interface PackPrice {
  size: number;
  price: number;
  /** The base-unit quantity this pack's rate starts from. Defaults to the pack size. */
  from?: number;
}

/** What the pack-size helper writes to the base unit, and what each pack then costs. */
export interface PackSlabs {
  /** The base unit's own price: the one it has, else (nobody has priced it) the smallest pack's rate. */
  price: number;
  /** One slab per pack, {minQty: from, rate}, sorted by minQty. */
  slabs: Slab[];
  /** Each pack's per-base-unit rate and what it costs with the price and slabs above, smallest first. */
  quotes: { size: number; rate: number; amount: number }[];
}

/** One pack's per-base-unit rate, exact to 4 places (₹28 for 500 g is 0.056). */
export const packRate = (p: { size: number; price: number }): number => round4(p.price / p.size);

/**
 * The base unit's price and slabs from pack sizes and their prices. Every pack becomes a slab from
 * its `from` (or its size). `basePrice` is the price of one as it stands: a range never changes it,
 * so below the first range the price is what it was. A pack of one sets it. Only when there is none
 * yet does the smallest pack's rate become it. Rows without a size above 0 or a price of 0 or more
 * are skipped. Returns null when no row is usable.
 */
export function slabsFromPacks(packs: PackPrice[], basePrice?: number): PackSlabs | null {
  const ok = packs
    .filter((p) => Number.isFinite(p.size) && p.size > 0 && Number.isFinite(p.price) && p.price >= 0)
    .sort((a, b) => a.size - b.size);
  if (!ok.length) return null;
  const single = ok.find((p) => p.size === 1 && !(p.from != null && p.from > 1));
  const price = single ? packRate(single) : basePrice != null && basePrice > 0 ? basePrice : packRate(ok[0]!);
  const byMin = new Map<number, number>();
  ok.forEach((p, idx) => {
    const from = p.from != null && Number.isFinite(p.from) && p.from > 0 ? p.from : p.size;
    // The price of one is the base price, not a range; nor is the pack that has just set it.
    if (p === single || (idx === 0 && !(from > 1) && price === packRate(p))) return;
    const rate = packRate(p);
    const had = byMin.get(from);
    // Two packs from the same quantity: the cheaper rate wins.
    byMin.set(from, had == null ? rate : Math.min(had, rate));
  });
  const slabs = [...byMin.entries()].sort((a, b) => a[0] - b[0]).map(([minQty, rate]) => ({ minQty, rate }));
  const unit = { code: 'base', label: '', labelKn: '', perBase: 1, price, slabs } as ItemUnit;
  const quotes = ok.map((p) => ({ size: p.size, rate: packRate(p), amount: priceFor({ units: [unit] }, 'base', p.size).amount }));
  return { price, slabs, quotes };
}
