import { describe, expect, it } from 'vitest';
import { renderMarkdown } from '@/lib/markdown';
import {
  gfmCell,
  gfmDocument,
  gfmNotice,
  gfmTable,
  gfmTableFromObjects,
} from '@/lib/server/mcp/markdown';

/**
 * GitHub Flavored Markdown, the parts that decide whether a table renders or
 * silently breaks the layout: pipes, line breaks, ragged rows, HTML in cells.
 */

const unescapedPipes = (line: string) => (line.match(/(?<!\\)\|/g) ?? []).length;

describe('renderMarkdown — GFM tables', () => {
  it('renders a table inside a scroll wrapper instead of stretching the layout', () => {
    const html = renderMarkdown(
      ['| Field | Value |', '| --- | --- |', '| Status | ready |'].join('\n'),
    );
    expect(html).toContain('<div class="md-table-wrap"><table>');
    expect(html).toContain('<thead><tr><th>Field</th><th>Value</th></tr></thead>');
    expect(html).toContain('<tbody><tr><td>Status</td><td>ready</td></tr></tbody>');
    expect(html.endsWith('</table></div>')).toBe(true);
  });

  it('keeps an escaped pipe inside one cell', () => {
    const html = renderMarkdown(
      ['| Part | Note |', '| --- | --- |', '| Screen | a \\| b |'].join('\n'),
    );
    expect(html).toContain('<td>Screen</td><td>a | b</td>');
  });

  it('pads a short row and cuts a long row to the header width', () => {
    const html = renderMarkdown(
      ['| A | B | C |', '| --- | --- | --- |', '| only |', '| 1 | 2 | 3 | 4 |'].join('\n'),
    );
    const rows = html.match(/<tr>.*?<\/tr>/g) ?? [];
    // header + two body rows, three cells each
    expect(rows).toHaveLength(3);
    for (const row of rows) expect(row.match(/<t[hd]/g)).toHaveLength(3);
  });

  it('reads the alignment from the delimiter row', () => {
    const html = renderMarkdown(['| Count | Name |', '| ---: | :---: |', '| 3 | x |'].join('\n'));
    expect(html).toContain('<th style="text-align:right">Count</th>');
    expect(html).toContain('<th style="text-align:center">Name</th>');
  });

  it('escapes HTML inside a cell', () => {
    const html = renderMarkdown(
      ['| a | b |', '| --- | --- |', '| <script>x</script> | [x](javascript:alert(1)) |'].join(
        '\n',
      ),
    );
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;');
    expect(html).not.toMatch(/(?:href|src)="javascript:/i);
  });

  it('leaves pipes alone when there is no delimiter row', () => {
    const html = renderMarkdown('Status: repairing | ready');
    expect(html).not.toContain('<table');
    expect(html).toContain('repairing | ready');
  });

  it('closes a table at the first blank line', () => {
    const html = renderMarkdown(
      ['| a | b |', '| --- | --- |', '| 1 | 2 |', '', 'After'].join('\n'),
    );
    expect(html).toContain('</table></div>');
    expect(html).toContain('<p>After</p>');
    expect(html).not.toContain('<td>After</td>');
  });

  it('formats inline Markdown inside a cell', () => {
    const html = renderMarkdown(['| a |', '| --- |', '| **bold** and `code` |'].join('\n'));
    expect(html).toContain('<strong>bold</strong>');
    expect(html).toContain('<code>code</code>');
  });
});

describe('renderMarkdown — GFM task lists', () => {
  it('renders checked and unchecked task items', () => {
    const html = renderMarkdown('- [x] Replaced the screen\n- [ ] Call the owner');
    expect(html).toContain(
      '<li class="md-task"><input type="checkbox" disabled checked> Replaced the screen</li>',
    );
    expect(html).toContain(
      '<li class="md-task"><input type="checkbox" disabled> Call the owner</li>',
    );
  });

  it('keeps a normal bullet a normal bullet', () => {
    expect(renderMarkdown('- [not a task] plain item')).toContain(
      '<li>[not a task] plain item</li>',
    );
  });
});

describe('GFM response helpers (server side)', () => {
  it('gfmCell collapses line breaks and escapes pipes so a cell cannot grow', () => {
    expect(gfmCell('a\nb\tc  d')).toBe('a b c d');
    expect(gfmCell('5 | 6')).toBe('5 \\| 6');
    expect(gfmCell(null)).toBe('—');
    expect(gfmCell('   ')).toBe('—');
  });

  it('a pipe or a literal backslash-pipe in the data never changes the column count', () => {
    const rows = [['5 | 6'], ['a \\| b'], ['plain']];
    const lines = gfmTable(['A', 'B'], rows).split('\n');
    expect(lines.map(unescapedPipes)).toEqual([3, 3, 3, 3, 3]);
  });

  it('a literal backslash-pipe survives the round trip through the renderer', () => {
    const cell = gfmCell('a \\| b');
    const html = renderMarkdown(`| Part |\n| --- |\n| ${cell} |`);
    expect(html).toContain('<td>a \\| b</td>');
  });

  it('gfmCell truncates a long value and keeps the ellipsis', () => {
    const cell = gfmCell('x'.repeat(400), 20);
    expect(cell).toHaveLength(20);
    expect(cell.endsWith('…')).toBe(true);
  });

  it('gfmTable gives every row the header width', () => {
    const table = gfmTable(['A', 'B'], [['1'], ['1', '2', '3']]);
    const lines = table.split('\n');
    expect(lines).toHaveLength(4);
    expect(lines.every((line) => unescapedPipes(line) === 3)).toBe(true);
  });

  it('gfmTableFromObjects renders accessors and skips empty lists', () => {
    const table = gfmTableFromObjects(
      [{ name: 'Screen', stock: 0, nested: { a: 1 } }],
      [
        { key: 'name', label: 'Part' },
        { key: 'stock', label: 'Stock', align: 'right' },
        { key: 'nested', label: 'Nested' },
      ],
    );
    expect(table).toContain('| Part | Stock | Nested |');
    expect(table).toContain('| --- | ---: | --- |');
    expect(table).toContain('| Screen | 0 | {"a":1} |');
    expect(gfmTableFromObjects([], [{ key: 'name', label: 'Part' }])).toBe('');
  });

  it('gfmNotice and gfmDocument keep a blank line before a table', () => {
    const notice = gfmNotice('Device updated', [
      ['Order', 12],
      ['Status', 'ready'],
    ]);
    expect(notice.startsWith('**Device updated**\n\n| Field | Value |')).toBe(true);
    const document = gfmDocument('# Title', '', null, gfmTable(['A'], [['1']]));
    expect(document).toContain('# Title\n\n| A |');
  });

  it('gfmNotice escapes inline Markdown in a title built from user text', () => {
    expect(gfmNotice('iPhone 11 **pro**')).toBe('**iPhone 11 \\*\\*pro\\*\\***');
  });
});
