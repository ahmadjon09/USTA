import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Button } from '../components/ui/primitives';

describe('Button primitivi', () => {
  it('yuklanayotganda aria-busy va disabled qo‘yiladi', () => {
    const html = renderToStaticMarkup(createElement(Button, { loading: true }, 'Saqlash'));
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain('disabled');
  });
  it('oddiy holatda aria-busy yo‘q', () => {
    const html = renderToStaticMarkup(createElement(Button, {}, 'Saqlash'));
    expect(html).not.toContain('aria-busy');
    expect(html).toContain('type="button"');
  });
});
