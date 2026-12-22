import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { PDFDocument, PDFPage } from 'pdf-lib';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { getClinicalPatientCode, renderClinicalStudyPdf } from '../clinical-study-pdf';

import type { ClinicalPdfRecord } from '../clinical-pdf-overlay';

const investigator = { firstName: 'Ana María', lastName: 'Ejemplo', username: 'investigadora.demo' };
const record = (instrumentName: string, data: { [key: string]: unknown } = {}): ClinicalPdfRecord => ({
  data: { patient_code: 'PACIENTE-DEMO', ...data },
  date: new Date('2026-01-08T12:00:00Z'),
  instrumentName,
  investigator
});
afterEach(() => vi.restoreAllMocks());

describe('Original clinical study CRF exports', () => {
  it(
    'fills one THERA packet in visit order, signs all saved visits and retains the landscape event page',
    { timeout: 15000 },
    async () => {
      const text = vi.spyOn(PDFPage.prototype, 'drawText');
      const circles = vi.spyOn(PDFPage.prototype, 'drawEllipse');
      const records = ['V4', 'V1', 'V3', 'V0', 'V2'].map((visit) =>
        record(`THERA_SGM_2026_${visit}`, {
          cervantes_1: 5,
          childbirth_types: new Set(['cesarea', 'vaginal_sin']),
          eva_dryness: 0,
          fsfi_1: 'nunca',
          fsfi_4: 'pocas',
          fsfi_6: 'sin_actividad',
          hormonal_types: { __deserializedType: 'Set', __isSerializedType: true, value: ['tamoxifeno', 'otro'] },
          pgi_i: 'igual',
          professional_attestation: true,
          serious_adverse_event: 'no',
          vhi_elasticity: 1,
          visit_date: '2026-01-08',
          vulvar_pain: 0
        })
      );
      const result = await PDFDocument.load(await renderClinicalStudyPdf('THERA', records));
      const source = await PDFDocument.load(await readFile(path.resolve('public/pdf/thera-crf-2026-09-18.pdf')));
      expect(result.getPageCount()).toBe(21);
      expect(result.getPages().map((page) => page.getWidth())).toEqual(
        source.getPages().map((page) => page.getWidth())
      );
      const signatures = text.mock.calls.filter(([value]) => value === investigator.username);
      expect(signatures).toHaveLength(6);
      expect(text.mock.calls.filter(([value]) => value === 'AME')).toHaveLength(6);
      expect(signatures.map(([, options]) => options?.y)).toEqual([
        expect.any(Number),
        expect.any(Number),
        expect.any(Number),
        expect.any(Number),
        expect.any(Number),
        expect.any(Number)
      ]);
      expect(circles).toHaveBeenCalledTimes(11);
      expect(text.mock.calls.filter(([value, options]) => value === '0' && options?.x === 341)).toHaveLength(
        records.length
      );
      expect(text.mock.calls.map(([value]) => value).join('\n')).not.toContain('__deserializedType');
    }
  );

  it('keeps unsaved visits and conditional choices blank, and never reconstructs individual eligibility from an aggregate', async () => {
    const text = vi.spyOn(PDFPage.prototype, 'drawText');
    await renderClinicalStudyPdf('ORION', [
      record('ORION_PR_2026_SELECTION', {
        exclusion_all: 'no',
        inclusion_all: 'si',
        retro_eq5d_vas: 0
      })
    ]);
    expect(text.mock.calls.filter(([value]) => value === investigator.username)).toHaveLength(2);
    expect(text.mock.calls.filter(([value]) => value === 'X')).toHaveLength(0);
    const output = text.mock.calls.map(([value]) => value).join('\n');
    expect(output).toContain('inclusion all: Sí');
    expect(output).toContain('exclusion all: No');
  });

  it('places THERA intervention volumes inside the blank, without overwriting the printed question or unit', async () => {
    const text = vi.spyOn(PDFPage.prototype, 'drawText');
    await renderClinicalStudyPdf('THERA', [
      record('THERA_SGM_2026_V0', { injection_volume_ml: 2 }),
      record('THERA_SGM_2026_V1', { injection_volume_ml: 2 })
    ]);
    const values = text.mock.calls.filter(([value]) => value === '2');
    expect(values).toHaveLength(2);
    for (const [value, options] of values) {
      expect(options!.x).toBeGreaterThan(262);
      expect(options!.x! + options!.font!.widthOfTextAtSize(value, options!.size!)).toBeLessThan(299);
    }
  });

  it('maps ORION split questionnaires and all six adverse-event rows, including the row split across landscape pages', async () => {
    const text = vi.spyOn(PDFPage.prototype, 'drawText');
    const events = Array.from({ length: 7 }, (_, i) => ({
      actions_taken: `Medidas ${i + 1}`,
      additional_comments: `Comentario ${i + 1}`,
      intensity: 'intensa',
      onset_date: '08-01-2026',
      outcome: 'desconocido',
      reaction: `Evento ${i + 1}`,
      seriousness: new Set(['no_grave'])
    }));
    const pdf = await PDFDocument.load(
      await renderClinicalStudyPdf('ORION', [
        record('ORION_PR_2026_SELECTION', { prosp_eq5d_pain: '5', retro_sleep_quality: '5' }),
        record('ORION_PR_2026_FOLLOWUP', {
          adverse_event_records: events,
          cgi_improvement: '8',
          eq5d_pain: '1',
          followup_date: '08-01-2026',
          mmas_forget: 'no',
          sleep_quality: '3'
        })
      ])
    );
    expect(pdf.getPage(12).getWidth()).toBeGreaterThan(pdf.getPage(12).getHeight());
    const output = text.mock.calls.map(([value]) => value).join('\n');
    expect(output).toContain('Comentario 7');
    expect(output).toContain('Evento 7');
    expect(output).not.toContain('[object Object]');
    expect(text.mock.calls.filter(([value]) => value === investigator.username)).toHaveLength(3);
    expect(text.mock.calls.filter(([value]) => value === 'X')).toHaveLength(24);
  });

  it('does not overwrite historical embedded followup responses when a separate followup exists', async () => {
    const text = vi.spyOn(PDFPage.prototype, 'drawText');
    await renderClinicalStudyPdf('ORION', [
      record('ORION_PR_2026_SELECTION', { followup_date: '01-01-2026', followup_eq5d_vas: 23 }),
      record('ORION_PR_2026_FOLLOWUP', { eq5d_vas: 97, followup_date: '08-01-2026' })
    ]);
    const output = text.mock.calls.map(([value]) => value).join('\n');
    expect(output).toContain('followup eq5d vas: 23');
    expect(output).toContain('97');
  });

  it('uses separate packets for repeated submissions and preserves overflow and historical unmapped fields losslessly', async () => {
    const text = vi.spyOn(PDFPage.prototype, 'drawText');
    const notes = 'Texto clínico extenso y verificable. '.repeat(350);
    const pdf = await PDFDocument.load(
      await renderClinicalStudyPdf('THERA', [
        record('THERA_SGM_2026_V3', {
          add_historical_note: 'Nota histórica adicional',
          initials: 'Iniciales históricas alternativas',
          Investigator_initials: 'GUARDADAS',
          previous_notes: notes,
          visit_date: '2026-01-08'
        }),
        record('THERA_SGM_2026_V3', { old_flag: false, old_measure: 0, visit_date: '2026-01-09' })
      ])
    );
    expect(pdf.getPageCount()).toBe(42);
    expect(pdf.getPage(14).getHeight()).toBeGreaterThan(842);
    const output = text.mock.calls.map(([value]) => value).join('');
    expect(output).not.toMatch(/anexo|ver anexo/i);
    expect(output).toContain(notes);
    expect(output).toContain('old measure: 0');
    expect(output).toContain('old flag: No');
    expect(output).toContain('Nota histórica adicional');
    expect(output).toContain('Iniciales históricas alternativas');
    expect(text.mock.calls.filter(([value]) => value === investigator.username)).toHaveLength(2);
  });

  it('does not add pages or visit details for redundant THERA metadata and keeps useful context on that visit page', async () => {
    const text = vi.spyOn(PDFPage.prototype, 'drawText');
    const source = await PDFDocument.load(await readFile(path.resolve('public/pdf/thera-crf-2026-09-18.pdf')));
    const baseline = await PDFDocument.load(
      await renderClinicalStudyPdf('THERA', [
        record('THERA_SGM_2026_V0', { _thera_test_dates: true, professional_attestation: true, study_visit: 'V0' })
      ])
    );
    expect(baseline.getPages().map((page) => page.getSize())).toEqual(source.getPages().map((page) => page.getSize()));
    const followup = await PDFDocument.load(
      await renderClinicalStudyPdf('THERA', [
        record('THERA_SGM_2026_V1', {
          _thera_test_dates: true,
          baseline_date: '2026-11-01',
          site_hospital: 'Hospital de ejemplo',
          study_visit: 'V1'
        })
      ])
    );
    expect(followup.getPageCount()).toBe(21);
    expect(followup.getPage(7).getHeight()).toBeGreaterThan(source.getPage(7).getHeight());
    expect(
      followup.getPages().filter((page, index) => page.getHeight() !== source.getPage(index).getHeight())
    ).toHaveLength(1);
    const output = text.mock.calls.map(([value]) => value).join('\n');
    expect(output).toContain('Hospital: Hospital de ejemplo');
    expect(output).toContain('Fecha de la visita basal: 2026-11-01');
    expect(output).not.toMatch(/anexo|study visit|thera test dates|Registro:|Firma textual/i);
  });

  it('rejects mixed studies, mixed patient codes and incompatible characters instead of emitting incomplete documents', async () => {
    await expect(renderClinicalStudyPdf('THERA', [])).rejects.toThrow('formularios');
    await expect(renderClinicalStudyPdf('THERA', [record('ORION_PR_2026_SELECTION')])).rejects.toThrow('paciente');
    await expect(
      renderClinicalStudyPdf('THERA', [
        record('THERA_SGM_2026_V3'),
        record('THERA_SGM_2026_V4', { patient_code: 'OTRO' })
      ])
    ).rejects.toThrow('paciente');
    await expect(
      renderClinicalStudyPdf('THERA', [record('THERA_SGM_2026_V3', { old_notes: '\u{1F9EA}' })])
    ).rejects.toThrow('caracteres');
    expect(getClinicalPatientCode({ user_code: 'HISTÓRICO' }, 'ORION')).toBe('HISTÓRICO');
  });
});
