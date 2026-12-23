import type { Item, Location, StockLevel, StockMove } from '@stock/core';
import { asQuery, DOC_COLLECTIONS, matchesFilter, shapeDocs, type DocCollection, type DocFilter, type DocQuery, type InvRepo, type MoveQuery } from './types';

/*
 * The shop's records kept in memory (2026-12-23).
 *
 * The database is a free Atlas cluster: past 10 GB of traffic a week it is slowed to about
 * 100 KB a second, whatever is asked. The whole shop is some 7 MB, but every screen and every
 * sync read it again, 12 GB a week, so each list took one to nine seconds. This server is the only
 * writer, so what it has read or written it already knows: each collection is read once, after
 * start, and every write goes to the database first and then into the copy here.
 *
 * - Until a collection is in, and after a write that failed, reads go to the database as before.
 * - Bills are held without their handwriting (most of their size). A read that wants the writing
 *   takes it from the last bills used, else from the database, only for the bills it returns.
 * - What comes out is always a copy: callers change documents in hand before saving them.
 * - ledgerLevels still asks the database, so the five-minute check compares this copy with it.
 */

type Row = Record<string, unknown>;

const copy = <T>(v: T): T => (v === undefined ? v : (JSON.parse(JSON.stringify(v)) as T));

/** A bill's handwriting, left in the database until someone looks at it. */
const INK = ['lines.ink', 'lines.moreInk'];
/** Read rarely and large: photos stay in the database. */
const NOT_HELD: readonly DocCollection[] = ['deliveryPhotos'];
/** Whole bills, handwriting included, kept from the last ones read or written. */
export const WHOLE_BILLS = 400;
/** More whole bills than this at once are read straight from the database, and not kept. */
const WHOLE_AT_ONCE = 120;
const RETRY_MS = 30_000;

/** One collection's copy: null until it has been read. */
class Held<V> {
  private map: Map<string, V> | null = null;
  private loading: Promise<void> | null = null;
  private writes: Promise<unknown> = Promise.resolve();
  private inFlight = 0;
  /** Goes up as each write starts, so a read that overlapped one is made again. */
  touched = 0;

  constructor(private readonly read: () => Promise<[string, V][]>) {}

  get rows(): Map<string, V> | null {
    return this.map;
  }

  load(): Promise<void> {
    this.loading ??= (async () => {
      try {
        for (let i = 0; i < 6; i++) {
          while (this.inFlight > 0) await this.writes;
          const seen = this.touched;
          const rows = await this.read();
          // Nothing was written meanwhile: this is the collection as it stands.
          if (this.touched === seen) {
            this.map = new Map(rows);
            return;
          }
        }
        this.again();
      } catch {
        this.again();
      } finally {
        this.loading = null;
      }
    })();
    return this.loading;
  }

  private again(): void {
    setTimeout(() => void (this.map ?? this.load()), RETRY_MS).unref();
  }

  /** Forgets the copy; reads go to the database until it has been read again. */
  drop(): void {
    this.touched++;
    this.map = null;
    void this.load();
  }

  /** One write at a time, so the copy takes them in the order the database did. */
  write<R>(fn: () => Promise<R>, apply: (rows: Map<string, V>, out: R) => void): Promise<R> {
    this.touched++;
    this.inFlight++;
    const run = this.writes.then(async () => {
      try {
        const out = await fn();
        if (this.map) apply(this.map, out);
        return out;
      } catch (err) {
        // It may or may not have reached the database: read it again rather than guess.
        this.drop();
        throw err;
      } finally {
        this.inFlight--;
      }
    });
    this.writes = run.catch(() => undefined);
    return run;
  }
}

const light = (bill: Row): Row => shapeDocs<Row>([bill], { omit: INK })[0]!;
const isInk = (path: string) => INK.some((p) => path === p || path.startsWith(p + '.'));
/** Whether a read returns any handwriting. */
function wantsInk(q: DocQuery): boolean {
  if (q.fields) return q.fields.some((f) => f === 'lines' || isInk(f));
  return !INK.every((p) => q.omit?.some((o) => o === p || o === 'lines'));
}
const find = (rows: Map<string, Row>, filter?: DocFilter): Row[] => {
  const all = [...rows.values()];
  return filter ? all.filter((d) => matchesFilter(d, filter)) : all;
};

export interface HeldRepo extends InvRepo {
  /** Reads every collection in, one after another. Resolves when all have been tried. */
  fill(): Promise<void>;
  /** The collections now answered from memory, for the log and the tests. */
  held(): string[];
}

export function holdInMemory(inner: InvRepo): HeldRepo {
  const docs = new Map<DocCollection, Held<Row>>();
  for (const c of DOC_COLLECTIONS) {
    if (NOT_HELD.includes(c)) continue;
    docs.set(c, new Held<Row>(async () => (await inner.listDocs<Row & { id: string }>(c, c === 'bills' ? { omit: INK } : undefined)).map((d) => [d.id, d])));
  }
  const bills = docs.get('bills')!;
  const levelKey = (itemId: string, locationId: string) => itemId + '|' + locationId;
  const stock = new Held<StockLevel>(async () => (await inner.listStock()).map((s) => [levelKey(s.itemId, s.locationId), s]));
  const moves = new Held<StockMove>(async () => (await inner.listMoves({})).map((m) => [m.key, m]));
  const items = new Held<Item>(async () => (await inner.listItems()).map((i) => [i.id, i]));
  const places = new Held<Location>(async () => (await inner.listLocations()).map((l) => [l.id, l]));

  /** Whole bills, the one used longest ago first. */
  const whole = new Map<string, Row>();
  const keepWhole = (id: string, bill: Row) => {
    whole.delete(id);
    whole.set(id, bill);
    if (whole.size > WHOLE_BILLS) whole.delete(whole.keys().next().value!);
  };
  /** A bill nobody wrote on by hand is whole already. */
  const wholeOf = (id: string, l: Row): Row | undefined => {
    const w = whole.get(id);
    if (w) keepWhole(id, w);
    return w ?? (l.hasInk === false ? l : undefined);
  };

  const put = (col: DocCollection, rows: Map<string, Row>, doc: Row & { id: string }) => {
    if (col !== 'bills') {
      rows.set(doc.id, copy(doc));
      return;
    }
    const mine = copy(doc);
    keepWhole(doc.id, mine);
    rows.set(doc.id, light(mine));
  };

  const everything = (): Held<unknown>[] => [...docs.values(), stock, moves, items, places] as unknown as Held<unknown>[];
  const dropAll = () => {
    whole.clear();
    for (const h of everything()) h.drop();
  };

  const out: HeldRepo = {
    ...inner,

    listItems: async () => (items.rows ? copy([...items.rows.values()]) : inner.listItems()),
    getItem: async (id) => (items.rows ? copy(items.rows.get(id) ?? null) : inner.getItem(id)),
    // Read back once saved, since the database drops fields it does not know: one item, not all.
    saveItem: async (item) => {
      const saved = await items.write(
        async () => {
          await inner.saveItem(item);
          return inner.getItem(item.id).catch(() => null);
        },
        (rows, now) => void (now && rows.set(now.id, now)),
      );
      if (!saved) items.drop();
    },
    listLocations: async () => (places.rows ? copy([...places.rows.values()]) : inner.listLocations()),
    saveLocation: async (loc) => {
      const mine = copy(loc);
      await places.write(() => inner.saveLocation(loc), (rows) => void rows.set(mine.id, mine));
    },

    listDocs: async <T extends { id: string }>(col: DocCollection, f?: DocFilter | DocQuery): Promise<T[]> => {
      const rows = docs.get(col)?.rows;
      const q = asQuery(f);
      if (!rows) return inner.listDocs<T>(col, f);
      if (col !== 'bills' || !wantsInk(q)) return copy(shapeDocs<T>(find(rows, q.filter), q));
      if (Object.keys(q.filter ?? {}).some(isInk)) return inner.listDocs<T>(col, f);
      // Which bills, from memory; then the handwriting of just those.
      const hits = shapeDocs<Row & { id: string }>(find(rows, q.filter), { ...(q.sort ? { sort: q.sort } : {}), ...(q.limit ? { limit: q.limit } : {}) });
      const got = new Map<string, Row>();
      const missing: string[] = [];
      for (const h of hits) {
        const w = wholeOf(h.id, h);
        if (w) got.set(h.id, w);
        else missing.push(h.id);
      }
      if (missing.length > WHOLE_AT_ONCE) return inner.listDocs<T>(col, f);
      if (missing.length) {
        const seen = bills.touched;
        for (const b of await inner.listDocs<Row & { id: string }>('bills', { filter: { id: missing } })) {
          got.set(b.id, b);
          if (bills.touched === seen) keepWhole(b.id, b);
        }
      }
      const list = hits.map((h) => got.get(h.id)).filter((b): b is Row => !!b);
      return copy(shapeDocs<T>(list, { ...(q.fields ? { fields: q.fields } : {}), ...(q.omit ? { omit: q.omit } : {}) }));
    },
    getDoc: async <T extends { id: string }>(col: DocCollection, id: string): Promise<T | null> => {
      const rows = docs.get(col)?.rows;
      if (!rows) return inner.getDoc<T>(col, id);
      const row = rows.get(id);
      if (!row) return null;
      if (col !== 'bills') return copy(row) as T;
      const w = wholeOf(id, row);
      if (w) return copy(w) as T;
      const seen = bills.touched;
      const b = await inner.getDoc<T>(col, id);
      if (b && bills.touched === seen) keepWhole(id, copy(b) as unknown as Row);
      return b;
    },
    putDoc: (col, doc) => {
      const h = docs.get(col);
      if (!h) return inner.putDoc(col, doc);
      const mine = copy(doc);
      return h.write(() => inner.putDoc(col, doc), (rows) => put(col, rows, mine as unknown as Row & { id: string }));
    },
    putDocs: (col, list) => {
      const h = docs.get(col);
      if (!h) return inner.putDocs(col, list);
      const mine = copy(list);
      return h.write(() => inner.putDocs(col, list), (rows) => mine.forEach((d) => put(col, rows, d as unknown as Row & { id: string })));
    },
    deleteDoc: (col, id) => {
      const h = docs.get(col);
      if (!h) return inner.deleteDoc(col, id);
      return h.write(() => inner.deleteDoc(col, id), (rows) => {
        rows.delete(id);
        if (col === 'bills') whole.delete(id);
      });
    },

    listStock: async (itemIds) => {
      if (!stock.rows) return inner.listStock(itemIds);
      const all = [...stock.rows.values()];
      return copy(itemIds ? all.filter((s) => itemIds.includes(s.itemId)) : all);
    },
    incStock: (itemId, locationId, delta) =>
      stock.write(() => inner.incStock(itemId, locationId, delta), (rows) => {
        const k = levelKey(itemId, locationId);
        const qty = Math.round(((rows.get(k)?.qty ?? 0) + delta) * 1000) / 1000;
        rows.set(k, { ...(rows.get(k) ?? { itemId, locationId }), qty });
      }),
    setStock: (itemId, locationId, qty) =>
      stock.write(() => inner.setStock(itemId, locationId, qty), (rows) => {
        const k = levelKey(itemId, locationId);
        rows.set(k, { ...(rows.get(k) ?? { itemId, locationId }), qty });
      }),

    insertMove: (m) => {
      const mine = copy(m);
      return moves.write(() => inner.insertMove(m), (rows, added) => {
        if (added) rows.set(mine.key, mine);
      });
    },
    listMoves: async (q: MoveQuery) => {
      if (!moves.rows) return inner.listMoves(q);
      const hits = [...moves.rows.values()]
        .filter((m) => (!q.itemId || m.itemId === q.itemId) && (!q.locationId || m.from === q.locationId || m.to === q.locationId) && (!q.from || m.at >= q.from) && (!q.to || m.at < q.to))
        .sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
      return copy(q.limit ? hits.slice(0, q.limit) : hits);
    },

    restoreAll: async (data) => {
      try {
        await inner.restoreAll(data);
      } finally {
        dropAll();
      }
    },
    ...(inner.eraseAll
      ? {
          eraseAll: async () => {
            try {
              await inner.eraseAll!();
            } finally {
              dropAll();
            }
          },
        }
      : {}),

    fill: async () => {
      // The small ones first, so most screens are quick within a moment; the ledger last.
      await items.load();
      await places.load();
      for (const [c, h] of docs) if (c !== 'bills') await h.load();
      await stock.load();
      await bills.load();
      await moves.load();
    },
    held: () => [...[...docs].filter(([, h]) => h.rows).map(([c]) => c as string), ...(stock.rows ? ['stock'] : []), ...(moves.rows ? ['stockmoves'] : []), ...(items.rows ? ['items'] : []), ...(places.rows ? ['locations'] : [])],
  };
  return out;
}
