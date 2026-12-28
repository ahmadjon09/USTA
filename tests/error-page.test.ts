import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import ErrorPage from '../app/error';

describe('Route xato sahifasi (dashboard va tashkilotlar uchun yagona yo‘l)', () => {
  it('xato matni va qayta urinish tugmasini ko‘rsatadi', () => {
    const html = renderToStaticMarkup(createElement(ErrorPage, { reset: () => {} }));
    expect(html).toContain('error-page');
    expect(html).toContain('<h1>');
    expect(html).toMatch(/<button[^>]*type="button"[^>]*>[^<]+<\/button>/);
  });
});
