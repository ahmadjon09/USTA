'use client';
import { useState, type FormEvent } from 'react';
import { KeyRound, ShieldCheck } from 'lucide-react';
import { api, errorMessage } from '@/lib/client/api';
import { useI18n, useToast } from '../providers';
import { Button, Field } from '../ui/primitives';
import { PasswordInput } from './password-input';

/**
 * Self-service password change for every signed-in user (administrators and
 * workers). The current password is re-verified on the server, the new password
 * is PBKDF2-hashed there, and all other sessions are revoked.
 */
export function PasswordForm({ onDone }: { onDone?: () => void }) {
  const { t } = useI18n(),
    toast = useToast();
  const [currentPassword, setCurrentPassword] = useState(''),
    [newPassword, setNewPassword] = useState(''),
    [confirmPassword, setConfirmPassword] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError('');
    if (newPassword !== confirmPassword) {
      setError(t('passwordMismatch'));
      return;
    }
    if (newPassword === currentPassword) {
      setError(t('passwordSame'));
      return;
    }
    setBusy(true);
    try {
      await api('/api/me/password', {
        method: 'POST',
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      toast(t('passwordChanged'));
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      onDone?.();
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  };
  return (
    <form className="password-form" onSubmit={submit}>
      <Field label={t('currentPassword')} required>
        <PasswordInput
          value={currentPassword}
          onChange={(event) => setCurrentPassword(event.target.value)}
          autoComplete="current-password"
          required
          maxLength={128}
        />
      </Field>
      <Field label={t('newPassword')} required hint={t('passwordHint')}>
        <PasswordInput
          value={newPassword}
          onChange={(event) => setNewPassword(event.target.value)}
          autoComplete="new-password"
          required
          minLength={6}
          maxLength={72}
        />
      </Field>
      <Field label={t('confirmPassword')} required error={error || undefined}>
        <PasswordInput
          value={confirmPassword}
          onChange={(event) => setConfirmPassword(event.target.value)}
          autoComplete="new-password"
          required
          minLength={6}
          maxLength={72}
        />
      </Field>
      <p className="form-note">
        <ShieldCheck size={14} />
        {t('passwordLoginHint')}
      </p>
      <div className="password-form-actions">
        <Button type="submit" loading={busy}>
          <KeyRound size={15} />
          {t('changePassword')}
        </Button>
      </div>
    </form>
  );
}
