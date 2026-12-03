import { useEffect, useRef, type ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '@/contexts/SessionContext';
import { BrandMark } from '@/components/BrandMark';
import { ErrorState, Spinner, useToast } from '@/components/ui';

function FullScreenLoader() {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-4 bg-canvas">
      <BrandMark size={40} />
      <Spinner size={20} label="Loading your workspace" className="text-primary" />
    </div>
  );
}

/** Only allows `next` paths that stay inside this app (prevents open redirects via ?redirect=). */
export function safeRedirect(next: string | null | undefined): string {
  if (!next || !next.startsWith('/') || next.startsWith('//') || next.includes('\\') || /[\u0000-\u001f]/.test(next)) return '/';
  if (next.startsWith('/login') || next.startsWith('/forgot-password') || next.startsWith('/reset-password')) return '/';
  return next;
}

/** Wraps every signed-in route. Unauthenticated users go to /login?redirect=<where they were>. */
export function RequireAuth({ children }: { children: ReactNode }) {
  const { status, error, reload, endReason } = useAuth();
  const location = useLocation();
  const toast = useToast();
  const announced = useRef(false);

  useEffect(() => {
    if (status === 'anonymous' && endReason === 'expired' && !announced.current) {
      announced.current = true;
      toast.info('Your session has ended', 'Sign in again to continue.');
    }
  }, [status, endReason, toast]);

  if (status === 'loading') return <FullScreenLoader />;
  if (status === 'error')
    return (
      <div className="flex h-full items-center justify-center bg-canvas p-4">
        <div className="rounded-card border border-line bg-white p-6">
          <ErrorState
            title="Can't reach the server"
            description={error instanceof Error ? error.message : 'Check your connection and try again.'}
            onRetry={() => void reload()}
          />
        </div>
      </div>
    );
  if (status === 'anonymous') {
    const here = location.pathname + location.search;
    return <Navigate to={here === '/' ? '/login' : `/login?redirect=${encodeURIComponent(here)}`} replace />;
  }
  return <>{children}</>;
}

/** Public auth pages: a signed-in user is sent to the app instead. */
export function RedirectIfAuthenticated({ children }: { children: ReactNode }) {
  const { status } = useAuth();
  const location = useLocation();
  if (status === 'loading') return <FullScreenLoader />;
  if (status === 'authenticated') return <Navigate to={safeRedirect(new URLSearchParams(location.search).get('redirect'))} replace />;
  return <>{children}</>;
}
