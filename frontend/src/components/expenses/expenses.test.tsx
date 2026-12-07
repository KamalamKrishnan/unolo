import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ExpenseDetailDTO } from '@fieldops/shared';
import { StaticSessionProvider } from '@/contexts/SessionContext';
import { ToastProvider, TooltipProvider } from '@/components/ui';
import { makeSession } from '@/test/fixtures';
import { ReceiptList } from './index';
import { ExpenseDrawer } from './ExpenseDrawer';

/** Synthetic claim for component tests. */
const claim = (over: Partial<ExpenseDetailDTO> = {}): ExpenseDetailDTO => ({
  id: 'c1',
  expenseDate: '2026-12-01',
  submittedAt: '2026-12-01T13:30:00.000Z',
  employee: { id: 'e1', name: 'Sample Person', code: 'EMP001' },
  designation: 'Sales Executive',
  team: { id: 't1', name: 'North' },
  category: { id: 'k1', name: 'Travel' },
  description: 'Bus to depot',
  distanceKm: null,
  claimed: '1200.00',
  lastApproved: null,
  approved: null,
  comment: null,
  status: 'pending',
  pendingWith: 'Admin',
  attachmentCount: 0,
  overdue: false,
  ratePerKm: null,
  attachments: [],
  history: [{ id: 'h1', action: 'submit', actor: 'Sample Person', amount: '1200.00', comment: null, at: '2026-12-01T13:30:00.000Z' }],
  paidOn: null,
  paidReference: null,
  paidBy: null,
  canDecide: true,
  canPay: false,
  maxApprovable: '1200.00',
  ...over,
});

function mockApi(detail: ExpenseDetailDTO, onPost?: (url: string, body: unknown) => { status: number; body: unknown }) {
  const posts: { url: string; body: unknown }[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'POST') {
        const body = JSON.parse(String(init.body));
        posts.push({ url, body });
        const r = onPost?.(url, body) ?? { status: 200, body: detail };
        return new Response(JSON.stringify(r.body), { status: r.status, headers: { 'Content-Type': 'application/json' } });
      }
      return new Response(JSON.stringify(detail), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }),
  );
  return posts;
}

function renderDrawer() {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <StaticSessionProvider session={makeSession('ADMIN')}>
        <TooltipProvider>
          <ToastProvider>
            <ExpenseDrawer id="c1" onClose={() => {}} />
          </ToastProvider>
        </TooltipProvider>
      </StaticSessionProvider>
    </QueryClientProvider>,
  );
}

afterEach(() => vi.unstubAllGlobals());

describe('ReceiptList', () => {
  it('shows images inline and PDFs as files, each opening in a new tab', () => {
    render(
      <ReceiptList
        attachments={[
          { id: 'a', name: 'bill.png', mime: 'image/png', size: 2048, url: '/api/v1/expenses/c1/attachments/a' },
          { id: 'b', name: 'hotel.pdf', mime: 'application/pdf', size: 500, url: '/api/v1/expenses/c1/attachments/b' },
        ]}
      />,
    );
    const png = screen.getByRole('link', { name: 'Open receipt bill.png in a new tab' });
    expect(png).toHaveAttribute('target', '_blank');
    expect(png).toHaveAttribute('rel', 'noopener noreferrer');
    expect(png.querySelector('img')).toHaveAttribute('src', '/api/v1/expenses/c1/attachments/a');
    const pdf = screen.getByRole('link', { name: 'Open receipt hotel.pdf in a new tab' });
    expect(pdf.querySelector('img')).toBeNull();
    expect(pdf).toHaveTextContent('PDF · 500 B');
  });

  it('says when nothing is attached', () => {
    render(<ReceiptList attachments={[]} />);
    expect(screen.getByText('No receipts attached.')).toBeInTheDocument();
  });
});

describe('ExpenseDrawer', () => {
  it('approves for less with a comment, sending exact amounts', async () => {
    const posts = mockApi(claim());
    renderDrawer();
    await userEvent.click(await screen.findByRole('button', { name: 'Approve' }));
    const dialog = await screen.findByRole('dialog', { name: 'Approve claim' });
    const amount = within(dialog).getByRole('textbox', { name: /Approved amount/ });
    expect(amount).toHaveValue('1200.00');
    // The comment becomes required once less than the maximum is approved.
    expect(within(dialog).getByRole('textbox', { name: 'Comment (optional)' })).toBeInTheDocument();
    await userEvent.clear(amount);
    await userEvent.type(amount, '1000.50');
    await userEvent.type(within(dialog).getByRole('textbox', { name: /^Comment/ }), 'Taxi part is personal');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Approve' }));
    await vi.waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0]).toEqual({ url: '/api/v1/expenses/c1/decision', body: { decision: 'approve', amount: '1000.50', comment: 'Taxi part is personal' } });
  });

  it('shows the server’s reason when a rejection is refused', async () => {
    mockApi(claim(), () => ({ status: 400, body: { error: { code: 'VALIDATION_ERROR', message: 'Some fields are invalid.', fields: { comment: 'Give a reason for rejecting' } } } }));
    renderDrawer();
    await userEvent.click(await screen.findByRole('button', { name: 'Reject' }));
    const dialog = await screen.findByRole('dialog', { name: 'Reject claim?' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Reject Claim' }));
    expect(await within(dialog).findByText('Give a reason for rejecting')).toBeInTheDocument();
  });

  it('offers no actions on a decided claim and shows its history and payment', async () => {
    mockApi(
      claim({
        status: 'paid',
        canDecide: false,
        lastApproved: '1000.00',
        approved: '1000.00',
        pendingWith: null,
        paidOn: '2026-12-04',
        paidReference: 'NEFT-001',
        paidBy: 'Meera Iyer',
        history: [
          { id: 'h1', action: 'submit', actor: 'Sample Person', amount: '1200.00', comment: null, at: '2026-12-01T13:30:00.000Z' },
          { id: 'h2', action: 'approve', actor: 'Meera Iyer', amount: '1000.00', comment: 'Policy limit', at: '2026-12-02T05:00:00.000Z' },
          { id: 'h3', action: 'pay', actor: 'Meera Iyer', amount: '1000.00', comment: 'Reference: NEFT-001', at: '2026-12-04T05:00:00.000Z' },
        ],
      }),
    );
    renderDrawer();
    const history = await screen.findByRole('region', { name: 'History' });
    expect(within(history).getAllByRole('listitem').map((li) => li.querySelector('p')?.textContent)).toEqual(['Submitted · ₹1,200.00 by Sample Person', 'Approved · ₹1,000.00 by Meera Iyer', 'Marked as paid · ₹1,000.00 by Meera Iyer']);
    expect(screen.getByText('Reference NEFT-001')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Mark as Paid' })).toBeNull();
  });
});
