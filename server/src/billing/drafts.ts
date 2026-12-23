import type { Ink } from '@stock/core';
import { emit } from '../events';

/**
 * Bills still being written at the counter, as billing sends them every few seconds.
 *
 * Kept in memory only: a draft lives minutes, and a restart costs nothing but a moment until
 * billing sends it again. A draft not heard of for ten minutes, or sent closed, is dropped; one
 * that is saved becomes the bill's mirror at the next sync (see sync.ts), with its ticks.
 */
export const DRAFT_TTL_MS = 10 * 60_000;

export interface DraftLine {
  /** Billing's id for the line: ticks follow it through edits. */
  key: string;
  nameEn: string;
  nameKn: string;
  qty: number;
  unit?: string;
  rate: number;
  stockItemId?: string;
  /** The line is handwritten at the counter: there is no typed name to show. */
  ink?: boolean | Ink;
  /** What was written on the second and third lines of the same item. */
  moreInk?: Ink[];
  /** Billing's given tick and when it last changed there. */
  given?: boolean;
  givenAt?: number;
  /** Stock's fetched tick, the result of both sides (the later change wins), and when. */
  fetched: boolean;
  at: number;
}

export interface Draft {
  draftId: string;
  customerName: string;
  updatedAt: number;
  lines: DraftLine[];
  /** A worker ticked something on it here: someone is fetching this bill. */
  walked?: boolean;
  /** The demo's own, which nobody sends again: never dropped for going quiet. */
  demo?: boolean;
}

export type DraftInput = Omit<Draft, 'updatedAt' | 'lines' | 'walked'> & { closed?: boolean; lines: Omit<DraftLine, 'fetched' | 'at'>[] };

const drafts = new Map<string, Draft>();

/** Drops drafts gone quiet. True when any went, so the worker screens can be told. */
function prune(now = Date.now()): boolean {
  let gone = false;
  for (const [id, d] of drafts) {
    if (!d.demo && now - d.updatedAt > DRAFT_TTL_MS) {
      drafts.delete(id);
      gone = true;
    }
  }
  return gone;
}

setInterval(() => prune() && emit('drafts'), 60_000).unref();

export type Ticks = Record<string, { fetched: boolean; at: number }>;

function ticksOf(d: Draft | undefined): Ticks {
  const out: Ticks = {};
  for (const l of d?.lines ?? []) out[l.key] = { fetched: l.fetched, at: l.at };
  return out;
}

/**
 * Takes in what billing sent. Per line, the later change wins: billing's given (givenAt) against
 * a worker's tick here (at). Answers stock's ticks, so billing can turn its given on.
 */
export function putDraft(input: DraftInput, now = Date.now()): Ticks {
  prune(now);
  const before = drafts.get(input.draftId);
  if (input.closed) {
    drafts.delete(input.draftId);
    emit('drafts');
    return ticksOf(before);
  }
  const old = new Map((before?.lines ?? []).map((l) => [l.key, l]));
  const lines: DraftLine[] = input.lines.map((l) => {
    const prev = old.get(l.key);
    const givenAt = l.givenAt ?? 0;
    if (!prev) return { ...l, fetched: !!l.given, at: l.given ? givenAt || now : 0 };
    if (givenAt > prev.at) return { ...l, fetched: !!l.given, at: givenAt };
    return { ...l, fetched: prev.fetched, at: prev.at };
  });
  const d: Draft = { draftId: input.draftId, customerName: input.customerName ?? '', updatedAt: now, lines, ...(before?.walked ? { walked: true } : {}), ...(input.demo ? { demo: true } : {}) };
  drafts.set(d.draftId, d);
  emit('drafts');
  return ticksOf(d);
}

export function listDrafts(now = Date.now()): Draft[] {
  prune(now);
  return [...drafts.values()].sort((a, b) => b.updatedAt - a.updatedAt);
}

/** A worker's tick on a draft line (index, as the screen lists them), or on all of them. */
export function tickDraft(draftId: string, i: number | null, fetched: boolean, now = Date.now()): boolean {
  const d = drafts.get(draftId);
  if (!d) return false;
  const lines = i == null ? d.lines : d.lines.filter((_l, n) => n === i);
  if (!lines.length) return false;
  for (const l of lines) {
    l.fetched = fetched;
    l.at = now;
  }
  d.walked = true;
  emit('drafts');
  return true;
}

/** How long a bill saved while a worker was fetching it stays on the pick list, unfinished. */
export const WALK_MS = 30 * 60_000;
/** And how long once its last line is ticked: long enough to see it done, or undo a slip. */
export const WALK_DONE_MS = 60_000;
/** Saved bills a worker had begun fetching, by number, and until when each is still shown. */
const walks = new Map<number, number>();

/**
 * The draft a saved bill came from, removed: the bill's mirror takes its place and its ticks. If a
 * worker had begun fetching it, the saved bill (`no`) stays on the pick list until that is done.
 */
export function takeDraft(draftId: string, no?: number, now = Date.now()): Draft | undefined {
  const d = drafts.get(draftId);
  drafts.delete(draftId);
  if (d?.walked && no && d.lines.some((l) => !l.fetched)) walks.set(no, now + WALK_MS);
  return d;
}

/** The saved bills still being fetched, of `bills`; everything else a worker need not see. */
export function stillWalked<B extends { no: number; lines: { fetched?: boolean }[] }>(bills: B[], now = Date.now()): B[] {
  for (const [no, until] of walks) if (until <= now) walks.delete(no);
  return bills.filter((b) => {
    const until = walks.get(b.no);
    if (until == null) return false;
    if (b.lines.every((l) => l.fetched)) walks.set(b.no, Math.min(until, now + WALK_DONE_MS));
    return true;
  });
}

/** The saved bills to look up at all: most of the day there are none. */
export function walkedNos(): number[] {
  return [...walks.keys()];
}
