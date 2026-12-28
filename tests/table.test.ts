import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Table } from '../components/ui/primitives';

describe('Table', () => {
  it('table-scroll konteyneri ichida render qiladi', () => {
    const html = renderToStaticMarkup(
      createElement(Table, { className: 'equipment-table' }, createElement('tbody')),
    );
    expect(html).toMatch(/^<div class="table-scroll"><table class="equipment-table">/);
  });
  it('loading bo‘lsa is-loading va aria-busy', () => {
    const html = renderToStaticMarkup(createElement(Table, { loading: true }));
    expect(html).toContain('table-scroll is-loading');
    expect(html).toContain('aria-busy="true"');
  });
  it('wrapClassName qo‘shiladi', () => {
    const html = renderToStaticMarkup(createElement(Table, { wrapClassName: 'w' }));
    expect(html).toContain('table-scroll w');
    expect(html).not.toContain('aria-busy');
  });
});
