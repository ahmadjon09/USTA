'use client';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import dynamic from 'next/dynamic';
import { Camera, KeyRound, ShieldCheck } from 'lucide-react';
import type { User } from '@/lib/types';
import { api, errorMessage } from '@/lib/client/api';
import { uploadImage } from '@/lib/client/images';
import { IMAGE_ACCEPT, previewableImage } from '@/lib/client/image-prepare';
import { useI18n, useToast } from '../providers';
import { Avatar, Button, Field } from '../ui/primitives';
import { isValidPhoneNumber, PhoneField } from './phone-field';
const AvatarCropper = dynamic(() => import('../avatar-cropper'), { ssr: false });
export function ProfileForm({
  user,
  onSaved,
  onCancel,
  onChangePassword,
}: {
  user: User;
  onSaved: () => void;
  onCancel: () => void;
  onChangePassword?: () => void;
}) {
  const { t } = useI18n(),
    toast = useToast(),
    input = useRef<HTMLInputElement>(null);
  const [fullName, setFullName] = useState(user.fullName),
    [phone, setPhone] = useState(user.phone),
    [cropSource, setCropSource] = useState(''),
    [photo, setPhoto] = useState<{ id: string; url: string } | null>(null),
    [busy, setBusy] = useState(false),
    [uploading, setUploading] = useState(false),
    [error, setError] = useState('');
  useEffect(
    () => () => {
      if (cropSource) URL.revokeObjectURL(cropSource);
    },
    [cropSource],
  );
  const cropped = async (blob: Blob) => {
    setUploading(true);
    setCropSource('');
    try {
      setPhoto(await uploadImage(blob, 'avatar'));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setUploading(false);
    }
  };
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!isValidPhoneNumber(phone)) {
      setError(t('invalidPhone'));
      return;
    }
    setBusy(true);
    setError('');
    try {
      await api('/api/me', {
        method: 'PATCH',
        body: JSON.stringify({ fullName, phone, ...(photo ? { avatarId: photo.id } : {}) }),
      });
      toast(t('updated'));
      onSaved();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <form className="modal-form" onSubmit={submit}>
      <div className="modal-body">
        <div className="profile-photo-row">
          <Avatar name={fullName} url={photo?.url ?? user.avatarUrl} size="xl" />
          <div>
            <button
              type="button"
              className="text-button"
              disabled={uploading}
              onClick={() => input.current?.click()}
            >
              <Camera size={13} style={{ display: 'inline', marginRight: 5 }} />
              {t(uploading ? 'uploading' : 'changeAvatar')}
            </button>
            <p>{t('avatarHint')}</p>
          </div>
          <input
            ref={input}
            className="sr-only"
            type="file"
            accept={IMAGE_ACCEPT}
            onChange={async (e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (!file) return;
              setError('');
              try {
                // Decoding first (HEIC/TIFF included) catches unreadable files with a
                // clear message instead of an empty cropper.
                const preview = await previewableImage(file);
                setCropSource(URL.createObjectURL(preview));
              } catch (caught) {
                setError(errorMessage(caught));
              }
            }}
          />
        </div>
        {cropSource && (
          <AvatarCropper source={cropSource} onCrop={cropped} onCancel={() => setCropSource('')} />
        )}
        <div className="profile-fields">
          <Field label={t('fullName')} required>
            <input
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              autoComplete="name"
              required
              minLength={2}
              maxLength={120}
            />
          </Field>
          <Field label={t('phone')} required>
            <PhoneField value={phone} onChange={setPhone} required />
          </Field>
        </div>
        <p className="form-note">
          <ShieldCheck size={14} />
          {t('sessionHint')}
        </p>
        {onChangePassword && (
          <button
            type="button"
            className="text-button password-shortcut"
            onClick={onChangePassword}
          >
            <KeyRound size={13} />
            {t('changePassword')}
          </button>
        )}
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
      </div>
      <div className="modal-footer">
        <Button type="button" variant="secondary" onClick={onCancel}>
          {t('cancel')}
        </Button>
        <Button type="submit" loading={busy} disabled={uploading || !!cropSource}>
          {t('save')}
        </Button>
      </div>
    </form>
  );
}
