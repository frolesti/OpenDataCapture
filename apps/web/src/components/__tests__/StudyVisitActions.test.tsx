import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import axios from 'axios';
import { afterEach, expect, it, vi } from 'vitest';

import '@/services/i18n';

import { StudyVisitActions } from '../StudyVisitActions';

vi.mock('axios', () => ({ default: { get: vi.fn(), isAxiosError: vi.fn() } }));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it.each(['ORION', 'THERA'])(
  'offers a patient PDF for a merged %s row without editing or deleting visits',
  async (study) => {
    vi.mocked(axios.get).mockResolvedValue({
      data: new Blob(['%PDF-1.7'], { type: 'application/pdf' }),
      headers: { 'content-disposition': `attachment; filename="${study}-prueba.pdf"` }
    });
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:patient-crf');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    const clicked = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    const onEdit = vi.fn();
    const onDelete = vi.fn();
    render(
      <StudyVisitActions
        canDelete={false}
        canEdit={false}
        onDelete={onDelete}
        onEdit={onEdit}
        visits={[
          {
            __data__: {},
            __id__: `${study}-first-visit`,
            __instrumentId__: 'instrument',
            __subjectId__: 'investigator',
            label: 'Visita basal'
          }
        ]}
      />
    );
    const download = screen.getByRole('button', { name: /PDF/ });
    expect(download.hasAttribute('disabled')).toBe(false);
    fireEvent.click(download);
    await waitFor(() => expect(clicked).toHaveBeenCalledOnce());
    expect(axios.get).toHaveBeenLastCalledWith(`/v1/instrument-records/${study}-first-visit/pdf`, {
      responseType: 'blob',
      suppressErrorNotification: true
    });
    expect(onEdit).not.toHaveBeenCalled();
    expect(onDelete).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).toBeNull();
  }
);
