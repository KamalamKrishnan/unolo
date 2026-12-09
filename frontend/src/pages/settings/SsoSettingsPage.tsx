import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Copy } from 'lucide-react';
import { ssoConfigInputSchema, type SsoConfigDTO } from '@fieldops/shared';
import { Badge, Button, PasswordField, Switch, TextField, useToast } from '@/components/ui';
import { usePermissions } from '@/hooks/usePermission';
import { api, ApiError } from '@/services/api';
import { SettingsCard } from './AccountModulesPages';
import { Notice } from './Notice';

/** Settings → Single Sign-On: this workspace's OpenID Connect provider. The client secret is write-only. */
export function SsoSettingsPage() {
  const toast = useToast();
  const qc = useQueryClient();
  const { can } = usePermissions();
  const canEdit = can('settings:edit');
  const q = useQuery({ queryKey: ['settings', 'sso'], queryFn: ({ signal }) => api.get<SsoConfigDTO>('/settings/sso', signal) });
  const save = useMutation<SsoConfigDTO, ApiError, unknown>({
    mutationFn: (input) => api.put<SsoConfigDTO>('/settings/sso', input),
    onSuccess: (d) => qc.setQueryData(['settings', 'sso'], d),
  });
  const [enabled, setEnabled] = useState(false);
  const [issuer, setIssuer] = useState('');
  const [clientId, setClientId] = useState('');
  const [clientSecret, setClientSecret] = useState('');
  const [domains, setDomains] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [copied, setCopied] = useState(false);
  const d = q.data;

  useEffect(() => {
    if (!d) return;
    setEnabled(d.enabled);
    setIssuer(d.issuer);
    setClientId(d.clientId);
    setClientSecret('');
    setDomains(d.allowedDomains.join(', '));
  }, [d]);

  const submit = async () => {
    const input = { enabled, issuer, clientId, clientSecret: clientSecret || undefined, allowedDomains: domains.split(/[\s,]+/).filter(Boolean) };
    const parsed = ssoConfigInputSchema.safeParse(input);
    if (!parsed.success) return setErrors(Object.fromEntries(parsed.error.issues.map((i) => [String(i.path[0]), i.message])));
    if (!d?.hasClientSecret && !clientSecret) return setErrors({ clientSecret: 'Client secret is required' });
    setErrors({});
    try {
      await save.mutateAsync(input);
      toast.success(enabled ? 'Single sign-on saved and enabled' : 'Single sign-on saved');
    } catch (e) {
      if (e instanceof ApiError && e.fields) setErrors(e.fields);
      toast.error('Couldn’t save', e instanceof ApiError ? e.message : undefined);
    }
  };

  const copy = async () => {
    if (!d) return;
    await navigator.clipboard?.writeText(d.redirectUri);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  const status = !d ? null : !d.serverReady ? <Badge tone="neutral">Server not ready</Badge> : d.enabled ? <Badge tone="success">Enabled</Badge> : d.configured ? <Badge tone="warning">Saved, off</Badge> : <Badge tone="neutral">Not configured</Badge>;

  return (
    <SettingsCard
      title={<span className="flex items-center gap-2">Single Sign-On {status}</span>}
      description="Let people in this workspace sign in with your organization’s identity provider (OpenID Connect: Microsoft Entra ID, Google Workspace, Okta, Auth0, Keycloak and others). Only people who already have an active login here can sign in; their email domain must be listed below."
    >
      <div className="flex max-w-2xl flex-col gap-5 p-5">
        {d && !d.serverReady && (
          <Notice tone="warning" title="Server setup needed">
            The server has no <code>SSO_ENCRYPTION_KEY</code>, so single sign-on can’t be saved or used yet. Ask whoever runs the deployment to set it (see docs/DEPLOYMENT.md, “Single sign-on”).
          </Notice>
        )}
        <div className="flex flex-col gap-1.5">
          <span className="text-sm font-medium text-ink">Redirect URI</span>
          <div className="flex items-center gap-2">
            <code className="min-w-0 flex-1 truncate rounded-md border border-line bg-gray-50 px-3 py-2 text-xs">{d?.redirectUri ?? '…'}</code>
            <Button type="button" variant="outline" size="sm" leftIcon={copied ? <Check /> : <Copy />} onClick={() => void copy()} disabled={!d}>
              {copied ? 'Copied' : 'Copy'}
            </Button>
          </div>
          <p className="text-xs text-ink-muted">Register this exact URL as the redirect (callback) URI of a “web” application at your identity provider.</p>
        </div>
        <TextField label="Issuer URL" required placeholder="https://login.example.com" value={issuer} onChange={(e) => setIssuer(e.target.value)} error={errors.issuer} hint="Its /.well-known/openid-configuration must be reachable over https." disabled={!canEdit} />
        <TextField label="Client ID" required value={clientId} onChange={(e) => setClientId(e.target.value)} error={errors.clientId} disabled={!canEdit} />
        <PasswordField
          label="Client secret"
          autoComplete="new-password"
          placeholder={d?.hasClientSecret ? 'Stored. Leave blank to keep it' : 'Paste the client secret'}
          value={clientSecret}
          onChange={(e) => setClientSecret(e.target.value)}
          error={errors.clientSecret}
          hint="Encrypted at rest and never shown again."
          disabled={!canEdit}
        />
        <TextField label="Allowed email domains" required placeholder="example.com, example.in" value={domains} onChange={(e) => setDomains(e.target.value)} error={errors.allowedDomains} hint="People sign in with SSO by entering an email at one of these domains. A domain can belong to only one workspace." disabled={!canEdit} />
        <Switch checked={enabled} onCheckedChange={setEnabled} label="Enable single sign-on" disabled={!canEdit} />
        {canEdit && (
          <div>
            <Button onClick={() => void submit()} loading={save.isPending} disabled={!d?.serverReady}>
              Save
            </Button>
          </div>
        )}
      </div>
    </SettingsCard>
  );
}
