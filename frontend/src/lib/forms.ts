import type { FieldValues, Path, UseFormSetError } from 'react-hook-form';
import { ApiError } from '@/services/api';

/**
 * Copies server field errors onto the form. Returns the message to show at form level
 * (null when every error landed on a field the form has).
 */
export function applyApiErrors<T extends FieldValues>(err: unknown, setError: UseFormSetError<T>, knownFields: readonly string[]): string | null {
  if (!(err instanceof ApiError)) return 'Something went wrong. Please try again.';
  let unplaced = false;
  for (const [field, message] of Object.entries(err.fields ?? {})) {
    if (knownFields.includes(field)) setError(field as Path<T>, { type: 'server', message });
    else unplaced = true;
  }
  return !err.fields || unplaced || Object.keys(err.fields).length === 0 ? err.message : null;
}
