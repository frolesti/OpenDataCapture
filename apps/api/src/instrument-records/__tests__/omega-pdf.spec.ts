import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { PDFDocument, PDFPage } from 'pdf-lib';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { getOmegaInitials, renderOmegaPatientPdf } from '../omega-pdf';

import type { OmegaPdfRecord } from '../omega-pdf';

const investigator = { firstName: 'María José', lastName: 'López García', username: 'investigadora.omega' };
const record = (data: { [key: string]: unknown } = {}): OmegaPdfRecord => ({
  data: { Investigator_initials: 'MJL', patientID: 'OMEGA-prueba', ...data },
  date: new Date('2026-01-08T14:43:57Z'),
  investigator
});
afterEach(() => vi.restoreAllMocks());

describe('OMEGA original CRF PDF', () => {
  it('retains the eight original page sizes and repeats saved initials and the author username in both signature blocks', async () => {
    const text = vi.spyOn(PDFPage.prototype, 'drawText');
    const bytes = await renderOmegaPatientPdf([record({ informed_consent: 'si', study_completion: 'si' })]);
    const pdf = await PDFDocument.load(bytes);
    const original = await PDFDocument.load(await readFile(path.resolve('public/pdf/omega-crf-v1-2025-09-22.pdf')));
    expect(pdf.getPages().map((page) => page.getSize())).toEqual(original.getPages().map((page) => page.getSize()));
    const calls = text.mock.calls;
    expect(calls.filter(([value]) => value === 'MJL')).toHaveLength(2);
    expect(calls.filter(([value]) => value === investigator.username)).toHaveLength(2);
    expect(calls.filter(([value]) => value === 'OMEGA-prueba')).toHaveLength(8);
    expect(calls.filter(([value]) => value === investigator.username).map(([, options]) => options?.x)).toEqual([
      250, 250
    ]);
  });

  it('derives missing historical initials from verified names, never the downloading account', () => {
    expect(getOmegaInitials(record({ Investigator_initials: '' }))).toBe('MJLG');
    expect(getOmegaInitials(record({ Investigator_initials: '   ' }))).toBe('MJLG');
    expect(getOmegaInitials(record({ Investigator_initials: 'FOC' }))).toBe('FOC');
    expect(() =>
      getOmegaInitials({
        ...record({ Investigator_initials: '' }),
        investigator: { ...investigator, firstName: null, lastName: null }
      })
    ).toThrow('iniciales');
  });

  it('maps all six fractures, current and historical aliases, without turning missing answers into negative ones', async () => {
    const crosses = vi.spyOn(PDFPage.prototype, 'drawLine');
    const data: { [key: string]: unknown } = { com_hyperparathyroidism: true, IMCm20: true };
    for (let index = 1; index <= 6; index++) {
      const suffix = index === 1 ? '' : `_${index}`;
      data[`frac_rec_date${suffix}`] = '01-01-2025';
      data[`frac_rec_loc${suffix}`] = 'radioMuneca';
      data[`frac_rec_hosp${suffix}`] = 'si';
      if (index < 6) data[`add_frac_${index + 1}`] = 'si';
    }
    const pdf = await PDFDocument.load(await renderOmegaPatientPdf([record(data)]));
    expect(pdf.getPageCount()).toBe(8);
    expect(crosses).toHaveBeenCalledTimes((6 * 2 + 2) * 2);
  });

  it('preserves extra courses, unsupported paper options, precise numbers and long text on their original pages without annexes', async () => {
    const text = vi.spyOn(PDFPage.prototype, 'drawText');
    const notes = 'Texto clínico extenso con acentos y precisión. '.repeat(400);
    const bytes = await renderOmegaPatientPdf([
      record({
        add_alend_4: 'si',
        alend_additional_details: notes,
        alend_cont_1: 'no',
        alend_cont_2: 'si',
        alend_end_date_1: '01-01-2022',
        alend_ini_date_1: '01-01-2021',
        alend_ini_date_2: '02-01-2022',
        alend_ini_date_3: '03-01-2023',
        alend_reason_end_1: 'eficacia',
        lifestyle: 'altamente_activo',
        other_treatment: 'Fisioterapia individual',
        weight: 67.25
      })
    ]);
    const pdf = await PDFDocument.load(bytes);
    expect(pdf.getPageCount()).toBe(8);
    expect(pdf.getPage(5).getHeight()).toBeGreaterThan(842);
    expect(pdf.getPage(2).getHeight()).toBeGreaterThan(842);
    const output = text.mock.calls.map(([value]) => value).join('\n');
    expect(output).toContain('Altamente activo');
    expect(output).toContain('Peso (kg): 67.25');
    expect(output).toContain('Alendronato, pauta 2: Fecha inicio: 02-01-2022');
    expect(output).toContain('Alendronato, pauta 2: Continúa: Sí');
    expect(output).toContain('Alendronato, pauta 3: Fecha inicio: 03-01-2023');
    expect(output).toContain('Fisioterapia individual');
    expect(text.mock.calls.map(([value]) => value).join('')).toContain(notes);
    expect(output).not.toContain('add_alend');
    expect(output).not.toMatch(/anexo/i);
    for (const [value, options] of text.mock.calls) {
      expect(options!.y).toBeGreaterThan(15);
      expect(options!.x! + options!.font!.widthOfTextAtSize(value, options!.size!)).toBeLessThan(560);
    }
  });

  it('does not silently lose incompatible Unicode or combine records without a patient code', async () => {
    await expect(renderOmegaPatientPdf([record({ other_treatment: 'Prueba \u{1F9EA}' })])).rejects.toThrow(
      'caracteres'
    );
    await expect(renderOmegaPatientPdf([record({ patientID: '' })])).rejects.toThrow('código');
    await expect(renderOmegaPatientPdf([])).rejects.toThrow('formularios');
  });

  it('includes every saved form in order, not just the selected submission', async () => {
    const text = vi.spyOn(PDFPage.prototype, 'drawText');
    const bytes = await renderOmegaPatientPdf([record({ CAP: 'Centro primero' }), record({ CAP: 'Centro segundo' })]);
    expect((await PDFDocument.load(bytes)).getPageCount()).toBe(16);
    expect(text.mock.calls.map(([value]) => value).filter((value) => value.startsWith('Centro'))).toEqual([
      'Centro primero',
      'Centro segundo'
    ]);
  });
});
