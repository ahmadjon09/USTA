import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Providers } from '@/components/providers';
import { AccessoriesInput } from '@/components/forms/accessories-input';
import { ExportForm } from '@/components/forms/export-form';
import { EquipmentForm } from '@/components/forms/equipment-form';
import { DeviceTypeInput } from '@/components/forms/device-type-input';
import { MobileTabBar } from '@/components/mobile-tabbar';

/** Render a client component through the real providers (locale, toasts, SWR). */
function render(node: ReactNode, locale: 'latn' | 'cyrl' = 'latn') {
  return renderToStaticMarkup(createElement(Providers, { initialLocale: locale, children: node }));
}

describe('accessories input', () => {
  it('shows device-specific suggestions plus the default 220V cable', () => {
    const html = render(
      createElement(AccessoriesInput, {
        value: [],
        onChange: () => {},
        deviceName: 'EKG apparati',
      }),
    );
    expect(html).toContain('220V kabel');
    expect(html).toContain('EKG kabeli');
    expect(html).toContain('EKG qog‘ozi');
    // Custom accessories are always possible.
    expect(html).toContain('Aksessuar nomi');
    expect(html).toContain('Qo‘shish');
  });

  it('offers only the 220V cable for an unknown device', () => {
    const html = render(
      createElement(AccessoriesInput, {
        value: [],
        onChange: () => {},
        deviceName: 'Noma’lum apparat',
      }),
    );
    expect(html).toContain('220V kabel');
    expect(html).not.toContain('EKG kabeli');
  });

  it('renders selected chips with a remove button and hides them from suggestions', () => {
    const html = render(
      createElement(AccessoriesInput, {
        value: ['EKG kabeli'],
        onChange: () => {},
        deviceName: 'EKG apparati',
      }),
    );
    expect(html).toContain('accessory-chip');
    // Once as the chip label and once inside its remove button's aria-label;
    // the suggestion list no longer offers the selected accessory.
    expect(html.split('EKG kabeli').length - 1).toBe(2);
    expect(html).toContain('Olib tashlash: EKG kabeli');
    expect(html).toContain('EKG qog‘ozi');
  });

  it('translates labels for the Cyrillic locale', () => {
    const html = render(
      createElement(AccessoriesInput, {
        value: [],
        onChange: () => {},
        deviceName: 'ЭКГ аппарати',
      }),
      'cyrl',
    );
    // Cyrillic device name still produces the Latin accessory suggestions.
    expect(html).toContain('EKG kabeli');
    expect(html).toContain('Аксессуар');
  });
});

describe('export dialog filters', () => {
  it('offers every status and period filter', () => {
    const html = render(createElement(ExportForm, { onCancel: () => {}, onDone: () => {} }));
    for (const label of [
      'Barchasi',
      'Ta’mirlanmoqda',
      'Tayyor',
      'Topshirilgan',
      'Shu oy',
      'Shu yil',
      'Tanlangan muddat',
      'Barcha vaqt',
    ])
      expect(html).toContain(label);
    // 4 status + 4 period options are radio buttons.
    expect(html.match(/role="radio"/g)).toHaveLength(8);
    // Custom dates are only shown once that period is chosen (default: month).
    expect(html).not.toContain('Boshlanish sanasi');
    expect(html).toContain('Excel faylni yuklash');
  });

  it('localizes the filter labels', () => {
    const html = render(
      createElement(ExportForm, { onCancel: () => {}, onDone: () => {} }),
      'cyrl',
    );
    expect(html).toContain('Ҳолат бўйича');
    expect(html).toContain('Шу ой');
  });
});

describe('new device form', () => {
  it('includes the accessories field with the default suggestion', () => {
    const html = render(createElement(EquipmentForm, { onSaved: () => {}, onCancel: () => {} }));
    expect(html).toContain('Aksessuarlar');
    expect(html).toContain('220V kabel');
    expect(html).toContain('Aksessuar nomi');
    // The rest of the intake form is untouched.
    expect(html).toContain('Qurilma nomi');
    // Built-in and manually added device types share one field.
    expect(html).toContain('Qurilma turi');
    expect(html).toContain('Yangi tur');
    expect(html).toContain('Noutbuk');
    expect(html).toContain('Tashkilotni qidiring yoki yangi nom kiriting');
  });
});

describe('device type picker', () => {
  it('offers the built-in families plus a manual entry', () => {
    const html = render(
      createElement(DeviceTypeInput, {
        value: { kind: 'phone', deviceType: '' },
        onChange: () => {},
      }),
    );
    // Six built-in families are real radio buttons; the current one is checked.
    expect(html.match(/role="radio"/g)).toHaveLength(6);
    expect(html).toContain('aria-checked="true"');
    expect(html).toContain('Telefon');
    expect(html).toContain('Noutbuk');
    // Manual entry lives in the same control, not behind settings.
    expect(html).toContain('Yangi tur');
    expect(html).toContain('role="radiogroup"');
  });

  it('translates the built-in labels', () => {
    const html = render(
      createElement(DeviceTypeInput, {
        value: { kind: 'phone', deviceType: '' },
        onChange: () => {},
      }),
      'cyrl',
    );
    expect(html).toContain('Телефон');
    expect(html).toContain('Янги тур');
  });
});

describe('mobile tab bar', () => {
  it('shows the four destinations, the raised intake action and the repair badge', () => {
    const html = render(
      createElement(MobileTabBar, {
        view: 'equipment',
        repairing: 7,
        onNavigate: () => {},
        onAdd: () => {},
      }),
    );
    expect(html).toContain('aria-label="Tezkor menyu"');
    for (const label of ['Umumiy', 'Qurilmalar', 'Tashkilotlar', 'Sozlamalar'])
      expect(html).toContain(label);
    expect(html).toContain('aria-current="page"');
    expect(html).toContain('>7<');
    expect(html).toContain('aria-label="Qurilma qo‘shish"');
    // Four labelled destinations plus the centre action.
    expect(html.match(/<button/g)).toHaveLength(5);
  });

  it('caps a long badge at 99+', () => {
    const html = render(
      createElement(MobileTabBar, {
        view: 'overview',
        repairing: 140,
        onNavigate: () => {},
        onAdd: () => {},
      }),
    );
    expect(html).toContain('99+');
  });
});
