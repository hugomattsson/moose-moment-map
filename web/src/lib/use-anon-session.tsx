import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import type { Session } from '@supabase/supabase-js';
import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from '@tanstack/react-router';
import { supabase } from '@/integrations/supabase/client';

let connecting: Promise<Session> | null = null;

// Share the pending attempt across StrictMode mounts and simultaneous retries.
export function ensureBrowserSession(): Promise<Session> {
  if (!connecting) {
    connecting = (async () => {
      const existing = await supabase.auth.getSession();
      if (existing.error) throw existing.error;
      if (existing.data.session) return existing.data.session;
      const result = await supabase.auth.signInAnonymously();
      if (result.error) throw result.error;
      if (!result.data.session) throw new Error('Connection unavailable.');
      return result.data.session;
    })().finally(() => { connecting = null; });
  }
  return connecting;
}

type BrowserSession = { session: Session | null; status: 'connecting' | 'ready' | 'error'; retry: () => void };
const SessionContext = createContext<BrowserSession | null>(null);

export function AnonSessionProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [status, setStatus] = useState<BrowserSession['status']>('connecting');
  const [attempt, setAttempt] = useState(0);
  const queryClient = useQueryClient();
  const router = useRouter();
  const retry = useCallback(() => setAttempt(n => n + 1), []);

  useEffect(() => {
    let alive = true;
    setStatus('connecting');
    const { data } = supabase.auth.onAuthStateChange((event, nextSession) => {
      if (!alive) return;
      setSession(nextSession);
      if (nextSession) setStatus('ready');
      if (event === 'SIGNED_OUT') { setStatus('connecting'); retry(); }
      if (event !== 'SIGNED_IN' && event !== 'SIGNED_OUT' && event !== 'USER_UPDATED') return;
      // Do not invoke auth-dependent queries inside the auth client's lock.
      queueMicrotask(() => {
        if (!alive) return;
        queryClient.removeQueries({ queryKey: ['my-cameras'] });
        void router.invalidate();
        if (event !== 'SIGNED_OUT') void queryClient.invalidateQueries();
      });
    });
    void ensureBrowserSession().then(nextSession => {
      if (alive) { setSession(nextSession); setStatus('ready'); }
    }).catch(() => { if (alive) setStatus('error'); });
    return () => { alive = false; data.subscription.unsubscribe(); };
  }, [attempt, queryClient, router, retry]);

  return <SessionContext.Provider value={{ session, status, retry }}>{children}</SessionContext.Provider>;
}

export function useAnonSession() {
  const context = useContext(SessionContext);
  if (!context) throw new Error('Browser session provider is missing.');
  return context;
}

export function SessionRetry() {
  const { status, retry } = useAnonSession();
  if (status !== 'error') return null;
  return <p role="alert">We couldn’t connect this browser. Your details are still here. <button type="button" className="text-button" onClick={retry}>Try connecting again</button></p>;
}