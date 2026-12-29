'use client';
import { useState } from 'react';
import { Eye, EyeOff, KeyRound } from 'lucide-react';
import { useI18n } from '@/components/providers';
import { PhoneField } from '@/components/forms/phone-field';

/**
 * Sign-in form of the MCP consent page.
 *
 * It is the same phone control as the app login (`PhoneField`) and the same
 * password field with the show/hide button, so a number pasted or typed with
 * spaces, a local format or the country code resolves to one E.164 value. That
 * matters: the account lookup on the server compares the stored E.164 number, so
 * an unnormalised `90 123 45 67` would look like a wrong password.
 *
 * The form is a plain POST to `/authorize/consent` - a connector code must never
 * be minted by a fetch that could carry the browser session cookie, and native
 * submission also works before (or without) hydration. The visible phone input
 * is `phone_display`; `phone` is the normalised hidden value, and the server
 * falls back to normalising the display value when JavaScript is unavailable.
 */
export function AuthorizeForm({
  hidden,
  allowLabel,
  denyLabel,
}: {
  /** OAuth request parameters echoed back to the consent handler. */
  hidden: Record<string, string>;
  allowLabel: string;
  denyLabel: string;
}) {
  const { t } = useI18n();
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [visible, setVisible] = useState(false);

  return (
    <form method="post" action="/authorize/consent" className="mt-5 space-y-4">
      {Object.entries(hidden)
        .filter(([, value]) => value !== '')
        .map(([name, value]) => (
          <input key={name} type="hidden" name={name} value={value} />
        ))}
      <input type="hidden" name="phone" value={phone} />

      <div>
        <label htmlFor="oauth-phone" className="mb-1 block text-sm font-medium text-slate-700">
          {t('phone')}
        </label>
        <PhoneField
          id="oauth-phone"
          name="phone_display"
          value={phone}
          onChange={setPhone}
          autoComplete="username"
          autoFocus
          required
        />
      </div>

      <div>
        <label htmlFor="oauth-password" className="mb-1 block text-sm font-medium text-slate-700">
          {t('password')}
        </label>
        <span className="login-password">
          <input
            id="oauth-password"
            name="password"
            type={visible ? 'text' : 'password'}
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            placeholder="••••••••••"
            autoComplete="current-password"
            maxLength={128}
            required
            className="w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 outline-none transition focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10"
          />
          <button
            type="button"
            className="icon-button"
            onClick={() => setVisible((value) => !value)}
            aria-label={visible ? t('hidePassword') : t('showPassword')}
            aria-pressed={visible}
            title={visible ? t('hidePassword') : t('showPassword')}
          >
            {visible ? <EyeOff size={16} /> : <Eye size={16} />}
          </button>
        </span>
      </div>

      <div className="flex flex-col gap-2 pt-1 sm:flex-row-reverse">
        <button
          type="submit"
          name="decision"
          value="allow"
          className="inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 text-sm font-semibold text-white transition hover:bg-slate-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-900"
        >
          <KeyRound size={16} aria-hidden="true" />
          {allowLabel}
        </button>
        <button
          type="submit"
          name="decision"
          value="deny"
          className="inline-flex min-h-11 flex-1 items-center justify-center rounded-lg border border-slate-300 bg-white px-4 text-sm font-medium text-slate-700 transition hover:bg-slate-50"
        >
          {denyLabel}
        </button>
      </div>
    </form>
  );
}
