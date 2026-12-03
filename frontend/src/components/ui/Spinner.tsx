import { Loader2 } from 'lucide-react';
import { cn } from '@/lib/cn';

export function Spinner({ size = 16, className, label }: { size?: number; className?: string; label?: string }) {
  return (
    <span role={label ? 'status' : undefined} className="inline-flex items-center">
      <Loader2 aria-hidden style={{ width: size, height: size }} className={cn('animate-spin', className)} />
      {label && <span className="sr-only">{label}</span>}
    </span>
  );
}
