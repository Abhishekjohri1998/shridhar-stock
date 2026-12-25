import { createHash, timingSafeEqual } from 'node:crypto';
import express, { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import {
  cleanBarcode,
  findBarcode,
  findUnit,
  hasInk,
  isBarcode,
  type Item,
  type Ink,
  isActiveRole,
  itemMatches,
  matchedAliasUnit,
  normalisePhone,
  priceFor,
  rateRange,
  retiredRoleMessage,
  unitRate1,
  slabsFor,
  costOfUnit,
  matchTier,
  unitsForBilling,
  categoryMatches,
} from '@stock/core';
import { issueToken, publicPerson, renewablePerson } from '../auth';
import { ERASE_MODES, makeBackup, validateBackup } from '../backup';
import { eraseStock, RESTORE_LIMIT, restoreStock } from './backup';
import { verifyPin } from '../pin';
import { lockedFor, recordFailure, recordSuccess } from '../ratelimit';
import { env } from '../env';
import { handler, HttpError } from '../http';
import { getRepo } from '../store';
import { settingsOf } from '../setup';
import { putDraft } from '../billing/drafts';
import { noteUnknownScan } from '../barcodes';
import { salesRank, type SalesRank } from '../salesRank';

/**
 * What the billing server asks stock while a bill is written: items as the counter types, the
 * rate for a quantity, the round-off step, and the live draft for the worker's screen.
 *
 * Billing's server calls this, never a browser, with the shared LINK_KEY in X-Link-Key. With no
 * key set here the whole door answers 404, as if it were not there.
 */
export const billingLinkRoutes = Router();

const digest = (s: string) => createHash('sha256').update(s).digest();

/** The shared key, checked first on every link address (and before the restore's large body). */
export function linkKeyCheck(req: Request, res: Response, next: NextFunction): void {
  if (!env.linkKey) {
    res.status(404).json({ error: 'No such address' });
    return;
  }
  // Compared as fixed-length hashes, in constant time, so the answer's timing says nothing.
  if (!timingSafeEqual(digest(String(req.get('x-link-key') ?? '')), digest(env.linkKey))) {
    res.status(401).json({ error: 'Wrong link key' });
    return;
  }
  next();
}

billingLinkRoutes.use(linkKeyCheck);

billingLinkRoutes.get(
  '/items',
  handler(async (req, res) => {
    // By id (2026-12-23): the items already on a bill, so billing can colour their units again after
    // a restart, or for a bill from another device, without searching for each by name.
    if (req.query.ids !== undefined) {
      const ids = new Set(String(req.query.ids).split(',').map((s) => s.trim()).filter(Boolean).slice(0, 60));
      const rank = ids.size ? await salesRank() : null;
      const on = ids.size ? (await getRepo().listItems()).filter((i) => ids.has(i.id)) : [];
      return res.json({ items: on.map((i) => linkItem(i, undefined, rank)) });
    }
    const q = String(req.query.q ?? '').trim();
    const limit = Math.min(50, Math.max(1, Number(req.query.limit) || 8));
    const found = q ? (await getRepo().listItems()).filter((i) => i.active && itemMatches(i, q)) : [];
    // The best name match first, then what sells most (build 100): typing "su" puts the sugar the
    // shop sells every day above the soap it sold once.
    const rank = found.length ? await salesRank() : null;
    const sold = (i: Item) => rank?.lines.get(i.id) ?? 0;
    const byName = found
      .map((i) => ({ i, tier: matchTier(i, q), n: sold(i) }))
      .sort((a, b) => a.tier - b.tier || b.n - a.n)
      .map((x) => x.i);
    // A group's name (2026-12-13): "biscuits" brings every biscuit, after the names that matched,
    // what sells most first.
    const named = new Set(byName.map((i) => i.id));
    const all = q ? await getRepo().listItems() : [];
    const inGroup = all.filter((i) => i.active && !named.has(i.id) && categoryMatches(i.category, q));
    const groupRank = inGroup.length && !rank ? await salesRank() : rank;
    const groupSold = (i: Item) => groupRank?.lines.get(i.id) ?? 0;
    inGroup.sort((a, b) => groupSold(b) - groupSold(a) || (a.nameEn || a.nameKn).localeCompare(b.nameEn || b.nameKn));
    const items = [...byName, ...inGroup].slice(0, limit);
    res.json({
      items: items.map((i) => {
        // Typed through an other name tied to a unit ("HG box" -> Box): billing picks that unit.
        const au = matchedAliasUnit(i, q);
        return linkItem(i, au ? findUnit(i, au)?.code : undefined, groupRank);
      }),
    });
  }),
);

/**
 * An item as billing sees it: names, units with their rates. A selling unit the shop chose comes
 * first and is the one a pick fills the line with (2026-12-21); else the unit sold most lately
 * (build 100); with nothing sold yet, the default unit, then the shop's own order. Units kept for
 * reference only stay out, except the one a scan matched (unitsForBilling).
 */
function linkItem(i: Item, matchedUnit?: string, rank?: SalesRank | null) {
  const sold = rank?.units.get(i.id) ?? {};
  const { units, sell } = unitsForBilling(i, sold, matchedUnit);
  return {
    id: i.id,
    nameEn: i.nameEn,
    nameKn: i.nameKn,
    // The item's group (2026-12-13), so billing can say why a group search listed it.
    ...(i.category ? { category: i.category } : {}),
    sellUnit: sell.code,
    units: units.map((u) => {
      // Its own ranges and the other units' (2026-12-25), so billing prices "4 of 250 g" as 1 Kg.
      const slabs = slabsFor(i, u);
      const cost = costOfUnit(i, u);
      return {
      code: u.code,
      label: u.label,
      labelKn: u.labelKn,
      // The rate for one of this unit: a slab that starts at 1 sets it, else the unit's price.
      // The base rate before slabs goes as basePrice. The cost goes too (build 101, the owner's
      // asking): billing shows it small under the line, on the shop's own tablet.
      price: unitRate1(u),
      ...(slabs.length ? { basePrice: u.price, slabs: slabs.map((x) => ({ minQty: x.minQty, rate: x.rate })) } : {}),
      ...(u.min != null ? { min: u.min } : {}),
      ...(u.max != null ? { max: u.max } : {}),
      ...(cost != null ? { cost } : {}),
      };
    }),
    ...(matchedUnit ? { matchedUnit } : {}),
  };
}

/**
 * A code the counter's scanner read. Found: the item, in the unit that carries the code, exactly
 * as /items sends it with `matchedUnit` set. Not found: 404, and the code waits in Inventory under
 * "Scanned, not linked" for the admin to say what it is.
 */
billingLinkRoutes.get(
  '/barcode',
  handler(async (req, res) => {
    const code = cleanBarcode(req.query.code);
    if (!isBarcode(code)) throw new HttpError(400, 'That is not a barcode');
    const hit = findBarcode(await getRepo().listItems(), code);
    if (!hit) {
      await noteUnknownScan(code);
      res.status(404).json({ unknown: true, error: 'No item has that barcode yet' });
      return;
    }
    // With what sells most, as the search has it: a scan and a search name the same default unit.
    res.json({ item: linkItem(hit.item, findUnit(hit.item, hit.unit)?.code ?? hit.unit, await salesRank()) });
  }),
);

billingLinkRoutes.get(
  '/quote',
  handler(async (req, res) => {
    const qty = Number(req.query.qty);
    if (!(qty > 0)) throw new HttpError(400, 'qty must be more than 0');
    const item = (await getRepo().listItems()).find((i) => i.id === String(req.query.item ?? ''));
    const unit = item && findUnit(item, String(req.query.unit ?? ''));
    if (!item || !unit) throw new HttpError(404, 'No such item or unit');
    const p = priceFor(item, unit.code, qty);
    const range = rateRange(unit, p.rate);
    res.json({ rate: p.rate, amount: p.amount, unit: p.unit, slab: !!p.slab, warn: range === 'low' ? 'below' : range === 'high' ? 'above' : null });
  }),
);

billingLinkRoutes.get(
  '/settings',
  handler(async (_req, res) => {
    res.json({ roundTo: (await settingsOf(getRepo())).roundTo });
  }),
);

/** A little over the 40 KB of strokes billing sends for one bill, and per line a sane shape; more is dropped to "handwritten". */
export const DRAFT_INK_NUMBERS = 20000;
const inkShape = z.object({
  w: z.number().finite().positive().max(10000),
  h: z.number().finite().positive().max(10000),
  strokes: z.array(z.array(z.number().finite()).max(4000)).max(400),
});

/** A draft line's ink: real strokes when they are valid, else only the "it is handwritten" flag. */
function cleanInk(v: unknown): boolean | Ink {
  if (v == null || typeof v === 'boolean') return !!v;
  const p = inkShape.safeParse(v);
  if (!p.success) return true;
  const ink = { w: p.data.w, h: p.data.h, strokes: p.data.strokes.map((s) => s.map((n) => Math.round(n * 10) / 10)) };
  return hasInk(ink) ? ink : true;
}

const draftBody = z.object({
  draftId: z.string().trim().min(1).max(80),
  customerName: z.string().max(120).optional().default(''),
  closed: z.boolean().optional(),
  lines: z
    .array(
      z.object({
        key: z.string().min(1).max(80),
        nameEn: z.string().max(200).optional().default(''),
        nameKn: z.string().max(200).optional().default(''),
        qty: z.number().finite(),
        unit: z.string().max(40).optional(),
        rate: z.number().finite(),
        stockItemId: z.string().max(80).optional(),
        given: z.boolean().optional(),
        givenAt: z.number().finite().optional(),
        ink: z.any().optional(),
        moreInk: z.array(z.any()).max(8).optional(),
      }),
    )
    .max(200)
    .default([]),
});

billingLinkRoutes.post(
  '/draft',
  handler(async (req, res) => {
    const body = draftBody.parse(req.body);
    // The writing itself when billing sends it, so the worker sees it as on a saved bill.
    let budget = DRAFT_INK_NUMBERS;
    /** Whether there is room left for this writing; past the budget only "handwritten" is said. */
    const fits = (ink: Ink) => {
      const n = ink.strokes.reduce((s, st) => s + st.length, 0);
      if (n > budget) return false;
      budget -= n;
      return true;
    };
    const lines = body.lines.map(({ moreInk, ...l }) => {
      // Every line it was written on (2026-12-23): the first, then the second and third.
      const strips = [l.ink, ...(moreInk ?? [])].map(cleanInk);
      const shown = strips.filter((s): s is Ink => typeof s === 'object' && fits(s));
      const [ink, ...more] = shown;
      return { ...l, ink: ink ?? strips.some(Boolean), ...(more.length ? { moreInk: more } : {}) };
    });
    res.json({ ticks: putDraft({ ...body, lines }) });
  }),
);

const authBody = z.object({ phone: z.string().max(20), pin: z.string().max(12) });

/**
 * Billing's sign-in by person: the phone and PIN of a stock account. Answers the role, the name
 * and a normal stock session, the same one /api/auth/login issues, so the billing app can open
 * the Stock tab already signed in. The login's lock applies too. Every try arrives from billing's
 * one server, so the address part of the lock is the link itself.
 */
billingLinkRoutes.post(
  '/auth',
  handler(async (req, res) => {
    const { phone: rawPhone, pin } = authBody.parse(req.body);
    const phone = normalisePhone(rawPhone);
    const ip = 'billing-link';
    const wait = lockedFor(ip, phone);
    if (wait > 0) throw new HttpError(429, 'Too many wrong PINs. Try again in ' + Math.ceil(wait / 60000) + ' minutes.');
    const p = phone ? await getRepo().findPersonByPhone(phone) : null;
    if (!p || !p.active || !verifyPin(pin, p.pinHash)) {
      recordFailure(ip, phone);
      throw new HttpError(401, 'Wrong phone number or PIN');
    }
    recordSuccess(ip, phone);
    if (!isActiveRole(p.role)) throw new HttpError(403, retiredRoleMessage(p.role));
    res.json({ role: p.role, name: p.name, token: issueToken(p) });
  }),
);

/** Shop-auth hands out an admin session on the key alone, so a burst is capped all the same. */
const SHOP_AUTH_PER_MIN = 30;
let shopAuthWindow = { start: 0, n: 0 };

/**
 * Billing's shop-PIN sign-in: billing has already checked its shop PIN, and asks for a stock
 * session for the shop's admin so the Stock tab opens signed in. The admin is SHOP_ADMIN_PHONE
 * when set, else the oldest active admin. 409 when there is none.
 */
billingLinkRoutes.post(
  '/shop-auth',
  handler(async (_req, res) => {
    const now = Date.now();
    if (now - shopAuthWindow.start > 60000) shopAuthWindow = { start: now, n: 0 };
    if (++shopAuthWindow.n > SHOP_AUTH_PER_MIN) throw new HttpError(429, 'Too many tries. Try again in a minute.');
    const people = await getRepo().listPeople();
    const want = env.shopAdminPhone ? normalisePhone(env.shopAdminPhone) : '';
    const admins = people.filter((p) => p.active && p.role === 'admin' && isActiveRole(p.role));
    const p = want
      ? admins.find((a) => normalisePhone(a.phone) === want)
      : admins.sort((a, b) => a.createdAt.localeCompare(b.createdAt))[0];
    if (!p) throw new HttpError(409, want ? 'SHOP_ADMIN_PHONE is not an active admin' : 'Stock has no active admin');
    res.json({ token: issueToken(p), person: publicPerson(p) });
  }),
);

const sessionBody = z.object({ token: z.string().max(4000).optional(), phone: z.string().max(20).optional() });

/**
 * One sign-in for the whole app: a fresh stock session for someone already signed in to the app,
 * so the Stock tab never shows stock's own sign-in. Either the session the app held (`token`, even
 * expired, see renewablePerson: a PIN reset or a switch-off still ends it), or the phone of an
 * admin billing has signed in (billing's own token carries it). 401 when neither is good.
 */
billingLinkRoutes.post(
  '/session',
  handler(async (req, res) => {
    const { token, phone } = sessionBody.parse(req.body ?? {});
    let p = token ? await renewablePerson(token) : null;
    if (!p && phone) {
      const found = await getRepo().findPersonByPhone(normalisePhone(phone));
      if (found && found.active && found.role === 'admin' && isActiveRole(found.role)) p = found;
    }
    if (!p) throw new HttpError(401, 'No session to renew. Sign in again.');
    res.json({ role: p.role, name: p.name, token: issueToken(p) });
  }),
);

/*
 * The whole-shop backup, restore and erase, asked by billing's server for the app's Settings
 * (billing has already checked the owner's PIN and the typed word). The device never sees the key.
 */

billingLinkRoutes.get(
  '/backup',
  handler(async (_req, res) => {
    const b = await makeBackup(getRepo());
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.send(JSON.stringify(b));
  }),
);

/** The large body for /restore, mounted in index.ts before the general parser, after the key. */
export const LINK_RESTORE_PATH = '/api/billing-link/restore';
export const linkRestoreBody = [
  linkKeyCheck,
  express.json({ limit: RESTORE_LIMIT }),
  (err: { type?: string } | undefined, _req: Request, _res: Response, next: NextFunction) => {
    if (err?.type === 'entity.parse.failed') return next(new HttpError(400, 'The stock backup is damaged (not readable JSON). Nothing was changed.'));
    if (err?.type === 'entity.too.large') return next(new HttpError(413, 'The stock backup is too big to restore (over ' + RESTORE_LIMIT + '). Nothing was changed.'));
    next(err);
  },
];

/** `check: true` only checks the file and answers its counts; nothing changes. */
billingLinkRoutes.post(
  '/restore',
  handler(async (req, res) => {
    const body = (req.body ?? {}) as { backup?: unknown; check?: unknown };
    const data = validateBackup(body.backup);
    if (body.check === true) {
      res.json({ ok: true, checked: true, counts: Object.fromEntries(Object.entries(data).map(([k, v]) => [k, v.length])) });
      return;
    }
    res.json({ ok: true, ...(await restoreStock(data)) });
  }),
);

const linkEraseBody = z.object({ mode: z.enum(ERASE_MODES) });

billingLinkRoutes.post(
  '/erase',
  handler(async (req, res) => {
    const parsed = linkEraseBody.safeParse(req.body ?? {});
    if (!parsed.success) throw new HttpError(400, 'Choose what to erase in stock. Nothing was changed.');
    res.json({ ok: true, ...(await eraseStock(parsed.data.mode, 'billing-link')) });
  }),
);
