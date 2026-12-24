import { useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { defaultUnitOf, itemMatches, pickName, withoutAsked, type Item, type Location, type Refill, type StockLevel, type Transfer, type Trip } from '@stock/core';
import { api, http } from '../../lib/api';
import { itemName, placeName, qtyText, useCatalog } from '../../lib/catalog';
import { useLive, useSettled } from '../../lib/live';
import { useLoad, useSession } from '../../lib/session';
import { statusWord } from '../../lib/words';
import { MoreRows, usePages } from '../../components/More';
import { QtyInput } from '../../components/QtyInput';
import { Empty, InkView, Loading, Status, useBi, when, Table, Select } from '../../components/ui';

// ---------------------------------------------------------------- refill: plan trips

type Said = { ok?: string; err?: string };

/**
 * What is short in one place and held in another, a card per pair of places (2026-12-24: on Transfers
 * too, which used to stay empty however low the shop ran). "Move now" changes both counts at once;
 * "Send request" leaves it for whoever sends from there.
 */
function LowTrips({ trips, items, locs, onSaid }: { trips: Trip[]; items: Map<string, Item>; locs: Location[]; onSaid: (s: Said) => void }) {
  const bi = useBi();
  const { lang } = useSession();
  // What the admin changed: quantity per trip per item, and lines taken off.
  const [edits, setEdits] = useState<Record<string, number>>({});
  const [off, setOff] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState('');
  // One id per trip until it is saved, so pressing again after a lost answer does not move it twice.
  const forms = useRef<Record<string, string>>({});
  const send = async (trip: Trip, lines: { itemId: string; qty: number }[], moved: boolean) => {
    const pair = trip.from + '|' + trip.to;
    const what = pair + JSON.stringify(lines) + moved;
    const requestId = (forms.current[what] ??= crypto.randomUUID());
    setBusy(pair);
    try {
      const t = await http.post<Transfer>('/admin/transfers', { from: trip.from, to: trip.to, lines, moved, requestId });
      delete forms.current[what];
      setEdits({});
      setOff({});
      onSaid({
        ok: t.direct
          ? placeName(locs, trip.from, lang) + ' → ' + placeName(locs, trip.to, lang) + ': ' + lines.map((l) => itemName(items, l.itemId, lang) + ' ' + qtyText(items, l.itemId, l.qty, lang)).join(', ') + bi('. Both counts are changed.', '. ಎರಡೂ ಕಡೆ ಎಣಿಕೆ ಬದಲಾಗಿದೆ.')
          : bi('Request sent to ', 'ಬೇಡಿಕೆ ಕಳುಹಿಸಲಾಗಿದೆ: ') + placeName(locs, trip.from, lang) + ' · ' + bi('transfer', 'ಸಾಗಣೆ') + ' #' + t.no + ' · ' + lines.length + bi(' items. The godown sees it on their screen now.', ' ಸಾಮಾನು. ಗೋದಾಮಿನವರ ಪರದೆಯಲ್ಲಿ ಈಗ ಕಾಣುತ್ತದೆ.'),
      });
    } catch (e) {
      onSaid({ err: (e as Error).message });
    } finally {
      setBusy('');
    }
  };
  return (
    <>
      {trips.map((trip) => {
        const pair = trip.from + '|' + trip.to;
        const kept = trip.lines.filter((l) => !off[pair + '|' + l.itemId]).map((l) => ({ itemId: l.itemId, qty: edits[pair + '|' + l.itemId] ?? l.qty, has: l.godownQty }));
        const lines = kept.map(({ itemId, qty }) => ({ itemId, qty }));
        const stop = !!busy || !kept.length || kept.some((l) => !(l.qty > 0) || l.qty > l.has + 1e-6);
        return (
          <div className="card" key={pair} data-tour="refill-trip">
            <div className="bar between">
              <span className="name">
                🚚 {placeName(locs, trip.from, lang)} → {placeName(locs, trip.to, lang)} · {lines.length} {bi(lines.length === 1 ? 'item' : 'items', 'ಸಾಮಾನು')}
              </span>
              <span className="bar mb-0">
                <button className="btn primary" data-tour="refill-move" disabled={stop} onClick={() => send(trip, lines, true)}>
                  {bi('Move now', 'ಈಗಲೇ ಸಾಗಿಸಿ')}
                </button>
                <button className="btn" data-tour="refill-send" disabled={stop} onClick={() => send(trip, lines, false)}>
                  {bi('Send request', 'ಬೇಡಿಕೆ ಕಳುಹಿಸಿ')}
                </button>
              </span>
            </div>
            <div className="scroll">
              <Table className="list plain">
                <thead>
                  <tr>
                    <th>{bi('Item', 'ಸಾಮಾನು')}</th>
                    <th className="num">
                      {placeName(locs, trip.to, lang)} {bi('has', 'ಸ್ಟಾಕ್')}
                    </th>
                    <th className="num">
                      {placeName(locs, trip.from, lang)} {bi('has', 'ಸ್ಟಾಕ್')}
                    </th>
                    <th>{bi('Bring', 'ತನ್ನಿ')}</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {trip.lines.map((l) => {
                    const k = pair + '|' + l.itemId;
                    const removed = !!off[k];
                    const it = items.get(l.itemId);
                    return (
                      <tr key={l.itemId} className={removed ? 'muted' : ''}>
                        <td>
                          <Link to={'/admin/inventory/' + l.itemId}>{itemName(items, l.itemId, lang)}</Link>
                          {it?.racks[trip.from] && <div className="muted">📍 {it.racks[trip.from]}</div>}
                        </td>
                        <td className={'num ' + (l.shopQty < 0 ? 'qty-neg' : 'qty-low')}>{qtyText(items, l.itemId, l.shopQty, lang)}</td>
                        <td className="num">{qtyText(items, l.itemId, l.godownQty, lang)}</td>
                        <td data-tour="refill-qty">{removed ? '—' : <QtyInput key={it ? 'known' : 'loading'} item={it} base={edits[k] ?? l.qty} max={l.godownQty} onChange={(b) => setEdits((e) => ({ ...e, [k]: b }))} />}</td>
                        <td>
                          <button className="btn ghost small" data-tour="refill-remove" aria-label={removed ? undefined : bi('Leave this out', 'ಇದನ್ನು ಬಿಡಿ')} onClick={() => setOff({ ...off, [k]: !removed })}>
                            {removed ? bi('Add back', 'ಮತ್ತೆ ಸೇರಿಸಿ') : '✕'}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </Table>
            </div>
          </div>
        );
      })}
    </>
  );
}

export function RefillPage() {
  const bi = useBi();
  const nav = useNavigate();
  const { lang } = useSession();
  const [version, setVersion] = useState(0);
  const live = useSettled(useLive('stock', 'items', 'transfers'), 2000);
  const { items, locs } = useCatalog(version);
  const { value, error } = useLoad(async () => {
    const [refill, transfers] = await Promise.all([http.get<Refill>('/admin/refill'), http.get<Transfer[]>('/admin/transfers?open=1')]);
    return { refill, transfers };
  }, [version, live]);
  const [said, setSaid] = useState<Said>({});
  if (error) return <div className="msg err">{error}</div>;
  if (!value) return <Loading />;
  const shop = locs.find((l) => l.kind === 'shop');
  // Items already asked for and not yet arrived are not proposed twice.
  const pending = new Set(value.transfers.filter((t) => t.to === shop?.id).flatMap((t) => t.lines.map((l) => l.itemId)));
  const trips = withoutAsked(value.refill.trips, value.transfers);

  return (
    <>
      <h1 className="title">{bi('Bring from godown', 'ಗೋದಾಮಿನಿಂದ ತರಿಸಿ')}</h1>
      <p className="muted" data-tour="refill-intro">
        {bi(
          'Everything short in one place that another place has, so one trip brings it all. Short is below the item’s running-out level, or below zero in the shop. Quantities top it up to twice that level; change any of them.',
          'ಒಂದು ಕಡೆ ಕಡಿಮೆ ಇದ್ದು ಇನ್ನೊಂದು ಕಡೆ ಇರುವುದೆಲ್ಲ: ಒಂದೇ ಬಾರಿಗೆ ಎಲ್ಲ. ಮಿತಿಗಿಂತ ಕಡಿಮೆ ಅಥವಾ ಅಂಗಡಿಯಲ್ಲಿ ಸೊನ್ನೆಗಿಂತ ಕಡಿಮೆ ಇದ್ದರೆ ಇಲ್ಲಿ ಬರುತ್ತದೆ. ಪ್ರಮಾಣ ಬದಲಿಸಬಹುದು.',
        )}
      </p>
      {said.ok && <div className="msg ok">{said.ok}</div>}
      {said.err && <div className="msg err">{said.err}</div>}
      {pending.size > 0 && (
        <p className="muted">
          {pending.size} {bi('items are already asked for or on the way, and are not shown again.', 'ಸಾಮಾನು ಈಗಾಗಲೇ ಕೇಳಲಾಗಿದೆ ಅಥವಾ ದಾರಿಯಲ್ಲಿದೆ.')} <Link to="/admin/transfers">{bi('See transfers', 'ಸಾಗಣೆ ನೋಡಿ')}</Link>
        </p>
      )}
      {trips.length === 0 && value.refill.buy.length === 0 && (
        <Empty tour="refill-trip">
          {bi('Nothing is running low. When an item goes below its level, it shows here, ready to bring from a godown.', 'ಏನೂ ಮುಗಿಯುತ್ತಿಲ್ಲ. ಸಾಮಾನು ಮಿತಿಗಿಂತ ಕಡಿಮೆಯಾದಾಗ, ಗೋದಾಮಿನಿಂದ ತರಿಸಲು ಇಲ್ಲಿ ಕಾಣುತ್ತದೆ.')}
        </Empty>
      )}
      <LowTrips
        trips={trips}
        items={items}
        locs={locs}
        onSaid={(s) => {
          setSaid(s);
          if (s.ok) setVersion((v) => v + 1);
        }}
      />
      {value.refill.buy.filter((b) => !pending.has(b.itemId)).length > 0 && (
        <div className="card" data-tour="refill-buy">
          <div className="bar between">
            <span className="name">🛒 {bi('Low in all places together: buy from a supplier', 'ಎಲ್ಲಾ ಕಡೆ ಸೇರಿ ಕಡಿಮೆ: ಸರಬರಾಜುದಾರರಿಂದ ಖರೀದಿಸಿ')}</span>
            <button className="btn primary" onClick={() => nav('/admin/purchases?new=buy')}>
              {bi('Order these', 'ಇವನ್ನು ಆರ್ಡರ್ ಮಾಡಿ')}
            </button>
          </div>
          {value.refill.buy
            .filter((b) => !pending.has(b.itemId))
            .map((b) => (
              <div key={b.itemId} className="muted">
                {itemName(items, b.itemId, lang)} · {bi('all places', 'ಎಲ್ಲಾ ಕಡೆ')} {qtyText(items, b.itemId, b.total, lang)} · {bi('buy', 'ಖರೀದಿ')} {qtyText(items, b.itemId, b.qty, lang)}
              </div>
            ))}
        </div>
      )}
    </>
  );
}

// ---------------------------------------------------------------- transfers

export function TransfersPage() {
  const bi = useBi();
  const { lang } = useSession();
  const [version, setVersion] = useState(0);
  const live = useLive('transfers', 'items');
  const { items, locs } = useCatalog(version);
  const [making, setMaking] = useState(false);
  const [filter, setFilter] = useState<'open' | 'all'>('open');
  const pages = usePages(filter, 20);
  const query = '/admin/transfers?limit=' + pages.ask + (filter === 'open' ? '&open=1' : '');
  const { value, error } = useLoad(() => http.get<Transfer[]>(query), [version, live, query], query);
  // What is low in one place and held in another, on this page too, with nothing to look for elsewhere.
  const stockLive = useSettled(useLive('stock', 'items', 'transfers'), 2000);
  const low = useLoad(async () => {
    const [refill, open, stock] = await Promise.all([http.get<Refill>('/admin/refill'), http.get<Transfer[]>('/admin/transfers?open=1'), api.stock()]);
    return { trips: withoutAsked(refill.trips, open), stock };
  }, [version, stockLive], 'transfers.low');
  const [err, setErr] = useState('');
  const [note, setNote] = useState('');
  if (error) return <div className="msg err">{error}</div>;
  if (!value) return <Loading />;
  const act = async (path: string, body: unknown = {}, done = '') => {
    setErr('');
    setNote('');
    try {
      await http.post(path, body);
      setNote(done);
      setMaking(false);
      setVersion((v) => v + 1);
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  // Filtered here too: while the other list is on its way, the last one is still in hand.
  const shown = pages.cut(value.filter((t) => filter === 'all' || t.status === 'requested' || t.status === 'sent'));
  const trips = low.value?.trips ?? [];
  return (
    <>
      <h1 className="title">{bi('Transfers between places', 'ಸ್ಥಳಗಳ ನಡುವೆ ಸಾಗಣೆ')}</h1>
      <div className="bar">
        <button className="btn primary" data-tour="transfers-new" onClick={() => setMaking(!making)}>
          + {bi('New transfer', 'ಹೊಸ ಸಾಗಣೆ')}
        </button>
        <div className="chips" data-tour="transfers-filter">
          <button className={'chip ' + (filter === 'open' ? 'on' : '')} onClick={() => setFilter('open')}>
            {bi('Open', 'ತೆರೆದವು')}
          </button>
          <button className={'chip ' + (filter === 'all' ? 'on' : '')} onClick={() => setFilter('all')}>
            {bi('All', 'ಎಲ್ಲ')}
          </button>
        </div>
      </div>
      {err && <div className="msg err">{err}</div>}
      {note && <div className="msg ok">{note}</div>}
      {making && (
        <NewTransfer
          items={items}
          locs={locs}
          stock={low.value?.stock ?? []}
          onDone={(done) => {
            setMaking(false);
            if (done) setErr('');
            setNote(done);
            setVersion((v) => v + 1);
          }}
        />
      )}
      {shown.length === 0 && (filter === 'all' || (low.value != null && trips.length === 0)) && (
        <Empty tour="transfers-card">
          {filter === 'all'
            ? bi('No transfers yet.', 'ಇನ್ನೂ ಸಾಗಣೆ ಇಲ್ಲ.')
            : bi('Nothing to move. When a place runs low and another has the item, it shows here by itself, ready to bring.', 'ಸಾಗಿಸಲು ಏನೂ ಇಲ್ಲ. ಒಂದು ಕಡೆ ಕಡಿಮೆಯಾಗಿ ಇನ್ನೊಂದು ಕಡೆ ಇದ್ದರೆ, ತರಿಸಲು ಇಲ್ಲಿ ತಾನಾಗಿ ಕಾಣುತ್ತದೆ.')}
        </Empty>
      )}
      {shown.map((t) => (
        <TransferCard key={t.id} t={t} items={items} locs={locs} act={act} bi={bi} lang={lang} />
      ))}
      <MoreRows {...pages.more(value)} />
      {filter === 'open' && trips.length > 0 && (
        <section data-tour="transfers-low">
          <h2 className="subtitle">
            {bi('Running low, and another place has it', 'ಕಡಿಮೆಯಾಗಿದೆ, ಇನ್ನೊಂದು ಕಡೆ ಇದೆ')} · {trips.reduce((n, t) => n + t.lines.length, 0)}
          </h2>
          <LowTrips
            trips={trips}
            items={items}
            locs={locs}
            onSaid={(s) => {
              setErr(s.err ?? '');
              setNote(s.ok ?? '');
              if (s.ok) setVersion((v) => v + 1);
            }}
          />
        </section>
      )}
    </>
  );
}

function TransferCard({
  t,
  items,
  locs,
  act,
  bi,
  lang,
}: {
  t: Transfer;
  items: Map<string, Item>;
  locs: Location[];
  act: (path: string, body?: unknown, done?: string) => Promise<void>;
  bi: (en: string, kn: string) => string;
  lang: 'en' | 'kn';
}) {
  const [got, setGot] = useState<Record<string, number>>({});
  // Asked for: what is carried, up to what was asked. On the way: what arrived, up to what was sent.
  const waiting = t.status === 'requested' || t.status === 'sent';
  const most = (l: Transfer['lines'][number]) => (t.status === 'sent' ? l.sent ?? l.qty : l.qty);
  const amounts = Object.fromEntries(t.lines.map((l) => [l.itemId, got[l.itemId] ?? most(l)]));
  const wrong = t.lines.some((l) => amounts[l.itemId]! > most(l) + 1e-6);
  const moved = placeName(locs, t.to, lang) + ': ' + t.lines.map((l) => itemName(items, l.itemId, lang) + ' +' + qtyText(items, l.itemId, amounts[l.itemId]!, lang)).join(', ');
  return (
    <div className="card" data-tour="transfers-card">
      <div className="bar between">
        <span className="name">
          #{t.no} · {placeName(locs, t.from, lang)} → {placeName(locs, t.to, lang)}
        </span>
        <Status s={t.status} label={statusWord(t.status, lang)} />
      </div>
      <div className="muted">
        {t.direct ? (
          bi('Moved', 'ಸಾಗಿಸಿದ್ದು') + ' ' + when(t.times.received ?? t.at, lang)
        ) : (
          <>
            {bi('Asked', 'ಕೇಳಿದ್ದು')} {when(t.times.requested ?? t.at, lang)}
            {t.times.sent && ' · ' + bi('sent', 'ಕಳುಹಿಸಿದ್ದು') + ' ' + when(t.times.sent, lang)}
            {t.times.received && ' · ' + bi('received', 'ತಲುಪಿದ್ದು') + ' ' + when(t.times.received, lang)}
          </>
        )}
        {t.vehicle && ' · 🚚 ' + t.vehicle}
        {t.driver && ' · ' + t.driver}
      </div>
      {t.note && <div className="muted">“{t.note}”</div>}
      {t.noteInk && <InkView ink={t.noteInk} height={28} />}
      <Table className="list plain">
        <thead>
          <tr>
            <th>{bi('Item', 'ಸಾಮಾನು')}</th>
            <th className="num">{bi('Asked', 'ಕೇಳಿದ್ದು')}</th>
            <th className="num">{bi('Sent', 'ಕಳುಹಿಸಿದ್ದು')}</th>
            <th>{t.status === 'requested' ? bi('Moving', 'ಸಾಗಿಸುವುದು') : bi('Received', 'ತಲುಪಿದ್ದು')}</th>
          </tr>
        </thead>
        <tbody>
          {t.lines.map((l) => {
            const short = l.received != null && l.received < (l.sent ?? l.qty);
            const underSent = l.sent != null && l.sent < l.qty;
            return (
              <tr key={l.itemId}>
                <td>{itemName(items, l.itemId, lang)}</td>
                <td className="num">{qtyText(items, l.itemId, l.qty, lang)}</td>
                <td className={'num ' + (underSent ? 'qty-low' : '')}>{l.sent != null ? qtyText(items, l.itemId, l.sent, lang) : '—'}</td>
                <td className={short ? 'qty-neg' : ''}>
                  {waiting ? (
                    <QtyInput key={t.status + (items.has(l.itemId) ? '' : '-loading')} item={items.get(l.itemId)} base={amounts[l.itemId]!} max={most(l)} onChange={(b) => setGot({ ...got, [l.itemId]: b })} />
                  ) : l.received != null ? (
                    qtyText(items, l.itemId, l.received, lang) + (short ? ' · ' + bi('short', 'ಕೊರತೆ') + ' ' + qtyText(items, l.itemId, (l.sent ?? l.qty) - l.received, lang) : '')
                  ) : (
                    '—'
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </Table>
      <div className="bar mt-8">
        {t.status === 'sent' && (
          <button className="btn primary" data-tour="transfers-receive" disabled={wrong} onClick={() => act('/transfers/' + t.id + '/receive', { received: amounts }, moved)}>
            {bi('Mark received', 'ಬಂದಿದೆ ಎಂದು ಗುರುತಿಸಿ')}
          </button>
        )}
        {t.status === 'requested' && (
          <>
            <button className="btn primary" data-tour="transfers-now" disabled={wrong} onClick={() => act('/transfers/' + t.id + '/receive', { received: amounts, direct: true }, moved)}>
              {bi('Move now', 'ಈಗಲೇ ಸಾಗಿಸಿ')}
            </button>
            <button className="btn" data-tour="transfers-send" disabled={wrong} onClick={() => act('/transfers/' + t.id + '/send', { sent: amounts }, bi('Sent. Mark it received when it arrives.', 'ಕಳುಹಿಸಲಾಗಿದೆ. ತಲುಪಿದಾಗ “ಬಂದಿದೆ” ಎಂದು ಗುರುತಿಸಿ.'))}>
              {bi('Sent, on the way', 'ಕಳುಹಿಸಿದೆ, ದಾರಿಯಲ್ಲಿ')}
            </button>
          </>
        )}
        {t.status === 'requested' && (
          <button className="btn" data-tour="transfers-cancel" onClick={() => act('/transfers/' + t.id + '/cancel', {}, bi('Request cancelled. No stock moved.', 'ಬೇಡಿಕೆ ರದ್ದಾಗಿದೆ. ಸ್ಟಾಕ್ ಬದಲಾಗಿಲ್ಲ.'))}>
            {bi('Cancel request', 'ಬೇಡಿಕೆ ರದ್ದು')}
          </button>
        )}
      </div>
    </div>
  );
}

function NewTransfer({ items, locs, stock, onDone }: { items: Map<string, Item>; locs: Location[]; stock: StockLevel[]; onDone: (said: string) => void }) {
  const bi = useBi();
  const { lang } = useSession();
  const active = locs.filter((l) => l.active);
  const [from, setFrom] = useState(active.find((l) => l.kind === 'godown')?.id ?? '');
  const [to, setTo] = useState(active.find((l) => l.kind === 'shop')?.id ?? '');
  const [lines, setLines] = useState<{ itemId: string; qty: number }[]>([]);
  const [q, setQ] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [requestId] = useState(() => crypto.randomUUID());
  const has = (itemId: string) => stock.find((s) => s.itemId === itemId && s.locationId === from)?.qty ?? 0;
  // What the sending place has comes first.
  const found = q.trim()
    ? [...items.values()]
        .filter((i) => i.active && itemMatches(i, q) && !lines.some((l) => l.itemId === i.id))
        .sort((a, b) => Number(has(b.id) > 0) - Number(has(a.id) > 0))
        .slice(0, 8)
    : [];
  const stop = busy || !lines.length || from === to || lines.some((l) => !(l.qty > 0));
  const save = async (moved: boolean) => {
    setErr('');
    setBusy(true);
    try {
      const t = await http.post<Transfer>('/admin/transfers', { from, to, lines, moved, requestId });
      const what = lines.map((l) => itemName(items, l.itemId, lang) + ' ' + qtyText(items, l.itemId, l.qty, lang)).join(', ');
      onDone(
        placeName(locs, from, lang) + ' → ' + placeName(locs, to, lang) + ': ' + what + (t.direct ? bi('. Both counts are changed.', '. ಎರಡೂ ಕಡೆ ಎಣಿಕೆ ಬದಲಾಗಿದೆ.') : bi('. Request sent.', '. ಬೇಡಿಕೆ ಕಳುಹಿಸಲಾಗಿದೆ.')),
      );
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="card">
      {err && <div className="msg err">{err}</div>}
      <div className="grid2">
        <label className="field">
          <span>{bi('From', 'ಇಂದ')}</span>
          <Select value={from} onChange={setFrom} aria-label={bi('From', 'ಇಂದ')} options={active.map((l) => ({ value: l.id, label: pickName(l.name, l.nameKn, lang) }))} />
        </label>
        <label className="field">
          <span>{bi('To', 'ಗೆ')}</span>
          <Select value={to} onChange={setTo} aria-label={bi('To', 'ಗೆ')} options={active.map((l) => ({ value: l.id, label: pickName(l.name, l.nameKn, lang) }))} />
        </label>
      </div>
      <input placeholder={bi('Add an item…', 'ಸಾಮಾನು ಸೇರಿಸಿ…')} value={q} onChange={(e) => setQ(e.target.value)} />
      {found.length > 0 && (
        <div className="chips mt-6">
          {found.map((i) => (
            <button
              key={i.id}
              className="chip"
              onClick={() => {
                setLines([...lines, { itemId: i.id, qty: defaultUnitOf(i).perBase }]);
                setQ('');
              }}
            >
              {pickName(i.nameEn, i.nameKn, lang)} <span className="muted">· {qtyText(items, i.id, has(i.id), lang)}</span>
            </button>
          ))}
        </div>
      )}
      {lines.map((l, idx) => (
        <div className="bar mt-6" key={l.itemId}>
          <span className="grow name">{itemName(items, l.itemId, lang)}</span>
          <QtyInput item={items.get(l.itemId)} base={l.qty} max={has(l.itemId)} onChange={(b) => setLines(lines.map((x, j) => (j === idx ? { ...x, qty: b } : x)))} />
          <button className="btn ghost small" onClick={() => setLines(lines.filter((_, j) => j !== idx))}>
            ✕
          </button>
        </div>
      ))}
      <div className="bar mt-10">
        <button className="btn primary" disabled={stop} onClick={() => save(true)}>
          {bi('Move now', 'ಈಗಲೇ ಸಾಗಿಸಿ')}
        </button>
        <button className="btn" disabled={stop} onClick={() => save(false)}>
          {bi('Send request', 'ಬೇಡಿಕೆ ಕಳುಹಿಸಿ')}
        </button>
        <button className="btn ghost" onClick={() => onDone('')}>
          {bi('Cancel', 'ರದ್ದು')}
        </button>
      </div>
    </div>
  );
}
