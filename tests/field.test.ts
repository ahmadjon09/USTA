import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Field } from '../components/ui/primitives';

const render = (props: Parameters<typeof Field>[0]) =>
  renderToStaticMarkup(createElement(Field, props));

describe('Field: label va xato bog‘lanishi', () => {
  it('xato bo‘lsa input aria-invalid va aria-describedby oladi', () => {
    const html = render({
      label: 'Telefon',
      error: 'Noto‘g‘ri raqam',
      children: createElement('input', { id: 'phone' }),
    });
    expect(html).toContain('aria-invalid="true"');
    const describedBy = /aria-describedby="([^"]+)"/.exec(html)?.[1];
    expect(describedBy).toBeTruthy();
    expect(html).toContain(`id="${describedBy}"`);
    expect(html).toContain('Noto‘g‘ri raqam');
  });
  it('label input bilan htmlFor orqali bog‘lanadi, input label ichida emas', () => {
    const html = render({
      label: 'Ism',
      children: createElement('input', { id: 'name' }),
    });
    expect(html).toContain('for="name"');
    expect(html).not.toMatch(/<label[^>]*>[^<]*<input/);
  });
  it('xatosiz holatda aria-invalid yo‘q', () => {
    const html = render({ label: 'Ism', children: createElement('input', { id: 'n' }) });
    expect(html).not.toContain('aria-invalid');
  });
});

describe('Field: telefon maydoni (PhoneField) bog‘lanishi', () => {
  it('xato bo‘lsa telefon inputi aria-invalid va xato matni bilan bog‘lanadi', async () => {
    const { PhoneField } = await import('../components/forms/phone-field');
    const html = render({
      label: 'Telefon',
      error: 'Telefon raqami noto‘g‘ri',
      children: createElement(PhoneField, { value: '', onChange: () => {}, id: 'ph' }),
    });
    expect(html).toContain('aria-invalid="true"');
    const describedBy = /aria-describedby="([^"]+)"/.exec(html)?.[1];
    expect(describedBy).toBeTruthy();
    expect(html).toContain(`id="${describedBy}"`);
    expect(html).toContain('Telefon raqami noto‘g‘ri');
  });
});
