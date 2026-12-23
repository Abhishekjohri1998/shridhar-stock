import type { BillMirror } from '@stock/core';
import { getRepo } from './store';

/**
 * What sells, for putting it first in billing's search (build 100): bill lines in the last 90 days,
 * per item and per unit, from the bills stock already keeps. Worked out at most every ten minutes:
 * a search is asked on every key, and the counts move slowly.
 */
const DAYS = 90;
const FRESH_MS = 10 * 60_000;

export interface SalesRank {
  /** Bill lines per item id. */
  lines: Map<string, number>;
  /** Bill lines per item id, per unit code. */
  units: Map<string, Record<string, number>>;
}

let cached: { at: number; rank: SalesRank } | null = null;
let working: Promise<SalesRank> | null = null;

/** New bills read from billing: the counts are worked out again on the next search. */
export function forgetSalesRank(): void {
  if (cached) cached.at = 0;
}

export async function salesRank(): Promise<SalesRank> {
  if (cached && Date.now() - cached.at < FRESH_MS) return cached.rank;
  // Out of date but there: answer with it now and count again behind, so no key waits on it.
  if (cached) {
    if (!working) void count().catch(() => undefined);
    return cached.rank;
  }
  return count();
}

async function count(): Promise<SalesRank> {
  if (working) return working;
  working = (async () => {
    const from = new Date(Date.now() - DAYS * 86400_000).toISOString();
    const lines = new Map<string, number>();
    const units = new Map<string, Record<string, number>>();
    try {
      const bills = await getRepo().listDocs<BillMirror>('bills', { filter: { at: { gte: from } }, omit: ['lines.ink', 'lines.moreInk', 'lines.reading', 'customer'] });
      for (const b of bills) {
        if (b.cancelled) continue;
        for (const l of b.lines ?? []) {
          if (!l.itemId) continue;
          lines.set(l.itemId, (lines.get(l.itemId) ?? 0) + 1);
          if (l.unit) {
            const per = units.get(l.itemId) ?? {};
            per[l.unit] = (per[l.unit] ?? 0) + 1;
            units.set(l.itemId, per);
          }
        }
      }
    } catch {
      // No counts this time: the search still answers, in the items' own order.
    }
    const rank = { lines, units };
    cached = { at: Date.now(), rank };
    return rank;
  })();
  try {
    return await working;
  } finally {
    working = null;
  }
}
