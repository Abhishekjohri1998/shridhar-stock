import { useEffect, useRef, useState } from 'react';
import { formatRate, formatRupees, itemMatches, orderedUnits, pickName, priceFor, searchKey, sellUnitOf, type Ink, type Item, type MirrorLine } from '@stock/core';
import { http } from '../../lib/api';
import { useLive } from '../../lib/live';
import { itemName, useCatalog } from '../../lib/catalog';
import { useLoad, useSession } from '../../lib/session';
import { Empty, InkView, Loading, useBi, when, Select } from '../../components/ui';

/** A line as the list sends it: without its handwriting, which comes after from /admin/bills/ink. */
type ListLine = MirrorLine & { hasInk?: boolean };

interface Pending {
  billNo: number;
  at: string;
  customer: string;
  line: ListLine;
}

/** Bills per page of the list, and per request for their handwriting. */
const PAGE = 20;
const INK_BATCH = 5;

/** Handwriting of one line: its first row, and any rows written under it. */
type LineInk = { ink: Ink; moreInk?: Ink[] };

/** Newest first unless the admin chose otherwise here before. */
const ORDER_KEY = 'stock.confirm.order';
function savedNewest(): boolean {
  try {
    return localStorage.getItem(ORDER_KEY) !== 'old';
  } catch {
    return true;
  }
}

const billsIn = (list: Pending[]) => new Set(list.map((p) => p.billNo)).size;

/** One bill's lines waiting for a person, in bill order. */
interface BillGroup {
  billNo: number;
  at: string;
  customer: string;
  lines: ListLine[];
}

/** What the admin has chosen for a line so far: filled in from the reading, changed by a tap. */
interface Answer {
  itemId: string;
  unit: string;
  qty: string;
}

const ready = (a: Answer | undefined, items: Map<string, Item>) => !!a && !!items.get(a.itemId)?.units.some((u) => u.code === a.unit) && Number(a.qty) > 0;

function firstAnswer(line: MirrorLine, items: Map<string, Item>): Answer {
  const r = line.reading;
  const item = r?.itemId ? items.get(r.itemId) : undefined;
  return { itemId: item ? item.id : '', unit: r?.unit ?? item?.units[0]?.code ?? '', qty: String(r?.qty ?? line.qty) };
}

/**
 * Handwritten or unmatched bill lines, grouped under their bill: the writing as it was written,
 * any old reading kept from before, and one tap to say it was right, or one tap for the whole bill when
 * every line already has its item, unit and quantity. Every answer is remembered as a name for
 * the item, so the same writing is read on its own next time.
 */
export function ConfirmPage() {
  const bi = useBi();
  const [version, setVersion] = useState(0);
  const { items } = useCatalog(version);
  const live = useLive('bills');
  // Bills the list has shown so far: a reload after a change fetches as many again, from the start.
  const want = useRef(PAGE);
  const [newest, setNewestState] = useState(savedNewest);
  const setNewest = (v: boolean) => {
    try {
      localStorage.setItem(ORDER_KEY, v ? 'new' : 'old');
    } catch {
      /* remembered only for this visit */
    }
    if (v !== newest) want.current = PAGE;
    setNewestState(v);
  };
  const order = newest ? 'new' : 'old';
  const { value, error } = useLoad(() => http.get<Pending[]>('/admin/confirm?order=' + order + '&limit=' + Math.min(100, want.current)), [version, live, order], 'confirm.' + order);
  const { value: waiting } = useLoad(() => http.get<{ bills: number; lines: number }>('/admin/confirm/count'), [version, live], 'confirm.count');
  // Pages added by "Load more", after the first reply; dropped when the list reloads.
  const [more, setMore] = useState<Pending[]>([]);
  const [moreDone, setMoreDone] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  useEffect(() => {
    setMore([]);
    setMoreDone(false);
  }, [value]);
  // The handwriting, by bill then line, fetched a few bills at a time once the list is up.
  const [inks, setInks] = useState<Record<number, Record<number, LineInk>>>({});
  const asked = useRef(new Set<number>());
  const [note, setNote] = useState('');
  const [q, setQ] = useState('');
  // The bill just removed, offered back for a few seconds.
  const [removed, setRemoved] = useState<number | null>(null);
  // Bills removed here, hidden at once rather than after the list reloads.
  const [gone, setGone] = useState<Set<number>>(() => new Set());
  useEffect(() => {
    if (removed === null) return;
    const t = setTimeout(() => setRemoved(null), 8_000);
    return () => clearTimeout(t);
  }, [removed]);

  const all = value ? [...value, ...more] : [];
  const hasMore = !!value && !moreDone && (more.length > 0 || billsIn(value) >= Math.min(100, want.current));
  const groups: BillGroup[] = [];
  for (const p of all) {
    if (gone.has(p.billNo)) continue;
    const ink = inks[p.billNo]?.[p.line.i];
    const line = ink ? { ...p.line, ink: ink.ink, ...(ink.moreInk?.length ? { moreInk: ink.moreInk } : {}) } : p.line;
    const g = groups[groups.length - 1];
    if (g && g.billNo === p.billNo) g.lines.push(line);
    else groups.push({ billNo: p.billNo, at: p.at, customer: p.customer, lines: [line] });
  }
  const shown = (() => {
    // "Ningappa", "#75" or "75": a customer, or a bill number.
    const text = q.trim().replace(/^#/, '');
    return groups
      .filter((g) => !text || String(g.billNo) === text || searchKey(g.customer).includes(searchKey(text)) || g.lines.some((l) => searchKey(l.name || l.reading?.readText || '').includes(searchKey(text))))
      .sort((a, b) => (newest ? b.billNo - a.billNo : a.billNo - b.billNo));
  })();
  // Shown bills with writing not yet asked for, in the order they appear.
  const needInk = shown.filter((g) => !asked.current.has(g.billNo) && g.lines.some((l) => l.hasInk && !l.ink)).map((g) => g.billNo);
  const needKey = needInk.join();
  useEffect(() => {
    if (!needInk.length) return;
    let stop = false;
    void (async () => {
      for (let k = 0; k < needInk.length && !stop; k += INK_BATCH) {
        const nos = needInk.slice(k, k + INK_BATCH);
        nos.forEach((n) => asked.current.add(n));
        try {
          const got = await http.get<Record<string, Record<string, LineInk>>>('/admin/bills/ink?nos=' + nos.join(','));
          setInks((x) => {
            const out = { ...x };
            for (const n of nos) out[n] = Object.fromEntries(Object.entries(got[n] ?? {}).map(([i, ink]) => [Number(i), ink]));
            return out;
          });
        } catch {
          // Asked again on the next render that still needs them.
          nos.forEach((n) => asked.current.delete(n));
          return;
        }
      }
    })();
    return () => {
      stop = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [needKey]);

  if (error) return <div className="msg err">{error}</div>;
  if (!value) return <Loading />;
  const loadMore = async () => {
    const last = all[all.length - 1]?.billNo ?? 0;
    setLoadingMore(true);
    try {
      const page = await http.get<Pending[]>('/admin/confirm?order=' + order + '&limit=' + PAGE + '&after=' + last);
      setMore((m) => [...m, ...page]);
      if (billsIn(page) < PAGE) setMoreDone(true);
      want.current = billsIn(all) + billsIn(page);
    } catch (e) {
      setNote((e as Error).message);
    } finally {
      setLoadingMore(false);
    }
  };
  const done = (msg: string) => {
    setNote(msg);
    setVersion((v) => v + 1);
  };
  const remove = async (billNo: number) => {
    if (!confirm(bi('Remove bill #', 'ಬಿಲ್ #') + billNo + bi(' from this list? No stock moves. The bill stays in Bills.', ' ಈ ಪಟ್ಟಿಯಿಂದ ತೆಗೆಯಬೇಕೆ? ಸ್ಟಾಕ್ ಬದಲಾಗುವುದಿಲ್ಲ. ಬಿಲ್ ಬಿಲ್‌ಗಳಲ್ಲಿ ಉಳಿಯುತ್ತದೆ.'))) return;
    try {
      await http.post('/admin/confirm/' + billNo + '/dismiss', {});
      setGone((s) => new Set(s).add(billNo));
      setRemoved(billNo);
      done('');
    } catch (e) {
      done((e as Error).message);
    }
  };
  const undo = async (billNo: number) => {
    setRemoved(null);
    try {
      await http.post('/admin/confirm/' + billNo + '/undismiss', {});
      setGone((s) => {
        const n = new Set(s);
        n.delete(billNo);
        return n;
      });
      done(bi('Bill #', 'ಬಿಲ್ #') + billNo + bi(' is back.', ' ಮತ್ತೆ ಬಂದಿದೆ.'));
    } catch (e) {
      done((e as Error).message);
    }
  };
  return (
    <>
      <h1 className="title">{bi('Bill lines to digitise', 'ಡಿಜಿಟೈಸ್ ಮಾಡಬೇಕಾದ ಬಿಲ್ ಸಾಲುಗಳು')}</h1>
      <p className="muted">
        {bi(
          'Handwritten lines, and typed names that match no item, bill by bill. Pick the item: the stock goes down and the name is remembered for next time.',
          'ಕೈಬರಹದ ಸಾಲುಗಳು, ಮತ್ತು ಯಾವ ಸಾಮಾನಿಗೂ ಹೊಂದದ ಹೆಸರುಗಳು, ಬಿಲ್ ಪ್ರಕಾರ. ಸಾಮಾನು ಆರಿಸಿ: ಸ್ಟಾಕ್ ಕಡಿಮೆಯಾಗುತ್ತದೆ ಮತ್ತು ಹೆಸರು ಮುಂದಿನ ಸಲಕ್ಕೆ ನೆನಪಿರುತ್ತದೆ.',
        )}
      </p>
      {waiting && waiting.bills > 0 && (
        <p className="muted" role="status">
          <b>{waiting.bills}</b> {waiting.bills === 1 ? bi('bill waiting', 'ಬಿಲ್ ಕಾಯುತ್ತಿದೆ') : bi('bills waiting', 'ಬಿಲ್‌ಗಳು ಕಾಯುತ್ತಿವೆ')}
        </p>
      )}
      {groups.length > 0 && (
        <div className="bar">
          <input className="grow" data-tour="confirm-find" placeholder={bi('Customer or bill number: Ningappa, #75', 'ಗ್ರಾಹಕ ಅಥವಾ ಬಿಲ್ ಸಂಖ್ಯೆ: ನಿಂಗಪ್ಪ, #75')} value={q} onChange={(e) => setQ(e.target.value)} />
          <div className="chips" data-tour="confirm-sort">
            <button className={'chip ' + (!newest ? 'on' : '')} onClick={() => setNewest(false)}>
              {bi('Oldest first', 'ಹಳೆಯದು ಮೊದಲು')}
            </button>
            <button className={'chip ' + (newest ? 'on' : '')} onClick={() => setNewest(true)}>
              {bi('Newest first', 'ಹೊಸದು ಮೊದಲು')}
            </button>
          </div>
        </div>
      )}
      {note && <div className="msg ok">{note}</div>}
      {groups.length === 0 && (
        <Empty tour="confirm-bill">
          {bi('All caught up. Handwritten or unknown bill lines will wait here for you.', 'ಎಲ್ಲಾ ಮುಗಿದಿದೆ. ಕೈಬರಹದ ಅಥವಾ ಗೊತ್ತಿಲ್ಲದ ಬಿಲ್ ಸಾಲುಗಳು ಇಲ್ಲಿ ಕಾಯುತ್ತವೆ.')}
        </Empty>
      )}
      {groups.length > 0 && shown.length === 0 && <Empty>{bi('No bill matches.', 'ಯಾವ ಬಿಲ್ಲೂ ಹೊಂದುತ್ತಿಲ್ಲ.')}</Empty>}
      {shown.map((g) => (
        <BillCard key={g.billNo + ':' + g.lines.map((l) => l.i).join()} g={g} items={items} onDone={done} onRemove={() => remove(g.billNo)} />
      ))}
      {hasMore && (
        <div className="bar mt-10">
          <button className="btn" disabled={loadingMore} onClick={loadMore}>
            {bi('Load more bills', 'ಇನ್ನಷ್ಟು ಬಿಲ್‌ಗಳು')}
          </button>
        </div>
      )}
      {removed !== null && (
        <div className="toast" role="status">
          <span className="grow">
            {bi('Bill #', 'ಬಿಲ್ #')}
            {removed} {bi('removed from To digitise', 'ಡಿಜಿಟೈಸ್ ಪಟ್ಟಿಯಿಂದ ತೆಗೆಯಲಾಗಿದೆ')}
          </span>
          <button className="btn" onClick={() => undo(removed)}>
            {bi('Undo', 'ರದ್ದು ಮಾಡಿ')}
          </button>
        </div>
      )}
    </>
  );
}

function BillCard({ g, items, onDone, onRemove }: { g: BillGroup; items: Map<string, Item>; onDone: (msg: string) => void; onRemove: () => void }) {
  const bi = useBi();
  const { lang } = useSession();
  const [open, setOpen] = useState(true);
  const [answers, setAnswers] = useState<Record<number, Answer>>({});
  const [failed, setFailed] = useState<Record<number, string>>({});
  const [busy, setBusy] = useState(false);
  // Until the catalogue has loaded, a line's answer is worked out from its reading each time.
  const answer = (l: MirrorLine) => answers[l.i] ?? firstAnswer(l, items);
  const filled = g.lines.filter((l) => ready(answer(l), items));
  const blank = g.lines.length - filled.length;

  const confirmAll = async () => {
    setBusy(true);
    setFailed({});
    try {
      const r = await http.post<{ done: { i: number }[]; failed: { i: number; error: string }[] }>('/admin/confirm/bill', {
        billNo: g.billNo,
        lines: filled.map((l) => {
          const a = answer(l);
          return { i: l.i, itemId: a.itemId, unit: a.unit, qty: Number(a.qty) };
        }),
      });
      setFailed(Object.fromEntries(r.failed.map((f) => [f.i, f.error])));
      onDone(
        bi('Bill ', 'ಬಿಲ್ ') +
          '#' +
          g.billNo +
          ': ' +
          r.done.length +
          (r.done.length === 1 ? bi(' line digitised', ' ಸಾಲು ಡಿಜಿಟೈಸ್ ಆಗಿದೆ') : bi(' lines digitised', ' ಸಾಲುಗಳು ಡಿಜಿಟೈಸ್ ಆಗಿವೆ')) +
          (blank ? ' · ' + blank + bi(' still need you', ' ಇನ್ನೂ ನಿಮ್ಮ ಗಮನ ಬೇಕು') : '') +
          (r.failed.length ? ' · ' + r.failed.length + bi(' could not be done', ' ಆಗಲಿಲ್ಲ') : ''),
      );
    } catch (e) {
      onDone((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="card bill-group" data-tour="confirm-bill">
      <div className="bar between mb-0">
        <button type="button" className="bill-head" data-tour="confirm-open" aria-expanded={open} onClick={() => setOpen(!open)}>
          <span className="name">
            {bi('Bill', 'ಬಿಲ್')} #{g.billNo} · {g.customer || bi('walk-in', 'ಗ್ರಾಹಕ')}
          </span>
          <span className="muted">
            {' '}
            · {when(g.at, lang)} · {g.lines.length} {g.lines.length === 1 ? bi('line to digitise', 'ಸಾಲು ಡಿಜಿಟೈಸ್ ಮಾಡಬೇಕು') : bi('lines to digitise', 'ಸಾಲುಗಳು ಡಿಜಿಟೈಸ್ ಮಾಡಬೇಕು')}
          </span>
        </button>
        <button className="btn primary" data-tour="confirm-all" disabled={busy || filled.length === 0} onClick={confirmAll}>
          ✓ {bi('Digitise all on this bill', 'ಈ ಬಿಲ್‌ನ ಎಲ್ಲಾ ಡಿಜಿಟೈಸ್ ಮಾಡಿ')}
          {blank > 0 && filled.length > 0 && ' (' + filled.length + ')'}
        </button>
        <button className="btn" data-tour="confirm-remove" disabled={busy} onClick={onRemove}>
          {bi('Remove', 'ತೆಗೆಯಿರಿ')}
        </button>
      </div>
      {blank > 0 && open && (
        <p className="muted mt-6 mb-0">
          {blank} {bi('marked lines still need an item, unit or quantity, and are left for you.', 'ಗುರುತಿಸಿದ ಸಾಲುಗಳಿಗೆ ಇನ್ನೂ ಸಾಮಾನು, ಘಟಕ ಅಥವಾ ಪ್ರಮಾಣ ಬೇಕು.')}
        </p>
      )}
      {open &&
        g.lines.map((l) => (
          <ConfirmLine
            key={l.i}
            billNo={g.billNo}
            line={l}
            items={items}
            answer={answer(l)}
            blank={!ready(answer(l), items)}
            failed={failed[l.i]}
            onAnswer={(a) => setAnswers((x) => ({ ...x, [l.i]: a }))}
            onDone={onDone}
          />
        ))}
    </div>
  );
}

/** The item's own price in the unit it is sold in, for a chip: "₹55/kg". Empty when it has none. */
function priceTag(item: Item | undefined, lang: string): string {
  if (!item) return '';
  try {
    const u = sellUnitOf(item);
    return formatRate(u.price) + '/' + ((lang === 'kn' && u.labelKn) || u.label || u.code);
  } catch {
    return '';
  }
}

/** What the picked item, unit and quantity come to at the shop's price; null when it cannot be worked out. */
function pickedPrice(item: Item | undefined, unit: string, qty: string): { rate: number; amount: number } | null {
  const n = Number(qty);
  if (!item || !unit || !(n > 0)) return null;
  try {
    const p = priceFor(item, unit, n);
    return { rate: p.rate, amount: p.amount };
  } catch {
    return null;
  }
}

function why(line: ListLine, item: Item | undefined, bi: (en: string, kn: string) => string): string {
  if (!line.ink && !line.hasInk) return bi('Typed name matches no item', 'ಟೈಪ್ ಮಾಡಿದ ಹೆಸರು ಯಾವ ಸಾಮಾನಿಗೂ ಹೊಂದುತ್ತಿಲ್ಲ');
  if (!line.reading) return bi('Written by hand: pick the item', 'ಕೈಯಲ್ಲಿ ಬರೆದದ್ದು: ಸಾಮಾನು ಆರಿಸಿ');
  if (item && line.reading.unit) {
    try {
      const p = priceFor(item, line.reading.unit, line.qty);
      if (Math.abs(line.rate - p.rate) > p.rate * 0.15) {
        return bi('Price does not fit: billed ', 'ಬೆಲೆ ಹೊಂದುತ್ತಿಲ್ಲ: ಬಿಲ್ ') + formatRate(line.rate) + bi(', usually ', ', ಸಾಮಾನ್ಯವಾಗಿ ') + formatRate(p.rate);
      }
    } catch {
      /* unit not on item */
    }
  }
  if (line.reading.confidence < 0.85) return bi('Old reading, only ', 'ಹಳೆಯ ಓದು, ಕೇವಲ ') + Math.round(line.reading.confidence * 100) + bi('% sure', '% ಖಚಿತ');
  return bi('Needs a look', 'ಒಮ್ಮೆ ನೋಡಿ');
}

/**
 * One line digitised where it was found (2026-12-13): Bills -> a line's "To digitise" opens this
 * under it, the same box the Digitise tab shows, its answer kept here.
 */
export function DigitiseOne({ billNo, line, items, onDone }: { billNo: number; line: ListLine; items: Map<string, Item>; onDone: (msg: string) => void }) {
  const [answer, setAnswer] = useState<Answer | null>(null);
  const a = answer ?? firstAnswer(line, items);
  return <ConfirmLine billNo={billNo} line={line} items={items} answer={a} blank={!ready(a, items)} onAnswer={setAnswer} onDone={onDone} />;
}

function ConfirmLine({
  billNo,
  line,
  items,
  answer,
  blank,
  failed,
  onAnswer,
  onDone,
}: {
  billNo: number;
  line: ListLine;
  items: Map<string, Item>;
  answer: Answer;
  blank: boolean;
  failed?: string;
  onAnswer: (a: Answer) => void;
  onDone: (msg: string) => void;
}) {
  const bi = useBi();
  const { lang } = useSession();
  const r = line.reading;
  const item = items.get(answer.itemId);
  const [q, setQ] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const choices = [r?.itemId, ...(r?.alternatives ?? []).map((a) => a.itemId)].filter((x): x is string => !!x && items.has(x));
  const conf = (id: string) => (id === r?.itemId ? r.confidence : r?.alternatives.find((a) => a.itemId === id)?.confidence ?? 0);
  const found = q.trim() ? [...items.values()].filter((i) => i.active && itemMatches(i, q)).slice(0, 6) : [];

  const pick = (id: string) => {
    const it = items.get(id);
    onAnswer({ ...answer, itemId: id, unit: it && !it.units.some((u) => u.code === answer.unit) ? it.units[0]!.code : answer.unit });
    setQ('');
  };

  const send = async (notItem: boolean) => {
    setBusy(true);
    setError('');
    try {
      const out = await http.post<{ learnt?: string }>(
        '/admin/confirm',
        notItem ? { billNo, i: line.i, notItem: true } : { billNo, i: line.i, itemId: answer.itemId, unit: answer.unit, qty: Number(answer.qty) },
      );
      onDone(
        notItem
          ? bi('Marked as not stock.', 'ಸ್ಟಾಕ್ ಅಲ್ಲ ಎಂದು ಗುರುತಿಸಲಾಗಿದೆ.')
          : bi('Shop: ', 'ಅಂಗಡಿ: ') +
              itemName(items, answer.itemId, lang) +
              ' −' +
              answer.qty +
              ' ' +
              answer.unit +
              ' · ' +
              bi('bill #', 'ಬಿಲ್ #') +
              billNo +
              (out.learnt ? bi('. Learnt the name “', '. ಹೊಸ ಹೆಸರು ಕಲಿತಿದೆ “') + out.learnt + '”' : ''),
      );
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  return (
    <div className={'confirm-line' + (blank ? ' blank' : '')}>
      <div className="bar between">
        <span className="muted">
          {bi('line', 'ಸಾಲು')} {line.i + 1}
        </span>
        <span className="pill warn">{blank ? bi('Needs you', 'ನಿಮ್ಮ ಗಮನ ಬೇಕು') : why(line, items.get(r?.itemId ?? ''), bi)}</span>
      </div>
      <div className="confirm-ink" data-tour="confirm-written">
        {line.ink ? (
          <div>
            <InkView ink={line.ink} height={64} />
            {line.moreInk?.map((m, k) => (
              <div key={k}>
                <InkView ink={m} height={64} />
              </div>
            ))}
          </div>
        ) : line.hasInk ? (
          <div className="sk sk-line" style={{ height: 64 }} role="status" aria-busy="true" />
        ) : (
          <span className="typed">{line.name}</span>
        )}
        <span className="num confirm-price">
          {line.qty} × {formatRate(line.rate)} = <b>{formatRupees(line.amount)}</b>
        </span>
      </div>
      {r && (
        <p>
          {bi('Read as', 'ಓದಿದ್ದು')}: <b>“{r.readText}”</b>
        </p>
      )}
      {(error || failed) && <div className="msg err">{error || failed}</div>}
      {choices.length > 0 && (
        <div className="chips">
          {choices.map((id) => (
            <button key={id} className={'chip ' + (id === answer.itemId ? 'on' : '')} onClick={() => pick(id)}>
              {itemName(items, id, lang)} {priceTag(items.get(id), lang) && <span className="num">{priceTag(items.get(id), lang)}</span>}{' '}
              <span className="muted">{Math.round(conf(id) * 100)}%</span>
            </button>
          ))}
        </div>
      )}
      <div className="bar">
        <input className="grow" data-tour="confirm-search" placeholder={bi('Search the item…', 'ಅಥವಾ ಬೇರೆ ಸಾಮಾನು ಹುಡುಕಿ…')} value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      {found.length > 0 && (
        <div className="chips mt-6">
          {found.map((i) => (
            <button key={i.id} className="chip" onClick={() => pick(i.id)}>
              {pickName(i.nameEn, i.nameKn, lang)} {priceTag(i, lang) && <span className="muted num">{priceTag(i, lang)}</span>}
            </button>
          ))}
        </div>
      )}
      {item && (
        <div className="bar mt-10">
          <b className="grow">{pickName(item.nameEn, item.nameKn, lang)}</b>
          <Select
            value={answer.unit}
            onChange={(unit) => onAnswer({ ...answer, unit })}
            className="w-auto"
            aria-label={bi('Unit', 'ಘಟಕ')}
            options={orderedUnits(item).map((u) => ({ value: u.code, label: (lang === 'kn' && u.labelKn) || u.label }))}
          />
          <input inputMode="decimal" value={answer.qty} onChange={(e) => onAnswer({ ...answer, qty: e.target.value })} className="in-qty" aria-label={bi('Quantity', 'ಪ್ರಮಾಣ')} />
        </div>
      )}
      {item && (() => {
        // The shop's own price for what was picked, beside what the bill charged, so a wrong
        // item or unit shows itself before it is digitised.
        const pp = pickedPrice(item, answer.unit, answer.qty);
        if (!pp) return null;
        const off = Math.abs(pp.amount - line.amount) > Math.max(1, line.amount * 0.15);
        return (
          <p className={'num mt-6 ' + (off ? 'confirm-price-off' : 'muted')}>
            {bi('Shop price', 'ಅಂಗಡಿ ಬೆಲೆ')}: {answer.qty} × {formatRate(pp.rate)} = <b>{formatRupees(pp.amount)}</b>
            {' · '}
            {bi('billed', 'ಬಿಲ್')} {formatRupees(line.amount)}
            {off ? ' · ' + bi('does not fit, check the item or unit', 'ಹೊಂದುತ್ತಿಲ್ಲ, ಸಾಮಾನು ಅಥವಾ ಘಟಕ ನೋಡಿ') : ''}
          </p>
        );
      })()}
      <div className="bar mt-10">
        <button className="btn" data-tour="confirm-line-ok" disabled={busy || blank} onClick={() => send(false)}>
          ✓ {bi('Digitise', 'ಡಿಜಿಟೈಸ್ ಮಾಡಿ')}
        </button>
        <button className="btn" data-tour="confirm-not-stock" disabled={busy} onClick={() => send(true)}>
          {bi('Not stock (service, note)', 'ಸ್ಟಾಕ್ ಅಲ್ಲ (ಸೇವೆ, ಟಿಪ್ಪಣಿ)')}
        </button>
      </div>
    </div>
  );
}
