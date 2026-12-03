import { PageHeader } from '@/components/ui';
import { brand } from '@/config/brand';
import { ButtonsSection, DisplaySection, FormsSection, FoundationsSection, NavigationSection, PickersSection } from './sections/BasicsSections';
import { CardsSection, OverlaysSection, TableSection } from './sections/DataSections';
import { ChartsSection, FeedbackSection, MapSection, PermissionsSection } from './sections/VisualSections';

const TOC = [
  ['foundations', 'Foundations'],
  ['buttons', 'Buttons'],
  ['forms', 'Form controls'],
  ['pickers', 'Dates & search'],
  ['badges', 'Badges & avatars'],
  ['navigation', 'Navigation'],
  ['cards', 'Cards & stats'],
  ['table', 'Data table'],
  ['overlays', 'Overlays'],
  ['feedback', 'Feedback states'],
  ['charts', 'Charts'],
  ['map', 'Map'],
  ['permissions', 'Permissions'],
] as const;

/** Living component reference. Every example uses the same components the modules use. */
export default function DesignSystemPage() {
  return (
    <div className="flex flex-col gap-2 p-2">
      <PageHeader title={`${brand.name} design system`} subtitle="Shared components with synthetic sample data" />
      <nav aria-label="Design system sections" className="sticky top-0 z-20 -mx-2 overflow-x-auto border-b border-line-subtle bg-canvas/95 px-2 py-2 backdrop-blur">
        <ul className="flex gap-1">
          {TOC.map(([id, label]) => (
            <li key={id}>
              <a href={`#${id}`} className="inline-flex h-8 items-center whitespace-nowrap rounded-full px-3 text-sm text-ink-tab hover:bg-white hover:text-ink">
                {label}
              </a>
            </li>
          ))}
        </ul>
      </nav>
      <FoundationsSection />
      <ButtonsSection />
      <FormsSection />
      <PickersSection />
      <DisplaySection />
      <NavigationSection />
      <CardsSection />
      <TableSection />
      <OverlaysSection />
      <FeedbackSection />
      <ChartsSection />
      <MapSection />
      <PermissionsSection />
    </div>
  );
}
