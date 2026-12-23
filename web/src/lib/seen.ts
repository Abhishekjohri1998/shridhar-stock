/**
 * What each list last showed, for this visit (2026-12-23): opening it again draws that at once
 * while the fresh answer is fetched behind, instead of "Loading" every time. Kept in memory only,
 * and dropped when the sign-in changes. Never used for a form: what is edited is always fresh.
 */
const seen = new Map<string, unknown>();
const MOST = 60;

export const lastSeen = <V>(key: string | undefined): V | null => (key != null && seen.has(key) ? (seen.get(key) as V) : null);

export function remember(key: string, value: unknown): void {
  seen.delete(key);
  seen.set(key, value);
  if (seen.size > MOST) seen.delete(seen.keys().next().value!);
}

export function forgetSeen(): void {
  seen.clear();
}
