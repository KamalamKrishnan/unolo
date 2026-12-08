import { useEffect, useState, type ComponentType } from 'react';
import { Link } from 'react-router-dom';
import { differenceInCalendarDays, format } from 'date-fns';
import { Bell, CalendarDays, Clock, ClipboardList, LocateOff, MapPin, Receipt, ShoppingCart, type LucideProps } from 'lucide-react';
import { NOTIFICATION_CATEGORIES, NOTIFICATION_CATEGORY_LABELS, type NotificationCategory, type NotificationCountsDTO, type NotificationDTO } from '@fieldops/shared';
import { cn } from '@/lib/cn';
import { Button, EmptyState, ErrorState, IconButton, Modal, Popover, Skeleton, Switch, useToast } from '@/components/ui';
import {
  useMarkAllNotificationsRead,
  useMarkNotificationRead,
  useNotificationPreferences,
  useNotifications,
  useSaveNotificationPreferences,
  useUnreadNotifications,
} from '@/services/notifications';

export const CATEGORY_ICONS: Record<NotificationCategory, ComponentType<LucideProps>> = {
  leaves: CalendarDays,
  attendance: Clock,
  expense: Receipt,
  geofence: MapPin,
  gps: LocateOff,
  orders: ShoppingCart,
  tasks: ClipboardList,
};

/* ---------------- Time ---------------- */

/** "Just now", "5 min ago", "3 h ago", then the clock time (today/yesterday headings say the day) or the date. */
export function relativeTime(iso: string, now = new Date()) {
  const d = new Date(iso);
  const min = Math.floor((now.getTime() - d.getTime()) / 60_000);
  if (min < 1) return 'Just now';
  if (min < 60) return `${min} min ago`;
  if (min < 6 * 60) return `${Math.floor(min / 60)} h ago`;
  return format(d, differenceInCalendarDays(now, d) <= 1 ? 'h:mm a' : 'dd MMM, h:mm a');
}

export function dayHeading(iso: string, now = new Date()) {
  const days = differenceInCalendarDays(now, new Date(iso));
  if (days <= 0) return 'Today';
  if (days === 1) return 'Yesterday';
  return format(new Date(iso), now.getFullYear() === new Date(iso).getFullYear() ? 'EEE, dd MMM' : 'dd MMM yyyy');
}

/** Consecutive notifications under one day heading (the list is newest first). */
export function groupByDay(items: NotificationDTO[], now = new Date()) {
  const groups: { label: string; items: NotificationDTO[] }[] = [];
  for (const n of items) {
    const label = dayHeading(n.createdAt, now);
    const last = groups[groups.length - 1];
    if (last?.label === label) last.items.push(n);
    else groups.push({ label, items: [n] });
  }
  return groups;
}

/** Re-renders every minute so relative times stay current. */
function useNow() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(t);
  }, []);
  return now;
}

/* ---------------- Pieces ---------------- */

type CategoryFilter = NotificationCategory | 'all';

export function CategoryChips({ categories, value, onChange, unread }: { categories: NotificationCategory[]; value: CategoryFilter; onChange: (c: CategoryFilter) => void; unread?: NotificationCountsDTO }) {
  const chips: { key: CategoryFilter; label: string; count?: number }[] = [
    { key: 'all', label: 'All', count: unread?.total },
    ...NOTIFICATION_CATEGORIES.filter((c) => categories.includes(c)).map((c) => ({ key: c, label: NOTIFICATION_CATEGORY_LABELS[c], count: unread?.byCategory[c] })),
  ];
  return (
    <div role="group" aria-label="Filter notifications by category" className="flex flex-wrap gap-2">
      {chips.map((c) => (
        <button
          key={c.key}
          type="button"
          aria-pressed={value === c.key}
          onClick={() => onChange(c.key)}
          className={cn(
            'inline-flex h-7 items-center gap-1.5 rounded-full border px-3 text-xs transition-colors',
            value === c.key ? 'border-primary bg-primary/10 text-info-ink' : 'border-line-input text-ink hover:bg-gray-50',
          )}
        >
          {c.label}
          {!!c.count && (
            <span className="rounded-full bg-primary px-1.5 text-[10px] font-semibold leading-4 text-white" aria-label={`${c.count} unread`}>
              {c.count > 99 ? '99+' : c.count}
            </span>
          )}
        </button>
      ))}
    </div>
  );
}

function NotificationRow({ n, now, onOpen, showToggle }: { n: NotificationDTO; now: Date; onOpen?: () => void; showToggle?: boolean }) {
  const mark = useMarkNotificationRead();
  const toast = useToast();
  const Icon = CATEGORY_ICONS[n.category] ?? Bell;
  const unread = !n.readAt;
  const setRead = (read: boolean) => mark.mutate({ id: n.id, read }, { onError: (e) => toast.error('Could not update the notification', e.message) });
  return (
    <li className={cn('group relative flex gap-3 px-4 py-3 transition-colors hover:bg-gray-50', unread && 'bg-primary/[0.04]')}>
      <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-gray-100 text-ink-muted">
        <Icon aria-hidden className="h-4 w-4" />
      </span>
      <div className="min-w-0 flex-1">
        <Link
          to={n.link}
          onClick={() => {
            if (unread) setRead(true);
            onOpen?.();
          }}
          className="block rounded outline-none after:absolute after:inset-0 focus-visible:ring-2 focus-visible:ring-primary"
        >
          <span className={cn('block text-sm text-ink', unread ? 'font-semibold' : 'font-medium')}>
            {unread && <span className="sr-only">Unread: </span>}
            {n.title}
          </span>
          <span className="mt-0.5 line-clamp-2 block break-words text-sm text-ink-muted">{n.body}</span>
        </Link>
        <span className="mt-1 flex items-center gap-2 text-xs text-ink-muted">
          <span>{NOTIFICATION_CATEGORY_LABELS[n.category]}</span>
          <span aria-hidden>·</span>
          <time dateTime={n.createdAt} title={format(new Date(n.createdAt), 'dd-MM-yyyy h:mm a')}>
            {relativeTime(n.createdAt, now)}
          </time>
        </span>
      </div>
      <div className="relative z-[1] flex shrink-0 flex-col items-end gap-1">
        {unread && <span aria-hidden className="mt-1.5 h-2 w-2 rounded-full bg-primary" />}
        {showToggle && (
          <Button variant="link" size="sm" className="text-xs" disabled={mark.isPending} onClick={() => setRead(unread)}>
            {unread ? 'Mark as read' : 'Mark as unread'}
          </Button>
        )}
      </div>
    </li>
  );
}

function FeedSkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <div aria-busy="true" aria-label="Loading notifications" className="space-y-4 px-4 py-4">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex gap-3">
          <Skeleton className="h-8 w-8 rounded-full" />
          <div className="flex-1 space-y-2">
            <Skeleton className="h-3.5 w-2/3" />
            <Skeleton className="h-3 w-full" />
          </div>
        </div>
      ))}
    </div>
  );
}

/** The grouped, paged list used by the bell and the full page. */
export function NotificationFeed({
  category,
  unreadOnly,
  limit,
  enabled = true,
  showToggle,
  onOpen,
  onLoaded,
  maxPages,
}: {
  category: CategoryFilter;
  unreadOnly?: boolean;
  limit?: number;
  enabled?: boolean;
  showToggle?: boolean;
  onOpen?: () => void;
  onLoaded?: (categories: NotificationCategory[]) => void;
  /** Stop offering "Load more" after this many pages (the bell shows only recent ones). */
  maxPages?: number;
}) {
  const now = useNow();
  const q = useNotifications({ category: category === 'all' ? undefined : category, unread: unreadOnly, limit }, enabled);
  const first = q.data?.pages[0];
  useEffect(() => {
    if (first) onLoaded?.(first.categories);
  }, [first, onLoaded]);

  if (q.isPending) return <FeedSkeleton />;
  if (q.isError) return <ErrorState compact title="Could not load notifications" onRetry={() => void q.refetch()} />;
  const items = q.data.pages.flatMap((p) => p.data);
  if (!items.length)
    return (
      <EmptyState
        compact
        icon={<Bell strokeWidth={1.5} />}
        title={unreadOnly ? 'No unread notifications' : 'No notifications'}
        description={unreadOnly ? 'You are all caught up.' : 'Requests, approvals and alerts that need your attention will appear here.'}
        className="py-10"
      />
    );
  const canMore = q.hasNextPage && (!maxPages || q.data.pages.length < maxPages);
  return (
    <div>
      {groupByDay(items, now).map((g) => (
        <section key={g.label} aria-label={g.label}>
          <h3 className="sticky top-0 z-[2] border-y border-line-subtle bg-gray-50 px-4 py-1.5 text-xs font-semibold uppercase tracking-wide text-ink-muted">{g.label}</h3>
          <ul className="divide-y divide-line-subtle">
            {g.items.map((n) => (
              <NotificationRow key={n.id} n={n} now={now} onOpen={onOpen} showToggle={showToggle} />
            ))}
          </ul>
        </section>
      ))}
      {canMore && (
        <div className="flex justify-center border-t border-line-subtle py-3">
          <Button variant="outline" size="sm" loading={q.isFetchingNextPage} onClick={() => void q.fetchNextPage()}>
            Load more
          </Button>
        </div>
      )}
    </div>
  );
}

export function MarkAllReadButton({ category, disabled, size = 'sm', variant = 'link' }: { category: CategoryFilter; disabled?: boolean; size?: 'sm' | 'md'; variant?: 'link' | 'outline' }) {
  const all = useMarkAllNotificationsRead();
  const toast = useToast();
  return (
    <Button
      variant={variant}
      size={size}
      disabled={disabled || all.isPending}
      onClick={() =>
        all.mutate(category === 'all' ? undefined : category, {
          onSuccess: (r) => toast.success(r.updated ? `${r.updated} notification${r.updated === 1 ? '' : 's'} marked as read` : 'Nothing to mark as read'),
          onError: (e) => toast.error('Could not mark notifications as read', e.message),
        })
      }
    >
      Mark all as read
    </Button>
  );
}

/* ---------------- Preferences ---------------- */

export function NotificationPreferencesDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const prefs = useNotificationPreferences(open);
  const save = useSaveNotificationPreferences();
  const toast = useToast();
  const [muted, setMuted] = useState<NotificationCategory[]>([]);
  useEffect(() => {
    if (open && prefs.data) setMuted(prefs.data.muted);
  }, [open, prefs.data]);
  const dirty = !!prefs.data && [...muted].sort().join() !== [...prefs.data.muted].sort().join();
  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      dismissible={!save.isPending}
      title="Notification preferences"
      description="Choose which in-app notifications you receive. Turning a category off stops new ones; existing notifications stay."
      footer={
        <>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={save.isPending}>
            Cancel
          </Button>
          <Button
            loading={save.isPending}
            disabled={!dirty}
            onClick={() =>
              save.mutate(muted, {
                onSuccess: () => {
                  toast.success('Preferences saved');
                  onOpenChange(false);
                },
                onError: (e) => toast.error('Could not save preferences', e.message),
              })
            }
          >
            Save
          </Button>
        </>
      }
    >
      {prefs.isPending ? (
        <FeedSkeleton rows={3} />
      ) : prefs.isError ? (
        <ErrorState compact title="Could not load preferences" onRetry={() => void prefs.refetch()} />
      ) : (
        <ul className="divide-y divide-line-subtle">
          {prefs.data.categories.map((c) => {
            const Icon = CATEGORY_ICONS[c];
            return (
              <li key={c} className="flex items-center justify-between gap-4 py-3">
                <span className="flex items-center gap-3 text-sm text-ink">
                  <Icon aria-hidden className="h-4 w-4 text-ink-muted" />
                  {NOTIFICATION_CATEGORY_LABELS[c]}
                </span>
                <Switch
                  ariaLabel={`${NOTIFICATION_CATEGORY_LABELS[c]} notifications`}
                  checked={!muted.includes(c)}
                  onCheckedChange={(on) => setMuted((m) => (on ? m.filter((x) => x !== c) : [...m, c]))}
                />
              </li>
            );
          })}
        </ul>
      )}
      <p className="mt-3 text-xs text-ink-muted">Notifications are shown in the panel only. Email and SMS delivery are not configured.</p>
    </Modal>
  );
}

/* ---------------- Bell ---------------- */

export function NotificationsPopover() {
  const [open, setOpen] = useState(false);
  const [category, setCategory] = useState<CategoryFilter>('all');
  const [categories, setCategories] = useState<NotificationCategory[]>([]);
  const [prefsOpen, setPrefsOpen] = useState(false);
  const unread = useUnreadNotifications();
  const total = unread.data?.total ?? 0;
  const close = () => setOpen(false);
  return (
    <>
      <Popover
        open={open}
        onOpenChange={setOpen}
        align="end"
        ariaLabel="Notifications"
        className="flex w-[min(400px,calc(100vw-16px))] flex-col p-0"
        trigger={<IconButton label={`Notifications, ${total} unread`} icon={<Bell />} badge={total || undefined} />}
      >
        <div className="flex items-center justify-between gap-2 border-b border-line-subtle px-4 py-3">
          <h2 className="text-base font-medium">Notifications</h2>
          <div className="flex items-center gap-3">
            <MarkAllReadButton category={category} disabled={!total} />
            <Button
              variant="link"
              size="sm"
              onClick={() => {
                close();
                setPrefsOpen(true);
              }}
            >
              Edit Preferences
            </Button>
          </div>
        </div>
        <div className="border-b border-line-subtle px-4 py-3">
          <CategoryChips categories={categories} value={category} onChange={setCategory} unread={unread.data} />
        </div>
        <div className="max-h-[min(440px,60dvh)] overflow-auto">
          <NotificationFeed category={category} limit={10} enabled={open} maxPages={3} onOpen={close} onLoaded={setCategories} />
        </div>
        <div className="border-t border-line-subtle px-4 py-2.5 text-center">
          <Link to="/notifications" onClick={close} className="text-sm font-medium text-primary hover:underline">
            View all notifications
          </Link>
        </div>
      </Popover>
      <NotificationPreferencesDialog open={prefsOpen} onOpenChange={setPrefsOpen} />
    </>
  );
}
