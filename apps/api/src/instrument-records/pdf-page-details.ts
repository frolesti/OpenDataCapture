import { UnprocessableEntityException } from '@nestjs/common';
import { rgb } from 'pdf-lib';
import type { PDFFont, PDFPage } from 'pdf-lib';

type PageDetail = { context: string; label: string; value: string };
const INK = rgb(0.03, 0.19, 0.48);
const SIZE = 9;
const LINE_HEIGHT = 14;
const MARGIN = 45;

class PdfPageDetails {
  private readonly entries = new Map<PDFPage, PageDetail[]>();

  constructor(private readonly font: PDFFont) {}

  add(page: PDFPage, context: string, label: string, value: string) {
    if (!value) return;
    const entries = this.entries.get(page) ?? [];
    if (!entries.some((entry) => entry.context === context && entry.label === label && entry.value === value)) {
      entries.push({ context, label, value });
      this.entries.set(page, entries);
    }
  }

  render() {
    const characters = new Set(this.font.getCharacterSet());
    for (const [page, entries] of this.entries) {
      const { height, width } = page.getSize();
      const lines: string[] = [];
      let context: string | undefined;
      for (const entry of entries) {
        if (context !== entry.context) {
          if (lines.length) lines.push('');
          lines.push(entry.context);
          context = entry.context;
        }
        lines.push(...this.wrap(`${entry.label}: ${entry.value}`, width - MARGIN * 2));
      }
      if (lines.some((line) => Array.from(line).some((char) => !characters.has(char.codePointAt(0)!)))) {
        throw new UnprocessableEntityException(
          'Una respuesta contiene caracteres incompatibles con la fuente PDF. No se ha generado un documento incompleto.'
        );
      }
      const extraHeight = 32 + lines.length * LINE_HEIGHT;
      if (height + extraHeight > 14400) {
        throw new UnprocessableEntityException('Las respuestas superan el tamaño máximo de una página PDF.');
      }
      // Extend the same page below the unchanged CRF instead of adding detached annex pages.
      page.setSize(width, height + extraHeight);
      page.translateContent(0, extraHeight);
      page.resetPosition();
      page.drawLine({
        color: INK,
        end: { x: width - MARGIN, y: extraHeight - 10 },
        start: { x: MARGIN, y: extraHeight - 10 },
        thickness: 0.5
      });
      lines.forEach((text, index) => {
        page.drawText(text, {
          color: INK,
          font: this.font,
          size: SIZE,
          x: MARGIN,
          y: extraHeight - 24 - index * LINE_HEIGHT
        });
      });
    }
    this.entries.clear();
  }

  private wrap(text: string, maxWidth: number) {
    const lines: string[] = [];
    const widths = new Map<string, number>();
    const width = (value: string) => {
      if (!widths.has(value)) widths.set(value, this.font.widthOfTextAtSize(value, SIZE));
      return widths.get(value)!;
    };
    let buffer = '';
    for (const token of text
      .replace(/\r\n?/g, '\n')
      .replaceAll('\t', '    ')
      .match(/[^\s]+|[^\S\n]+|\n/gu) ?? []) {
      if (token === '\n') {
        lines.push(buffer);
        buffer = '';
      } else if (width(buffer + token) <= maxWidth) {
        buffer += token;
      } else {
        if (buffer) lines.push(buffer);
        buffer = '';
        for (const character of token) {
          if (width(buffer + character) > maxWidth) {
            lines.push(buffer);
            buffer = '';
          }
          buffer += character;
        }
      }
    }
    if (buffer) lines.push(buffer);
    return lines;
  }
}

export { PdfPageDetails };
