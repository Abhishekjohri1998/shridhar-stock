import { useEffect, useState } from 'react';
import { defaultUnitOf, describeQty, findUnit, orderedUnits, toBase, type Item } from '@stock/core';
import { useSession } from '../lib/session';
import { Select, useBi } from './ui';

/** What a quantity box needs of an item: its units and which one it is counted in. */
export type QtyItem = Pick<Item, 'units'> & { defaultUnit?: string };

const shown = (base: number, per: number) => String(Math.round((base / per) * 1000) / 1000);

/**
 * A quantity typed in any of the item's units, held in base units: "2 pack" of Parle-G is 48.
 * The unit starts on the item's default unit, else the biggest one that divides the amount, as the
 * shop would count it. `max` is what the place has: more than that is said beside the box.
 */
export function QtyInput({ item, base, max, onChange }: { item: QtyItem | undefined; base: number; max?: number; onChange: (base: number) => void }) {
  const { lang } = useSession();
  const bi = useBi();
  const [unit, setUnit] = useState(() => {
    if (!item) return 'pc';
    const d = defaultUnitOf(item);
    if (item.defaultUnit && (base === 0 || base % d.perBase === 0)) return d.code;
    const fits = [...item.units].sort((a, b) => b.perBase - a.perBase).find((u) => base > 0 && base % u.perBase === 0);
    return (fits ?? item.units[0]!).code;
  });
  const per = item ? findUnit(item, unit)?.perBase ?? 1 : 1;
  const [text, setText] = useState(() => shown(base, per));
  useEffect(() => {
    // The unit was switched, or the amount changed from outside (a sale while the page is open): the
    // box must never say one number while another is sent.
    if (Math.abs(Number(text) * per - base) > 0.0005 * per + 1e-9) setText(shown(base, per));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [unit, base]);
  const over = item && max != null && base > max + 1e-6;
  return (
    <span className="qty-input">
      <input
        inputMode="decimal"
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          const n = Number(e.target.value);
          if (item && Number.isFinite(n) && n >= 0) onChange(toBase(item, unit, n));
        }}
        className="in-qty"
        aria-label={bi('How much', 'ಎಷ್ಟು')}
      />
      {item && item.units.length > 1 ? (
        <Select value={unit} onChange={setUnit} className="w-auto" aria-label={bi('Unit', 'ಘಟಕ')} options={orderedUnits(item).map((u) => ({ value: u.code, label: (lang === 'kn' && u.labelKn) || u.code }))} />
      ) : (
        <span className="muted"> {item?.units[0]?.code}</span>
      )}
      {over && (
        <span className="qty-neg">
          {bi('only', 'ಇರುವುದು')} {describeQty(item, Math.max(0, max), lang)} {bi('there', 'ಮಾತ್ರ')}
        </span>
      )}
    </span>
  );
}
