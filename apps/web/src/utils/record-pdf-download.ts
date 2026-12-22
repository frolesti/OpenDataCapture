import axios from 'axios';
import JSZip from 'jszip';

type PdfExportRow = {
  __data__: { [key: string]: unknown };
  __groupId__?: null | string;
  __id__: string;
  __subjectId__: string;
  __visits__?: { __id__: string }[];
};

async function getRecordPdf(recordId: string) {
  const response = await axios.get<Blob>(`/v1/instrument-records/${recordId}/pdf`, {
    responseType: 'blob',
    suppressErrorNotification: true
  });
  if (response.data.type.split(';')[0] !== 'application/pdf') {
    throw new Error('The server did not return a PDF document');
  }
  const disposition: unknown = response.headers['content-disposition'];
  const filename = typeof disposition === 'string' ? /filename="([^"]+)"/.exec(disposition)?.[1] : undefined;
  return { blob: response.data, filename: filename ?? 'CRF.pdf' };
}

async function createPatientPdfArchive(rows: readonly PdfExportRow[], onProgress: (completed: number) => void) {
  if (!rows.length) throw new Error('No patient records selected');
  const zip = new JSZip();
  const seen = new Set<string>();
  for (const [index, row] of rows.entries()) {
    const code = row.__data__.patientID ?? row.__data__.patient_code ?? row.__data__.user_code;
    const key = JSON.stringify([row.__groupId__, row.__subjectId__, code || row.__id__]);
    if (!seen.has(key)) {
      const { blob, filename } = await getRecordPdf(row.__visits__?.[0]?.__id__ ?? row.__id__);
      // Prefix with the row number to preserve patients with colliding codes or filenames.
      const safeFilename = filename.replace(/[^a-zA-Z0-9._-]/g, '_');
      zip.file(`${index + 1}-${safeFilename}`, await blob.arrayBuffer());
      seen.add(key);
    }
    onProgress(index + 1);
  }
  return zip.generateAsync({ type: 'blob' });
}

export { createPatientPdfArchive, getRecordPdf };
