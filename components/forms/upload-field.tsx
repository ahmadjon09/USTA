'use client';
import { useRef, useState } from 'react';
import { ImagePlus, LoaderCircle, X, Upload } from 'lucide-react';
import { uploadImage } from '@/lib/client/images';
import { errorMessage } from '@/lib/client/api';
import { useI18n, useToast } from '../providers';
export function UploadField({
  value,
  onChange,
  kind = 'equipment',
  onBusy,
}: {
  value: { id: string; url: string } | null;
  onChange: (value: { id: string; url: string } | null) => void;
  kind?: 'equipment' | 'receipt';
  onBusy?: (busy: boolean) => void;
}) {
  const { t } = useI18n();
  const toast = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const upload = async (file: File) => {
    setBusy(true);
    onBusy?.(true);
    try {
      if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type))
        throw new Error(t('photoHint'));
      onChange(await uploadImage(file, kind));
    } catch (error) {
      toast(errorMessage(error), true);
    } finally {
      setBusy(false);
      onBusy?.(false);
      if (input.current) input.current.value = '';
    }
  };
  return (
    <div
      className={`upload-field ${value ? 'has-image' : ''}`}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        if (!busy && e.dataTransfer.files[0]) upload(e.dataTransfer.files[0]);
      }}
    >
      <input
        ref={input}
        type="file"
        className="sr-only"
        accept="image/jpeg,image/png,image/webp"
        onChange={(e) => {
          if (e.target.files?.[0]) upload(e.target.files[0]);
        }}
      />
      {value ? (
        <>
          <img src={value.url} alt={t('devicePhoto')} />
          <div>
            <strong>{t(kind === 'receipt' ? 'handoverPhoto' : 'devicePhoto')}</strong>
            <button
              type="button"
              className="text-button"
              disabled={busy}
              onClick={() => input.current?.click()}
            >
              {busy ? t('uploading') : t('replace')}
            </button>
          </div>
          <button
            className="icon-button"
            type="button"
            onClick={() => onChange(null)}
            disabled={busy}
            aria-label={t('remove')}
          >
            <X size={17} />
          </button>
        </>
      ) : (
        <button
          type="button"
          className="upload-placeholder"
          onClick={() => input.current?.click()}
          disabled={busy}
        >
          {busy ? (
            <LoaderCircle size={23} className="spin" />
          ) : (
            <span className="upload-icon">
              <ImagePlus size={22} strokeWidth={1.5} />
            </span>
          )}
          <span>
            <b>{t(busy ? 'uploading' : 'uploadPhoto')}</b>
            <small>{t('photoHint')}</small>
          </span>
          <Upload size={16} className="upload-arrow" />
        </button>
      )}
    </div>
  );
}
