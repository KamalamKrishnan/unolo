import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Plus, RefreshCw } from 'lucide-react';
import { periodLabel, TARGET_METRIC_LABELS, type TargetDTO, type TargetOverviewDTO } from '@fieldops/shared';
import { Button, Card, CardBody, CardHeader, CardSkeleton, EmptyState, ErrorState, IconButton, Select } from '@/components/ui';
import { Toolbar } from '@/components/attendance';
import { assigneeName, TargetFormModal, TargetProgress, TargetStatusBadge, useTargetValue } from '@/components/targets';
import { Can } from '@/hooks/usePermission';
import { useTargetOverview } from '@/services/targets';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const monthLabel = (m: string) => `${MONTHS[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`;

/** Twelve months back to three ahead of the given month. */
function monthChoices(current: string) {
  const [y, m] = current.split('-').map(Number) as [number, number];
  return Array.from({ length: 16 }, (_, i) => {
    const d = new Date(Date.UTC(y, m - 1 + 3 - i, 1));
    const v = d.toISOString().slice(0, 7);
    return { value: v, label: monthLabel(v) };
  });
}

function Kpi({ title, info, value, sub }: { title: string; info: string; value: string | number; sub?: string }) {
  return (
    <Card aria-label={title}>
      <CardHeader title={title} info={info} />
      <CardBody className="flex flex-col gap-1">
        <span className="text-3xl font-semibold tabular-nums">{value}</span>
        {sub && <span className="text-sm text-ink-muted">{sub}</span>}
      </CardBody>
    </Card>
  );
}

function TargetList({ items, empty }: { items: TargetDTO[]; empty: string }) {
  const value = useTargetValue();
  if (!items.length) return <EmptyState compact title={empty} />;
  return (
    <ul className="divide-y divide-line-subtle">
      {items.map((t) => (
        <li key={t.id}>
          <Link to={`/targets/list?open=${t.id}`} className="block space-y-1.5 px-1 py-2.5 outline-none hover:bg-gray-50 focus-visible:ring-2 focus-visible:ring-primary">
            <span className="flex flex-wrap items-baseline justify-between gap-x-3">
              <span className="min-w-0 truncate font-medium">{t.name}</span>
              <span className="text-xs text-ink-muted">
                {assigneeName(t)} · {periodLabel(t)}
              </span>
            </span>
            <TargetProgress t={t} />
            <span className="flex flex-wrap items-center justify-between gap-2 text-xs text-ink-muted">
              <span className="tabular-nums">
                {value(t.metric, t.achieved)} of {value(t.metric, t.targetValue)} · {TARGET_METRIC_LABELS[t.metric]}
              </span>
              <TargetStatusBadge t={t} />
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

function Body({ o }: { o: TargetOverviewDTO }) {
  if (!o.counts.total)
    return (
      <Card>
        <EmptyState
          title={`No targets for ${monthLabel(o.month)}`}
          description="Targets set for employees or teams whose period overlaps this month appear here."
          action={
            <Can permission="targets:create">
              <Link to="/targets/list" className="text-sm font-medium text-primary hover:underline">
                Go to Targets
              </Link>
            </Can>
          }
        />
      </Card>
    );
  return (
    <>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Kpi title="Targets" info="Targets whose period overlaps the selected month." value={o.counts.total} sub={o.counts.upcoming ? `${o.counts.upcoming} upcoming` : undefined} />
        <Kpi
          title="In Progress"
          info="Running targets. On track: progress is at least the share of the period that has passed."
          value={o.counts.in_progress}
          sub={o.counts.in_progress ? `${o.onTrack} on track · ${o.behind} behind` : undefined}
        />
        <Kpi title="Achieved" info="Targets whose achievement reached the goal." value={o.counts.achieved} sub={o.counts.missed ? `${o.counts.missed} missed` : undefined} />
        <Kpi title="Average Progress" info="Average progress of targets in progress (each counted up to 100%)." value={o.averageProgress === null ? '—' : `${o.averageProgress}%`} />
      </div>
      <Card aria-label="By metric">
        <CardHeader title="By Metric" info="Targets per metric, how many are achieved, and their average progress (upcoming targets excluded)." />
        <CardBody>
          <ul className="grid gap-4 sm:grid-cols-2">
            {o.byMetric.map((m) => (
              <li key={m.metric} className="space-y-1.5">
                <span className="flex items-baseline justify-between gap-2 text-sm">
                  <span className="font-medium">{TARGET_METRIC_LABELS[m.metric]}</span>
                  <span className="text-ink-muted tabular-nums">
                    {m.achieved} of {m.total} achieved
                  </span>
                </span>
                {m.averageProgress === null ? (
                  <p className="text-xs text-ink-muted">No running targets</p>
                ) : (
                  <TargetProgress t={{ name: TARGET_METRIC_LABELS[m.metric], progressPct: m.averageProgress, elapsedPct: 0, status: 'upcoming' }} />
                )}
              </li>
            ))}
          </ul>
        </CardBody>
      </Card>
      <div className="grid gap-3 lg:grid-cols-2">
        <Card aria-label="Needs attention">
          <CardHeader title="Needs Attention" info="Running targets furthest behind the time elapsed." />
          <CardBody>
            <TargetList items={o.needsAttention} empty="Every running target is on track" />
          </CardBody>
        </Card>
        <Card aria-label="Leading">
          <CardHeader title="Leading" info="Highest progress first (upcoming targets excluded)." />
          <CardBody>
            <TargetList items={o.leading} empty="No targets have started" />
          </CardBody>
        </Card>
      </div>
    </>
  );
}

export default function TargetsOverviewPage() {
  const [month, setMonth] = useState<string | undefined>(undefined);
  const q = useTargetOverview(month);
  const current = q.data?.today.slice(0, 7);
  const choices = useMemo(() => (current ? monthChoices(current) : []), [current]);
  const [creating, setCreating] = useState(false);
  return (
    <div className="flex flex-col gap-3">
      <Toolbar title="Overview">
        {q.data && <Select variant="pill" ariaLabel="Month" value={q.data.month} onValueChange={setMonth} options={choices} />}
        <IconButton label="Refresh overview" icon={<RefreshCw className={q.isFetching ? 'animate-spin' : undefined} />} onClick={() => void q.refetch()} />
        <Can permission="targets:create">
          <Button leftIcon={<Plus />} onClick={() => setCreating(true)}>
            Create Target
          </Button>
        </Can>
      </Toolbar>
      {q.isPending ? <CardSkeleton height={320} /> : q.isError ? <ErrorState title="Could not load the overview" onRetry={() => void q.refetch()} /> : <Body o={q.data} />}
      <TargetFormModal open={creating} target={null} onClose={() => setCreating(false)} />
    </div>
  );
}
