'use client';
import { useEffect, useState, type FormEvent } from 'react';
import { useSearchParams } from 'next/navigation';
import { Eye, EyeOff, Globe2, ChevronDown, ArrowRight, ShieldCheck, Check } from 'lucide-react';
import { api, errorMessage } from '@/lib/client/api';
import { announceSessionChange } from '@/lib/client/session-sync';
import { safeLoginDestination } from '@/lib/return-to';
import { useI18n } from '@/components/providers';
import { Brand, Button, Field, DeviceArtwork, StatusBadge, Input } from '@/components/ui/primitives';
import { PhoneField } from '@/components/forms/phone-field';
import { LanguageSelect } from '@/components/ui/language-select';
import { ThemeSwitch } from '@/components/ui/theme-switch';
export default function LoginForm({ demo }: { demo: boolean }) {
  const { t, locale } = useI18n(),
    params = useSearchParams();
  const [phone, setPhone] = useState(''),
    [password, setPassword] = useState(''),
    [visible, setVisible] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const [interactive, setInteractive] = useState(false);
  // SSR renders the form before the handlers are attached. Do not lose a
  // fast click on the demo shortcut or a submit while the page hydrates.
  useEffect(() => setInteractive(true), []);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!interactive || busy) return;
    setBusy(true);
    setError('');
    try {
      await api('/api/auth/login', { method: 'POST', body: JSON.stringify({ phone, password }) });
      announceSessionChange();
      window.location.replace(safeLoginDestination(params.get('next')));
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  };
  return (
    <div className="login-layout">
      <section className="login-story">
        <Brand />
        <div className="login-story-content">
          <h1>{t('loginTagline')}</h1>
          <p>{t('loginDescription')}</p>
          <div className="login-illustration">
            <div className="login-illustration-top">
              <DeviceArtwork kind="monitor" />
              <span>
                <strong>Mindray DP-10 UTT apparati</strong>
                <small>#000036 · UXA341</small>
              </span>
              <span style={{ marginLeft: 'auto' }}>
                <StatusBadge status="ready" />
              </span>
            </div>
            <div className="login-illustration-line" />
            <div className="login-illustration-bottom">
              <span>{t('repairedCheck')}</span>
              <Check size={14} />
            </div>
          </div>
        </div>
        <span className="login-story-footer">© {new Date().getFullYear()} Ustaxona</span>
      </section>
      <main className="login-form-side">
        <div className="login-tools">
          <LanguageSelect variant="login" className="login-language" />
          <ThemeSwitch />
        </div>
        <div className="login-form-wrap">
          <Brand />
          <h2>{t('loginTitle')}</h2>
          <p>{t('loginSubtitle')}</p>
          <form className="login-form" onSubmit={submit}>
            <Field label={t('phone')} required>
              <PhoneField
                value={phone}
                onChange={setPhone}
                required
                autoComplete="username"
                autoFocus
              />
            </Field>
            <Field label={t('password')} required>
              <span className="login-password">
                <Input
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  type={visible ? 'text' : 'password'}
                  placeholder="••••••••••"
                  required
                  autoComplete="current-password"
                  maxLength={128}
                />
                <button
                  type="button"
                  className="icon-button"
                  onClick={() => setVisible(!visible)}
                  aria-label={t(visible ? 'hidePassword' : 'showPassword')}
                  aria-pressed={visible}
                  title={t(visible ? 'hidePassword' : 'showPassword')}
                >
                  {visible ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </span>
            </Field>
            <p className="login-remember">
              <ShieldCheck size={13} />
              {t('remember')}
            </p>
            <Button type="submit" disabled={!interactive} loading={busy}>
              {t('login')}
              <ArrowRight size={16} />
            </Button>
            {error && (
              <p className="form-error" role="alert">
                {error}
              </p>
            )}
          </form>
          {demo && (
            <>
              <div className="demo-credentials">
                <strong>{t('demoCredentials')}</strong>
                <button
                  type="button"
                  disabled={!interactive}
                  onClick={() => {
                    setPhone('+998901234567');
                    setPassword('XoltDemo2026!');
                  }}
                >
                  <span>
                    +998 90 123 45 67
                    <br />
                    XoltDemo2026!
                  </span>
                  <ArrowRight size={14} />
                </button>
              </div>
              <p className="demo-disclaimer">{t('demoDataNote')}</p>
            </>
          )}
        </div>
      </main>
    </div>
  );
}
