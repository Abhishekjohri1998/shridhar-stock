/**
 * The shapes the server stores and every screen reads.
 *
 * Quantities of stock are always in the item's base unit (a piece, a kilo, a litre). Every other
 * unit an item is sold in is a whole number of base units, so a box of Parle-G is 144 pieces and
 * there is only ever one number to keep right.
 */

export type Lang = 'en' | 'kn';

export const ROLES = ['admin', 'owner', 'worker', 'godown', 'vendor', 'delivery', 'customer'] as const;
/** The roles that still sign in. The others are kept only so old records read. */
export const ACTIVE_ROLES = ['admin', 'worker', 'godown'] as const satisfies readonly Role[];
export type ActiveRole = (typeof ACTIVE_ROLES)[number];
/**
 * The roles the admin can give someone: the godown job is part of Worker now. An old godown login
 * still signs in and works as a worker.
 */
export const PEOPLE_ROLES = ['admin', 'worker'] as const satisfies readonly Role[];
export type Role = (typeof ROLES)[number];

/**
 * A person who signs in. `linkedId` ties a godown person to a place. The vendor role is kept so old
 * records still read, but a vendor no longer signs in: suppliers are contacts under Purchases.
 */
export interface Person {
  id: string;
  name: string;
  phone: string;
  role: Role;
  linkedId?: string;
  active: boolean;
}

export interface Location {
  id: string;
  name: string;
  nameKn: string;
  /** Exactly one place is the shop. Sales come out of it. */
  kind: 'shop' | 'godown';
  address?: string;
  active: boolean;
  /** The floor plan for the 3D view. Optional: without it a sample plan is made from the racks. */
  layout?: PlaceLayout;
}

/** One shelving unit on a place's floor plan, in metres. `rot` is in degrees about the vertical. */
export interface RackBox {
  name: string;
  x: number;
  z: number;
  w: number;
  d: number;
  h: number;
  rot: number;
}

/** A place's floor plan. Racks it does not list are added in sample rows behind it. */
export interface PlaceLayout {
  racks: RackBox[];
}

/** A price that applies from a quantity upwards, in the unit it belongs to. */
export interface Slab {
  minQty: number;
  rate: number;
}

export interface ItemUnit {
  /** The shop's own word for it: 'pc', 'line', 'pack', 'bundle', 'box', 'bag'. Not a fixed list. */
  code: string;
  label: string;
  labelKn: string;
  /** How many base units one of these is. The base unit itself is 1. */
  perBase: number;
  /** The price of one of these. */
  price: number;
  slabs?: Slab[];
  /** The lowest and highest rate the shop will accept for one, when bargaining. */
  min?: number;
  max?: number;
  /** What one costs the shop. Never shown to customers or vendors. */
  cost?: number;
  /**
   * The barcodes printed on this unit (EAN-13 on a packet, another on the carton), tidied by
   * `cleanBarcode`. A scan at the counter bills this unit. No code is on two active items.
   */
  barcodes?: string[];
  /**
   * Kept in stock for reference only (2026-12-21, the owner's asking): billing's search leaves this
   * unit out. A scan of its own barcode still bills it, and an item whose every unit is hidden still
   * offers its selling unit, so it stays usable. Absent means shown.
   */
  hideInBilling?: boolean;
}

/** Another name the item goes by on a bill: "parle", "ಪಾರ್ಲೆ", "parle pack". */
export interface Alias {
  text: string;
  /** The unit this name means, when it means one: "parle pack" is a pack. */
  unit?: string;
}

/** A quantity in one of an item's units, as the shop typed it. */
export interface LowAt {
  qty: number;
  unit: string;
}

export interface Item {
  id: string;
  nameEn: string;
  nameKn: string;
  category?: string;
  /** units[0] is the base unit, with perBase 1. */
  units: ItemUnit[];
  /**
   * The unit stock is shown, counted, moved and bought in by default, and the first one billing
   * offers. Absent on older items, which read it as their first unit (`defaultUnitOf`).
   */
  defaultUnit?: string;
  /**
   * The unit billing offers first, when it is not the one stock is counted in: rice counted in
   * bags and sold by the kg. Absent means the default unit (`sellUnitOf`).
   */
  sellUnit?: string;
  /**
   * The order the other units are shown in, after the selling unit: on billing's chips, in quick
   * edit and in the unit lists. Absent means the biggest first (`orderedUnits`). Only an order:
   * units[0] is still the base unit.
   */
  unitOrder?: string[];
  /** Suppliers the shop added by hand as ones who supply this item (supplier ids). Purchase orders add more when read. */
  suppliers?: string[];
  aliases: Alias[];
  /** Where it is kept in each place: "Rack 3", "Back room". Keyed by location id. */
  racks: Record<string, string>;
  /**
   * Running out below this, in all places together, in any of the item's units: "5 box". null
   * when the shop cleared it on an item that still carries old per-place levels.
   */
  lowAt?: LowAt | null;
  /**
   * The old level per place, in base units, kept as it was saved. Read only through `lowAtOf`,
   * which sums it when the item has no `lowAt` yet. New saves do not write it.
   */
  reorderAt?: Record<string, number>;
  /**
   * Running out at one place, keyed by place id, in any of the item's units: "2 box" at the shop.
   * It drives the shelf highlight and what the refill brings to the shop; `lowAt` stays the
   * total that puts an item on the buy list. Items that never had it read their old
   * `reorderAt` here instead (`lowAtPlaceOf`), without anything rewritten.
   */
  lowAtPlace?: Record<string, LowAt>;
  /**
   * Saved with only what was known (2026-12-13, "Save, fill in the rest later"): a name, and
   * whatever else was typed. Inventory's "To fill in" finds these; the next ordinary Save clears it.
   */
  needsDetails?: boolean;
  active: boolean;
  updatedAt: string;
}

/** What a screen sends to add or change an item. The server fills in the rest. */
export type ItemInput = Omit<Item, 'id' | 'updatedAt' | 'active'> & { id?: string; active?: boolean };

export const MOVE_KINDS = [
  'open',
  'adjust',
  'sale',
  'cancel',
  'digitise',
  'purchase',
  'transfer_out',
  'transfer_in',
] as const;
export type MoveKind = (typeof MOVE_KINDS)[number];

/**
 * One change to stock. The ledger of these is the truth; the per-place numbers are a cache of it.
 *
 * `from` is the place that loses `qty`, `to` the place that gains it. An opening count has only a
 * `to`, a sale only a `from`, a transfer both.
 */
export interface StockMove {
  id: string;
  /** Unique. Posting the same key twice changes nothing, so every posting is safe to retry. */
  key: string;
  at: string;
  kind: MoveKind;
  itemId: string;
  from?: string;
  to?: string;
  /** Always positive, in base units. */
  qty: number;
  /** What caused it: a bill number, a transfer, a reason. */
  ref: string;
  /** The person who did it: the worker, also when the admin acted for them. */
  by: string;
  /** The admin who tapped it while acting for the worker in `by`. Absent when `by` tapped it. */
  actor?: string;
  note?: string;
}

/** The cached quantity of one item in one place, in base units. */
export interface StockLevel {
  itemId: string;
  locationId: string;
  qty: number;
}

/** `added`: stock put in with Add (Inventory's quick edit), not a count. The count form does not offer it. */
export const ADJUST_REASONS = ['counted', 'damaged', 'expired', 'other', 'added'] as const;
export type AdjustReason = (typeof ADJUST_REASONS)[number];

// ------------------------------------------------------------------ handwriting

/** Pen strokes, in the billing app's own format: each stroke is [x0, y0, x1, y1, ...]. */
export interface Ink {
  w: number;
  h: number;
  strokes: number[][];
}

/** What the handwriting reader made of one written line. */
export interface Reading {
  /** The words as read, in the script they were written in. */
  readText: string;
  itemId?: string;
  unit?: string;
  qty?: number;
  /** 0 to 1: how sure the reader is that it is this item. */
  confidence: number;
  alternatives: { itemId: string; confidence: number }[];
  /** 'reader' for the machine, or the person who confirmed it. */
  by: string;
  at: string;
}

// ------------------------------------------------------------------ bills, from billing

/**
 * How a bill line was turned into stock:
 * - typed-match: typed, and matched one item by name
 * - read-auto: handwritten, and the reader was sure
 * - to-confirm: waiting for a person (unsure reading, no match, or no reader)
 * - confirmed: a person chose the item
 * - not-item: a person said it is not stock (a service, a note)
 */
export type LineState = 'typed-match' | 'read-auto' | 'to-confirm' | 'confirmed' | 'not-item';

export interface MirrorLine {
  i: number;
  /** The typed name, empty when the line is handwritten only. */
  name: string;
  ink?: Ink;
  /** Further handwritten rows of the same line on billing's slip, drawn under `ink`. */
  moreInk?: Ink[];
  qty: number;
  rate: number;
  amount: number;
  state: LineState;
  itemId?: string;
  unit?: string;
  baseQty?: number;
  reading?: Reading;
  /** The worker's tick: brought from the rack. */
  fetched?: boolean;
  /** Billing's given tick as the last sync saw it: a change there is adopted as the fetched tick. */
  billingGiven?: boolean;
  /** The line has handwriting: lists read without the ink still know it is a written line. */
  inked?: boolean;
}

/** A bill as read from the billing server. Stock never writes to billing. */
export interface BillMirror {
  id: string;
  no: number;
  at: string;
  customer?: { key: string; name: string; phone: string };
  lines: MirrorLine[];
  /** Billing's edit count for the bill (absent = 1, never edited). See saleKeyOf in the sync. */
  rev?: number;
  /** 2 once every line's further handwriting (moreInk) has been read from billing. */
  inkV?: number;
  total: number;
  paid: number;
  balance: number;
  cancelled?: boolean;
  /** Taken off "To digitise" by the admin: left out of the waiting lists and counts, no stock moved. Kept by every sync. */
  dismissed?: boolean;
  dismissedBy?: string;
  dismissedAt?: string;
  /** Any line has handwriting. Set at sync, so lists can count written lines without the ink. */
  hasInk?: boolean;
  /** How many lines have handwriting, for the same reason. */
  inkLines?: number;
  /** The round-off billing put on the bill, and the total the customer paid. Old bills have none. */
  roundOff?: number;
  rounded?: number;
}

/** A customer, from billing, plus what deliveries need that billing does not keep. */
export interface CustomerProfile {
  id: string;
  /** The phone number, which is what ties a customer's login to their bills. */
  key: string;
  name: string;
  nameKn?: string;
  address?: string;
  landmark?: string;
  balance: number;
  /** Billing's id for this customer, so an address set here can be sent back to billing. */
  billingId?: string;
  /** The home's pin on the map, dropped by the admin for a delivery and reused next time. */
  lat?: number;
  lng?: number;
}

// ------------------------------------------------------------------ movement between places

export type TransferStatus = 'requested' | 'sent' | 'received' | 'cancelled';

export interface TransferLine {
  itemId: string;
  /** Asked for, in base units. */
  qty: number;
  sent?: number;
  received?: number;
}

export interface Transfer {
  id: string;
  no: number;
  from: string;
  to: string;
  lines: TransferLine[];
  status: TransferStatus;
  vehicle?: string;
  driver?: string;
  note?: string;
  noteInk?: Ink;
  at: string;
  times: Partial<Record<TransferStatus, string>>;
  /** Carried and put down in one go ("Move now"): never on the way, both counts changed together. */
  direct?: boolean;
  /** The form that made it, so a second press after a lost answer finds this one instead of moving twice. */
  requestId?: string;
}

// ------------------------------------------------------------------ buying

export interface Supplier {
  id: string;
  name: string;
  phone: string;
  address?: string;
  /** Anything the shop wants to remember: what they supply, when they come. */
  notes?: string;
  /** GST number, when the shop has it. */
  gst?: string;
  /** People at the company: name, role or relation, phone. */
  contacts?: { name: string; role?: string; phone?: string }[];
  active: boolean;
}

/**
 * Ordered, then received or cancelled. 'confirmed' and 'dispatched' were the vendor's steps when
 * vendors signed in; orders saved in those states are still open and show as ordered.
 */
export type POStatus = 'ordered' | 'confirmed' | 'dispatched' | 'received' | 'cancelled';

/** The states of an order still waiting for its goods. */
export const OPEN_PO = ['ordered', 'confirmed', 'dispatched'] as const;

/** What an order shows as: every open state is simply "ordered". */
export function poStage(status: POStatus): 'ordered' | 'received' | 'cancelled' {
  return status === 'received' || status === 'cancelled' ? status : 'ordered';
}

export interface POLine {
  itemId: string;
  unit: string;
  qty: number;
  /** Cost per unit. The vendor sees this; they never see the shop's sale price. */
  cost: number;
}

export interface PurchaseOrder {
  id: string;
  no: number;
  supplierId: string;
  /** Old orders only: where the goods were to go. New ones choose per line at arrival. */
  to?: string;
  lines: POLine[];
  status: POStatus;
  invoiceNo?: string;
  vehicle?: string;
  eta?: string;
  at: string;
  times: Partial<Record<POStatus, string>>;
  /** How the goods come: the vendor themselves, or a goods carrier (who, which vehicle). */
  delivery?: import('./purchasing').PoDelivery;
  /** What arrived, one entry per line per receipt (a partial delivery adds more). */
  received?: import('./purchasing').ReceivedLine[];
  /** How many receipts were posted: each one's stock moves carry its own key. */
  receipts?: number;
  /** The checklist filled in at each delivery, oldest first. */
  checklists?: import('./purchasing').DeliveryChecklist[];
  /** Money paid to the vendor for this order, oldest first. */
  payments?: import('./purchasing').PoPayment[];
  /** The vendor's invoice total, when typed in; else worked out (poBill). */
  billTotal?: number;
}

// ------------------------------------------------------------------ deliveries (done by Workers) and orders (old records only)

/** Assigned ('pending'), On the way ('out'), then Delivered or Not delivered. Old records use the same words. */
export type DeliveryStatus = 'pending' | 'out' | 'delivered' | 'failed';

/** A bike for small orders, a 4-wheeler for big ones. */
export type VehicleKind = 'bike' | 'car';

/** A point the worker's phone sent, with when. */
export interface TrackPoint {
  lat: number;
  lng: number;
  at: string;
}

export interface Delivery {
  id: string;
  /** The bill being delivered; 0 for a delivery started from a customer, with no bill. */
  billNo: number;
  customerKey: string;
  name: string;
  phone: string;
  address: string;
  landmark?: string;
  personId?: string;
  vehicle?: string;
  status: DeliveryStatus;
  amountDue: number;
  note?: string;
  at: string;
  times: Partial<Record<DeliveryStatus, string>>;
  /** Where the home is. Old records have none. */
  lat?: number;
  lng?: number;
  /** How many item lines, which with the amount decides Bike or 4-wheeler. */
  itemCount?: number;
  vehicleKind?: VehicleKind;
  /** The worker's last position, while on the way. */
  pos?: TrackPoint;
  /** The route so far while on the way; only its first and last points once it is over. */
  track?: TrackPoint[];
  /** What the worker collected at the door. */
  collected?: number;
  /** Why it could not be delivered. */
  reason?: string;
  /** Who started it (the admin). */
  by?: string;
  /** The worker a status change was made as, and the admin who tapped it, when the admin acted for them. */
  doneBy?: string;
  actor?: string;
  /** The 4-digit code the customer tells the worker at the door. */
  otp?: string;
  /** The admin let it be delivered without the code (the customer has no phone). */
  otpSkipped?: boolean;
  /** Wrong codes tried so far; 5 and the worker must call the shop. */
  otpTries?: number;
  /** Minutes to the home by road, from the worker's last position, and when that was worked out. */
  eta?: { minutes: number; at: string; from?: { lat: number; lng: number } };
  /** When the worker first came within 300 m of the home. */
  nearbyAt?: string;
  /** How the customer paid at the door. */
  paidBy?: PaidBy;
  /** The proof photo, kept in its own collection. */
  photoId?: string;
  /** When the customer shared their own location through their link. */
  locatedAt?: string;
}

export type PaidBy = 'cash' | 'upi' | 'paid' | 'credit';
export const PAID_BY: readonly PaidBy[] = ['cash', 'upi', 'paid', 'credit'];

export interface OrderLine {
  text?: string;
  ink?: Ink;
  itemId?: string;
  unit?: string;
  qty?: number;
}

export interface OrderRequest {
  id: string;
  personId: string;
  customerKey: string;
  lines: OrderLine[];
  note?: string;
  status: 'new' | 'done' | 'declined';
  billNo?: number;
  at: string;
}

// ------------------------------------------------------------------ vehicles and settings

/** A vehicle the shop uses for transfers and deliveries. Forms offer these but take any text. */
export interface Vehicle {
  id: string;
  /** The registration, "KA-17 AB 1234", or a plain name for a cycle. */
  number: string;
  /** Tempo, auto, scooter: the shop's own word. */
  type: string;
  driverName: string;
  driverPhone: string;
  active: boolean;
  /** Bike or 4-wheeler, for the delivery suggestion. Vehicles saved before have none. */
  kind?: VehicleKind;
}

/** The shop's own settings, kept by the admin. */
export interface ShopSettings {
  /** Bills are rounded to the nearest this many rupees; 0 for no rounding. */
  roundTo: 0 | 1 | 5 | 10;
  /** A delivery goes by bike when it has at most this many item lines... */
  bikeMaxItems: number;
  /** ...and comes to at most this many rupees; otherwise by 4-wheeler. */
  bikeMaxAmount: number;
  /** The shop on the map, for the live delivery map. */
  shopLat?: number;
  shopLng?: number;
  /** The shop's phone, shown to customers on the tracking page (never a worker's own). */
  shopPhone?: string;
}

export const DEFAULT_SETTINGS: ShopSettings = { roundTo: 0, bikeMaxItems: 10, bikeMaxAmount: 3000 };
