import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useBi } from './ui';

const STEP = 60;

/**
 * A long list drawn a screenful at a time: the first rows now, more as the end comes into view.
 * The whole shop on one page is hundreds of rows, and every key typed had the tablet lay out all
 * of them again. `key` names what is being listed: a new search or filter starts from the top.
 */
export function useMore(total: number, key: string, step = STEP) {
  const [shown, setShown] = useState(step);
  const [at, setAt] = useState(key);
  if (at !== key) {
    setAt(key);
    setShown(step);
  }
  return { shown, more: total > shown, showMore: () => setShown((n) => n + step) };
}

/**
 * Under such a list: shows more when it comes near the screen, or when tapped. With no `total` the
 * list comes from the server a page at a time, and how many are left is not known.
 */
export function MoreRows({ more, shown, total, showMore }: { more: boolean; shown: number; total?: number; showMore: () => void }) {
  const bi = useBi();
  const end = useRef<HTMLDivElement>(null);
  const go = useRef(showMore);
  go.current = showMore;
  useEffect(() => {
    if (!more || !end.current || typeof IntersectionObserver === 'undefined') return undefined;
    const io = new IntersectionObserver((seen) => { if (seen.some((e) => e.isIntersecting)) go.current(); }, { rootMargin: '800px' });
    io.observe(end.current);
    return () => io.disconnect();
  }, [more, shown]);
  if (!more) return null;
  return (
    <div ref={end} className="more-rows">
      <button type="button" className="btn ghost small" onClick={showMore}>
        {bi('Show more', 'ಇನ್ನಷ್ಟು ತೋರಿಸಿ')}
        {total != null && ' (' + (total - shown) + ')'}
      </button>
    </div>
  );
}

/**
 * Any list already in hand, drawn a page at a time (2026-12-23): `children` draws the rows it is
 * given, so a table stays one table. `k` names the list: another one starts from its top.
 */
export function Paged<T>({ items, step = 30, k = '', children }: { items: T[]; step?: number; k?: string; children: (shown: T[]) => ReactNode }) {
  const { shown, more, showMore } = useMore(items.length, k, step);
  return (
    <>
      {children(items.length > shown ? items.slice(0, shown) : items)}
      <MoreRows more={more} shown={shown} total={items.length} showMore={showMore} />
    </>
  );
}

/**
 * A list the server gives a page at a time. Ask it for `ask` rows (one more than is shown, which is
 * how the end is known) and draw `cut(rows)`; `more(rows)` goes to MoreRows.
 */
export function usePages(key: string, step = 30) {
  const [shown, setShown] = useState(step);
  const [at, setAt] = useState(key);
  if (at !== key) {
    setAt(key);
    setShown(step);
  }
  return {
    shown,
    ask: shown + 1,
    cut: <T,>(rows: T[]) => rows.slice(0, shown),
    more: (rows: unknown[]) => ({ more: rows.length > shown, shown, showMore: () => setShown(shown + step) }),
  };
}
