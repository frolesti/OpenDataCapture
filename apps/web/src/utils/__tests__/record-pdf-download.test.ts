import axios from 'axios';
import JSZip from 'jszip';
import { beforeEach, expect, it, vi } from 'vitest';

import { createPatientPdfArchive } from '../record-pdf-download';

vi.mock('axios', () => ({ default: { get: vi.fn() } }));
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(axios.get).mockResolvedValue({
    data: new Blob(['%PDF-patient'], { type: 'application/pdf' }),
    headers: { 'content-disposition': 'attachment; filename="THERA-duplicate.pdf"' }
  });
});
const row = (id: string, subject = 'group$author', code = id) => ({
  __id__: id,
  __subjectId__: subject,
  __groupId__: 'group',
  __data__: { patient_code: code }
});

it('archives one complete PDF per patient, preserves investigators with identical codes and avoids filename collisions', async () => {
  const progress = vi.fn();
  const blob = await createPatientPdfArchive(
    [
      { ...row('a'), __visits__: [{ __id__: 'visit-a' }] },
      row('a-repeat', 'group$author', 'a'),
      row('b', 'group$another', 'a')
    ],
    progress
  );
  const zip = await JSZip.loadAsync(await blob.arrayBuffer());
  expect(Object.keys(zip.files)).toEqual(['1-THERA-duplicate.pdf', '3-THERA-duplicate.pdf']);
  expect(await zip.file('1-THERA-duplicate.pdf')!.async('string')).toBe('%PDF-patient');
  expect(axios.get).toHaveBeenCalledTimes(2);
  expect(axios.get).toHaveBeenNthCalledWith(1, '/v1/instrument-records/visit-a/pdf', expect.any(Object));
  expect(axios.get).toHaveBeenNthCalledWith(2, '/v1/instrument-records/b/pdf', expect.any(Object));
  expect(progress.mock.calls).toEqual([[1], [2], [3]]);
});

it('rejects the entire archive if one patient fails instead of producing an incomplete ZIP', async () => {
  vi.mocked(axios.get)
    .mockResolvedValueOnce({
      data: new Blob(['%PDF-first-patient'], { type: 'application/pdf' }),
      headers: {}
    })
    .mockRejectedValueOnce(new Error('Export failed'));
  await expect(createPatientPdfArchive([row('a'), row('b')], vi.fn())).rejects.toThrow('Export failed');
  expect(axios.get).toHaveBeenCalledTimes(2);
});
