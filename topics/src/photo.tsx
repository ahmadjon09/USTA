import { useState } from 'react';
import { Maximize2, Stethoscope } from 'lucide-react';
import type { Copy } from './copy';
import { photoSource } from './hosts';
import { useImageViewer, type ViewerPhoto } from './image-viewer';

function demoPhoto(name: string) {
  if (/^Mindray DP-10/i.test(name)) return 'ultrasound';
  if (/^(?:Cardioline ECG|GE MAC)/i.test(name)) return 'ecg';
  if (/^Philips IntelliVue/i.test(name)) return 'monitor';
  if (/^(?:Siemens Multix|Canon RadPRO)/i.test(name)) return 'xray';
  return null;
}

export function makePhoto(
  url: string | null | undefined,
  label: string,
  sample = false,
): ViewerPhoto | null {
  const source = url && photoSource(url);
  return source ? { ...source, label, sample } : null;
}

export function DevicePhoto({
  url,
  name,
  demo,
  t,
  eager,
}: {
  url: string | null;
  name: string;
  demo: boolean;
  t: Copy;
  eager?: boolean;
}) {
  const sample = demo && !url ? demoPhoto(name) : null;
  const image = makePhoto(
    url || (sample ? `/topics/demo/${sample}.webp` : null),
    sample ? `${t('referencePhoto')}: ${name}` : name,
    !!sample,
  );
  return image ? (
    <PhotoThumb photos={[image]} t={t} eager={eager} />
  ) : (
    <span className="device-photo">
      <PhotoFallback t={t} />
    </span>
  );
}

function PhotoFallback({ t }: { t: Copy }) {
  return (
    <span className="photo-fallback" title={t('noPhoto')}>
      <Stethoscope size={29} strokeWidth={1.5} aria-hidden="true" />
      <span className="sr-only">{t('noPhoto')}</span>
    </span>
  );
}

export function PhotoThumb({
  photos,
  index = 0,
  t,
  eager = false,
}: {
  photos: ViewerPhoto[];
  index?: number;
  t: Copy;
  eager?: boolean;
}) {
  const open = useImageViewer();
  const [failed, setFailed] = useState<string>();
  const image = photos[index];
  if (!image) return null;
  return (
    <button
      type="button"
      className="device-photo photo-trigger"
      aria-label={`${t('viewPhoto')}: ${image.label}`}
      onClick={(event) => open(photos, index, event.currentTarget)}
    >
      {image.src !== failed ? (
        <img
          src={image.src}
          alt={image.label}
          crossOrigin={image.crossOrigin}
          loading={eager ? 'eager' : 'lazy'}
          decoding="async"
          referrerPolicy="no-referrer"
          onError={() => setFailed(image.src)}
        />
      ) : (
        <PhotoFallback t={t} />
      )}
      {image.sample && (
        <span className="sample-photo" aria-hidden="true">
          {t('referencePhoto')}
        </span>
      )}
      <span className="photo-expand" aria-hidden="true">
        <Maximize2 size={13} />
      </span>
    </button>
  );
}
