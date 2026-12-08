import { useEffect, useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Download, FileUp } from 'lucide-react';
import { IMPORT_COLUMNS, IMPORT_LABELS, MAX_IMPORT_CHARS, MAX_IMPORT_ROWS, type ImportKind, type ImportResultDTO } from '@fieldops/shared';
import { Button, Modal, useToast } from '@/components/ui';
import { api, ApiError, downloadFile } from '@/services/api';

/**
 * CSV import: download the template, choose a file, check it (nothing is saved), then import.
 * The server saves only when every row is valid.
 */
export function ImportCsvModal({ kind, open, onClose, invalidate }: { kind: ImportKind; open: boolean; onClose: () => void; invalidate: readonly unknown[][] }) {
  const toast = useToast();
  const qc = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<{ name: string; text: string } | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [check, setCheck] = useState<ImportResultDTO | null>(null);
  const label = IMPORT_LABELS[kind];
  const run = useMutation<ImportResultDTO, ApiError, { dryRun: boolean }>({
    mutationFn: ({ dryRun }) => api.post<ImportResultDTO>(`/imports/${kind}`, { csv: file!.text, dryRun }),
  });

  useEffect(() => {
    if (!open) return;
    setFile(null);
    setFileError(null);
    setCheck(null);
    run.reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const pick = async (f: File | undefined) => {
    setCheck(null);
    setFileError(null);
    if (!f) return;
    if (!/\.csv$/i.test(f.name)) return setFileError('Choose a .csv file (in a spreadsheet app use “Save as CSV”).');
    const text = await f.text();
    if (text.length > MAX_IMPORT_CHARS) return setFileError('The file is too large (about 1 MB at most).');
    setFile({ name: f.name, text });
    try {
      setCheck(await run.mutateAsync({ dryRun: true }));
    } catch (e) {
      setFileError(e instanceof ApiError ? e.message : 'Couldn’t check the file.');
    }
  };

  const doImport = async () => {
    try {
      const r = await run.mutateAsync({ dryRun: false });
      await Promise.all(invalidate.map((k) => qc.invalidateQueries({ queryKey: k })));
      if (r.errors.length) {
        setCheck(r);
        if (r.created) toast.success(`${r.created} ${label.noun} imported`, `${r.errors.length} row${r.errors.length === 1 ? '' : 's'} could not be saved`);
        return;
      }
      toast.success(`${r.created} ${label.noun} imported`);
      onClose();
    } catch (e) {
      toast.error('Import failed', e instanceof ApiError ? e.message : undefined);
    }
  };

  const template = async () => {
    try {
      await downloadFile(`/imports/${kind}/template`, `${kind}-import-template.csv`);
    } catch (e) {
      toast.error('Download failed', e instanceof ApiError ? e.message : undefined);
    }
  };

  const ready = !!check && !check.dryRun ? false : !!check && check.errors.length === 0 && check.valid > 0;
  const cols = IMPORT_COLUMNS[kind];
  return (
    <Modal
      open={open}
      onOpenChange={(o) => !o && !run.isPending && onClose()}
      title={label.title}
      size="lg"
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={run.isPending}>
            {check && !check.dryRun ? 'Close' : 'Cancel'}
          </Button>
          <Button onClick={() => void doImport()} disabled={!ready} loading={run.isPending && !!check}>
            {ready ? `Import ${check!.valid} ${label.noun}` : 'Import'}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4 text-sm">
        <p className="text-ink-muted">
          Up to {MAX_IMPORT_ROWS} rows per file. Columns marked * are required; others may be left empty. Nothing is saved unless every row is valid.
        </p>
        <details className="rounded-md border border-line px-3 py-2">
          <summary className="cursor-pointer font-medium">Columns</summary>
          <ul className="mt-2 grid grid-cols-1 gap-1 sm:grid-cols-2">
            {cols.map((c) => (
              <li key={c.key}>
                <span className="font-medium">
                  {c.header}
                  {c.required && <span className="text-danger"> *</span>}
                </span>
                {c.hint && <span className="text-ink-muted"> — {c.hint}</span>}
              </li>
            ))}
          </ul>
        </details>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" leftIcon={<Download />} onClick={() => void template()}>
            Download template
          </Button>
          <input ref={input} type="file" accept=".csv,text/csv" className="sr-only" aria-label="CSV file" onChange={(e) => void pick(e.target.files?.[0]).finally(() => input.current && (input.current.value = ''))} />
          <Button leftIcon={<FileUp />} onClick={() => input.current?.click()} loading={run.isPending && !check}>
            {file ? 'Choose another file' : 'Choose CSV file'}
          </Button>
          {file && <span className="truncate text-ink-muted">{file.name}</span>}
        </div>
        {fileError && (
          <p role="alert" className="rounded-md bg-danger-soft px-3 py-2 text-danger-ink">
            {fileError}
          </p>
        )}
        {check && (
          <section aria-label="Check result" className="flex flex-col gap-2">
            <p role="status">
              {check.dryRun ? 'Checked' : 'Imported'} {check.total} row{check.total === 1 ? '' : 's'}: {check.dryRun ? `${check.valid} ready` : `${check.created} saved`}
              {check.errors.length > 0 && <span className="text-danger-ink">, {check.errors.length} problem{check.errors.length === 1 ? '' : 's'}</span>}.
            </p>
            {check.errors.length > 0 && (
              <div className="max-h-64 overflow-auto rounded-md border border-line">
                <table className="w-full text-left text-xs">
                  <caption className="sr-only">Problems found</caption>
                  <thead className="sticky top-0 bg-gray-50">
                    <tr>
                      <th className="px-3 py-1.5 font-medium">Row</th>
                      <th className="px-3 py-1.5 font-medium">Column</th>
                      <th className="px-3 py-1.5 font-medium">Problem</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line-subtle">
                    {check.errors.slice(0, 200).map((e, i) => (
                      <tr key={i}>
                        <td className="px-3 py-1.5 tabular-nums">{e.row || 'Header'}</td>
                        <td className="px-3 py-1.5">{e.column ?? '—'}</td>
                        <td className="px-3 py-1.5">{e.message}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {check.errors.length > 200 && <p className="text-xs text-ink-muted">Showing the first 200 problems. Fix them and check the file again.</p>}
          </section>
        )}
      </div>
    </Modal>
  );
}
