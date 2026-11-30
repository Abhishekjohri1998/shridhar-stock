import { useEffect, useRef, useState } from 'react';
import { useBi } from './ui';

const STEP = 60;

/**
 * A long list drawn a screenful at a time: the first rows now, more as the end comes into view.
 * The whole shop on one page is hundreds of rows, and every key typed had the tablet lay out all
 * of them again. `key` names what is being listed: a new search or filter starts from the top.
 */
export function useMore(total: number, key: string) {
  const [shown, setShown] = useState(STEP);
  const [at, setAt] = useState(key);
  if (at !== key) {
    setAt(key);
    setShown(STEP);
  }
  return { shown, more: total > shown, showMore: () => setShown((n) => n + STEP) };
}

/** Under such a list: shows more when it comes near the screen, or when tapped. */
export function MoreRows({ more, shown, total, showMore }: { more: boolean; shown: number; total: number; showMore: () => void }) {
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
        {bi('Show more (' + (total - shown) + ')', 'ಇನ್ನಷ್ಟು ತೋರಿಸಿ (' + (total - shown) + ')')}
      </button>
    </div>
  );
}
