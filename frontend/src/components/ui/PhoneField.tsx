import { useId, type ReactNode } from 'react';
import { Field, controlClass, describedBy } from './Field';
import { Select } from './Select';
import { cn } from '@/lib/cn';

/** Short labels keep the country-code trigger compact. `name` is kept for future searchable pickers. */
export const COUNTRY_CODES = [
  { value: '+91', label: '+91 IN', name: 'India' },
  { value: '+1', label: '+1 US', name: 'United States / Canada' },
  { value: '+44', label: '+44 UK', name: 'United Kingdom' },
  { value: '+971', label: '+971 AE', name: 'United Arab Emirates' },
  { value: '+65', label: '+65 SG', name: 'Singapore' },
  { value: '+61', label: '+61 AU', name: 'Australia' },
  { value: '+94', label: '+94 LK', name: 'Sri Lanka' },
  { value: '+977', label: '+977 NP', name: 'Nepal' },
  { value: '+880', label: '+880 BD', name: 'Bangladesh' },
];

export interface PhoneFieldProps {
  label?: ReactNode;
  required?: boolean;
  countryCode: string;
  onCountryCodeChange: (v: string) => void;
  phone: string;
  onPhoneChange: (v: string) => void;
  onBlur?: () => void;
  error?: string;
  hint?: ReactNode;
  disabled?: boolean;
}

/** Country code + number, laid out like the reference ("+91 ▾ | 84445-62325"). */
export function PhoneField({ label, required, countryCode, onCountryCodeChange, phone, onPhoneChange, onBlur, error, hint, disabled }: PhoneFieldProps) {
  const id = useId();
  return (
    <Field id={id} label={label} required={required} error={error} hint={hint}>
      <div className="flex gap-2">
        <Select
          ariaLabel="Country code"
          value={countryCode}
          onValueChange={onCountryCodeChange}
          options={COUNTRY_CODES.map((c) => ({ value: c.value, label: c.label }))}
          disabled={disabled}
          className="w-[112px] shrink-0"
        />
        <div className={cn(controlClass({ error: !!error, disabled }), 'flex-1')}>
          <input
            id={id}
            type="tel"
            inputMode="tel"
            autoComplete="tel-national"
            placeholder="98765 43210"
            value={phone}
            disabled={disabled}
            maxLength={20}
            onChange={(e) => onPhoneChange(e.target.value)}
            onBlur={onBlur}
            aria-invalid={!!error || undefined}
            aria-describedby={describedBy(id, error, hint)}
            className="h-full w-full min-w-0 bg-transparent px-3 outline-none placeholder:text-ink-placeholder"
          />
        </div>
      </div>
    </Field>
  );
}
