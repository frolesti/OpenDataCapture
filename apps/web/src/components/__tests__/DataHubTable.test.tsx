import { ClientTable } from '@douglasneuroinformatics/libui/components';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';

import '@/services/i18n';

afterEach(cleanup);

const columns = [{ field: 'name', label: 'Patient' }] as const;
const data = Array.from({ length: 40 }, (_, index) => ({ name: `Patient ${index + 1}` }));

it('renders row-count controls beside the existing range and navigation, outside the table scroller', () => {
  render(
    <ClientTable
      columns={[...columns]}
      data={data}
      entriesPerPage={15}
      paginationContent={
        <label>
          Rows per page
          <select defaultValue="15">
            <option>15</option>
          </select>
        </label>
      }
    />
  );
  const control = screen.getByRole('combobox', { name: 'Rows per page' });
  const footer = screen.getByTestId('page-numbers').parentElement!.parentElement!;
  expect(footer.contains(control)).toBe(true);
  expect(within(footer).getByTestId('next-page-button')).toBeTruthy();
  expect(screen.getByRole('table').parentElement!.contains(control)).toBe(false);
  expect(screen.getAllByRole('row')).toHaveLength(16);
  fireEvent.click(screen.getByTestId('next-page-button'));
  expect(screen.getByTestId('page-numbers').textContent).toBe('16 - 30 / 40');
});

it('keeps a valid page when the row count increases or filtering reduces the records', () => {
  const { rerender } = render(<ClientTable columns={[...columns]} data={data} entriesPerPage={15} />);
  fireEvent.click(screen.getByTestId('last-page-button'));
  expect(screen.getByTestId('page-numbers').textContent).toBe('31 - 40 / 40');

  rerender(<ClientTable columns={[...columns]} data={data} entriesPerPage={100} />);
  expect(screen.getByTestId('page-numbers').textContent).toBe('1 - 40 / 40');
  expect(screen.getAllByRole('row')).toHaveLength(41);
  expect(screen.getByTestId('next-page-button').hasAttribute('disabled')).toBe(true);

  rerender(<ClientTable columns={[...columns]} data={data.slice(0, 2)} entriesPerPage={15} />);
  expect(screen.getByTestId('page-numbers').textContent).toBe('1 - 2 / 2');
  rerender(<ClientTable columns={[...columns]} data={[]} entriesPerPage={15} />);
  expect(screen.getByTestId('page-numbers').textContent).toBe('0 - 0 / 0');
});
