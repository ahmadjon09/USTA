/**
 * GitHub Flavored Markdown (GFM) builders for MCP tool responses.
 *
 * Every tool returns two views of the same data:
 *
 * 1. `content[0].text` — the JSON payload (machine readable, stable shape);
 * 2. `markdown`       — the same payload rendered as GFM, ready to be shown to
 *    the user without any re-formatting by the model.
 *
 * Tables are the fragile part of GFM: one unescaped `|`, or a line break inside
 * a cell, silently shifts every following column and breaks the layout. All
 * tables the server emits therefore go through the helpers below, which
 * guarantee:
 *
 * - every row has exactly as many cells as the header row;
 * - `|` is escaped (`\|`) and a literal `\|` in the data stays a literal `\|`;
 * - line breaks, tabs and repeated spaces collapse to a single space, so a cell
 *   can never grow vertically or push the next row out of the table;
 * - `null`, `undefined` and `''` render as `—` instead of an empty cell, which
 *   keeps the column boundaries visible;
 * - long values are truncated with an ellipsis so one wide cell (a description,
 *   a base64 blob, a URL) cannot stretch the whole layout.
 *
 * The helpers never emit raw HTML: GFM table cells cannot contain block
 * elements anyway, and the web UI escapes HTML before rendering.
 */

/** Placeholder for a missing value; keeps empty cells visible in a table. */
export const GFM_EMPTY_CELL = '—';

/** A cell longer than this is truncated; the JSON payload keeps the full value. */
const DEFAULT_MAX_CELL_LENGTH = 160;

/** Hard ceiling for the number of columns in one table (layout safety). */
export const GFM_MAX_COLUMNS = 8;

export type GfmAlign = 'left' | 'center' | 'right';

export interface GfmColumn<T = Record<string, unknown>> {
  /** Key read from the row when no `value` accessor is given. */
  key: string;
  /** Column header. */
  label: string;
  align?: GfmAlign;
  /** Optional accessor for nested or computed values. */
  value?: (row: T) => unknown;
  /** Per-column truncation limit (default {@link DEFAULT_MAX_CELL_LENGTH}). */
  maxWidth?: number;
}

function scalar(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint')
    return String(value);
  try {
    return JSON.stringify(value) ?? '';
  } catch {
    return String(value);
  }
}

/**
 * Normalize one value into a string that is safe inside a GFM table cell.
 * Exported for tool responses that build a single cell by hand.
 */
export function gfmCell(value: unknown, maxLength = DEFAULT_MAX_CELL_LENGTH): string {
  const text = scalar(value)
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!text) return GFM_EMPTY_CELL;
  const clipped =
    text.length > maxLength ? `${text.slice(0, Math.max(1, maxLength - 1)).trimEnd()}…` : text;
  // A literal backslash-pipe in the data must stay a literal backslash-pipe.
  return clipped.replace(/\\(?=\|)/g, '\\\\').replace(/\|/g, '\\|');
}

/**
 * Build a GFM table. `rows` may be ragged or over-long: every row is padded or
 * cut to the header width, so the table can never lose a column.
 */
export function gfmTable(headers: string[], rows: unknown[][], align: GfmAlign[] = []): string {
  const head = headers.map((header) => gfmCell(header));
  const width = Math.min(head.length, GFM_MAX_COLUMNS);
  const cells = head.slice(0, width);
  const separator = cells.map((_, index) => {
    const direction = align[index] ?? 'left';
    return direction === 'right' ? '---:' : direction === 'center' ? ':---:' : '---';
  });
  const line = (values: string[]) => `| ${values.join(' | ')} |`;
  const body = rows.map((row) =>
    line(Array.from({ length: width }, (_, index) => gfmCell(row[index]))),
  );
  return [line(cells), line(separator), ...body].join('\n');
}

/**
 * Build a GFM table from an array of records. Returns an empty string for an
 * empty array so callers can substitute a human sentence instead of an empty
 * table (an empty table renders as a lone header and looks broken).
 */
export function gfmTableFromObjects<T extends object>(items: T[], columns: GfmColumn<T>[]): string {
  if (!items.length) return '';
  const headers = columns.map((column) => column.label);
  const rows = items.map((item) =>
    columns.map((column) => {
      const raw = column.value ? column.value(item) : (item as Record<string, unknown>)[column.key];
      return gfmCell(raw, column.maxWidth ?? DEFAULT_MAX_CELL_LENGTH);
    }),
  );
  return gfmTable(
    headers,
    rows,
    columns.map((column) => column.align ?? 'left'),
  );
}

/** `**Title**` followed by an optional two-column table. */
export function gfmNotice(title: string, rows: [string, unknown][] = []): string {
  const heading = `**${gfmInline(title)}**`;
  if (!rows.length) return heading;
  return `${heading}\n\n${gfmTable(['Field', 'Value'], rows)}`;
}

/**
 * Two-column table of the scalar entries of a record. Nested objects and arrays
 * are skipped on purpose: a JSON blob in a cell is exactly what stretches a
 * table past the layout. The full record stays available in the JSON payload.
 */
export function gfmKeyValue(record: Record<string, unknown>): string {
  return gfmTable(
    ['Field', 'Value'],
    Object.entries(record).filter(([, value]) => !value || typeof value !== 'object'),
  );
}

/** Escape inline Markdown in user text used inside a heading or a bold label. */
export function gfmInline(value: unknown): string {
  return scalar(value)
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/([\\`*_{}[\]()#+!|~<>])/g, '\\$1');
}

/** Join GFM blocks with blank lines — a table must be preceded by one. */
export function gfmDocument(...blocks: (string | null | undefined)[]): string {
  return blocks.filter((block): block is string => !!block?.trim()).join('\n\n');
}
