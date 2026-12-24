import { round3 } from './money';
import { lowBase, placeLowBase, totalsByItem } from './stockTotals';
import type { Item, Location, StockLevel, Transfer } from './types';
import { findUnit } from './units';

export interface TripLine {
  itemId: string;
  /** What to bring, in base units. */
  qty: number;
  /** What the place it goes to (nearly always the shop) has now, and the level it is short of. */
  shopQty: number;
  level: number;
  /** What the place it comes from has. */
  godownQty: number;
}

export interface Trip {
  from: string;
  to: string;
  lines: TripLine[];
}

export interface Refill {
  trips: Trip[];
  /** Low in all places together: buy from a supplier. `qty` tops the total up to twice the level. */
  buy: { itemId: string; qty: number; total: number; shopQty: number; level: number }[];
}

type ShelfItem = Pick<Item, 'units' | 'lowAt' | 'reorderAt' | 'lowAtPlace'>;
type Shelf = Pick<Location, 'id' | 'kind'>;

/**
 * The level a place is short below, in base units: its own (`lowAtPlace`), and for the shop, when it
 * has none, the level for all places (`lowAt`). Undefined: that place is never called low.
 */
export function shelfLevel(item: ShelfItem, place: Shelf): number | undefined {
  return placeLowBase(item, place.id) ?? (place.kind === 'shop' ? lowBase(item) : undefined);
}

/**
 * How much a place needs brought to it, in base units; 0 when it is not short.
 *
 * Short is below its level, and it is topped up to twice that. The shop below zero is short with or
 * without a level (2026-12-24): it has sold goods that were carried down and never written down, so
 * it needs at least that much. Rounded up to whole default units, which is how goods are carried.
 */
export function bringNeed(item: ShelfItem & { defaultUnit?: string }, place: Shelf, have: number): number {
  const level = shelfLevel(item, place) ?? (place.kind === 'shop' && have < 0 ? 0 : undefined);
  if (level == null || !(have < level)) return 0;
  const need = round3(2 * level - have);
  const per = (item.defaultUnit ? findUnit(item, item.defaultUnit)?.perBase : undefined) ?? 0;
  return per > 0 ? round3(Math.ceil(round3(need / per)) * per) : need;
}

/** Trips without what an unfinished transfer is already bringing to that same place. */
export function withoutAsked(trips: Trip[], transfers: Pick<Transfer, 'to' | 'status' | 'lines'>[]): Trip[] {
  const asked = new Set(transfers.filter((t) => t.status === 'requested' || t.status === 'sent').flatMap((t) => t.lines.map((l) => t.to + '|' + l.itemId)));
  return trips.map((t) => ({ ...t, lines: t.lines.filter((l) => !asked.has(t.to + '|' + l.itemId)) })).filter((t) => t.lines.length > 0);
}

/**
 * What to bring where, grouped into one trip per pair of places, and what to buy.
 *
 * The shop is filled first (`bringNeed`), from whichever godown holds the most, and never more than
 * that godown has. Then a godown with a running-out level of its own, from what another godown holds
 * above its own level; never from the shop. What one trip takes, the next cannot. Grouping answers
 * "while someone is going there anyway, what else to bring".
 *
 * Buying is a different question: an item goes on the buy list when the shop and every godown
 * together hold less than its level, whatever any one shelf looks like.
 */
export function proposeRefill(items: Item[], stock: StockLevel[], locations: Location[]): Refill {
  const shop = locations.find((l) => l.kind === 'shop');
  const godowns = locations.filter((l) => l.kind === 'godown' && l.active);
  const qty = new Map(stock.map((s) => [s.itemId + '|' + s.locationId, s.qty]));
  const have = (itemId: string, loc: string) => qty.get(itemId + '|' + loc) ?? 0;
  const totals = totalsByItem(stock);
  const trips = new Map<string, Trip>();
  const buy: Refill['buy'] = [];
  if (!shop) return { trips: [], buy };

  for (const item of items) {
    if (!item.active) continue;
    const taken = new Map<string, number>();
    for (const place of [shop, ...godowns]) {
      const here = have(item.id, place.id);
      const need = bringNeed(item, place, here);
      if (!(need > 0)) continue;
      const best = godowns
        .filter((g) => g.id !== place.id)
        .map((g) => ({ g, q: round3(have(item.id, g.id) - (taken.get(g.id) ?? 0) - (place.id === shop.id ? 0 : placeLowBase(item, g.id) ?? 0)) }))
        .filter((x) => x.q > 0)
        .sort((a, b) => b.q - a.q)[0];
      if (!best) continue;
      const qty = Math.min(need, best.q);
      taken.set(best.g.id, (taken.get(best.g.id) ?? 0) + qty);
      const key = best.g.id + '|' + place.id;
      const trip = trips.get(key) ?? { from: best.g.id, to: place.id, lines: [] };
      trip.lines.push({ itemId: item.id, qty, shopQty: here, level: shelfLevel(item, place) ?? 0, godownQty: have(item.id, best.g.id) });
      trips.set(key, trip);
    }
    const level = lowBase(item);
    if (level == null) continue;
    const shopQty = have(item.id, shop.id);
    const total = totals.get(item.id) ?? 0;
    if (total < level) buy.push({ itemId: item.id, qty: Math.max(0, 2 * level - total), total, shopQty, level });
  }
  return {
    trips: [...trips.values()].sort((a, b) => Number(b.to === shop.id) - Number(a.to === shop.id) || b.lines.length - a.lines.length),
    buy,
  };
}
