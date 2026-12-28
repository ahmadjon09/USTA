// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { Select } from '../components/ui/select-field';

const options = [
  createElement('option', { key: '0', value: '' }, 'Tanlang'),
  createElement('option', { key: 'a', value: 'a' }, 'Andijon'),
  createElement('option', { key: 'b', value: 'b' }, 'Buxoro'),
  createElement('option', { key: 'c', value: 'c' }, 'Chust'),
];

let container: HTMLDivElement;
let root: Root;
let current = '';
const changes: string[] = [];

function render(value = '') {
  act(() => {
    root.render(
      createElement(Select, {
        'aria-label': 'Tuman',
        value: current,
        onChange: (event: { target: { value: string } }) => {
          changes.push(event.target.value);
          current = event.target.value;
          render();
        },
        children: options,
      }),
    );
  });
}

function input() {
  return container.querySelector('input') as HTMLInputElement;
}
function menu() {
  return container.querySelector('.select-menu');
}
function pointerDown(target: Element) {
  act(() => {
    target.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, cancelable: true }));
  });
}
/** Brauzer bajaradigan ish: pointerdown → fokus → click. */
function press(target: Element) {
  pointerDown(target);
  act(() => (target as HTMLElement).focus?.());
  act(() => {
    target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  });
}
function type(text: string) {
  act(() => {
    const field = input();
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    setter.call(field, text);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

beforeEach(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.requestAnimationFrame = ((cb: FrameRequestCallback) => {
    cb(0);
    return 1;
  }) as typeof requestAnimationFrame;
  Element.prototype.scrollIntoView = () => {};
  current = '';
  changes.length = 0;
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  render();
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.restoreAllMocks();
});

describe('Select (input-like combobox)', () => {
  it('birinchi bosishdayoq matn maydoniga fokus beradi va ro‘yxatni ochadi', () => {
    expect(menu()).toBeNull();
    press(input());
    expect(document.activeElement).toBe(input());
    expect(menu()).not.toBeNull();
    expect(container.querySelectorAll('[role="option"]')).toHaveLength(4);
  });

  it('o‘qcha bosilganda ro‘yxat ochiladi, lekin fokus matnga o‘tmaydi', () => {
    const chevron = container.querySelector('.select-chevron') as HTMLElement;
    press(chevron);
    expect(menu()).not.toBeNull();
    expect(document.activeElement).not.toBe(input());
    press(chevron);
    expect(menu()).toBeNull();
  });

  it('variantni tanlaydi va maydon matnini yangilaydi', () => {
    press(input());
    act(() => {
      (container.querySelector('[data-value="b"]') as HTMLElement).click();
    });
    expect(changes).toEqual(['b']);
    expect(input().value).toBe('Buxoro');
    expect(input().getAttribute('data-value')).toBe('b');
    expect(menu()).toBeNull();
  });

  it('yozganda filtrlaydi (kirill/lotin farqisiz)', () => {
    press(input());
    type('чуст');
    const values = Array.from(container.querySelectorAll('[role="option"]')).map((node) =>
      node.getAttribute('data-value'),
    );
    expect(values).toEqual(['c']);
  });

  it('klaviatura bilan ishlaydi: ArrowDown + ArrowDown + Enter', () => {
    const arrowDown = () =>
      act(() => {
        input().dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
      });
    act(() => input().focus());
    expect(menu()).not.toBeNull(); // focus opens the list on the selected option
    arrowDown();
    act(() => {
      input().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    expect(changes).toEqual(['a']);
    expect(input().value).toBe('Andijon');
  });

  it('Escape ro‘yxatni yopadi va matnni tiklaydi', () => {
    press(input());
    type('bu');
    act(() => {
      input().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(menu()).toBeNull();
    // Yozilgan matn tashlanadi, maydon tanlangan variant nomiga qaytadi.
    expect(input().value).toBe('Tanlang');
    expect(changes).toEqual([]);
  });
});
