import type { EscapeStrategy, ExportPreset, FlashcardDraft } from '../types/erd';

export function unescapeDelimiter(value: string): string {
  return value.replace(/\\t/g, '\t').replace(/\\n/g, '\n').replace(/\\r/g, '\r');
}

export function formatDelimiterLabel(value: string): string {
  if (value === '\t') return 'Tab (\\t)';
  if (value === '\n') return 'Xuống dòng (\\n)';
  if (value === ';') return 'Chấm phẩy (;)';
  if (value === ';;') return 'Hai chấm phẩy (;;)';
  if (value === '-') return 'Gạch ngang (-)';
  if (value === '::') return 'Hai chấm kép (::)';
  if (value === '|') return 'Gạch đứng (|)';
  if (value === ',') return 'Dấu phẩy (,)';
  return value;
}

export function detectDelimiterConflicts(
  cards: FlashcardDraft[],
  termDefDelim: string,
  cardDelim: string,
): number[] {
  const td = unescapeDelimiter(termDefDelim);
  const cd = unescapeDelimiter(cardDelim);
  const conflictingRows: number[] = [];

  cards.forEach((card, idx) => {
    const hasTd = td.length > 0 && (card.term.includes(td) || card.definition.includes(td));
    const hasCd = cd.length > 0 && (card.term.includes(cd) || card.definition.includes(cd));
    if (hasTd || hasCd) {
      conflictingRows.push(idx + 1);
    }
  });
  return conflictingRows;
}

function sanitizeField(value: string, td: string, cd: string, strategy: EscapeStrategy): string {
  if (strategy === 'warn_only') return value;

  if (strategy === 'replace') {
    let cleaned = value;
    if (td) {
      cleaned = cleaned.split(td).join(td === '\t' ? '    ' : ' / ');
    }
    if (cd) {
      cleaned = cleaned.split(cd).join(cd.includes('\n') ? ' ' : ' | ');
    }
    return cleaned;
  }

  const needsQuote =
    value.includes('"') ||
    (td.length > 0 && value.includes(td)) ||
    (cd.length > 0 && value.includes(cd));
  if (needsQuote) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

export function buildDelimitedPreview(cards: FlashcardDraft[], preset: ExportPreset): string {
  const td = unescapeDelimiter(preset.term_def_delimiter);
  const cd = unescapeDelimiter(preset.card_delimiter);

  const lines: string[] = [];
  if (preset.include_header) {
    lines.push(
      `${sanitizeField('Term', td, cd, preset.escape_strategy)}${td}${sanitizeField('Definition', td, cd, preset.escape_strategy)}`,
    );
  }
  for (const card of cards) {
    const t = sanitizeField(card.term, td, cd, preset.escape_strategy);
    const d = sanitizeField(card.definition, td, cd, preset.escape_strategy);
    lines.push(`${t}${td}${d}`);
  }
  return lines.join(cd);
}
