import { ClipboardCheck, Receipt, Route, ShoppingCart } from 'lucide-react';
import type { EmployeeActivity } from '@fieldops/shared';
import { Avatar, ButtonLink, Card, CardSkeleton, EmptyState, ErrorState, Tag } from '@/components/ui';
import { BatteryIndicator, GpsIndicator, PunchLine, placeText, SOURCE_LABEL, timeAgo, useNow } from '@/components/dashboard';
import { LiveToolbar, useLiveFilters } from '@/components/dashboard/LiveToolbar';
import { useLiveLocations, useTodayActivity } from '@/services/dashboard';
import { usePermissions } from '@/hooks/usePermission';
import { timelineHref } from './LiveLocationPage';

const NO_TEAMS = [] as string[];

/** Same live data as Live Location, as a grid of cards (no map). */
export default function CardViewPage() {
  const q = useLiveLocations({ teamId: NO_TEAMS });
  const activity = useTodayActivity();
  const now = useNow();
  const filters = useLiveFilters(q.data);
  const d = q.data;
  const toolbar = <LiveToolbar title="Employees" filters={filters} data={d} fetching={q.isFetching} onRefresh={() => void q.refetch()} now={now} />;

  let body;
  if (q.error && !d) body = <Card><ErrorState onRetry={() => void q.refetch()} description={q.error.message} /></Card>;
  else if (!d)
    body = (
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <CardSkeleton key={i} height={190} />
        ))}
      </div>
    );
  else if (filters.filtered.length === 0) body = <Card><EmptyState title="No employees match" description="Change or clear the filters." /></Card>;
  else
    body = (
      <ul aria-label="Employees" className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
        {filters.filtered.map((r) => {
          const l = r.lastLocation;
          const src = r.punchSource ? SOURCE_LABEL[r.punchSource] : undefined;
          return (
            <li key={r.employee.id}>
              <Card as="article" aria-label={r.employee.name} className="flex h-full flex-col gap-3 p-3">
                <div className="flex items-start gap-3">
                  <Avatar name={r.employee.name} />
                  <div className="min-w-0 flex-1">
                    <h2 className="truncate text-sm font-medium text-ink">{r.employee.name}</h2>
                    <p className="truncate text-xs text-ink-muted">
                      {r.employee.code}
                      {r.team ? ` · ${r.team}` : ''}
                    </p>
                  </div>
                  {src && <Tag>{src}</Tag>}
                </div>
                <PunchLine row={r} today={d.today} />
                <ActivityBadges a={activity.data?.employees[r.employee.id]} known={!!activity.data} />
                <dl className="grid grid-cols-3 gap-2 text-xs">
                  <div>
                    <dt className="text-ink-muted">Battery</dt>
                    <dd>
                      <BatteryIndicator level={l?.battery} />
                    </dd>
                  </div>
                  <div>
                    <dt className="text-ink-muted">GPS</dt>
                    <dd>
                      <GpsIndicator on={l?.gpsOn} />
                    </dd>
                  </div>
                  <div>
                    <dt className="text-ink-muted">Last seen</dt>
                    <dd className="text-ink">{l ? timeAgo(l.at, now) : '—'}</dd>
                  </div>
                </dl>
                <p className="line-clamp-2 flex-1 text-xs text-ink">{l ? placeText(l) : <span className="text-ink-muted">No location yet</span>}</p>
                <ButtonLink to={timelineHref(r.employee.id, d.today)} size="sm" variant="outline" leftIcon={<Route />} className="self-start" aria-label={`Timeline of ${r.employee.name}`}>
                  Timeline
                </ButtonLink>
              </Card>
            </li>
          );
        })}
      </ul>
    );

  return (
    <>
      {toolbar}
      {body}
    </>
  );
}

/** Today's activity on a card; modules the user can't view are not sent by the server. */
function ActivityBadges({ a, known }: { a: EmployeeActivity | undefined; known: boolean }) {
  const { can } = usePermissions();
  if (!known || !(can('tasks:view') || can('orders:view') || can('expenses:view'))) return null;
  const items = [
    a?.tasks && { icon: <ClipboardCheck className="size-3.5" />, text: `${a.tasks.completed}/${a.tasks.total} tasks`, label: `${a.tasks.completed} of ${a.tasks.total} tasks completed today` },
    a?.orders && { icon: <ShoppingCart className="size-3.5" />, text: `${a.orders} order${a.orders === 1 ? '' : 's'}`, label: `${a.orders} orders today` },
    a?.expenses && { icon: <Receipt className="size-3.5" />, text: `${a.expenses} expense${a.expenses === 1 ? '' : 's'}`, label: `${a.expenses} expense claims today` },
  ].filter((x): x is { icon: JSX.Element; text: string; label: string } => !!x);
  if (!items.length) return <p className="text-xs text-ink-muted">No activity today</p>;
  return (
    <ul aria-label="Today’s activity" className="flex flex-wrap gap-1.5">
      {items.map((i) => (
        <li key={i.text} aria-label={i.label} className="inline-flex items-center gap-1 rounded-full bg-gray-100 px-2 py-0.5 text-xs text-ink">
          {i.icon}
          {i.text}
        </li>
      ))}
    </ul>
  );
}
