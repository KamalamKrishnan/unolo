import { type ReactNode } from 'react';
import { Card } from '@/components/ui';

export function Section({ id, title, description, children }: { id: string; title: string; description?: string; children: ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="scroll-mt-4">
      <Card className="p-5">
        <h2 id={`${id}-title`} className="text-lg font-medium">
          {title}
        </h2>
        {description && <p className="mt-1 max-w-3xl text-sm text-ink-muted">{description}</p>}
        <div className="mt-5 flex flex-col gap-6">{children}</div>
      </Card>
    </section>
  );
}

export function Demo({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  return (
    <div>
      <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-ink-muted">{label}</p>
      <div className={className ?? 'flex flex-wrap items-center gap-3'}>{children}</div>
    </div>
  );
}
