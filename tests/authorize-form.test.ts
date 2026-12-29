import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Providers } from '@/components/providers';
import { AuthorizeForm } from '@/app/authorize/authorize-form';

/**
 * The MCP consent form must reuse the login page's controls. Rendering it through
 * the real providers (locale, toasts) catches the regression this test exists
 * for: a plain `<input type="tel">` that submitted an unnormalised number, so a
 * correct password was reported as wrong.
 */

const hidden = {
  client_id: 'mcp_abcdefghijk',
  redirect_uri: 'https://chatgpt.com/connector_platform_oauth_redirect',
  response_type: 'code',
  code_challenge: 'D'.repeat(43),
  code_challenge_method: 'S256',
  state: 'st-1',
  scope: 'mcp:read mcp:write',
  resource: 'https://xolt.uz/mcp',
};

const render = (props: Partial<Parameters<typeof AuthorizeForm>[0]> = {}) =>
  renderToStaticMarkup(
    createElement(Providers, {
      initialLocale: 'latn',
      children: createElement(AuthorizeForm, {
        hidden,
        allowLabel: 'Ruxsat berish',
        denyLabel: 'Bekor qilish',
        ...props,
      }),
    }),
  );

describe('MCP consent form', () => {
  it('uses the same phone control as the login page', () => {
    const html = render();
    expect(html).toContain('phone-field');
    expect(html).toContain('PhoneInput');
    expect(html).toContain('Telefon raqami');
    // The visible control is not the field the server reads, so a formatted
    // number cannot be submitted twice: `phone` holds the E.164 value that the
    // controlled component produced.
    expect(html).toMatch(/<input type="tel"[^>]*name="phone_display"/);
    expect(html).toContain('name="phone" value=""');
  });

  it('offers the password visibility toggle with an accessible label', () => {
    const html = render();
    expect(html).toContain('login-password');
    expect(html).toContain('type="password"');
    expect(html).toContain('aria-label="Parolni ko‘rsatish"');
    expect(html).toContain('aria-pressed="false"');
    // The toggle must not submit the form.
    expect(html).toMatch(/<button[^>]*type="button"[^>]*aria-label="Parolni ko‘rsatish"/);
  });

  it('posts the OAuth request back to the consent handler', () => {
    const html = render();
    expect(html).toContain('method="post"');
    expect(html).toContain('action="/authorize/consent"');
    for (const [name, value] of Object.entries(hidden))
      expect(html).toContain(`name="${name}" value="${value}"`);
    expect(html).toMatch(/<button[^>]*value="allow"[^>]*name="decision"/);
    expect(html).toMatch(/<button[^>]*value="deny"[^>]*name="decision"/);
    expect(html).toContain('Ruxsat berish');
    expect(html).toContain('Bekor qilish');
  });

  it('drops empty request parameters instead of submitting blanks', () => {
    const html = render({ hidden: { client_id: 'mcp_abc', state: '', scope: '' } });
    expect(html).toContain('name="client_id"');
    expect(html).not.toContain('name="state"');
    expect(html).not.toContain('name="scope"');
  });
});
