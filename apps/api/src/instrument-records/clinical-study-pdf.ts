import { UnprocessableEntityException } from '@nestjs/common';
import { getTheraVisit, THERA_RETIRED_INSTRUMENT_NAME } from '@opendatacapture/schemas/thera';
import fontkit from '@pdf-lib/fontkit';
import { PDFDocument } from 'pdf-lib';

import {
  ClinicalPdfOverlay,
  readableClinicalValue,
  readClinicalPdfAsset,
  readClinicalPdfLayout
} from './clinical-pdf-overlay';
import { isOmegaData, isOmegaInstrument } from './omega-pdf';
import { overlayOrion } from './orion-pdf';
import { PdfPageDetails } from './pdf-page-details';
import { overlayThera, overlayTheraEnd } from './thera-pdf';

import type { ClinicalPdfRecord } from './clinical-pdf-overlay';

type PdfStudy = 'OMEGA' | 'ORION' | 'THERA';
const SOURCES = { ORION: 'orion-crf-2026-06-19', THERA: 'thera-crf-2026-09-18' };

function getPdfStudy(name?: string): PdfStudy | undefined {
  if (isOmegaInstrument(name)) return 'OMEGA';
  if (name === 'ORION_PR_2026_SELECTION' || name === 'ORION_PR_2026_FOLLOWUP') return 'ORION';
  if (name && (getTheraVisit(name) || name === THERA_RETIRED_INSTRUMENT_NAME)) return 'THERA';
  return undefined;
}

function getClinicalPatientCode(data: { [key: string]: unknown }, study: PdfStudy) {
  const keys = study === 'OMEGA' ? ['patientID'] : study === 'ORION' ? ['patient_code', 'user_code'] : ['patient_code'];
  const key = keys.find((key) => typeof data[key] === 'string' && data[key].trim());
  if (!key) throw new UnprocessableEntityException(`El registro ${study} no tiene un código de paciente válido.`);
  return data[key] as string;
}

function visitName(record: ClinicalPdfRecord) {
  return (
    getTheraVisit(record.instrumentName) ??
    (record.instrumentName === THERA_RETIRED_INSTRUMENT_NAME
      ? 'END'
      : record.instrumentName === 'ORION_PR_2026_SELECTION'
        ? 'SELECCIÓN'
        : 'SEGUIMIENTO')
  );
}

function theraEvents(overlays: ClinicalPdfOverlay[]) {
  let index = 0;
  for (const pdf of overlays) {
    for (const key of ['device_deficiency_records', 'adverse_event_records']) {
      const entries = pdf.value(key);
      if (!Array.isArray(entries)) continue;
      const events: unknown[] = entries;
      pdf.consume(key);
      for (const [eventIndex, value] of events.entries()) {
        if (!isOmegaData(value) || index >= 10) {
          pdf
            .withData(
              { [key]: value },
              21,
              `${visitName(pdf.record)} - ${key === 'device_deficiency_records' ? 'Deficiencia' : 'Acontecimiento adverso'} ${eventIndex + 1}`
            )
            .finish('');
          continue;
        }
        const top = 216 + index++ * 30.35;
        const entries: [string, unknown][] = [
          ['Fecha de inicio', pdf.dateText(value.onset_date) ?? readableClinicalValue(value.onset_date)],
          ['Tipo de registro', key === 'device_deficiency_records' ? 'Deficiencia' : 'Acontecimiento adverso grave'],
          ['Descripción', value.description],
          ['Signos clínicos', value.clinical_signs],
          ['Acción y evolución', value.action_evolution],
          ['Causalidad', value.causality],
          [
            'Estado',
            value.status === 'en_curso' ? 'En curso' : value.status === 'resuelto' ? 'Resuelto' : value.status
          ],
          ['Resolución', pdf.dateText(value.resolution_date) ?? readableClinicalValue(value.resolution_date)]
        ];
        entries.forEach(([label, value], column) =>
          pdf.write(
            21,
            74 + column * 87.6,
            top,
            80,
            readableClinicalValue(value),
            `${visitName(pdf.record)}: ${label}`,
            7
          )
        );
        const mapped = new Set([
          'action_evolution',
          'causality',
          'clinical_signs',
          'description',
          'onset_date',
          'resolution_date',
          'status'
        ]);
        pdf
          .withData(
            Object.fromEntries(Object.entries(value).filter(([field]) => !mapped.has(field))),
            21,
            `${visitName(pdf.record)} - Registro de seguridad ${index}`
          )
          .finish('');
      }
    }
  }
}

function orionEvents(overlays: ClinicalPdfOverlay[]) {
  const intensities = ['leve', 'moderada', 'intensa'];
  const outcomes = ['recuperado', 'recuperado_con_secuelas', 'en_recuperacion', 'continua', 'desconocido'];
  const seriousness = [
    'fallecimiento',
    'riesgo_vida',
    'hospitalizacion',
    'discapacidad',
    'anomalia_congenita',
    'medicamente_importante',
    'riesgo_transmision',
    'no_grave'
  ];
  let index = 0;
  for (const pdf of overlays) {
    const records = pdf.value('adverse_event_records');
    if (!Array.isArray(records)) continue;
    pdf.consume('adverse_event_records');
    for (const [eventIndex, value] of records.entries()) {
      if (!isOmegaData(value) || index >= 6) {
        pdf
          .withData(
            { adverse_event_records: value },
            14,
            `${visitName(pdf.record)} - Acontecimiento adverso ${eventIndex + 1}`
          )
          .finish('');
        continue;
      }
      const row = index++;
      const page = row === 5 ? 14 : 13;
      const top = row === 5 ? 204 : [175, 264, 352, 441, 501][row]!;
      pdf.write(page, 76, top, 88, readableClinicalValue(value.reaction), `Reacción ${row + 1}`, 7);
      pdf.write(
        page,
        174,
        top,
        58,
        pdf.dateText(value.onset_date) ?? readableClinicalValue(value.onset_date),
        `Inicio ${row + 1}`,
        7
      );
      pdf.write(
        page,
        444,
        top,
        62,
        pdf.dateText(value.resolution_date) ?? readableClinicalValue(value.resolution_date),
        `Resolución ${row + 1}`,
        7
      );
      pdf.write(page, 515, top, 68, readableClinicalValue(value.actions_taken), `Medidas ${row + 1}`, 7);
      const child = pdf.withData(value);
      if (row === 4) {
        child.choice('intensity', intensities, [13, 495, 522, 235, 305], [14, 111, 126, 235, 305]);
        child.choice('outcome', outcomes, [13, 492, 522, 305, 439], [14, 112, 156, 305, 439]);
        child.choice('seriousness', seriousness, [13, 491, 526, 588], [14, 112, 169, 588]);
      } else {
        const start = row === 5 ? 167 : 136 + row * 88.4;
        child.choice('intensity', intensities, [page, start, start + 88, 235, 305]);
        child.choice('outcome', outcomes, [page, start, start + 88, 305, 439]);
        child.choice('seriousness', seriousness, [page, start, start + 88, 588]);
      }
      const mapped = new Set([
        'actions_taken',
        'intensity',
        'onset_date',
        'outcome',
        'reaction',
        'resolution_date',
        'seriousness'
      ]);
      pdf
        .withData(
          Object.fromEntries(Object.entries(value).filter(([field]) => !mapped.has(field))),
          page,
          `${visitName(pdf.record)} - Acontecimiento adverso ${row + 1}`
        )
        .finish('');
    }
  }
}

async function renderClinicalStudyPdf(study: Exclude<PdfStudy, 'OMEGA'>, records: readonly ClinicalPdfRecord[]) {
  if (!records.length) throw new UnprocessableEntityException(`No hay formularios ${study} para descargar.`);
  const source = SOURCES[study];
  const [template, layout, fontBytes] = await Promise.all([
    readClinicalPdfAsset(`${source}.pdf`),
    readClinicalPdfLayout(`${source}.layout.json`),
    readClinicalPdfAsset('DejaVuSans.ttf')
  ]);
  const code = getClinicalPatientCode(records[0]!.data, study);
  const visits = new Map<string, ClinicalPdfRecord[]>();
  const order = study === 'THERA' ? ['V0', 'V1', 'V2', 'V3', 'V4', 'END'] : ['SELECCIÓN', 'SEGUIMIENTO'];
  for (const record of records) {
    if (getPdfStudy(record.instrumentName) !== study || getClinicalPatientCode(record.data, study) !== code) {
      throw new UnprocessableEntityException('Los registros del PDF no corresponden al mismo paciente y estudio.');
    }
    const visit = visitName(record);
    visits.set(visit, [...(visits.get(visit) ?? []), record]);
  }
  const result = await PDFDocument.create();
  // Repeated submissions get separate original packets, never overwrite another saved answer.
  for (
    let occurrence = 0;
    occurrence < Math.max(...[...visits.values()].map((records) => records.length));
    occurrence++
  ) {
    const document = await PDFDocument.load(template);
    if (document.getPageCount() !== (study === 'ORION' ? 14 : 21) || layout.length !== document.getPageCount()) {
      throw new Error(`Unexpected ${study} CRF template`);
    }
    document.registerFontkit(fontkit);
    const font = await document.embedFont(fontBytes, { subset: true });
    const details = new PdfPageDetails(font);
    const firstPages: { [visit: string]: number } =
      study === 'THERA' ? { END: 20, V0: 2, V1: 8, V2: 11, V3: 15, V4: 16 } : { SEGUIMIENTO: 9, SELECCIÓN: 2 };
    const overlays = order.flatMap((visit) => {
      const record = visits.get(visit)?.[occurrence];
      const page = firstPages[visit]!;
      return record ? [new ClinicalPdfOverlay(document, font, layout, record, `${study} ${visit}`, details, page)] : [];
    });
    for (const pdf of overlays) {
      const visit = getTheraVisit(pdf.record.instrumentName);
      if (study === 'ORION')
        overlayOrion(
          pdf,
          pdf.record.instrumentName === 'ORION_PR_2026_FOLLOWUP',
          !overlays.some((item) => item.record.instrumentName === 'ORION_PR_2026_FOLLOWUP')
        );
      else if (visit) overlayThera(pdf, visit);
      else overlayTheraEnd(pdf);
    }
    for (let page = 2; page <= layout.length; page++) {
      overlays[0]!.write(
        page,
        page > (study === 'ORION' ? 12 : 20) ? 330 : 205,
        page > (study === 'ORION' ? 12 : 20) && study === 'ORION' ? 82 : 91,
        225,
        code,
        'Código del paciente'
      );
    }
    if (study === 'THERA') theraEvents(overlays);
    else orionEvents(overlays);
    for (const pdf of overlays) pdf.finish(code);
    details.render();
    const completed = await PDFDocument.load(await document.save());
    for (const page of await result.copyPages(completed, completed.getPageIndices())) result.addPage(page);
  }
  result.setTitle(`${study} - Respuestas de los formularios`);
  result.setCreator('OpenDataCapture');
  return result.save();
}

export { getClinicalPatientCode, getPdfStudy, renderClinicalStudyPdf };
export type { PdfStudy };
