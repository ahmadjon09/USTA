import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { AiMarkdown } from '@/components/voice/ai-markdown';

describe('assistant markdown', () => {
  it('renders safe formatting and never renders raw HTML', () => {
    const html = renderToStaticMarkup(
      createElement(AiMarkdown, {
        text: '**Natija:** 3 ta qurilma\n\n- Mindray\n- EKG\n\n<script>alert(1)</script>',
      }),
    );
    expect(html).toContain('<strong>Natija:</strong>');
    expect(html).toContain('<li>Mindray</li>');
    expect(html).not.toContain('<script>');
  });
});
