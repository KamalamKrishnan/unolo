import { describe, expect, it } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { StaticSessionProvider } from '@/contexts/SessionContext';
import { makeSession } from '@/test/fixtures';
import { TooltipProvider } from '@/components/ui';
import { Sidebar } from './Sidebar';

function renderSidebar(role: 'ADMIN' | 'MARKETING_PERSON', path = '/') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <StaticSessionProvider session={makeSession(role)}>
        <TooltipProvider>
          <Sidebar collapsed={false} onToggleCollapsed={() => {}} />
        </TooltipProvider>
      </StaticSessionProvider>
    </MemoryRouter>,
  );
}

describe('Sidebar permissions', () => {
  it('admin sees every module and settings', () => {
    renderSidebar('ADMIN');
    const nav = screen.getByRole('complementary', { name: 'Main navigation' });
    for (const label of ['Dashboard', 'Attendance', 'Leaves', 'Organization', 'Tasks', 'Targets', 'Order', 'Expenses', 'Clients & Sites', 'Reports', 'Settings'])
      expect(within(nav).getByRole('link', { name: label })).toBeInTheDocument();
  });

  it('marketing person does not see organization or settings, but sees reports', () => {
    renderSidebar('MARKETING_PERSON');
    const nav = screen.getByRole('complementary', { name: 'Main navigation' });
    expect(within(nav).queryByRole('link', { name: 'Organization' })).toBeNull();
    expect(within(nav).getByRole('link', { name: 'Reports' })).toBeInTheDocument();
    expect(within(nav).queryByRole('link', { name: 'Settings' })).toBeNull();
    expect(within(nav).getByRole('link', { name: 'Tasks' })).toBeInTheDocument();
  });

  it('marks the active module for nested routes', () => {
    renderSidebar('ADMIN', '/attendance/muster');
    expect(screen.getByRole('link', { name: 'Attendance' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('link', { name: 'Dashboard' })).not.toHaveAttribute('aria-current');
  });

  it('hides modules switched off for the company', () => {
    render(
      <MemoryRouter>
        <StaticSessionProvider session={makeSession('ADMIN', ['dashboard', 'settings'])}>
          <TooltipProvider>
            <Sidebar collapsed={false} onToggleCollapsed={() => {}} />
          </TooltipProvider>
        </StaticSessionProvider>
      </MemoryRouter>,
    );
    expect(screen.queryByRole('link', { name: 'Tasks' })).toBeNull();
    expect(screen.getByRole('link', { name: 'Dashboard' })).toBeInTheDocument();
  });

  it('switches to the settings menu under /settings', () => {
    renderSidebar('ADMIN', '/settings/custom-fields');
    expect(screen.getByRole('link', { name: /back to app/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Custom Fields' })).toHaveAttribute('aria-current', 'page');
  });
});

describe('Sidebar shell', () => {
  const renderWith = (collapsed: boolean, onToggle = () => {}) =>
    render(
      <MemoryRouter>
        <StaticSessionProvider session={makeSession('ADMIN')}>
          <TooltipProvider>
            <Sidebar collapsed={collapsed} onToggleCollapsed={onToggle} />
          </TooltipProvider>
        </StaticSessionProvider>
      </MemoryRouter>,
    );

  it('shows the Trackora brand, never the organization name', () => {
    const session = makeSession('ADMIN');
    renderWith(false);
    const nav = screen.getByRole('complementary', { name: 'Main navigation' });
    expect(within(nav).getByRole('link', { name: 'Trackora home' })).toHaveTextContent('Trackora');
    expect(within(nav).queryByText(session.company.name)).toBeNull();
    expect(within(nav).queryByText(session.company.name.toUpperCase())).toBeNull();
  });

  it.each([false, true])('has one collapse control, at the bottom (collapsed=%s)', async (collapsed) => {
    let toggled = 0;
    renderWith(collapsed, () => toggled++);
    const nav = screen.getByRole('complementary', { name: 'Main navigation' });
    const toggles = within(nav).getAllByRole('button', { name: /(collapse|expand) sidebar/i });
    expect(toggles).toHaveLength(1);
    expect(toggles[0]).toHaveAccessibleName(collapsed ? 'Expand sidebar' : 'Collapse sidebar');
    // The control is in the last section of the sidebar, after the navigation.
    const sections = Array.from(nav.children).filter((el) => el.tagName !== 'DIALOG');
    expect(sections.at(-1)?.contains(toggles[0]!)).toBe(true);
    expect(nav.querySelector('nav')?.contains(toggles[0]!)).toBe(false);
    toggles[0]!.click();
    expect(toggled).toBe(1);
  });

  it('keeps every navigation label reachable when collapsed', () => {
    renderWith(true);
    for (const label of ['Dashboard', 'Attendance', 'Reports', 'Settings']) expect(screen.getByRole('link', { name: label })).toBeInTheDocument();
  });
});
