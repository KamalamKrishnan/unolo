import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StaticSessionProvider } from '@/contexts/SessionContext';
import { ToastProvider, TooltipProvider } from '@/components/ui';
import { makeSession } from '@/test/fixtures';
import { AnnouncementModal } from './index';

const json = (body: unknown, status = 200) => new Response(status === 204 ? null : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

function setup(live: unknown[]) {
  const calls: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const path = new URL(url, 'http://x').pathname.replace(/^\/api\/v1/, '');
      calls.push(`${init?.method ?? 'GET'} ${path}`);
      if (path === '/announcements/live') return json(live);
      return json(null, 204);
    }),
  );
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <StaticSessionProvider session={makeSession('ADMIN')}>
        <TooltipProvider>
          <ToastProvider>
            <AnnouncementModal />
          </ToastProvider>
        </TooltipProvider>
      </StaticSessionProvider>
    </QueryClientProvider>,
  );
  return calls;
}

afterEach(() => {
  vi.unstubAllGlobals();
  sessionStorage.clear();
});

describe('AnnouncementModal', () => {
  const items = [
    { id: 'a1', title: 'Office closed Friday', body: 'Plan visits accordingly.', startsAt: '2026-12-01T00:00:00.000Z' },
    { id: 'a2', title: 'New expense policy', body: 'See Settings.', startsAt: '2026-11-01T00:00:00.000Z' },
  ];

  it('shows the newest announcement; Close hides it for the session and shows the next', async () => {
    setup(items);
    expect(await screen.findByRole('dialog', { name: 'Office closed Friday' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(await screen.findByRole('dialog', { name: 'New expense policy' })).toBeInTheDocument();
    expect(JSON.parse(sessionStorage.getItem('fo.announcements.closed')!)).toEqual(['a1']);
  });

  it('“Don’t show again” records the dismissal on the server', async () => {
    const calls = setup(items.slice(0, 1));
    await screen.findByRole('dialog', { name: 'Office closed Friday' });
    await userEvent.click(screen.getByRole('button', { name: 'Don’t show again' }));
    await waitFor(() => expect(calls).toContain('POST /announcements/a1/dismiss'));
  });

  it('renders nothing when there is no live announcement', async () => {
    const calls = setup([]);
    await waitFor(() => expect(calls).toContain('GET /announcements/live'));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});
