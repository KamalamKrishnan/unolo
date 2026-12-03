import { useEffect, useState } from 'react';
import { Drawer } from './Drawer';
import { Button } from './Button';
import { MultiSelect } from './MultiSelect';
import { TextField } from './TextField';
import { DateRangePicker, type DateRange } from './DatePicker';

export type FilterField =
  | { key: string; label: string; type: 'multi'; options: { value: string; label: string }[] }
  | { key: string; label: string; type: 'text'; placeholder?: string }
  | { key: string; label: string; type: 'dateRange' };

export type FilterValue = string[] | string | DateRange | undefined;
export type FilterValues = Record<string, FilterValue>;

export interface FilterDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  fields: FilterField[];
  value: FilterValues;
  onApply: (value: FilterValues) => void;
  title?: string;
}

/** Count of filters that currently restrict results (for badges on the filter button). */
export function activeFilterCount(value: FilterValues): number {
  return Object.values(value).filter((v) => {
    if (Array.isArray(v)) return v.length > 0;
    if (typeof v === 'string') return v.trim() !== '';
    return !!v?.from;
  }).length;
}

/**
 * Right-side filter panel (reference: "Close filters" … Clear / Apply).
 * Edits a draft; nothing changes in the list until Apply.
 */
export function FilterDrawer({ open, onOpenChange, fields, value, onApply, title = 'Filters' }: FilterDrawerProps) {
  const [draft, setDraft] = useState<FilterValues>(value);
  // Reset the draft only when the drawer opens, so parent re-renders don't wipe edits in progress.
  useEffect(() => {
    if (open) setDraft(value);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const set = (key: string, v: FilterValue) => setDraft((d) => ({ ...d, [key]: v }));

  return (
    <Drawer
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      width={400}
      footer={
        <>
          <Button variant="outline" onClick={() => setDraft({})}>
            Clear
          </Button>
          <Button
            onClick={() => {
              onApply(draft);
              onOpenChange(false);
            }}
          >
            Apply
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4 px-5 py-4">
        {fields.map((f) => {
          if (f.type === 'multi')
            return <MultiSelect key={f.key} label={f.label} options={f.options} value={(draft[f.key] as string[]) ?? []} onChange={(v) => set(f.key, v)} />;
          if (f.type === 'text')
            return (
              <TextField
                key={f.key}
                label={f.label}
                placeholder={f.placeholder ?? `Search ${f.label.toLowerCase()}`}
                value={(draft[f.key] as string) ?? ''}
                onChange={(e) => set(f.key, e.target.value)}
              />
            );
          return <DateRangePicker key={f.key} label={f.label} value={draft[f.key] as DateRange | undefined} onChange={(v) => set(f.key, v)} />;
        })}
      </div>
    </Drawer>
  );
}
