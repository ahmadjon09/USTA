import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Providers } from '@/components/providers';
import { AccessoriesInput } from '@/components/forms/accessories-input';
import { ExportForm } from '@/components/forms/export-form';
import { EquipmentForm } from '@/components/forms/equipment-form';
import { EquipmentVoiceAssistant } from '@/components/forms/equipment-voice-assistant';
import { VoiceAssistantProvider } from '@/components/voice-assistant-provider';
import { SettingsSpareParts } from '@/components/settings-spare-parts';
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
      'Tuzatilmadi',
      'Topshirilgan',
      'Shu oy',
      'Shu yil',
      'Tanlangan muddat',
      'Barcha vaqt',
    ])
      expect(html).toContain(label);
    // 5 status + 4 period options are radio buttons.
    expect(html.match(/role="radio"/g)).toHaveLength(9);
    // Custom dates are only shown once that period is chosen (default: month).
    expect(html).not.toContain('Boshlanish sanasi');
    expect(html).toContain('Excel faylni yuklash');
    expect(html).toContain('aria-label="QR kodlarni qo‘shish"');
    expect(html).toContain('type="checkbox"');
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
  it('shows the suggested accessories and keeps the rest of the form', () => {
    const html = render(createElement(EquipmentForm, { onSaved: () => {}, onCancel: () => {} }));
    expect(html).toContain('Aksessuarlar');
    expect(html).toContain('Tavsiya etilganlar');
    expect(html).toContain('220V kabel');
    expect(html).toContain('Aksessuar nomi');
    expect(html).toContain('Qurilma nomi');
    expect(html).toContain('Tashkilotni qidiring yoki yangi nom kiriting');
    expect(html).not.toContain('Ovozli AI yordamchi');
    expect(html).not.toContain('AI bilan to‘ldirish');
    const enabledHtml = render(
      createElement(EquipmentForm, {
        voiceAssistantEnabled: true,
        onSaved: () => {},
        onCancel: () => {},
      }),
    );
    // Ovozli yordamchi app darajasiga ko'chgan: forma ichida widget chiqmaydi,
    // forma faqat o'zini "voice target" sifatida ulaydi.
    expect(enabledHtml).not.toContain('Ovozli AI yordamchi');
    expect(enabledHtml).not.toContain('AI bilan to‘ldirish');
    expect(enabledHtml).toContain('Bo‘sh');
    // Device types are not part of intake: the form stays as simple as before.
    expect(html).not.toContain('Qurilma turi');
    expect(html).not.toContain('Yangi tur');
  });
});

describe('voice assistant widget', () => {
  it('app darajasidagi widget faollashtirish tugmasini ko‘rsatadi', () => {
    const html = render(
      createElement(VoiceAssistantProvider, {
        children: createElement(EquipmentVoiceAssistant, { onOpenModal: () => {} }),
      }),
    );
    expect(html).toContain('Ovozli AI yordamchi');
    expect(html).toContain('AI bilan to‘ldirish');
  });
});

describe('spare parts settings', () => {
  it('lets the workshop add its own parts and explains where they appear', () => {
    const html = render(createElement(SettingsSpareParts, { canDelete: true }));
    expect(html).toContain('Ehtiyot qismlar');
    expect(html).toContain('Tavsiya etilganlar');
    expect(html).toContain('Ehtiyot qism qo‘shish');
    expect(html).toContain('Hali ehtiyot qism yo‘q');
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
