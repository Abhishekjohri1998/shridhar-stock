import { round3 } from './money';
import type { Item, ItemUnit } from './types';

export function baseUnit(item: Pick<Item, 'units'>): ItemUnit {
  const u = item.units[0];
  if (!u) throw new Error('An item needs at least its base unit');
  return u;
}

/** Unit codes are matched without regard to case or spaces: "Box" and "box " are the same unit. */
export function unitKey(code: string): string {
  return String(code ?? '').trim().toLowerCase();
}

export function findUnit(item: Pick<Item, 'units'>, code: string): ItemUnit | undefined {
  const k = unitKey(code);
  return item.units.find((u) => unitKey(u.code) === k);
}

/** 2 packs of Parle-G is 48 pieces. */
export function toBase(item: Pick<Item, 'units'>, code: string, qty: number): number {
  const unit = findUnit(item, code);
  if (!unit) throw new Error('No unit "' + code + '" on this item');
  return round3(qty * unit.perBase);
}

/** 48 pieces of Parle-G is 2 packs. */
export function fromBase(item: Pick<Item, 'units'>, code: string, baseQty: number): number {
  const unit = findUnit(item, code);
  if (!unit) throw new Error('No unit "' + code + '" on this item');
  return round3(baseQty / unit.perBase);
}

/**
 * A base quantity the way the shop would say it: 150 pieces is "1 box 6 pc", not "150 pc".
 *
 * Largest unit first, each taking as many whole ones as fit, and whatever is left in the base unit.
 */
export function describeQty(item: Pick<Item, 'units'>, baseQty: number, lang: 'en' | 'kn' = 'en'): string {
  const base = baseUnit(item);
  // The short code in English reads the way the shop says it ("2 pack 6 pc"); Kannada has its own word.
  const label = (u: ItemUnit) => (lang === 'kn' && u.labelKn ? u.labelKn : u.code);
  const sign = baseQty < 0 ? '-' : '';
  let left = Math.abs(round3(baseQty));
  if (left === 0) return '0 ' + label(base);
  const parts: string[] = [];
  const bigger = item.units.slice(1).filter((u) => u.perBase > 1).sort((a, b) => b.perBase - a.perBase);
  for (const u of bigger) {
    const n = Math.floor(left / u.perBase + 1e-9);
    if (n > 0) {
      parts.push(n + ' ' + label(u));
      left = round3(left - n * u.perBase);
    }
  }
  if (left > 0 || parts.length === 0) parts.push(left + ' ' + label(base));
  return sign + parts.join(' ');
}

/**
 * The unit the shop counts this item in by default: the one it chose, or for older items (and a
 * choice whose unit was since removed) the first unit. Read here, never written back, so items
 * saved before there was a default need no change in the database.
 */
export function defaultUnitOf<U extends { code: string } = ItemUnit>(item: { units: U[]; defaultUnit?: string }): U {
  const k = item.defaultUnit ? unitKey(item.defaultUnit) : '';
  const chosen = k ? item.units.find((u) => unitKey(u.code) === k) : undefined;
  const first = item.units[0];
  if (!first) throw new Error('An item needs at least its base unit');
  return chosen ?? first;
}

/** The item's units with the default one first and the rest in their own order. */
export function unitsDefaultFirst(item: Pick<Item, 'units'> & { defaultUnit?: string }): ItemUnit[] {
  const d = defaultUnitOf(item);
  return [d, ...item.units.filter((u) => u !== d)];
}

/**
 * The unit billing offers first: the one chosen to sell in, else the default unit, else the first.
 * Read here, never written back.
 */
export function sellUnitOf(item: Pick<Item, 'units'> & { defaultUnit?: string; sellUnit?: string }): ItemUnit {
  return (item.sellUnit ? findUnit(item, item.sellUnit) : undefined) ?? defaultUnitOf(item);
}

/**
 * Units in the order they are shown: the one named first, then the ones the shop put in an order,
 * then the rest with the biggest first. Sugar sold by the kg: Kg, Bag, 500g, 250g, 125g, 50g, gm.
 */
export function orderUnits<T extends { code: string; perBase: number }>(units: T[], first: string, order: string[] = []): T[] {
  const want = order.map((c) => unitKey(c));
  const head = units.find((u) => unitKey(u.code) === unitKey(first));
  const place = (u: T) => {
    const at = want.indexOf(unitKey(u.code));
    return at < 0 ? want.length : at;
  };
  const rest = units.filter((u) => u !== head);
  // Sorting keeps equals as they were, so two units of one size stay in the item's own order.
  rest.sort((a, b) => place(a) - place(b) || b.perBase - a.perBase);
  return head ? [head, ...rest] : rest;
}

/** The item's units in the order they are shown, the selling one first (see orderUnits). */
export function orderedUnits(item: Pick<Item, 'units'> & { defaultUnit?: string; sellUnit?: string; unitOrder?: string[] }): ItemUnit[] {
  return orderUnits(item.units, sellUnitOf(item).code, item.unitOrder);
}

/**
 * The units with the ones sold most first (`sold`: bill lines per unit code, lately), the rest in
 * the item's own order (orderedUnits). With nothing sold yet, simply orderedUnits.
 *
 * A selling unit the shop chose (`sellUnit`) always comes first, whatever sold (2026-12-21): "SVT
 * 1kg" is counted in boxes and sold by the piece, so Piece leads billing's chips even when more
 * boxes went lately. The other units follow by sales.
 */
export function unitsBySales(
  item: Pick<Item, 'units'> & { defaultUnit?: string; sellUnit?: string; unitOrder?: string[] },
  sold: Record<string, number> = {},
): ItemUnit[] {
  const base = orderedUnits(item);
  const n = (u: ItemUnit) => sold[u.code] ?? 0;
  const chosen = item.sellUnit ? findUnit(item, item.sellUnit) : undefined;
  // Stable: units sold equally stay in the item's order.
  const rest = base.filter((u) => u !== chosen).sort((a, b) => n(b) - n(a));
  return chosen ? [chosen, ...rest] : rest;
}

/**
 * What billing's search offers of an item (2026-12-21): its units in order (unitsBySales) and the one
 * a pick fills the line with: the selling unit the shop chose, else the one sold most lately, else
 * the default. A unit kept for reference (`hideInBilling`) is left out, except the one a scan or a
 * unit's other name matched (`matched`). With every unit hidden the selling unit still goes, so the
 * item can always be billed; a hidden selling unit gives way to the first unit shown.
 *
 * Saved to fill in later with only some units priced (2026-12-24, the shop's asking): billing gets
 * the priced ones, and a pick takes one of them. Akki Nuchhu, Kg 45 and gm still blank, went on the
 * bill as gm at 0. With no price at all yet the units go as they are, for a price typed on the bill.
 */
export function unitsForBilling(
  item: Pick<Item, 'units'> & { defaultUnit?: string; sellUnit?: string; unitOrder?: string[]; needsDetails?: boolean },
  sold: Record<string, number> = {},
  matched?: string,
): { units: ItemUnit[]; sell: ItemUnit } {
  const all = unitsBySales(item, sold);
  const chosen = item.sellUnit ? findUnit(item, item.sellUnit) : undefined;
  const first = all[0];
  const top = chosen ?? (first && (sold[first.code] ?? 0) > 0 ? first : sellUnitOf(item));
  const m = matched ? unitKey(matched) : '';
  const isMatch = (u: ItemUnit) => m !== '' && unitKey(u.code) === m;
  const open = all.filter((u) => !u.hideInBilling || isMatch(u));
  const hasPrice = (u: ItemUnit) => u.price > 0 || (u.slabs ?? []).some((s) => s.rate > 0);
  const ready = item.needsDetails ? open.filter(hasPrice) : [];
  const shown = ready.length ? open.filter((u) => hasPrice(u) || isMatch(u)) : open;
  const units = shown.length ? shown : [top];
  if (units.includes(top) && (!ready.length || ready.includes(top))) return { units, sell: top };
  if (!ready.length) return { units, sell: units[0]! };
  // The usual unit has no price yet: the priced one sold most, else the next size up from it (Kg for a
  // blank gm, not the Bag), else the biggest below it.
  const bySize = [...ready].sort((a, b) => a.perBase - b.perBase);
  const near = bySize.find((u) => u.perBase >= top.perBase) ?? bySize[bySize.length - 1]!;
  return { units, sell: (sold[ready[0]!.code] ?? 0) > 0 ? ready[0]! : near };
}

/** The item's units with the selling one first and the rest in the order the shop set (orderedUnits). */
export function unitsSellFirst(item: Pick<Item, 'units'> & { defaultUnit?: string; sellUnit?: string; unitOrder?: string[] }): ItemUnit[] {
  return orderedUnits(item);
}

/** A base quantity in one unit, as a plain number and the unit: 150 pc is "1.042 box". */
export function qtyInUnit(item: Pick<Item, 'units'>, code: string, baseQty: number, lang: 'en' | 'kn' = 'en'): string {
  const u = findUnit(item, code) ?? baseUnit(item);
  return round3(baseQty / u.perBase) + ' ' + (lang === 'kn' && u.labelKn ? u.labelKn : u.code);
}

/** One unit name the shop already uses, with how many items use it and its usual labels. */
export interface UsedUnit {
  code: string;
  label: string;
  labelKn: string;
  count: number;
}

function mostCommon(m: Map<string, number>): string {
  let best = '';
  let n = 0;
  for (const [v, c] of m) if (c > n) [best, n] = [v, c];
  return best;
}

/**
 * Every unit name used across the items, once each (case does not matter), most-used first,
 * with the label and Kannada label most often paired with it. For suggestions on a new unit.
 */
export function usedUnits(items: Pick<Item, 'units'>[]): UsedUnit[] {
  const by = new Map<string, { codes: Map<string, number>; labels: Map<string, number>; kn: Map<string, number>; count: number }>();
  const bump = (m: Map<string, number>, v: string) => v && m.set(v, (m.get(v) ?? 0) + 1);
  for (const it of items) {
    const seen = new Set<string>();
    for (const u of it.units ?? []) {
      const code = (u.code ?? '').trim();
      const k = code.toLowerCase();
      if (!k || seen.has(k)) continue;
      seen.add(k);
      let e = by.get(k);
      if (!e) by.set(k, (e = { codes: new Map(), labels: new Map(), kn: new Map(), count: 0 }));
      e.count++;
      bump(e.codes, code);
      bump(e.labels, (u.label ?? '').trim());
      bump(e.kn, (u.labelKn ?? '').trim());
    }
  }
  return [...by.values()]
    .map((e) => ({ code: mostCommon(e.codes), label: mostCommon(e.labels), labelKn: mostCommon(e.kn), count: e.count }))
    .sort((a, b) => b.count - a.count || a.code.localeCompare(b.code));
}
