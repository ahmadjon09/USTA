'use client';
import { useState, type FormEvent } from 'react';
import { KeyRound } from 'lucide-react';
import type { User } from '@/lib/types';
import { api, errorMessage } from '@/lib/client/api';
import { useI18n, useToast } from '../providers';
import { Avatar, Button, Field } from '../ui/primitives';
import { PasswordInput } from './password-input';

/** Administrator-only password reset for a worker in the same workspace. */
export function WorkerPasswordForm({
  user,
  onSaved,
  onCancel,
}: {
  user: User;
  onSaved: () => void;
  onCancel: () => void;
}) {
  const { t } = useI18n();
  const toast = useToast();
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError('');
    if (password !== confirmPassword) {
      setError(t('passwordMismatch'));
      return;
    }
    setBusy(true);
    try {
      await api(`/api/workers/${user.id}/password`, {
        method: 'PATCH',
        body: JSON.stringify({ password }),
      });
      toast(t('workerPasswordChanged'));
      onSaved();
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="password-form" onSubmit={submit}>
      <div className="modal-body">
        <div className="confirm-user">
          <Avatar name={user.fullName} url={user.avatarUrl} />
          <strong>{user.fullName}</strong>
        </div>
        <Field label={t('newPassword')} required hint={t('passwordHint')}>
          <PasswordInput
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            autoComplete="new-password"
            required
            minLength={6}
            maxLength={72}
          />
        </Field>
        <Field label={t('confirmPassword')} required>
          <PasswordInput
            value={confirmPassword}
            onChange={(event) => setConfirmPassword(event.target.value)}
            autoComplete="new-password"
            required
            minLength={6}
            maxLength={72}
          />
        </Field>
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
      </div>
      <div className="modal-footer">
        <Button type="button" variant="secondary" onClick={onCancel} disabled={busy}>
          {t('cancel')}
        </Button>
        <Button type="submit" loading={busy}>
          <KeyRound size={15} />
          {t('changeWorkerPassword')}
        </Button>
      </div>
    </form>
  );
}
