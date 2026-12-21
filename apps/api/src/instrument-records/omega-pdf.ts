import { access, readFile } from 'node:fs/promises';
import path from 'node:path';

import { UnprocessableEntityException } from '@nestjs/common';
import fontkit from '@pdf-lib/fontkit';
import { PDFDocument, rgb } from 'pdf-lib';
import type { PDFFont, PDFPage } from 'pdf-lib';

type OmegaPdfRecord = {
  data: { [key: string]: unknown };
  date: Date;
  investigator: { firstName: null | string; lastName: null | string; username: string };
};

const INK = rgb(0.03, 0.19, 0.48);
const DRUGS = [
  ['alend', 'Alendronato', 5, 266.2, 229.75],
  ['risedr', 'Risedronato', 5, 376.2, 340.05],
  ['iban', 'Ibandronato', 5, 486.6, 450.5],
  ['zoled', 'Zoledronato', 5, 597.1, 561],
  ['denos', 'Denosumab', 5, 707.5, 671.45],
  ['ralox', 'Raloxifeno', 6, 154.4, 117.9],
  ['bazed', 'Bazedoxifeno', 6, 264.8, 228.25],
  ['tibol', 'Tibolona', 6, 374.8, 338.75],
  ['terip', 'Teriparatida', 6, 485.2, 449.15],
  ['abal', 'Abaloparatida', 6, 595.7, 559.55],
  ['romo', 'Romosozumab', 6, 700.1, 670.05]
] as const;
const REASONS = [
  ['tolerabilidad', 'Problemas de tolerabilidad'],
  ['eficacia', 'Falta de eficacia'],
  ['incumplimiento', 'Incumplimiento'],
  ['cirugias', 'Procedimientos o cirugías dentales'],
  ['investigador', 'Decisión del investigador'],
  ['especialista', 'Decisión del especialista'],
  ['sujeto', 'Decisión del sujeto'],
  ['otros', 'Otros']
] as const;
const FRACTURE_LOCATIONS = [
  'vertebral',
  'femoral',
  'humero',
  'radioMuneca',
  'pelvis',
  'costilla',
  'tobillopie',
  'otras'
];
const LABELS: { [key: string]: string } = {
  age: 'Edad (años)',
  CAP: 'Centro de atención primaria',
  diag_method_other: 'Otro método diagnóstico',
  height: 'Altura (cm)',
  Investigator_initials: 'Iniciales del investigador',
  lifestyle: 'Estilo de vida',
  other_treatment: 'Otros tratamientos no farmacológicos',
  patientID: 'Código del paciente',
  reason_not_completed_other: 'Otro motivo de no finalización',
  tscore_columna_total: 'T-score columna total',
  tscore_femur_total: 'T-score fémur total / cuello femoral',
  weight: 'Peso (kg)'
};
const VALUES: { [key: string]: string } = {
  altamente_activo: 'Altamente activo: supera las recomendaciones de actividad física',
  femenino: 'Femenino',
  masculino: 'Masculino',
  no: 'No',
  si: 'Sí',
  ...Object.fromEntries(REASONS)
};

function isOmegaInstrument(name?: string) {
  return name === 'OMEGA_FF_AP_2025' || name === 'ESTUDI_OSTEOPOROSIS';
}

function isOmegaData(data: unknown): data is { [key: string]: unknown } {
  return data !== null && typeof data === 'object' && !Array.isArray(data);
}

function getOmegaPatientCode(data: { [key: string]: unknown }) {
  if (typeof data.patientID !== 'string' || !data.patientID.trim()) {
    throw new UnprocessableEntityException('El registro OMEGA no tiene un código de paciente válido.');
  }
  return data.patientID;
}

function getOmegaInitials({ data, investigator }: OmegaPdfRecord) {
  if (typeof data.Investigator_initials === 'string' && data.Investigator_initials.trim()) {
    return data.Investigator_initials;
  }
  if (
    data.Investigator_initials !== undefined &&
    data.Investigator_initials !== null &&
    typeof data.Investigator_initials !== 'string'
  ) {
    throw new UnprocessableEntityException('Las iniciales guardadas no tienen un formato válido.');
  }
  const initials = [investigator.firstName, investigator.lastName]
    .flatMap((name) => name?.trim().split(/\s+/u) ?? [])
    .map((part) => Array.from(part)[0] ?? '')
    .join('')
    .toLocaleUpperCase('es');
  if (!initials || !investigator.username.trim()) {
    throw new UnprocessableEntityException('No se han podido verificar las iniciales y la firma del investigador.');
  }
  return initials;
}

async function readAsset(filename: string) {
  const candidates = [path.resolve('public', 'pdf', filename), path.resolve('apps/api/public/pdf', filename)];
  for (const candidate of candidates) {
    try {
      await access(candidate);
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') continue;
      throw error;
    }
    return readFile(candidate);
  }
  throw new Error(`Missing OMEGA PDF asset: ${filename}`);
}

function readable(value: unknown, translate = false): string {
  if (typeof value === 'string') return translate ? (VALUES[value] ?? value) : value;
  if (typeof value === 'boolean') return value ? 'Sí' : 'No';
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (value === null || value === undefined) return '';
  if (Array.isArray(value)) return value.map((entry) => readable(entry, translate)).join('; ');
  if (typeof value === 'object') {
    return Object.entries(value)
      .map(([key, entry]) => `${LABELS[key] ?? key.replaceAll('_', ' ')}: ${readable(entry, translate)}`)
      .join('; ');
  }
  throw new UnprocessableEntityException('El registro contiene una respuesta que no se puede representar en PDF.');
}

function isUiField(key: string) {
  return /^add_frac_[2-6]$/.test(key) || DRUGS.some(([drug]) => new RegExp(`^add_${drug}_[2-4]$`).test(key));
}

class OmegaOverlay {
  private readonly annex: { label: string; value: string }[] = [];
  private readonly used = new Set<string>();

  constructor(
    private readonly document: PDFDocument,
    private readonly font: PDFFont,
    private readonly record: OmegaPdfRecord
  ) {}

  render() {
    const code = getOmegaPatientCode(this.record.data);
    const initials = getOmegaInitials(this.record);
    if (!this.record.investigator.username.trim()) {
      throw new UnprocessableEntityException('No se ha podido verificar el usuario del investigador autor.');
    }
    for (let page = 1; page < 8; page++) this.text(page, 249, 76, 189, code, 'Código del paciente', 10, true);
    this.used.add('patientID');
    this.text(1, 194, 153, 206, code, 'Código del paciente', 10, true);
    for (const [page, y] of [
      [1, 605],
      [7, 645]
    ] as const) {
      this.text(page, 95, y, 105, initials, 'Iniciales del investigador');
      this.text(page, 250, y, 280, this.record.investigator.username, 'Firma del investigador (nombre de usuario)');
    }
    this.used.add('Investigator_initials');
    this.choice('informed_consent', 1, { no: [389, 206.96], si: [437.66, 206.96] });
    this.date('consent_date', 1, 255.2, [334.2, 355.1, 388.8, 409.8, 443.5, 464.5, 485.4, 506.4]);
    [325.62, 368.27].forEach((y, index) =>
      this.choice(`inclusion_criteria_${index + 1}`, 1, { no: [493.3, y], si: [526.95, y] })
    );
    [452.37, 473.42, 501.62, 544.22].forEach((y, index) =>
      this.choice(`exclusion_criteria_${index + 1}`, 1, { no: [493.3, y], si: [526.95, y] })
    );
    const cap = this.take('CAP');
    if (cap) this.text(2, 348, 183, 189, readable(cap.value), LABELS.CAP!, 9);
    this.choice('sex', 2, { femenino: [282.55, 244.15], masculino: [212.3, 244.15] });
    this.numeric('age', 2, 265, [213.1, 234.4]);
    this.numeric('weight', 2, 294, [221.3, 242.2, 270.1], true);
    this.numeric('height', 2, 323, [219.8, 238.4, 256.9, 281.7], true);
    this.choice('cifosis', 2, { no: [339.6, 356.55], si: [300.6, 356.55] });
    this.choice('height_loss', 2, { no: [415.3, 376.5], si: [376.25, 376.5] });
    this.choice('lifestyle', 2, {
      activo: [422.5, 391.8],
      equilibrado: [308.4, 404.35],
      riesgo: [425.25, 404.35],
      sedentario: [308.4, 391.8]
    });
    const risks = [
      'IMCm20',
      'ethnicity',
      'early_menopause',
      'prev_frac',
      'hist_fem_frac',
      'smoking',
      'alcohol',
      'poor_nutrition',
      'assoc_medications'
    ];
    const riskY = [482.95, 500.3, 517.7, 535.1, 553.1, 570.45, 587.85, 608.9, 640.05];
    const comorbidities = [
      ['rheum_arthritis', 'rheumatoid_arthritis'],
      ['other_inflam_arthritis', 'other_inflammatory_arthritis'],
      ['lupus', 'lupus'],
      ['hyperparathyroidism', 'hyperparathyroidism'],
      ['hyperthyroidism', 'hyperthyroidism'],
      ['hypercortisolism', 'hypercortisolism'],
      ['diabetes', 'diabetes'],
      ['inflam_bowel', 'inflammatory_bowel_disease'],
      ['malnutrition', 'malnutrition'],
      ['parent_nutrition', 'parenteral_nutrition'],
      ['myeloma', 'multiple_myeloma'],
      ['other_spinal_cord', 'other_spinal_cord_disorders'],
      ['COPD', 'COPD'],
      ['CKD', 'CKD']
    ];
    const comorbidityY = [
      167.9, 185.9, 203.3, 220.7, 238.1, 255.5, 272.9, 290.9, 308.3, 325.7, 343.1, 360.45, 377.85, 395.85
    ];
    const booleanBox = (keys: string[], page: number, y: number) => {
      const answer = this.take(keys);
      if (!answer) return;
      if (answer.value === true) this.cross(page, 500.25, y);
      else if (answer.value !== false)
        this.annex.push({ label: answer.key.replaceAll('_', ' '), value: readable(answer.value) });
    };
    risks.forEach((key, index) => booleanBox([`RF_${key}`, key], 2, riskY[index]!));
    comorbidities.forEach(([key, oldKey], index) => booleanBox([`com_${key}`, oldKey!], 3, comorbidityY[index]!));
    this.fractures();
    this.diagnosis();
    this.medications();
    ['exercise', 'calcium_vitaminD', 'quit_smoking', 'alcohol_reduction', 'hip_protectors'].forEach((key, index) => {
      const y = [226.35, 241.35, 256.95, 271.95, 287.45][index]!;
      this.choice([`NPT_${key}`, key], 7, {
        no: [index === 0 ? 350 : 348.8, y],
        si: [index === 0 ? 311.05 : 312.25, y]
      });
      this.choice([`NPT_${key}_cont`, `${key}_cont`], 7, { no: [491.2, y], si: [452.2, y] });
    });
    this.date('date_end_study', 7, 390.2, [326.4, 347.3, 381, 402, 435.6, 456.6, 477.6, 498.5]);
    this.choice('study_completion', 7, { no: [289.85, 479.21], si: [289.85, 454.21] });
    this.choice('reason_not_completed', 7, {
      decisionInvestigador: [289.85, 505.26],
      decisionPaciente: [289.85, 530.61],
      otro: [289.85, 549.61]
    });
    const reason = this.take('reason_not_completed_other');
    if (reason) this.text(7, 330, 542, 205, readable(reason.value), LABELS.reason_not_completed_other!, 9);
    for (const [key, value] of Object.entries(this.record.data)) {
      if (!this.used.has(key) && !isUiField(key) && value !== undefined && value !== null && value !== '') {
        this.annex.push({ label: LABELS[key] ?? key.replaceAll('_', ' '), value: readable(value) });
      }
    }
    if (this.annex.length) {
      this.raw(this.document.getPage(7), 58, 695, 'Respuestas adicionales: véanse los anexos adjuntos.', 9);
      this.renderAnnex(code, initials);
    }
  }

  private choice(keys: string | string[], page: number, options: { [key: string]: readonly [number, number] }) {
    const answer = this.take(keys);
    if (!answer) return;
    const point = typeof answer.value === 'string' ? options[answer.value] : undefined;
    if (point) this.cross(page, ...point);
    else
      this.annex.push({
        label: LABELS[answer.key] ?? answer.key.replaceAll('_', ' '),
        value: readable(answer.value, true)
      });
  }

  private cross(page: number, x: number, y: number) {
    const target = this.document.getPage(page);
    for (const direction of [-1, 1]) {
      target.drawLine({
        color: INK,
        end: { x: x + 2.4, y: target.getHeight() - y + direction * 2.4 },
        start: { x: x - 2.4, y: target.getHeight() - y - direction * 2.4 },
        thickness: 1.1
      });
    }
  }

  private date(keys: string | string[], page: number, y: number, centres: readonly number[]) {
    const answer = this.take(keys);
    if (!answer) return;
    if (typeof answer.value !== 'string' || !/^\d{2}-\d{2}-\d{4}$/.test(answer.value)) {
      this.annex.push({ label: LABELS[answer.key] ?? answer.key.replaceAll('_', ' '), value: readable(answer.value) });
      return;
    }
    const digits = answer.value.replaceAll('-', '');
    Array.from(digits).forEach((digit, index) => {
      const width = this.font.widthOfTextAtSize(digit, 10);
      this.raw(this.document.getPage(page), centres[index]! - width / 2, y - 1, digit);
    });
  }

  private diagnosis() {
    this.choice('diag', 4, { no: [328.8, 510.25], si: [294.55, 510.25] });
    this.date('diag_date', 4, 531.9, [303.2, 325.1, 358.8, 379.7, 413.4, 434.4, 455.4, 476.3]);
    this.choice('diag_method', 4, {
      clinico: [416.7, 585.35],
      dxa: [290.25, 585.35],
      frax: [420.85, 597.55],
      hallazgo: [441.6, 609.75],
      otro: [364.95, 634.15],
      presuntivo: [341.3, 621.95]
    });
    for (const [key, x, y, width] of [
      ['diag_method_other', 443, 626, 95],
      ['tscore_columna_total', 220, 694, 55],
      ['tscore_femur_total', 135, 718, 140]
    ] as const) {
      const answer = this.take(key);
      if (answer) this.text(4, x, y, width, readable(answer.value), LABELS[key]!, 9);
    }
  }

  private fractures() {
    const layouts = [
      [3, 497.7, 526.8, 566.45, 3],
      [3, 612.7, 641.3, 680.95, 3],
      [3, 702, 731.25, 124.35, 4],
      [4, 149, 178.3, 217.35, 4],
      [4, 239, 267.75, 307.35, 4],
      [4, 333.4, 362.45, 402.1, 4]
    ] as const;
    layouts.forEach(([page, dateY, locationY, hospitalY, hospitalPage], index) => {
      const aliases = (suffix: string) =>
        index === 0 ? [`frac_rec_${suffix}_1`, `frac_rec_${suffix}`] : [`frac_rec_${suffix}_${index + 1}`];
      this.date(aliases('date'), page, dateY, [339.8, 360.7, 394.4, 415.4, 449, 470, 491, 511.9]);
      const secondLine = index === 4 ? 12.55 : 12.1;
      const thirdLine = index === 4 ? 23.6 : 23.55;
      const positions = [
        [395.35, locationY],
        [449.65, locationY],
        [498.65, locationY],
        [340.1, locationY + secondLine],
        [442.9, locationY + secondLine],
        [482.35, locationY + secondLine],
        [385.9, locationY + thirdLine],
        [444, locationY + thirdLine]
      ] as const;
      this.choice(
        aliases('loc'),
        page,
        Object.fromEntries(FRACTURE_LOCATIONS.map((value, i) => [value, positions[i]!]))
      );
      this.choice(aliases('hosp'), hospitalPage, { no: [436.35, hospitalY], si: [397.3, hospitalY] });
    });
  }

  private medications() {
    DRUGS.forEach(([drug, label, page, y, reasonY]) => {
      for (let course = 1; course <= 3; course++) {
        const aliases = (suffix: string) =>
          course === 1 ? [`${drug}_${suffix}_1`, `${drug}_${suffix}`] : [`${drug}_${suffix}_${course}`];
        for (const [suffix, description, x, width] of [
          ['ini_date', 'Fecha inicio', 131, 80],
          ['end_date', 'Fecha fin', 219, 97]
        ] as const) {
          const answer = this.take(aliases(suffix));
          if (!answer) continue;
          const heading = `${label}, pauta ${course}: ${description}`;
          if (course === 1) this.text(page, x, y - 1, width, readable(answer.value).replaceAll('-', '/'), heading, 8);
          else this.annex.push({ label: heading, value: readable(answer.value) });
        }
        if (course === 1) {
          this.choice(aliases('cont'), page, { no: [363.2, y + 6.55], si: [336.25, y + 6.55] });
          // Paper shares interruption reasons between courses; extra courses stay in the annex to retain attribution.
          const offsets = [0, 12.4, 24.5, 36.6, 61.2, 73.2, 85.6, 96.65];
          const reason = this.take(aliases('reason_end'));
          if (reason) {
            const index = REASONS.findIndex(([value]) => value === reason.value);
            if (index < 0)
              this.annex.push({ label: `${label}: motivo de interrupción`, value: readable(reason.value) });
            else
              this.cross(
                drug === 'romo' && index === 7 ? 7 : page,
                397.65,
                drug === 'romo' && index === 7 ? 117.9 : reasonY + offsets[index]!
              );
          }
        } else {
          for (const [suffix, description] of [
            ['cont', 'Continúa'],
            ['reason_end', 'Motivo de interrupción']
          ] as const) {
            const answer = this.take(aliases(suffix));
            if (answer)
              this.annex.push({
                label: `${label}, pauta ${course}: ${description}`,
                value: readable(answer.value, true)
              });
          }
        }
        if (course === 3) {
          const answer = this.take(`${drug}_additional_details`);
          if (answer) this.annex.push({ label: `${label}: pautas adicionales`, value: readable(answer.value) });
        }
      }
    });
  }

  private numeric(key: string, page: number, y: number, centres: readonly number[], decimal = false) {
    const answer = this.take(key);
    if (!answer) return;
    const value = typeof answer.value === 'number' ? answer.value : NaN;
    const digits = decimal ? value.toFixed(1).replace('.', '') : String(value);
    if (
      !Number.isFinite(value) ||
      value < 0 ||
      (decimal ? Math.abs(value * 10 - Math.round(value * 10)) > 1e-8 : !Number.isInteger(value)) ||
      digits.length > centres.length
    ) {
      this.annex.push({ label: LABELS[key]!, value: readable(answer.value) });
      this.raw(this.document.getPage(page), centres[0]! - 7, y, 'Anexo', 7);
      return;
    }
    const offset = centres.length - digits.length;
    Array.from(digits).forEach((digit, index) =>
      this.raw(
        this.document.getPage(page),
        centres[index + offset]! - this.font.widthOfTextAtSize(digit, 10) / 2,
        y,
        digit
      )
    );
  }

  private raw(page: PDFPage, x: number, top: number, text: string, size = 10) {
    const characters = this.font.getCharacterSet();
    if (Array.from(text).some((char) => !characters.includes(char.codePointAt(0)!))) {
      throw new UnprocessableEntityException(
        'Una respuesta contiene caracteres no compatibles con la fuente PDF. No se ha generado un documento incompleto.'
      );
    }
    page.drawText(text, { color: INK, font: this.font, size, x, y: page.getHeight() - top - size });
  }

  private renderAnnex(code: string, initials: string) {
    let page: PDFPage;
    let y = 65;
    const newPage = () => {
      page = this.document.addPage([595.303937, 841.889764]);
      this.raw(page, 50, 35, 'OMEGA-FF-AP-2025 - Anexo de respuestas', 12);
      y = 65;
    };
    newPage();
    const line = (value: string, size = 10) => {
      if (y > 760) newPage();
      this.raw(page, 50, y, value, size);
      y += 15;
    };
    const widths = new Map<string, number>();
    const width = (text: string) => {
      let value = widths.get(text);
      if (value === undefined) {
        value = this.font.widthOfTextAtSize(text, 10);
        widths.set(text, value);
      }
      return value;
    };
    const wrap = (text: string) => {
      let buffer = '';
      const tokens =
        text
          .replace(/\r\n?/g, '\n')
          .replaceAll('\t', '    ')
          .match(/[^\s]+|[^\S\n]+|\n/gu) ?? [];
      for (const token of tokens) {
        if (token === '\n') {
          line(buffer);
          buffer = '';
          continue;
        }
        if (width(buffer + token) <= 495) {
          buffer += token;
          continue;
        }
        if (buffer) {
          line(buffer);
          buffer = '';
        }
        if (width(token) <= 495) {
          buffer = token;
          continue;
        }
        for (const char of Array.from(token)) {
          if (width(buffer + char) > 495) {
            line(buffer);
            buffer = '';
          }
          buffer += char;
        }
      }
      if (buffer) line(buffer);
    };
    wrap(`Código del paciente: ${code}`);
    wrap(`Fecha del registro: ${this.record.date.toISOString().slice(0, 10)}`);
    wrap(`Iniciales: ${initials}`);
    wrap(`Firma del investigador (nombre de usuario): ${this.record.investigator.username}`);
    line('Firma textual identificativa; no es una firma digital certificada.', 8);
    for (const answer of this.annex) {
      y += 9;
      wrap(`${answer.label}: ${answer.value}`);
    }
  }

  private take(keys: string | string[]) {
    const key = (Array.isArray(keys) ? keys : [keys]).find(
      (key) => this.record.data[key] !== undefined && this.record.data[key] !== null && this.record.data[key] !== ''
    );
    if (!key) return undefined;
    this.used.add(key);
    return { key, value: this.record.data[key] };
  }

  private text(
    page: number,
    x: number,
    y: number,
    width: number,
    value: string,
    label: string,
    size = 10,
    center = false
  ) {
    if (!value) return;
    const fits = !/[\r\n\t]/.test(value) && this.font.widthOfTextAtSize(value, size) <= width;
    if (!fits) {
      this.annex.push({ label, value });
      value = 'Ver anexo';
    }
    this.raw(
      this.document.getPage(page),
      center ? x + (width - this.font.widthOfTextAtSize(value, size)) / 2 : x,
      y,
      value,
      size
    );
  }
}

async function renderOmegaPatientPdf(records: readonly OmegaPdfRecord[]): Promise<Uint8Array> {
  if (!records.length) throw new UnprocessableEntityException('No hay formularios OMEGA para descargar.');
  const [template, fontBytes] = await Promise.all([
    readAsset('omega-crf-v1-2025-09-22.pdf'),
    readAsset('DejaVuSans.ttf')
  ]);
  const result = await PDFDocument.create();
  for (const record of records) {
    const document = await PDFDocument.load(template);
    if (document.getPageCount() !== 8) throw new Error('Unexpected OMEGA CRF template');
    document.registerFontkit(fontkit);
    const font = await document.embedFont(fontBytes, { subset: true });
    new OmegaOverlay(document, font, record).render();
    // Saving finalizes the subset font before copying its resource dictionary.
    const completed = await PDFDocument.load(await document.save());
    const pages = await result.copyPages(completed, completed.getPageIndices());
    pages.forEach((page) => result.addPage(page));
  }
  result.setTitle('OMEGA - Respuestas de los formularios');
  result.setCreator('OpenDataCapture');
  return result.save();
}

export { getOmegaInitials, getOmegaPatientCode, isOmegaData, isOmegaInstrument, renderOmegaPatientPdf };
export type { OmegaPdfRecord };
