import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Toast } from '../components/ui/primitives';

const render = (props: { message: string; error?: boolean }) =>
  renderToStaticMarkup(
    createElement(Toast, { ...props, onClose: () => {}, closeLabel: 'Yopish' }),
  );

describe('Toast', () => {
  it('xato bo‘lsa role="alert" va toast-error klassi', () => {
    const html = render({ message: 'Xato', error: true });
    expect(html).toContain('role="alert"');
    expect(html).toContain('toast toast-error');
  });
  it('muvaffaqiyatda role="status"', () => {
    const html = render({ message: 'Saqlandi' });
    expect(html).toContain('role="status"');
    expect(html).not.toContain('toast-error');
  });
  it('yopish tugmasi nomli va matn ko‘rsatiladi', () => {
    const html = render({ message: 'Saqlandi' });
    expect(html).toContain('aria-label="Yopish"');
    expect(html).toContain('<span>Saqlandi</span>');
  });
});
