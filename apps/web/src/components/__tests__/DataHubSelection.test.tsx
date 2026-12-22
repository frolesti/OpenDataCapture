import type { ComponentType, ReactNode } from 'react';

import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import '@/services/i18n';

const mocks = vi.hoisted(() => ({
  dl: vi.fn(),
  archive: vi.fn(),
  download: vi.fn(),
  notify: vi.fn(),
  filters: {} as { [key: string]: string },
  records: Array.from({ length: 20 }, (_, index) => ({
    __id__: `row-${index}`,
    __subjectId__: `group$doctor-${index}`,
    __instrumentId__: 'omega',
    __groupId__: 'group',
    __date__: new Date('2026-01-08'),
    __data__: { patientID: `patient-${index}` },
    patientID: `patient-${index}`
  }))
}));
vi.mock('@tanstack/react-router', () => ({
  createFileRoute: () => (options: unknown) => ({ options }),
  useNavigate: () => vi.fn()
}));
vi.mock('@/store', () => ({
  useAppStore: (selector: (store: unknown) => unknown) =>
    selector({
      currentGroup: { id: 'group' },
      currentUser: { username: 'admin', basePermissionLevel: 'ADMIN', groups: [] },
      changeGroup: vi.fn()
    })
}));
vi.mock('@/hooks/useSubjectsQuery', () => ({ useSubjectsQuery: () => ({ data: [] }) }));
vi.mock('@/hooks/useDeleteInstrumentRecordMutation', () => ({ useDeleteInstrumentRecordMutation: () => ({}) }));
vi.mock('@/components/SelectInstrument', () => ({ SelectInstrument: () => <button>OMEGA</button> }));
vi.mock('@/components/DownloadRecordPdfButton', () => ({
  DownloadRecordPdfButton: () => <button>Individual PDF</button>
}));
vi.mock('@/utils/record-pdf-download', () => ({ createPatientPdfArchive: mocks.archive }));
vi.mock('@/hooks/useGlobalInstrumentVisualization', () => ({
  useGlobalInstrumentVisualization: () => ({
    dl: mocks.dl,
    filterOptions: {
      __subjectId__: new Set(['group$doctor-0', 'group$doctor-1']),
      SITE_HOSPITAL: new Set(['Hospital universitario con nombre largo']),
      INSTITUCION: new Set(['Institución clínica con nombre largo'])
    },
    filters: mocks.filters,
    instrument: { internal: { name: 'OMEGA_FF_AP_2025' } },
    instrumentId: 'omega',
    instrumentOptions: {},
    records: mocks.records,
    setFilter: vi.fn(),
    setInstrumentId: vi.fn(),
    setMinDate: vi.fn()
  })
}));
vi.mock('@douglasneuroinformatics/libui/hooks', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@douglasneuroinformatics/libui/hooks')>()),
  useDownload: () => mocks.download,
  useNotificationsStore: (selector: (store: { addNotification: typeof mocks.notify }) => unknown) =>
    selector({ addNotification: mocks.notify }),
  useTranslation: () => ({
    t: (value: string | { fr: string }) =>
      typeof value === 'string' ? ({ 'core.download': 'Descargar' }[value] ?? value) : value.fr
  })
}));
vi.mock('@douglasneuroinformatics/libui/components', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@douglasneuroinformatics/libui/components')>()),
  ActionDropdown: ({
    title,
    options,
    onSelection,
    disabled,
    className
  }: {
    title: string;
    options: string[];
    onSelection: (value: string) => void;
    disabled?: boolean;
    className?: string;
  }) => (
    <label className={className}>
      {title}
      <select
        aria-label="Download format"
        disabled={disabled}
        value=""
        onChange={(event) => onSelection(event.target.value)}
      >
        <option value="">Download</option>
        {options.map((value) => (
          <option key={value}>{value}</option>
        ))}
      </select>
    </label>
  ),
  AlertDialog: Object.assign(({ children }: { children: ReactNode }) => <div hidden>{children}</div>, {
    Content: ({ children }: { children: ReactNode }) => <div>{children}</div>,
    Header: ({ children }: { children: ReactNode }) => <div>{children}</div>,
    Title: ({ children }: { children: ReactNode }) => <div>{children}</div>,
    Description: ({ children }: { children: ReactNode }) => <div>{children}</div>,
    Footer: ({ children }: { children: ReactNode }) => <div>{children}</div>,
    Cancel: () => null,
    Action: () => null
  })
}));
import { Route } from '../../routes/_app/datahub';
const Component = Route.options.component as ComponentType;

beforeEach(() => {
  vi.clearAllMocks();
  mocks.filters = {};
  mocks.archive.mockResolvedValue(new Blob(['zip']));
});
afterEach(cleanup);

it('keeps downloads beside the audit action and outside filters; selects filtered patients across pagination for CSV and ZIP', async () => {
  render(<Component />);
  const header = screen.getByTestId('datahub-header-actions');
  expect(within(header).getByRole('button', { name: 'Registro de cambios' })).toBeTruthy();
  expect(header.contains(screen.getByLabelText('Download format'))).toBe(true);
  expect(within(screen.getByTestId('datahub-filters')).queryByLabelText('Download format')).toBeNull();
  fireEvent.click(screen.getByLabelText('Seleccionar todos los resultados filtrados'));
  expect(screen.getByRole('status').textContent).toBe('20 seleccionados de 20');
  fireEvent.click(screen.getByTestId('next-page-button'));
  expect((screen.getByLabelText('Seleccionar paciente patient-19') as HTMLInputElement).checked).toBe(true);
  fireEvent.change(screen.getByLabelText('Download format'), { target: { value: 'CSV' } });
  expect(mocks.dl).toHaveBeenLastCalledWith(
    'CSV',
    mocks.records.map((row) => row.__id__)
  );
  fireEvent.change(screen.getByLabelText('Download format'), { target: { value: 'PDF (ZIP)' } });
  await waitFor(() => expect(mocks.download).toHaveBeenCalled());
  expect(mocks.archive).toHaveBeenCalledWith(mocks.records, expect.any(Function));
});

it('downloads a single selection; clears selection on search/filter changes and does not restore stale selection when reverting them', async () => {
  const { rerender } = render(<Component />);
  fireEvent.click(screen.getByLabelText('Seleccionar paciente patient-1'));
  expect((screen.getByLabelText('Seleccionar todos los resultados filtrados') as HTMLInputElement).indeterminate).toBe(
    true
  );
  fireEvent.change(screen.getByLabelText('Download format'), { target: { value: 'Excel' } });
  expect(mocks.dl).toHaveBeenLastCalledWith('Excel', ['row-1']);
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'doctor-19' } });
  expect(screen.getByRole('status').textContent).toBe('0 seleccionados de 1');
  fireEvent.change(screen.getByLabelText('Download format'), { target: { value: 'CSV' } });
  expect(mocks.dl).toHaveBeenLastCalledWith('CSV', ['row-19']);
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: '' } });
  expect(screen.getByRole('status').textContent).toBe('0 seleccionados de 20');
  fireEvent.click(screen.getByLabelText('Seleccionar paciente patient-0'));
  mocks.filters = { __subjectId__: 'group$doctor-0' };
  rerender(<Component />);
  expect(screen.getByRole('status').textContent).toBe('0 seleccionados de 20');
  mocks.filters = {};
  rerender(<Component />);
  expect(screen.getByRole('status').textContent).toBe('0 seleccionados de 20');
});

it('disables repeated downloads while creating the archive and reports failure without downloading a partial ZIP', async () => {
  let rejectArchive!: (error: Error) => void;
  mocks.archive.mockImplementationOnce(
    () =>
      new Promise((_resolve, reject) => {
        rejectArchive = reject;
      })
  );
  const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  render(<Component />);
  fireEvent.change(screen.getByLabelText('Download format'), { target: { value: 'PDF (ZIP)' } });
  expect((screen.getByLabelText('Download format') as HTMLSelectElement).disabled).toBe(true);
  rejectArchive(new Error('PDF generation failed'));
  await waitFor(() => expect(mocks.notify).toHaveBeenCalledWith(expect.objectContaining({ type: 'error' })));
  expect(mocks.download).not.toHaveBeenCalled();
  expect((screen.getByLabelText('Download format') as HTMLSelectElement).disabled).toBe(false);
  log.mockRestore();
});
