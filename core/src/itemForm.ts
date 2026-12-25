import { plainSearchText } from './items';
import { lowAtOf, lowAtPlaceOf } from './stockTotals';
import { defaultUnitOf, orderUnits, sellUnitOf } from './units';
import { round2, round4 } from './money';
import { slabsFor, slabsFromPacks } from './pricing';
import type { Item, ItemInput, Slab } from './types';

/**
 * An item as the editor holds it: every number as the text being typed, so "2." or an empty box
 * is not turned into 2 or 0 mid-keystroke. The website and the admin app share this, so the two
 * editors can never disagree about what a form means.
 */
export interface UnitForm {
  code: string;
  label: string;
  labelKn: string;
  perBase: string;
  price: string;
  min: string;
  max: string;
  cost: string;
  slabs: { minQty: string; rate: string }[];
  /** The barcodes on this unit, as chips. Absent on forms made before barcodes existed. */
  barcodes?: string[];
  /** Left out of billing's suggestions, kept for reference (the "Show in billing" box unticked). */
  hideInBilling?: boolean;
}

export interface ItemForm {
  nameEn: string;
  nameKn: string;
  category: string;
  units: UnitForm[];
  /** One other name per line, with ", unit" when it means a unit: "parle pack, pack". */
  aliases: string;
  racks: Record<string, string>;
  /** Running out below this many, in all places together, of the unit `lowUnit`. */
  lowQty: string;
  lowUnit: string;
  /** Running out at one place, keyed by place id: the number as typed and its unit. */
  lowPlace: Record<string, { qty: string; unit: string }>;
  /** The unit shown and offered first; empty means the first unit. */
  defaultUnit: string;
  /** The unit billing offers first; empty means the default unit. */
  sellUnit: string;
  /** The order the other units are shown in, as codes; empty means the biggest first. */
  unitOrder?: string[];
  /** Supplier ids the shop added by hand. */
  suppliers: string[];
}

/** An empty unit. A new item's base unit starts blank too: no "Piece" the shop did not choose. */
export function blankUnit(base: boolean): UnitForm {
  return {
    code: '',
    label: '',
    labelKn: '',
    perBase: base ? '1' : '',
    price: '',
    min: '',
    max: '',
    cost: '',
    slabs: [],
  };
}

export function blankItemForm(): ItemForm {
  return { nameEn: '', nameKn: '', category: '', units: [blankUnit(true)], aliases: '', racks: {}, lowQty: '', lowUnit: '', lowPlace: {}, defaultUnit: '', sellUnit: '', suppliers: [] };
}

const text = (n: number | undefined) => (n == null ? '' : String(n));
const num = (v: string): number | undefined => (v.trim() === '' ? undefined : Number(v));

export function itemToForm(item: Item): ItemForm {
  return {
    nameEn: item.nameEn,
    nameKn: item.nameKn,
    category: item.category ?? '',
    units: item.units.map((u) => ({
      code: u.code,
      label: u.label,
      labelKn: u.labelKn,
      perBase: String(u.perBase),
      price: String(u.price),
      min: text(u.min),
      max: text(u.max),
      cost: text(u.cost),
      slabs: (u.slabs ?? []).map((x) => ({ minQty: String(x.minQty), rate: String(x.rate) })),
      barcodes: [...(u.barcodes ?? [])],
      ...(u.hideInBilling ? { hideInBilling: true } : {}),
    })),
    aliases: item.aliases.map((a) => (a.unit ? a.text + ', ' + a.unit : a.text)).join('\n'),
    racks: { ...item.racks },
    lowQty: text(lowAtOf(item)?.qty),
    lowUnit: lowAtOf(item)?.unit ?? defaultUnitOf(item).code,
    lowPlace: Object.fromEntries(Object.entries(lowAtPlaceOf(item)).map(([loc, l]) => [loc, { qty: String(l.qty), unit: l.unit }])),
    defaultUnit: defaultUnitOf(item).code,
    sellUnit: item.sellUnit ? sellUnitOf(item).code : '',
    unitOrder: [...(item.unitOrder ?? [])],
    suppliers: [...(item.suppliers ?? [])],
  };
}

/** The form as the server wants it. The server checks it again with checkItem. */
export function formToInput(f: ItemForm, active?: boolean): ItemInput {
  return {
    nameEn: f.nameEn,
    nameKn: f.nameKn,
    ...(f.category.trim() ? { category: f.category } : {}),
    units: f.units.map((u, i) => ({
      code: u.code,
      label: u.label,
      labelKn: u.labelKn,
      perBase: i === 0 ? 1 : Number(u.perBase),
      price: u.price.trim() === '' ? NaN : Number(u.price),
      // A slab row left wholly empty is ignored; a half-filled one goes to the server, which says what is missing.
      ...(liveSlabs(u).length ? { slabs: liveSlabs(u).map((x) => ({ minQty: num(x.minQty) ?? NaN, rate: num(x.rate) ?? NaN })) } : {}),
      ...(num(u.min) != null ? { min: num(u.min) } : {}),
      ...(num(u.max) != null ? { max: num(u.max) } : {}),
      ...(num(u.cost) != null ? { cost: num(u.cost) } : {}),
      ...(u.barcodes?.length ? { barcodes: u.barcodes } : {}),
      ...(u.hideInBilling ? { hideInBilling: true } : {}),
    })),
    aliases: f.aliases
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => {
        const [t, unit] = line.split(',').map((p) => p.trim());
        return unit ? { text: t!, unit } : { text: t! };
      }),
    racks: f.racks,
    ...(f.defaultUnit.trim() && f.units.some((u) => u.code === f.defaultUnit) ? { defaultUnit: f.defaultUnit } : {}),
    ...(f.sellUnit.trim() && f.units.some((u) => u.code === f.sellUnit) ? { sellUnit: f.sellUnit } : {}),
    ...(f.unitOrder?.length ? { unitOrder: f.unitOrder.filter((c) => f.units.some((u) => u.code === c)) } : {}),
    ...(f.suppliers.length ? { suppliers: f.suppliers } : {}),
    // A unit that was removed from the item falls back to the base unit.
    ...(f.lowQty.trim() !== ''
      ? { lowAt: { qty: Number(f.lowQty), unit: f.units.some((u) => u.code === f.lowUnit) ? f.lowUnit : f.units[0]?.code ?? '' } }
      : {}),
    ...(Object.values(f.lowPlace).some((l) => l.qty.trim() !== '')
      ? {
          lowAtPlace: Object.fromEntries(
            Object.entries(f.lowPlace)
              .filter(([, l]) => l.qty.trim() !== '')
              .map(([loc, l]) => [loc, { qty: Number(l.qty), unit: f.units.some((u) => u.code === l.unit) ? l.unit : f.units[0]?.code ?? '' }]),
          ),
        }
      : {}),
    ...(active != null ? { active } : {}),
  };
}

/**
 * "Save, fill in the rest later" (2026-12-13): the item as far as it is known, the gaps filled so
 * it saves, and marked to come back to. A first unit with no name is pc; a price left blank is 0;
 * another unit with no name or pack size is left off; half-typed price slabs and levels are dropped.
 * Only the name is needed.
 *
 * `before` is the item being edited (2026-12-24, the shop's asking: saved items had no such button).
 * A name, pack size or price left blank on a unit it already had stays as it was saved: a price is
 * not lost, and a unit with stock and bills behind it is not dropped, because a box was empty.
 */
export function formToLaterInput(f: ItemForm, active?: boolean, before?: Item | null): ItemInput {
  const codesTyped = new Set(f.units.map((u) => u.code.trim()));
  const form = !before ? f : {
    ...f,
    units: f.units.map((u, i) => {
      const code = u.code.trim();
      // A name box emptied: the unit that stood in this row, while no row was added or taken away.
      const inRow = !code && f.units.length === before.units.length ? before.units[i] : undefined;
      const was = code ? before.units.find((x) => x.code === code) : inRow && !codesTyped.has(inRow.code) ? inRow : undefined;
      if (!was) return u;
      const size = Number(u.perBase);
      return {
        ...u,
        code: code ? u.code : was.code,
        perBase: u.perBase.trim() !== '' && Number.isInteger(size) && size >= 1 ? u.perBase : String(was.perBase),
        price: u.price.trim() !== '' && Number.isFinite(Number(u.price)) && Number(u.price) >= 0 ? u.price : String(was.price),
      };
    }),
  };
  const input = formToInput({ ...form, lowQty: Number.isFinite(Number(f.lowQty)) ? f.lowQty : '' }, active);
  const fine = (n: unknown) => typeof n === 'number' && Number.isFinite(n) && n >= 0;
  const units = input.units
    .filter((u, i) => i === 0 || (String(u.code ?? '').trim() !== '' && Number.isInteger(u.perBase) && u.perBase >= 1))
    .map((u, i) => {
      const named = String(u.code ?? '').trim() !== '';
      const slabs = (u.slabs ?? []).filter((s) => fine(s.minQty) && s.minQty > 0 && fine(s.rate));
      const { slabs: _s, min, max, cost, ...rest } = u;
      return {
        ...rest,
        ...(i === 0 && !named ? { code: 'pc', label: String(u.label ?? '').trim() || 'Piece', labelKn: String(u.labelKn ?? '').trim() || 'ಪೀಸ್' } : {}),
        price: fine(u.price) ? u.price : 0,
        ...(slabs.length ? { slabs } : {}),
        ...(fine(min) ? { min } : {}),
        ...(fine(max) ? { max } : {}),
        ...(fine(cost) ? { cost } : {}),
      };
    });
  const codes = new Set(units.map((u) => u.code));
  const lowAtPlace = Object.fromEntries(
    Object.entries(input.lowAtPlace ?? {}).filter(([, l]) => Number.isFinite(l.qty) && l.qty >= 0 && codes.has(l.unit)),
  );
  return {
    ...input,
    units,
    ...(input.lowAt && !(Number.isFinite(input.lowAt.qty) && codes.has(input.lowAt.unit)) ? { lowAt: undefined } : {}),
    ...(input.lowAtPlace ? { lowAtPlace } : {}),
    ...(input.defaultUnit && !codes.has(input.defaultUnit) ? { defaultUnit: undefined } : {}),
    ...(input.sellUnit && !codes.has(input.sellUnit) ? { sellUnit: undefined } : {}),
    needsDetails: true,
  };
}

const liveSlabs = (u: UnitForm) => u.slabs.filter((x) => x.minQty.trim() !== '' || x.rate.trim() !== '');

/** One "other name" in the item form: the words, and a unit code or '' for any unit. */
export interface AliasChip {
  text: string;
  unit: string;
}

/** Most other names one item may carry in the form. */
export const MAX_ALIASES = 20;

/** The form's newline string of other names as chips. Same reading as formToInput. */
export function aliasChips(s: string): AliasChip[] {
  return s
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const [t, unit] = line.split(',').map((p) => p.trim());
      return { text: t ?? '', unit: unit ?? '' };
    })
    .filter((c) => c.text);
}

/** Chips back to the form's newline string: "text" or "text, unit" per line. */
export function aliasesFromChips(chips: AliasChip[]): string {
  return chips.map((c) => (c.unit ? `${c.text}, ${c.unit}` : c.text)).join('\n');
}

/**
 * Adds one name to the chips. Commas are dropped from the name (they split name and unit).
 * Returns the same list when the name is empty, already there, or the list is full. "Already there"
 * is the same name as written, capitals and spaces aside: a name that only SOUNDS the same is another
 * name (2026-12-25: ಜೀರಗಿ beside "Jiragi" was dropped without a word).
 */
export function addAliasChip(chips: AliasChip[], text: string, unit = ''): AliasChip[] {
  const t = text.replace(/[,\n]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!t || chips.length >= MAX_ALIASES) return chips;
  if (hasAliasChip(chips, t, unit)) return chips;
  return [...chips, { text: t, unit }];
}

/** Whether these other names already have this one, for this unit. */
export function hasAliasChip(chips: AliasChip[], text: string, unit = ''): boolean {
  const k = plainSearchText(text.replace(/[,\n]/g, ' '));
  return k !== '' && chips.some((c) => plainSearchText(c.text) === k && c.unit === unit);
}

/**
 * The form with a name still sitting in the other-names box (typed, "+ Add" not tapped) added
 * to its other names, so Save never drops it. Same rules as addAliasChip; a unit the form no
 * longer has means any unit.
 */
export function withPendingAlias(f: ItemForm, pending: { text: string; unit?: string }): ItemForm {
  if (!pending.text.trim()) return f;
  const unit = pending.unit && f.units.some((u) => u.code === pending.unit) ? pending.unit : '';
  const chips = aliasChips(f.aliases);
  const next = addAliasChip(chips, pending.text, unit);
  return next === chips ? f : { ...f, aliases: aliasesFromChips(next) };
}

/**
 * The ranges unit `i` of the form also gets from the other units' ranges (slabsFor), to show under
 * its own. Boxes left empty or half typed count for nothing.
 */
export function rangesFromOthers(f: ItemForm, i: number): Slab[] {
  const units = f.units.map((u) => ({
    code: u.code.trim(),
    label: u.label,
    labelKn: u.labelKn,
    perBase: Number(u.perBase) || 0,
    price: Number(u.price) || 0,
    slabs: u.slabs.map((s) => ({ minQty: Number(s.minQty) || 0, rate: Number(s.rate) || 0 })).filter((s) => s.minQty > 0 && s.rate > 0),
  }));
  const unit = units[i];
  if (!unit || !unit.code) return [];
  return slabsFor({ units }, unit).filter((s) => !unit.slabs.includes(s));
}

/** The unit the form sells in: the one chosen, else the counting one, else the base. */
export function formSellUnit(f: ItemForm): string {
  const has = (c: string) => c.trim() !== '' && f.units.some((u) => u.code === c);
  return has(f.sellUnit) ? f.sellUnit : has(f.defaultUnit) ? f.defaultUnit : f.units[0]?.code ?? '';
}

/** The form's units, named ones only, in the order they are shown (see orderUnits). */
export function formUnitsInOrder(f: ItemForm): UnitForm[] {
  const named = f.units.map((u, i) => ({ u, code: u.code, perBase: i === 0 ? 1 : Number(u.perBase) || 0 })).filter((x) => x.code.trim());
  return orderUnits(named, formSellUnit(f), f.unitOrder).map((x) => x.u);
}

/**
 * The form with one unit moved up or down in the order units are shown. The selling unit is always
 * first, so nothing moves past it and it does not move itself.
 */
export function moveUnitOrder(f: ItemForm, code: string, step: -1 | 1): ItemForm {
  const sell = formSellUnit(f);
  const codes = formUnitsInOrder(f).map((u) => u.code).filter((c) => c !== sell);
  const at = codes.indexOf(code);
  const to = at + step;
  if (at < 0 || to < 0 || to >= codes.length) return f;
  [codes[at], codes[to]] = [codes[to]!, codes[at]!];
  return { ...f, unitOrder: codes };
}

/** One row of the "price by pack size" panel, as typed. `unit` is the index of the item unit it came from. */
export interface PackRow {
  size: string;
  price: string;
  from: string;
  unit?: number;
}

const numOf = (v: string): number => (v.trim() === '' ? NaN : Number(v));

/**
 * Which base-unit slab each other unit's price made, as {unit index: slab index}.
 *
 * A slab holds only its From and its rate, so the unit it came from is the one with the same
 * per-base rate: Sugar's Kg (1000 g) at ₹58 is ₹0.058 a g, so the gm slab "from 900 at 0.058" is
 * the Kg's, From 900. Each slab belongs to one unit at most. Smaller units choose first; a unit
 * takes the slab From its own size if there is one, else the nearest From below its size, else
 * the nearest above. Units at ₹0 or without a size have none.
 */
export function unitSlabLinks(f: ItemForm): Map<number, number> {
  const slabs = (f.units[0]?.slabs ?? []).map((s) => ({ minQty: numOf(s.minQty), rate: numOf(s.rate) }));
  const links = new Map<number, number>();
  const taken = new Set<number>();
  const units = f.units
    .map((u, i) => ({ i, size: numOf(u.perBase), price: numOf(u.price) }))
    .filter((u) => u.i > 0 && u.size > 0 && u.price > 0)
    .sort((a, b) => a.size - b.size || a.i - b.i);
  for (const u of units) {
    const rate = round4(u.price / u.size);
    let best: number | null = null;
    const score = (k: number) => {
      const m = slabs[k]!.minQty;
      // Exact size first, then below the size (nearest first), then above it (nearest first).
      return m === u.size ? -1 : m < u.size ? u.size - m : 1e12 + (m - u.size);
    };
    slabs.forEach((s, k) => {
      if (taken.has(k) || !(s.minQty > 0) || !(s.rate >= 0) || round4(s.rate) !== rate) return;
      if (best == null || score(k) < score(best)) best = k;
    });
    if (best != null) {
      links.set(u.i, best);
      taken.add(best);
    }
  }
  return links;
}

/**
 * The form with one unit's price typed, and the base-unit slab that unit's price made (see
 * unitSlabLinks) moved to the new rate. The slab's From never moves: Kg 58 -> 60 turns "from 900
 * at 0.058" into "from 900 at 0.06". `links` are the links as they were before typing began
 * (worked out from `f` when not given), so a box emptied or half-typed loses nothing. A price
 * that is not a number above 0 changes only the box.
 */
export function withUnitPrice(f: ItemForm, unitIndex: number, price: string, links: Map<number, number> = unitSlabLinks(f)): ItemForm {
  const unit = f.units[unitIndex];
  if (!unit) return f;
  const units = f.units.map((u, i) => (i === unitIndex ? { ...u, price } : u));
  const k = links.get(unitIndex);
  const p = numOf(price);
  const size = numOf(unit.perBase);
  const base = units[0];
  if (unitIndex > 0 && k != null && base?.slabs[k] && p > 0 && size > 0) {
    const rate = String(round4(p / size));
    units[0] = { ...base, slabs: base.slabs.map((s, j) => (j === k ? { ...s, rate } : s)) };
  }
  return { ...f, units };
}

/**
 * What a quick price change saves: the item as the editor would save it with one unit's price
 * changed (and its slab following, as in withUnitPrice). The server checks it as for any save.
 */
export function quickPriceInput(item: Item, unitIndex: number, price: string): ItemInput {
  return formToInput(withUnitPrice(itemToForm(item), unitIndex, price.trim()));
}

/**
 * Suggested prices for a quick-edit row, per unit code, with the prices being typed in place: the
 * same rule as the item editor (unitSuggestions). `drafts` holds the boxes being typed in, by code.
 * Nothing is suggested for the base unit's own box or for a price that already fits.
 */
export function quickSuggestions(item: Item, drafts: Record<string, string> = {}): Record<string, number> {
  const f = itemToForm(item);
  const typed = { ...f, units: f.units.map((u) => (drafts[u.code] != null ? { ...u, price: drafts[u.code]! } : u)) };
  const { suggest } = unitSuggestions(typed, 'price');
  const out: Record<string, number> = {};
  typed.units.forEach((u, i) => {
    const v = suggest[i];
    // ₹0.06 for one gram is not a price anybody sets by hand: the ranges say what a gram costs.
    if (v != null && v > 0 && !(i === 0 && numOf(u.price) > 0)) out[u.code] = v;
  });
  return out;
}

/**
 * The pack-size panel's starting rows: one per other unit with a size (perBase) and a price
 * (Kg = 1000 g at ₹55 is size 1000, price 55), then each base-unit slab no unit already covers,
 * as a pack of its quantity at its rate.
 *
 * A unit's row keeps the From its slab was given (unitSlabLinks): Kg with "from 900" opens as
 * size 1000, from 900, and is not turned into a new slab from 1000 beside the old one.
 */
export function packsFromItem(f: ItemForm): PackRow[] {
  const rows: PackRow[] = [];
  const slabs = f.units[0]?.slabs ?? [];
  const links = unitSlabLinks(f);
  const taken = new Set(links.values());
  f.units.forEach((u, i) => {
    if (i === 0) return;
    const size = numOf(u.perBase);
    const price = numOf(u.price);
    if (!(u.code.trim() && size > 0 && price >= 0)) return;
    const k = links.get(i);
    const from = k == null ? NaN : numOf(slabs[k]!.minQty);
    rows.push({ size: String(size), price: String(price), from: from > 0 && from !== size ? String(from) : '', unit: i });
  });
  slabs.forEach((sl, k) => {
    if (taken.has(k)) return;
    const minQty = numOf(sl.minQty);
    const rate = numOf(sl.rate);
    if (!(minQty > 0 && rate >= 0)) return;
    // A slab from the same quantity as a row's own would be written over by that row anyway.
    if (rows.some((r) => numOf(r.from.trim() ? r.from : r.size) === minQty)) return;
    // round4, not round2: the row's rate must come back exactly (40 g at 0.0583 is 2.332, not 2.33).
    rows.push({ size: String(minQty), price: String(round4(minQty * rate)), from: '' });
  });
  return rows.sort((a, b) => Number(a.size) - Number(b.size));
}

/**
 * The form with the pack rows applied: one base-unit slab per pack, and a row from a unit also sets
 * that unit's price. The price of one stays as it is -- Vim is ₹10 for a single piece whatever a
 * dozen costs -- unless nobody has priced it yet, when it starts at the smallest pack's rate. A row
 * for one of the base unit is that price. Null when no row is usable.
 */
export function applyPacks(f: ItemForm, rows: PackRow[]): ItemForm | null {
  const r = slabsFromPacks(
    rows.map((x) => ({ size: numOf(x.size), price: numOf(x.price), ...(x.from.trim() ? { from: numOf(x.from) } : {}) })),
    numOf(f.units[0]?.price ?? ''),
  );
  if (!r) return null;
  const units = f.units.map((u, i) => {
    if (i === 0) return { ...u, price: String(r.price), slabs: r.slabs.map((x) => ({ minQty: String(x.minQty), rate: String(x.rate) })) };
    const row = rows.find((x) => x.unit === i);
    const price = row ? numOf(row.price) : NaN;
    return row && price >= 0 ? { ...u, price: row.price.trim() } : u;
  });
  return { ...f, units };
}

/**
 * Every unit's cost worked out from one unit's cost, usually the biggest one bought:
 * a 50 kg Bag (50000 g) at ₹2700 gives 0.054 a g (round4), then 250 g 13.5, 1 kg 54 (round2).
 * Null when that unit has no usable cost or size. The chosen unit keeps its cost as typed.
 */
export function costsFromUnit(f: ItemForm, unitIndex: number): ItemForm | null {
  const from = f.units[unitIndex];
  if (!from) return null;
  const cost = numOf(from.cost);
  const size = unitIndex === 0 ? 1 : numOf(from.perBase);
  if (!(cost >= 0) || !(size > 0)) return null;
  const perBase = round4(cost / size);
  const units = f.units.map((u, i) => {
    if (i === unitIndex) return u;
    if (i === 0) return { ...u, cost: String(perBase) };
    const n = numOf(u.perBase);
    return n > 0 ? { ...u, cost: String(round2((cost / size) * n)) } : u;
  });
  return { ...f, units };
}

/** The unit with the most base units in it (index), for the cost helper's first choice. */
export function biggestUnitIndex(f: ItemForm): number {
  let best = 0;
  let bestSize = 1;
  f.units.forEach((u, i) => {
    const n = i === 0 ? 1 : numOf(u.perBase);
    if (n > bestSize) { best = i; bestSize = n; }
  });
  return best;
}

/**
 * A suggested price (or cost) for every unit, each from the next bigger unit that has one.
 *
 * Each unit takes its rate from the smallest priced unit bigger than itself, so smaller packs
 * follow the retail price next above them, not the wholesale bag. Sugar: Bag of 50000 g at ₹2850
 * is ₹0.057 a g, so 1 kg suggests ₹57. Type 58 for the kg and 500 g follows the kg (₹0.058 a g)
 * and suggests ₹29; type 30 for the 500 g and 250 g follows that and suggests ₹15. With 1 kg at
 * ₹130 beside a 30 kg bag at ₹2500, 500 g suggests ₹65, never the bag's ₹41.67.
 *
 * A unit with nothing bigger priced takes the nearest smaller priced unit instead, but only while
 * its own box is empty: the biggest pack's price is the shop's own, not something to work out
 * from a loose one. A unit whose typed value already matches gets no suggestion; one that
 * differs still shows what its bigger unit would make it, so the two can be compared. Nothing
 * is ever filled in without the shopkeeper tapping Use.
 */
export interface UnitSuggestions {
  /** Per unit: the suggested value (round2), or null when there is nothing to suggest. */
  suggest: (number | null)[];
  /** Per unit: the rate per base unit the suggestion came from (round4), or null. */
  rate: (number | null)[];
  /** Per unit: the index of the unit the rate came from, or null. */
  from: (number | null)[];
}

const sizeOf = (f: ItemForm, i: number) => (i === 0 ? 1 : numOf(f.units[i]?.perBase ?? ''));

export function unitSuggestions(f: ItemForm, field: 'price' | 'cost' = 'price'): UnitSuggestions {
  const value = (i: number) => numOf(f.units[i]![field]);
  const priced = f.units
    .map((_, i) => i)
    // ₹0 is a unit nobody has priced yet (a saved item needs a number there), never a reference.
    .filter((i) => value(i) > 0 && sizeOf(f, i) > 0);
  const out: UnitSuggestions = { suggest: [], rate: [], from: [] };
  f.units.forEach((u, i) => {
    const n = sizeOf(f, i);
    let src: number | null = null;
    if (n > 0) {
      // The smallest priced unit bigger than this one.
      for (const j of priced) {
        if (j !== i && sizeOf(f, j) > n && (src == null || sizeOf(f, j) < sizeOf(f, src))) src = j;
      }
      // Nothing bigger priced: the biggest priced unit smaller than this one, for an empty box.
      if (src == null && !(value(i) > 0)) {
        for (const j of priced) {
          if (j !== i && sizeOf(f, j) < n && (src == null || sizeOf(f, j) > sizeOf(f, src))) src = j;
        }
      }
    }
    const rate = src == null ? null : value(src) / sizeOf(f, src);
    let v = rate == null ? null : round2(n * rate);
    // Already at that price: nothing to say.
    if (v != null && value(i) > 0 && Math.abs(value(i) - v) < 0.005) v = null;
    out.suggest.push(v);
    out.rate.push(v == null || rate == null ? null : round4(rate));
    out.from.push(v == null ? null : src);
  });
  return out;
}

/**
 * A unit whose size changed in the editor: a Box was 60 pc and is now 72. Stock is kept in base
 * units, so nothing moves; this only says what the same stock now reads as. Null when the unit is
 * new, unchanged, or the new size is not a number yet.
 */
export interface PackChange {
  code: string;
  was: number;
  now: number;
  /** Stock in base units, when known, and how many of the unit it made before and makes now. */
  stock?: number;
  wasPacks?: number;
  nowPacks?: number;
}

export function packChange(item: Pick<Item, 'units'> | null, u: UnitForm, totalBase?: number): PackChange | null {
  if (!item || !u.code.trim()) return null;
  const old = item.units.find((x) => x.code === u.code);
  const now = numOf(u.perBase);
  if (!old || !(now > 0) || old.perBase === now) return null;
  const out: PackChange = { code: u.code, was: old.perBase, now };
  if (totalBase != null && Number.isFinite(totalBase)) {
    out.stock = totalBase;
    out.wasPacks = round2(totalBase / old.perBase);
    out.nowPacks = round2(totalBase / now);
  }
  return out;
}
