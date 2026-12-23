import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { makeT, type Lang, type Person, type T } from '@stock/core';
import { api, ApiError, hasToken, setToken, whenSignedOut } from './api';
import { lastSeen, remember } from './seen';
import { APP_SESSION_EVENT } from './inApp';

interface Session {
  ready: boolean;
  me: Person | null;
  lang: Lang;
  t: T;
  setLang: (l: Lang) => void;
  signIn: (phone: string, pin: string) => Promise<void>;
  /** Demo only: become the demo person for a role, no PIN. */
  signInAs: (role: Person['role']) => Promise<void>;
  signOut: () => void;
}

const Ctx = createContext<Session | null>(null);
const LANG_KEY = 'stock.lang';

function storedLang(): Lang {
  try {
    return localStorage.getItem(LANG_KEY) === 'en' ? 'en' : 'kn';
  } catch {
    return 'kn';
  }
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Person | null>(null);
  const [ready, setReady] = useState(!hasToken());
  const [lang, setLangState] = useState<Lang>(storedLang);

  useEffect(() => {
    whenSignedOut(() => setMe(null));
    if (!hasToken()) return;
    api
      .me()
      .then(setMe)
      .catch(() => setMe(null))
      .finally(() => setReady(true));
  }, []);

  // Inside the billing app: the app answers a need-session with a fresh session (lib/inApp.ts).
  useEffect(() => {
    const take = (e: Event) => {
      const token = (e as CustomEvent<{ token?: unknown }>).detail?.token;
      if (typeof token !== 'string' || !token) return;
      setToken(token);
      api
        .me()
        .then(setMe)
        .catch(() => setMe(null))
        .finally(() => setReady(true));
    };
    window.addEventListener(APP_SESSION_EVENT, take);
    return () => window.removeEventListener(APP_SESSION_EVENT, take);
  }, []);

  const setLang = useCallback((l: Lang) => {
    setLangState(l);
    try {
      localStorage.setItem(LANG_KEY, l);
    } catch {
      /* fine */
    }
  }, []);

  const signIn = useCallback(async (phone: string, pin: string) => {
    const r = await api.login(phone, pin);
    setToken(r.token);
    setMe(r.person);
  }, []);

  const signInAs = useCallback(async (role: Person['role']) => {
    const r = await api.loginAs(role);
    setToken(r.token);
    setMe(r.person);
  }, []);

  const signOut = useCallback(() => {
    setToken('');
    setMe(null);
  }, []);

  const value = useMemo(() => ({ ready, me, lang, t: makeT(lang), setLang, signIn, signInAs, signOut }), [ready, me, lang, setLang, signIn, signInAs, signOut]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useSession(): Session {
  const s = useContext(Ctx);
  if (!s) throw new Error('useSession outside SessionProvider');
  return s;
}

/**
 * A small loader: runs `load`, keeps the result, the error, and a way to run it again.
 *
 * `keep` names a list that may show what it last held while the fresh answer comes (lib/seen.ts):
 * for screens that are read, never for one whose boxes are filled from the answer. A blink of the
 * shop's internet never takes away what is on the screen: only a first load that fails says so.
 */
export function useLoad<V>(load: () => Promise<V>, deps: unknown[] = [], keep?: string) {
  const [value, setValue] = useState<V | null>(() => lastSeen<V>(keep));
  const [error, setError] = useState('');
  const [tick, setTick] = useState(0);
  const has = useRef(value != null);
  useEffect(() => {
    let live = true;
    setError('');
    const last = lastSeen<V>(keep);
    if (last != null) {
      has.current = true;
      setValue(last);
    }
    load()
      .then((v) => {
        if (!live) return;
        if (keep != null && v != null) remember(keep, v);
        has.current = v != null;
        setValue(v);
      })
      .catch((e: Error) => {
        const blink = e instanceof ApiError && (e.status === 0 || e.status >= 500);
        if (live && !(blink && has.current)) setError(e.message);
      });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick]);
  return { value, error, reload: () => setTick((n) => n + 1) };
}
