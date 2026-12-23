import { Fragment, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  formatRupees,
  pickName,
  type BillMirror,
  type Delivery,
  type Ink,
  type OrderRequest,
  type PurchaseOrder,
  type Refill,
  type Supplier,
  type Transfer,
} from '@stock/core';
import { http } from '../../lib/api';
import { useLive } from '../../lib/live';
import { itemName, placeName, qtyText, useCatalog } from '../../lib/catalog';
import { useLoad, useSession } from '../../lib/session';
import { statusWord } from '../../lib/words';
import { Empty, InkView, Loading, Money, Status, useBi, when, Table } from '../../components/ui';
import { MoreRows, usePages } from '../../components/More';
import { PinPicker } from '../../components/PinPicker';
import { BackupCard } from './Backup';
import { inApp, tellApp } from '../../lib/inApp';
import { DigitiseOne } from './Confirm';

// ---------------------------------------------------------------- bills from billing

export function BillsPage() {
  const bi = useBi();
  const { lang, me } = useSession();
  const { items } = useCatalog();
  const live = useLive('bills');
  // Bumped once a line is digitised here, so its state comes back from the server.
  const [ver, setVer] = useState(0);
  // Twenty bills at a time (2026-12-23): the next ones come as the end is reached.
  const pages = usePages('bills', 20);
  const { value: got, error } = useLoad(() => http.get<(BillMirror & { rounded: number; roundOff: number })[]>('/admin/bills?limit=' + pages.ask), [live, ver, pages.shown], 'bills.' + pages.shown);
  const value = got && pages.cut(got);
  /** The line being digitised in place ("351:3"), and what the last one did. */
  const [digitising, setDigitising] = useState<string | null>(null);
  const [done, setDone] = useState('');
  // The list comes without handwriting, so it shows at once; the written lines follow.
  const [inks, setInks] = useState<Record<string, Record<string, { ink: Ink; moreInk?: Ink[] }>>>({});
  /** Whose writing is here or on its way ("351:1", with its revision): it is asked for once. */
  const asked = useRef(new Set<string>());
  useEffect(() => {
    const keyOf = (b: BillMirror) => b.no + ':' + (b.rev ?? 1);
    const want = (got ?? []).filter((b) => (b.hasInk || b.lines.some((l) => l.inked)) && !asked.current.has(keyOf(b)));
    if (!want.length) return;
    for (const b of want) asked.current.add(keyOf(b));
    for (let i = 0; i < want.length; i += 20) {
      const some = want.slice(i, i + 20);
      http
        .get<Record<string, Record<string, { ink: Ink; moreInk?: Ink[] }>>>('/admin/bills/ink?nos=' + some.map((b) => b.no).join(','))
        .then((r) => setInks((was) => ({ ...was, ...r })))
        .catch(() => some.forEach((b) => asked.current.delete(keyOf(b))));
    }
  }, [got]);
  if (error) return <div className="msg err">{error}</div>;
  if (!value) return <Loading />;
  return (
    <>
      <h1 className="title">{bi('Bills from billing', 'ಬಿಲ್ಲಿಂಗ್‌ನಿಂದ ಬಂದ ಬಿಲ್‌ಗಳು')}</h1>
      <p className="muted" data-tour="bills-intro">{bi('Read from the billing app. Each line shows how it moved stock.', 'ಬಿಲ್ಲಿಂಗ್ ಆ್ಯಪ್‌ನಿಂದ ಓದಲಾಗಿದೆ. ಪ್ರತಿ ಸಾಲು ಸ್ಟಾಕ್ ಹೇಗೆ ಬದಲಾಯಿತು ಎಂದು ತೋರಿಸುತ್ತದೆ.')}</p>
      {done && <div className="msg ok">{done}</div>}
      {value.length === 0 && (
        <Empty tour="bills-card">
          {bi('No bills yet. Bills made in the billing app show here by themselves.', 'ಇನ್ನೂ ಬಿಲ್‌ಗಳಿಲ್ಲ. ಬಿಲ್ಲಿಂಗ್ ಆ್ಯಪ್‌ನಲ್ಲಿ ಮಾಡಿದ ಬಿಲ್‌ಗಳು ಇಲ್ಲಿ ತಾನಾಗಿ ಬರುತ್ತವೆ.')}
        </Empty>
      )}
      {value.map((b) => (
        <div className="card" key={b.no} data-tour="bills-card">
          <div className="bar between">
            <span className="name">
              #{b.no} · {b.customer?.name ?? bi('walk-in', 'ಗ್ರಾಹಕ')}
            </span>
            <span className="muted">
              {when(b.at, lang)} · <span data-tour="bills-total"><Money v={b.rounded} /></span>
              {b.balance > 0 && <span className="pill warn"> {bi('due', 'ಬಾಕಿ')} {formatRupees(b.balance)}</span>}
            </span>
          </div>
          {!b.cancelled && (
            <div className="bar">
              <Link className="btn" to={'/admin/deliveries?bill=' + b.no} data-tour="bills-deliver">
                🏠 {bi('Deliver', 'ಡೆಲಿವರಿ')}
              </Link>
            </div>
          )}
          <Table className="list plain">
            <tbody>
              {b.lines.map((l) => (
                <Fragment key={l.i}>
                <tr>
                  <td className="col-tick muted">
                    {l.i + 1}
                  </td>
                  <td>
                    {(() => {
                      const got = inks[b.no]?.[l.i];
                      const ink = l.ink ?? got?.ink;
                      const more = l.moreInk ?? got?.moreInk ?? [];
                      if (ink)
                        return (
                          <div>
                            <InkView ink={ink} height={30} />
                            {more.map((m, k) => (
                              <div key={k}>
                                <InkView ink={m} height={30} />
                              </div>
                            ))}
                          </div>
                        );
                      if (l.inked) return <span className="muted">✍ {bi('handwritten', 'ಕೈಬರಹ')}</span>;
                      return l.name;
                    })()}
                    {l.itemId && (
                      <div className="muted">
                        → {itemName(items, l.itemId, lang)}
                        {l.baseQty != null && ' · ' + qtyText(items, l.itemId, l.baseQty, lang)}
                      </div>
                    )}
                  </td>
                  <td className="num">{formatRupees(l.amount)}</td>
                  <td className="col-mid" data-tour="bills-state">
                    {/* To digitise: a tap opens that line's digitise box right here (2026-12-13). */}
                    {l.state === 'to-confirm' && !b.cancelled ? (
                      <button
                        type="button"
                        className="link-btn"
                        aria-expanded={digitising === b.no + ':' + l.i}
                        onClick={() => setDigitising(digitising === b.no + ':' + l.i ? null : b.no + ':' + l.i)}
                        data-testid="digitise-here"
                      >
                        <Status s={l.state} label={statusWord(l.state, lang, true)} /> ›
                      </button>
                    ) : (
                      <Status s={l.state} label={statusWord(l.state, lang, true)} />
                    )}
                    {l.reading && l.state === 'read-auto' && <span className="muted"> {Math.round(l.reading.confidence * 100)}%</span>}
                  </td>
                </tr>
                {digitising === b.no + ':' + l.i && (
                  <tr>
                    <td colSpan={4}>
                      <DigitiseOne
                        billNo={b.no}
                        line={{
                          ...l,
                          ...(l.ink ?? inks[b.no]?.[l.i]?.ink ? { ink: l.ink ?? inks[b.no]?.[l.i]?.ink } : {}),
                          ...(l.moreInk ?? inks[b.no]?.[l.i]?.moreInk ? { moreInk: l.moreInk ?? inks[b.no]?.[l.i]?.moreInk } : {}),
                          hasInk: !!l.inked,
                        }}
                        items={items}
                        onDone={(msg) => {
                          setDone(msg);
                          setDigitising(null);
                          setVer((n) => n + 1);
                        }}
                      />
                    </td>
                  </tr>
                )}
                </Fragment>
              ))}
            </tbody>
          </Table>
        </div>
      ))}
      <MoreRows {...pages.more(got ?? [])} />
    </>
  );
}

// ---------------------------------------------------------------- settings: the links

export function SettingsPage() {
  const bi = useBi();
  const { lang } = useSession();
  const [version, setVersion] = useState(0);
  const [syncMsg, setSyncMsg] = useState('');
  const { value: settings } = useLoad(() => http.get<{ bikeMaxItems: number; bikeMaxAmount: number; shopLat?: number; shopLng?: number; shopPhone?: string }>('/admin/settings'), [version]);
  const saveSettings = async (patch: Record<string, number | string>) => {
    try {
      await http.put('/admin/settings', patch);
    } catch (e) {
      setSyncMsg((e as Error).message);
    }
    setVersion((v) => v + 1);
  };
  const { value } = useLoad(
    () =>
      http.get<{
        link: { ok: boolean; message?: string; lastBillNo?: number; at?: string; lastOkAt?: string } | null;
      }>('/admin/home'),
    [version],
  );
  const syncNow = async () => {
    setSyncMsg('');
    try {
      const r = await http.post<{ newBills: number; posted: number; reversed: number; toConfirm: number }>('/admin/link/sync', {});
      setSyncMsg(
        bi('Read. New bills: ', 'ಓದಲಾಯಿತು. ಹೊಸ ಬಿಲ್: ') + r.newBills + bi(', stock moves: ', ', ಸ್ಟಾಕ್ ಬದಲಾವಣೆ: ') + (r.posted + r.reversed) + bi(', to digitise: ', ', ಡಿಜಿಟೈಸ್ ಮಾಡಬೇಕು: ') + r.toConfirm,
      );
    } catch (e) {
      setSyncMsg((e as Error).message);
    }
    setVersion((v) => v + 1);
  };
  return (
    <>
      <h1 className="title">{bi('Settings', 'ಸೆಟ್ಟಿಂಗ್ಸ್')}</h1>
      <div className="card" data-tour="settings-link">
        <h2 className="subtitle mt-0">{bi('Link to billing', 'ಬಿಲ್ಲಿಂಗ್ ಸಂಪರ್ಕ')}</h2>
        <p>
          {bi('Bills are read from the billing server every 3 seconds while a bill is open, and every 15 seconds when the shop is quiet. Stock never writes to billing.', 'ಬಿಲ್ ತೆರೆದಿರುವಾಗ ಪ್ರತಿ 3 ಸೆಕೆಂಡಿಗೆ, ಅಂಗಡಿ ಶಾಂತವಾಗಿರುವಾಗ ಪ್ರತಿ 15 ಸೆಕೆಂಡಿಗೆ ಬಿಲ್ಲಿಂಗ್ ಸರ್ವರ್‌ನಿಂದ ಬಿಲ್‌ಗಳನ್ನು ಓದಲಾಗುತ್ತದೆ. ಸ್ಟಾಕ್ ಬಿಲ್ಲಿಂಗ್‌ಗೆ ಬರೆಯುವುದಿಲ್ಲ.')}
        </p>
        {value?.link ? (
          <p className={value.link.ok ? '' : 'qty-neg'}>
            {value.link.ok ? '● ' + bi('Working', 'ಸರಿಯಾಗಿದೆ') : '○ ' + bi('Not reachable', 'ಸಿಗುತ್ತಿಲ್ಲ')} · {value.link.message}
            {value.link.lastBillNo ? ' · ' + bi('last bill', 'ಕೊನೆಯ ಬಿಲ್') + ' #' + value.link.lastBillNo : ''}
            {value.link.lastOkAt ? ' · ' + bi('last read', 'ಕೊನೆಯ ಓದು') + ' ' + when(value.link.lastOkAt, lang) : ''}
          </p>
        ) : (
          <p className="muted">{bi('Not set up. On the server, BILLING_URL and BILLING_PIN go in server/.env.', 'ಹೊಂದಿಸಿಲ್ಲ. ಸರ್ವರ್‌ನ server/.env ನಲ್ಲಿ BILLING_URL ಮತ್ತು BILLING_PIN.')}</p>
        )}
        {syncMsg && <div className="msg ok">{syncMsg}</div>}
        <button className="btn" onClick={syncNow} data-tour="settings-sync">
          ↻ {bi('Read bills now', 'ಈಗಲೇ ಬಿಲ್ ಓದಿ')}
        </button>
      </div>
      {settings && <DeliverySettings s={settings} save={saveSettings} />}
      {/* Inside the app, backup, restore and erase cover billing and stock together, in its Settings. */}
      {inApp() ? (
        <div className="card">
          <h2 className="subtitle mt-0">{bi('Backup and restore', 'ಬ್ಯಾಕಪ್ ಮತ್ತು ಮರುಸ್ಥಾಪನೆ')}</h2>
          <p className="muted">{bi('Backup, restore and erase for the whole shop are in Settings of the app.', 'ಇಡೀ ಅಂಗಡಿಯ ಬ್ಯಾಕಪ್, ಮರುಸ್ಥಾಪನೆ ಮತ್ತು ಅಳಿಸುವಿಕೆ ಆ್ಯಪ್‌ನ ಸೆಟ್ಟಿಂಗ್ಸ್‌ನಲ್ಲಿವೆ.')}</p>
          <button className="btn" onClick={() => tellApp({ type: 'open-settings' })}>
            {bi('Open Settings of the app', 'ಆ್ಯಪ್‌ನ ಸೆಟ್ಟಿಂಗ್ಸ್ ತೆರೆಯಿರಿ')}
          </button>
        </div>
      ) : (
        <BackupCard />
      )}
    </>
  );
}

export function useItemsName() {
  const { lang } = useSession();
  return (n: { nameEn: string; nameKn: string }) => pickName(n.nameEn, n.nameKn, lang);
}

// ---------------------------------------------------------------- settings: home deliveries

/** The Bike / 4-wheeler rule and the shop's place on the map. */
function DeliverySettings({ s, save }: { s: { bikeMaxItems: number; bikeMaxAmount: number; shopLat?: number; shopLng?: number; shopPhone?: string }; save: (patch: Record<string, number | string>) => Promise<void> }) {
  const bi = useBi();
  const [phone, setPhone] = useState(s.shopPhone ?? '');
  const [items, setItems] = useState(String(s.bikeMaxItems));
  const [amount, setAmount] = useState(String(s.bikeMaxAmount));
  const [pinOpen, setPinOpen] = useState(false);
  const shop = s.shopLat != null && s.shopLng != null ? { lat: s.shopLat, lng: s.shopLng } : null;
  return (
    <div className="card">
      <h2 className="subtitle mt-0" data-tour="settings-delivery">{bi('Home delivery', 'ಮನೆ ಡೆಲಿವರಿ')}</h2>
      <p>{bi('A delivery is suggested by 🏍 bike when it has at most this many item lines and this amount; otherwise by 🚚 4-wheeler. The admin can switch it with one tap.', 'ಇಷ್ಟು ಸಾಲು ಮತ್ತು ಇಷ್ಟು ಮೊತ್ತದವರೆಗೆ 🏍 ಬೈಕ್; ಹೆಚ್ಚಿದ್ದರೆ 🚚 4 ಚಕ್ರ. ಒಂದು ಒತ್ತಿನಲ್ಲಿ ಬದಲಿಸಬಹುದು.')}</p>
      <div className="grid2">
        <label className="field">
          <span>{bi('Bike: up to item lines', 'ಬೈಕ್: ಸಾಲುಗಳವರೆಗೆ')}</span>
          <input inputMode="numeric" value={items} onChange={(e) => setItems(e.target.value)} />
        </label>
        <label className="field">
          <span>{bi('Bike: up to ₹', 'ಬೈಕ್: ₹ ವರೆಗೆ')}</span>
          <input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
        </label>
      </div>
      <div className="bar">
        <button className="btn" onClick={() => save({ bikeMaxItems: Math.max(0, Math.round(Number(items) || 0)), bikeMaxAmount: Math.max(0, Number(amount) || 0) })}>
          {bi('Save the rule', 'ನಿಯಮ ಉಳಿಸಿ')}
        </button>
        <button className="btn" onClick={() => setPinOpen(!pinOpen)}>
          🏪 {shop ? bi('Move the shop on the map', 'ನಕ್ಷೆಯಲ್ಲಿ ಅಂಗಡಿ ಸರಿಸಿ') : bi('Put the shop on the map', 'ಅಂಗಡಿಯನ್ನು ನಕ್ಷೆಯಲ್ಲಿ ಇಡಿ')}
        </button>
      </div>
      {pinOpen && <PinPicker value={shop} icon="🏪" onChange={(p) => void save({ shopLat: p.lat, shopLng: p.lng })} />}
      <div className="bar">
        <label className="field grow">
          <span>{bi('Shop phone, for customers (on the tracking page)', 'ಗ್ರಾಹಕರಿಗೆ ಅಂಗಡಿ ಫೋನ್ (ಟ್ರ್ಯಾಕಿಂಗ್ ಪುಟದಲ್ಲಿ)')}</span>
          <input inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="98XXXXXXXX" />
        </label>
        <button className="btn" onClick={() => void save({ shopPhone: phone })}>
          {bi('Save', 'ಉಳಿಸಿ')}
        </button>
      </div>
    </div>
  );
}
