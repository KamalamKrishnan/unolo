import { useRef, useState } from 'react';
import { FileText, Image as ImageIcon, Loader2, Paperclip, X } from 'lucide-react';
import { FILE_RULES, type FilePurpose, type StoredFileDTO } from '@fieldops/shared';
import { Button, IconButton } from '@/components/ui';
import { api, ApiError } from '@/services/api';

const readDataUrl = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(new Error('The file could not be read.'));
    r.readAsDataURL(file);
  });

export const fileSizeLabel = (n: number) => (n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${Math.round(n / 1024)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);

/** Uploads one file to shared storage; returns the draft to attach when the form is saved. */
export async function uploadFile(purpose: FilePurpose, file: File): Promise<StoredFileDTO> {
  const rule = FILE_RULES[purpose];
  if (file.size > rule.maxBytes) throw new Error(`${file.name} is too large (${rule.label}).`);
  if (!(rule.types as readonly string[]).includes(file.type)) throw new Error(`${file.name}: use ${rule.label}.`);
  return api.post<StoredFileDTO>('/files', { purpose, name: file.name, dataUrl: await readDataUrl(file) });
}

/** Links to stored files. Downloads go through the authenticated /files endpoint. */
export function FileList({ files, onRemove, disabled }: { files: StoredFileDTO[]; onRemove?: (id: string) => void; disabled?: boolean }) {
  if (!files.length) return null;
  return (
    <ul className="flex flex-col gap-1">
      {files.map((f) => (
        <li key={f.id} className="flex items-center gap-2 rounded-md border border-line px-2 py-1 text-sm">
          {f.mime === 'application/pdf' ? <FileText className="h-4 w-4 shrink-0 text-ink-muted" aria-hidden /> : <ImageIcon className="h-4 w-4 shrink-0 text-ink-muted" aria-hidden />}
          <a href={f.url} target="_blank" rel="noreferrer" className="min-w-0 flex-1 truncate text-primary hover:underline">
            {f.name}
          </a>
          <span className="shrink-0 text-xs text-ink-muted">{fileSizeLabel(f.size)}</span>
          {onRemove && !disabled && <IconButton label={`Remove ${f.name}`} icon={<X />} variant="ghost" size="sm" onClick={() => onRemove(f.id)} />}
        </li>
      ))}
    </ul>
  );
}

/** A labelled file picker that uploads straight away and keeps the uploaded files in `value`. */
export function FileUploadField({
  label,
  purpose,
  value,
  onChange,
  max = 3,
  disabled,
  error,
  hint,
  accept,
}: {
  label: string;
  purpose: FilePurpose;
  value: StoredFileDTO[];
  onChange: (files: StoredFileDTO[]) => void;
  max?: number;
  disabled?: boolean;
  error?: string;
  hint?: string;
  accept?: string;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const rule = FILE_RULES[purpose];
  const pick = async (list: FileList | null) => {
    if (!list?.length) return;
    setUploadError(null);
    const files = Array.from(list).slice(0, Math.max(0, max - value.length));
    setBusy(true);
    const done: StoredFileDTO[] = [];
    try {
      for (const f of files) done.push(await uploadFile(purpose, f));
    } catch (e) {
      setUploadError(e instanceof ApiError ? (e.fields?.file ?? e.message) : (e as Error).message);
    } finally {
      setBusy(false);
      if (done.length) onChange([...value, ...done]);
      if (input.current) input.current.value = '';
    }
  };
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-sm font-medium text-ink">{label}</span>
      <FileList files={value} onRemove={(id) => onChange(value.filter((f) => f.id !== id))} disabled={disabled} />
      {value.length < max && !disabled && (
        <div>
          <input ref={input} type="file" className="sr-only" aria-label={label} accept={accept ?? rule.types.join(',')} multiple={max - value.length > 1} onChange={(e) => void pick(e.target.files)} />
          <Button type="button" variant="outline" size="sm" leftIcon={busy ? <Loader2 className="animate-spin" /> : <Paperclip />} disabled={busy} onClick={() => input.current?.click()}>
            {busy ? 'Uploading…' : 'Attach file'}
          </Button>
        </div>
      )}
      <p className="text-xs text-ink-muted">{hint ?? `${rule.label}; at most ${max}.`}</p>
      {(uploadError || error) && (
        <p role="alert" className="text-xs text-danger-ink">
          {uploadError ?? error}
        </p>
      )}
    </div>
  );
}

/** A single image (e.g. a product picture): preview, replace and remove. */
export function ImageField({ label, purpose, url, onUploaded, onRemove, disabled }: { label: string; purpose: FilePurpose; url: string | null; onUploaded: (f: StoredFileDTO) => void; onRemove: () => void; disabled?: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pick = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    setBusy(true);
    try {
      onUploaded(await uploadFile(purpose, file));
    } catch (e) {
      setError(e instanceof ApiError ? (e.fields?.file ?? e.message) : (e as Error).message);
    } finally {
      setBusy(false);
      if (input.current) input.current.value = '';
    }
  };
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-sm font-medium text-ink">{label}</span>
      <div className="flex items-center gap-3">
        <div className="flex h-20 w-20 shrink-0 items-center justify-center overflow-hidden rounded-md border border-line bg-gray-50">
          {url ? <img src={url} alt={label} className="h-full w-full object-cover" /> : <ImageIcon className="h-6 w-6 text-ink-muted" aria-hidden />}
        </div>
        {!disabled && (
          <div className="flex flex-wrap gap-2">
            <input ref={input} type="file" className="sr-only" aria-label={label} accept={FILE_RULES[purpose].types.join(',')} onChange={(e) => void pick(e.target.files?.[0])} />
            <Button type="button" variant="outline" size="sm" leftIcon={busy ? <Loader2 className="animate-spin" /> : <ImageIcon />} disabled={busy} onClick={() => input.current?.click()}>
              {url ? 'Replace' : 'Upload image'}
            </Button>
            {url && (
              <Button type="button" variant="ghost" size="sm" onClick={onRemove}>
                Remove
              </Button>
            )}
          </div>
        )}
      </div>
      <p className="text-xs text-ink-muted">{FILE_RULES[purpose].label}.</p>
      {error && (
        <p role="alert" className="text-xs text-danger-ink">
          {error}
        </p>
      )}
    </div>
  );
}

/** A small thumbnail for tables. */
export function Thumb({ url, alt }: { url: string | null; alt: string }) {
  return (
    <span className="flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded border border-line bg-gray-50">
      {url ? <img src={url} alt={alt} loading="lazy" className="h-full w-full object-cover" /> : <ImageIcon className="h-4 w-4 text-ink-muted" aria-hidden />}
    </span>
  );
}
