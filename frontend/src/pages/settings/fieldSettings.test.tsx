import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { DEFAULT_ATTENDANCE_SETTINGS, INTEGRATION_CATALOG } from '@fieldops/shared';
import { StaticSessionProvider, type Session } from '@/contexts/SessionContext';
import { ToastProvider, TooltipProvider } from '@/components/ui';
import { makeSession } from '@/test/fixtures';
import IntegrationsSettingsPage from './IntegrationsPage';
import CommunicationRulesSettingsPage from './CommunicationRulesPage';
import { AttendanceRulesSettingsPage } from './TeamSettingsPages';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

function mockApi(routes: Record<string, unknown>) {
  const calls: { url: string; method: string; body?: string }[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, method: init?.method ?? 'GET', body: init?.body as string | undefined });
      const path = new URL(url, 'http://x').pathname.replace(/^\/api\/v1/, '');
      const key = `${init?.method ?? 'GET'} ${path}`;
      return key in routes ? json(routes[key]) : json({ data: [], total: 0, page: 0, pageSize: 20 });
    }),
  );
  return calls;
}

function wrap(node: ReactNode, session: Session = makeSession('ADMIN')) {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <StaticSessionProvider session={session}>
        <TooltipProvider>
          <ToastProvider>{node}</ToastProvider>
        </TooltipProvider>
      </StaticSessionProvider>
    </QueryClientProvider>,
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Settings → Integrations', () => {
  it('shows every connector as not configured with Connect disabled', async () => {
    mockApi({ 'GET /settings/integrations': INTEGRATION_CATALOG.map((i) => ({ ...i, status: 'not_configured', reason: 'No provider is configured on this server.' })) });
    wrap(<IntegrationsSettingsPage />);
    expect(await screen.findByText(INTEGRATION_CATALOG[0].name)).toBeInTheDocument();
    expect(screen.getAllByText('Not configured')).toHaveLength(INTEGRATION_CATALOG.length);
    for (const b of screen.getAllByRole('button', { name: 'Connect' })) expect(b).toBeDisabled();
  });
});

describe('Settings → Communication Rules', () => {
  it('states that email is not configured and offers SMS/WhatsApp only as unavailable', async () => {
    mockApi({ 'GET /settings/communication': { rules: [], emailTransport: 'none' }, 'GET /teams': [] });
    wrap(<CommunicationRulesSettingsPage />);
    expect(await screen.findByText('Email delivery is not configured')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Add Rule' }));
    expect(screen.getByRole('radio', { name: 'SMS (not configured)' })).toBeDisabled();
    expect(screen.getByRole('radio', { name: 'WhatsApp (not configured)' })).toBeDisabled();
    expect(screen.getByRole('radio', { name: 'Email' })).toBeChecked();
  });
});

describe('Settings → Attendance Rules', () => {
  it('saves the chosen team settings', async () => {
    const calls = mockApi({ 'GET /settings/attendance': [{ team: { id: '00000000-0000-4000-8000-000000000001', name: 'North' }, saved: false, settings: DEFAULT_ATTENDANCE_SETTINGS }] });
    wrap(<AttendanceRulesSettingsPage />);
    await userEvent.click(await screen.findByRole('switch', { name: 'Require location to punch' }));
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    const put = calls.find((c) => c.method === 'PUT');
    expect(put?.url).toContain('/settings/attendance/00000000-0000-4000-8000-000000000001');
    expect(JSON.parse(put!.body!)).toEqual({ ...DEFAULT_ATTENDANCE_SETTINGS, requireLocation: true });
  });
});
