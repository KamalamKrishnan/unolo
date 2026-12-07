import { useMemo, useState } from 'react';
import { REPORT_GROUP_LABELS, REPORT_GROUPS, type ReportDef } from '@fieldops/shared';
import { Card, EmptyState, ErrorState, SearchInput, Skeleton } from '@/components/ui';
import { Toolbar } from '@/components/attendance';
import { DownloadReportModal, REPORT_GROUP_ICONS } from '@/components/reports';
import { usePermissions } from '@/hooks/usePermission';
import { downloadReport, useReportCatalogue, useReportOptions } from '@/services/reports';

/** Reports → Download Reports: the catalogue, grouped as in the reference; each card opens the download dialog. */
export default function DownloadReportsPage() {
  const { can } = usePermissions();
  const catalogue = useReportCatalogue();
  const options = useReportOptions();
  const [search, setSearch] = useState('');
  const [open, setOpen] = useState<ReportDef | null>(null);
  const canExport = can('reports:export');

  const groups = useMemo(() => {
    const words = search.toLowerCase().split(/\s+/).filter(Boolean);
    const match = (d: ReportDef) => words.every((w) => `${d.title} ${d.description} ${REPORT_GROUP_LABELS[d.group]}`.toLowerCase().includes(w));
    return REPORT_GROUPS.map((g) => ({ group: g, reports: (catalogue.data ?? []).filter((d) => d.group === g && match(d)) })).filter((g) => g.reports.length);
  }, [catalogue.data, search]);

  return (
    <>
      <Toolbar title="Download Reports">
        <SearchInput value={search} onChange={setSearch} placeholder="Search Here..." label="Search reports" className="w-full sm:w-64" />
      </Toolbar>

      {catalogue.isPending ? (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {Array.from({ length: 6 }, (_, i) => (
            <Skeleton key={i} className="h-28 rounded-card" />
          ))}
        </div>
      ) : catalogue.error ? (
        <Card>
          <ErrorState onRetry={() => void catalogue.refetch()} />
        </Card>
      ) : !groups.length ? (
        <Card>
          <EmptyState title={search ? 'No reports match' : 'No reports available'} description={search ? 'Try another search.' : 'Your role has no access to the modules reports are built from.'} />
        </Card>
      ) : (
        groups.map(({ group, reports }) => (
          <Card key={group} aria-label={REPORT_GROUP_LABELS[group]} className="p-4">
            <h2 className="mb-3 text-base font-medium">{REPORT_GROUP_LABELS[group]}</h2>
            <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {reports.map((d) => {
                const disabled = !!d.unavailable || !canExport;
                return (
                  <li key={d.key}>
                    <button
                      type="button"
                      onClick={() => setOpen(d)}
                      disabled={disabled}
                      aria-describedby={`report-${d.key}-desc`}
                      className="flex h-full w-full items-start gap-3 rounded-card border border-line bg-white p-3 text-left transition-colors hover:border-primary hover:bg-info-soft/40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:bg-canvas/60 disabled:hover:border-line"
                    >
                      <span className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full [&>svg]:h-4 [&>svg]:w-4 ${disabled ? 'bg-canvas text-ink-muted' : 'bg-info-soft text-primary'}`}>{REPORT_GROUP_ICONS[group]}</span>
                      <span className="min-w-0">
                        <span className="block font-medium text-ink">{d.title}</span>
                        <span id={`report-${d.key}-desc`} className="mt-0.5 block text-sm text-ink-muted">
                          {d.unavailable ? (
                            <>
                              <span className="font-medium text-warning-ink">Not available yet. </span>
                              {d.unavailable}
                            </>
                          ) : !canExport ? (
                            <>
                              {d.description} <span className="text-warning-ink">Your role can’t download reports.</span>
                            </>
                          ) : (
                            d.description
                          )}
                        </span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </Card>
        ))
      )}

      <DownloadReportModal
        def={open ?? undefined}
        title={open ? `Download ${open.title}` : ''}
        open={!!open}
        onClose={() => setOpen(null)}
        options={options.data}
        initial={{ preset: open?.dateMode === 'asOf' ? 'today' : 'last7', format: 'xlsx' }}
        onDownload={(r) => downloadReport({ report: open!.key, from: r.from, to: r.to, format: r.format, ...r.filters })}
      />
    </>
  );
}
