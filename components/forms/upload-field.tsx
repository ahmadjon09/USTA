'use client';
import { useRef, useState } from 'react';
import { ImagePlus, LoaderCircle, X, Upload, AlertCircle } from 'lucide-react';
import { uploadImage } from '@/lib/client/images';
import { errorMessage } from '@/lib/client/api';
import { useI18n, useImageViewer, useToast } from '../providers';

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
  const viewImage = useImageViewer();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // A stored URL can become unreachable (deleted file, expired host). Show the
  // placeholder with an explanation instead of a broken-image icon.
  const [broken, setBroken] = useState(false);
  const upload = async (file: File) => {
    setBusy(true);
    setError('');
    onBusy?.(true);
    try {
      // The file is validated by decoding it, not by `file.type`: Android and
      // iOS often report HEIC or an empty type for perfectly valid photos.
      setBroken(false);
      onChange(await uploadImage(file, kind));
    } catch (caught) {
      const message = errorMessage(caught);
      setError(message);
      toast(message, true);
    } finally {
      setBusy(false);
      onBusy?.(false);
      if (input.current) input.current.value = '';
    }
  };
  return (
    <div>
      <div
        className={`upload-field ${value ? 'has-image' : ''} ${error ? 'upload-field-error' : ''}`}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          if (!busy && e.dataTransfer.files[0]) upload(e.dataTransfer.files[0]);
        }}
        aria-busy={busy}
      >
        <input
          ref={input}
          type="file"
          className="sr-only"
          accept="image/*,.heic,.heif"
          onChange={(e) => {
            if (e.target.files?.[0]) upload(e.target.files[0]);
          }}
        />
        {value && !broken ? (
          <>
            <img
              src={value.url}
              alt={t('devicePhoto')}
              title={t('viewPhoto')}
              onError={() => setBroken(true)}
              onClick={() =>
                viewImage(value.url, t(kind === 'receipt' ? 'handoverPhoto' : 'devicePhoto'))
              }
            />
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
      {error && (
        <p className="upload-error" role="alert">
          <AlertCircle size={13} />
          {error}
        </p>
      )}
    </div>
  );
}
