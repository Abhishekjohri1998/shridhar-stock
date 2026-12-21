/*
 * Sharing with suppliers and goods carriers (2026-12-21): a purchase order, or the goods on a
 * trip or load, as plain text for a WhatsApp chat or the clipboard, and the WhatsApp link that
 * opens the chat. Pure, so the tests read the same text the shop sends.
 */
import { formatRupees } from './money';
import { normalisePhone } from './phone';

/** The page's bi(): English or Kannada, whichever the screen is in. */
export type Bi = (en: string, kn: string) => string;

/**
 * A phone as WhatsApp wants it: 91 and the ten digits for an Indian number written any way
 * ("98860 12345", "+91 98860 12345", "098860 12345"), a longer number as it is (it already has
 * its country code), and '' when there is no usable number.
 */
export function waPhone(raw: string | undefined | null): string {
  const d = normalisePhone(String(raw ?? ''));
  if (d.length === 10) return '91' + d;
  return d.length > 10 && d.length <= 15 ? d : '';
}

/**
 * The link that opens WhatsApp with the text ready: the chat of `phone` when there is one, else
 * WhatsApp's own "send to…" chooser. Inside the billing app (`app`) the whatsapp:// form, which the
 * app hands to Android; an https://wa.me link would load inside the app's WebView instead. In a
 * browser https://wa.me.
 */
export function whatsappUrl(phone: string | undefined | null, text: string, app: boolean): string {
  const p = waPhone(phone);
  const t = encodeURIComponent(text);
  return app ? 'whatsapp://send?' + (p ? 'phone=' + p + '&' : '') + 'text=' + t : 'https://wa.me/' + p + '?text=' + t;
}

/** "21-12-2026": a YYYY-MM-DD day as it is, or an ISO time as the day in India. */
export function shareDate(v: string): string {
  let ymd = v;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) {
    const t = Date.parse(v);
    if (!Number.isFinite(t)) return v;
    ymd = new Date(t + 5.5 * 3600_000).toISOString().slice(0, 10);
  }
  const [y, m, d] = ymd.split('-');
  return d + '-' + m + '-' + y;
}

/**
 * One line of goods: what, how many, in which unit, where it is picked up when known, and (for a
 * supplier's order) its cost per unit. A carrier is not told where each line goes in the shop
 * (2026-12-21, the shop's asking): that is decided when the goods arrive.
 */
export interface ShareLine {
  name: string;
  qty: number;
  unit: string;
  from?: string;
  cost?: number;
}

/** "Sugar — 5 Bag". */
export function shareLineText(l: Pick<ShareLine, 'name' | 'qty' | 'unit'>): string {
  return l.name + ' — ' + l.qty + (l.unit ? ' ' + l.unit : '');
}

/** "Sugar — 5 Bag × ₹2800 = ₹14000": a supplier's order line with its price, when one was typed. */
export function orderLineText(l: Pick<ShareLine, 'name' | 'qty' | 'unit' | 'cost'>): string {
  const cost = l.cost ?? 0;
  return shareLineText(l) + (cost > 0 ? ' × ' + formatRupees(cost) + ' = ' + formatRupees(l.qty * cost) : '');
}

/**
 * A purchase order for its supplier: the shop's order number and date, the expected date when set,
 * a line per item with its price when one was typed (2026-12-21), then the total (left off when no
 * cost is known).
 *
 *   Order #12 · 21-12-2026
 *   Expected: 24-12-2026
 *
 *   Sugar — 5 Bag × ₹2800 = ₹14000
 *   Parle-G — 10 Box
 *
 *   Total: ₹14000
 */
export function orderShareText(o: { no: number; at: string; expectedOn?: string; lines: Pick<ShareLine, 'name' | 'qty' | 'unit' | 'cost'>[]; total?: number }, bi: Bi): string {
  const head = [bi('Order', 'ಆರ್ಡರ್') + ' #' + o.no + ' · ' + shareDate(o.at)];
  if (o.expectedOn) head.push(bi('Expected', 'ನಿರೀಕ್ಷೆ') + ': ' + shareDate(o.expectedOn));
  const parts = [head.join('\n'), o.lines.map(orderLineText).join('\n')];
  if (o.total != null && o.total > 0) parts.push(bi('Total', 'ಒಟ್ಟು') + ': ' + formatRupees(o.total));
  return parts.join('\n\n');
}

/**
 * The goods for a carrier: the day and vehicle, then what to bring, together by where it is picked
 * up. Not where each line goes in the shop (2026-12-21, the shop's asking), nor any price.
 *
 *   Goods to bring · 21-12-2026 · KA 01 AB 1234
 *
 *   From Sri Ram Traders, APMC Yard:
 *   Sugar — 5 Bag
 *   Parle-G — 10 Box
 */
export function goodsShareText(o: { date?: string; vehicleNo?: string; lines: ShareLine[] }, bi: Bi): string {
  const head = [bi('Goods to bring', 'ತರಬೇಕಾದ ಸಾಮಾನು'), o.date ? shareDate(o.date) : '', (o.vehicleNo ?? '').trim()].filter(Boolean).join(' · ');
  const byFrom = new Map<string, ShareLine[]>();
  for (const l of o.lines) {
    const k = (l.from ?? '').trim();
    byFrom.set(k, [...(byFrom.get(k) ?? []), l]);
  }
  const blocks = [...byFrom].map(([from, ls]) => (from ? bi('From ' + from + ':', from + ' ಅವರಿಂದ:') + '\n' : '') + ls.map(shareLineText).join('\n'));
  return [head, ...blocks].join('\n\n');
}
