'use client';
import { useState } from 'react';
import { Eye, EyeOff, KeyRound, LoaderCircle } from 'lucide-react';
import { useI18n } from '@/components/providers';
import { PhoneField } from '@/components/forms/phone-field';

const SUBMIT_ERROR = 'Ulanishni yakunlab bo‘lmadi. Internetni tekshirib, qayta urinib ko‘ring.';

/**
 * Sign-in form of the MCP consent page.
 *
 * It is the same phone control as the app login (`PhoneField`) and the same
 * password field with the show/hide button, so a number pasted or typed with
 * spaces, a local format or the country code resolves to one E.164 value. That
 * matters: the account lookup on the server compares the stored E.164 number, so
 * an unnormalised `90 123 45 67` would look like a wrong password.
 *
 * Submission is a `fetch` POST, not a native form submit, and the browser then
 * navigates to the URL the route returns. Reason: the app CSP is
 * `form-action 'self'`, and Chrome applies it to the redirect chain of a form
 * submission too - a 303 from the consent route to the connector
 * (`https://chatgpt.com/...`) was refused with “Sending form data to
 * 'https://xolt.uz/authorize/consent' violates … form-action 'self'”. A fetch is
 * governed by `connect-src 'self'` and a navigation by nothing, so the grant now
 * completes. The `<form>` attributes stay for a browser without JavaScript: it
 * posts natively and the route answers with a self-navigating page.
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
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const submitter = (event.nativeEvent as SubmitEvent).submitter as HTMLElement | null;
    const decision = submitter?.getAttribute('value') === 'deny' ? 'deny' : 'allow';
    setError('');
    setPending(true);
    try {
      const body = new FormData(form);
      body.set('decision', decision);
      // The visible input is `phone_display`; keep the normalised E.164 copy
      // authoritative, exactly like a hydrated native submit would send it.
      body.set('phone', phone);
      const response = await fetch('/authorize/consent', {
        method: 'POST',
        headers: { accept: 'application/json' },
        body,
        credentials: 'omit',
        cache: 'no-store',
        redirect: 'error',
      });
      const payload = (await response.json().catch(() => null)) as {
        redirect?: unknown;
        error?: { message?: unknown };
      } | null;
      const target = typeof payload?.redirect === 'string' ? payload.redirect : '';
      if (target) {
        window.location.assign(target);
        return;
      }
      const message =
        typeof payload?.error?.message === 'string' ? payload.error.message : SUBMIT_ERROR;
      setError(message);
    } catch {
      setError(SUBMIT_ERROR);
    } finally {
      setPending(false);
    }
  }

  return (
    <form
      method="post"
      action="/authorize/consent"
      onSubmit={submit}
      className="mt-5 space-y-4"
      aria-busy={pending}
    >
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

      {error && (
        <p
          role="alert"
          className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700"
        >
          {error}
        </p>
      )}

      <div className="flex flex-col gap-2 pt-1 sm:flex-row-reverse">
        <button
          type="submit"
          name="decision"
          value="allow"
          disabled={pending}
          className="inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 text-sm font-semibold text-white transition hover:bg-slate-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-900 disabled:opacity-70"
        >
          {pending ? (
            <LoaderCircle size={16} className="animate-spin" aria-hidden="true" />
          ) : (
            <KeyRound size={16} aria-hidden="true" />
          )}
          {allowLabel}
        </button>
        <button
          type="submit"
          name="decision"
          value="deny"
          disabled={pending}
          className="inline-flex min-h-11 flex-1 items-center justify-center rounded-lg border border-slate-300 bg-white px-4 text-sm font-medium text-slate-700 transition hover:bg-slate-50 disabled:opacity-70"
        >
          {denyLabel}
        </button>
      </div>
    </form>
  );
}
