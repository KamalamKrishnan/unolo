import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { NotificationCountsDTO, NotificationDTO, NotificationListDTO } from '@fieldops/shared';
import { StaticSessionProvider } from '@/contexts/SessionContext';
import { ToastProvider, TooltipProvider } from '@/components/ui';
import { makeSession } from '@/test/fixtures';
import NotificationsPage from '@/pages/notifications/NotificationsPage';
import { groupByDay, NotificationsPopover, relativeTime } from './index';

const NOW = new Date('2026-12-07T12:00:00');
const at = (msAgo: number) => new Date(NOW.getTime() - msAgo).toISOString();

const note = (id: string, over: Partial<NotificationDTO> = {}): NotificationDTO => ({
  id,
  category: 'leaves',
  type: 'leave.submitted',
  title: `Leave request ${id}`,
  body: 'Casual · 1 day · 14 Dec 2026. Waiting for your approval.',
  link: '/leaves/requests?q=EMP001',
  actor: 'Sample Person',
  createdAt: new Date().toISOString(),
  readAt: null,
  ...over,
});

const counts = (total: number, over: Partial<NotificationCountsDTO['byCategory']> = {}): NotificationCountsDTO => ({
  total,
  byCategory: { leaves: 0, attendance: 0, expense: 0, geofence: 0, gps: 0, orders: 0, tasks: 0, ...over },
});

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

/** A tiny in-memory inbox behind fetch. */
function mockInbox(items: NotificationDTO[], opts: { failList?: boolean } = {}) {
  const calls: { method: string; url: string; body?: unknown }[] = [];
  const unread = () => counts(items.filter((n) => !n.readAt).length, { leaves: items.filter((n) => !n.readAt && n.category === 'leaves').length, expense: items.filter((n) => !n.readAt && n.category === 'expense').length });
  let muted: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      calls.push({ method, url, body });
      const u = new URL(url, 'http://localhost');
      if (u.pathname.endsWith('/notifications/unread-count')) return json(unread());
      if (u.pathname.endsWith('/notifications/preferences')) {
        if (method === 'PUT') muted = body.muted;
        return json({ muted, categories: ['leaves', 'attendance', 'expense'] });
      }
      if (u.pathname.endsWith('/notifications/read-all')) {
        const n = items.filter((x) => !x.readAt).length;
        items.forEach((x) => (x.readAt ??= new Date().toISOString()));
        return json({ updated: n, unread: unread() });
      }
      const read = /\/notifications\/([^/]+)\/read$/.exec(u.pathname);
      if (read) {
        const n = items.find((x) => x.id === read[1])!;
        n.readAt = body.read ? new Date().toISOString() : null;
        return json(unread());
      }
      if (u.pathname.endsWith('/notifications')) {
        if (opts.failList) return json({ error: { code: 'INTERNAL', message: 'Boom' } }, 500);
        const cat = u.searchParams.get('category');
        const data = items.filter((n) => (!cat || n.category === cat) && (u.searchParams.get('unread') !== 'true' || !n.readAt));
        const list: NotificationListDTO = { data, nextCursor: null, unread: unread(), categories: ['leaves', 'attendance', 'expense'] };
        return json(list);
      }
      return json({}, 404);
    }),
  );
  return calls;
}

function Where() {
  const l = useLocation();
  return <p data-testid="where">{l.pathname + l.search}</p>;
}

function wrap(node: ReactNode, path = '/') {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <StaticSessionProvider session={makeSession('ADMIN')}>
        <TooltipProvider>
          <ToastProvider>
            <MemoryRouter initialEntries={[path]}>
              <Routes>
                <Route path="*" element={node} />
              </Routes>
              <Where />
            </MemoryRouter>
          </ToastProvider>
        </TooltipProvider>
      </StaticSessionProvider>
    </QueryClientProvider>,
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('notification helpers', () => {
  it('formats relative times', () => {
    expect(relativeTime(at(20_000), NOW)).toBe('Just now');
    expect(relativeTime(at(5 * 60_000), NOW)).toBe('5 min ago');
    expect(relativeTime(at(3 * 3_600_000), NOW)).toBe('3 h ago');
    expect(relativeTime(at(26 * 3_600_000), NOW)).toBe('10:00 AM');
    expect(relativeTime(at(5 * 86_400_000), NOW)).toBe('02 Dec, 12:00 PM');
  });

  it('groups by day, newest first', () => {
    const groups = groupByDay([note('a', { createdAt: at(60_000) }), note('b', { createdAt: at(3_600_000) }), note('c', { createdAt: at(86_400_000) }), note('d', { createdAt: at(3 * 86_400_000) })], NOW);
    expect(groups.map((g) => [g.label, g.items.map((n) => n.id)])).toEqual([
      ['Today', ['a', 'b']],
      ['Yesterday', ['c']],
      ['Fri, 04 Dec', ['d']],
    ]);
  });
});

describe('notifications popover', () => {
  it('shows the unread count, lists notifications and opens the related record', async () => {
    const calls = mockInbox([note('n1'), note('n2', { category: 'expense', title: 'Expense claim from Sample Person', link: '/expenses/requests?open=x1', readAt: new Date().toISOString() })]);
    wrap(<NotificationsPopover />);
    const bell = await screen.findByRole('button', { name: 'Notifications, 1 unread' });
    await userEvent.click(bell);
    const panel = await screen.findByRole('dialog', { name: 'Notifications' });
    expect(await within(panel).findByText('Leave request n1')).toBeInTheDocument();
    expect(within(panel).getByRole('heading', { name: 'Today' })).toBeInTheDocument();
    // Chips for the user's categories, with unread counts.
    const chips = within(panel).getByRole('group', { name: 'Filter notifications by category' });
    expect(within(chips).getAllByRole('button').map((b) => b.textContent)).toEqual(['All1', 'Leaves1', 'Attendance', 'Expense']);

    await userEvent.click(within(panel).getByRole('link', { name: /Leave request n1/ }));
    await waitFor(() => expect(calls.some((c) => c.method === 'POST' && c.url.endsWith('/notifications/n1/read') && (c.body as { read: boolean }).read)).toBe(true));
    expect(screen.getByTestId('where')).toHaveTextContent('/leaves/requests?q=EMP001');
    expect(screen.queryByRole('dialog', { name: 'Notifications' })).not.toBeInTheDocument();
    await screen.findByRole('button', { name: 'Notifications, 0 unread' });
  });

  it('filters by category and marks all as read', async () => {
    const calls = mockInbox([note('n1'), note('n2', { category: 'expense', title: 'Expense claim' })]);
    wrap(<NotificationsPopover />);
    await userEvent.click(await screen.findByRole('button', { name: 'Notifications, 2 unread' }));
    const panel = await screen.findByRole('dialog', { name: 'Notifications' });
    await within(panel).findByText('Expense claim');
    await userEvent.click(within(panel).getByRole('button', { name: /^Expense/ }));
    await waitFor(() => expect(within(panel).queryByText('Leave request n1')).not.toBeInTheDocument());
    expect(calls.some((c) => c.url.includes('category=expense'))).toBe(true);
    await userEvent.click(within(panel).getByRole('button', { name: 'Mark all as read' }));
    await waitFor(() => expect(calls.some((c) => c.url.endsWith('/notifications/read-all') && (c.body as { category?: string }).category === 'expense')).toBe(true));
    await screen.findByRole('button', { name: 'Notifications, 0 unread' });
  });

  it('shows an empty state, and an error with retry', async () => {
    mockInbox([]);
    const { unmount } = wrap(<NotificationsPopover />);
    await userEvent.click(await screen.findByRole('button', { name: 'Notifications, 0 unread' }));
    expect(await screen.findByText('No notifications')).toBeInTheDocument();
    unmount();
    vi.unstubAllGlobals();
    mockInbox([], { failList: true });
    wrap(<NotificationsPopover />);
    await userEvent.click(await screen.findByRole('button', { name: 'Notifications, 0 unread' }));
    expect(await screen.findByText('Could not load notifications')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();
  });

  it('saves notification preferences', async () => {
    const calls = mockInbox([]);
    wrap(<NotificationsPopover />);
    await userEvent.click(await screen.findByRole('button', { name: 'Notifications, 0 unread' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Edit Preferences' }));
    const dialog = await screen.findByRole('dialog', { name: 'Notification preferences' });
    const save = within(dialog).getByRole('button', { name: 'Save' });
    const leaves = await within(dialog).findByRole('switch', { name: 'Leaves notifications' });
    expect(leaves).toBeChecked();
    expect(save).toBeDisabled();
    await userEvent.click(leaves);
    await userEvent.click(save);
    await waitFor(() => expect(calls.find((c) => c.method === 'PUT')?.body).toEqual({ muted: ['leaves'] }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Notification preferences' })).not.toBeInTheDocument());
  });
});

describe('notifications page', () => {
  it('filters unread from the URL and marks one as read or unread', async () => {
    const calls = mockInbox([note('n1'), note('n2', { title: 'Old one', readAt: new Date().toISOString() })]);
    wrap(<NotificationsPage />, '/notifications?unread=true');
    expect(await screen.findByText('Leave request n1')).toBeInTheDocument();
    expect(screen.queryByText('Old one')).not.toBeInTheDocument();
    expect(screen.getByRole('switch', { name: 'Unread only' })).toBeChecked();
    await userEvent.click(screen.getByRole('switch', { name: 'Unread only' }));
    expect(await screen.findByText('Old one')).toBeInTheDocument();
    expect(screen.getByTestId('where')).toHaveTextContent(/^\/notifications$/);
    await userEvent.click(screen.getByRole('button', { name: 'Mark as unread' }));
    await waitFor(() => expect(calls.some((c) => c.url.endsWith('/notifications/n2/read') && (c.body as { read: boolean }).read === false)).toBe(true));
    await waitFor(() => expect(screen.getAllByRole('button', { name: 'Mark as read' })).toHaveLength(2));
  });
});
