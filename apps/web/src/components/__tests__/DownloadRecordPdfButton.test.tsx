import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import axios from 'axios';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { DownloadRecordPdfButton } from '../DownloadRecordPdfButton';

const mocks = vi.hoisted(() => ({ notify: vi.fn() }));
vi.mock('axios', () => ({ default: { get: vi.fn(), isAxiosError: vi.fn() } }));
vi.mock('@douglasneuroinformatics/libui/hooks', () => ({
  useNotificationsStore: (selector: (store: { addNotification: typeof mocks.notify }) => unknown) =>
    selector({ addNotification: mocks.notify }),
  useTranslation: () => ({ t: (value: { fr: string }) => value.fr })
}));
vi.mock('@douglasneuroinformatics/libui/components', () => ({
  Button: ({
    size: _size,
    variant: _variant,
    ...props
  }: React.ButtonHTMLAttributes<HTMLButtonElement> & { size?: string; variant?: string }) => <button {...props} />
}));

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(axios.isAxiosError).mockReturnValue(false);
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:omega-test');
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it('downloads a PDF through the authenticated record endpoint without editing or deleting anything', async () => {
  vi.mocked(axios.get).mockResolvedValue({
    data: new Blob(['%PDF-1.7'], { type: 'application/pdf' }),
    headers: { 'content-disposition': 'attachment; filename="OMEGA-prueba.pdf"' }
  });
  let downloadedFilename: string | undefined;
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    downloadedFilename = this.download;
  });
  render(<DownloadRecordPdfButton recordId="record-id" />);
  fireEvent.click(screen.getByRole('button', { name: 'Descargar PDF del paciente' }));
  await waitFor(() => expect(downloadedFilename).toBe('OMEGA-prueba.pdf'));
  expect(axios.get).toHaveBeenCalledExactlyOnceWith('/v1/instrument-records/record-id/pdf', {
    responseType: 'blob',
    suppressErrorNotification: true
  });
  expect(mocks.notify).not.toHaveBeenCalled();
});

it.each(['request failure', 'not a PDF'])(
  'surfaces %s and enables retry instead of downloading a broken file',
  async (failure) => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    if (failure === 'request failure') vi.mocked(axios.get).mockRejectedValue(new Error('Failure'));
    else vi.mocked(axios.get).mockResolvedValue({ data: new Blob(['{}'], { type: 'application/json' }), headers: {} });
    render(<DownloadRecordPdfButton recordId="record-id" />);
    const button = screen.getByRole('button');
    fireEvent.click(button);
    await waitFor(() =>
      expect(mocks.notify).toHaveBeenCalledWith({
        type: 'error',
        message: 'No se ha podido descargar el PDF. Vuelva a intentarlo.'
      })
    );
    expect(button.hasAttribute('disabled')).toBe(false);
    expect(HTMLAnchorElement.prototype.click).not.toHaveBeenCalled();
  }
);

it('shows actionable PDF validation errors returned as JSON blobs', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.mocked(axios.isAxiosError).mockReturnValue(true);
  vi.mocked(axios.get).mockRejectedValue({
    response: {
      status: 422,
      data: new Blob([JSON.stringify({ message: 'Faltan las iniciales del investigador.' })], {
        type: 'application/json'
      })
    }
  });
  render(<DownloadRecordPdfButton recordId="record-id" />);
  fireEvent.click(screen.getByRole('button'));
  await waitFor(() =>
    expect(mocks.notify).toHaveBeenCalledWith({
      type: 'error',
      message: 'Faltan las iniciales del investigador.'
    })
  );
});
