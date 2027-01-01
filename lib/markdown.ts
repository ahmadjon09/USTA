/**
 * Minimal, XSS-safe Markdown subset for device descriptions and repair notes.
 *
 * Strategy: escape everything first, then apply a small set of formatting
 * transforms to the escaped text. Raw HTML from the input can therefore never
 * reach the output — a stored `<script>` or `<img onerror>` renders as text.
 * Links/images only accept http(s)/mailto (and safe relative paths); anything
 * else (javascript:, data:, vbscript:) is rendered as plain text.
 *
 * Supported: headings, bold, italic, strikethrough, inline/fenced code,
 * unordered + ordered lists, blockquotes, links, images, horizontal rules,
 * bare URL autolinks and paragraph breaks. Tables are intentionally not
 * supported (they would need a much larger parser to stay safe).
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
  text = text.replace(/(^|[\s(])((?:https?:\/\/)[^\s<]+)/g, (_match, prefix: string, url: string) => {
    const trimmed = url.replace(/[.,;:!?]+$/, '');
    const trailing = url.slice(trimmed.length);
    return `${prefix}<a href="${trimmed}" target="_blank" rel="noopener noreferrer nofollow">${trimmed}</a>${trailing}`;
  });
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
      blocks.push(`<${tag}>${list.map((item) => `<li>${inline(escapeHtml(item))}</li>`).join('')}</${tag}>`);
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
      list.push((unordered ?? orderedItem)![1]);
      continue;
    }
    flushList();
    flushQuote();
    paragraph.push(line.trim());
  }
  flushAll();
  return blocks.join('\n');
}
