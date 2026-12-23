import { useDeferredValue, useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { describeQty, formatRate, itemBarcodes, orderedUnits, sellPriceOf, isLow, itemMatches, lowAtOf, pickName, sortItems, totalsByItem, DEFAULT_SORT_DIR, ITEM_SORTS, type Item, type ItemSort, type Lang, type PriceVolatility, type SortDir } from '@stock/core';
import { api, http } from '../../lib/api';
import { MoreRows, useMore } from '../../components/More';
import { Select } from '../../components/Select';
import { useLive } from '../../lib/live';
import { useLoad, useSession } from '../../lib/session';
import { Loading, Table, Tabs, useBi } from '../../components/ui';
import { UnknownScans } from '../../components/UnknownScans';
import { QuickEdit, type QuickMode } from './QuickEdit';

/** "5 box", the way the running-out level was typed, in the shop's words. */
export function lowWords(item: Item, lang: Lang): string {
  const l = lowAtOf(item);
  if (!l) return '';
  const u = item.units.find((x) => x.code === l.unit);
  return l.qty + ' ' + ((lang === 'kn' && u?.labelKn) || l.unit);
}

/**
 * Items and stock in one list: what each item is, where it is kept, how much each place has,
 * the total, and whether that total is running low. Tapping an item opens its page, with its
 * details and its stock on two tabs.
 */
/** The sort facts before they come, or when they cannot: every sort but the name one is then by name. */
const NO_FACTS = { sold: {} as Record<string, number>, expiry: {} as Record<string, string>, volatility: {} as Record<string, PriceVolatility> };

export function InventoryPage({ readOnly = false }: { readOnly?: boolean }) {
  const { t, lang } = useSession();
  const bi = useBi();
  const nav = useNavigate();
  const base = '/admin/inventory';
  const [params, setParams] = useSearchParams();
  const onlyLow = params.get('low') === '1';
  // Only the products the shop has put a barcode on (?bar=1).
  const onlyBar = params.get('bar') === '1';
  // Only the items saved to be filled in later (?need=1, 2026-12-13).
  const onlyNeed = params.get('need') === '1';
  /** One of the list's checkboxes, in the URL beside whatever else is there. */
  const setFlag = (key: 'low' | 'bar' | 'need', on: boolean) => {
    const next = new URLSearchParams(params);
    if (on) next.set(key, '1');
    else next.delete(key);
    setParams(next);
  };
  // Quick edit (?quick=price or ?quick=stock): every item as one row of boxes. Admin only.
  const quickParam = params.get('quick');
  const quick: QuickMode | null = !readOnly && (quickParam === 'price' || quickParam === 'stock') ? quickParam : null;
  const setQuick = (m: QuickMode | null) => {
    const next = new URLSearchParams(params);
    if (m) next.set('quick', m);
    else next.delete('quick');
    setParams(next, { replace: true });
  };
  const [typed, setQ] = useState('');
  // The list follows the search box a beat behind, so typing never waits for it to be drawn.
  const q = useDeferredValue(typed);
  const [showAll, setShowAll] = useState(false);
  const [note, setNote] = useState('');
  /** A category being renamed in the category list (build 100). */
  const [renaming, setRenaming] = useState<{ from: string; to: string } | null>(null);
  const [renameBusy, setRenameBusy] = useState(false);
  const live = useLive('stock', 'items');
  const { value: loaded, error, reload } = useLoad(async () => {
    const [items, stock, locs] = await Promise.all([api.items(true), api.stock(), api.locations()]);
    return { items, stock, locs: locs.filter((l) => l.active) };
  }, [live], 'inventory');
  // What the sorts need: 30-day sold, the soonest expiry, price changes. The list never waits for
  // them (2026-12-21: they took seconds); the sorts use them once they come.
  const { value: factsGot } = useLoad(
    () =>
      http
        .get<{ sold: Record<string, number>; expiry: Record<string, string>; volatility?: Record<string, PriceVolatility> }>('/admin/list-facts')
        .catch(() => NO_FACTS),
    [live],
    'inventory.facts',
  );
  const value = loaded ? { ...loaded, facts: factsGot ?? NO_FACTS } : null;
  const sortBy: ItemSort = (ITEM_SORTS as readonly string[]).includes(params.get('sort') ?? '') ? (params.get('sort') as ItemSort) : 'name';
  const dirParam = params.get('dir');
  const sortDir: SortDir = dirParam === 'asc' || dirParam === 'desc' ? dirParam : DEFAULT_SORT_DIR[sortBy];
  // A new sort starts in its own direction; the 🔽/🔼 button flips it. Both live in the URL.
  const setSort = (v: ItemSort) => {
    const next = new URLSearchParams(params);
    if (v === 'name') next.delete('sort');
    else next.set('sort', v);
    next.delete('dir');
    next.delete('cat');
    next.delete('place');
    setParams(next, { replace: true });
  };
  const flipDir = () => {
    const next = new URLSearchParams(params);
    const flipped: SortDir = sortDir === 'asc' ? 'desc' : 'asc';
    if (flipped === DEFAULT_SORT_DIR[sortBy]) next.delete('dir');
    else next.set('dir', flipped);
    setParams(next, { replace: true });
  };

  // Sort = Storage place: first the places with their item counts; one tapped opens it (?place=).
  const placeId = sortBy === 'place' ? params.get('place') : null;
  const [placeData, setPlaceData] = useState<{ id: string; now: { itemId: string; qty: number }[]; before: { itemId: string; lastAt: string }[] } | null>(null);
  const [placeErr, setPlaceErr] = useState('');
  useEffect(() => {
    if (!placeId) return;
    let gone = false;
    setPlaceErr('');
    http
      .get<{ now: { itemId: string; qty: number }[]; before: { itemId: string; lastAt: string }[] }>('/admin/places/' + encodeURIComponent(placeId) + '/items')
      .then((r) => {
        if (!gone) setPlaceData({ id: placeId, ...r });
      })
      .catch((e: unknown) => {
        if (!gone) setPlaceErr(e instanceof Error ? e.message : String(e));
      });
    return () => {
      gone = true;
    };
  }, [placeId, live]);

  // What the list is of: a new search, filter, sort or category starts it from the top again.
  const listKey = [q, sortBy, sortDir, params.get('cat') ?? '', params.get('place') ?? '', onlyLow, onlyBar, showAll].join('|');
  const list = useMore(value?.items.length ?? 0, listKey);

  if (error) return <div className="msg err">{error}</div>;
  if (!value) return <Loading />;
  const { items, stock, locs, facts } = value;
  const totals = totalsByItem(stock);
  const low = (i: Item) => isLow(i, totals.get(i.id) ?? 0);
  const shop = locs.find((l) => l.kind === 'shop');
  const expiry = new Map(Object.entries(facts.expiry));
  const volatility = new Map(Object.entries(facts.volatility ?? {}));
  // Sort = Category: first the categories with their counts; one tapped opens its items (?cat=).
  const NO_CAT = '-';
  const catOf = (i: Item) => (i.category ?? '').trim();
  const cat = sortBy === 'category' ? params.get('cat') : null;
  const showCats = sortBy === 'category' && cat == null && !q.trim();
  const showPlaces = sortBy === 'place' && placeId == null && !q.trim();
  const inPlace = sortBy === 'place' && placeId != null && !q.trim();
  const openPlace = (id: string | null) => {
    const next = new URLSearchParams(params);
    if (id == null) next.delete('place');
    else next.set('place', id);
    setParams(next);
  };
  const openCat = (c: string | null) => {
    const next = new URLSearchParams(params);
    if (c == null) next.delete('cat');
    else next.set('cat', c);
    setParams(next);
  };
  const hasBar = (i: Item) => itemBarcodes(i).length > 0;
  const visible = items.filter((i) => (showAll || i.active) && (!onlyLow || (i.active && low(i))) && (!onlyBar || hasBar(i)) && (!onlyNeed || i.needsDetails === true));
  const catRows = (() => {
    const counts = new Map<string, number>();
    for (const i of visible) counts.set(catOf(i), (counts.get(catOf(i)) ?? 0) + 1);
    const named = [...counts.entries()].filter(([c]) => c).sort((a, b) => (sortDir === 'desc' ? -1 : 1) * a[0].localeCompare(b[0]));
    return counts.has('') ? [...named, ['', counts.get('')!] as [string, number]] : named;
  })();
  const shown = sortItems(
    visible.filter((i) => (!q.trim() || itemMatches(i, q)) && (cat == null || catOf(i) === (cat === NO_CAT ? '' : cat))),
    sortBy,
    { total: totals, sold: new Map(Object.entries(facts.sold)), expiry, price: (i) => sellPriceOf(i).rate, volatility, lang },
    sortDir,
  );
  const SORT_WORDS: Record<ItemSort, [string, string]> = {
    name: ['Name', 'ಹೆಸರು'],
    price: ['Price', 'ಬೆಲೆ'],
    stock: ['Stock level', 'ಸ್ಟಾಕ್ ಮಟ್ಟ'],
    selling: ['Selling', 'ಮಾರಾಟ'],
    expiry: ['Expiry', 'ಅವಧಿ'],
    category: ['Category', 'ವರ್ಗ'],
    volatility: ['Price volatility', 'ಬೆಲೆ ಏರಿಳಿತ'],
    place: ['Storage place', 'ಸಂಗ್ರಹ ಸ್ಥಳ'],
  };
  const byId = new Map(items.map((i) => [i.id, i]));
  const placeCounts = new Map<string, number>();
  for (const s of stock) if (s.qty > 0 && byId.get(s.itemId)?.active) placeCounts.set(s.locationId, (placeCounts.get(s.locationId) ?? 0) + 1);
  const place = placeId ? locs.find((l) => l.id === placeId) : undefined;
  const pd = placeData && placeData.id === placeId ? placeData : null;
  const dirSign = sortDir === 'desc' ? -1 : 1;
  const keep = (id: string) => byId.has(id) && (showAll || byId.get(id)!.active) && (!onlyBar || hasBar(byId.get(id)!));
  const placeNow = pd ? pd.now.filter((r) => keep(r.itemId)).sort((a, b) => dirSign * (a.qty - b.qty)) : [];
  const placeBefore = pd ? pd.before.filter((r) => keep(r.itemId)) : [];
  const nameCell = (i: Item) => (
    <td>
      <div className="name">
        {pickName(i.nameEn, i.nameKn, lang)}
        {i.needsDetails && <> <span className="pill warn">{bi('to fill in', 'ತುಂಬಬೇಕು')}</span></>}
      </div>
      <div className="muted">{[lang === 'kn' ? i.nameEn : i.nameKn, place && i.racks[place.id]].filter(Boolean).join(' · ')}</div>
      {!i.active && <span className="pill">{t('items.inactive')}</span>}
    </td>
  );
  const lowCount = items.filter((i) => i.active && low(i)).length;
  const barCount = items.filter((i) => (showAll || i.active) && hasBar(i)).length;
  const needCount = items.filter((i) => (showAll || i.active) && i.needsDetails === true).length;
  // Quick edit shows the items the list would show; the category and place lists stay as they are,
  // so a category or place can be opened first. In a place: what is there now, then what was.
  const quickOn = quick != null && !showCats && !showPlaces;
  const quickItems = inPlace ? [...placeNow, ...placeBefore].map((r) => byId.get(r.itemId)!) : shown;

  const saveRename = async () => {
    if (!renaming) return;
    setRenameBusy(true);
    try {
      const r = await api.renameCategory(renaming.from, renaming.to.trim());
      setNote(
        r.to
          ? bi(renaming.from + ' is now ' + r.to + ' (' + r.changed + ' items).', renaming.from + ' ಈಗ ' + r.to + ' (' + r.changed + ' ಸಾಮಾನು).')
          : bi(renaming.from + ' removed: its ' + r.changed + ' items have no category now.', renaming.from + ' ತೆಗೆಯಲಾಗಿದೆ: ಅದರ ' + r.changed + ' ಸಾಮಾನುಗಳಿಗೆ ಈಗ ವರ್ಗ ಇಲ್ಲ.'),
      );
      setRenaming(null);
      reload();
    } catch (e) {
      setNote(e instanceof Error ? e.message : String(e));
    } finally {
      setRenameBusy(false);
    }
  };

  const recount = async () => {
    const r = await api.recount();
    setNote(t('stock.recountDone', { n: r.checked, d: r.fixed.length }));
    reload();
  };

  return (
    <>
      <h1 className="title">{bi('Inventory', 'ಸಾಮಾನು ಮತ್ತು ಸ್ಟಾಕ್')}</h1>
      {note && <div className="msg ok">{note}</div>}
      {!readOnly && value && <UnknownScans items={value.items} />}
      <div className="bar">
        <input className="grow" data-tour="inventory-search" placeholder={t('common.search')} value={typed} onChange={(e) => setQ(e.target.value)} />
        {!readOnly && (
          // With a category open, the new item starts in that category.
          <Link className="btn primary" to={'/admin/inventory/new' + (cat != null && cat !== NO_CAT ? '?category=' + encodeURIComponent(cat) : '')} data-tour="inventory-new">
            + {t('items.new')}
          </Link>
        )}
        {!readOnly && (
          <button type="button" className={'btn' + (quick ? ' primary' : '')} aria-pressed={!!quick} onClick={() => setQuick(quick ? null : 'price')} data-tour="inventory-quick-edit">
            {quick ? bi('Done', 'ಮುಗಿಯಿತು') : bi('Quick edit', 'ತ್ವರಿತ ತಿದ್ದುಪಡಿ')}
          </button>
        )}
        {!readOnly && (
          <button className="btn" onClick={recount} data-tour="inventory-recount">
            {t('stock.recount')}
          </button>
        )}
      </div>
      <div className="bar">
        <label className="check" data-tour="inventory-low">
          <input type="checkbox" checked={onlyLow} onChange={(e) => setFlag('low', e.target.checked)} />
          {t('stock.onlyLow')} ({lowCount})
        </label>
        <label className="check" data-tour="inventory-barcode">
          <input type="checkbox" checked={onlyBar} onChange={(e) => setFlag('bar', e.target.checked)} />
          {bi('With barcode', 'ಬಾರ್‌ಕೋಡ್ ಇರುವವು')} ({barCount})
        </label>
        {(needCount > 0 || onlyNeed) && (
          <label className="check" data-testid="inventory-need">
            <input type="checkbox" checked={onlyNeed} onChange={(e) => setFlag('need', e.target.checked)} />
            {bi('To fill in', 'ತುಂಬಬೇಕಾದವು')} ({needCount})
          </label>
        )}
        <label className="check">
          <input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} />
          {t('items.showInactive')}
        </label>
        <label className="inv-sort" data-tour="inventory-sort">
          <span className="muted">{bi('Sort', 'ವಿಂಗಡಿಸಿ')}</span>
          <Select value={sortBy} onChange={setSort} className="w-auto" aria-label={bi('Sort by', 'ವಿಂಗಡಿಸುವುದು')} options={ITEM_SORTS.map((k) => ({ value: k, label: bi(...SORT_WORDS[k]) }))} />
          <button
            type="button"
            className="btn small"
            onClick={(e) => {
              e.preventDefault();
              flipDir();
            }}
            aria-label={sortDir === 'desc' ? bi('Descending: tap for ascending', 'ಇಳಿಕೆ: ಏರಿಕೆಗೆ ಒತ್ತಿ') : bi('Ascending: tap for descending', 'ಏರಿಕೆ: ಇಳಿಕೆಗೆ ಒತ್ತಿ')}
            title={sortDir === 'desc' ? bi('Descending', 'ಇಳಿಕೆ') : bi('Ascending', 'ಏರಿಕೆ')}
            data-dir={sortDir}
          >
            {sortDir === 'desc' ? '🔽' : '🔼'}
          </button>
        </label>
      </div>
      {cat != null && (
        <div className="bar">
          <button type="button" className="btn small" onClick={() => openCat(null)}>
            ← {bi('All categories', 'ಎಲ್ಲಾ ವರ್ಗಗಳು')}
          </button>
          <b>{cat === NO_CAT ? bi('No category', 'ವರ್ಗ ಇಲ್ಲ') : cat}</b>
        </div>
      )}
      {placeId != null && sortBy === 'place' && (
        <div className="bar">
          <button type="button" className="btn small" onClick={() => openPlace(null)}>
            ← {bi('All places', 'ಎಲ್ಲಾ ಸ್ಥಳಗಳು')}
          </button>
          <b>{place ? pickName(place.name, place.nameKn, lang) : placeId}</b>
        </div>
      )}
      {showPlaces && (
        <div className="scroll" data-tour="inventory-list">
          <Table className="list">
            <thead>
              <tr>
                <th>{bi('Storage place', 'ಸಂಗ್ರಹ ಸ್ಥಳ')}</th>
                <th className="num">{bi('Products', 'ಸಾಮಾನುಗಳು')}</th>
              </tr>
            </thead>
            <tbody>
              {locs.map((l) => (
                <tr key={l.id} className="link" data-place={l.id} onClick={() => openPlace(l.id)}>
                  <td>
                    <div className="name">{pickName(l.name, l.nameKn, lang)}</div>
                  </td>
                  <td className="num">
                    <b>{placeCounts.get(l.id) ?? 0}</b>
                  </td>
                </tr>
              ))}
            </tbody>
          </Table>
        </div>
      )}
      {inPlace && placeErr && <div className="msg err">{placeErr}</div>}
      {inPlace && !pd && !placeErr && <Loading />}
      {quickOn && (
        <>
          <div className="bar qe-bar">
            <Tabs<QuickMode>
              tabs={[
                { key: 'price', label: bi('Prices', 'ಬೆಲೆಗಳು') },
                { key: 'stock', label: bi('Stock', 'ಸ್ಟಾಕ್') },
              ]}
              value={quick!}
              onChange={setQuick}
            />
          </div>
          <p className="muted">
            {quick === 'price'
              ? bi('Change a price and leave the box (or press Enter): it is saved for that unit. A price under a box is what its bigger unit makes it: tap it to use it.', 'ಬೆಲೆ ಬದಲಿಸಿ ಬಾಕ್ಸ್‌ನಿಂದ ಹೊರಗೆ ಬನ್ನಿ (ಅಥವಾ Enter ಒತ್ತಿ): ಆ ಘಟಕಕ್ಕೆ ಉಳಿಸಲಾಗುತ್ತದೆ. ಬಾಕ್ಸ್ ಕೆಳಗಿನ ಬೆಲೆ ದೊಡ್ಡ ಘಟಕದಿಂದ ಬರುವ ಸಲಹೆ: ಬಳಸಲು ಒತ್ತಿ.')
              : bi('Type a number, pick what to do — add stock, set the count, or take out damaged, expired or other — then Save.', 'ಸಂಖ್ಯೆ ಬರೆಯಿರಿ, ಏನು ಮಾಡಬೇಕು ಎಂದು ಆರಿಸಿ — ಸ್ಟಾಕ್ ಸೇರಿಸಿ, ಎಣಿಕೆ ಉಳಿಸಿ, ಅಥವಾ ಹಾಳಾದ, ಅವಧಿ ಮುಗಿದ ಅಥವಾ ಬೇರೆ ಕಾರಣಕ್ಕೆ ತೆಗೆಯಿರಿ — ನಂತರ “ಉಳಿಸಿ” ಒತ್ತಿ.')}
          </p>
          {/* In a place, its items are still loading (or failed, said above). */}
          {inPlace && !pd ? null :<QuickEdit mode={quick!} listKey={listKey} items={quickItems} locs={locs} stock={stock} onChanged={reload} />}
        </>
      )}
      {inPlace && pd && !quickOn && (
        <>
          <h2 className="subtitle">{bi('In stock here', 'ಇಲ್ಲಿ ಸ್ಟಾಕ್ ಇದೆ')}</h2>
          {placeNow.length === 0 ? (
            <div className="card">{bi('No items here.', 'ಇಲ್ಲಿ ಸಾಮಾನು ಇಲ್ಲ.')}</div>
          ) : (
            <div className="scroll" data-tour="inventory-list">
              <Table className="list">
                <thead>
                  <tr>
                    <th>{t('stock.item')}</th>
                    <th className="num">{bi('Here', 'ಇಲ್ಲಿ')}</th>
                  </tr>
                </thead>
                <tbody>
                  {placeNow.map((r) => {
                    const i = byId.get(r.itemId)!;
                    return (
                      <tr key={r.itemId} className="link" onClick={() => nav(base + '/' + i.id)}>
                        {nameCell(i)}
                        <td className="num">
                          <b>{describeQty(i, r.qty, lang)}</b>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </Table>
            </div>
          )}
          <h2 className="subtitle">{bi('Was here before', 'ಹಿಂದೆ ಇಲ್ಲಿ ಇತ್ತು')}</h2>
          {placeBefore.length === 0 ? (
            <div className="card">{bi('Nothing.', 'ಏನೂ ಇಲ್ಲ.')}</div>
          ) : (
            <div className="scroll">
              <Table className="list">
                <thead>
                  <tr>
                    <th>{t('stock.item')}</th>
                    <th className="num">{bi('Last here', 'ಕೊನೆಯದಾಗಿ ಇಲ್ಲಿ')}</th>
                  </tr>
                </thead>
                <tbody>
                  {placeBefore.map((r) => {
                    const i = byId.get(r.itemId)!;
                    return (
                      <tr key={r.itemId} className="link" onClick={() => nav(base + '/' + i.id)}>
                        {nameCell(i)}
                        <td className="num muted">{new Date(r.lastAt).toLocaleDateString(lang === 'kn' ? 'kn-IN' : 'en-IN')}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </Table>
            </div>
          )}
        </>
      )}
      {showCats && catRows.length > 0 && (
        <div className="scroll" data-tour="inventory-list">
          <Table className="list">
            <thead>
              <tr>
                <th>{bi('Category', 'ವರ್ಗ')}</th>
                <th className="num">{bi('Products', 'ಸಾಮಾನುಗಳು')}</th>
              </tr>
            </thead>
            <tbody>
              {catRows.map(([c, n]) =>
                renaming && renaming.from === c ? (
                  <tr key={c}>
                    <td colSpan={2}>
                      <form
                        className="bar mb-0"
                        onSubmit={(e) => {
                          e.preventDefault();
                          void saveRename();
                        }}
                      >
                        <input className="grow" autoFocus value={renaming.to} onChange={(e) => setRenaming({ ...renaming, to: e.target.value })} aria-label={bi('New name for ' + c, c + ' ಹೊಸ ಹೆಸರು')} maxLength={60} />
                        <button className="btn primary small" disabled={renameBusy || renaming.to.trim() === c}>{bi('Save', 'ಉಳಿಸಿ')}</button>
                        <button type="button" className="btn ghost small" onClick={() => setRenaming(null)}>
                          {bi('Cancel', 'ರದ್ದು')}
                        </button>
                      </form>
                      <div className="muted">
                        {bi('All ' + n + ' items in it move to the new name. A name another category has puts the two together.', 'ಇದರ ' + n + ' ಸಾಮಾನುಗಳೂ ಹೊಸ ಹೆಸರಿಗೆ ಹೋಗುತ್ತವೆ. ಬೇರೆ ವರ್ಗದ ಹೆಸರು ಕೊಟ್ಟರೆ ಎರಡೂ ಒಂದಾಗುತ್ತವೆ.')}
                      </div>
                    </td>
                  </tr>
                ) : (
                  <tr key={c || NO_CAT} className="link" onClick={() => openCat(c || NO_CAT)}>
                    <td>
                      <div className="name">
                        {c || bi('No category', 'ವರ್ಗ ಇಲ್ಲ')}
                        {c && !readOnly && (
                          <button
                            type="button"
                            className="btn ghost small cat-rename"
                            aria-label={bi('Rename ' + c, c + ' ಹೆಸರು ಬದಲಿಸಿ')}
                            onClick={(e) => {
                              e.stopPropagation();
                              setRenaming({ from: c, to: c });
                            }}
                          >
                            ✎ {bi('Rename', 'ಹೆಸರು ಬದಲಿಸಿ')}
                          </button>
                        )}
                      </div>
                    </td>
                    <td className="num">
                      <b>{n}</b>
                    </td>
                  </tr>
                ),
              )}
            </tbody>
          </Table>
        </div>
      )}
      {!showCats && !showPlaces && !inPlace && items.length === 0 && <div className="card" data-tour="inventory-list">{t('items.empty')}</div>}
      {showCats && items.length > 0 && catRows.length === 0 && <div className="card">{bi('No items here.', 'ಇಲ್ಲಿ ಸಾಮಾನು ಇಲ್ಲ.')}</div>}
      {!showCats && !showPlaces && !inPlace && !quickOn && items.length > 0 && shown.length === 0 && (
        <div className="card" data-tour="inventory-list">
          {onlyLow && !onlyBar && !q.trim() ? bi('Nothing is running low. Good.', 'ಏನೂ ಮುಗಿಯುತ್ತಿಲ್ಲ. ಒಳ್ಳೆಯದು.') : onlyBar && !onlyLow && !q.trim() ? bi('No product has a barcode yet. Add one on the item’s page, under its unit.', 'ಇನ್ನೂ ಯಾವ ಸಾಮಾನಿಗೂ ಬಾರ್‌ಕೋಡ್ ಇಲ್ಲ. ಸಾಮಾನಿನ ಪುಟದಲ್ಲಿ ಅದರ ಘಟಕದ ಕೆಳಗೆ ಸೇರಿಸಿ.') : bi('No item matches. Try another name, or add it with “New item”.', 'ಯಾವ ಸಾಮಾನೂ ಹೊಂದುತ್ತಿಲ್ಲ. ಬೇರೆ ಹೆಸರು ನೋಡಿ, ಅಥವಾ “ಹೊಸ ಸಾಮಾನು” ಒತ್ತಿ ಸೇರಿಸಿ.')}
        </div>
      )}
      {!showCats && !showPlaces && !inPlace && !quickOn && shown.length > 0 && (
        <div className="scroll" data-tour="inventory-list">
          <Table className="list">
            <thead>
              <tr>
                <th>{t('stock.item')}</th>
                <th className="num">{t('stock.total')}</th>
                <th className="num inv-price">{bi('Price', 'ಬೆಲೆ')}</th>
              </tr>
            </thead>
            <tbody>
              {shown.slice(0, list.shown).map((i) => {
                const total = totals.get(i.id) ?? 0;
                const isLowNow = i.active && low(i);
                return (
                  <tr key={i.id} className="link" onClick={() => nav(base + '/' + i.id)}>
                    <td>
                      <div className="name">
                        {pickName(i.nameEn, i.nameKn, lang)}
                        {i.needsDetails && <> <span className="pill warn">{bi('to fill in', 'ತುಂಬಬೇಕು')}</span></>}
                      </div>
                      <div className="muted">
                        {[lang === 'kn' ? i.nameEn : i.nameKn, orderedUnits(i).map((u) => u.code).join(' · '), shop && i.racks[shop.id]].filter(Boolean).join(' · ')}
                      </div>
                      {onlyBar && (
                        <div className="muted inv-codes">
                          {bi('Barcode', 'ಬಾರ್‌ಕೋಡ್')} {itemBarcodes(i).map((b) => b.code + (i.units.length > 1 ? ' (' + b.unit + ')' : '')).join(', ')}
                        </div>
                      )}
                      <div className="inv-price-under">
                        <PriceOf i={i} lang={lang} />
                      </div>
                      {!i.active && <span className="pill">{t('items.inactive')}</span>}
                      {sortBy === 'expiry' && expiry.get(i.id) && <span className="pill warn">{bi('expires', 'ಅವಧಿ')} {expiry.get(i.id)}</span>}
                      {sortBy === 'selling' && (facts.sold[i.id] ?? 0) > 0 && <span className="muted"> {bi('sold in 30 days', '30 ದಿನದಲ್ಲಿ ಮಾರಾಟ')}: {describeQty(i, facts.sold[i.id]!, lang)}</span>}
                      {sortBy === 'volatility' && (volatility.get(i.id)?.changes ?? 0) > 0 && (
                        <div className="muted">
                          {bi('price changed', 'ಬೆಲೆ ಬದಲಾಯಿತು')} {volatility.get(i.id)!.changes}× {bi('in 90 days', '90 ದಿನದಲ್ಲಿ')} · ±{Math.round(volatility.get(i.id)!.spread * 100)}%
                        </div>
                      )}
                    </td>
                    <td className={'num ' + (total < 0 ? 'qty-neg' : isLowNow ? 'qty-low' : '')}>
                      <b>{describeQty(i, total, lang)}</b>
                      {isLowNow && (
                        <div>
                          <span className="pill warn">
                            {t('stock.low')} · {bi('below', 'ಕಡಿಮೆ:')} {lowWords(i, lang)}
                          </span>
                        </div>
                      )}
                    </td>
                    <td className="num inv-price">
                      <PriceOf i={i} lang={lang} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </Table>
          <MoreRows shown={list.shown} showMore={list.showMore} more={shown.length > list.shown} total={shown.length} />
        </div>
      )}
    </>
  );
}

/** "₹170 / Pkt": one of the selling unit, with a "range" hint when slabs lower it for more. */
function PriceOf({ i, lang }: { i: Item; lang: Lang }) {
  const bi = useBi();
  const p = sellPriceOf(i);
  const code = lang === 'kn' && p.unit.labelKn ? p.unit.labelKn : p.unit.code;
  const tip = p.slabs.map((s) => s.minQty + '+ ' + code + ': ' + formatRate(s.rate)).join(' · ');
  return (
    <span>
      {formatRate(p.rate)} / {code}
      {p.slabs.length > 0 && (
        <span className="muted" title={tip}>
          {' '}
          · {bi('range', 'ಶ್ರೇಣಿ')}
        </span>
      )}
    </span>
  );
}
