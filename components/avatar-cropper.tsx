'use client';
import { useRef } from 'react';
import Cropper, { type ReactCropperElement } from 'react-cropper';
import 'cropperjs/dist/cropper.css';
import { useI18n } from './providers';
import { Button } from './ui/primitives';
export default function AvatarCropper({
  source,
  onCrop,
  onCancel,
}: {
  source: string;
  onCrop: (blob: Blob) => void;
  onCancel: () => void;
}) {
  const ref = useRef<ReactCropperElement>(null),
    { t } = useI18n();
  return (
    <div className="avatar-crop-area">
      <Cropper
        ref={ref}
        src={source}
        style={{ height: 245, width: '100%' }}
        aspectRatio={1}
        viewMode={1}
        guides={false}
        background={false}
        responsive
        autoCropArea={0.9}
        checkOrientation={false}
      />
      <div className="avatar-crop-controls">
        <Button type="button" variant="secondary" onClick={onCancel}>
          {t('cancel')}
        </Button>
        <Button
          type="button"
          onClick={() =>
            ref.current?.cropper
              .getCroppedCanvas({ width: 512, height: 512, fillColor: '#fff' })
              .toBlob((blob) => blob && onCrop(blob), 'image/jpeg', 0.85)
          }
        >
          {t('usePhoto')}
        </Button>
      </div>
    </div>
  );
}
