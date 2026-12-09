import type { ReactNode } from 'react';
import { CheckCircle2, ListChecks, MapPin, UserCheck } from 'lucide-react';
import { brand } from '@/config/brand';
import { TrackoraLogo } from '@/components/TrackoraLogo';
import { BrandMark } from '@/components/BrandMark';

/**
 * Static product preview for the sign-in page. Figures are illustrative and no person is named, so nothing
 * here can be mistaken for live workspace data.
 */
function ProductPreview() {
  const kpis = [
    { icon: UserCheck, label: 'Present today', value: '92%' },
    { icon: ListChecks, label: 'Tasks completed', value: '38 / 45' },
    { icon: MapPin, label: 'Active in field', value: '24' },
  ];
  return (
    <figure aria-hidden className="w-full max-w-[460px] select-none">
      <div className="rounded-2xl border border-white/15 bg-white/95 p-5 text-ink shadow-[0_24px_60px_-20px_rgba(2,12,40,0.55)]">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <BrandMark size={22} />
            <span className="text-sm font-semibold tracking-[-0.01em]">Operations overview</span>
          </div>
          <span className="rounded-full bg-primary/10 px-2.5 py-0.5 text-xs font-medium text-info-ink">Today</span>
        </div>
        <div className="mt-4 grid grid-cols-3 gap-2.5">
          {kpis.map(({ icon: Icon, label, value }) => (
            <div key={label} className="rounded-xl border border-line px-3 py-2.5">
              <Icon className="h-4 w-4 text-primary" strokeWidth={1.75} />
              <p className="mt-2 text-lg font-semibold tabular-nums leading-none">{value}</p>
              <p className="mt-1 text-[11px] leading-tight text-ink-muted">{label}</p>
            </div>
          ))}
        </div>
        <div className="mt-3 overflow-hidden rounded-xl border border-line bg-[#F5F8FF]">
          {/* Abstract route map: a field visit route with completed and upcoming stops */}
          <svg viewBox="0 0 400 120" className="block h-28 w-full">
            <defs>
              <pattern id="grid" width="20" height="20" patternUnits="userSpaceOnUse">
                <path d="M20 0H0V20" fill="none" stroke="#E3E9F6" strokeWidth="1" />
              </pattern>
            </defs>
            <rect width="400" height="120" fill="url(#grid)" />
            <path d="M30 92 C 90 92, 90 38, 150 38 S 230 86, 285 70 S 350 28, 372 30" fill="none" stroke="rgb(var(--color-primary))" strokeWidth="3" strokeLinecap="round" />
            <path d="M285 70 S 350 28, 372 30" fill="none" stroke="#FFFFFF" strokeWidth="3" strokeDasharray="1 7" strokeLinecap="round" />
            {[
              [30, 92, true],
              [150, 38, true],
              [285, 70, true],
              [372, 30, false],
            ].map(([x, y, done], i) => (
              <g key={i}>
                <circle cx={x as number} cy={y as number} r="8" fill={done ? 'rgb(var(--color-primary))' : '#FFFFFF'} stroke="rgb(var(--color-primary))" strokeWidth="2.5" />
                {done && <circle cx={x as number} cy={y as number} r="2.6" fill="#FFFFFF" />}
              </g>
            ))}
          </svg>
          <div className="flex items-center gap-2 border-t border-line bg-white px-3 py-2 text-xs text-ink-muted">
            <CheckCircle2 className="h-3.5 w-3.5 text-success" strokeWidth={1.75} />
            3 of 4 planned visits completed
          </div>
        </div>
      </div>
      <figcaption className="mt-3 text-center text-xs text-white/60">Illustrative preview with sample figures</figcaption>
    </figure>
  );
}

/** Sign-in and password pages: brand panel on the left (≥1024px), form on the right. */
export function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-full bg-white">
      <aside className="relative hidden w-[46%] max-w-[760px] flex-col overflow-hidden bg-auth-hero px-12 text-white lg:flex xl:px-16">
        {/* Subtle geometry: a faint grid and two soft rings */}
        <span aria-hidden className="pointer-events-none absolute inset-0 bg-[linear-gradient(rgba(255,255,255,0.05)_1px,transparent_1px),linear-gradient(90deg,rgba(255,255,255,0.05)_1px,transparent_1px)] bg-[size:48px_48px]" />
        <span aria-hidden className="pointer-events-none absolute -right-32 -top-32 h-[420px] w-[420px] rounded-full border border-white/10" />
        <span aria-hidden className="pointer-events-none absolute -bottom-40 -left-24 h-[480px] w-[480px] rounded-full border border-white/10" />

        <div className="relative pt-9">
          <TrackoraLogo size={34} tone="dark" />
        </div>
        <div className="relative flex flex-1 flex-col justify-center gap-10 py-10">
          <div className="max-w-[460px]">
            <h2 className="text-[34px] font-semibold leading-[1.15] tracking-[-0.02em]">Your field operations. In clear view.</h2>
            <p className="mt-4 text-base leading-relaxed text-white/80">Manage your workforce, attendance, tasks, clients and field activities from one intelligent workspace.</p>
          </div>
          <ProductPreview />
        </div>
        <p className="relative pb-8 text-xs text-white/60">© {new Date().getFullYear()} {brand.name}</p>
      </aside>

      <main className="flex min-h-full flex-1 flex-col px-6">
        <div className="pt-6 lg:hidden">
          <TrackoraLogo size={30} />
        </div>
        <div className="flex flex-1 items-center justify-center py-10">
          <div className="w-full max-w-[380px]">{children}</div>
        </div>
        <footer className="pb-6 text-center text-xs text-ink-muted lg:hidden">© {new Date().getFullYear()} {brand.name}</footer>
      </main>
    </div>
  );
}
