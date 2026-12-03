import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { LoginInput, SessionDTO } from '@fieldops/shared';
import { authApi } from '@/services/auth';
import { SESSION_EXPIRED_EVENT } from '@/services/api';

export type Session = SessionDTO;
export type SessionUser = SessionDTO['user'];
export type SessionCompany = SessionDTO['company'];

export type AuthStatus = 'loading' | 'authenticated' | 'anonymous' | 'error';

export interface AuthContextValue {
  status: AuthStatus;
  session: Session | null;
  /** Error from the initial session probe (e.g. API unreachable). */
  error: unknown;
  login: (input: LoginInput) => Promise<Session>;
  logout: () => Promise<void>;
  /** Re-read the session (after role or profile changes). */
  reload: () => Promise<void>;
  /** Why the last session ended: by the user, or because it expired / was revoked. */
  endReason: 'logout' | 'expired' | null;
}

const AuthContext = createContext<AuthContextValue | null>(null);
export const SESSION_QUERY_KEY = ['auth', 'session'] as const;

/**
 * Drops every cached query except the session itself. (qc.clear() would also remove the
 * session query and detach its observer, leaving the UI showing the previous auth state.)
 */
function dropUserData(qc: ReturnType<typeof useQueryClient>) {
  qc.removeQueries({ predicate: (q) => q.queryKey[0] !== SESSION_QUERY_KEY[0] });
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const query = useQuery({ queryKey: SESSION_QUERY_KEY, queryFn: authApi.me, staleTime: 5 * 60_000, retry: false });
  const [endReason, setEndReason] = useState<'logout' | 'expired' | null>(null);

  const login = useCallback(
    async (input: LoginInput) => {
      const session = await authApi.login(input);
      // Drop any data cached for a previous user before showing the new session.
      dropUserData(qc);
      qc.setQueryData(SESSION_QUERY_KEY, session);
      setEndReason(null);
      return session;
    },
    [qc],
  );

  const logout = useCallback(async () => {
    setEndReason('logout');
    try {
      await authApi.logout();
    } finally {
      dropUserData(qc);
      qc.setQueryData(SESSION_QUERY_KEY, null);
    }
  }, [qc]);

  const reload = useCallback(async () => {
    await qc.invalidateQueries({ queryKey: SESSION_QUERY_KEY });
  }, [qc]);

  // A failed token refresh anywhere in the app ends the session here.
  useEffect(() => {
    const handler = () => {
      setEndReason('expired');
      dropUserData(qc);
      qc.setQueryData(SESSION_QUERY_KEY, null);
    };
    window.addEventListener(SESSION_EXPIRED_EVENT, handler);
    return () => window.removeEventListener(SESSION_EXPIRED_EVENT, handler);
  }, [qc]);

  const value = useMemo<AuthContextValue>(() => {
    const status: AuthStatus = query.isPending ? 'loading' : query.isError ? 'error' : query.data ? 'authenticated' : 'anonymous';
    return { status, session: query.data ?? null, error: query.error, login, logout, reload, endReason };
  }, [query.isPending, query.isError, query.data, query.error, login, logout, reload, endReason]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

/** Static provider for tests and isolated previews. */
export function StaticSessionProvider({ session, children }: { session: Session | null; children: ReactNode }) {
  const value = useMemo<AuthContextValue>(
    () => ({
      status: session ? 'authenticated' : 'anonymous',
      session,
      error: null,
      login: async () => {
        throw new Error('StaticSessionProvider cannot log in');
      },
      logout: async () => {},
      reload: async () => {},
      endReason: null,
    }),
    [session],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <SessionProvider>');
  return ctx;
}

/** For components rendered behind <RequireAuth>: the session is guaranteed to exist. */
export function useSession(): { session: Session } {
  const { session } = useAuth();
  if (!session) throw new Error('useSession used outside an authenticated area');
  return { session };
}
