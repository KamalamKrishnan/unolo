import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Bell, CreditCard, LifeBuoy, LogOut, Menu, Settings, UserRound } from 'lucide-react';
import { cn } from '@/lib/cn';
import { useAuth, useSession } from '@/contexts/SessionContext';
import { usePermissions } from '@/hooks/usePermission';
import { Avatar, Badge, Button, Drawer, EmptyState, IconButton, Popover, Tooltip, useToast } from '@/components/ui';

const NOTIFICATION_CATEGORIES = ['Leaves', 'Attendance', 'Expense', 'Geofence', 'GPS'] as const;

function NotificationsPopover() {
  const [category, setCategory] = useState<(typeof NOTIFICATION_CATEGORIES)[number] | 'All'>('All');
  // Stage 3: no notification source exists yet, so the list is genuinely empty.
  const unread = 0;
  return (
    <Popover
      align="end"
      ariaLabel="Notifications"
      className="w-[min(380px,calc(100vw-16px))] p-0"
      trigger={<IconButton label={`Notifications, ${unread} unread`} icon={<Bell />} badge={unread} />}
    >
      <div className="flex items-center justify-between border-b border-line-subtle px-4 py-3">
        <h2 className="text-base font-medium">Notifications</h2>
        <Tooltip content="Notification preferences arrive with Settings in Stage 5">
          <span>
            <Button variant="link" size="sm" disabled>
              Edit Preferences
            </Button>
          </span>
        </Tooltip>
      </div>
      <div role="group" aria-label="Filter notifications by category" className="flex flex-wrap gap-2 px-4 py-3">
        {(['All', ...NOTIFICATION_CATEGORIES] as const).map((c) => (
          <button
            key={c}
            type="button"
            aria-pressed={category === c}
            onClick={() => setCategory(c)}
            className={cn(
              'h-7 rounded-full border px-3 text-xs transition-colors',
              category === c ? 'border-primary bg-primary/10 text-info-ink' : 'border-line-input text-ink hover:bg-gray-50',
            )}
          >
            {c}
          </button>
        ))}
      </div>
      <EmptyState compact title="No notifications" description="Leave, attendance and expense updates will appear here." className="pb-8" />
    </Popover>
  );
}

function AccountDrawer({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const { session } = useSession();
  const { can } = usePermissions();
  const navigate = useNavigate();
  const { user, company } = session;
  const { logout } = useAuth();
  const toast = useToast();
  const [signingOut, setSigningOut] = useState(false);

  const header = (
    <div className="bg-account-header text-white">
      <div className="flex flex-col items-center gap-2 px-6 pb-5 pt-6 text-center">
        <Avatar name={user.name} size="xl" />
        <p className="mt-2 text-base font-semibold">{user.name}</p>
        <p className="break-all text-sm text-white/80">{user.email}</p>
        <Badge tone="info" className="mt-1 bg-white/15 text-white">
          {user.roleLabel} · {company.name}
        </Badge>
      </div>
      <div className="grid grid-cols-2 border-t border-white/15">
        <button
          type="button"
          disabled={!can('settings:view')}
          onClick={() => {
            onOpenChange(false);
            navigate('/settings');
          }}
          className="flex h-12 items-center justify-center gap-2 text-sm font-semibold hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-40"
        >
          <Settings aria-hidden className="h-4 w-4" /> Settings
        </button>
        <button
          type="button"
          disabled={signingOut}
          onClick={async () => {
            setSigningOut(true);
            try {
              await logout();
            } catch {
              toast.error('Could not reach the server', 'You have been signed out on this device.');
            }
            navigate('/login', { replace: true });
          }}
          className="flex h-12 items-center justify-center gap-2 border-l border-white/15 text-sm font-semibold hover:bg-white/10 disabled:cursor-wait disabled:opacity-60"
        >
          <LogOut aria-hidden className="h-4 w-4" /> {signingOut ? 'Signing out…' : 'Log out'}
        </button>
      </div>
    </div>
  );

  return (
    <Drawer open={open} onOpenChange={onOpenChange} title="Account" width={400} header={header}>
      <div className="flex flex-col divide-y divide-line-subtle px-6">
        <section className="py-5">
          <h3 className="mb-3 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-ink-muted">
            Subscription <Badge tone="warning" className="normal-case tracking-normal">{company.plan}</Badge>
          </h3>
          <div className="flex items-center justify-between gap-3 text-sm">
            <span className="flex items-center gap-2 text-ink-muted">
              <CreditCard aria-hidden className="h-4 w-4" /> Billing
            </span>
            <Badge tone="neutral">Not configured</Badge>
          </div>
        </section>
        <section className="py-5">
          <h3 className="mb-3 text-xs font-semibold uppercase tracking-wide text-ink-muted">Need help?</h3>
          <div className="flex items-center justify-between gap-3 text-sm">
            <span className="flex items-center gap-2 text-ink-muted">
              <LifeBuoy aria-hidden className="h-4 w-4" /> Support chat
            </span>
            <Badge tone="neutral">Not configured</Badge>
          </div>
        </section>
        <section className="py-5">
          <h3 className="mb-3 text-xs font-semibold uppercase tracking-wide text-ink-muted">Signed in as</h3>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
            <dt className="text-ink-muted">Role</dt>
            <dd>{user.roleLabel}</dd>
            <dt className="text-ink-muted">Data access</dt>
            <dd>{user.scope === 'all' ? 'Whole company' : 'Own records only'}</dd>
          </dl>
        </section>
      </div>
    </Drawer>
  );
}

export function Header({ onOpenMobileNav }: { onOpenMobileNav: () => void }) {
  const { session } = useSession();
  const [accountOpen, setAccountOpen] = useState(false);
  return (
    <header className="flex h-header shrink-0 items-center gap-3 border-b border-line-subtle bg-white px-3 md:px-4">
      <IconButton label="Open navigation" icon={<Menu />} variant="ghost" className="md:hidden" onClick={onOpenMobileNav} />
      <span className="hidden h-7 items-center rounded-lg border border-line-input px-3 text-sm text-ink sm:inline-flex">{session.company.plan}</span>
      <div className="ml-auto flex items-center gap-3">
        <NotificationsPopover />
        <button
          type="button"
          onClick={() => setAccountOpen(true)}
          aria-label={`Account menu for ${session.user.email}`}
          className="inline-flex h-9 max-w-[280px] items-center gap-2 rounded-lg border border-line-input bg-white px-3 text-sm text-primary transition-colors hover:bg-gray-50"
        >
          <UserRound aria-hidden className="h-4 w-4 shrink-0" />
          <span className="hidden truncate sm:inline">{session.user.email}</span>
        </button>
      </div>
      <AccountDrawer open={accountOpen} onOpenChange={setAccountOpen} />
    </header>
  );
}
