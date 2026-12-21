/**
 * Where the site is served from (2026-12-21): '' at its own address (stock.3.111.82.220.sslip.io),
 * '/stock' under billing's bare-number address (https://3.111.82.220/stock/). Some public wifi cuts
 * any connection naming sslip.io, and the number has only one name-less address, shared with
 * billing, so stock sits in a folder of it. Read once, from the address the page was opened at.
 *
 * The built files always come from /stock/assets (vite `base`); the server takes the /stock prefix
 * off every request, so they load at either address.
 */
export const BASE: '' | '/stock' =
  typeof window !== 'undefined' && /^\/stock(\/|$)/.test(window.location.pathname) ? '/stock' : '';

/** A server address for this site: '/api/x' becomes '/stock/api/x' under the folder. */
export const apiUrl = (path: string): string => BASE + '/api' + path;

/** A page of this site, whole: for links sent to customers. */
export const pageUrl = (path: string): string => window.location.origin + BASE + path;

/**
 * Keeps the page inside the folder. The billing app (APK 115 and before) moves the Stock tab with
 * history.pushState('/admin/places') and a popstate: under the folder that lands outside it, where
 * the router sees nothing and a reload would open billing. Run before the router listens, so the
 * router reads the corrected address.
 */
export function keepInsideBase(): void {
  if (!BASE || typeof window === 'undefined') return;
  const fix = () => {
    const p = window.location.pathname;
    if (p === BASE || p.startsWith(BASE + '/')) return;
    window.history.replaceState(window.history.state, '', BASE + p + window.location.search + window.location.hash);
  };
  window.addEventListener('popstate', fix);
  fix();
}
