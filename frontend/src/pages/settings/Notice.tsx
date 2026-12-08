import type { ReactNode } from 'react';
import { AlertTriangle, Info } from 'lucide-react';
import { cn } from '@/lib/cn';

/** A one-paragraph status note at the top of a settings card (e.g. a provider that is not configured). */
export function Notice({ tone, title, children }: { tone: 'info' | 'warning'; title: string; children: ReactNode }) {
  const Icon = tone === 'warning' ? AlertTriangle : Info;
  return (
    <div role="status" className={cn('flex gap-2 rounded-md px-3 py-2 text-sm', tone === 'warning' ? 'bg-warning-soft text-warning-ink' : 'bg-info-soft text-info-ink')}>
      <Icon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
      <div>
        <p className="font-medium">{title}</p>
        <p className="mt-0.5">{children}</p>
      </div>
    </div>
  );
}
