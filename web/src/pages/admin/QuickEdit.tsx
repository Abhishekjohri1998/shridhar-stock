import { memo, useCallback, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { Link } from 'react-router-dom';
import { defaultUnitOf, describeQty, formatRupees, orderedUnits, pickName, quickPriceInput, quickSuggestions, toBase, type Item, type Location, type StockLevel } from '@stock/core';
import { api, ApiError } from '../../lib/api';
import { useSession } from '../../lib/session';
import { MoreRows, useMore } from '../../components/More';
import { Select } from '../../components/Select';
import { useBi } from '../../components/ui';

export type QuickMode = 'price' | 'stock';

type Note = { kind: 'busy' | 'ok' | 'err'; text: string };

const NO_STOCK: StockLevel[] = [];

/**
 * Inventory's quick edit: one row per item, the name pinned on the left while the boxes scroll
 * sideways under it.
 *
 * - Prices: one box per unit of the item, under its code, in the item's own unit order
 *   (orderedUnits: the selling unit first). Leaving the box (or Enter) saves that unit's price
 *   through the same save as the item editor (PUT /items/:id, checked the same way); a base slab
 *   the unit's price made follows it, its From untouched (withUnitPrice). Under a box, the price
 *   its bigger unit makes it (quickSuggestions), as the prices are typed: a tap saves it.
 * - Stock: one cell per place with the count there, a box, a unit and one dropdown (STOCK_ACTIONS):
 *   Add puts that much in on top of what the ledger holds (reason Stock added); Set count saves the
 *   box as the count (reason Counted); Damaged, Expired and Remove take that much out with that
 *   reason. All go through the ledger, never by writing the total.
 *
 * Every row keeps its own boxes, so typing in one never redraws the others: with the whole shop on
 * one page, each key used to redraw every box of every item and the tablet stood still.
 */
export function QuickEdit({ mode, items, locs, stock, listKey, onChanged }: {
  mode: QuickMode;
  items: Item[];
  locs: Location[];
  stock: StockLevel[];
  /** What is being listed: the search, the filters, the category. */
  listKey: string;
  onChanged: () => void;
}) {
  const { lang } = useSession();
  const bi = useBi();
  /** What the stock box does, picked from the dropdown: the last one used is where the next cell starts. */
  const [lastAction, setLastAction] = useState<StockAction>('add');
  const changed = useRef(onChanged);
  changed.current = onChanged;
  const tellChanged = useCallback(() => changed.current(), []);
  const rows = useMemo(() => {
    const by = new Map<string, StockLevel[]>();
    for (const s of stock) {
      const had = by.get(s.itemId);
      if (had) had.push(s);
      else by.set(s.itemId, [s]);
    }
    return by;
  }, [stock]);

  const list = useMore(items.length, mode + '|' + listKey);
  const drawn = items.slice(0, list.shown);

  if (!items.length) return <div className="card">{bi('No items here.', 'ಇಲ್ಲಿ ಸಾಮಾನು ಇಲ್ಲ.')}</div>;

  if (mode === 'price') {
    const cols = Math.max(1, ...items.map((i) => i.units.length));
    return (
      <div className="qe-wrap" data-tour="inventory-quick">
        <table className="qe-table">
          <thead>
            <tr>
              <th className="qe-name">{bi('Item', 'ಸಾಮಾನು')}</th>
              <th colSpan={cols}>{bi('Price of one, each unit (₹)', 'ಪ್ರತಿ ಘಟಕದ ಒಂದರ ಬೆಲೆ (₹)')}</th>
            </tr>
          </thead>
          <tbody>
            {drawn.map((item) => (
              <PriceRow key={item.id} item={item} cols={cols} />
            ))}
          </tbody>
        </table>
        <MoreRows {...list} total={items.length} />
      </div>
    );
  }

  return (
    <div className="qe-wrap" data-tour="inventory-quick">
      <table className="qe-table">
        <thead>
          <tr>
            <th className="qe-name">{bi('Item', 'ಸಾಮಾನು')}</th>
            {locs.map((l) => (
              <th key={l.id}>{pickName(l.name, l.nameKn, lang)}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {drawn.map((item) => (
            <StockRow key={item.id} item={item} locs={locs} stock={rows.get(item.id) ?? NO_STOCK} startAction={lastAction} onAction={setLastAction} onChanged={tellChanged} />
          ))}
        </tbody>
      </table>
      <MoreRows {...list} total={items.length} />
    </div>
  );
}

function NameCell({ item: i }: { item: Item }) {
  const { lang } = useSession();
  return (
    <td className="qe-name">
      <Link to={'/admin/inventory/' + i.id}>{pickName(i.nameEn, i.nameKn, lang)}</Link>
      {(lang === 'kn' ? i.nameEn : i.nameKn) && <div className="muted qe-other">{lang === 'kn' ? i.nameEn : i.nameKn}</div>}
    </td>
  );
}

/** What a row is being typed into, and what its saves said, each by cell. */
function useCells() {
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [notes, setNotes] = useState<Record<string, Note>>({});
  const setDraft = (k: string, v: string | null) =>
    setDrafts((d) => {
      const next = { ...d };
      if (v == null) delete next[k];
      else next[k] = v;
      return next;
    });
  const note = (k: string, n: Note | null) =>
    setNotes((all) => {
      const next = { ...all };
      if (n == null) delete next[k];
      else next[k] = n;
      return next;
    });
  // One save at a time per item, so two typed quickly never overwrite each other.
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const run = (job: () => Promise<unknown>) => {
    const p = queue.current.then(job, job);
    queue.current = p.catch(() => undefined);
    return p;
  };
  return { drafts, notes, setDraft, note, run };
}

const PriceRow = memo(function PriceRow({ item: given, cols }: { item: Item; cols: number }) {
  const { lang } = useSession();
  const bi = useBi();
  const { drafts, notes, setDraft, note, run } = useCells();
  // The newest copy of the item: a save's answer can arrive before the list is read again.
  const [saved, setSaved] = useState<Item | null>(null);
  const item = saved && saved.updatedAt > given.updatedAt ? saved : given;
  const latest = useRef(item);
  if (item.updatedAt >= latest.current.updatedAt) latest.current = item;
  /** A price on this row has been changed since it opened: its neighbours' suggestions then show. */
  const [touched, setTouched] = useState(false);
  const hints = useMemo(() => quickSuggestions(item, drafts), [item, drafts]);

  const save = (code: string, text: string) => {
    const n = Number(text.trim());
    if (text.trim() === '' || !Number.isFinite(n) || n < 0) {
      note(code, { kind: 'err', text: bi('Type a price', 'ಬೆಲೆ ಬರೆಯಿರಿ') });
      return;
    }
    const unit = latest.current.units.find((u) => u.code === code);
    if (unit && unit.price === n) {
      setDraft(code, null);
      note(code, null);
      return;
    }
    note(code, { kind: 'busy', text: bi('Saving…', 'ಉಳಿಸಲಾಗುತ್ತಿದೆ…') });
    void run(async () => {
      try {
        const now = latest.current;
        const idx = now.units.findIndex((u) => u.code === code);
        if (idx < 0) throw new Error(bi('This unit is no longer on the item', 'ಈ ಘಟಕ ಈಗ ಸಾಮಾನಿನಲ್ಲಿ ಇಲ್ಲ'));
        const got = await api.saveItem(now.id, quickPriceInput(now, idx, text));
        latest.current = got;
        setSaved(got);
        setDraft(code, null);
        note(code, { kind: 'ok', text: bi('Saved', 'ಉಳಿಸಲಾಗಿದೆ') });
      } catch (e) {
        note(code, { kind: 'err', text: e instanceof Error ? e.message : String(e) });
      }
    });
  };
  const leave = (code: string) => {
    const text = drafts[code];
    if (text == null) return;
    // Left empty on a unit nobody has priced: nothing was meant.
    if (text.trim() === '' && !(latest.current.units.find((u) => u.code === code)?.price ?? 0)) {
      setDraft(code, null);
      return;
    }
    save(code, text);
  };
  const take = (code: string, v: number) => {
    setTouched(true);
    // The price this suggestion came from may still be in its box, not yet left: it is saved first.
    for (const [c, text] of Object.entries(drafts)) if (c !== code && text.trim()) save(c, text);
    setDraft(code, String(v));
    save(code, String(v));
  };

  return (
    <tr>
      <NameCell item={item} />
      {orderedUnits(item).map((u) => {
        const label = (lang === 'kn' && u.labelKn) || u.code;
        const base = item.units[0]!;
        const hint = hints[u.code];
        const text = drafts[u.code] ?? (u.price > 0 ? String(u.price) : '');
        // An empty box always says what it could be; a filled one only while this row is being changed.
        const show = hint != null && (touched || !(Number(text) > 0));
        return (
          <td key={u.code} className="qe-cell">
            <label>
              <span className="qe-unit" title={u !== base ? '1 ' + u.code + ' = ' + u.perBase + ' ' + base.code : undefined}>
                {label}
              </span>
              <input
                className={'qe-box' + (notes[u.code]?.kind === 'err' ? ' bad' : '')}
                inputMode="decimal"
                enterKeyHint="done"
                aria-label={pickName(item.nameEn, item.nameKn, lang) + ' · ' + label + ' · ' + bi('price', 'ಬೆಲೆ')}
                value={text}
                placeholder={hint != null ? String(hint) : undefined}
                onChange={(e) => {
                  setTouched(true);
                  setDraft(u.code, e.target.value);
                  if (notes[u.code]?.kind !== 'busy') note(u.code, null);
                }}
                onBlur={() => leave(u.code)}
                onKeyDown={(e: KeyboardEvent<HTMLInputElement>) => {
                  // keyCode 13: some Android WebView keyboards send key "Unidentified" for Enter.
                  if (e.key === 'Enter' || e.keyCode === 13) {
                    e.preventDefault();
                    e.currentTarget.blur();
                  } else if (e.key === 'Escape') {
                    setDraft(u.code, null);
                    note(u.code, null);
                  }
                }}
              />
            </label>
            {show && (
              <button
                type="button"
                className="qe-hint"
                // The box keeps the cursor, so the tap saves this price and not what is half typed in it.
                onPointerDown={(e) => e.preventDefault()}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => take(u.code, hint)}
                aria-label={label + ': ' + bi('use the suggested ' + formatRupees(hint), 'ಸಲಹೆಯ ' + formatRupees(hint) + ' ಬಳಸಿ')}
                title={bi('Suggested: tap to use it', 'ಸಲಹೆ: ಬಳಸಲು ಒತ್ತಿ')}
              >
                {formatRupees(hint)} ↵
              </button>
            )}
            <NoteLine n={notes[u.code]} />
          </td>
        );
      })}
      {item.units.length < cols && <td colSpan={cols - item.units.length} />}
    </tr>
  );
});

function NoteLine({ n }: { n: Note | undefined }) {
  return n ? <div className={'qe-note ' + n.kind}>{n.text}</div> : null;
}

const StockRow = memo(function StockRow({ item, locs, stock, startAction, onAction, onChanged }: {
  item: Item;
  locs: Location[];
  /** This item's stock only. */
  stock: StockLevel[];
  startAction: StockAction;
  onAction: (a: StockAction) => void;
  onChanged: () => void;
}) {
  const { lang } = useSession();
  const bi = useBi();
  const { drafts, notes, setDraft, note, run } = useCells();
  const [units, setUnits] = useState<Record<string, string>>({});
  const [actions, setActions] = useState<Record<string, StockAction>>({});
  const actionOf = (k: string): StockAction => actions[k] ?? startAction;

  const save = (loc: Location, how: StockAction) => {
    const k = loc.id;
    const text = (drafts[k] ?? '').trim();
    const n = Number(text);
    const removing = how === 'damaged' || how === 'expired' || how === 'other';
    if (text === '' || !Number.isFinite(n) || n < 0 || (how !== 'counted' && n === 0)) {
      note(k, {
        kind: 'err',
        text: how === 'add' ? bi('Type how many to add', 'ಎಷ್ಟು ಸೇರಿಸಬೇಕು ಎಂದು ಬರೆಯಿರಿ')
          : removing ? bi('Type how many to take out', 'ಎಷ್ಟು ತೆಗೆಯಬೇಕು ಎಂದು ಬರೆಯಿರಿ')
          : bi('Type the count', 'ಎಣಿಕೆ ಬರೆಯಿರಿ'),
      });
      return;
    }
    const code = unitOf(item, units[k]);
    const qty = toBase(item, code, n);
    const hasRow = stock.some((s) => s.locationId === loc.id);
    if (removing && !hasRow) {
      note(k, { kind: 'err', text: bi('Nothing is counted here yet to take out', 'ಇಲ್ಲಿ ತೆಗೆಯಲು ಇನ್ನೂ ಸ್ಟಾಕ್ ಎಣಿಸಿಲ್ಲ') });
      return;
    }
    onAction(how);
    note(k, { kind: 'busy', text: bi('Saving…', 'ಉಳಿಸಲಾಗುತ್ತಿದೆ…') });
    void run(async () => {
      try {
        let done = false;
        // Nothing counted here yet: the first count (or Add) is the opening stock, as on the item's page.
        if (!hasRow) {
          try {
            await api.openStock(item.id, loc.id, qty);
            done = true;
          } catch (e) {
            if (!(e instanceof ApiError && e.status === 409)) throw e;
          }
        }
        if (!done) {
          const requestId = crypto.randomUUID();
          const base = { itemId: item.id, locationId: loc.id, requestId };
          await api.adjust(
            how === 'add' ? { ...base, add: qty, reason: 'added' }
              : how === 'counted' ? { ...base, actual: qty, reason: 'counted' }
              : { ...base, remove: qty, reason: how },
          );
        }
        setDraft(k, null);
        note(k, {
          kind: 'ok',
          text: how === 'add' ? '+' + describeQty(item, qty, lang)
            : removing ? '−' + describeQty(item, qty, lang) + ' · ' + (how === 'damaged' ? bi('Damaged', 'ಹಾಳಾಗಿದೆ') : how === 'expired' ? bi('Expired', 'ಅವಧಿ ಮುಗಿದಿದೆ') : bi('Removed', 'ತೆಗೆಯಲಾಗಿದೆ'))
            : bi('Count saved', 'ಎಣಿಕೆ ಉಳಿಸಲಾಗಿದೆ'),
        });
        onChanged();
      } catch (e) {
        note(k, { kind: 'err', text: e instanceof Error ? e.message : String(e) });
      }
    });
  };

  return (
    <tr>
      <NameCell item={item} />
      {locs.map((l) => {
        const k = l.id;
        const here = stock.find((s) => s.locationId === l.id)?.qty ?? 0;
        const code = unitOf(item, units[k]);
        const text = (drafts[k] ?? '').trim();
        const n = Number(text);
        const ok = text !== '' && Number.isFinite(n) && n >= 0;
        const busy = notes[k]?.kind === 'busy';
        const place = pickName(l.name, l.nameKn, lang);
        return (
          <td key={l.id} className="qe-cell qe-stock">
            <div className={'qe-now' + (here < 0 ? ' qty-neg' : '')}>{describeQty(item, here, lang)}</div>
            <div className="qe-row">
              <input
                className={'qe-box' + (notes[k]?.kind === 'err' ? ' bad' : '')}
                inputMode="decimal"
                enterKeyHint="done"
                aria-label={pickName(item.nameEn, item.nameKn, lang) + ' · ' + place}
                value={drafts[k] ?? ''}
                onChange={(e) => {
                  setDraft(k, e.target.value);
                  if (!busy) note(k, null);
                }}
              />
              {item.units.length > 1 ? (
                <Select
                  className="w-auto qe-unit-pick"
                  value={code}
                  onChange={(v) => setUnits((all) => ({ ...all, [k]: v }))}
                  aria-label={bi('Unit', 'ಘಟಕ')}
                  options={orderedUnits(item).map((u) => ({ value: u.code, label: (lang === 'kn' && u.labelKn) || u.code }))}
                />
              ) : (
                <span className="muted">{(lang === 'kn' && item.units[0]!.labelKn) || item.units[0]!.code}</span>
              )}
            </div>
            {/* One dropdown for every way stock changes here, and one Save. */}
            <div className="qe-row">
              <Select<StockAction>
                className="w-auto qe-action"
                value={actionOf(k)}
                onChange={(v) => setActions((all) => ({ ...all, [k]: v }))}
                aria-label={bi('What to do', 'ಏನು ಮಾಡಬೇಕು')}
                options={STOCK_ACTIONS.map((a) => ({ value: a.value, label: bi(a.en, a.kn) }))}
              />
              <button type="button" className="btn small primary" disabled={!ok || (actionOf(k) !== 'counted' && n === 0) || busy} onClick={() => save(l, actionOf(k))}>
                {bi('Save', 'ಉಳಿಸಿ')}
              </button>
            </div>
            <NoteLine n={notes[k]} />
          </td>
        );
      })}
    </tr>
  );
});

/**
 * Every way quick edit changes the stock in a place, in one dropdown: put some in, write down
 * what was counted, or take some out with the reason the item page's count form uses.
 */
type StockAction = 'add' | 'counted' | 'damaged' | 'expired' | 'other';
const STOCK_ACTIONS: { value: StockAction; en: string; kn: string }[] = [
  { value: 'add', en: '+ Add stock', kn: '+ ಸ್ಟಾಕ್ ಸೇರಿಸಿ' },
  { value: 'counted', en: '= Set count', kn: '= ಎಣಿಕೆ ಉಳಿಸಿ' },
  { value: 'damaged', en: '− Damaged', kn: '− ಹಾಳಾಗಿದೆ' },
  { value: 'expired', en: '− Expired', kn: '− ಅವಧಿ ಮುಗಿದಿದೆ' },
  { value: 'other', en: '− Remove (other)', kn: '− ತೆಗೆಯಿರಿ (ಬೇರೆ)' },
];

/** The unit a stock cell counts in: the one picked, if the item still has it, else the counting unit. */
function unitOf(item: Item, picked: string | undefined): string {
  return picked && item.units.some((u) => u.code === picked) ? picked : defaultUnitOf(item).code;
}
