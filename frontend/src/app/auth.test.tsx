import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StaticSessionProvider } from '@/contexts/SessionContext';
import { ToastProvider, TooltipProvider } from '@/components/ui';
import { makeSession } from '@/test/fixtures';
import LoginPage from '@/pages/auth/LoginPage';
import { RequireAuth, safeRedirect } from './RouteGuards';

describe('safeRedirect', () => {
  it.each([
    ['/attendance/muster', '/attendance/muster'],
    ['/orders?x=1', '/orders?x=1'],
    [null, '/'],
    ['https://evil.example', '/'],
    ['//evil.example', '/'],
    ['/\\evil.example', '/'],
    ['/login', '/'],
    ['/ok\ttab', '/'],
  ])('%s → %s', (input, expected) => {
    expect(safeRedirect(input)).toBe(expected);
  });
});

function Where() {
  const l = useLocation();
  return <p data-testid="where">{l.pathname + l.search}</p>;
}

function wrap(ui: React.ReactNode, session: ReturnType<typeof makeSession> | null, path: string) {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <StaticSessionProvider session={session}>
        <TooltipProvider>
          <ToastProvider>
            <MemoryRouter initialEntries={[path]}>
              <Routes>
                <Route path="/login" element={<Where />} />
                <Route path="*" element={ui} />
              </Routes>
            </MemoryRouter>
          </ToastProvider>
        </TooltipProvider>
      </StaticSessionProvider>
    </QueryClientProvider>,
  );
}

describe('RequireAuth', () => {
  it('sends anonymous users to login with a redirect back', () => {
    wrap(<RequireAuth><p>secret</p></RequireAuth>, null, '/attendance/muster?d=1');
    expect(screen.getByTestId('where')).toHaveTextContent('/login?redirect=%2Fattendance%2Fmuster%3Fd%3D1');
    expect(screen.queryByText('secret')).toBeNull();
  });

  it('renders content for signed-in users', () => {
    wrap(<RequireAuth><p>secret</p></RequireAuth>, makeSession(), '/attendance');
    expect(screen.getByText('secret')).toBeInTheDocument();
  });
});

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const mockSsoStatus = (available: boolean) => vi.stubGlobal('fetch', vi.fn(async () => json({ available })));

describe('LoginPage', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('uses an email field with the right label, placeholder and autocomplete', () => {
    mockSsoStatus(false);
    wrap(<LoginPage />, null, '/signin');
    const email = screen.getByLabelText('Email address');
    expect(email).toHaveAttribute('type', 'email');
    expect(email).toHaveAttribute('placeholder', 'Enter your email address');
    expect(email).toHaveAttribute('autocomplete', 'username');
    expect(screen.getByLabelText('Password')).toHaveAttribute('autocomplete', 'current-password');
    expect(screen.getByRole('heading', { name: 'Welcome back' })).toBeInTheDocument();
  });

  it('validates before calling the API', async () => {
    mockSsoStatus(false);
    wrap(<LoginPage />, null, '/signin');
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByText('Email is required')).toBeInTheDocument();
    expect(screen.getByText('Password is required')).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Email address'), 'not-an-email');
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByText('Enter a valid email address')).toBeInTheDocument();
  });

  it('toggles password visibility', async () => {
    mockSsoStatus(false);
    wrap(<LoginPage />, null, '/signin');
    const pw = screen.getByLabelText('Password');
    expect(pw).toHaveAttribute('type', 'password');
    await userEvent.click(screen.getByRole('button', { name: /show password/i }));
    expect(pw).toHaveAttribute('type', 'text');
  });

  it('hides single sign-on when no workspace has it, and offers it when one does', async () => {
    mockSsoStatus(false);
    const { unmount } = wrap(<LoginPage />, null, '/signin');
    await new Promise((r) => setTimeout(r, 0));
    expect(screen.queryByRole('button', { name: /single sign-on/i })).toBeNull();
    unmount();
    mockSsoStatus(true);
    wrap(<LoginPage />, null, '/signin');
    expect(await screen.findByRole('button', { name: 'Continue with Single Sign-On' })).toBeEnabled();
  });

  it('explains a failed single sign-on returned in the URL', () => {
    mockSsoStatus(true);
    wrap(<LoginPage />, null, '/signin?sso_error=no_account');
    expect(screen.getByRole('alert')).toHaveTextContent('no active account');
  });
});

describe('SessionProvider (real provider, mocked API)', () => {
  it('becomes authenticated after login without a reload, and anonymous after logout', async () => {
    const { SessionProvider, useAuth } = await import('@/contexts/SessionContext');
    const { vi } = await import('vitest');
    const session = makeSession();
    let signedIn = false;
    const fetchMock = vi.fn(async (url: string) => {
      const json = (status: number, body?: unknown) => new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
      if (url.endsWith('/auth/me')) return signedIn ? json(200, session) : json(401, { error: { code: 'UNAUTHORIZED', message: 'x' } });
      if (url.endsWith('/auth/refresh')) return json(401, { error: { code: 'UNAUTHORIZED', message: 'x' } });
      if (url.endsWith('/auth/login')) {
        signedIn = true;
        return json(200, session);
      }
      if (url.endsWith('/auth/logout')) {
        signedIn = false;
        return new Response(null, { status: 204 });
      }
      return json(404, { error: { code: 'NOT_FOUND', message: 'x' } });
    });
    vi.stubGlobal('fetch', fetchMock);

    function Probe() {
      const { status, login, logout } = useAuth();
      return (
        <div>
          <p data-testid="status">{status}</p>
          <button onClick={() => void login({ email: 'admin@example.com', password: 'x' })}>in</button>
          <button onClick={() => void logout()}>out</button>
        </div>
      );
    }
    render(
      <QueryClientProvider client={new QueryClient()}>
        <SessionProvider>
          <Probe />
        </SessionProvider>
      </QueryClientProvider>,
    );
    expect(await screen.findByText('anonymous')).toBeInTheDocument();
    await userEvent.click(screen.getByText('in'));
    expect(await screen.findByText('authenticated')).toBeInTheDocument();
    await userEvent.click(screen.getByText('out'));
    expect(await screen.findByText('anonymous')).toBeInTheDocument();
    vi.unstubAllGlobals();
  });
});
