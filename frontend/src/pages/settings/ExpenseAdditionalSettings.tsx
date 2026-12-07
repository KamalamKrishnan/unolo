import { useEffect, useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import type { z } from 'zod';
import { expenseSettingsSchema } from '@fieldops/shared';
import { Button, Checkbox, ErrorState, SkeletonText, TextField, useToast } from '@/components/ui';
import { FormError } from '@/components/clients';
import { usePermissions } from '@/hooks/usePermission';
import { applyApiErrors } from '@/lib/forms';
import { useExpenseSettings, useSaveExpenseSettings } from '@/services/expenses';
import { SettingsCard } from './AccountModulesPages';

type In = z.input<typeof expenseSettingsSchema>;
type Out = z.output<typeof expenseSettingsSchema>;
const FIELDS = ['managerApproval', 'pendingOverdueDays', 'approvedOverdueDays', 'submissionWindowDays'] as const;

/**
 * Settings → Expense → Additional Settings. The reference page rendered blank during the audit, so these
 * options are inferred from what the rest of the module needs: approval routing, the overdue thresholds
 * behind the overview cards, and how far back a claim may be dated.
 */
export function ExpenseAdditionalSettings() {
  const toast = useToast();
  const { can } = usePermissions();
  const canEdit = can('settings:edit');
  const q = useExpenseSettings();
  const save = useSaveExpenseSettings();
  const [formError, setFormError] = useState<string | null>(null);
  const { register, control, handleSubmit, reset, setError, formState } = useForm<In, unknown, Out>({ resolver: zodResolver(expenseSettingsSchema) });
  useEffect(() => {
    if (q.data) reset(q.data);
  }, [q.data, reset]);

  const onSubmit = handleSubmit(async (v) => {
    setFormError(null);
    try {
      reset(await save.mutateAsync(v));
      toast.success('Expense settings saved');
    } catch (e) {
      setFormError(applyApiErrors(e, setError, [...FIELDS]));
    }
  });
  const days = (name: (typeof FIELDS)[1 | 2 | 3], label: string, hint: string, max: number) => (
    <TextField label={label} type="number" min={1} max={max} step={1} required disabled={!canEdit} hint={hint} error={formState.errors[name]?.message} {...register(name, { valueAsNumber: true })} />
  );

  return (
    <SettingsCard title="Additional Settings" description="How claims are routed for approval, when they count as overdue, and how far back they can be dated.">
      <div className="p-5">
        {q.isPending ? (
          <SkeletonText lines={6} />
        ) : q.error ? (
          <ErrorState description={q.error.message} onRetry={() => void q.refetch()} />
        ) : (
          <form onSubmit={onSubmit} noValidate className="flex max-w-2xl flex-col gap-5" aria-label="Additional expense settings">
            <FormError message={formError} />
            <Controller
              control={control}
              name="managerApproval"
              render={({ field }) => (
                <Checkbox
                  label={
                    <span>
                      Send claims to the reporting manager first
                      <span className="block text-xs text-ink-muted">When the employee's reporting manager can approve expenses, they approve first and an admin then decides. Otherwise claims go straight to admins.</span>
                    </span>
                  }
                  checked={!!field.value}
                  disabled={!canEdit}
                  onChange={(e) => field.onChange(e.target.checked)}
                />
              )}
            />
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              {days('pendingOverdueDays', 'Pending claims are overdue after (days)', 'Counted from submission. 1 to 90.', 90)}
              {days('approvedOverdueDays', 'Approved claims are overdue after (days)', 'Approved but unpaid, counted from approval. 1 to 90.', 90)}
              {days('submissionWindowDays', 'Claims can be dated up to (days back)', 'Older expense dates are refused. 1 to 365.', 365)}
            </div>
            {canEdit && (
              <div>
                <Button type="submit" loading={formState.isSubmitting} disabled={!formState.isDirty}>
                  Save
                </Button>
              </div>
            )}
          </form>
        )}
      </div>
    </SettingsCard>
  );
}
