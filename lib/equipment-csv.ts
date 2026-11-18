import Papa from 'papaparse';
import {
  normalizeCatalogText,
  type EquipmentCandidate,
  type EquipmentCatalog,
  type NameMatchKind,
} from './equipment-catalog';
import {
  classifyEquipmentCondition,
  explicitEquipmentCondition,
  type ConditionResult,
} from './equipment-condition';

export const MAX_CSV_BYTES = 2 * 1024 * 1024;
const MAX_CSV_ROWS = 5_000;
const MAX_CSV_COLUMNS = 64;
type CsvErrorCode = 'empty' | 'invalid' | 'too-large' | 'too-many-rows' | 'too-many-columns';
export class EquipmentCsvError extends Error {
  constructor(readonly code: CsvErrorCode) {
    super(code);
  }
}

export function decodeEquipmentCsv(buffer: ArrayBuffer) {
  if (buffer.byteLength > MAX_CSV_BYTES) throw new EquipmentCsvError('too-large');
  const bytes = new Uint8Array(buffer);
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    // Older Russian Excel installations export CSV in Windows-1251.
    return new TextDecoder('windows-1251').decode(bytes);
  }
}

type Role = 'name' | 'id' | 'date' | 'department' | 'condition' | 'status' | 'notes' | 'other';
type Language = 'uz' | 'ru' | 'en';
interface Column {
  header: string;
  role: Role;
  language?: Language;
}

const languageKeywords = new Map<string, Language>([
  ['uz', 'uz'],
  ['uzbek', 'uz'],
  ['ozbekcha', 'uz'],
  ['ozbek', 'uz'],
  ['ru', 'ru'],
  ['russian', 'ru'],
  ['ruscha', 'ru'],
  ['russkiy', 'ru'],
  ['ruskiy', 'ru'],
  ['en', 'en'],
  ['english', 'en'],
  ['inglizcha', 'en'],
  ['angliyskiy', 'en'],
]);
const scriptLabels = new Set([
  'latin',
  'latn',
  'cyrl',
  'cyrillic',
  'lotin',
  'kirill',
  'kirillitsa',
]);

function headerRole(header: string): Omit<Column, 'header'> {
  const key = normalizeCatalogText(header.replace(/([a-z])([A-Z])/g, '$1 $2'));
  const words = key.split(' ').filter(Boolean);
  const language = words.map((word) => languageKeywords.get(word)).find(Boolean);
  const field = words
    .filter((word) => !languageKeywords.has(word) && !scriptLabels.has(word))
    .join(' ');
  if (
    /^(?:(?:qoshimcha |texnik )holat(?:i)?|condition|(?:equipment|device|technical|additional) condition|sostoyanie(?: oborudovaniya)?)$/.test(
      field,
    )
  )
    return { role: 'condition' };
  if (
    /^(?:to status|status|outcome|result|holat(?:i)?|(?:repair|service|maintenance|device|equipment|last|final) (?:status|result|outcome)|(?:tamir(?:lash)? |yakuniy )holat(?:i)?|tamir(?:lash)? natijasi|status remonta|rezultat remonta|itog remonta)$/.test(
      field,
    )
  )
    return { role: 'status' };
  if (
    /\b(?:notes?|logs?|comments?|remarks?|izoh(?:lar|i)?|qayd(?:lar|lari)?|primechani(?:e|ya)|zametki?|kommentari[yi]|jurnal)\b/.test(
      field,
    )
  )
    return { role: 'notes' };
  if (
    /\b(?:department|division|branch|ward|organization|otdel(?:enie)?|podrazdelenie|filial|bolim(?:i)?|tashkilot)\b/.test(
      field,
    )
  )
    return { role: 'department' };
  if (
    /\b(?:date|timestamp|sana(?:si)?|vremya)\b/.test(field) ||
    (/\bdata\b/.test(field) && /\p{Script=Cyrillic}/u.test(header)) ||
    /^(?:created|updated|repaired|unrepaired|returned|accepted) at$/.test(field)
  )
    return { role: 'date' };
  if (
    /\b(?:id|serial|seriya|identifier|identifikator|inventarn[iy]+|inventar|nomer|raqam(?:i)?)\b/.test(
      field,
    ) ||
    /^(?:asset|equipment|order|inventory) (?:no|number|code)$/.test(field)
  )
    return { role: 'id' };
  if (
    (language && !field) ||
    /^(?:(?:equipment|asset|device|instrument|apparat|aparat|qurilma|jihoz|uskuna|uskunalar|uskunaning) ?(?:name|nomi|nomlanishi)?|name|nomi|nomlanishi|oborudovanie|nazvanie(?: (?:oborudovaniya|apparata))?|naimenovanie(?: (?:oborudovaniya|apparata))?)$/.test(
      field,
    )
  )
    return { role: 'name', ...(language ? { language } : {}) };
  return { role: 'other' };
}

function inferColumns(headers: string[], rows: string[][], catalog: EquipmentCatalog) {
  const used = new Set<string>();
  const columns: Column[] = headers.map((value, i) => {
    const base = value.trim() || `Column ${i + 1}`;
    let header = base;
    for (let suffix = 2; used.has(header); suffix++) header = `${base} (${suffix})`;
    used.add(header);
    return { header, ...headerRole(value.trim()) };
  });
  const sample = (index: number) =>
    rows
      .slice(0, 30)
      .map((row) => row[index]?.trim())
      .filter(Boolean);
  // If a file has generic headers such as "Column B", look at the data. Only
  // infer a status/date column when its sample consistently fits that role.
  columns.forEach((column, index) => {
    if (column.role !== 'other') return;
    const values = sample(index);
    if (values.length >= 2 && values.every(explicitEquipmentCondition)) column.role = 'status';
    else if (
      values.length >= 2 &&
      values.every((value) => /^\d{4}-\d\d-\d\d(?:[ T].*)?$/.test(value))
    )
      column.role = 'date';
  });
  if (!columns.some((column) => column.role === 'name')) {
    const unassigned = columns
      .map((column, index) => ({ column, index }))
      .filter(({ column }) => column.role === 'other');
    for (const { column, index } of unassigned) {
      const values = sample(index).slice(0, 8);
      if (
        values.length &&
        values.filter((value) => catalog.resolve([value]).kind === 'matched').length /
          values.length >=
          0.75
      )
        column.role = 'name';
    }
    // A single remaining free-text column is the best visible candidate, even
    // if the device types themselves aren't in the reference dictionary.
    if (
      !columns.some((column) => column.role === 'name') &&
      unassigned.length === 1 &&
      sample(unassigned[0].index).some((value) => /\p{L}{2}/u.test(value))
    )
      unassigned[0].column.role = 'name';
  }
  return columns;
}

interface AnalyzedRow extends ConditionResult {
  row: number;
  originalName: string | null;
  /** Catalog proposal, not a verified identity when nameMatch isn't matched. */
  normalizedName: string | null;
  catalogId: string | null;
  nameMatch: NameMatchKind;
  candidates: { catalogId: string; name: string; score: number }[];
  source: Record<string, string>;
  /** Ragged rows preserve both missing and surplus cells for review. */
  rowReview: 'column-count' | null;
  extraValues?: string[];
}

export interface EquipmentCsvAnalysis {
  kind: 'catalog' | 'equipment';
  columns: Column[];
  summary: {
    total: number;
    matched: number;
    nameReview: number;
    conditionReview: number;
    rowReview: number;
  };
  rows: AnalyzedRow[];
}

function readRows(text: string) {
  if (text.length > MAX_CSV_BYTES) throw new EquipmentCsvError('too-large');
  if (/[\u0000\ufffd]/.test(text)) throw new EquipmentCsvError('invalid');
  const csv = text.replace(/^\ufeff/, '').replace(/^(?:[ \t]*(?:\r\n|\r|\n))+/, '');
  // Inspect the header before the body. Guessing only from overall row widths
  // can misread a semicolon/tab file if an export has a few missing cells.
  const delimiter = [',', ';', '\t', '|']
    .map((candidate) => {
      const parsed = Papa.parse<string[]>(csv, { delimiter: candidate, preview: 1 });
      return { candidate, width: parsed.errors.length ? 0 : (parsed.data[0]?.length ?? 0) };
    })
    .sort((a, b) => b.width - a.width)[0].candidate;
  const rows: string[][] = [];
  let error: CsvErrorCode | undefined;
  Papa.parse<string[]>(csv, {
    delimiter,
    skipEmptyLines: 'greedy',
    step({ data, errors }, parser) {
      if (errors.length) error = 'invalid';
      else if (data.length > MAX_CSV_COLUMNS) error = 'too-many-columns';
      else if (rows.length > MAX_CSV_ROWS) error = 'too-many-rows';
      if (error) parser.abort();
      else rows.push(data);
    },
  });
  if (error) throw new EquipmentCsvError(error);
  return rows;
}

/** Read-only. Files and all row lookups stay where the caller runs this function. */
export function analyzeEquipmentCsv(text: string, catalog: EquipmentCatalog): EquipmentCsvAnalysis {
  const [headers, ...records] = readRows(text);
  if (!headers || !records.length) throw new EquipmentCsvError('empty');

  const columns = inferColumns(headers, records, catalog);
  const indexes = (role: Role) =>
    columns.flatMap((column, index) => (column.role === role ? [index] : []));
  const names = indexes('name').sort(
    (a, b) => Number(columns[b].language === 'uz') - Number(columns[a].language === 'uz'),
  );
  const conditions = indexes('condition');
  const statuses = indexes('status');
  const notes = indexes('notes');
  const kind =
    names.length && columns.every(({ role }) => role === 'name') ? 'catalog' : 'equipment';
  const cache = new Map<string, EquipmentCandidate[]>();
  const summary = {
    total: records.length,
    matched: 0,
    nameReview: 0,
    conditionReview: 0,
    rowReview: 0,
  };
  const rows: AnalyzedRow[] = records.map((record, i) => {
    const cells = record.map((value) => value.trim());
    const values = (selection: number[]) =>
      selection.map((index) => cells[index] ?? '').filter(Boolean);
    const inputNames = values(names);
    const match = catalog.resolve(inputNames, cache);
    const best = match.candidates[0]?.reference;
    const explicit = values(conditions);
    // The explicit condition wins over a separate lifecycle column (e.g.
    // yaroqsiz can coexist with returned); keep both originals in source.
    const classified = classifyEquipmentCondition(
      explicit.length ? explicit : values(statuses),
      values(notes),
    );
    const rowReview = cells.length === headers.length ? null : 'column-count';
    if (match.kind === 'matched') summary.matched++;
    else summary.nameReview++;
    if (classified.conditionReview) summary.conditionReview++;
    if (rowReview) summary.rowReview++;
    return {
      row: i + 2, // logical CSV record number, with header #1 and blank records skipped
      originalName: inputNames[0] ?? null,
      normalizedName: best?.nameUz ?? inputNames[0] ?? null,
      catalogId: match.kind === 'matched' ? (best?.id ?? null) : null,
      nameMatch: match.kind,
      candidates: match.candidates.map(({ reference, score }) => ({
        catalogId: reference.id,
        name: reference.nameUz,
        score: Number(score.toFixed(3)),
      })),
      ...classified,
      rowReview,
      source: Object.fromEntries(columns.map(({ header }, index) => [header, cells[index] ?? ''])),
      ...(cells.length > headers.length ? { extraValues: cells.slice(headers.length) } : {}),
    };
  });
  return { kind, columns, summary, rows };
}
