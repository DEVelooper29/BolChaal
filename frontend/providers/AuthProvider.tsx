'use client';
import { createContext, useContext, useEffect, useState, useCallback, type ReactNode } from 'react';
import type { Session } from '@supabase/supabase-js';
import { authClient } from '@/lib/auth/client';
import type { UiLanguage } from '@/lib/i18n';

type AuthContext = {
  session: Session | null; loading: boolean; error: string; showLogin: boolean;
  uiLanguage: UiLanguage | null;
  setShowLogin: (value: boolean) => void;
  saveUiLanguage: (language: UiLanguage) => Promise<void>;
  request: (path: string, init?: RequestInit) => Promise<Response>;
  signOut: () => Promise<void>;
};
const Context = createContext<AuthContext | null>(null);

function normalizeUiLanguage(value: unknown): UiLanguage | null {
  return value === 'English' || value === 'Hindi' ? value : null;
}

function readLocalUiLanguage(): UiLanguage | null {
  try {
    return normalizeUiLanguage(window.localStorage.getItem('bolchaal-ui-language'));
  } catch {
    return null;
  }
}

export function useAuth() {
  const value = useContext(Context);
  if (!value) throw new Error('AuthProvider missing');
  return value;
}

export function useUiLanguage(): UiLanguage {
  const value = useContext(Context);
  return value?.uiLanguage ?? 'English';
}

export function AuthProvider({children}: {children: ReactNode}) {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [showLogin, setShowLogin] = useState(false);
  const [uiLanguage, setUiLanguage] = useState<UiLanguage | null>(null);

  useEffect(() => {
    let active = true;
    let restored = false;
    // Never hold the entire app behind an unbounded auth initialization.
    const timeout = window.setTimeout(() => {
      if (!active || restored) return;
      restored = true;
      setShowLogin(true);
      setLoading(false);
      setUiLanguage(readLocalUiLanguage());
    }, 8000);
    try {
      const client = authClient();
      const finish = (next: Session | null, signedOut = false) => {
        if (!active) return;
        const first = !restored;
        restored = true;
        window.clearTimeout(timeout);
        setSession(next);
        // A signed-in account's saved preference is authoritative. Local storage
        // is only used for the guest/sign-in screen after a user signs out.
        setUiLanguage(next
          ? normalizeUiLanguage(next.user.user_metadata?.bolchaal_language)
          : readLocalUiLanguage());
        setLoading(false);
        if (next) setShowLogin(false);
        else if (first || signedOut) setShowLogin(true);
      };
      const { data: { subscription } } = client.auth.onAuthStateChange((event, next) => {
        finish(next, event === 'SIGNED_OUT');
      });
      // A direct session read is a fallback if the initial event is delayed.
      void client.auth.getSession().then(({data, error}) => {
        if (!active || restored) return;
        if (error) { finish(null); return; }
        finish(data.session);
      }).catch(() => {
        if (active && !restored) finish(null);
      });
      return () => { active = false; window.clearTimeout(timeout); subscription.unsubscribe(); };
    } catch {
      window.clearTimeout(timeout);
      setError('Authentication has not been configured.');
      setShowLogin(true);
      setUiLanguage(readLocalUiLanguage());
      setLoading(false);
      return () => { active = false; };
    }
  }, []);

  useEffect(() => {
    document.documentElement.lang = uiLanguage === 'Hindi' ? 'hi' : 'en';
  }, [uiLanguage]);

  const saveUiLanguage = useCallback(async (language: UiLanguage) => {
    if (!session) {
      try { window.localStorage.setItem('bolchaal-ui-language', language); } catch { /* memory-only guest preference */ }
      setUiLanguage(language);
      return;
    }
    const { data, error } = await authClient().auth.updateUser({
      data: { bolchaal_language: language },
    });
    if (error || !data.user) {
      throw new Error('We could not save your language. Please try again.');
    }
    try {
      window.localStorage.setItem('bolchaal-ui-language', language);
    } catch {
      // The signed-in profile remains the durable source of truth.
    }
    setSession(current => current ? { ...current, user: data.user } : current);
    setUiLanguage(language);
  }, [session]);

  const request = useCallback(async (path: string, init: RequestInit = {}) => {
    // Only attach bearer tokens to local BolChaal API paths.
    if (!/^\/(api|agent)\//.test(path) || path.startsWith('//')) throw new Error('Invalid API path');
    const {data,error} = await authClient().auth.getSession();
    if (error || !data.session || data.session.user.id !== session?.user.id) throw new Error('Sign in to continue.');
    const headers = new Headers(init.headers);
    headers.set('Authorization', 'Bearer ' + data.session.access_token);
    return fetch(path, {...init, headers, cache: 'no-store'});
  }, [session?.user.id]);

  const signOut = useCallback(async () => {
    const {error} = await authClient().auth.signOut();
    if (error) throw new Error('Unable to sign out.');
  }, []);

  return <Context.Provider value={{session,loading,error,showLogin,uiLanguage,setShowLogin,saveUiLanguage,request,signOut}}>{children}</Context.Provider>;
}
