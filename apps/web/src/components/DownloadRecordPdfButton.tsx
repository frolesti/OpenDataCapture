import { useState } from 'react';

import { Button } from '@douglasneuroinformatics/libui/components';
import { useNotificationsStore, useTranslation } from '@douglasneuroinformatics/libui/hooks';
import axios from 'axios';
import { Download, Loader2 } from 'lucide-react';

export const DownloadRecordPdfButton = ({ recordId }: { recordId: string }) => {
  const [pending, setPending] = useState(false);
  const addNotification = useNotificationsStore((store) => store.addNotification);
  const { t } = useTranslation();
  const label = t({ en: 'Descarregar PDF del pacient', fr: 'Descargar PDF del paciente' });

  const download = async () => {
    setPending(true);
    try {
      const response = await axios.get<Blob>(`/v1/instrument-records/${recordId}/pdf`, {
        responseType: 'blob',
        suppressErrorNotification: true
      });
      if (response.data.type.split(';')[0] !== 'application/pdf') {
        throw new Error('The server did not return a PDF document');
      }
      const disposition: unknown = response.headers['content-disposition'];
      const filename = typeof disposition === 'string' ? /filename="([^"]+)"/.exec(disposition)?.[1] : undefined;
      const url = URL.createObjectURL(response.data);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = filename ?? 'CRF.pdf';
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      // Allow the browser to start reading the Blob before releasing it.
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) {
      console.error('Cannot download the patient CRF PDF', error);
      let message = t({
        en: "No s'ha pogut descarregar el PDF. Torneu-ho a intentar.",
        fr: 'No se ha podido descargar el PDF. Vuelva a intentarlo.'
      });
      if (
        axios.isAxiosError(error) &&
        error.response?.status === 422 &&
        error.response.data instanceof Blob &&
        error.response.data.type.includes('application/json')
      ) {
        try {
          const detail: unknown = JSON.parse(await error.response.data.text());
          if (detail && typeof detail === 'object' && 'message' in detail && typeof detail.message === 'string') {
            message = detail.message;
          }
        } catch (error) {
          console.error('Cannot read the PDF export validation message', error);
        }
      }
      addNotification({
        message,
        type: 'error'
      });
    } finally {
      setPending(false);
    }
  };

  return (
    <Button
      aria-label={label}
      disabled={pending}
      size="icon"
      title={label}
      variant="ghost"
      onClick={() => void download()}
    >
      {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
    </Button>
  );
};
