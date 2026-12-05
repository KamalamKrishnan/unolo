import { useEffect, useState } from 'react';
import { receiptTemplateSchema, type ReceiptTemplateDTO } from '@fieldops/shared';
import { Button, Card, ConfirmDialog, ErrorState, Modal, SkeletonText, TextareaField, TextField, useToast } from '@/components/ui';
import { ReceiptView, SAMPLE_RECEIPT, type ReceiptField } from '@/components/orders';
import { ApiError } from '@/services/api';
import { useReceiptTemplate, useResetReceiptTemplate, useSaveReceiptTemplate } from '@/services/orders';

type Draft = Pick<ReceiptTemplateDTO, 'title' | 'companyName' | 'address' | 'terms'>;
const LABELS: Record<ReceiptField, string> = { title: 'Receipt title', companyName: 'Company name', address: 'Company address', terms: 'Terms and conditions' };
const LIMITS: Record<ReceiptField, number> = { title: 60, companyName: 100, address: 300, terms: 2000 };

/** Edits one text of the receipt; the change is kept in the draft until SAVE. */
function FieldModal({ field, value, onClose, onDone }: { field: ReceiptField | null; value: string; onClose: () => void; onDone: (v: string) => void }) {
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!field) return;
    setText(value);
    setError(null);
  }, [field, value]);
  if (!field) return null;
  const multiline = field === 'address' || field === 'terms';
  const apply = () => {
    const r = receiptTemplateSchema.shape[field].safeParse(text);
    if (!r.success) return setError(r.error.issues[0]?.message ?? 'Check this value');
    onDone(text.trim());
    onClose();
  };
  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title={`Edit ${LABELS[field].toLowerCase()}`}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={apply}>Done</Button>
        </>
      }
    >
      {multiline ? (
        <TextareaField label={LABELS[field]} rows={field === 'terms' ? 6 : 3} maxLength={LIMITS[field]} showCount value={text} onChange={(e) => setText(e.target.value)} error={error ?? undefined} />
      ) : (
        <TextField label={LABELS[field]} required maxLength={LIMITS[field]} showCount value={text} onChange={(e) => setText(e.target.value)} error={error ?? undefined} />
      )}
    </Modal>
  );
}

export default function ReceiptTemplatePage() {
  const q = useReceiptTemplate();
  const save = useSaveReceiptTemplate();
  const reset = useResetReceiptTemplate();
  const toast = useToast();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [editing, setEditing] = useState<ReceiptField | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);

  useEffect(() => {
    if (q.data && !draft) setDraft({ title: q.data.title, companyName: q.data.companyName, address: q.data.address, terms: q.data.terms });
  }, [q.data, draft]);

  const dirty = !!(draft && q.data && (['title', 'companyName', 'address', 'terms'] as const).some((k) => (draft[k] ?? '') !== (q.data[k] ?? '')));
  const onSave = async () => {
    if (!draft) return;
    try {
      const t = await save.mutateAsync(draft);
      setDraft({ title: t.title, companyName: t.companyName, address: t.address, terms: t.terms });
      toast.success('Receipt template saved');
    } catch (e) {
      toast.error('Could not save the template', e instanceof ApiError ? e.message : undefined);
    }
  };
  const onReset = async () => {
    const t = await reset.mutateAsync();
    setDraft({ title: t.title, companyName: t.companyName, address: t.address, terms: t.terms });
    toast.success('Receipt template reset to default');
  };

  return (
    <Card className="flex flex-col gap-4 p-4">
      <div className="flex flex-wrap items-center justify-end gap-2">
        {dirty && <span className="mr-auto text-sm text-ink-muted">Unsaved changes</span>}
        <Button onClick={() => void onSave()} loading={save.isPending} disabled={!dirty}>
          Save
        </Button>
        <Button variant="danger" onClick={() => setConfirmReset(true)} disabled={!q.data || q.data.isDefault}>
          Reset to Default
        </Button>
      </div>
      {q.error ? (
        <ErrorState description={q.error.message} onRetry={() => void q.refetch()} />
      ) : !q.data || !draft ? (
        <SkeletonText lines={12} />
      ) : (
        <>
          <p className="text-sm text-ink-muted">Click a pencil to change a text. The preview uses sample data; the logo comes from Settings → Account.</p>
          <ReceiptView template={{ ...draft, logoUrl: q.data.logoUrl }} order={SAMPLE_RECEIPT} onEdit={setEditing} />
        </>
      )}
      <FieldModal field={editing} value={editing && draft ? (draft[editing] ?? '') : ''} onClose={() => setEditing(null)} onDone={(v) => editing && setDraft((d) => (d ? { ...d, [editing]: v || null } : d))} />
      <ConfirmDialog
        open={confirmReset}
        onOpenChange={setConfirmReset}
        title="Reset the receipt template?"
        message="The title, company name, address and terms go back to the defaults."
        confirmLabel="Reset to Default"
        tone="danger"
        onConfirm={onReset}
      />
    </Card>
  );
}
