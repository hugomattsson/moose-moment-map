import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { Session } from '@supabase/supabase-js';
import { AnonSessionProvider, SessionRetry, ensureBrowserSession, useAnonSession } from '@/lib/use-anon-session';

const mocks = vi.hoisted(() => ({ getSession: vi.fn(), signInAnonymously: vi.fn(), unsubscribe: vi.fn(), invalidate: vi.fn() }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { auth: { ...mocks, onAuthStateChange: () => ({ data: { subscription: { unsubscribe: mocks.unsubscribe } } }) } } }));
vi.mock('@tanstack/react-router', () => { const router = { invalidate: mocks.invalidate }; return { useRouter: () => router }; });
const session = { user: { id: 'browser-user', is_anonymous: true } } as Session;

beforeEach(() => { cleanup(); vi.clearAllMocks(); mocks.getSession.mockResolvedValue({ data: { session: null }, error: null }); });

describe('silent browser sessions', () => {
  it('reuses an existing session without creating another identity', async () => {
    mocks.getSession.mockResolvedValue({ data: { session }, error: null });
    expect(await ensureBrowserSession()).toBe(session);
    expect(mocks.signInAnonymously).not.toHaveBeenCalled();
  });

  it('creates one anonymous identity for concurrent connection attempts', async () => {
    mocks.signInAnonymously.mockResolvedValue({ data: { session }, error: null });
    const [first, second] = await Promise.all([ensureBrowserSession(), ensureBrowserSession()]);
    expect(first).toBe(session);
    expect(second).toBe(session);
    expect(mocks.signInAnonymously).toHaveBeenCalledTimes(1);
  });

  it('keeps submission unavailable on failure, then enables it after a friendly retry', async () => {
    mocks.signInAnonymously.mockResolvedValueOnce({ data: { session: null }, error: new Error('offline') }).mockResolvedValueOnce({ data: { session }, error: null });
    function Action() {
      const { status } = useAnonSession();
      return <><button disabled={status !== 'ready'}>{status === 'connecting' ? 'Connecting…' : 'Send report'}</button><SessionRetry/></>;
    }
    const client = new QueryClient();
    render(<QueryClientProvider client={client}><AnonSessionProvider><Action/></AnonSessionProvider></QueryClientProvider>);
    await screen.findByRole('alert');
    expect((screen.getByRole('button', { name: 'Send report' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Try connecting again' }));
    await waitFor(() => expect((screen.getByRole('button', { name: 'Send report' }) as HTMLButtonElement).disabled).toBe(false));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(mocks.signInAnonymously).toHaveBeenCalledTimes(2);
  });
});