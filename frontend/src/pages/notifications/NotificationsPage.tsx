import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { NOTIFICATION_CATEGORIES, type NotificationCategory } from '@fieldops/shared';
import { Button, PageHeader, Switch } from '@/components/ui';
import { CategoryChips, MarkAllReadButton, NotificationFeed, NotificationPreferencesDialog } from '@/components/notifications';
import { useUnreadNotifications } from '@/services/notifications';

/** Every notification of the signed-in user, newest first, with the category and unread filters kept in the URL. */
export default function NotificationsPage() {
  const [sp, setSp] = useSearchParams();
  const raw = sp.get('category');
  const category = NOTIFICATION_CATEGORIES.includes(raw as NotificationCategory) ? (raw as NotificationCategory) : 'all';
  const unreadOnly = sp.get('unread') === 'true';
  const [categories, setCategories] = useState<NotificationCategory[]>([]);
  const [prefsOpen, setPrefsOpen] = useState(false);
  const unread = useUnreadNotifications();
  const set = (k: string, v: string | null) =>
    setSp(
      (p) => {
        const n = new URLSearchParams(p);
        if (v) n.set(k, v);
        else n.delete(k);
        return n;
      },
      { replace: true },
    );
  const unreadInView = category === 'all' ? (unread.data?.total ?? 0) : (unread.data?.byCategory[category] ?? 0);

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-3 p-2 sm:p-4">
      <PageHeader
        title="Notifications"
        subtitle="Requests, approvals and alerts for you"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <MarkAllReadButton category={category} variant="outline" disabled={!unreadInView} />
            <Button variant="outline" size="sm" onClick={() => setPrefsOpen(true)}>
              Edit Preferences
            </Button>
          </div>
        }
      />
      <div className="rounded-lg border border-line bg-white">
        <div className="flex flex-col gap-3 border-b border-line-subtle px-4 py-3 md:flex-row md:items-center md:justify-between">
          <CategoryChips categories={categories} value={category} onChange={(c) => set('category', c === 'all' ? null : c)} unread={unread.data} />
          <Switch label="Unread only" checked={unreadOnly} onCheckedChange={(on) => set('unread', on ? 'true' : null)} size="sm" />
        </div>
        <NotificationFeed category={category} unreadOnly={unreadOnly} showToggle onLoaded={setCategories} />
      </div>
      <NotificationPreferencesDialog open={prefsOpen} onOpenChange={setPrefsOpen} />
    </div>
  );
}
