import { forwardRef, useId, useState, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { DayPicker, type DateRange } from 'react-day-picker';
import 'react-day-picker/style.css';
import { Calendar, ChevronLeft, ChevronRight } from 'lucide-react';
import { addDays } from 'date-fns';
import { cn } from '@/lib/cn';
import { formatDate } from '@/lib/format';
import { Popover } from './Overlay';
import { Field, controlClass } from './Field';
import { Button } from './Button';
import { IconButton } from './IconButton';

interface BaseProps {
  label?: ReactNode;
  hint?: ReactNode;
  error?: string;
  required?: boolean;
  disabled?: boolean;
  placeholder?: string;
  minDate?: Date;
  maxDate?: Date;
  className?: string;
  ariaLabel?: string;
}

export interface DatePickerProps extends BaseProps {
  value: Date | undefined;
  onChange: (value: Date | undefined) => void;
  /** Show ‹ › day-stepper buttons around the field (Timeline pattern). */
  stepper?: boolean;
}

interface TriggerProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  text: string;
  placeholder: string;
  error?: boolean;
  ariaLabel?: string;
}

const Trigger = forwardRef<HTMLButtonElement, TriggerProps>(function Trigger({ text, placeholder, error, disabled, ariaLabel, className, ...rest }, ref) {
  return (
    <button
      ref={ref}
      type="button"
      disabled={disabled}
      aria-label={ariaLabel ? `${ariaLabel}${text ? `: ${text}` : ''}` : undefined}
      className={cn(controlClass({ error, disabled }), 'justify-between gap-2 px-3 text-left', className)}
      {...rest}
    >
      <span className={cn('truncate tabular-nums', !text && 'text-ink-placeholder')}>{text || placeholder}</span>
      <Calendar aria-hidden className="h-4 w-4 shrink-0 text-ink-muted" />
    </button>
  );
});

export function DatePicker({ value, onChange, stepper, label, hint, error, required, disabled, placeholder = 'DD-MM-YYYY', minDate, maxDate, className, ariaLabel }: DatePickerProps) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const disabledDays = [...(minDate ? [{ before: minDate }] : []), ...(maxDate ? [{ after: maxDate }] : [])];
  const canStep = (d: Date) => (!minDate || d >= minDate) && (!maxDate || d <= maxDate);

  const picker = (
    <Popover
      open={open}
      onOpenChange={setOpen}
      ariaLabel="Choose date"
      className="p-2"
      trigger={<Trigger id={id} text={formatDate(value)} placeholder={placeholder} error={!!error} disabled={disabled} ariaLabel={ariaLabel} className={cn('flex-1', className)} />}
    >
      <DayPicker
        mode="single"
        selected={value}
        defaultMonth={value}
        onSelect={(d) => {
          onChange(d);
          setOpen(false);
        }}
        disabled={disabledDays}
        weekStartsOn={1}
      />
    </Popover>
  );

  const control = stepper ? (
    <div className="flex items-center gap-1">
      <IconButton
        label="Previous day"
        variant="ghost"
        size="sm"
        icon={<ChevronLeft />}
        disabled={disabled || !value || !canStep(addDays(value, -1))}
        onClick={() => value && onChange(addDays(value, -1))}
      />
      {picker}
      <IconButton
        label="Next day"
        variant="ghost"
        size="sm"
        icon={<ChevronRight />}
        disabled={disabled || !value || !canStep(addDays(value, 1))}
        onClick={() => value && onChange(addDays(value, 1))}
      />
    </div>
  ) : (
    picker
  );

  if (!label) return control;
  return (
    <Field id={id} label={label} required={required} hint={hint} error={error}>
      {control}
    </Field>
  );
}

export interface DateRangePickerProps extends BaseProps {
  value: DateRange | undefined;
  onChange: (value: DateRange | undefined) => void;
  /** Quick ranges shown beside the calendar. */
  presets?: { label: string; range: () => DateRange }[];
}

export function DateRangePicker({ value, onChange, presets, label, hint, error, required, disabled, placeholder = 'Select date range', minDate, maxDate, className, ariaLabel }: DateRangePickerProps) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<DateRange | undefined>(value);
  const text = value?.from ? `${formatDate(value.from)} to ${formatDate(value.to ?? value.from)}` : '';
  const disabledDays = [...(minDate ? [{ before: minDate }] : []), ...(maxDate ? [{ after: maxDate }] : [])];

  const control = (
    <Popover
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (o) setDraft(value);
      }}
      ariaLabel="Choose date range"
      className="p-0"
      trigger={<Trigger id={id} text={text} placeholder={placeholder} error={!!error} disabled={disabled} ariaLabel={ariaLabel} className={cn('min-w-[230px]', className)} />}
    >
      <div className="flex flex-col sm:flex-row">
        {presets && presets.length > 0 && (
          <ul className="flex gap-1 overflow-x-auto border-b border-line-subtle p-2 sm:w-36 sm:flex-col sm:border-b-0 sm:border-r">
            {presets.map((p) => (
              <li key={p.label}>
                <button
                  type="button"
                  className="w-full whitespace-nowrap rounded-md px-3 py-2 text-left text-sm hover:bg-gray-100"
                  onClick={() => setDraft(p.range())}
                >
                  {p.label}
                </button>
              </li>
            ))}
          </ul>
        )}
        <div className="p-2">
          <DayPicker mode="range" selected={draft} defaultMonth={draft?.from} onSelect={setDraft} disabled={disabledDays} weekStartsOn={1} />
          <div className="flex justify-end gap-2 border-t border-line-subtle pt-2">
            <Button variant="outline" size="sm" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button
              size="sm"
              disabled={!draft?.from}
              onClick={() => {
                onChange(draft?.from ? { from: draft.from, to: draft.to ?? draft.from } : undefined);
                setOpen(false);
              }}
            >
              Apply
            </Button>
          </div>
        </div>
      </div>
    </Popover>
  );

  if (!label) return control;
  return (
    <Field id={id} label={label} required={required} hint={hint} error={error}>
      {control}
    </Field>
  );
}

export type { DateRange };
