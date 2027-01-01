/**
 * Minimal, XSS-safe GitHub Flavored Markdown subset for device descriptions and
 * repair notes.
 *
 * Strategy: escape everything first, then apply a small set of formatting
 * transforms to the escaped text. Raw HTML from the input can therefore never
 * reach the output — a stored `<script>` or `<img onerror>` renders as text.
 * Links/images only accept http(s)/mailto (and safe relative paths); anything
 * else (javascript:, data:, vbscript:) is rendered as plain text.
 *
 * Supported: headings, bold, italic, strikethrough, inline/fenced code,
 * unordered + ordered lists, task lists, blockquotes, links, images, horizontal
 * rules, bare URL autolinks, paragraph breaks and GFM tables.
 *
 * Tables are rendered inside a `.md-table-wrap` scroll container, and every row
 * is normalized to the header width, so a wide table scrolls instead of
 * stretching the page layout.
 */

const escapeHtml = (value: string) =>
  value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');

function isSafeUrl(raw: string): string | null {
  const url = raw.trim();
  if (!url || /[\s"'<>()\\]/.test(url)) return null;
  if (/^(https?:|mailto:)/i.test(url)) return url;
  // Relative paths and in-page anchors are safe; protocol-relative is not.
  if (url.startsWith('#')) return url;
  if (url.startsWith('/') && !url.startsWith('//')) return url;
  return null;
}

/** Inline formatting on already-escaped text. */
function inline(escaped: string): string {
  const codeSpans: string[] = [];
  // Protect inline code first so its content is never reformatted.
  let text = escaped.replace(/`([^`\n]+)`/g, (_match, code: string) => {
    codeSpans.push(code);
    return `\u0000${codeSpans.length - 1}\u0000`;
  });
  // Images before links (the image syntax contains the link syntax).
  text = text.replace(/!\[([^\]\n]*)\]\(([^)\s]+)\)/g, (match, alt: string, url: string) => {
    const safe = isSafeUrl(url);
    return safe ? `<img src="${safe}" alt="${alt}" loading="lazy">` : match;
  });
  text = text.replace(/\[([^\]\n]+)\]\(([^)\s]+)\)/g, (match, label: string, url: string) => {
    const safe = isSafeUrl(url);
    return safe
      ? `<a href="${safe}" target="_blank" rel="noopener noreferrer nofollow">${label}</a>`
      : match;
  });
  // Bare URLs become links (already escaped, so & is &amp; — still valid).
  text = text.replace(
    /(^|[\s(])((?:https?:\/\/)[^\s<]+)/g,
    (_match, prefix: string, url: string) => {
      const trimmed = url.replace(/[.,;:!?]+$/, '');
      const trailing = url.slice(trimmed.length);
      return `${prefix}<a href="${trimmed}" target="_blank" rel="noopener noreferrer nofollow">${trimmed}</a>${trailing}`;
    },
  );
  text = text
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/__([^_]+)__/g, '<strong>$1</strong>')
    .replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>')
    .replace(/(^|[^_])_([^_\n]+)_/g, '$1<em>$2</em>')
    .replace(/~~([^~\n]+)~~/g, '<del>$1</del>');
  return text.replace(/\u0000(\d+)\u0000/g, (_match, index: string) => {
    const code = codeSpans[Number(index)] ?? '';
    return `<code>${code}</code>`;
  });
}

type Alignment = 'left' | 'center' | 'right';

/**
 * Split one GFM table row into cells. A leading/trailing pipe is optional and
 * `\|` inside a cell is a literal pipe, never a column separator.
 */
function tableCells(line: string): string[] {
  let row = line.trim();
  if (row.startsWith('|')) row = row.slice(1);
  if (row.endsWith('|') && !row.endsWith('\\|')) row = row.slice(0, -1);
  const cells: string[] = [];
  let current = '';
  for (let i = 0; i < row.length; i++) {
    const char = row[i];
    if (char === '\\' && (row[i + 1] === '|' || row[i + 1] === '\\')) {
      // `\|` is a literal pipe, `\\` a literal backslash: both stay in the cell.
      current += row[i + 1];
      i++;
      continue;
    }
    if (char === '|') {
      cells.push(current.trim());
      current = '';
      continue;
    }
    current += char;
  }
  cells.push(current.trim());
  return cells;
}

/** A GFM delimiter row: every cell is hyphens with optional colons. */
function isTableDelimiter(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes('-')) return false;
  const cells = tableCells(trimmed);
  return cells.length > 0 && cells.every((cell) => /^:?-+:?$/.test(cell));
}

/** Column alignment taken from the delimiter row. */
function tableAlignments(line: string): Alignment[] {
  return tableCells(line).map((cell) => {
    const value = cell.trim();
    const left = value.startsWith(':');
    const right = value.endsWith(':');
    if (left && right) return 'center';
    if (right) return 'right';
    return 'left';
  });
}

/**
 * Render a table. Rows are padded or cut to the header width so a malformed
 * row cannot shift the columns; the wrapper scrolls horizontally instead of
 * stretching the layout.
 */
function renderTable(headers: string[], alignments: Alignment[], rows: string[][]): string {
  const width = headers.length;
  const cell = (tag: 'th' | 'td', value: string, index: number) => {
    const alignment = alignments[index] ?? 'left';
    const style =
      alignment === 'right'
        ? ' style="text-align:right"'
        : alignment === 'center'
          ? ' style="text-align:center"'
          : '';
    return `<${tag}${style}>${inline(escapeHtml(value))}</${tag}>`;
  };
  const head = `<thead><tr>${headers.map((header, index) => cell('th', header, index)).join('')}</tr></thead>`;
  const body = rows.length
    ? `<tbody>${rows
        .map(
          (row) =>
            `<tr>${Array.from({ length: width }, (_, index) => cell('td', row[index] ?? '', index)).join('')}</tr>`,
        )
        .join('')}</tbody>`
    : '';
  return `<div class="md-table-wrap"><table>${head}${body}</table></div>`;
}

/** Render Markdown text to a sanitized HTML string (safe for innerHTML). */
export function renderMarkdown(input: string | null | undefined): string {
  const source = String(input ?? '').replace(/\r\n?/g, '\n');
  if (!source.trim()) return '';
  const lines = source.split('\n');
  const blocks: string[] = [];
  let paragraph: string[] = [];
  let list: string[] = [];
  let ordered = false;
  let quote: string[] = [];

  const flushParagraph = () => {
    if (paragraph.length) {
      blocks.push(`<p>${inline(escapeHtml(paragraph.join(' ')))}</p>`);
      paragraph = [];
    }
  };
  const flushList = () => {
    if (list.length) {
      const tag = ordered ? 'ol' : 'ul';
      const items = list.map((item) => {
        // Task list item: "- [x] done" keeps its checkbox, rendered by us.
        const task = /^\u0001([ x]) /.exec(item);
        if (!task) return `<li>${inline(escapeHtml(item))}</li>`;
        const checked = task[1] === 'x' ? ' checked' : '';
        return `<li class="md-task"><input type="checkbox" disabled${checked}> ${inline(escapeHtml(item.slice(3)))}</li>`;
      });
      blocks.push(`<${tag}>${items.join('')}</${tag}>`);
      list = [];
      ordered = false;
    }
  };
  const flushQuote = () => {
    if (quote.length) {
      blocks.push(`<blockquote><p>${inline(escapeHtml(quote.join(' ')))}</p></blockquote>`);
      quote = [];
    }
  };
  const flushAll = () => {
    flushParagraph();
    flushList();
    flushQuote();
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    // Fenced code block: content is escaped verbatim.
    const fence = /^```/.test(line.trim());
    if (fence) {
      flushAll();
      const code: string[] = [];
      i++;
      while (i < lines.length && !/^```/.test(lines[i].trim())) code.push(lines[i++]);
      blocks.push(`<pre><code>${escapeHtml(code.join('\n'))}</code></pre>`);
      continue;
    }
    if (!line.trim()) {
      flushAll();
      continue;
    }
    // GFM table: a header row followed by a delimiter row.
    if (line.includes('|') && i + 1 < lines.length && isTableDelimiter(lines[i + 1])) {
      flushAll();
      const headers = tableCells(line);
      const alignments = tableAlignments(lines[i + 1]);
      const rows: string[][] = [];
      i += 2;
      while (i < lines.length && lines[i].trim() && lines[i].includes('|')) {
        rows.push(tableCells(lines[i]));
        i++;
      }
      i--;
      blocks.push(renderTable(headers, alignments, rows));
      continue;
    }
    const heading = /^(#{1,6})\s+(.+)$/.exec(line.trim());
    if (heading) {
      flushAll();
      const level = Math.min(heading[1].length + 2, 6);
      blocks.push(`<h${level}>${inline(escapeHtml(heading[2].trim()))}</h${level}>`);
      continue;
    }
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(line.trim())) {
      flushAll();
      blocks.push('<hr>');
      continue;
    }
    const quoteLine = /^\s*>\s?(.*)$/.exec(line);
    if (quoteLine) {
      flushParagraph();
      flushList();
      quote.push(quoteLine[1]);
      continue;
    }
    const unordered = /^\s*[-*+]\s+(.+)$/.exec(line);
    const orderedItem = /^\s*\d+[.)]\s+(.+)$/.exec(line);
    if (unordered || orderedItem) {
      flushParagraph();
      flushQuote();
      const isOrdered = !!orderedItem;
      if (list.length && ordered !== isOrdered) flushList();
      ordered = isOrdered;
      // "- [x] text" / "- [ ] text" become task list items (GFM task lists).
      const item = (unordered ?? orderedItem)![1].replace(
        /^\[([ xX])]\s+/,
        (_match, mark: string) => `\u0001${mark.toLowerCase()} `,
      );
      list.push(item);
      continue;
    }
    flushList();
    flushQuote();
    paragraph.push(line.trim());
  }
  flushAll();
  return blocks.join('\n');
}
