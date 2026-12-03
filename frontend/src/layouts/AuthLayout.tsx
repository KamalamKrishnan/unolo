import { useEffect, useState, type ReactNode } from 'react';
import { BatteryMedium, ChevronDown, ChevronLeft, ChevronRight, ClipboardList, Copyright, IndianRupee, MapPin, Receipt, Wifi } from 'lucide-react';
import { brand } from '@/config/brand';
import { BrandMark } from '@/components/BrandMark';
import { cn } from '@/lib/cn';

interface Slide {
  title: string;
  body: string;
  card: ReactNode;
}

/** Original illustration cards (fictional people and data). */
function DeviceCard({ children }: { children: ReactNode }) {
  return <div className="w-[400px] max-w-full rounded-2xl bg-white p-5 text-left text-ink shadow-[0_20px_50px_rgba(0,0,0,0.25)]">{children}</div>;
}

const SLIDES: Slide[] = [
  {
    title: 'See your field team in real time',
    body: 'Live location, attendance and task progress for every field employee, on one screen.',
    card: (
      <DeviceCard>
        <div className="flex items-center gap-3 border-l-4 border-primary pl-3">
          <span className="flex h-11 w-11 items-center justify-center rounded-full bg-gray-100 text-sm font-semibold text-ink-table">AR</span>
          <div className="min-w-0 flex-1">
            <p className="text-base font-medium">Anita Rao</p>
            <p className="text-sm text-ink-muted">+91 90000 12345</p>
          </div>
          <Wifi className="h-4 w-4 text-success" aria-hidden />
          <span className="flex items-center gap-1 text-xs font-semibold"><BatteryMedium className="h-4 w-4 text-danger" aria-hidden />34%</span>
        </div>
        <div className="mt-4 overflow-hidden rounded-xl border border-line">
          <div className="flex items-center justify-between bg-info-soft px-3 py-2 text-sm">
            <span className="text-info-ink">Attendance IN : 09:12 AM</span>
            <span className="text-ink">Timeline</span>
          </div>
          <div className="flex items-center gap-3 border-t border-line px-3 py-2.5 text-sm">
            <MapPin className="h-4 w-4 text-ink-muted" aria-hidden />
            <span className="text-ink-muted">Location</span>
            <span className="ml-auto truncate">MG Road, Bengaluru</span>
          </div>
          <div className="flex items-center gap-3 border-t border-line px-3 py-2.5 text-sm">
            <ClipboardList className="h-4 w-4 text-ink-muted" aria-hidden />
            <span className="text-ink-muted">Task</span>
            <span className="ml-auto truncate">Store audit · 10:30 AM</span>
            <ChevronDown className="h-4 w-4" aria-hidden />
          </div>
        </div>
      </DeviceCard>
    ),
  },
  {
    title: 'Attendance without the paperwork',
    body: 'Punches, shifts, rosters and leave in a single muster you can trust.',
    card: (
      <DeviceCard>
        <p className="mb-3 text-sm font-medium">Attendance Muster · This week</p>
        {[
          ['Kabir Kapoor', ['P', 'P', 'P', 'WO', 'P']],
          ['Isha Das', ['P', 'A', 'P', 'P', 'PH']],
          ['Rohan Sen', ['P', 'P', 'L', 'P', 'P']],
        ].map(([name, days]) => (
          <div key={name as string} className="flex items-center gap-2 border-t border-line-subtle py-2 text-sm">
            <span className="w-28 truncate">{name as string}</span>
            {(days as string[]).map((d, i) => (
              <span
                key={i}
                className={cn(
                  'flex h-7 w-9 items-center justify-center rounded text-xs font-semibold',
                  d === 'P' && 'bg-success-soft text-success-ink',
                  d === 'A' && 'bg-danger-soft text-danger-ink',
                  d === 'WO' && 'bg-gray-100 text-ink-muted',
                  d === 'PH' && 'bg-info-soft text-info-ink',
                  d === 'L' && 'bg-warning-soft text-warning-ink',
                )}
              >
                {d}
              </span>
            ))}
          </div>
        ))}
      </DeviceCard>
    ),
  },
  {
    title: 'Orders and expenses from the field',
    body: 'Capture orders and claims on the go, then review and approve them here.',
    card: (
      <DeviceCard>
        <div className="flex items-center justify-between">
          <p className="text-sm font-medium">Today</p>
          <span className="rounded-full bg-success-soft px-2 py-0.5 text-xs font-medium text-success-ink">3 approved</span>
        </div>
        {[
          [Receipt, 'Order #1042 · Green Mart', '₹ 18,450'],
          [IndianRupee, 'Travel claim · 42 km', '₹ 504'],
          [Receipt, 'Order #1043 · City Foods', '₹ 9,120'],
        ].map(([Icon, label, amt], i) => {
          const I = Icon as typeof Receipt;
          return (
            <div key={i} className="mt-3 flex items-center gap-3 rounded-lg border border-line px-3 py-2.5 text-sm">
              <I className="h-4 w-4 text-primary" aria-hidden />
              <span className="truncate">{label as string}</span>
              <span className="ml-auto font-medium tabular-nums">{amt as string}</span>
            </div>
          );
        })}
      </DeviceCard>
    ),
  },
];

function Carousel() {
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const reduceMotion = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

  useEffect(() => {
    if (paused || reduceMotion) return;
    const t = setInterval(() => setIndex((i) => (i + 1) % SLIDES.length), 6000);
    return () => clearInterval(t);
  }, [paused, reduceMotion]);

  const go = (d: number) => setIndex((i) => (i + d + SLIDES.length) % SLIDES.length);
  const slide = SLIDES[index]!;

  return (
    <section
      aria-roledescription="carousel"
      aria-label="Product highlights"
      className="flex min-h-0 flex-1 flex-col"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
    >
      <div aria-live={paused ? 'polite' : 'off'} className="flex min-h-0 flex-1 flex-col justify-center">
        <div role="group" aria-roledescription="slide" aria-label={`${index + 1} of ${SLIDES.length}`} key={index} className="animate-fade-in">
          <div className="flex justify-center px-4">{slide.card}</div>
          <h2 className="mt-14 text-2xl font-medium">{slide.title}</h2>
          <p className="mt-2 max-w-md text-base text-white/90">{slide.body}</p>
        </div>
      </div>
      <div className="flex items-center justify-between pb-8 pt-6">
        <button type="button" onClick={() => go(-1)} aria-label="Previous slide" className="flex h-8 w-8 items-center justify-center rounded-full bg-white text-ink hover:bg-white/90">
          <ChevronLeft className="h-4 w-4" />
        </button>
        <div className="flex gap-3" role="group" aria-label="Choose slide">
          {SLIDES.map((s, i) => (
            <button
              key={s.title}
              type="button"
              onClick={() => setIndex(i)}
              aria-label={`Slide ${i + 1}: ${s.title}`}
              aria-current={i === index ? 'true' : undefined}
              className={cn('h-2 rounded-full transition-all', i === index ? 'w-6 bg-white' : 'w-2 bg-white/60 hover:bg-white/80')}
            />
          ))}
        </div>
        <button type="button" onClick={() => go(1)} aria-label="Next slide" className="flex h-8 w-8 items-center justify-center rounded-full bg-white text-ink hover:bg-white/90">
          <ChevronRight className="h-4 w-4" />
        </button>
      </div>
    </section>
  );
}

/** Reference layout: brand panel with carousel on the left (≥1024px), form on the right. */
export function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-full bg-white">
      <aside className="relative hidden w-1/2 flex-col overflow-hidden bg-auth-hero px-[10%] text-white lg:flex">
        {/* Soft background shapes (original, no imagery) */}
        <span aria-hidden className="pointer-events-none absolute -right-40 -top-24 h-[520px] w-[520px] rounded-full bg-white/[0.06]" />
        <span aria-hidden className="pointer-events-none absolute -bottom-48 -left-32 h-[560px] w-[560px] rounded-full bg-white/[0.05]" />
        <div className="relative flex items-center gap-3 pt-5">
          <BrandMark size={32} className="bg-white text-primary" />
          <span className="text-2xl font-semibold tracking-tight">{brand.name}</span>
        </div>
        <div className="relative flex min-h-0 flex-1 flex-col">
          <Carousel />
        </div>
      </aside>

      <main className="flex min-h-full flex-1 flex-col px-6">
        <div className="flex items-center gap-2 pt-5 lg:hidden">
          <BrandMark size={28} />
          <span className="text-lg font-semibold">{brand.name}</span>
        </div>
        <div className="flex flex-1 items-center justify-center py-10">
          <div className="w-full max-w-[350px]">{children}</div>
        </div>
        <footer className="flex items-center justify-center gap-2 pb-6 text-xs text-ink-muted lg:justify-start lg:pl-[calc(50%-175px)]">
          <Copyright className="h-4 w-4" aria-hidden /> {new Date().getFullYear()} {brand.name}. All rights reserved.
        </footer>
      </main>
    </div>
  );
}
