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

import { equipmentPageKey } from '../components/equipment-table';

describe('equipmentPageKey', () => {
  const base = { page: 1, limit: 8, sort: 'newest' };
  it('differs only by page for plain pagination (SWR cache identity)', () => {
    expect(equipmentPageKey({ ...base, page: 2 })).toBe('/api/equipment?page=2&limit=8&sort=newest');
    expect(equipmentPageKey(base)).not.toBe(equipmentPageKey({ ...base, page: 2 }));
    expect(equipmentPageKey({ ...base, page: 2, limit: 32 })).toContain('limit=32');
  });
  it('includes active filters and omits empty ones', () => {
    const key = equipmentPageKey({ ...base, q: 'EKG', status: 'ready', created: 'today' });
    expect(key).toContain('search=EKG');
    expect(key).toContain('status=ready');
    expect(key).toContain('created=today');
    expect(equipmentPageKey(base)).not.toContain('search=');
    expect(equipmentPageKey({ ...base, organizationId: 'org-1' })).toContain('organizationId=org-1');
  });
  it('keeps the archive list in a separate SWR scope', () => {
    expect(equipmentPageKey({ ...base, archived: true })).toContain('archived=true');
    expect(equipmentPageKey(base)).not.toContain('archived=');
  });
});
