import { Outlet } from 'react-router-dom';
import type { ModuleDef } from '@/config/navigation';
import { usePermissions } from '@/hooks/usePermission';
import { RouteTabs } from '@/components/ui';

/** Module chrome: white sub-tab bar under the header + grey canvas with 8px gutter. */
export function ModuleLayout({ module }: { module: ModuleDef }) {
  const { can } = usePermissions();
  const tabs = module.tabs.filter((t) => can(t.permission));
  return (
    <>
      {tabs.length > 1 && (
        <div className="shrink-0 border-b border-line-subtle bg-white px-2 md:px-6">
          <RouteTabs tabs={tabs} ariaLabel={`${module.label} sections`} />
        </div>
      )}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-2 p-2">
        <Outlet />
      </div>
    </>
  );
}

/** Settings pages: no tab bar; content in a white panel on the canvas. */
export function SettingsLayout() {
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-2 p-2">
      <Outlet />
    </div>
  );
}
