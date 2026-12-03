import { type ReactNode } from 'react';
import { Construction, Lock, SearchX } from 'lucide-react';
import type { Permission } from '@fieldops/shared';
import { usePermissions } from '@/hooks/usePermission';
import { ButtonLink, Card, EmptyState, NotConfiguredState, PageHeader } from '@/components/ui';

/** Route-level permission guard. Pages never check roles themselves. */
export function RequirePermission({ permission, children }: { permission: Permission; children: ReactNode }) {
  const { can } = usePermissions();
  return can(permission) ? <>{children}</> : <ForbiddenPage />;
}

export function ForbiddenPage() {
  return (
    <Card className="flex flex-1 items-center justify-center">
      <EmptyState
        icon={<Lock strokeWidth={1.5} />}
        title="You don't have access to this page"
        description="Your role does not include permission for this section. Ask an administrator if you need access."
        action={
          <ButtonLink to="/" variant="outline">
            Go to Dashboard
          </ButtonLink>
        }
      />
    </Card>
  );
}

export function NotFoundPage() {
  return (
    <div className="flex flex-1 p-2">
      <Card className="flex flex-1 items-center justify-center">
        <EmptyState
          icon={<SearchX strokeWidth={1.5} />}
          title="Page not found"
          description="The address may be mistyped, or the page may have moved."
          action={
            <ButtonLink to="/" variant="outline">
              Go to Dashboard
            </ButtonLink>
          }
        />
      </Card>
    </div>
  );
}

/**
 * Shown for screens that are in the audit but not yet built.
 * States the plan honestly instead of rendering a fake screen.
 */
export function PlannedScreen({ title, stage }: { title: string; stage: string }) {
  return (
    <>
      <PageHeader title={title} />
      <Card className="flex flex-1 items-center justify-center">
        <EmptyState
          icon={<Construction strokeWidth={1.5} />}
          title={`${title} is not built yet`}
          description={`This screen is documented in the reference audit and is scheduled for ${stage}.`}
        />
      </Card>
    </>
  );
}

export function NotConfiguredScreen({ title, integration, description }: { title: string; integration: string; description?: string }) {
  return (
    <>
      <PageHeader title={title} />
      <Card className="flex flex-1 items-center justify-center">
        <NotConfiguredState name={integration} description={description} />
      </Card>
    </>
  );
}
