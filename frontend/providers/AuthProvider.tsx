'use client';
import { createContext, useContext, useEffect, useState, useCallback, type ReactNode } from 'react';
import type { Session } from '@supabase/supabase-js';
import { authClient } from '@/lib/auth/client';

type AuthContext = {
  session: Session | null; loading: boolean; error: string; showLogin: boolean;
  setShowLogin: (value: boolean) => void;
  request: (path: string, init?: RequestInit) => Promise<Response>;
  signOut: () => Promise<void>;
};
const Context = createContext<AuthContext | null>(null);
export function useAuth() {
  const value = useContext(Context);
  if (!value) throw new Error('AuthProvider missing');
  return value;
}
export function AuthProvider({children}: {children: ReactNode}) {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [showLogin, setShowLogin] = useState(false);
  useEffect(() => {
    let active = true;
    let restored = false;
    // Never hold the entire app behind an unbounded auth initialization.
    const timeout = window.setTimeout(() => {
      if (!active || restored) return;
      restored = true;
      setShowLogin(true);
      setLoading(false);
    }, 8000);
    try {
      const client = authClient();
      const finish = (next: Session | null, signedOut = false) => {
        if (!active) return;
        const first = !restored;
        restored = true;
        window.clearTimeout(timeout);
        setSession(next);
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
      setLoading(false);
      return () => { active = false; };
    }
  }, []);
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
  return <Context.Provider value={{session,loading,error,showLogin,setShowLogin,request,signOut}}>{children}</Context.Provider>;
}
