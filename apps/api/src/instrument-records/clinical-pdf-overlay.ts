import { access, readFile } from 'node:fs/promises';
import path from 'node:path';

import { UnprocessableEntityException } from '@nestjs/common';
import type { FormInstrument, Language } from '@opendatacapture/runtime-core';
import { rgb } from 'pdf-lib';
import type { PDFDocument, PDFFont, PDFPage } from 'pdf-lib';
import { z } from 'zod/v4';

import { getOmegaInitials } from './omega-pdf';

import type { OmegaPdfRecord } from './omega-pdf';

type ClinicalPdfRecord = OmegaPdfRecord & {
  content?: FormInstrument.Content<FormInstrument.Data, Language>;
  instrumentName: string;
};
type Region = readonly [page: number, top: number, bottom: number, left?: number, right?: number];
type Field = FormInstrument.StaticField<Language>;
const $Layout = z.array(
  z.object({
    boxes: z.array(z.tuple([z.number(), z.number()])),
    dates: z.array(z.object({ x: z.array(z.number()).min(2), y: z.number() })),
    signatures: z.array(z.object({ label: z.enum(['Iniciales:', 'Firma:']), x: z.number(), y: z.number() }))
  })
);
type ClinicalPdfLayout = z.infer<typeof $Layout>;
const INK = rgb(0.03, 0.19, 0.48);
const INITIAL_KEYS = ['Investigator_initials', 'investigator_initials', 'initials'];

async function readClinicalPdfAsset(filename: string) {
  for (const directory of ['public/pdf', 'apps/api/public/pdf']) {
    const candidate = path.resolve(directory, filename);
    try {
      await access(candidate);
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') continue;
      throw error;
    }
    return readFile(candidate);
  }
  throw new Error(`Missing clinical PDF asset: ${filename}`);
}

async function readClinicalPdfLayout(filename: string) {
  return $Layout.parse(JSON.parse((await readClinicalPdfAsset(filename)).toString()) as unknown);
}

function storedClinicalInitials(data: { [key: string]: unknown }) {
  return INITIAL_KEYS.find((key) => {
    const value = data[key];
    return typeof value === 'string' ? Boolean(value.trim()) : value !== undefined && value !== null;
  });
}

function clinicalInitials(record: ClinicalPdfRecord) {
  const key = storedClinicalInitials(record.data);
  return getOmegaInitials({
    ...record,
    data: { Investigator_initials: key ? record.data[key] : undefined }
  });
}

function humanize(key: string) {
  return key.replaceAll('_', ' ');
}

function collection(value: unknown): unknown[] {
  if (value instanceof Set || Array.isArray(value)) return Array.from(value);
  if (
    value &&
    typeof value === 'object' &&
    '__deserializedType' in value &&
    value.__deserializedType === 'Set' &&
    '__isSerializedType' in value &&
    value.__isSerializedType === true &&
    'value' in value &&
    Array.isArray(value.value)
  )
    return value.value;
  return [value];
}

function readableClinicalValue(value: unknown, field?: Field | null): string {
  const options: Readonly<{ [key: string]: string }> | undefined =
    field && 'options' in field ? field.options : undefined;
  if (typeof value === 'string') return options?.[value] ?? { no: 'No', si: 'Sí' }[value] ?? value;
  if (typeof value === 'boolean') return value ? 'Sí' : 'No';
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (value === undefined || value === null) return '';
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  const entries = collection(value);
  if (entries.length !== 1 || entries[0] !== value) {
    return entries
      .map(
        (entry, index) =>
          `${entry && typeof entry === 'object' ? `${index + 1}. ` : ''}${readableClinicalValue(entry, field)}`
      )
      .join('; ');
  }
  if (typeof value === 'object') {
    return Object.entries(value)
      .map(([key, entry]) => {
        const candidate = field?.kind === 'record-array' ? field.fieldset[key] : undefined;
        const child =
          candidate?.kind === 'dynamic' ? candidate.render(value as Parameters<typeof candidate.render>[0]) : candidate;
        return `${child?.label ?? humanize(key)}: ${readableClinicalValue(entry, child)}`;
      })
      .join('; ');
  }
  throw new UnprocessableEntityException('Una respuesta no se puede representar en PDF sin perder información.');
}

class ClinicalPdfOverlay {
  private readonly characters: ReadonlySet<number>;
  private readonly used = new Set<string>();
  private readonly widths = new Map<string, number>();

  constructor(
    readonly document: PDFDocument,
    private readonly font: PDFFont,
    private readonly layout: ClinicalPdfLayout,
    readonly record: ClinicalPdfRecord,
    private readonly visit: string,
    private readonly annex: { label: string; value: string }[] = []
  ) {
    this.characters = new Set(font.getCharacterSet());
  }

  choice(keys: readonly string[] | string, values: readonly string[], ...regions: Region[]) {
    const boxes = regions.flatMap(([page, top, bottom, left = 0, right = 900]) =>
      this.layout[page - 1]!.boxes.filter(([x, y]) => y >= top && y <= bottom && x >= left && x <= right)
        .sort((a, b) => (Math.abs(a[1] - b[1]) < 3 ? a[0] - b[0] : a[1] - b[1]))
        .map(([x, y]) => ({ page, x, y }))
    );
    if (boxes.length !== values.length) {
      throw new Error(`Unexpected CRF checkbox layout: ${String(keys)} (${boxes.length}/${values.length})`);
    }
    const answer = this.take(keys);
    if (!answer) return;
    if (values.length === 1 && answer.value === false) return;
    const selected = collection(answer.value).map((entry) =>
      typeof entry === 'boolean' ? (entry ? 'si' : 'no') : String(entry)
    );
    if (selected.some((value) => !values.includes(value))) {
      this.addAnnex(answer.key, answer.value);
      return;
    }
    for (const value of selected) {
      const box = boxes[values.indexOf(value)]!;
      this.raw(this.document.getPage(box.page - 1), box.x - 3, box.y - 5, 'X', 9);
    }
  }

  circle(key: string, page: number, xs: readonly number[], y: number, first = 1, width = 8, height = 7) {
    const answer = this.take(key);
    if (!answer) return;
    const value = typeof answer.value === 'number' ? answer.value : NaN;
    const x = xs[value - first];
    if (!Number.isInteger(value) || x === undefined) {
      this.addAnnex(key, answer.value);
      return;
    }
    const target = this.document.getPage(page - 1);
    target.drawEllipse({
      borderColor: INK,
      borderWidth: 1,
      x,
      xScale: width,
      y: target.getHeight() - y,
      yScale: height
    });
  }

  date(key: readonly string[] | string, page: number, top: number) {
    const row = this.layout[page - 1]!.dates.find((row) => row.x.length === 8 && Math.abs(row.y - top) < 3);
    if (!row) throw new Error(`Missing CRF date cells: page ${page}, top ${top}`);
    const answer = this.take(key);
    if (!answer) return;
    const display = this.dateText(answer.value);
    if (!display) {
      this.addAnnex(answer.key, answer.value);
      return;
    }
    display
      .replaceAll('/', '')
      .split('')
      .forEach((digit, index) =>
        this.raw(
          this.document.getPage(page - 1),
          row.x[index]! - this.font.widthOfTextAtSize(digit, 9) / 2,
          row.y,
          digit,
          9
        )
      );
  }

  dateText(value: unknown) {
    if (typeof value !== 'string') return undefined;
    const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
    const manual = /^(\d{2})[-/](\d{2})[-/](\d{4})$/.exec(value);
    const canonical = iso ? value : manual ? `${manual[3]}-${manual[2]}-${manual[1]}` : undefined;
    if (!canonical) return undefined;
    const date = new Date(`${canonical}T12:00:00.000Z`);
    if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== canonical) return undefined;
    return `${canonical.slice(8, 10)}/${canonical.slice(5, 7)}/${canonical.slice(0, 4)}`;
  }

  finish(code: string) {
    for (const [key, value] of Object.entries(this.record.data)) {
      if (
        this.used.has(key) ||
        /^add_(prev_treatment|current_treatment|concomitant_treatment|comorbidity)_[2-4]$/.test(key) ||
        value === undefined ||
        value === null ||
        value === ''
      )
        continue;
      if ((key === 'patient_code' || key === 'user_code') && value === code) continue;
      this.addAnnex(key, value);
    }
    if (!this.annex.length) return;
    let page: PDFPage;
    let y = 65;
    const nextPage = () => {
      page = this.document.addPage([595.3, 841.89]);
      this.raw(page, 45, 28, `${this.visit} - Anexo de respuestas`, 12);
      y = 55;
    };
    const line = (value: string) => {
      if (y > 775) nextPage();
      this.raw(page, 45, y, value, 9);
      y += 14;
    };
    const width = (text: string) => {
      let value = this.widths.get(text);
      if (value === undefined) {
        value = this.font.widthOfTextAtSize(text, 9);
        this.widths.set(text, value);
      }
      return value;
    };
    const wrap = (text: string) => {
      let buffer = '';
      for (const token of text
        .replace(/\r\n?/g, '\n')
        .replaceAll('\t', '    ')
        .match(/[^\s]+|[^\S\n]+|\n/gu) ?? []) {
        if (token === '\n') {
          line(buffer);
          buffer = '';
          continue;
        }
        if (width(buffer + token) <= 505) {
          buffer += token;
          continue;
        }
        if (buffer) line(buffer);
        buffer = '';
        if (width(token) <= 505) {
          buffer = token;
          continue;
        }
        for (const char of token) {
          if (width(buffer + char) > 505) {
            line(buffer);
            buffer = '';
          }
          buffer += char;
        }
      }
      if (buffer) line(buffer);
    };
    nextPage();
    wrap(`Código del paciente: ${code}`);
    wrap(`Registro: ${this.record.date.toISOString()}`);
    wrap(`Iniciales: ${clinicalInitials(this.record)}; INVESTIGADOR: ${this.record.investigator.username}`);
    wrap('Firma textual identificativa; no es una firma digital certificada.');
    for (const item of this.annex) {
      y += 7;
      wrap(`${item.label}: ${item.value}`);
    }
  }

  numeric(key: string, page: number, top: number) {
    const row = this.layout[page - 1]!.dates.find((row) => row.x.length < 8 && Math.abs(row.y - top) < 3);
    if (!row) throw new Error(`Missing CRF numeric cells: page ${page}, top ${top}`);
    const answer = this.take(key);
    if (!answer) return;
    const value = answer.value;
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || String(value).length > row.x.length) {
      this.addAnnex(key, value);
      this.write(page, row.x.at(-1)! + 40, row.y, 100, 'Ver anexo', key, 8);
      return;
    }
    const digits = String(value).padStart(row.x.length, ' ');
    digits
      .split('')
      .forEach((digit, index) =>
        this.raw(
          this.document.getPage(page - 1),
          row.x[index]! - this.font.widthOfTextAtSize(digit, 9) / 2,
          row.y,
          digit,
          9
        )
      );
  }

  signatures(pages: readonly number[]) {
    const initials = clinicalInitials(this.record);
    for (const page of pages) {
      const entries = this.layout[page - 1]!.signatures;
      if (entries.length !== 2) throw new Error(`Missing CRF signature block: page ${page}`);
      for (const entry of entries) {
        this.write(
          page,
          entry.x,
          entry.y,
          entry.label === 'Iniciales:' ? 160 : 200,
          entry.label === 'Iniciales:' ? initials : this.record.investigator.username,
          entry.label
        );
      }
    }
    const storedKey = storedClinicalInitials(this.record.data);
    if (storedKey) this.used.add(storedKey);
  }

  text(key: readonly string[] | string, page: number, x: number, y: number, width: number, size = 9) {
    const answer = this.take(key);
    if (answer)
      this.write(page, x, y, width, readableClinicalValue(answer.value, this.field(answer.key)), answer.key, size);
  }

  value(key: string) {
    return this.record.data[key];
  }

  withData(data: { [key: string]: unknown }) {
    return new ClinicalPdfOverlay(
      this.document,
      this.font,
      this.layout,
      { ...this.record, content: undefined, data },
      this.visit,
      this.annex
    );
  }

  write(page: number, x: number, y: number, width: number, value: string, label: string, size = 9) {
    if (!value) return;
    if (/[\r\n\t]/.test(value) || this.font.widthOfTextAtSize(value, size) > width) {
      this.annex.push({ label: this.label(label), value });
      value = 'Ver anexo';
    }
    this.raw(this.document.getPage(page - 1), x, y, value, size);
  }

  private addAnnex(key: string, value: unknown) {
    this.annex.push({ label: this.label(key), value: readableClinicalValue(value, this.field(key)) });
  }

  private field(key: string) {
    const content = this.record.content;
    const fields = Array.isArray(content)
      ? (Object.assign({}, ...content.map((group) => group.fields)) as FormInstrument.Fields<
          FormInstrument.Data,
          Language
        >)
      : content;
    const candidate = fields?.[key];
    return candidate?.kind === 'dynamic' ? candidate.render(this.record.data as FormInstrument.PartialData) : candidate;
  }

  private label(key: string) {
    return this.field(key)?.label?.replace(/\s+\*$/, '') ?? humanize(key);
  }

  private raw(page: PDFPage, x: number, top: number, text: string, size: number) {
    if (Array.from(text).some((char) => !this.characters.has(char.codePointAt(0)!))) {
      throw new UnprocessableEntityException(
        'Una respuesta contiene caracteres incompatibles con la fuente PDF. No se ha generado un documento incompleto.'
      );
    }
    page.drawText(text, { color: INK, font: this.font, size, x, y: page.getHeight() - top - size });
  }

  private take(keys: readonly string[] | string) {
    const key = (typeof keys === 'string' ? [keys] : keys).find(
      (key) => this.record.data[key] !== undefined && this.record.data[key] !== null && this.record.data[key] !== ''
    );
    if (!key) return undefined;
    this.used.add(key);
    return { key, value: this.record.data[key] };
  }
}

export {
  clinicalInitials,
  ClinicalPdfOverlay,
  collection,
  readableClinicalValue,
  readClinicalPdfAsset,
  readClinicalPdfLayout,
  storedClinicalInitials
};
export type { ClinicalPdfLayout, ClinicalPdfRecord, Region };
