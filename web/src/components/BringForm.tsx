import { useState } from 'react';
import { bringNeed, defaultUnitOf, describeQty, pickName, type Item, type Location, type Transfer } from '@stock/core';
import { http } from '../lib/api';
import { useSession } from '../lib/session';
import { QtyInput } from './QtyInput';
import { Select, useBi } from './ui';

/**
 * "Bring from here", under a place on an item's page (2026-12-24): how much, to which place, and
 * either "Move now" (the goods are in hand: both counts change together) or "Send request" (it
 * waits on the godown's screen until somebody sends it).
 */
export function BringForm({
  item,
  locs,
  from,
  toFirst,
  qtyAt,
  onDone,
  onClose,
}: {
  item: Item;
  locs: Location[];
  from: Location;
  /** The place that is short, else the shop. */
  toFirst: string;
  qtyAt: (id: string) => number;
  onDone: (said: string) => void;
  onClose: () => void;
}) {
  const { lang } = useSession();
  const bi = useBi();
  const has = Math.max(0, qtyAt(from.id));
  const suggest = (id: string) => {
    const place = locs.find((l) => l.id === id);
    const need = place ? bringNeed(item, place, qtyAt(id)) : 0;
    return Math.min(has, need > 0 ? need : defaultUnitOf(item).perBase);
  };
  const [to, setTo] = useState(toFirst);
  const [qty, setQty] = useState(() => suggest(toFirst));
  // One form, one transfer: pressing again after a lost answer finds the same one.
  const [requestId] = useState(() => crypto.randomUUID());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const name = (id: string) => {
    const l = locs.find((x) => x.id === id);
    return l ? pickName(l.name, l.nameKn, lang) : id;
  };
  const say = (n: number) => describeQty(item, n, lang);
  const ok = qty > 0 && qty <= has + 1e-6;
  const send = async (moved: boolean) => {
    setBusy(true);
    setError('');
    try {
      const t = await http.post<Transfer>('/admin/transfers', { from: from.id, to, lines: [{ itemId: item.id, qty }], moved, requestId });
      onDone(
        t.direct
          ? name(from.id) + ' −' + say(qty) + ' · ' + name(to) + ' +' + say(qty)
          : bi('Request sent to ', 'ಬೇಡಿಕೆ ಕಳುಹಿಸಲಾಗಿದೆ: ') + name(from.id) + ' · ' + bi('transfer', 'ಸಾಗಣೆ') + ' #' + t.no + bi('. Stock changes when it is sent.', '. ಕಳುಹಿಸಿದಾಗ ಸ್ಟಾಕ್ ಬದಲಾಗುತ್ತದೆ.'),
      );
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="bring" data-tour="item-bring-form">
      {error && <div className="msg err">{error}</div>}
      <div className="bar mb-0">
        <b>{bi('Bring', 'ತನ್ನಿ')}</b>
        <QtyInput key={to} item={item} base={qty} max={has} onChange={setQty} />
        <span>
          <b>{name(from.id)}</b> →
        </span>
        <Select
          value={to}
          onChange={(id) => {
            setTo(id);
            setQty(suggest(id));
          }}
          className="w-auto"
          aria-label={bi('To which place', 'ಯಾವ ಸ್ಥಳಕ್ಕೆ')}
          options={locs.filter((l) => l.id !== from.id).map((l) => ({ value: l.id, label: pickName(l.name, l.nameKn, lang) }))}
        />
      </div>
      {ok && (
        <div className="muted bring-after">
          {name(from.id)}: {say(qtyAt(from.id))} → <b>{say(qtyAt(from.id) - qty)}</b> · {name(to)}: {say(qtyAt(to))} → <b>{say(qtyAt(to) + qty)}</b>
        </div>
      )}
      <div className="bar mb-0">
        <button type="button" className="btn primary" data-tour="item-bring-now" disabled={busy || !ok} onClick={() => send(true)}>
          {bi('Move now', 'ಈಗಲೇ ಸಾಗಿಸಿ')}
        </button>
        <button type="button" className="btn" disabled={busy || !ok} onClick={() => send(false)}>
          {bi('Send request', 'ಬೇಡಿಕೆ ಕಳುಹಿಸಿ')}
        </button>
        <button type="button" className="btn ghost" onClick={onClose}>
          {bi('Cancel', 'ರದ್ದು')}
        </button>
      </div>
      <span className="muted">
        {bi(
          '“Move now” when it is being carried now. “Send request” asks a worker: it waits in Worker screens → Godown.',
          'ಈಗಲೇ ತರುತ್ತಿದ್ದರೆ “ಈಗಲೇ ಸಾಗಿಸಿ”. “ಬೇಡಿಕೆ ಕಳುಹಿಸಿ” ಕೆಲಸಗಾರರನ್ನು ಕೇಳುತ್ತದೆ: ಕೆಲಸಗಾರರ ಪರದೆ → ಗೋದಾಮು.',
        )}
      </span>
    </div>
  );
}
