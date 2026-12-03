import { useEffect, useMemo, useRef, useState } from 'react';
import { useBlocker, useNavigate, useParams } from 'react-router-dom';
import { Controller, useForm, useWatch } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import type { z } from 'zod';
import { CalendarCheck, Info, KeyRound, ListPlus, MapPin, UserRound } from 'lucide-react';
import { employeeInputSchema, type EmployeeDTO } from '@fieldops/shared';
import {
  Avatar,
  Badge,
  Button,
  Card,
  Checkbox,
  ConfirmDialog,
  DatePicker,
  ErrorState,
  PageHeader,
  PhoneField,
  Select,
  Skeleton,
  Switch,
  TextField,
  Tooltip,
  useToast,
} from '@/components/ui';
import { InviteLinkDialog, type InviteLink } from '@/components/org/InviteLinkDialog';
import { usePermissions } from '@/hooks/usePermission';
import { applyApiErrors } from '@/lib/forms';
import { cn } from '@/lib/cn';
import { useEmployee, useOrgOptions, useSaveEmployee } from '@/services/organization';

type FormIn = z.input<typeof employeeInputSchema>;
type FormOut = z.output<typeof employeeInputSchema>;

const SECTIONS = [
  { key: 'basic', label: 'Basic Details', icon: UserRound, fields: ['firstName', 'lastName', 'countryCode', 'phone', 'email', 'reportingManagerId', 'internalId'] },
  { key: 'additional', label: 'Additional Details', icon: Info, fields: ['teamId', 'designationId', 'joiningDate'] },
  { key: 'leave', label: 'Leave & Holidays', icon: CalendarCheck, fields: ['leavePolicyId', 'holidayPlanId'] },
  { key: 'custom', label: 'Custom Fields', icon: ListPlus, fields: ['customFields'] },
  { key: 'access', label: 'Login & Access', icon: KeyRound, fields: ['loginAccess'] },
] as const;
type SectionKey = (typeof SECTIONS)[number]['key'];

/** Sections from the reference that need modules not built yet. Shown, but not clickable. */
const LATER = [{ label: 'Work Location', icon: MapPin, needs: 'Sites (Clients & Sites module)' }];

const FIELD_NAMES = SECTIONS.flatMap((s) => s.fields as readonly string[]);

const emptyValues = (managerId = ''): FormIn => ({
  firstName: '',
  lastName: '',
  email: '',
  countryCode: '+91',
  phone: '',
  reportingManagerId: managerId,
  internalId: '',
  teamId: null,
  designationId: null,
  joiningDate: null,
  active: true,
  loginAccess: false,
  leavePolicyId: null,
  holidayPlanId: null,
  customFields: {},
});

const fromDTO = (e: EmployeeDTO): FormIn => ({
  firstName: e.firstName,
  lastName: e.lastName,
  email: e.email,
  countryCode: e.countryCode,
  phone: e.phone,
  reportingManagerId: e.reportingManager?.id ?? '',
  internalId: e.internalId ?? '',
  teamId: e.team?.id ?? null,
  designationId: e.designation?.id ?? null,
  joiningDate: e.joiningDate,
  active: e.active,
  loginAccess: e.loginAccess,
  leavePolicyId: e.leavePolicy?.id ?? null,
  holidayPlanId: e.holidayPlan?.id ?? null,
  customFields: e.customFields ?? {},
});

const NONE = '__none__';

export default function EmployeeFormPage() {
  const { id } = useParams();
  const isNew = !id || id === 'new';
  const navigate = useNavigate();
  const toast = useToast();
  const { can } = usePermissions();
  const readOnly = isNew ? !can('organization:create') : !can('organization:edit');

  const existing = useEmployee(isNew ? undefined : id);
  const options = useOrgOptions();
  const save = useSaveEmployee();

  const [section, setSection] = useState<SectionKey>('basic');
  const [formError, setFormError] = useState<string | null>(null);
  const [invites, setInvites] = useState<InviteLink[]>([]);
  // A ref (not state) so the navigation blocker sees it immediately after a successful save.
  const leaving = useRef(false);

  const form = useForm<FormIn, unknown, FormOut>({ resolver: zodResolver(employeeInputSchema), defaultValues: emptyValues(), mode: 'onTouched' });
  const { register, control, handleSubmit, reset, setError, formState } = form;
  const { errors, isDirty, isSubmitting } = formState;

  // Load the record (or default the manager to the first admin for a new employee).
  // Load each employee into the form once; a background refetch must not overwrite edits in progress.
  const loadedFor = useRef<string | null>(null);
  useEffect(() => {
    if (!isNew && existing.data && loadedFor.current !== existing.data.id) {
      loadedFor.current = existing.data.id;
      reset(fromDTO(existing.data));
    }
  }, [isNew, existing.data, reset]);
  useEffect(() => {
    if (isNew && options.data && !form.getValues('reportingManagerId')) form.setValue('reportingManagerId', options.data.managers[0]?.id ?? '', { shouldDirty: false, shouldValidate: form.formState.isSubmitted });
  }, [isNew, options.data, form]);

  const blocker = useBlocker(({ currentLocation, nextLocation }) => isDirty && !leaving.current && currentLocation.pathname !== nextLocation.pathname);

  const [first, last, active, loginAccess] = useWatch({ control, name: ['firstName', 'lastName', 'active', 'loginAccess'] });
  const displayName = `${first ?? ''} ${last ?? ''}`.trim() || (isNew ? 'New employee' : (existing.data?.name ?? ''));

  const sectionErrors = useMemo(() => {
    const out = new Set<SectionKey>();
    for (const s of SECTIONS) if (s.fields.some((f) => errors[f as keyof FormIn])) out.add(s.key);
    if (errors.customFields && Object.keys(errors.customFields).length) out.add('custom');
    return out;
  }, [errors]);

  const onSubmit = handleSubmit(
    async (values) => {
      setFormError(null);
      try {
        const res = await save.mutateAsync({ id: isNew ? undefined : id, input: values });
        leaving.current = true;
        reset(fromDTO(res.employee));
        toast.success(isNew ? 'Employee added' : 'Employee updated', res.employee.name);
        if (res.inviteUrl) setInvites([{ name: res.employee.name, url: res.inviteUrl }]);
        else navigate('/organization/employees');
      } catch (e) {
        const cfKeys = (options.data?.customFields ?? []).map((f) => `customFields.${f.id}`);
        setFormError(applyApiErrors(e, setError, [...FIELD_NAMES, ...cfKeys]));
        const firstBad = SECTIONS.find((s) => s.fields.some((f) => form.getFieldState(f as keyof FormIn).error));
        if (firstBad) setSection(firstBad.key);
      }
    },
    (errs) => {
      const firstBad = SECTIONS.find((s) => s.fields.some((f) => errs[f as keyof FormIn]));
      if (firstBad) setSection(firstBad.key);
    },
  );

  const idx = SECTIONS.findIndex((s) => s.key === section);
  const managerOptions = (options.data?.managers ?? []).map((m) => ({ value: m.id, label: m.name }));
  const withNone = (xs: { id: string; name: string }[] | undefined, noneLabel: string) => [{ value: NONE, label: noneLabel }, ...(xs ?? []).map((x) => ({ value: x.id, label: x.name }))];

  if (!isNew && existing.isPending)
    return (
      <div className="flex flex-col gap-2 p-2">
        <Skeleton className="h-16 w-full" />
        <Skeleton className="h-96 w-full" />
      </div>
    );
  if (!isNew && existing.error)
    return (
      <Card className="m-2">
        <ErrorState title="Couldn't load this employee" description={existing.error.message} onRetry={() => void existing.refetch()} />
      </Card>
    );

  return (
    <form onSubmit={onSubmit} noValidate className="flex min-h-full min-w-0 flex-col">
      <PageHeader
        variant="bar"
        backTo="/organization/employees"
        backLabel="Back to employees"
        title={isNew ? 'New employee' : displayName}
        subtitle={isNew ? 'Add a new member to the roster' : readOnly ? 'View employee details' : 'Edit employee details'}
      />

      <div className="flex min-w-0 flex-1 flex-col gap-3 p-3 lg:flex-row lg:items-start">
        {/* Left: identity card + section navigation */}
        <Card className="w-full shrink-0 lg:sticky lg:top-3 lg:w-[256px]">
          <div className="flex flex-col items-center gap-1 border-b border-line-subtle px-4 py-5 text-center">
            <Avatar name={isNew && !first && !last ? '?' : displayName} size="xl" />
            <p className="mt-2 max-w-full truncate text-sm font-medium">{displayName}</p>
            {!isNew && existing.data && <p className="font-mono text-xs text-ink-muted">User ID {existing.data.userCode}</p>}
            <Badge tone={active ? 'success' : 'neutral'} dot className="mt-1">
              {active ? 'Active' : 'Inactive'}
            </Badge>
          </div>
          <nav aria-label="Employee form sections" className="relative flex gap-1 overflow-x-auto p-2 lg:flex-col">
            {SECTIONS.map((s) => (
              <button
                key={s.key}
                type="button"
                onClick={() => setSection(s.key)}
                aria-current={section === s.key ? 'step' : undefined}
                className={cn(
                  'flex h-10 shrink-0 items-center gap-3 rounded-lg px-3 text-sm transition-colors',
                  section === s.key ? 'bg-primary/10 text-info-ink' : 'text-ink hover:bg-gray-50',
                )}
              >
                <s.icon className="h-4 w-4" aria-hidden />
                <span className="flex-1 whitespace-nowrap text-left">{s.label}</span>
                {sectionErrors.has(s.key) && <span className="h-2 w-2 rounded-full bg-danger" aria-label="has errors" />}
              </button>
            ))}
            {LATER.map((s) => (
              <Tooltip key={s.label} content={`Available once ${s.needs} are set up.`} side="right">
                <span tabIndex={0} aria-disabled="true" className="relative flex h-10 shrink-0 cursor-not-allowed items-center gap-3 rounded-lg px-3 text-sm text-ink-muted">
                  <s.icon className="h-4 w-4" aria-hidden />
                  <span className="flex-1 whitespace-nowrap text-left">{s.label}</span>
                  <span className="sr-only">(not available yet)</span>
                </span>
              </Tooltip>
            ))}
          </nav>
          <div className="flex items-center justify-between border-t border-line-subtle px-4 py-3">
            <span className="text-sm">Active</span>
            <Controller control={control} name="active" render={({ field }) => <Switch ariaLabel="Active" checked={!!field.value} onCheckedChange={field.onChange} disabled={readOnly} />} />
          </div>
        </Card>

        {/* Right: current section */}
        <Card className="min-w-0 flex-1 p-5">
          {formError && (
            <p role="alert" className="mb-4 rounded-md border border-danger/30 bg-danger-soft px-3 py-2 text-sm text-danger-ink">
              {formError}
            </p>
          )}
          <fieldset disabled={readOnly} className="min-w-0">
            {section === 'basic' && (
              <>
                <h2 className="text-base font-medium">Basic Details</h2>
                <p className="mb-5 text-xs text-ink-muted">Identity and contact details.</p>
                <div className="grid grid-cols-1 gap-x-4 gap-y-4 md:grid-cols-2">
                  <TextField label="First name" required placeholder="e.g. Anita" maxLength={45} showCount error={errors.firstName?.message} {...register('firstName')} />
                  <TextField label="Last name" required placeholder="e.g. Rao" maxLength={45} showCount error={errors.lastName?.message} {...register('lastName')} />
                  <Controller
                    control={control}
                    name="phone"
                    render={({ field }) => (
                      <PhoneField
                        label="Phone"
                        required
                        countryCode={form.watch('countryCode')}
                        onCountryCodeChange={(v) => form.setValue('countryCode', v, { shouldDirty: true })}
                        phone={field.value ?? ''}
                        onPhoneChange={field.onChange}
                        onBlur={field.onBlur}
                        error={errors.phone?.message ?? errors.countryCode?.message}
                        disabled={readOnly}
                      />
                    )}
                  />
                  <TextField label="Email address" required type="email" autoComplete="off" placeholder="name@company.com" maxLength={60} showCount error={errors.email?.message} {...register('email')} />
                  <Controller
                    control={control}
                    name="reportingManagerId"
                    render={({ field }) => (
                      <Select
                        label="Reporting manager"
                        required
                        placeholder={options.isPending ? 'Loading…' : 'Choose an admin'}
                        value={field.value || undefined}
                        onValueChange={field.onChange}
                        options={managerOptions}
                        error={errors.reportingManagerId?.message}
                        disabled={readOnly}
                      />
                    )}
                  />
                  <TextField label="Internal Employee ID" placeholder="e.g. EMP0042" maxLength={45} showCount error={errors.internalId?.message} {...register('internalId')} />
                  <TextField label="User ID" readOnly disabled value={existing.data?.userCode ?? ''} placeholder="Auto-generated" hint="Generated automatically when the employee is saved." />
                </div>
              </>
            )}

            {section === 'additional' && (
              <>
                <h2 className="text-base font-medium">Additional Details</h2>
                <p className="mb-5 text-xs text-ink-muted">Team, role and employment dates.</p>
                <div className="grid grid-cols-1 gap-x-4 gap-y-4 md:grid-cols-2">
                  <Controller
                    control={control}
                    name="teamId"
                    render={({ field }) => (
                      <Select label="Team" value={field.value ?? NONE} onValueChange={(v) => field.onChange(v === NONE ? null : v)} options={withNone(options.data?.teams, 'No team')} error={errors.teamId?.message} disabled={readOnly} />
                    )}
                  />
                  <Controller
                    control={control}
                    name="designationId"
                    render={({ field }) => (
                      <Select
                        label="Designation"
                        value={field.value ?? NONE}
                        onValueChange={(v) => field.onChange(v === NONE ? null : v)}
                        options={withNone(options.data?.designations, 'No designation')}
                        error={errors.designationId?.message}
                        disabled={readOnly}
                      />
                    )}
                  />
                  <Controller
                    control={control}
                    name="joiningDate"
                    render={({ field }) => (
                      <DatePicker
                        label="Joining date"
                        value={field.value ? new Date(`${field.value}T00:00:00`) : undefined}
                        onChange={(d) => field.onChange(d ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` : null)}
                        error={errors.joiningDate?.message}
                        disabled={readOnly}
                      />
                    )}
                  />
                </div>
              </>
            )}

            {section === 'leave' && (
              <>
                <h2 className="text-base font-medium">Leave & Holidays</h2>
                <p className="mb-5 text-xs text-ink-muted">Which leave allowances and holidays apply to this employee. Manage them in Settings → Leaves & Holidays.</p>
                <div className="grid grid-cols-1 gap-x-4 gap-y-4 md:grid-cols-2">
                  <Controller
                    control={control}
                    name="leavePolicyId"
                    render={({ field }) => (
                      <Select label="Leave policy" value={field.value ?? NONE} onValueChange={(v) => field.onChange(v === NONE ? null : v)} options={withNone(options.data?.leavePolicies, 'No leave policy')} error={errors.leavePolicyId?.message} disabled={readOnly} />
                    )}
                  />
                  <Controller
                    control={control}
                    name="holidayPlanId"
                    render={({ field }) => (
                      <Select label="Holiday plan" value={field.value ?? NONE} onValueChange={(v) => field.onChange(v === NONE ? null : v)} options={withNone(options.data?.holidayPlans, 'No holiday plan')} error={errors.holidayPlanId?.message} disabled={readOnly} />
                    )}
                  />
                </div>
              </>
            )}

            {section === 'custom' && (
              <>
                <h2 className="text-base font-medium">Custom Fields</h2>
                <p className="mb-5 text-xs text-ink-muted">Extra details your company collects. Manage them in Settings → Custom Fields.</p>
                {(options.data?.customFields ?? []).length === 0 ? (
                  <p className="rounded-lg border border-dashed border-line-input px-4 py-6 text-center text-sm text-ink-muted">No custom fields are set up yet.</p>
                ) : (
                  <div className="grid grid-cols-1 gap-x-4 gap-y-4 md:grid-cols-2">
                    {(options.data?.customFields ?? []).map((f) => {
                      const name = `customFields.${f.id}` as const;
                      const err = (errors.customFields as Record<string, { message?: string }> | undefined)?.[f.id]?.message;
                      if (f.type === 'text') return <TextField key={f.id} label={f.name} required={f.required} maxLength={500} error={err} {...register(name, { setValueAs: (v) => (v === '' ? null : v) })} />;
                      if (f.type === 'number')
                        return <TextField key={f.id} label={f.name} required={f.required} inputMode="decimal" error={err} {...register(name, { setValueAs: (v) => (v === '' || v === null ? null : Number(v)) })} />;
                      return (
                        <Controller
                          key={f.id}
                          control={control}
                          name={name}
                          render={({ field }) => {
                            if (f.type === 'checkbox')
                              return (
                                <div className="flex flex-col gap-1 pt-7">
                                  <Checkbox label={f.name + (f.required ? ' *' : '')} checked={field.value === true} onChange={(e) => field.onChange(e.target.checked)} disabled={readOnly} />
                                  {err && (
                                    <p role="alert" className="text-xs text-danger-ink">
                                      {err}
                                    </p>
                                  )}
                                </div>
                              );
                            if (f.type === 'date')
                              return (
                                <DatePicker
                                  label={f.name}
                                  required={f.required}
                                  value={typeof field.value === 'string' ? new Date(`${field.value}T00:00:00`) : undefined}
                                  onChange={(d) => field.onChange(d ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` : null)}
                                  error={err}
                                  disabled={readOnly}
                                />
                              );
                            return (
                              <Select
                                label={f.name}
                                required={f.required}
                                value={typeof field.value === 'string' ? field.value : NONE}
                                onValueChange={(v) => field.onChange(v === NONE ? null : v)}
                                options={[{ value: NONE, label: '—' }, ...f.options.map((o) => ({ value: o, label: o }))]}
                                error={err}
                                disabled={readOnly}
                              />
                            );
                          }}
                        />
                      );
                    })}
                  </div>
                )}
              </>
            )}

            {section === 'access' && (
              <>
                <h2 className="text-base font-medium">Login & Access</h2>
                <p className="mb-5 text-xs text-ink-muted">Panel access for this employee, with the Marketing Person role.</p>
                <div className="flex flex-col gap-4">
                  <div className="flex items-start justify-between gap-4 rounded-lg border border-line p-4">
                    <div>
                      <p className="text-sm font-medium">Panel login</p>
                      <p className="mt-1 max-w-md text-sm text-ink-muted">
                        Lets the employee sign in to this panel to see their own attendance, tasks, clients, orders and expenses. You get a one-time link to share so they can set their password.
                      </p>
                    </div>
                    <Controller
                      control={control}
                      name="loginAccess"
                      render={({ field }) => <Switch ariaLabel="Panel login" checked={!!field.value} onCheckedChange={field.onChange} disabled={readOnly || !active} />}
                    />
                  </div>
                  {!active && <p className="text-sm text-ink-muted">Inactive employees can't have a login. Turn on Active first.</p>}
                  {!isNew && existing.data && (
                    <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-sm">
                      <dt className="text-ink-muted">Login status</dt>
                      <dd>{existing.data.invitePending ? <Badge tone="warning">Invite pending</Badge> : existing.data.loginAccess ? <Badge tone="success">Enabled</Badge> : <Badge tone="neutral">No access</Badge>}</dd>
                      <dt className="text-ink-muted">Mobile device</dt>
                      <dd>{existing.data.deviceBound ? 'Linked to a device' : 'No device linked'}</dd>
                    </dl>
                  )}
                  {loginAccess && !isNew && existing.data && !existing.data.loginAccess && (
                    <p className="text-sm text-info-ink">Saving will create a login and show you the sign-in link.</p>
                  )}
                </div>
              </>
            )}
          </fieldset>
        </Card>
      </div>

      <footer className="sticky bottom-0 z-10 flex flex-wrap items-center justify-between gap-2 border-t border-line bg-white px-6 py-3">
        <Button variant="outline" onClick={() => navigate('/organization/employees')}>
          {readOnly ? 'Close' : 'Cancel'}
        </Button>
        <div className="flex gap-2">
          <Button variant="ghost" className="bg-gray-100" disabled={idx <= 0} onClick={() => setSection(SECTIONS[idx - 1]!.key)}>
            Previous
          </Button>
          <Button variant="outline" disabled={idx >= SECTIONS.length - 1} onClick={() => setSection(SECTIONS[idx + 1]!.key)}>
            Next
          </Button>
          {!readOnly && (
            <Button type="submit" loading={isSubmitting} disabled={options.isPending}>
              Save
            </Button>
          )}
        </div>
      </footer>

      <ConfirmDialog
        open={blocker.state === 'blocked'}
        onOpenChange={(o) => !o && blocker.state === 'blocked' && blocker.reset()}
        title="Discard unsaved changes?"
        message="You have changes that haven't been saved."
        confirmLabel="Discard"
        tone="warning"
        onConfirm={() => {
          if (blocker.state === 'blocked') blocker.proceed();
        }}
      />
      <InviteLinkDialog
        links={invites}
        onClose={() => {
          setInvites([]);
          navigate('/organization/employees');
        }}
      />
    </form>
  );
}
