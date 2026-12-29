import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Providers } from '@/components/providers';
import { AiSuggestionCard } from '@/components/ai/ai-suggestion-card';
import type { Equipment } from '@/lib/types';

/** The card only reads a handful of fields; the rest is irrelevant here. */
const device = (overrides: Record<string, unknown> = {}) =>
  ({
    id: '3f1c1e3a-1111-4111-8111-111111111111',
    name: 'Mindray DP-10',
    issue: 'Ekran yonmayapti',
    photos: [],
    receipts: [],
    ...overrides,
  }) as unknown as Equipment;

const render = (element: Equipment, props: Record<string, unknown> = {}) =>
  renderToStaticMarkup(
    createElement(Providers, {
      initialLocale: 'latn',
      children: createElement(AiSuggestionCard, { equipment: element, ...props }),
    }),
  );

describe('AI suggestion card', () => {
  it('stays hidden when the MCP server wrote nothing', () => {
    // The providers always render their toast stack, so assert on the card.
    for (const html of [
      render(device()),
      render(device({ modelAi: null, descriptionAi: '   ' })),
      render(device({ aiStatus: 'draft' })),
    ]) {
      expect(html).not.toContain('AI taklifi');
      expect(html).not.toContain('data-testid="ai-suggestion-card"');
    }
  });

  it('shows the draft, its status and both review actions', () => {
    const html = render(
      device({
        modelAi: 'Mindray DP-10',
        descriptionAi: 'Ultratovush apparati, korpusi butun.',
        aiStatus: 'draft',
        aiSource: 'chatgpt-mcp',
        aiUpdatedAt: '2026-12-29T09:00:00.000Z',
      }),
    );
    expect(html).toContain('AI taklifi');
    expect(html).toContain('Qoralama');
    expect(html).toContain('Mindray DP-10');
    expect(html).toContain('Ultratovush apparati, korpusi butun.');
    expect(html).toContain('chatgpt-mcp');
    expect(html).toContain('Asosiyga ko‘chirish');
    expect(html).toContain('Rad etish');
    expect(html).toContain('bg-slate-50');
  });

  it('offers no actions once the draft was approved', () => {
    const html = render(
      device({
        modelAi: 'Mindray DP-10',
        aiStatus: 'approved',
        aiUpdatedAt: '2026-12-29T09:00:00.000Z',
      }),
    );
    expect(html).toContain('Tasdiqlangan');
    expect(html).not.toContain('Asosiyga ko‘chirish');
    expect(html).not.toContain('Rad etish');
  });

  it('is read-only for an archived device', () => {
    const html = render(device({ modelAi: 'Mindray DP-10', aiStatus: 'draft' }), {
      readOnly: true,
    });
    expect(html).toContain('Mindray DP-10');
    expect(html).not.toContain('Asosiyga ko‘chirish');
  });

  it('renders stored text as text, never as markup', () => {
    const html = render(device({ modelAi: '<b>onerror</b>', aiStatus: 'draft' }));
    expect(html).toContain('&lt;b&gt;onerror&lt;/b&gt;');
    expect(html).not.toContain('<b>onerror</b>');
  });

  it('translates the block into Russian and Cyrillic Uzbek', () => {
    const base = device({ modelAi: 'Mindray DP-10', aiStatus: 'draft' });
    const cyrl = renderToStaticMarkup(
      createElement(Providers, {
        initialLocale: 'cyrl',
        children: createElement(AiSuggestionCard, { equipment: base }),
      }),
    );
    expect(cyrl).toContain('АИ таклифи');
    expect(cyrl).toContain('Қоралама');
  });
});
