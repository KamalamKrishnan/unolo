import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import type { Permission } from '@fieldops/shared';
import { PermissionMatrix } from './RolesPage';
import { applyApiErrors } from '@/lib/forms';
import { ApiError } from '@/services/api';

function Harness({ initial = [] as Permission[] }) {
  const [v, setV] = useState<Permission[]>(initial);
  return (
    <>
      <PermissionMatrix value={v} onChange={setV} />
      <output data-testid="value">{[...v].sort().join(',')}</output>
    </>
  );
}

describe('PermissionMatrix', () => {
  it('granting an action also grants view', async () => {
    render(<Harness />);
    await userEvent.click(screen.getByRole('checkbox', { name: 'Export Reports' }));
    expect(screen.getByTestId('value')).toHaveTextContent('reports:export,reports:view');
  });

  it('removing view removes every action for that module', async () => {
    render(<Harness initial={['orders:view', 'orders:create', 'orders:edit', 'tasks:view']} />);
    await userEvent.click(screen.getByRole('checkbox', { name: 'View Order' }));
    expect(screen.getByTestId('value')).toHaveTextContent(/^tasks:view$/);
  });

  it('row and column toggles', async () => {
    render(<Harness />);
    await userEvent.click(screen.getByRole('checkbox', { name: 'All actions for Expenses' }));
    expect(screen.getByTestId('value').textContent?.split(',')).toHaveLength(6);
    await userEvent.click(screen.getByRole('checkbox', { name: 'Approve for all modules' }));
    // approve (11 modules) + view (11) + Expenses' other 4 actions
    expect(screen.getByTestId('value').textContent?.split(',')).toHaveLength(11 + 11 + 4);
  });
});

describe('applyApiErrors', () => {
  it('puts known field errors on fields and returns no form message', () => {
    const setError = vi.fn();
    const msg = applyApiErrors(new ApiError(409, 'CONFLICT', 'dup', { email: 'Taken' }), setError, ['email']);
    expect(setError).toHaveBeenCalledWith('email', { type: 'server', message: 'Taken' });
    expect(msg).toBeNull();
  });
  it('returns the message for unknown fields or non-field errors', () => {
    const setError = vi.fn();
    expect(applyApiErrors(new ApiError(409, 'X', 'Has reportees'), setError, ['email'])).toBe('Has reportees');
    expect(applyApiErrors(new ApiError(400, 'X', 'Bad', { other: 'x' }), setError, ['email'])).toBe('Bad');
    expect(applyApiErrors(new Error('boom'), setError, [])).toBe('Something went wrong. Please try again.');
  });
});
