import { useState, type ReactNode } from 'react';
import { NavLink, useLocation, useMatch, useResolvedPath } from 'react-router-dom';
import { ArrowLeft, Palette, PanelLeftClose, PanelLeftOpen, X } from 'lucide-react';
import { cn } from '@/lib/cn';
import { MODULE_NAV, SECONDARY_NAV, SETTINGS_NAV, moduleForPath, type ModuleDef } from '@/config/navigation';
import { usePermissions } from '@/hooks/usePermission';
import { brand } from '@/config/brand';
import { BrandMark } from '@/components/BrandMark';
import { Badge, Modal, NotConfiguredState, Tooltip } from '@/components/ui';

interface SidebarProps {
  collapsed: boolean;
  onToggleCollapsed: () => void;
  /** Mobile overlay mode: shows a close button instead of collapse. */
  mobile?: boolean;
  onClose?: () => void;
}

/** One visual weight for every navigation icon: 20px, 1.75 stroke (lucide outline family). */
const itemBase =
  'group flex h-9 items-center gap-3 rounded-lg px-2.5 text-sm transition-colors duration-150 [&>svg]:h-5 [&>svg]:w-5 [&>svg]:shrink-0 [&>svg]:[stroke-width:1.75] focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary';
const itemIdle = 'text-nav-idle hover:bg-gray-100 hover:text-ink [&>svg]:text-ink-muted hover:[&>svg]:text-ink';
const itemActive = 'bg-primary/10 font-medium text-nav-active [&>svg]:text-primary';

function NavItem({ to, icon, label, active, collapsed, onNavigate, end }: { to: string; icon: ReactNode; label: string; active?: boolean; collapsed: boolean; onNavigate?: () => void; end?: boolean }) {
  // Active state is computed here and passed as a plain string: the tooltip trigger (Radix Slot) merges
  // className as strings, which would turn NavLink's function className into literal text when collapsed.
  const match = useMatch({ path: useResolvedPath(to).pathname, end: !!end });
  const isActive = active ?? !!match;
  return (
    <li>
      <Tooltip content={label} side="right" disabled={!collapsed}>
        <NavLink
          to={to}
          end={end}
          onClick={onNavigate}
          aria-current={isActive ? 'page' : undefined}
          className={cn(itemBase, isActive ? itemActive : itemIdle, collapsed && 'justify-center px-0')}
        >
          {icon}
          <span className={cn('truncate', collapsed && 'sr-only')}>{label}</span>
        </NavLink>
      </Tooltip>
    </li>
  );
}

/** The single collapse/expand control, pinned to the bottom of the sidebar in both states. */
function CollapseToggle({ collapsed, onToggle }: { collapsed: boolean; onToggle: () => void }) {
  const label = collapsed ? 'Expand sidebar' : 'Collapse sidebar';
  const Icon = collapsed ? PanelLeftOpen : PanelLeftClose;
  return (
    <Tooltip content={label} side="right" disabled={!collapsed}>
      <button type="button" onClick={onToggle} aria-label={label} aria-expanded={!collapsed} className={cn(itemBase, itemIdle, 'w-full', collapsed && 'justify-center px-0')}>
        <Icon aria-hidden />
        <span className={cn('truncate', collapsed && 'sr-only')}>Collapse</span>
      </button>
    </Tooltip>
  );
}

export function Sidebar({ collapsed, onToggleCollapsed, mobile, onClose }: SidebarProps) {
  const { pathname } = useLocation();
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
      className={cn('flex h-full flex-col border-r border-line-subtle bg-white transition-[width] duration-200 ease-out', isCollapsed ? 'w-sidebar-collapsed' : 'w-sidebar')}
    >
      {/* Application brand (never the organization name) */}
      <div className={cn('flex h-header shrink-0 items-center gap-2 px-4', isCollapsed && 'justify-center px-0')}>
        <NavLink
          to="/"
          onClick={onClose}
          className={cn('flex min-w-0 items-center gap-2.5 rounded-lg focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary', isCollapsed ? 'justify-center' : 'flex-1')}
          aria-label={`${brand.name} home`}
        >
          <BrandMark size={30} />
          {!isCollapsed && <span className="truncate text-[17px] font-semibold tracking-[-0.02em] text-ink">{brand.name}</span>}
        </NavLink>
        {mobile && (
          <button type="button" aria-label="Close navigation" onClick={onClose} className="rounded-md p-1.5 text-ink-muted hover:bg-gray-100 hover:text-ink">
            <X className="h-5 w-5" strokeWidth={1.75} />
          </button>
        )}
      </div>

      <nav className="scrollbar-thin flex min-h-0 flex-1 flex-col overflow-y-auto px-3 pb-3 pt-1">
        {inSettings ? (
          <ul className="flex flex-col gap-1">
            <NavItem to="/" icon={<ArrowLeft aria-hidden />} label="Back to app" active={false} collapsed={isCollapsed} onNavigate={onClose} />
            {!isCollapsed && <li className="px-2.5 pb-1 pt-3 text-xs font-medium uppercase tracking-wide text-ink-muted">Settings</li>}
            {SETTINGS_NAV.filter((s) => can(s.permission)).map((s) => (
              <NavItem key={s.path} to={s.path} end={s.path === '/settings'} icon={<s.icon aria-hidden />} label={s.label} collapsed={isCollapsed} onNavigate={onClose} />
            ))}
          </ul>
        ) : (
          <>
            <ul className="flex flex-col gap-1">
              {MODULE_NAV.map((m) => {
                const entry = entryFor(m);
                if (!entry) return null;
                return <NavItem key={m.key} to={entry.path} icon={<m.icon aria-hidden />} label={m.label} active={activeModule?.key === m.key} collapsed={isCollapsed} onNavigate={onClose} />;
              })}
            </ul>
            <div className="my-3 h-px bg-line-subtle" />
            <ul className="flex flex-col gap-1">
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

      {!mobile && (
        <div className="shrink-0 border-t border-line-subtle px-3 py-2">
          <CollapseToggle collapsed={isCollapsed} onToggle={onToggleCollapsed} />
        </div>
      )}

      <Modal open={supportOpen} onOpenChange={setSupportOpen} title={<span className="flex items-center gap-2">Support <Badge tone="neutral">Not configured</Badge></span>} size="sm">
        <NotConfiguredState name="Support chat" description="No help-desk provider is connected to this workspace, so live support is unavailable." className="py-6" />
      </Modal>
    </aside>
  );
}
