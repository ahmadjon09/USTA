import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Input, Select } from '../components/ui/primitives';

describe('Input', () => {
  it('invalid bo‘lsa aria-invalid qo‘yadi', () => {
    const html = renderToStaticMarkup(createElement(Input, { invalid: true, id: 'a' }));
    expect(html).toContain('aria-invalid="true"');
    expect(html).toContain('ui-input');
  });
  it('invalid bo‘lmasa aria-invalid yo‘q', () => {
    const html = renderToStaticMarkup(createElement(Input, { id: 'a' }));
    expect(html).not.toContain('aria-invalid');
  });
  it('className ni birlashtiradi va native atributlarni uzatadi', () => {
    const html = renderToStaticMarkup(
      createElement(Input, { className: 'x', type: 'tel', required: true }),
    );
    expect(html).toContain('ui-input x');
    expect(html).toContain('type="tel"');
    expect(html).toContain('required=""');
  });
});

describe('Select', () => {
  // Select endi native <select> emas: u oddiy input kabi ko‘rinadi va ro‘yxatni
  // o‘zi chizadi (components/ui/select-field.tsx).
  it('optionlarni va tanlangan matnni input ichida ko‘rsatadi', () => {
    const html = renderToStaticMarkup(
      createElement(Select, { defaultValue: 'b', 'aria-label': 'Tanlov' }, [
        createElement('option', { key: 'a', value: 'a' }, 'A'),
        createElement('option', { key: 'b', value: 'b' }, 'B'),
      ]),
    );
    expect(html).toContain('class="select-field"');
    expect(html).toContain('role="combobox"');
    expect(html).toContain('value="B"');
    expect(html).toContain('aria-label="Tanlov"');
    expect(html).not.toContain('<select');
  });
  it('ro‘yxat yopiq bo‘lsa hech qanday option chiqmaydi', () => {
    const html = renderToStaticMarkup(
      createElement(Select, { defaultValue: 'a' }, [
        createElement('option', { key: 'a', value: 'a' }, 'A'),
      ]),
    );
    expect(html).not.toContain('role="listbox"');
    expect(html).not.toContain('role="option"');
  });
  it('invalid bo‘lsa aria-invalid qo‘yadi', () => {
    const html = renderToStaticMarkup(createElement(Select, { invalid: true }, []));
    expect(html).toContain('aria-invalid="true"');
  });
});

import { Field } from '../components/ui/primitives';
describe('Field + Input', () => {
  it('xato bo‘lsa Input ga aria-invalid va aria-describedby uzatiladi', () => {
    const html = renderToStaticMarkup(
      createElement(Field, {
        label: 'Ism',
        error: 'Xato',
        children: createElement(Input, { id: 'n' }),
      }),
    );
    expect(html).toContain('aria-invalid="true"');
    expect(html).toContain('for="n"');
    expect(html).toContain('aria-describedby=');
  });
});
