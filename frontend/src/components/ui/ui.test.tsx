import { describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { Button, ConfirmDialog, DataTable, Modal, Pagination, SearchInput, Switch, TextField, ToastProvider, useToast, type ColumnDef } from './index';

describe('Button', () => {
  it('is disabled and busy while loading', () => {
    render(<Button loading>Save</Button>);
    const btn = screen.getByRole('button', { name: 'Save' });
    expect(btn).toBeDisabled();
    expect(btn).toHaveAttribute('aria-busy', 'true');
  });
});

describe('TextField', () => {
  it('links label, shows counter and error', async () => {
    render(<TextField label="First name" required maxLength={45} showCount error="Required" />);
    const input = screen.getByLabelText(/First name/);
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByRole('alert')).toHaveTextContent('Required');
    await userEvent.type(input, 'Anita');
    expect(screen.getByText('5/45')).toBeInTheDocument();
  });
});

describe('SearchInput', () => {
  it('emits immediately with debounce 0 and clears on Escape', async () => {
    const onChange = vi.fn();
    function Wrap() {
      const [v, setV] = useState('');
      return <SearchInput value={v} debounceMs={0} onChange={(x) => { setV(x); onChange(x); }} />;
    }
    render(<Wrap />);
    const box = screen.getByRole('searchbox');
    await userEvent.type(box, 'ab');
    expect(onChange).toHaveBeenLastCalledWith('ab');
    await userEvent.keyboard('{Escape}');
    expect(onChange).toHaveBeenLastCalledWith('');
  });
});

describe('Switch', () => {
  it('toggles aria-checked', async () => {
    function Wrap() {
      const [on, setOn] = useState(false);
      return <Switch checked={on} onCheckedChange={setOn} label="Active" />;
    }
    render(<Wrap />);
    const sw = screen.getByRole('switch', { name: 'Active' });
    expect(sw).toHaveAttribute('aria-checked', 'false');
    await userEvent.click(sw);
    expect(sw).toHaveAttribute('aria-checked', 'true');
  });
});

describe('Pagination', () => {
  it('shows range and disables bounds', async () => {
    const onPage = vi.fn();
    render(<Pagination page={0} pageSize={10} total={25} onPageChange={onPage} />);
    expect(screen.getByText('1–10 of 25')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Go to previous page' })).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: 'Go to next page' }));
    expect(onPage).toHaveBeenCalledWith(1);
  });
});

describe('Modal', () => {
  it('closes on Escape and can block dismissal', async () => {
    const onOpenChange = vi.fn();
    const { rerender } = render(<Modal open title="Edit" onOpenChange={onOpenChange}>Body</Modal>);
    expect(screen.getByRole('dialog', { name: 'Edit' })).toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    expect(onOpenChange).toHaveBeenCalledWith(false);

    onOpenChange.mockClear();
    rerender(<Modal open title="Edit" onOpenChange={onOpenChange} dismissible={false}>Body</Modal>);
    await userEvent.keyboard('{Escape}');
    expect(onOpenChange).not.toHaveBeenCalled();
  });
});

describe('ConfirmDialog', () => {
  it('closes after a successful async confirm', async () => {
    const onOpenChange = vi.fn();
    const onConfirm = vi.fn().mockResolvedValue(undefined);
    render(<ConfirmDialog open title="Delete?" message="Sure?" onOpenChange={onOpenChange} onConfirm={onConfirm} confirmLabel="Delete" />);
    await userEvent.click(screen.getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
  });

  it('stays open and shows the error when confirm rejects', async () => {
    const onOpenChange = vi.fn();
    render(
      <ConfirmDialog open title="Delete?" message="Sure?" onOpenChange={onOpenChange} onConfirm={() => Promise.reject(new Error('Server said no'))} confirmLabel="Delete" />,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(await screen.findByText('Server said no')).toBeInTheDocument();
    expect(onOpenChange).not.toHaveBeenCalledWith(false);
  });
});

describe('Toast', () => {
  it('announces messages', async () => {
    function Trigger() {
      const t = useToast();
      return <button onClick={() => t.success('Saved', 'All good')}>go</button>;
    }
    render(
      <ToastProvider>
        <Trigger />
      </ToastProvider>,
    );
    await userEvent.click(screen.getByText('go'));
    expect(screen.getByRole('status')).toHaveTextContent('Saved');
  });
});

interface Row {
  id: string;
  name: string;
  age: number;
}
const rows: Row[] = Array.from({ length: 23 }, (_, i) => ({ id: String(i), name: `Person ${String.fromCharCode(90 - i)}`, age: 20 + i }));
const cols: ColumnDef<Row>[] = [
  { accessorKey: 'name', header: 'Name' },
  { accessorKey: 'age', header: 'Age' },
];

describe('DataTable', () => {
  it('paginates client-side', async () => {
    render(<DataTable caption="People" columns={cols} data={rows} getRowId={(r) => r.id} pageSize={10} />);
    const table = screen.getByRole('table', { name: 'People' });
    expect(within(table).getAllByRole('row')).toHaveLength(11); // header + 10
    await userEvent.click(screen.getByRole('button', { name: 'Go to next page' }));
    expect(screen.getByText('11–20 of 23')).toBeInTheDocument();
  });

  it('sorts when a header is clicked', async () => {
    render(<DataTable caption="People" columns={cols} data={rows} getRowId={(r) => r.id} pageSize={50} />);
    await userEvent.click(screen.getByRole('button', { name: 'Name' }));
    const header = screen.getByRole('columnheader', { name: /Name/ });
    expect(header).toHaveAttribute('aria-sort', 'ascending');
    const firstCell = screen.getAllByRole('row')[1]!;
    expect(firstCell).toHaveTextContent('Person D');
  });

  it('selects rows and renders bulk actions', async () => {
    const bulk = vi.fn((ids: string[]) => <span>bulk:{ids.length}</span>);
    render(<DataTable caption="People" columns={cols} data={rows} getRowId={(r) => r.id} selectable bulkActions={bulk} />);
    const boxes = screen.getAllByRole('checkbox', { name: 'Select row' });
    await userEvent.click(boxes[0]!);
    await userEvent.click(boxes[1]!);
    expect(screen.getByText('2 selected')).toBeInTheDocument();
    expect(screen.getByText('bulk:2')).toBeInTheDocument();
  });

  it('shows empty, loading and error states', () => {
    const { rerender } = render(<DataTable caption="People" columns={cols} data={[]} getRowId={(r) => r.id} emptyTitle="No people" />);
    expect(screen.getByText('No people')).toBeInTheDocument();
    rerender(<DataTable caption="People" columns={cols} data={[]} getRowId={(r) => r.id} loading />);
    expect(screen.queryByText('No people')).not.toBeInTheDocument();
    rerender(<DataTable caption="People" columns={cols} data={[]} getRowId={(r) => r.id} error={new Error('Boom')} onRetry={() => {}} />);
    expect(screen.getByRole('alert')).toHaveTextContent('Boom');
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();
  });
});
