import { useEffect, useState } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import * as RD from '@radix-ui/react-dialog';
import { Sidebar } from './Sidebar';
import { Header } from './Header';
import { AnnouncementModal } from '@/components/announcements';

const COLLAPSE_KEY = 'fo.sidebar.collapsed';

function readCollapsed(): boolean {
  try {
    return localStorage.getItem(COLLAPSE_KEY) === '1';
  } catch {
    return false;
  }
}

/** Sidebar + header + routed content. ≥768px: fixed sidebar (collapsible). <768px: overlay drawer. */
export function AppLayout() {
  const [collapsed, setCollapsed] = useState(readCollapsed);
  const [mobileOpen, setMobileOpen] = useState(false);
  const { pathname } = useLocation();

  useEffect(() => setMobileOpen(false), [pathname]);

  const toggle = () =>
    setCollapsed((c) => {
      try {
        localStorage.setItem(COLLAPSE_KEY, c ? '0' : '1');
      } catch {
        /* storage unavailable: keep in-memory state */
      }
      return !c;
    });

  return (
    <div className="flex h-full min-h-0">
      <a href="#main" className="sr-only z-[90] rounded-md bg-white px-3 py-2 text-sm text-primary focus:not-sr-only focus:fixed focus:left-2 focus:top-2">
        Skip to content
      </a>
      <div className="hidden h-full shrink-0 md:block">
        <Sidebar collapsed={collapsed} onToggleCollapsed={toggle} />
      </div>

      <RD.Root open={mobileOpen} onOpenChange={setMobileOpen}>
        <RD.Portal>
          <RD.Overlay className="fixed inset-0 z-50 bg-black/40 animate-fade-in md:hidden" />
          <RD.Content className="fixed inset-y-0 left-0 z-50 shadow-overlay outline-none animate-slide-in-left md:hidden">
            <RD.Title className="sr-only">Navigation</RD.Title>
            <RD.Description className="sr-only">Main navigation menu</RD.Description>
            <Sidebar collapsed={false} onToggleCollapsed={toggle} mobile onClose={() => setMobileOpen(false)} />
          </RD.Content>
        </RD.Portal>
      </RD.Root>

      <div className="flex min-w-0 flex-1 flex-col">
        <Header onOpenMobileNav={() => setMobileOpen(true)} />
        <main id="main" tabIndex={-1} className="flex min-h-0 flex-1 flex-col overflow-y-auto outline-none">
          <Outlet />
        </main>
      </div>
      <AnnouncementModal />
    </div>
  );
}
