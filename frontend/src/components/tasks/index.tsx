import { useState } from 'react';
import { MAX_FILES_PER_ITEM, TASK_FILE_FIELD_TYPES, TASK_FILE_PURPOSE, TASK_STATUS_LABELS, type StoredFileDTO, type TaskFieldValue, type TaskStatus, type TaskTemplateSections, type TaskValues } from '@fieldops/shared';
import { FileList, FileUploadField } from '@/components/files';
import { Badge, Checkbox, Select, TextField, type BadgeTone } from '@/components/ui';
import { DatePicker } from '@/components/ui/DatePicker';
import { dateToKey, keyLabel, keyToDate } from '@/components/attendance';

export const TASK_STATUS_TONE: Record<TaskStatus, BadgeTone> = { not_started: 'neutral', delayed: 'warning', in_progress: 'info', completed: 'success' };

export const TaskStatusBadge = ({ status }: { status: TaskStatus }) => (
  <Badge tone={TASK_STATUS_TONE[status]} dot>
    {TASK_STATUS_LABELS[status]}
  </Badge>
);

/** "1h 05m", "45m"; em dash for none. */
export function minutesLabel(m: number | null | undefined) {
  if (m === null || m === undefined) return '—';
  const h = Math.floor(m / 60);
  return h ? `${h}h ${String(m % 60).padStart(2, '0')}m` : `${m}m`;
}

/** "10:00 AM" from "HH:MM". */
export function time12(t: string) {
  const [h, m] = t.split(':').map(Number) as [number, number];
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}

export const scheduleLabel = (t: { date: string; startTime: string; endTime: string }) => `${keyLabel(t.date)}, ${time12(t.startTime)} – ${time12(t.endTime)}`;

const isFileField = (type: string) => (TASK_FILE_FIELD_TYPES as readonly string[]).includes(type);

function valueText(v: TaskFieldValue | undefined, type: string) {
  if (v === undefined) return null;
  if (Array.isArray(v)) return v.join(', ');
  if (typeof v === 'object') return `${v.lat.toFixed(5)}, ${v.lng.toFixed(5)}`;
  if (type === 'date' && typeof v === 'string') return keyLabel(v);
  if (type === 'time' && typeof v === 'string') return time12(v);
  return String(v);
}

/** Submitted form, section by section. */
export function TaskValuesView({ sections, values, files = {} }: { sections: TaskTemplateSections; values: TaskValues; files?: Record<string, StoredFileDTO[]> }) {
  return (
    <div className="flex flex-col gap-4">
      {sections.map((s) => (
        <section key={s.id} aria-label={s.title}>
          <h4 className="mb-1 text-xs font-medium uppercase tracking-wide text-ink-muted">{s.title}</h4>
          <dl className="divide-y divide-line-subtle rounded-md border border-line">
            {s.fields.map((f) => {
              const text = valueText(values[f.id], f.type);
              return (
                <div key={f.id} className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-3 px-3 py-2 text-sm">
                  <dt className="text-ink-muted">{f.label}</dt>
                  <dd className="break-words">
                    {isFileField(f.type) ? files[f.id]?.length ? <FileList files={files[f.id]!} /> : <span className="text-ink-muted">—</span> : (text ?? <span className="text-ink-muted">—</span>)}
                  </dd>
                </div>
              );
            })}
          </dl>
        </section>
      ))}
    </div>
  );
}

type Draft = Record<string, string | string[]>;

/** Turns form drafts into API values: numbers and locations are parsed; blanks are left out. */
export function draftToValues(sections: TaskTemplateSections, draft: Draft): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const f of sections.flatMap((s) => s.fields)) {
    const v = draft[f.id];
    if (v === undefined || v === '' || (Array.isArray(v) && !v.length)) continue;
    if (f.type === 'number') out[f.id] = Number(v);
    else if (f.type === 'location') {
      const [lat, lng] = String(v)
        .split(',')
        .map((x) => Number(x.trim()));
      out[f.id] = { lat, lng };
    } else out[f.id] = v;
  }
  return out;
}

/** Inputs for a template's fields (used by the device simulator to complete a task). */
export function TaskValuesForm({ sections, draft, onChange, errors }: { sections: TaskTemplateSections; draft: Draft; onChange: (d: Draft) => void; errors: Record<string, string> }) {
  const set = (id: string, v: string | string[]) => onChange({ ...draft, [id]: v });
  // Uploaded files per image/file field; the draft keeps their ids.
  const [uploads, setUploads] = useState<Record<string, StoredFileDTO[]>>({});
  return (
    <div className="flex flex-col gap-5">
      {sections.map((s) => (
        <fieldset key={s.id} className="flex flex-col gap-3">
          <legend className="mb-1 text-sm font-medium">{s.title}</legend>
          {s.fields.map((f) => {
            const err = errors[f.id];
            const v = draft[f.id];
            if (f.type === 'image' || f.type === 'file')
              return (
                <FileUploadField
                  key={f.id}
                  label={f.required ? `${f.label} *` : f.label}
                  purpose={TASK_FILE_PURPOSE[f.type]}
                  max={MAX_FILES_PER_ITEM}
                  value={uploads[f.id] ?? []}
                  onChange={(list) => {
                    setUploads({ ...uploads, [f.id]: list });
                    set(f.id, list.map((x) => x.id));
                  }}
                  error={err}
                />
              );
            switch (f.type) {
              case 'dropdown':
                return (
                  <Select
                    key={f.id}
                    label={f.label}
                    required={f.required}
                    error={err}
                    value={typeof v === 'string' && v ? v : undefined}
                    onValueChange={(x) => set(f.id, x)}
                    placeholder="Choose"
                    options={f.options.map((o) => ({ value: o, label: o }))}
                  />
                );
              case 'checkbox': {
                const list = Array.isArray(v) ? v : [];
                return (
                  <fieldset key={f.id} className="flex flex-col gap-1.5" aria-describedby={err ? `${f.id}-err` : undefined}>
                    <legend className="mb-1 text-sm font-medium">
                      {f.label}
                      {f.required && <span className="text-danger"> *</span>}
                    </legend>
                    {f.options.map((o) => (
                      <Checkbox key={o} label={o} checked={list.includes(o)} onChange={(e) => set(f.id, e.target.checked ? [...list, o] : list.filter((x) => x !== o))} />
                    ))}
                    {err && (
                      <p id={`${f.id}-err`} className="text-xs text-danger-ink">
                        {err}
                      </p>
                    )}
                  </fieldset>
                );
              }
              case 'date':
                return <DatePicker key={f.id} label={f.label} required={f.required} error={err} value={typeof v === 'string' && v ? keyToDate(v) : undefined} onChange={(d) => set(f.id, d ? dateToKey(d) : '')} />;
              default:
                return (
                  <TextField
                    key={f.id}
                    label={f.label}
                    required={f.required}
                    error={err}
                    type={f.type === 'number' ? 'number' : f.type === 'time' ? 'time' : f.type === 'contact' ? 'tel' : 'text'}
                    placeholder={f.type === 'location' ? 'Latitude, longitude' : undefined}
                    hint={f.type === 'location' ? 'For example 12.97160, 77.59460' : undefined}
                    value={typeof v === 'string' ? v : ''}
                    onChange={(e) => set(f.id, e.target.value)}
                  />
                );
            }
          })}
        </fieldset>
      ))}
    </div>
  );
}
