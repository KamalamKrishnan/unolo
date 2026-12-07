import { ExternalLink, FileText } from 'lucide-react';
import { EXPENSE_STATUS_LABELS, type ExpenseAttachmentDTO, type ExpenseStatus } from '@fieldops/shared';
import { Badge, type BadgeTone } from '@/components/ui';

/* ------------------------------------------------------------------ */
/* Display helpers                                                     */
/* ------------------------------------------------------------------ */

/** Status colours are reserved for state: paid done, approved waiting for payment, pending waiting, rejected bad. */
const STATUS_TONE: Record<ExpenseStatus, BadgeTone> = { pending: 'warning', approved: 'info', paid: 'success', rejected: 'danger', withdrawn: 'neutral' };
export const ExpenseStatusBadge = ({ status }: { status: ExpenseStatus }) => <Badge tone={STATUS_TONE[status]}>{EXPENSE_STATUS_LABELS[status]}</Badge>;
export const OverdueBadge = () => <Badge tone="danger">Overdue</Badge>;

export const km = (v: string | null) => (v === null ? '—' : `${Number(v)} km`);
const fileSize = (n: number) => (n < 1024 ? `${n} B` : `${Math.round(n / 1024)} KB`);
/** A YYYY-MM-DD key shown as DD-MM-YYYY (the app's date format). */
export const dayLabel = (key: string) => `${key.slice(8)}-${key.slice(5, 7)}-${key.slice(0, 4)}`;

/* ------------------------------------------------------------------ */
/* Receipts                                                            */
/* ------------------------------------------------------------------ */

/**
 * Receipts are served by the API to signed-in users in scope (the session cookie authorises the request),
 * so images show inline and PDFs open in the browser's viewer in a new tab.
 */
export function ReceiptList({ attachments }: { attachments: ExpenseAttachmentDTO[] }) {
  if (!attachments.length) return <p className="text-sm text-ink-muted">No receipts attached.</p>;
  return (
    <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3" aria-label="Receipts">
      {attachments.map((a) => (
        <li key={a.id} className="min-w-0">
          <a
            href={a.url}
            target="_blank"
            rel="noopener noreferrer"
            className="group flex h-full flex-col overflow-hidden rounded-lg border border-line bg-white focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            aria-label={`Open receipt ${a.name} in a new tab`}
          >
            <span className="flex h-28 items-center justify-center bg-gray-50">
              {a.mime === 'application/pdf' ? <FileText aria-hidden className="h-10 w-10 text-ink-muted" /> : <img src={a.url} alt="" className="h-full w-full object-contain" loading="lazy" />}
            </span>
            <span className="flex items-center gap-1 px-2 py-1.5 text-xs">
              <span className="min-w-0 flex-1 truncate font-medium" title={a.name}>
                {a.name}
              </span>
              <ExternalLink aria-hidden className="h-3.5 w-3.5 shrink-0 text-ink-muted group-hover:text-primary" />
            </span>
            <span className="px-2 pb-1.5 text-xs text-ink-muted">
              {a.mime === 'application/pdf' ? 'PDF' : a.mime === 'image/png' ? 'PNG' : 'JPEG'} · {fileSize(a.size)}
            </span>
          </a>
        </li>
      ))}
    </ul>
  );
}
