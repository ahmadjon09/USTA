'use client';
import { useState, type InputHTMLAttributes } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { useI18n } from '../providers';
import { Input } from '../ui/primitives';

/** Password input with an independent, accessible show/hide control. */
export function PasswordInput(
  props: Omit<InputHTMLAttributes<HTMLInputElement>, 'type'>,
) {
  const [visible, setVisible] = useState(false);
  const { t } = useI18n();
  return (
    <span className="password-input">
      <Input {...props} type={visible ? 'text' : 'password'} />
      <button
        type="button"
        className="icon-button"
        onClick={() => setVisible((current) => !current)}
        aria-label={t(visible ? 'hidePassword' : 'showPassword')}
        aria-pressed={visible}
        title={t(visible ? 'hidePassword' : 'showPassword')}
      >
        {visible ? <EyeOff size={16} aria-hidden="true" /> : <Eye size={16} aria-hidden="true" />}
      </button>
    </span>
  );
}
