import { useState, type ReactNode } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { ArrowLeft, Palette, PanelLeftClose, PanelLeftOpen, X } from 'lucide-react';
import { cn } from '@/lib/cn';
import { MODULE_NAV, SECONDARY_NAV, SETTINGS_NAV, moduleForPath, type ModuleDef } from '@/config/navigation';
import { usePermissions } from '@/hooks/usePermission';
import { useSession } from '@/contexts/SessionContext';
import { BrandMark } from '@/components/BrandMark';
import { Badge, Modal, NotConfiguredState, Tooltip } from '@/components/ui';

interface SidebarProps {
  collapsed: boolean;
  onToggleCollapsed: () => void;
  /** Mobile overlay mode: shows a close button instead of collapse. */
  mobile?: boolean;
  onClose?: () => void;
}

const itemBase = 'flex h-9 items-center gap-3 rounded-lg px-2 text-sm transition-colors duration-150 [&>svg]:h-5 [&>svg]:w-5 [&>svg]:shrink-0';
const itemIdle = 'text-nav-idle hover:bg-gray-100 hover:text-ink';
const itemActive = 'bg-nav-active-bg text-nav-active';

function NavItem({ to, icon, label, active, collapsed, onNavigate, end }: { to: string; icon: ReactNode; label: string; active?: boolean; collapsed: boolean; onNavigate?: () => void; end?: boolean }) {
  const link = (
    <NavLink
      to={to}
      end={end}
      onClick={onNavigate}
      aria-current={active ? 'page' : undefined}
      className={({ isActive }) => cn(itemBase, (active ?? isActive) ? itemActive : itemIdle, collapsed && 'justify-center px-0')}
    >
      {icon}
      <span className={cn('truncate', collapsed && 'sr-only')}>{label}</span>
    </NavLink>
  );
  return (
    <li>
      <Tooltip content={label} side="right" disabled={!collapsed}>
        {link}
      </Tooltip>
    </li>
  );
}

export function Sidebar({ collapsed, onToggleCollapsed, mobile, onClose }: SidebarProps) {
  const { pathname } = useLocation();
  const { session } = useSession();
  const { can } = usePermissions();
  const [supportOpen, setSupportOpen] = useState(false);
  const inSettings = pathname === '/settings' || pathname.startsWith('/settings/');
  const activeModule = moduleForPath(pathname);
  const isCollapsed = collapsed && !mobile;

  /** First tab the user may open in a module; hides modules with none. */
  const entryFor = (m: ModuleDef) => m.tabs.find((t) => can(t.permission));

  return (
    <aside
      aria-label="Main navigation"
      className={cn('flex h-full flex-col border-r border-line-subtle bg-white transition-[width] duration-200', isCollapsed ? 'w-sidebar-collapsed' : 'w-sidebar')}
    >
      {/* Brand row */}
      <div className={cn('flex h-header shrink-0 items-center gap-2 px-3', isCollapsed && 'justify-center px-0')}>
        {inSettings && !isCollapsed ? (
          <NavLink to="/" className="flex min-w-0 flex-1 items-center gap-3 rounded-lg px-1 py-1 text-xl font-medium text-ink hover:bg-gray-50" aria-label="Settings, back to app">
            <ArrowLeft aria-hidden className="h-5 w-5 shrink-0" />
            Settings
          </NavLink>
        ) : (
          <div className={cn('flex min-w-0 items-center gap-2', !isCollapsed && 'flex-1')}>
            {session.company.logoUrl ? <img src={session.company.logoUrl} alt="" width={32} height={32} className="h-8 w-8 shrink-0 rounded-lg object-contain" /> : <BrandMark size={32} />}
            {!isCollapsed && <span className="truncate text-sm font-medium uppercase tracking-wide text-ink" title={session.company.name}>{session.company.name}</span>}
          </div>
        )}
        {mobile ? (
          <button type="button" aria-label="Close navigation" onClick={onClose} className="rounded-md p-1.5 text-ink hover:bg-gray-100">
            <X className="h-5 w-5" />
          </button>
        ) : (
          !isCollapsed && (
            <button type="button" aria-label="Collapse sidebar" onClick={onToggleCollapsed} className="rounded-md p-1.5 text-ink hover:bg-gray-100">
              <PanelLeftClose className="h-5 w-5" />
            </button>
          )
        )}
      </div>

      <nav className="scrollbar-thin flex min-h-0 flex-1 flex-col overflow-y-auto px-3 pb-3 pt-2">
        {inSettings ? (
          <ul className="flex flex-col gap-2">
            {SETTINGS_NAV.filter((s) => can(s.permission)).map((s) => (
              <NavItem key={s.path} to={s.path} end={s.path === '/settings'} icon={<s.icon aria-hidden />} label={s.label} collapsed={isCollapsed} onNavigate={onClose} />
            ))}
          </ul>
        ) : (
          <>
            <ul className="flex flex-col gap-2">
              {MODULE_NAV.map((m) => {
                const entry = entryFor(m);
                if (!entry) return null;
                return (
                  <NavItem
                    key={m.key}
                    to={entry.path}
                    icon={<m.icon aria-hidden />}
                    label={m.label}
                    active={activeModule?.key === m.key}
                    collapsed={isCollapsed}
                    onNavigate={onClose}
                  />
                );
              })}
            </ul>
            <div className="my-3 h-px bg-line" />
            <ul className="flex flex-col gap-2">
              <li>
                <Tooltip content={SECONDARY_NAV.support.label} side="right" disabled={!isCollapsed}>
                  <button type="button" onClick={() => setSupportOpen(true)} className={cn(itemBase, itemIdle, 'w-full', isCollapsed && 'justify-center px-0')}>
                    <SECONDARY_NAV.support.icon aria-hidden />
                    <span className={cn('flex-1 truncate text-left', isCollapsed && 'sr-only')}>{SECONDARY_NAV.support.label}</span>
                  </button>
                </Tooltip>
              </li>
              {can(SECONDARY_NAV.settings.permission) && (
                <NavItem to={SECONDARY_NAV.settings.path} icon={<SECONDARY_NAV.settings.icon aria-hidden />} label={SECONDARY_NAV.settings.label} collapsed={isCollapsed} onNavigate={onClose} />
              )}
              {import.meta.env.DEV && <NavItem to="/design-system" icon={<Palette aria-hidden />} label="Design System" collapsed={isCollapsed} onNavigate={onClose} />}
            </ul>
          </>
        )}
      </nav>

      {isCollapsed && (
        <div className="flex justify-center border-t border-line-subtle py-2">
          <button type="button" aria-label="Expand sidebar" onClick={onToggleCollapsed} className="rounded-md p-1.5 text-ink hover:bg-gray-100">
            <PanelLeftOpen className="h-5 w-5" />
          </button>
        </div>
      )}

      <Modal open={supportOpen} onOpenChange={setSupportOpen} title={<span className="flex items-center gap-2">Support <Badge tone="neutral">Not configured</Badge></span>} size="sm">
        <NotConfiguredState name="Support chat" description="No help-desk provider is connected to this workspace, so live support is unavailable." className="py-6" />
      </Modal>
    </aside>
  );
}
