import type { ComponentType, ReactNode } from 'react';

import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import '@/services/i18n';

const mocks = vi.hoisted(() => ({
  dl: vi.fn(),
  archive: vi.fn(),
  download: vi.fn(),
  notify: vi.fn(),
  instrumentId: 'omega',
  filterOptions: {
    __healthCenter__: new Set<string>(),
    __subjectId__: new Set<string>()
  },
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
    filterOptions: mocks.filterOptions,
    filters: mocks.filters,
    instrument: { internal: { name: 'OMEGA_FF_AP_2025' } },
    instrumentId: mocks.instrumentId,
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
const allRecords = mocks.records;

beforeEach(() => {
  vi.clearAllMocks();
  mocks.filters = {};
  mocks.records = allRecords;
  mocks.instrumentId = 'omega';
  mocks.filterOptions = {
    __healthCenter__: new Set(['Hospital de ejemplo']),
    __subjectId__: new Set(['group$doctor-0', 'group$doctor-1'])
  };
  mocks.archive.mockResolvedValue(new Blob(['zip']));
});
afterEach(cleanup);

it('reveals PDF selection only on request, keeps the fraction in the download button and selects across pages', async () => {
  render(<Component />);
  const header = screen.getByTestId('datahub-header-actions');
  expect(within(header).getByRole('button', { name: 'Registro de cambios' })).toBeTruthy();
  expect(header.contains(screen.getByLabelText('Download format'))).toBe(true);
  expect(within(screen.getByTestId('datahub-filters')).queryByLabelText('Download format')).toBeNull();
  expect(screen.queryAllByRole('checkbox')).toHaveLength(0);
  expect(screen.queryByTestId('datahub-selection')).toBeNull();
  fireEvent.change(screen.getByLabelText('Download format'), { target: { value: 'CSV' } });
  expect(mocks.dl).toHaveBeenLastCalledWith(
    'CSV',
    mocks.records.map((row) => row.__id__)
  );
  fireEvent.change(screen.getByLabelText('Download format'), { target: { value: 'PDF (ZIP)' } });
  expect(mocks.archive).not.toHaveBeenCalled();
  expect(within(header).getByRole('status').textContent).toBe('0 / 20');
  expect((screen.getByRole('button', { name: 'Descargar PDF 0 / 20' }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByLabelText('Seleccionar todos los resultados filtrados'));
  expect(within(header).getByRole('status').textContent).toBe('20 / 20');
  expect(screen.getByTestId('datahub-selection').textContent).toBe('Seleccionar todo');
  fireEvent.click(screen.getByTestId('next-page-button'));
  expect((screen.getByLabelText('Seleccionar paciente patient-19') as HTMLInputElement).checked).toBe(true);
  fireEvent.click(screen.getByLabelText('Seleccionar paciente patient-19'));
  fireEvent.click(screen.getByRole('button', { name: 'Descargar PDF 19 / 20' }));
  await waitFor(() => expect(mocks.download).toHaveBeenCalled());
  expect(mocks.archive).toHaveBeenCalledWith(mocks.records.slice(0, 19), expect.any(Function));
  await waitFor(() => expect(screen.queryAllByRole('checkbox')).toHaveLength(0));
});

it('cancels selection and clears it on search/filter changes without restoring stale selections', async () => {
  const { rerender } = render(<Component />);
  const start = () => fireEvent.change(screen.getByLabelText('Download format'), { target: { value: 'PDF (ZIP)' } });
  start();
  fireEvent.click(screen.getByLabelText('Seleccionar paciente patient-1'));
  expect((screen.getByLabelText('Seleccionar todos los resultados filtrados') as HTMLInputElement).indeterminate).toBe(
    true
  );
  expect(screen.getByRole('status').textContent).toBe('1 / 20');
  fireEvent.click(screen.getByRole('button', { name: 'Cancelar selección PDF' }));
  expect(screen.queryAllByRole('checkbox')).toHaveLength(0);
  start();
  expect(screen.getByRole('status').textContent).toBe('0 / 20');
  fireEvent.click(screen.getByLabelText('Seleccionar paciente patient-1'));
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'doctor-19' } });
  expect(screen.queryAllByRole('checkbox')).toHaveLength(0);
  fireEvent.change(screen.getByLabelText('Download format'), { target: { value: 'CSV' } });
  expect(mocks.dl).toHaveBeenLastCalledWith('CSV', ['row-19']);
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: '' } });
  start();
  expect(screen.getByRole('status').textContent).toBe('0 / 20');
  fireEvent.click(screen.getByLabelText('Seleccionar paciente patient-0'));
  mocks.filters = { __subjectId__: 'group$doctor-0' };
  rerender(<Component />);
  expect(screen.queryAllByRole('checkbox')).toHaveLength(0);
  mocks.filters = {};
  rerender(<Component />);
  start();
  expect(screen.getByRole('status').textContent).toBe('0 / 20');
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
  fireEvent.click(screen.getByLabelText('Seleccionar paciente patient-1'));
  fireEvent.click(screen.getByRole('button', { name: 'Descargar PDF 1 / 20' }));
  expect((screen.getByRole('button', { name: 'Generando PDF 0 / 1' }) as HTMLButtonElement).disabled).toBe(true);
  rejectArchive(new Error('PDF generation failed'));
  await waitFor(() => expect(mocks.notify).toHaveBeenCalledWith(expect.objectContaining({ type: 'error' })));
  expect(mocks.download).not.toHaveBeenCalled();
  expect((screen.getByRole('button', { name: 'Descargar PDF 1 / 20' }) as HTMLButtonElement).disabled).toBe(false);
  log.mockRestore();
});

it('keeps distinct center and investigator filters when both option sets and the study are empty', () => {
  mocks.records = [];
  mocks.filterOptions = { __healthCenter__: new Set(), __subjectId__: new Set() };
  const { rerender } = render(<Component />);
  expect(within(screen.getByTestId('datahub-filters')).getAllByRole('combobox')).toHaveLength(2);
  expect(screen.queryAllByRole('checkbox')).toHaveLength(0);
  mocks.instrumentId = '__ORION_PR_2026__';
  rerender(<Component />);
  expect(within(screen.getByTestId('datahub-filters')).getAllByRole('combobox')).toHaveLength(2);
  expect((screen.getByLabelText('Download format') as HTMLSelectElement).disabled).toBe(true);
});
