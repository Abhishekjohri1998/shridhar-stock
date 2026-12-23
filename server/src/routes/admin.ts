import { Router } from 'express';
import { z } from 'zod';
import {
  ADJUST_REASONS,
  checkItem,
  cleanBarcode,
  findUnit,
  isBarcode,
  sellUnitOf,
  checkPin,
  describeQty,
  isLow,
  itemMatches,
  itemsFromCsv,
  itemsToCsv,
  lowAtOf,
  lowAtPlaceOf,
  rackNames,
  normalisePhone,
  parseCsv,
  isActiveRole,
  ROLES,
  ROUND_STEPS,
  toCsv,
  toXlsx,
  totalsByItem,
  itemSuppliers,
  suggestBuyQty,
  lowBase,
  stockInfo,
  totalQty,
  placeItems,
  type ItemSupplierRow,
  type PurchaseOrder,
  type Cell,
  type Item,
  type ItemInput,
  type Location,
  type Role,
  type Vehicle, PEOPLE_ROLES, billNoOfRef, unitsForBilling } from '@stock/core';
import { salesRank } from '../salesRank';
import { anyone, publicPerson, requireRole } from '../auth';
import { handler, HttpError } from '../http';
import { hashPin } from '../pin';
import { post, reconcile } from '../posting';
import { getRepo } from '../store';
import { newId } from '../store/types';
import { placeOrder, settingsOf, shopOf } from '../setup';
import { dropPerson, emit } from '../events';
import { barcodeClash, dropUnknownScans, listUnknownScans } from '../barcodes';

export const adminRoutes = Router();

const admin = requireRole('admin');

// ---------------------------------------------------------------- people

adminRoutes.get(
  '/people',
  admin,
  handler(async (_req, res) => {
    const people = await getRepo().listPeople();
    res.json(people.map(publicPerson).sort((a, b) => a.name.localeCompare(b.name)));
  }),
);

const personBody = z.object({
  name: z.string().trim().min(1, 'Give a name').max(60),
  phone: z.string().max(20),
  role: z.enum(ROLES),
  linkedId: z.string().max(60).optional(),
  pin: z.string().max(12),
});

/**
 * A vendor, from when suppliers signed in, keeps whatever supplier they were tied to, and an old
 * godown login its godown.
 */
const isPeopleRole = (r: string) => (PEOPLE_ROLES as readonly string[]).includes(r);

async function checkLink(role: Role, linkedId: string | undefined): Promise<string | undefined> {
  // An old godown login keeps its godown, which its Godown tab opens first; nobody new gets one.
  if (role === 'vendor' || role === 'godown') return linkedId;
  return undefined;
}

adminRoutes.post(
  '/people',
  admin,
  handler(async (req, res) => {
    const body = personBody.parse(req.body);
    if (body.role === 'vendor') throw new HttpError(400, NO_VENDORS);
    if (!isPeopleRole(body.role)) throw new HttpError(400, RETIRED_ROLE);
    const phone = normalisePhone(body.phone);
    if (phone.length !== 10) throw new HttpError(400, 'The phone number should be 10 digits');
    const bad = checkPin(body.pin);
    if (bad) throw new HttpError(400, bad);
    const linkedId = await checkLink(body.role, body.linkedId);
    const rec = {
      id: newId('p'),
      name: body.name,
      phone,
      role: body.role,
      ...(linkedId ? { linkedId } : {}),
      active: true,
      pinHash: hashPin(body.pin),
      tv: 1,
      createdAt: new Date().toISOString(),
    };
    if (!(await getRepo().createPerson(rec))) throw new HttpError(409, 'Someone already has this phone number');
    res.status(201).json(publicPerson(rec));
  }),
);

const NO_VENDORS = 'Suppliers do not sign in any more. Add them under Purchases, Suppliers.';
const RETIRED_ROLE = 'Choose Admin or Worker. The godown job is part of Worker now.';

const personPatch = z.object({
  name: z.string().trim().min(1).max(60).optional(),
  role: z.enum(ROLES).optional(),
  linkedId: z.string().max(60).optional(),
  active: z.boolean().optional(),
});

adminRoutes.put(
  '/people/:id',
  admin,
  handler(async (req, res) => {
    const patch = personPatch.parse(req.body);
    const repo = getRepo();
    const p = await repo.getPerson(String(req.params.id));
    if (!p) throw new HttpError(404, 'No such person');
    const role = patch.role ?? p.role;
    const active = patch.active ?? p.active;
    if (role === 'vendor' && p.role !== 'vendor') throw new HttpError(400, NO_VENDORS);
    if (role !== p.role && !isPeopleRole(role)) throw new HttpError(400, RETIRED_ROLE);
    // The shop must never be left with nobody able to run it.
    if (p.role === 'admin' && (role !== 'admin' || !active)) {
      const admins = (await repo.listPeople()).filter((x) => x.role === 'admin' && x.active);
      if (admins.length <= 1) throw new HttpError(400, 'This is the only admin. Add another admin first.');
    }
    const linkedId = await checkLink(role, patch.linkedId ?? p.linkedId);
    const changed = await repo.updatePerson(p.id, {
      ...(patch.name ? { name: patch.name } : {}),
      role,
      active,
      ...(linkedId ? { linkedId } : {}),
      // A change of role or switching off takes effect on every device at once.
      ...(role !== p.role || active !== p.active ? { tv: p.tv + 1 } : {}),
    });
    if (!changed!.active || changed!.role !== p.role) dropPerson(p.id);
    res.json(publicPerson(changed!));
  }),
);

adminRoutes.post(
  '/people/:id/pin',
  admin,
  handler(async (req, res) => {
    const { pin } = z.object({ pin: z.string().max(12) }).parse(req.body);
    const bad = checkPin(pin);
    if (bad) throw new HttpError(400, bad);
    const repo = getRepo();
    const p = await repo.getPerson(String(req.params.id));
    if (!p) throw new HttpError(404, 'No such person');
    await repo.updatePerson(p.id, { pinHash: hashPin(pin), tv: p.tv + 1 });
    dropPerson(p.id);
    res.json({ ok: true });
  }),
);

// ---------------------------------------------------------------- places

adminRoutes.get(
  '/locations',
  anyone,
  handler(async (_req, res) => {
    // The shop first, then godowns by name.
    res.json(placeOrder(await getRepo().listLocations()));
  }),
);

const locationBody = z.object({
  name: z.string().trim().min(1, 'Give the place a name').max(60),
  nameKn: z.string().trim().max(60).default(''),
  address: z.string().trim().max(200).optional(),
  active: z.boolean().optional(),
});

adminRoutes.post(
  '/locations',
  admin,
  handler(async (req, res) => {
    const body = locationBody.parse(req.body);
    const loc: Location = {
      id: newId('loc'),
      name: body.name,
      nameKn: body.nameKn,
      kind: 'godown',
      ...(body.address ? { address: body.address } : {}),
      active: true,
    };
    await getRepo().saveLocation(loc);
    res.status(201).json(loc);
  }),
);

// What a place holds now, and what it held before (moves in or out of it, none there now).
adminRoutes.get(
  '/admin/places/:id/items',
  admin,
  handler(async (req, res) => {
    const repo = getRepo();
    const loc = (await repo.listLocations()).find((l) => l.id === req.params.id);
    if (!loc) throw new HttpError(404, 'No such place');
    const [levels, moves] = await Promise.all([repo.listStock(), repo.listMoves({ locationId: loc.id })]);
    res.json(placeItems(loc.id, levels, moves));
  }),
);

adminRoutes.put(
  '/locations/:id',
  admin,
  handler(async (req, res) => {
    const body = locationBody.parse(req.body);
    const repo = getRepo();
    const loc = (await repo.listLocations()).find((l) => l.id === req.params.id);
    if (!loc) throw new HttpError(404, 'No such place');
    if (loc.kind === 'shop' && body.active === false) throw new HttpError(400, 'The shop cannot be switched off');
    const next: Location = {
      ...loc,
      name: body.name,
      nameKn: body.nameKn,
      ...(body.address != null ? { address: body.address } : {}),
      active: body.active ?? loc.active,
    };
    await repo.saveLocation(next);
    res.json(next);
  }),
);

/**
 * A place's floor plan for the 3D view. Saving replaces only the layout; null takes it off, and the
 * sample plan from the racks is drawn again. Stock and racks are never touched.
 */
const rackBoxBody = z.object({
  name: z.string().trim().min(1).max(60),
  x: z.number().finite().min(-500).max(500),
  z: z.number().finite().min(-500).max(500),
  w: z.number().finite().min(0.1).max(50),
  d: z.number().finite().min(0.1).max(50),
  h: z.number().finite().min(0.1).max(20),
  rot: z.number().finite().min(-360).max(360),
});
const layoutBody = z.object({ layout: z.object({ racks: z.array(rackBoxBody).max(500) }).nullable() });

adminRoutes.put(
  '/locations/:id/layout',
  admin,
  handler(async (req, res) => {
    const body = layoutBody.parse(req.body);
    const repo = getRepo();
    const loc = (await repo.listLocations()).find((l) => l.id === req.params.id);
    if (!loc) throw new HttpError(404, 'No such place');
    const { layout: _old, ...rest } = loc;
    const next: Location = body.layout ? { ...rest, layout: body.layout } : rest;
    await repo.saveLocation(next);
    res.json(next);
  }),
);

// ---------------------------------------------------------------- items

adminRoutes.get(
  '/items',
  admin,
  handler(async (req, res) => {
    let items = await getRepo().listItems();
    if (req.query.all !== '1') items = items.filter((i) => i.active);
    const q = String(req.query.q ?? '').trim();
    if (q) items = items.filter((i) => itemMatches(i, q));
    items.sort((a, b) => (a.nameEn || a.nameKn).localeCompare(b.nameEn || b.nameKn));
    res.json(items);
  }),
);

/**
 * Each active item's selling unit as billing offers it first: the one the shop chose, else the one
 * sold most in 90 days, else the default unit (unitsForBilling). The order form shows what an order
 * line costs in it (2026-12-21): sugar bought by the Bag and sold by the Kg says "per Kg".
 */
adminRoutes.get(
  '/sell-units',
  admin,
  handler(async (_req, res) => {
    const [items, rank] = await Promise.all([getRepo().listItems(), salesRank()]);
    res.json(Object.fromEntries(items.filter((i) => i.active).map((i) => [i.id, unitsForBilling(i, rank.units.get(i.id) ?? {}).sell.code])));
  }),
);

adminRoutes.get(
  '/items/:id',
  admin,
  handler(async (req, res) => {
    const item = await getRepo().getItem(String(req.params.id));
    if (!item) throw new HttpError(404, 'No such item');
    res.json(item);
  }),
);

/** Racks and running-out levels per place may only be keyed by places that exist. */
async function dropUnknownPlaces(input: ItemInput): Promise<ItemInput> {
  const ids = new Set((await getRepo().listLocations()).map((l) => l.id));
  const out = { ...input, racks: Object.fromEntries(Object.entries(input.racks).filter(([k]) => ids.has(k))) };
  if (input.lowAtPlace) {
    const kept = Object.entries(input.lowAtPlace).filter(([k]) => ids.has(k));
    if (kept.length) out.lowAtPlace = Object.fromEntries(kept);
    else delete out.lowAtPlace;
  }
  // Suppliers too: only ones that exist are kept on the item.
  if (input.suppliers?.length) {
    const sups = new Set((await getRepo().listDocs<{ id: string }>('suppliers')).map((s) => s.id));
    const kept = input.suppliers.filter((s) => sups.has(s));
    if (kept.length) out.suppliers = kept;
    else delete out.suppliers;
  }
  return out;
}

/**
 * An item as saved over an older one. The old per-place levels are kept as they were (they are
 * never read once lowAt is set); a level the shop cleared is saved as null, so the old ones do
 * not come back in its place.
 */
function keepOld(next: Item, old: Item): Item {
  if (!old.reorderAt) return next;
  return { ...next, reorderAt: old.reorderAt, ...(next.lowAt ? {} : { lowAt: null }) };
}

function checked(body: unknown): ItemInput {
  const r = checkItem(body as ItemInput);
  if (!r.ok) throw new HttpError(400, r.error);
  return r.value;
}

/**
 * Refuses a barcode another active item already has (409, naming it), and once saved takes the
 * item's codes off the "Scanned, not linked" list.
 */
async function barcodesFree(item: Item): Promise<void> {
  if (!item.active) return;
  const clash = barcodeClash(await getRepo().listItems(), item);
  if (clash) {
    throw new HttpError(409, 'The barcode ' + clash.code + ' is already on ' + (clash.other.nameEn || clash.other.nameKn));
  }
}
const unitCodes = (item: Item) => item.units.flatMap((u) => u.barcodes ?? []);

adminRoutes.post(
  '/items',
  admin,
  handler(async (req, res) => {
    const input = await dropUnknownPlaces(checked(req.body));
    const item: Item = { ...input, id: newId('it'), active: true, updatedAt: new Date().toISOString() };
    await barcodesFree(item);
    await getRepo().saveItem(item);
    await dropUnknownScans(unitCodes(item));
    emit('items');
    res.status(201).json(item);
  }),
);

adminRoutes.put(
  '/items/:id',
  admin,
  handler(async (req, res) => {
    const repo = getRepo();
    const old = await repo.getItem(String(req.params.id));
    if (!old) throw new HttpError(404, 'No such item');
    const input = await dropUnknownPlaces(checked(req.body));
    const item = keepOld({ ...input, id: old.id, active: input.active ?? old.active, updatedAt: new Date().toISOString() }, old);
    await barcodesFree(item);
    await repo.saveItem(item);
    await dropUnknownScans(unitCodes(item));
    emit('items');
    res.json(item);
  }),
);

// ---------------------------------------------------------------- scanned, not linked

/** Barcodes the counter scanned that no item has yet, newest first. */
adminRoutes.get(
  '/admin/unknown-scans',
  admin,
  handler(async (_req, res) => {
    res.json({ scans: await listUnknownScans() });
  }),
);

/** "This code is that item, in that unit": the code goes on the unit, and off the list. */
adminRoutes.post(
  '/admin/unknown-scans/:code/link',
  admin,
  handler(async (req, res) => {
    const code = cleanBarcode(req.params.code);
    if (!isBarcode(code)) throw new HttpError(400, 'That is not a barcode');
    const body = z.object({ itemId: z.string().min(1).max(60), unit: z.string().max(16).optional() }).parse(req.body);
    const repo = getRepo();
    const old = await repo.getItem(body.itemId);
    if (!old) throw new HttpError(404, 'No such item');
    const unit = findUnit(old, body.unit || sellUnitOf(old).code) ?? old.units[0]!;
    const input = checked({
      ...old,
      units: old.units.map((u) => (u.code === unit.code ? { ...u, barcodes: [...(u.barcodes ?? []), code] } : u)),
    });
    const item = keepOld({ ...input, id: old.id, active: old.active, updatedAt: new Date().toISOString() }, old);
    await barcodesFree(item);
    await repo.saveItem(item);
    await dropUnknownScans([code]);
    emit('items');
    res.json(item);
  }),
);

/** Not a product the shop sells: off the list. Scanned again, it comes back. */
adminRoutes.delete(
  '/admin/unknown-scans/:code',
  admin,
  handler(async (req, res) => {
    await dropUnknownScans([cleanBarcode(req.params.code)]);
    res.status(204).end();
  }),
);

/** The categories items already use, for the category box to suggest. */
adminRoutes.get(
  '/categories',
  admin,
  handler(async (_req, res) => {
    const seen = new Map<string, string>();
    for (const i of await getRepo().listItems()) {
      const c = String(i.category ?? '').trim();
      if (c && !seen.has(c.toLowerCase())) seen.set(c.toLowerCase(), c);
    }
    res.json([...seen.values()].sort((a, b) => a.localeCompare(b)));
  }),
);

/**
 * A category renamed: every item in it moves to the new name (build 100). A name another category
 * already has puts the two together. An empty new name takes the items out of any category.
 */
adminRoutes.post(
  '/categories/rename',
  admin,
  handler(async (req, res) => {
    const body = z.object({ from: z.string().trim().min(1).max(60), to: z.string().trim().max(60) }).parse(req.body);
    const repo = getRepo();
    const at = new Date().toISOString();
    const same = (c: string | undefined) => String(c ?? '').trim().toLowerCase() === body.from.toLowerCase();
    // A category already spelt another way ("drinks" beside "Drinks"): join it under that spelling.
    const join = body.to
      ? (await repo.listItems()).find((i) => !same(i.category) && String(i.category ?? '').trim().toLowerCase() === body.to.toLowerCase())
      : undefined;
    const to = join ? String(join.category ?? '').trim() : body.to;
    let changed = 0;
    for (const item of await repo.listItems()) {
      if (!same(item.category)) continue;
      const { category: _old, ...rest } = item;
      await repo.saveItem({ ...rest, ...(to ? { category: to } : {}), updatedAt: at });
      changed++;
    }
    if (changed) emit('items');
    res.json({ changed, to });
  }),
);

/** The racks items already use at each place, for the rack boxes to suggest. Keyed by place id. */
adminRoutes.get(
  '/racks',
  admin,
  handler(async (_req, res) => {
    const items = await getRepo().listItems();
    const out: Record<string, string[]> = {};
    for (const loc of new Set(items.flatMap((i) => Object.keys(i.racks ?? {})))) {
      const names = rackNames(items, loc);
      if (names.length) out[loc] = names;
    }
    res.json(out);
  }),
);

/**
 * What is running low in all places together (the Home count's rule), for the new order form:
 * what each has, its level (both in base units) and what to buy, in the buying unit. With
 * `?supplier=`, that supplier's own items come first; each group is by name.
 */
adminRoutes.get(
  '/admin/low',
  admin,
  handler(async (req, res) => {
    const repo = getRepo();
    const sup = typeof req.query.supplier === 'string' ? req.query.supplier : '';
    const [items, stock] = await Promise.all([repo.listItems(), repo.listStock()]);
    const totals = totalsByItem(stock);
    const out = items.flatMap((i) => {
      const have = totals.get(i.id) ?? 0;
      const s = i.active && isLow(i, have) ? suggestBuyQty(i, have) : undefined;
      if (!s) return [];
      const level = lowBase(i)!;
      return [{ itemId: i.id, name: i.nameEn, nameKn: i.nameKn, have, level, unit: s.unit, suggestQty: s.qty, supplierIds: i.suppliers ?? [], units: i.units, defaultUnit: i.defaultUnit }];
    });
    const mine = (r: { supplierIds: string[] }) => (sup && r.supplierIds.includes(sup) ? 0 : 1);
    out.sort((a, b) => mine(a) - mine(b) || a.name.localeCompare(b.name));
    res.json(out);
  }),
);

/** Who supplies each item, the usual one first: hand-added ones and those found in purchase orders. */
adminRoutes.get(
  '/item-suppliers',
  admin,
  handler(async (_req, res) => {
    const repo = getRepo();
    const [items, pos] = await Promise.all([repo.listItems(), repo.listDocs<PurchaseOrder>('pos')]);
    const out: Record<string, ItemSupplierRow[]> = {};
    for (const it of items) {
      const rows = itemSuppliers(it, pos);
      if (rows.length) out[it.id] = rows;
    }
    res.json(out);
  }),
);

/**
 * The summary at the top of an item's Stock tab: the total, its value at cost, the last time it
 * was bought and sold, and how many days it lasts at the last 30 days' sales. Plus its suppliers.
 */
adminRoutes.get(
  '/items/:id/info',
  admin,
  handler(async (req, res) => {
    const repo = getRepo();
    const item = await repo.getItem(String(req.params.id));
    if (!item) throw new HttpError(404, 'No such item');
    const [stock, moves, pos, rank] = await Promise.all([repo.listStock([item.id]), repo.listMoves({ itemId: item.id, limit: 5000 }), repo.listDocs<PurchaseOrder>('pos'), salesRank()]);
    const mine = pos.filter((p) => p.lines.some((l) => l.itemId === item.id));
    res.json({ info: stockInfo(item, totalQty(item, stock), moves, mine), suppliers: itemSuppliers(item, mine),
      // The unit billing fills in while none is chosen here (2026-12-23): Details names it.
      autoSell: unitsForBilling({ ...item, sellUnit: undefined }, rank.units.get(item.id) ?? {}).sell.code });
  }),
);

// ---------------------------------------------------------------- stock

adminRoutes.get(
  '/stock',
  admin,
  handler(async (_req, res) => {
    res.json(await getRepo().listStock());
  }),
);

adminRoutes.get(
  '/items/:id/moves',
  admin,
  handler(async (req, res) => {
    const limit = Math.min(1000, Math.max(1, Number(req.query.limit) || 30));
    const repo = getRepo();
    const moves = await repo.listMoves({ itemId: String(req.params.id), limit });
    // Sold to whom (2026-12-13): a sale's ref names its bill, and the bill (as read from billing)
    // names the customer. One read for all the bills on the page.
    const nos = [...new Set(moves.map((m) => billNoOfRef(m.ref)).filter((n): n is number => n != null))];
    const bills = nos.length
      ? await repo.listDocs<{ id: string; no: number; customer?: { name?: string } | null }>('bills', { filter: { no: nos }, fields: ['no', 'customer'] })
      : [];
    const byNo = new Map(bills.map((b) => [b.no, b]));
    res.json(moves.map((m) => {
      const no = billNoOfRef(m.ref);
      if (no == null) return m;
      const b = byNo.get(no);
      return { ...m, bill: { no, customer: b?.customer?.name?.trim() || null } };
    }));
  }),
);

async function itemAndPlace(itemId: string, locationId: string): Promise<{ item: Item; loc: Location }> {
  const repo = getRepo();
  const [item, locs] = await Promise.all([repo.getItem(itemId), repo.listLocations()]);
  const loc = locs.find((l) => l.id === locationId);
  if (!item) throw new HttpError(404, 'No such item');
  if (!loc) throw new HttpError(404, 'No such place');
  return { item, loc };
}

const qtyNumber = z.coerce.number().finite().min(0, 'The count cannot be below zero').max(10_000_000);

/** The first count of an item in a place. Only once: after that, a correction says why. */
adminRoutes.post(
  '/stock/open',
  admin,
  handler(async (req, res) => {
    const body = z.object({ itemId: z.string(), locationId: z.string(), qty: qtyNumber }).parse(req.body);
    const { item, loc } = await itemAndPlace(body.itemId, body.locationId);
    const repo = getRepo();
    const before = await repo.listMoves({ itemId: item.id, locationId: loc.id, limit: 1 });
    if (before.length) throw new HttpError(409, 'This place already has a count for this item. Correct the count instead.');
    const posted = await post(repo, [
      {
        id: newId('mv'),
        key: 'open:' + item.id + ':' + loc.id,
        at: new Date().toISOString(),
        kind: 'open',
        itemId: item.id,
        to: loc.id,
        qty: body.qty,
        ref: 'opening',
        by: req.person!.id,
      },
    ]);
    res.status(201).json({ posted: posted.length });
  }),
);

/**
 * Sets the count of an item in a place to what is actually there, recording the difference as a
 * move with a reason. The difference is taken from the ledger, not the cache, so a correction is
 * right even if the cache had drifted.
 *
 * With `add` instead of `actual` (Inventory's quick edit, "Add"), that many base units are put
 * in on top of whatever the ledger holds, so a sale posted meanwhile is never written over.
 */
adminRoutes.post(
  '/stock/adjust',
  admin,
  handler(async (req, res) => {
    const body = z
      .object({
        itemId: z.string(),
        locationId: z.string(),
        actual: z.coerce.number().finite().min(-10_000_000).max(10_000_000).optional(),
        add: z.coerce.number().finite().gt(0, 'Add more than zero').max(10_000_000).optional(),
        // Quick edit's "Damaged", "Expired", "Remove": that many taken out of what the ledger holds.
        remove: z.coerce.number().finite().gt(0, 'Remove more than zero').max(10_000_000).optional(),
        reason: z.enum(ADJUST_REASONS),
        note: z.string().trim().max(200).optional(),
        /** Sent by the screen so a double tap posts once. */
        requestId: z.string().max(60).optional(),
      })
      .refine((b) => [b.actual, b.add, b.remove].filter((x) => x != null).length === 1, 'Send one of: the count now, the quantity to add, or the quantity to remove')
      .parse(req.body);
    const { item, loc } = await itemAndPlace(body.itemId, body.locationId);
    const repo = getRepo();
    const levels = await repo.ledgerLevels([item.id]);
    const now = levels.find((l) => l.locationId === loc.id)?.qty ?? 0;
    const delta = Math.round((body.add != null ? body.add : body.remove != null ? -body.remove : body.actual! - now) * 1000) / 1000;
    if (delta === 0) {
      res.json({ posted: 0, qty: now });
      return;
    }
    const posted = await post(repo, [
      {
        id: newId('mv'),
        key: 'adj:' + (body.requestId ?? newId('r')),
        at: new Date().toISOString(),
        kind: 'adjust',
        itemId: item.id,
        ...(delta < 0 ? { from: loc.id } : { to: loc.id }),
        qty: Math.abs(delta),
        ref: body.reason,
        by: req.person!.id,
        ...(body.note ? { note: body.note } : {}),
      },
    ]);
    res.json({ posted: posted.length, qty: body.actual ?? Math.round((now + delta) * 1000) / 1000 });
  }),
);

adminRoutes.post(
  '/stock/recount',
  admin,
  handler(async (_req, res) => {
    res.json(await reconcile(getRepo()));
  }),
);

// ---------------------------------------------------------------- learned Kannada spellings
// {english word: Kannada} the shopkeeper corrected after "A -> ಅ"; the button uses them next time.

async function translitOf(repo: ReturnType<typeof getRepo>): Promise<Record<string, string>> {
  const doc = await repo.getDoc<{ id: string; words?: Record<string, string> }>('meta', 'translit');
  return doc?.words ?? {};
}

adminRoutes.get(
  '/admin/translit',
  admin,
  handler(async (_req, res) => {
    res.json(await translitOf(getRepo()));
  }),
);

adminRoutes.put(
  '/admin/translit',
  admin,
  handler(async (req, res) => {
    const body = z
      .record(z.string().trim().toLowerCase().regex(/^[a-z]{1,40}$/), z.string().trim().min(1).max(80))
      .parse(req.body);
    const repo = getRepo();
    const words = { ...(await translitOf(repo)), ...body };
    await repo.putDoc('meta', { id: 'translit', words });
    res.json(words);
  }),
);

// ---------------------------------------------------------------- settings

adminRoutes.get(
  '/admin/settings',
  admin,
  handler(async (_req, res) => {
    res.json(await settingsOf(getRepo()));
  }),
);

adminRoutes.put(
  '/admin/settings',
  admin,
  handler(async (req, res) => {
    const body = z
      .object({
        roundTo: z.number().refine((n) => (ROUND_STEPS as readonly number[]).includes(n), 'Round to none, 1, 5 or 10 rupees').optional(),
        // The delivery rule: up to this many item lines and rupees goes by bike.
        bikeMaxItems: z.number().int().min(0).max(1000).optional(),
        bikeMaxAmount: z.number().min(0).max(10_000_000).optional(),
        shopLat: z.number().min(-90).max(90).optional(),
        shopLng: z.number().min(-180).max(180).optional(),
        // The phone customers see on the tracking page; '' clears it.
        shopPhone: z.string().trim().max(20).optional(),
      })
      .parse(req.body);
    const repo = getRepo();
    const next = { ...(await settingsOf(repo)) };
    if (body.roundTo != null) next.roundTo = body.roundTo as (typeof ROUND_STEPS)[number];
    if (body.bikeMaxItems != null) next.bikeMaxItems = body.bikeMaxItems;
    if (body.bikeMaxAmount != null) next.bikeMaxAmount = body.bikeMaxAmount;
    if (body.shopLat != null && body.shopLng != null) {
      next.shopLat = body.shopLat;
      next.shopLng = body.shopLng;
    }
    if (body.shopPhone != null) {
      const ph = normalisePhone(body.shopPhone);
      if (body.shopPhone && ph.length !== 10) throw new HttpError(400, 'The shop phone should be 10 digits');
      if (ph) next.shopPhone = ph;
      else delete next.shopPhone;
    }
    await repo.putDoc('meta', { id: 'settings', ...next });
    // Every screen showing a bill total shows it rounded the new way.
    emit('bills');
    res.json(next);
  }),
);

// ---------------------------------------------------------------- vehicles

const vehicleBody = z.object({
  number: z.string().trim().min(1, 'Give the vehicle number').max(40),
  type: z.string().trim().max(30).default(''),
  driverName: z.string().trim().max(60).default(''),
  driverPhone: z.string().trim().max(20).default(''),
  active: z.boolean().optional(),
  kind: z.enum(['bike', 'car']).optional(),
});

/** "KA-17 AB 1234" and "ka17ab1234" are the same vehicle. */
export const vehicleKey = (s: string) => s.toLowerCase().replace(/[^a-z0-9\u0c80-\u0cff]/g, '');

/** The same number twice would make "trips by vehicle" count one vehicle as two. */
async function checkVehicle(b: z.infer<typeof vehicleBody>, id?: string): Promise<string> {
  const phone = b.driverPhone ? normalisePhone(b.driverPhone) : '';
  if (b.driverPhone && phone.length !== 10) throw new HttpError(400, 'The driver\'s phone should be 10 digits');
  const all = await getRepo().listDocs<Vehicle>('vehicles');
  if (all.some((v) => v.id !== id && vehicleKey(v.number) === vehicleKey(b.number))) throw new HttpError(409, 'This vehicle is already in the list');
  return phone;
}

adminRoutes.get(
  '/admin/vehicles',
  admin,
  handler(async (_req, res) => {
    const all = await getRepo().listDocs<Vehicle>('vehicles');
    res.json(all.sort((a, b) => Number(b.active) - Number(a.active) || a.number.localeCompare(b.number)));
  }),
);

adminRoutes.post(
  '/admin/vehicles',
  admin,
  handler(async (req, res) => {
    const b = vehicleBody.parse(req.body);
    const phone = await checkVehicle(b);
    const v: Vehicle = { id: newId('veh'), number: b.number, type: b.type, driverName: b.driverName, driverPhone: phone, active: true, ...(b.kind ? { kind: b.kind } : {}) };
    await getRepo().putDoc('vehicles', v);
    res.status(201).json(v);
  }),
);

adminRoutes.put(
  '/admin/vehicles/:id',
  admin,
  handler(async (req, res) => {
    const b = vehicleBody.parse(req.body);
    const repo = getRepo();
    const old = await repo.getDoc<Vehicle>('vehicles', String(req.params.id));
    if (!old) throw new HttpError(404, 'No such vehicle');
    const phone = await checkVehicle(b, old.id);
    const v: Vehicle = { ...old, number: b.number, type: b.type, driverName: b.driverName, driverPhone: phone, active: b.active ?? old.active, ...(b.kind ? { kind: b.kind } : {}) };
    await repo.putDoc('vehicles', v);
    res.json(v);
  }),
);

/** Past trips keep the number written on them, so removing a vehicle loses no history. */
adminRoutes.delete(
  '/admin/vehicles/:id',
  admin,
  handler(async (req, res) => {
    const repo = getRepo();
    if (!(await repo.getDoc<Vehicle>('vehicles', String(req.params.id)))) throw new HttpError(404, 'No such vehicle');
    await repo.deleteDoc('vehicles', String(req.params.id));
    res.json({ ok: true });
  }),
);

// ---------------------------------------------------------------- files

/** A shop day starts at midnight in India, wherever the server is. */
function istDayStart(day: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new HttpError(400, 'Dates are YYYY-MM-DD');
  return new Date(day + 'T00:00:00+05:30').toISOString();
}

function sendCsv(res: import('express').Response, name: string, body: string): void {
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="' + name + '"');
  res.send(body);
}

adminRoutes.get(
  '/export/items.csv',
  admin,
  handler(async (_req, res) => {
    const repo = getRepo();
    const [items, shop, places] = await Promise.all([repo.listItems(), shopOf(repo), repo.listLocations()]);
    items.sort((a, b) => (a.nameEn || a.nameKn).localeCompare(b.nameEn || b.nameKn));
    sendCsv(res, 'items.csv', itemsToCsv(items, shop.id, placeOrder(places).filter((l) => l.active)));
  }),
);

function sendXlsx(res: import('express').Response, name: string, body: Uint8Array): void {
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', 'attachment; filename="' + name + '"');
  res.send(Buffer.from(body));
}

/** The items file as an Excel workbook: the same columns as items.csv. */
adminRoutes.get(
  '/export/items.xlsx',
  admin,
  handler(async (_req, res) => {
    const repo = getRepo();
    const [items, shop, places] = await Promise.all([repo.listItems(), shopOf(repo), repo.listLocations()]);
    items.sort((a, b) => (a.nameEn || a.nameKn).localeCompare(b.nameEn || b.nameKn));
    const [header = [], ...rows] = parseCsv(itemsToCsv(items, shop.id, placeOrder(places).filter((l) => l.active))).filter((r) => r.some((c) => c !== ''));
    // Numbers go in as numbers, so a price can be summed; everything else stays text. A long run
    // of digits is a barcode, not a number: as one, Excel would show 8.90908E+12 and lose digits.
    const typed: Cell[][] = rows.map((r) => r.map((c) => (/^-?\d+(\.\d+)?$/.test(c) && !/^0\d/.test(c) && !/^\d{12,}$/.test(c) ? Number(c) : c)));
    sendXlsx(res, 'items.xlsx', toXlsx([{ name: 'Items', header, rows: typed }]));
  }),
);

/** The running-out level as the shop typed it: "2 box". */
function lowWords(it: Item): string {
  const l = lowAtOf(it);
  return l ? l.qty + ' ' + l.unit : '';
}

/** Below zero is about this place; running low is about all places together. */
function stockStatus(it: Item, q: number, total: number): string {
  return q < 0 ? 'below zero' : isLow(it, total) ? 'running low' : '';
}

/** Stock as a workbook: one sheet per place, the shop first, the same columns as stock.csv. */
adminRoutes.get(
  '/export/stock.xlsx',
  admin,
  handler(async (_req, res) => {
    const repo = getRepo();
    const [items, locs, stock] = await Promise.all([repo.listItems(), repo.listLocations(), repo.listStock()]);
    const qty = new Map(stock.map((s) => [s.itemId + '|' + s.locationId, s.qty]));
    const totals = totalsByItem(stock);
    const sheets = placeOrder(locs).map((loc) => ({
      name: loc.name,
      header: ['item_id', 'name_en', 'name_kn', 'qty_base', 'base_unit', 'as_units', 'rack', 'total_all_places', 'running_out_below', 'status'],
      rows: items
        .filter((i) => i.active)
        .map((it) => {
          const q = qty.get(it.id + '|' + loc.id) ?? 0;
          const total = totals.get(it.id) ?? 0;
          return [it.id, it.nameEn, it.nameKn, q, it.units[0]!.code, describeQty(it, q), it.racks[loc.id] ?? '', total, lowWords(it), stockStatus(it, q, total)];
        }),
    }));
    sendXlsx(res, 'stock.xlsx', toXlsx(sheets));
  }),
);

adminRoutes.get(
  '/export/stock.csv',
  admin,
  handler(async (_req, res) => {
    const repo = getRepo();
    const [items, locs, stock] = await Promise.all([repo.listItems(), repo.listLocations(), repo.listStock()]);
    const qty = new Map(stock.map((s) => [s.itemId + '|' + s.locationId, s.qty]));
    const totals = totalsByItem(stock);
    const rows: (string | number)[][] = [];
    for (const it of items.filter((i) => i.active)) {
      const total = totals.get(it.id) ?? 0;
      for (const loc of locs) {
        const q = qty.get(it.id + '|' + loc.id) ?? 0;
        rows.push([
          it.id,
          it.nameEn,
          it.nameKn,
          loc.name,
          q,
          it.units[0]!.code,
          describeQty(it, q),
          it.racks[loc.id] ?? '',
          total,
          lowWords(it),
          stockStatus(it, q, total),
        ]);
      }
    }
    sendCsv(
      res,
      'stock.csv',
      toCsv(['item_id', 'name_en', 'name_kn', 'place', 'qty_base', 'base_unit', 'as_units', 'rack', 'total_all_places', 'running_out_below', 'status'], rows),
    );
  }),
);

adminRoutes.get(
  '/export/ledger.csv',
  admin,
  handler(async (req, res) => {
    const repo = getRepo();
    const from = req.query.from ? istDayStart(String(req.query.from)) : undefined;
    const to = req.query.to ? new Date(Date.parse(istDayStart(String(req.query.to))) + 86_400_000).toISOString() : undefined;
    const [moves, items, locs, people] = await Promise.all([
      repo.listMoves({ ...(from ? { from } : {}), ...(to ? { to } : {}) }),
      repo.listItems(),
      repo.listLocations(),
      repo.listPeople(),
    ]);
    const itemName = new Map(items.map((i) => [i.id, i.nameEn || i.nameKn]));
    const placeName = new Map(locs.map((l) => [l.id, l.name]));
    const who = new Map(people.map((p) => [p.id, p.name]));
    const rows = moves
      .reverse()
      .map((m) => [
        m.at,
        m.kind,
        m.itemId,
        itemName.get(m.itemId) ?? '',
        m.from ? placeName.get(m.from) ?? m.from : '',
        m.to ? placeName.get(m.to) ?? m.to : '',
        m.qty,
        m.ref,
        who.get(m.by) ?? m.by,
        m.note ?? '',
      ]);
    sendCsv(res, 'ledger.csv', toCsv(['at', 'kind', 'item_id', 'item', 'from', 'to', 'qty_base', 'ref', 'by', 'note'], rows));
  }),
);

/** The parts of an item a spreadsheet can change, for telling "changed" from "unchanged". */
function comparable(i: ItemInput): string {
  return JSON.stringify([i.nameEn, i.nameKn, i.category ?? '', i.units, i.aliases, i.racks, lowAtOf(i) ?? null, lowAtPlaceOf(i), i.sellUnit ?? '', i.active ?? true]);
}

/**
 * Brings in the items spreadsheet. All or nothing: if any row has a problem, nothing is changed
 * and every problem is listed, so a half-imported catalogue never happens. `dry` only reports.
 */
adminRoutes.post(
  '/import/items',
  admin,
  handler(async (req, res) => {
    const { csv, dry } = z.object({ csv: z.string().max(2_000_000), dry: z.boolean().default(true) }).parse(req.body);
    const repo = getRepo();
    const [existing, shop, places] = await Promise.all([repo.listItems(), shopOf(repo), repo.listLocations()]);
    const byId = new Map(existing.map((i) => [i.id, i]));
    const parsed = itemsFromCsv(csv, shop.id, places);
    const errors = [...parsed.errors];
    const ready: { input: ItemInput; row: number; old?: Item }[] = [];

    for (const [i, raw] of parsed.items.entries()) {
      const row = parsed.rows[i] ?? 0;
      const old = raw.id ? byId.get(raw.id) : undefined;
      if (raw.id && !old) {
        errors.push({ row, message: 'item_id "' + raw.id + '" is not in the shop. Leave item_id empty for a new item.' });
        continue;
      }
      // Keep racks for godowns: the spreadsheet only carries the shop's. An empty low_at keeps
      // the level the item has, and so does an empty low_<place> for that place.
      const oldLow = old ? lowAtOf(old) : undefined;
      const oldPlaceLow = old ? lowAtPlaceOf(old) : {};
      // A file without the barcodes column keeps each unit's codes, matched by unit code. A unit
      // kept out of billing stays out: the file has no column for it.
      const units = old
        ? raw.units.map((u) => {
            const was = old.units.find((o) => o.code.toLowerCase() === u.code.toLowerCase());
            return {
              ...u,
              ...(!u.barcodes && was?.barcodes?.length ? { barcodes: was.barcodes } : {}),
              ...(was?.hideInBilling ? { hideInBilling: true } : {}),
            };
          })
        : raw.units;
      const merged: ItemInput = old
        ? {
            // What the spreadsheet has no column for stays as it was.
            ...(old.defaultUnit ? { defaultUnit: old.defaultUnit } : {}),
            ...(old.sellUnit ? { sellUnit: old.sellUnit } : {}),
            ...(old.unitOrder ? { unitOrder: old.unitOrder } : {}),
            ...(old.suppliers ? { suppliers: old.suppliers } : {}),
            ...raw, units, racks: { ...old.racks, ...raw.racks }, ...(!raw.lowAt && !raw.reorderAt && oldLow ? { lowAt: oldLow } : {}), ...(Object.keys(oldPlaceLow).length || raw.lowAtPlace ? { lowAtPlace: { ...oldPlaceLow, ...raw.lowAtPlace } } : {}), active: raw.active ?? old.active }
        : raw;
      const r = checkItem(merged);
      if (!r.ok) {
        errors.push({ row, message: (raw.nameEn || raw.nameKn || raw.id || 'An item') + ': ' + r.error });
        continue;
      }
      ready.push({ input: r.value, row, ...(old ? { old } : {}) });
    }

    // No barcode on two active items, across the file and the items it leaves as they are.
    const after: Item[] = [
      ...existing.filter((i) => !ready.some((r) => r.old?.id === i.id)),
      ...ready.map((r, n) => ({ ...r.input, id: r.old?.id ?? 'new-' + n, active: r.input.active ?? r.old?.active ?? true, updatedAt: '' }) as Item),
    ];
    const told = new Set<string>();
    ready.forEach((r, n) => {
      const item = after[after.length - ready.length + n]!;
      const clash = item.active ? barcodeClash(after, item) : null;
      if (!clash || told.has(clash.code)) return;
      told.add(clash.code);
      errors.push({ row: r.row, message: 'The barcode ' + clash.code + ' is on both ' + (item.nameEn || item.nameKn) + ' and ' + (clash.other.nameEn || clash.other.nameKn) });
    });

    const added = ready.filter((r) => !r.old).length;
    const changed = ready.filter((r) => r.old && comparable(r.input) !== comparable(r.old)).length;
    const unchanged = ready.length - added - changed;

    if (!dry && errors.length === 0) {
      const now = new Date().toISOString();
      for (const r of ready) {
        if (r.old && comparable(r.input) === comparable(r.old)) continue;
        const next: Item = { ...r.input, id: r.old?.id ?? newId('it'), active: r.input.active ?? true, updatedAt: now };
        await repo.saveItem(r.old ? keepOld(next, r.old) : next);
      }
    }
    res.json({ added, changed, unchanged, errors, applied: !dry && errors.length === 0 });
  }),
);
