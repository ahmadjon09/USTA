'use client';
import { useRef, useState, type MouseEvent } from 'react';
import { ImagePlus, LoaderCircle, X, Upload, AlertCircle } from 'lucide-react';
import { uploadImage } from '@/lib/client/images';
import { IMAGE_ACCEPT } from '@/lib/client/image-prepare';
import { errorMessage } from '@/lib/client/api';
import type { EquipmentImage } from '@/lib/types';
import { useI18n, useImageViewer, useToast } from '../providers';

export function UploadField({
  value,
  onChange,
  kind = 'equipment',
  onBusy,
  max = 10,
}: {
  value: EquipmentImage[];
  onChange: (value: EquipmentImage[]) => void;
  kind?: 'equipment' | 'receipt';
  onBusy?: (busy: boolean) => void;
  max?: number;
}) {
  const { t } = useI18n();
  const toast = useToast();
  const viewImage = useImageViewer();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [broken, setBroken] = useState<Set<string>>(new Set());
  const label = t(kind === 'receipt' ? 'handoverPhoto' : 'devicePhoto');

  const openPicker = (event: MouseEvent<HTMLButtonElement>) => {
    // UploadField sits inside a form label. Prevent the label's default click
    // activation so viewing/removing a photo can never open the file picker.
    event.preventDefault();
    event.stopPropagation();
    input.current?.click();
  };
  const upload = async (files: File[]) => {
    if (busy || !files.length) return;
    if (value.length + files.length > max) {
      setError(t('photoLimit'));
      if (input.current) input.current.value = '';
      return;
    }
    setBusy(true);
    setError('');
    onBusy?.(true);
    const uploaded: EquipmentImage[] = [];
    let firstError = '';
    try {
      // Sequential uploads keep memory usage predictable on phones while the
      // browser decodes/compresses several large camera photos.
      for (const file of files) {
        try {
          // Validation is based on decoded bytes, not file.type: Android/iOS
          // can report HEIC or an empty MIME type for a perfectly valid photo.
          uploaded.push(await uploadImage(file, kind));
        } catch (caught) {
          const message = errorMessage(caught);
          firstError ||= message;
          toast(message, true);
        }
      }
      if (uploaded.length) onChange([...value, ...uploaded]);
      if (firstError) setError(firstError);
    } finally {
      setBusy(false);
      onBusy?.(false);
      if (input.current) input.current.value = '';
    }
  };
  return (
    <div>
      <div
        className={`upload-field ${value.length ? 'has-images' : ''} ${error ? 'upload-field-error' : ''}`}
        onDragOver={(event) => event.preventDefault()}
        onDrop={(event) => {
          event.preventDefault();
          event.stopPropagation();
          upload(Array.from(event.dataTransfer.files));
        }}
        aria-busy={busy}
      >
        <input
          ref={input}
          type="file"
          className="sr-only"
          accept={IMAGE_ACCEPT}
          multiple
          onClick={(event) => event.stopPropagation()}
          onChange={(event) => upload(Array.from(event.target.files ?? []))}
        />
        {value.length ? (
          <div className="upload-preview-grid">
            {value.map((image, index) => (
              <div className="upload-preview" key={image.id}>
                <button
                  type="button"
                  className="upload-preview-view"
                  aria-label={`${t('viewPhoto')}: ${label} ${index + 1}`}
                  title={t('viewPhoto')}
                  onClick={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    viewImage(image.url, `${label} · ${index + 1}/${value.length}`);
                  }}
                >
                  {broken.has(image.id) ? (
                    <span className="upload-preview-broken">
                      <AlertCircle size={19} />
                    </span>
                  ) : (
                    <img
                      src={image.url}
                      alt={`${label} ${index + 1}`}
                      loading="lazy"
                      decoding="async"
                      onError={() => setBroken((current) => new Set(current).add(image.id))}
                    />
                  )}
                </button>
                <button
                  className="icon-button upload-preview-remove"
                  type="button"
                  onClick={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    onChange(value.filter((item) => item.id !== image.id));
                  }}
                  disabled={busy}
                  aria-label={`${t('remove')}: ${label} ${index + 1}`}
                >
                  <X size={14} />
                </button>
              </div>
            ))}
            {value.length < max && (
              <button
                type="button"
                className="upload-add-more"
                onClick={openPicker}
                disabled={busy}
              >
                {busy ? <LoaderCircle size={21} className="spin" /> : <ImagePlus size={21} />}
                <span>{t(busy ? 'uploading' : 'addPhotos')}</span>
                <small>
                  {value.length}/{max}
                </small>
              </button>
            )}
          </div>
        ) : (
          <button type="button" className="upload-placeholder" onClick={openPicker} disabled={busy}>
            {busy ? (
              <LoaderCircle size={23} className="spin" />
            ) : (
              <span className="upload-icon">
                <ImagePlus size={22} strokeWidth={1.5} />
              </span>
            )}
            <span>
              <b>{t(busy ? 'uploading' : 'uploadPhotos')}</b>
              <small>{t('photosHint')}</small>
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
