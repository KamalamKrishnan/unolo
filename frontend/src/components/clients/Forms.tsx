import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Controller, useForm, useWatch, type FieldValues, type Path, type PathValue, type UseFormSetValue } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  CLIENT_VISIBILITY_LABELS,
  CLIENT_VISIBILITIES,
  clientInputSchema,
  DEFAULT_CLIENT_RADIUS,
  DEFAULT_GEOFENCE_RADIUS,
  geofenceInputSchema,
  siteInputSchema,
  type ClientDTO,
  type ClientInput,
  type ClientInputParsed,
  type ClientVisibility,
  type GeofenceDTO,
  type GeofenceInput,
  type GeofenceInputParsed,
  type SiteDTO,
  type SiteInput,
  type SiteInputParsed,
  type TemplateField,
  type TemplateValues,
} from '@fieldops/shared';
import { Button, Checkbox, Drawer, MultiSelect, PhoneField, RadioGroup, Select, Switch, TextareaField, TextField, useToast } from '@/components/ui';
import { usePermissions } from '@/hooks/usePermission';
import { applyApiErrors } from '@/lib/forms';
import { ApiError } from '@/services/api';
import { useClientOptions, useConvertClientTemplate, useSaveClient, useSaveGeofence, useSaveSite, useSiteOptions } from '@/services/clients';
import { FormError, FormSection, LocationFields, numOrNull, PurposeField } from './index';

const radiusNum = (v: unknown) => (v === '' || v === null || v === undefined ? null : Number(v));
const DEFAULT_CODE = '+91';

/** Shared drawer frame: read-only when the caller can't change the record. */
function FormDrawer({
  open,
  onClose,
  title,
  description,
  formId,
  readOnly,
  submitting,
  submitLabel,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  formId: string;
  readOnly: boolean;
  submitting: boolean;
  submitLabel: string;
  children: ReactNode;
}) {
  return (
    <Drawer
      open={open}
      onOpenChange={(o) => !o && !submitting && onClose()}
      title={title}
      description={description}
      width={600}
      footer={
        readOnly ? (
          <Button variant="outline" onClick={onClose}>
            Close
          </Button>
        ) : (
          <>
            <Button variant="outline" onClick={onClose} disabled={submitting}>
              Cancel
            </Button>
            <Button type="submit" form={formId} loading={submitting}>
              {submitLabel}
            </Button>
          </>
        )
      }
    >
      <div className="px-5 py-4">{children}</div>
    </Drawer>
  );
}

/** Location fields wired to a react-hook-form with lat / lng / radius. */
function useLocation<T extends FieldValues & { lat?: number | null; lng?: number | null; radius?: number }>(control: import('react-hook-form').Control<T>, setValue: UseFormSetValue<T>, readOnly: boolean) {
  const lat = useWatch({ control, name: 'lat' as Path<T> }) as number | null | undefined;
  const lng = useWatch({ control, name: 'lng' as Path<T> }) as number | null | undefined;
  const radius = useWatch({ control, name: 'radius' as Path<T> }) as number | null | undefined;
  const onPick = (a: number, b: number) => {
    if (readOnly) return;
    setValue('lat' as Path<T>, a as PathValue<T, Path<T>>, { shouldDirty: true, shouldValidate: true });
    setValue('lng' as Path<T>, b as PathValue<T, Path<T>>, { shouldDirty: true, shouldValidate: true });
  };
  return { lat, lng, radius, onPick };
}

/* ------------------------------------------------------------------ */
/* Client                                                              */
/* ------------------------------------------------------------------ */

const NO_TEMPLATE = '__none__';

/** One template field on the client form. Dates are entered as YYYY-MM-DD (native date input). */
function TemplateValueInput({ field, value, onChange, error, disabled }: { field: TemplateField; value: TemplateValues[string] | undefined; onChange: (v: TemplateValues[string]) => void; error?: string; disabled: boolean }) {
  const common = { label: field.label, required: field.required, error, disabled };
  switch (field.type) {
    case 'checkbox':
      return (
        <div>
          <Checkbox label={field.label} checked={value === true} onChange={(e) => onChange(e.target.checked)} disabled={disabled} />
          {error && <p className="mt-1 text-xs text-danger-ink">{error}</p>}
        </div>
      );
    case 'dropdown':
      return <Select {...common} value={typeof value === 'string' && value ? value : undefined} onValueChange={onChange} options={field.options.map((o) => ({ value: o, label: o }))} placeholder="Choose" />;
    case 'number':
      return <TextField {...common} type="number" value={value === null || value === undefined ? '' : String(value)} onChange={(e) => onChange(e.target.value === '' ? null : Number(e.target.value))} />;
    case 'date':
      return <TextField {...common} type="date" value={typeof value === 'string' ? value : ''} onChange={(e) => onChange(e.target.value || null)} />;
    default:
      return <TextField {...common} maxLength={500} value={value === null || value === undefined ? '' : String(value)} onChange={(e) => onChange(e.target.value)} />;
  }
}

/** Moves a saved client to another template through Settings → Client Templates → Mapping. */
function ConvertTemplate({ client, templates }: { client: ClientDTO; templates: { id: string; name: string }[] }) {
  const convert = useConvertClientTemplate();
  const toast = useToast();
  const [target, setTarget] = useState<string | undefined>();
  const [error, setError] = useState<string | null>(null);
  const others = templates.filter((t) => t.id !== client.template?.id);
  if (!client.template || !others.length) return null;
  const run = async () => {
    if (!target) return setError('Choose a template');
    setError(null);
    try {
      await convert.mutateAsync({ id: client.id, targetTemplateId: target });
      toast.success('Template converted', 'Values were copied through the mapping.');
    } catch (e) {
      setError(e instanceof ApiError ? (Object.values(e.fields ?? {})[0] ?? e.message) : 'Something went wrong. Please try again.');
    }
  };
  return (
    <div className="rounded-md border border-line p-3">
      <p className="text-sm font-medium">Convert template</p>
      <p className="mb-2 text-xs text-ink-muted">Moves this client to another template and copies its values through the mapping set up in Settings → Client Templates. Unsaved changes above are not included.</p>
      <div className="flex flex-wrap items-end gap-2">
        <Select ariaLabel="Convert to template" value={target} onValueChange={setTarget} options={others.map((t) => ({ value: t.id, label: t.name }))} placeholder="Choose template" containerClassName="min-w-48 flex-1" />
        <Button variant="outline" onClick={() => void run()} loading={convert.isPending}>
          Convert
        </Button>
      </div>
      {error && (
        <p role="alert" className="mt-1 text-xs text-danger-ink">
          {error}
        </p>
      )}
    </div>
  );
}

const CLIENT_FIELDS = ['name', 'code', 'visibility', 'visibleTeamIds', 'visibleEmployeeIds', 'contactName', 'countryCode', 'contactNumber', 'email', 'address', 'city', 'state', 'country', 'pincode', 'lat', 'lng', 'radius', 'canOverrideAddress', 'category', 'description'];

export function ClientFormDrawer({ open, client, onClose }: { open: boolean; client: ClientDTO | null; onClose: () => void }) {
  const toast = useToast();
  const { can } = usePermissions();
  const options = useClientOptions(open);
  const save = useSaveClient();
  const [formError, setFormError] = useState<string | null>(null);
  const [session, setSession] = useState(0);
  const readOnly = client ? !client.editable : !can('clients:create');
  const { register, control, handleSubmit, reset, setError, setValue, formState } = useForm<ClientInput, unknown, ClientInputParsed>({ resolver: zodResolver(clientInputSchema) });
  const visibility = (useWatch({ control, name: 'visibility' }) ?? 'everyone') as ClientVisibility;
  const loc = useLocation(control, setValue, readOnly);
  const countryCode = useWatch({ control, name: 'countryCode' });
  const templateId = useWatch({ control, name: 'templateId' }) ?? null;
  const [templateErrors, setTemplateErrors] = useState<Record<string, string>>({});
  const templates = options.data?.templates ?? [];
  // A client keeps its template even if it is no longer offered to the caller's teams.
  const templateChoices = client?.template && !templates.some((t) => t.id === client.template!.id) ? [...templates, { ...client.template, fields: [] as TemplateField[] }] : templates;
  const template = templates.find((t) => t.id === templateId);

  // Reset only when the drawer opens or shows another record. A background refetch of the
  // list hands us a new object for the same record, and must not wipe what is being typed.
  const latest = useRef(client);
  latest.current = client;
  const recordId = client?.id ?? null;
  useEffect(() => {
    if (!open) return;
    const client = latest.current;
    setFormError(null);
    setTemplateErrors({});
    setSession((n) => n + 1);
    reset(
      client
        ? {
            name: client.name,
            code: client.code ?? '',
            visibility: client.visibility,
            visibleTeamIds: client.visibleTeams.map((t) => t.id),
            visibleEmployeeIds: client.visibleEmployees.map((e) => e.id),
            contactName: client.contactName ?? '',
            countryCode: client.countryCode ?? DEFAULT_CODE,
            contactNumber: client.contactNumber ?? '',
            email: client.email ?? '',
            address: client.address ?? '',
            city: client.city ?? '',
            state: client.state ?? '',
            country: client.country ?? '',
            pincode: client.pincode ?? '',
            lat: client.lat,
            lng: client.lng,
            radius: client.radius,
            canOverrideAddress: client.canOverrideAddress,
            category: client.category ?? '',
            description: client.description ?? '',
            templateId: client.template?.id ?? null,
            templateValues: client.templateValues,
          }
        : {
            name: '',
            code: '',
            visibility: 'everyone',
            visibleTeamIds: [],
            visibleEmployeeIds: [],
            contactName: '',
            countryCode: DEFAULT_CODE,
            contactNumber: '',
            email: '',
            address: '',
            city: '',
            state: '',
            country: '',
            pincode: '',
            lat: null,
            lng: null,
            radius: DEFAULT_CLIENT_RADIUS,
            canOverrideAddress: false,
            category: '',
            description: '',
            templateId: null,
            templateValues: {},
          },
    );
  }, [open, recordId, reset]);

  const onSubmit = handleSubmit(async (v) => {
    setFormError(null);
    try {
      await save.mutateAsync({ id: client?.id, input: v });
      toast.success(client ? 'Client updated' : 'Client created');
      onClose();
    } catch (e) {
      if (e instanceof ApiError && e.fields) {
        const tpl = Object.fromEntries(Object.entries(e.fields).filter(([k]) => k.startsWith('templateValues.')).map(([k, m]) => [k.slice('templateValues.'.length), m]));
        setTemplateErrors(tpl);
        if (Object.keys(tpl).length) return setFormError('Check the template fields.');
      }
      setFormError(applyApiErrors(e, setError, CLIENT_FIELDS));
    }
  });

  const e = formState.errors;
  const title = client ? (readOnly ? client.name : 'Edit Client') : 'New Client';
  return (
    <FormDrawer
      open={open}
      onClose={onClose}
      title={title}
      description={client && readOnly ? (client.editable ? undefined : 'View only: you can change clients you created.') : undefined}
      formId="client-form"
      readOnly={readOnly}
      submitting={formState.isSubmitting}
      submitLabel={client ? 'Save' : 'Create Client'}
    >
      <form id="client-form" onSubmit={onSubmit} noValidate>
        <fieldset disabled={readOnly} className="flex min-w-0 flex-col gap-6">
          <FormError message={formError} />
          <FormSection title="Basic information">
            <TextField label="Name" required maxLength={100} error={e.name?.message} {...register('name')} />
            <TextField label="Client ID" maxLength={45} hint="Optional. Your own reference; must be unique." error={e.code?.message} {...register('code')} />
            <Controller
              control={control}
              name="visibility"
              render={({ field }) => (
                <RadioGroup<ClientVisibility>
                  name="client-visibility"
                  label="Visible to"
                  value={field.value ?? 'everyone'}
                  onChange={field.onChange}
                  options={CLIENT_VISIBILITIES.map((v) => ({ value: v, label: CLIENT_VISIBILITY_LABELS[v], disabled: readOnly }))}
                />
              )}
            />
            {visibility === 'teams' && (
              <Controller
                control={control}
                name="visibleTeamIds"
                render={({ field }) => (
                  <div>
                    <MultiSelect label="Teams" value={field.value ?? []} onChange={field.onChange} options={(options.data?.teams ?? []).map((t) => ({ value: t.id, label: t.name }))} placeholder="Choose teams" />
                    {e.visibleTeamIds && (
                      <p role="alert" className="mt-1 text-xs text-danger-ink">
                        {e.visibleTeamIds.message}
                      </p>
                    )}
                  </div>
                )}
              />
            )}
            {visibility === 'employees' && (
              <Controller
                control={control}
                name="visibleEmployeeIds"
                render={({ field }) => (
                  <div>
                    <MultiSelect
                      label="Employees"
                      value={field.value ?? []}
                      onChange={field.onChange}
                      options={(options.data?.employees ?? []).map((x) => ({ value: x.id, label: `${x.name} (${x.code})` }))}
                      placeholder="Choose employees"
                    />
                    {e.visibleEmployeeIds && (
                      <p role="alert" className="mt-1 text-xs text-danger-ink">
                        {e.visibleEmployeeIds.message}
                      </p>
                    )}
                  </div>
                )}
              />
            )}
          </FormSection>

          <FormSection title="Contact">
            <TextField label="Contact name" required maxLength={60} error={e.contactName?.message} {...register('contactName')} />
            <Controller
              control={control}
              name="contactNumber"
              render={({ field }) => (
                <PhoneField
                  label="Contact number"
                  countryCode={countryCode ?? DEFAULT_CODE}
                  onCountryCodeChange={(v) => setValue('countryCode', v, { shouldDirty: true })}
                  phone={field.value ?? ''}
                  onPhoneChange={field.onChange}
                  onBlur={field.onBlur}
                  error={e.contactNumber?.message ?? e.countryCode?.message}
                  disabled={readOnly}
                />
              )}
            />
            <TextField label="Email" type="email" maxLength={60} error={e.email?.message} {...register('email')} />
          </FormSection>

          <FormSection title="Address">
            <TextField label="Address" maxLength={255} error={e.address?.message} {...register('address')} />
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <TextField label="City" maxLength={60} list="client-cities" error={e.city?.message} {...register('city')} />
              <TextField label="State" maxLength={60} error={e.state?.message} {...register('state')} />
              <TextField label="Country" maxLength={60} error={e.country?.message} {...register('country')} />
              <TextField label="Pin code" maxLength={10} error={e.pincode?.message} {...register('pincode')} />
            </div>
            <datalist id="client-cities">
              {(options.data?.cities ?? []).map((c) => (
                <option key={c} value={c} />
              ))}
            </datalist>
            <LocationFields
              mapKey={session}
              readOnly={readOnly}
              lat={loc.lat}
              lng={loc.lng}
              radius={loc.radius}
              onPick={loc.onPick}
              register={{ lat: register('lat', { setValueAs: numOrNull }), lng: register('lng', { setValueAs: numOrNull }), radius: register('radius', { setValueAs: radiusNum }) }}
              errors={{ lat: e.lat?.message, lng: e.lng?.message, radius: e.radius?.message }}
              radiusHint="Being within this distance counts as being at the client."
            />
            <Controller
              control={control}
              name="canOverrideAddress"
              render={({ field }) => <Switch checked={!!field.value} onCheckedChange={field.onChange} label="Employee can override the address" disabled={readOnly} />}
            />
          </FormSection>

          <FormSection title="Other details">
            <TextField label="Category" maxLength={50} list="client-categories" hint="For example Retailer or Distributor." error={e.category?.message} {...register('category')} />
            <datalist id="client-categories">
              {(options.data?.categories ?? []).map((c) => (
                <option key={c} value={c} />
              ))}
            </datalist>
            <TextareaField label="Description" maxLength={500} rows={3} error={e.description?.message} {...register('description')} />
          </FormSection>
          {(templateChoices.length > 0 || client?.template) && (
            <FormSection title="Client template">
              <Controller
                control={control}
                name="templateId"
                render={({ field }) => (
                  <Select
                    label="Template"
                    value={field.value ?? NO_TEMPLATE}
                    onValueChange={(v) => {
                      field.onChange(v === NO_TEMPLATE ? null : v);
                      setValue('templateValues', {}, { shouldDirty: true });
                      setTemplateErrors({});
                    }}
                    options={[{ value: NO_TEMPLATE, label: 'No template' }, ...templateChoices.map((t) => ({ value: t.id, label: t.name }))]}
                    hint="Templates add extra fields. Set them up in Settings → Client Templates."
                    error={e.templateId?.message}
                    disabled={readOnly}
                  />
                )}
              />
              {template && (
                <Controller
                  control={control}
                  name="templateValues"
                  render={({ field }) => (
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                      {template.fields.map((f) => (
                        <TemplateValueInput
                          key={f.key}
                          field={f}
                          value={(field.value ?? {})[f.key]}
                          onChange={(v) => field.onChange({ ...(field.value ?? {}), [f.key]: v })}
                          error={templateErrors[f.key]}
                          disabled={readOnly}
                        />
                      ))}
                    </div>
                  )}
                />
              )}
              {client && !readOnly && client.template?.id === templateId && <ConvertTemplate client={client} templates={templateChoices} />}
            </FormSection>
          )}
        </fieldset>
      </form>
    </FormDrawer>
  );
}

/* ------------------------------------------------------------------ */
/* Site                                                                */
/* ------------------------------------------------------------------ */

const NO_TYPE = '__none__';
const SITE_FIELDS = ['name', 'code', 'siteTypeId', 'address', 'city', 'pincode', 'lat', 'lng', 'radius', 'email', 'description', 'contactName', 'countryCode', 'contactNumber'];

export function SiteFormDrawer({ open, site, onClose }: { open: boolean; site: SiteDTO | null; onClose: () => void }) {
  const toast = useToast();
  const { can } = usePermissions();
  const options = useSiteOptions(open);
  const save = useSaveSite();
  const [formError, setFormError] = useState<string | null>(null);
  const [session, setSession] = useState(0);
  const readOnly = site ? !can('clients:edit') : !can('clients:create');
  const { register, control, handleSubmit, reset, setError, setValue, formState } = useForm<SiteInput, unknown, SiteInputParsed>({ resolver: zodResolver(siteInputSchema) });
  const loc = useLocation(control, setValue, readOnly);
  const countryCode = useWatch({ control, name: 'countryCode' });

  // Reset only when the drawer opens or shows another record. A background refetch of the
  // list hands us a new object for the same record, and must not wipe what is being typed.
  const latest = useRef(site);
  latest.current = site;
  const recordId = site?.id ?? null;
  useEffect(() => {
    if (!open) return;
    const site = latest.current;
    setFormError(null);
    setSession((n) => n + 1);
    reset(
      site
        ? {
            name: site.name,
            code: site.code ?? '',
            siteTypeId: site.siteType?.id ?? null,
            address: site.address ?? '',
            city: site.city ?? '',
            pincode: site.pincode ?? '',
            lat: site.lat,
            lng: site.lng,
            radius: site.radius,
            email: site.email ?? '',
            description: site.description ?? '',
            contactName: site.contactName ?? '',
            countryCode: site.countryCode ?? DEFAULT_CODE,
            contactNumber: site.contactNumber ?? '',
          }
        : { name: '', code: '', siteTypeId: null, address: '', city: '', pincode: '', lat: undefined, lng: undefined, radius: DEFAULT_CLIENT_RADIUS, email: '', description: '', contactName: '', countryCode: DEFAULT_CODE, contactNumber: '' },
    );
  }, [open, recordId, reset]);

  const onSubmit = handleSubmit(async (v) => {
    setFormError(null);
    try {
      await save.mutateAsync({ id: site?.id, input: v });
      toast.success(site ? 'Site updated' : 'Site created');
      onClose();
    } catch (err) {
      setFormError(applyApiErrors(err, setError, SITE_FIELDS));
    }
  });

  const e = formState.errors;
  return (
    <FormDrawer
      open={open}
      onClose={onClose}
      title={site ? (readOnly ? site.name : 'Edit Site') : 'New Site'}
      formId="site-form"
      readOnly={readOnly}
      submitting={formState.isSubmitting}
      submitLabel={site ? 'Save' : 'Create Site'}
    >
      <form id="site-form" onSubmit={onSubmit} noValidate>
        <fieldset disabled={readOnly} className="flex min-w-0 flex-col gap-6">
          <FormError message={formError} />
          <FormSection title="Site details">
            <TextField label="Site name" required maxLength={100} error={e.name?.message} {...register('name')} />
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <TextField label="Site ID" maxLength={45} hint="Optional; must be unique." error={e.code?.message} {...register('code')} />
              <Controller
                control={control}
                name="siteTypeId"
                render={({ field }) => (
                  <Select
                    label="Site type"
                    value={field.value ?? NO_TYPE}
                    onValueChange={(v) => field.onChange(v === NO_TYPE ? null : v)}
                    error={e.siteTypeId?.message}
                    disabled={readOnly}
                    options={[{ value: NO_TYPE, label: 'No site type' }, ...(options.data?.siteTypes ?? []).map((t) => ({ value: t.id, label: t.name }))]}
                  />
                )}
              />
            </div>
            <TextareaField label="Description" maxLength={500} rows={2} error={e.description?.message} {...register('description')} />
          </FormSection>
          <FormSection title="Location">
            <TextField label="Address" maxLength={255} error={e.address?.message} {...register('address')} />
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <TextField label="City" maxLength={60} error={e.city?.message} {...register('city')} />
              <TextField label="Pin code" maxLength={10} error={e.pincode?.message} {...register('pincode')} />
            </div>
            <LocationFields
              mapKey={session}
              readOnly={readOnly}
              required
              lat={loc.lat}
              lng={loc.lng}
              radius={loc.radius}
              onPick={loc.onPick}
              register={{ lat: register('lat', { setValueAs: numOrNull }), lng: register('lng', { setValueAs: numOrNull }), radius: register('radius', { setValueAs: radiusNum }) }}
              errors={{ lat: e.lat?.message, lng: e.lng?.message, radius: e.radius?.message }}
              radiusHint="Being within this distance counts as being at the site."
            />
          </FormSection>
          <FormSection title="Contact">
            <TextField label="Contact person" maxLength={60} error={e.contactName?.message} {...register('contactName')} />
            <Controller
              control={control}
              name="contactNumber"
              render={({ field }) => (
                <PhoneField
                  label="Contact number"
                  countryCode={countryCode ?? DEFAULT_CODE}
                  onCountryCodeChange={(v) => setValue('countryCode', v, { shouldDirty: true })}
                  phone={field.value ?? ''}
                  onPhoneChange={field.onChange}
                  onBlur={field.onBlur}
                  error={e.contactNumber?.message ?? e.countryCode?.message}
                  disabled={readOnly}
                />
              )}
            />
            <TextField label="Email" type="email" maxLength={60} error={e.email?.message} {...register('email')} />
          </FormSection>
        </fieldset>
      </form>
    </FormDrawer>
  );
}

/* ------------------------------------------------------------------ */
/* Geofence                                                            */
/* ------------------------------------------------------------------ */

const GEOFENCE_FIELDS = ['name', 'purpose', 'address', 'lat', 'lng', 'radius', 'description'];

export function GeofenceFormDrawer({ open, geofence, onClose }: { open: boolean; geofence: GeofenceDTO | null; onClose: () => void }) {
  const toast = useToast();
  const { can } = usePermissions();
  const save = useSaveGeofence();
  const [formError, setFormError] = useState<string | null>(null);
  const [session, setSession] = useState(0);
  const readOnly = geofence ? !can('clients:edit') : !can('clients:create');
  const { register, control, handleSubmit, reset, setError, setValue, formState } = useForm<GeofenceInput, unknown, GeofenceInputParsed>({ resolver: zodResolver(geofenceInputSchema) });
  const loc = useLocation(control, setValue, readOnly);

  // Reset only when the drawer opens or shows another record. A background refetch of the
  // list hands us a new object for the same record, and must not wipe what is being typed.
  const latest = useRef(geofence);
  latest.current = geofence;
  const recordId = geofence?.id ?? null;
  useEffect(() => {
    if (!open) return;
    const geofence = latest.current;
    setFormError(null);
    setSession((n) => n + 1);
    reset(
      geofence
        ? { name: geofence.name, purpose: geofence.purpose, address: geofence.address ?? '', lat: geofence.lat, lng: geofence.lng, radius: geofence.radius, description: geofence.description ?? '' }
        : { name: '', purpose: undefined, address: '', lat: undefined, lng: undefined, radius: DEFAULT_GEOFENCE_RADIUS, description: '' },
    );
  }, [open, recordId, reset]);

  const onSubmit = handleSubmit(async (v) => {
    setFormError(null);
    try {
      await save.mutateAsync({ id: geofence?.id, input: v });
      toast.success(geofence ? 'Geofence updated' : 'Geofence created');
      onClose();
    } catch (err) {
      setFormError(applyApiErrors(err, setError, GEOFENCE_FIELDS));
    }
  });

  const e = formState.errors;
  return (
    <FormDrawer
      open={open}
      onClose={onClose}
      title={geofence ? (readOnly ? geofence.name : 'Edit Geofence') : 'New Geofence'}
      formId="geofence-form"
      readOnly={readOnly}
      submitting={formState.isSubmitting}
      submitLabel={geofence ? 'Save' : 'Create Geofence'}
    >
      <form id="geofence-form" onSubmit={onSubmit} noValidate>
        <fieldset disabled={readOnly} className="flex min-w-0 flex-col gap-6">
          <FormError message={formError} />
          <TextField label="Geofence name" required maxLength={100} error={e.name?.message} {...register('name')} />
          <Controller control={control} name="purpose" render={({ field }) => <PurposeField value={field.value} onChange={field.onChange} error={e.purpose?.message} />} />
          <TextField label="Address" maxLength={255} error={e.address?.message} {...register('address')} />
          <LocationFields
            mapKey={session}
            readOnly={readOnly}
            required
            lat={loc.lat}
            lng={loc.lng}
            radius={loc.radius}
            onPick={loc.onPick}
            register={{ lat: register('lat', { setValueAs: numOrNull }), lng: register('lng', { setValueAs: numOrNull }), radius: register('radius', { setValueAs: radiusNum }) }}
            errors={{ lat: e.lat?.message, lng: e.lng?.message, radius: e.radius?.message }}
            radiusHint="The area is a circle of this radius around the pin."
          />
          <TextareaField label="Description" maxLength={500} rows={2} error={e.description?.message} {...register('description')} />
        </fieldset>
      </form>
    </FormDrawer>
  );
}
