import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { reportDef, REPORTS, type ReportOptionsDTO } from '@fieldops/shared';
import { StaticSessionProvider, type Session } from '@/contexts/SessionContext';
import { ToastProvider, TooltipProvider } from '@/components/ui';
import { makeSession } from '@/test/fixtures';
import DownloadReportsPage from '@/pages/reports/DownloadReportsPage';
import { downloadReport } from '@/services/reports';
import { DownloadReportModal, fileSize, fittingPreset, frequencyLabel, presetOptions } from './index';

/** Synthetic options for component tests. */
const OPTIONS: ReportOptionsDTO = {
  teams: [{ id: 't1', name: 'North' }],
  employees: [{ id: 'e1', name: 'Sample Person', code: 'EMP001', active: true }],
  today: '2026-12-07',
  emailDelivery: false,
};

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

/** Answers the catalogue and options; `onDownload` answers file requests. */
function mockApi(onDownload: (url: string) => Response = () => new Response('a,b\n', { status: 200, headers: { 'Content-Disposition': 'attachment; filename="r.csv"' } })) {
  const calls: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      calls.push(url);
      if (url.endsWith('/reports/catalogue')) return json(REPORTS);
      if (url.endsWith('/reports/options')) return json(OPTIONS);
      return onDownload(url);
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

beforeEach(() => {
  URL.createObjectURL = vi.fn(() => 'blob:report');
  URL.revokeObjectURL = vi.fn();
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('report helpers', () => {
  it('offers only the periods a report can cover', () => {
    const location = reportDef('location-details')!; // at most 7 days
    expect(presetOptions(location).map((o) => o.value)).toEqual(['today', 'yesterday', 'last7', 'thisWeek', 'lastWeek']);
    expect(fittingPreset(location, 'last30')).toBe('lastWeek');
    expect(fittingPreset(location, 'yesterday')).toBe('yesterday');
    // As-of reports take any period: the last day is used.
    expect(presetOptions(reportDef('leave-balances')).map((o) => o.value)).toContain('lastMonth');
  });

  it('describes schedules and file sizes', () => {
    expect(frequencyLabel({ frequency: 'daily', weekday: null, monthDay: null, time: '08:30' })).toBe('Daily at 08:30');
    expect(frequencyLabel({ frequency: 'weekly', weekday: 1, monthDay: null, time: '09:00' })).toBe('Every Monday at 09:00');
    expect(frequencyLabel({ frequency: 'monthly', weekday: null, monthDay: 31, time: '07:00' })).toBe('Monthly on day 31 at 07:00');
    expect(fileSize(null)).toBe('—');
    expect(fileSize(512)).toBe('512 B');
    expect(fileSize(2048)).toBe('2.0 KB');
  });
});

describe('DownloadReportsPage', () => {
  it('groups the catalogue and explains reports without data', async () => {
    mockApi();
    wrap(<DownloadReportsPage />);
    const attendance = await screen.findByRole('region', { name: 'Attendance' });
    expect(within(attendance).getByRole('button', { name: /^Summary/ })).toBeEnabled();
    const photos = screen.getByRole('button', { name: /Photos Archive/ });
    expect(photos).toBeDisabled();
    expect(photos).toHaveAccessibleDescription(/Not available yet\. Task photos are stored, but the archive download/);
    expect(screen.getByRole('button', { name: /Targets/ })).toBeEnabled();
  });

  it('filters by search', async () => {
    mockApi();
    wrap(<DownloadReportsPage />);
    await screen.findByRole('region', { name: 'Attendance' });
    await userEvent.type(screen.getByRole('searchbox', { name: 'Search reports' }), 'geofence');
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Attendance' })).not.toBeInTheDocument());
    expect(screen.getByRole('button', { name: /Geofence/ })).toBeInTheDocument();
  });

  it('disables downloads for a role without reports:export', async () => {
    mockApi();
    const session = makeSession('MARKETING_PERSON');
    session.user.permissions = session.user.permissions.filter((p) => p !== 'reports:export');
    wrap(<DownloadReportsPage />, session);
    const summary = await screen.findByRole('button', { name: /^Summary/ });
    expect(summary).toBeDisabled();
    expect(summary).toHaveAccessibleDescription(/Your role can’t download reports/);
  });
});

describe('DownloadReportModal', () => {
  const def = reportDef('orders')!;
  const renderModal = () =>
    wrap(
      <DownloadReportModal
        def={def}
        title="Download Order Reports"
        open
        onClose={() => {}}
        options={OPTIONS}
        initial={{ preset: 'last7', format: 'xlsx' }}
        onDownload={(r) => downloadReport({ report: def.key, from: r.from, to: r.to, format: r.format, ...r.filters })}
      />,
    );

  it('requests the chosen period and format', async () => {
    const calls = mockApi();
    renderModal();
    await userEvent.click(screen.getByRole('radio', { name: 'CSV' }));
    await userEvent.click(screen.getByRole('button', { name: 'Download' }));
    const url = await vi.waitFor(() => {
      const u = calls.find((c) => c.includes('/reports/download'));
      if (!u) throw new Error('no download yet');
      return new URL(u, 'http://x');
    });
    expect(url.searchParams.get('report')).toBe('orders');
    expect(url.searchParams.get('from')).toBe('2026-12-01');
    expect(url.searchParams.get('to')).toBe('2026-12-07');
    expect(url.searchParams.get('format')).toBe('csv');
    expect(await screen.findByText('Report downloaded')).toBeInTheDocument();
  });

  it('shows the server’s validation message', async () => {
    mockApi(() => json({ error: { code: 'VALIDATION', message: 'Invalid input', fields: { to: 'Choose at most 93 days for this report' } } }, 400));
    renderModal();
    await userEvent.click(screen.getByRole('button', { name: 'Download' }));
    expect(await screen.findByText('Choose at most 93 days for this report')).toBeInTheDocument();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('keeps saved filters fixed for custom reports', () => {
    mockApi();
    wrap(<DownloadReportModal def={def} title="Download Weekly orders" open onClose={() => {}} options={OPTIONS} initial={{ preset: 'last7', format: 'csv' }} fixedFilters onDownload={async () => {}} />);
    expect(screen.queryByText('Teams')).not.toBeInTheDocument();
    expect(screen.getByText(/saved columns and filters apply/)).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'CSV' })).toBeChecked();
  });
});
