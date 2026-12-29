'use client';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { QrCode, Camera, Search, Square } from 'lucide-react';
import { api, errorMessage } from '@/lib/client/api';
import { useI18n } from '../providers';
import { Button, Field, Input } from '../ui/primitives';
interface BarcodeDetectorType {
  detect: (source: HTMLVideoElement) => Promise<{ rawValue: string }[]>;
}
export function QRScanner({ onFound }: { onFound: (id: string, archived?: boolean) => void }) {
  const { t } = useI18n();
  const video = useRef<HTMLVideoElement>(null),
    stream = useRef<MediaStream | null>(null),
    stopped = useRef(false),
    scanTimer = useRef<ReturnType<typeof setTimeout> | null>(null),
    zxing = useRef<{ stop: () => void } | null>(null),
    // Last scanned value whose resolve failed: the camera keeps seeing the
    // same code many times per second, and re-resolving it would spam the
    // API (and previously the failure was swallowed without any feedback).
    failedCode = useRef('');
  const [camera, setCamera] = useState(false),
    [starting, setStarting] = useState(false),
    [code, setCode] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const stop = () => {
    stopped.current = true;
    stream.current?.getTracks().forEach((t) => t.stop());
    stream.current = null;
    zxing.current?.stop();
    zxing.current = null;
    if (scanTimer.current) clearTimeout(scanTimer.current);
    setCamera(false);
  };
  useEffect(
    () => () => {
      stopped.current = true;
      stream.current?.getTracks().forEach((t) => t.stop());
      zxing.current?.stop();
      if (scanTimer.current) clearTimeout(scanTimer.current);
    },
    [],
  );
  const resolve = async (value: string) => {
    let raw = value.trim();
    try {
      const url = new URL(raw);
      const match = url.pathname.match(/^\/q\/([a-zA-Z0-9_-]{32})$/);
      if (!match) throw new Error(t('invalidQr'));
      raw = match[1];
    } catch (e) {
      if (raw.includes('://')) throw e;
    }
    const result = await api<{ id: string; archived?: boolean }>(
      '/api/qr/resolve?code=' + encodeURIComponent(raw),
    );
    stop();
    onFound(result.id, result.archived);
  };
  const start = async () => {
    setError('');
    setStarting(true);
    stopped.current = false;
    failedCode.current = '';
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error(t('cameraNotSupported'));
      const Detector = (
        window as unknown as {
          BarcodeDetector?: new (options: { formats: string[] }) => BarcodeDetectorType;
        }
      ).BarcodeDetector;
      if (Detector) {
        const media = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: 'environment' },
            width: { ideal: 720 },
            height: { ideal: 720 },
          },
          audio: false,
        });
        if (stopped.current) {
          media.getTracks().forEach((t) => t.stop());
          return;
        }
        stream.current = media;
        if (!video.current) throw new Error(t('cameraNotSupported'));
        video.current.srcObject = media;
        await video.current.play();
        setCamera(true);
        const detector = new Detector({ formats: ['qr_code'] });
        const scan = async () => {
          if (stopped.current || !video.current) return;
          let value = '';
          try {
            const codes = await detector.detect(video.current);
            value = codes[0]?.rawValue ?? '';
          } catch {
            /* frame not decodable yet - try the next one */
          }
          if (stopped.current) return;
          if (!value) failedCode.current = '';
          else if (value !== failedCode.current) {
            try {
              await resolve(value);
              return;
            } catch (e) {
              // The old loop swallowed resolve errors in the same catch as
              // detect errors, so scanning a code appeared to do nothing:
              // no error, no result, endless "scanning". Show the error,
              // then keep scanning - a different code can still succeed.
              failedCode.current = value;
              setError(errorMessage(e));
            }
          }
          if (!stopped.current) scanTimer.current = setTimeout(scan, 350);
        };
        scan();
      } else {
        const { BrowserQRCodeReader } = await import('@zxing/browser');
        if (stopped.current) return;
        const reader = new BrowserQRCodeReader();
        const controls = await reader.decodeFromConstraints(
          { video: { facingMode: { ideal: 'environment' }, width: { ideal: 640 } } },
          video.current!,
          async (result) => {
            if (result && !stopped.current) {
              const value = result.getText();
              if (value === failedCode.current) return;
              stopped.current = true;
              try {
                await resolve(value);
              } catch (e) {
                failedCode.current = value;
                setError(errorMessage(e));
                stopped.current = false;
              }
            }
          },
        );
        if (stopped.current) {
          controls.stop();
          return;
        }
        zxing.current = controls;
        setCamera(true);
      }
    } catch (e) {
      stop();
      setError((e as Error).name === 'NotAllowedError' ? t('cameraDenied') : errorMessage(e));
    } finally {
      setStarting(false);
    }
  };
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await resolve(code);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="modal-body">
      <div className="scanner-camera">
        <video
          ref={video}
          playsInline
          muted
          style={{ visibility: camera ? 'visible' : 'hidden' }}
        />
        {camera ? (
          <>
            <div className="scanner-frame">
              <div className="scanner-line" />
            </div>
            <span className="scan-status">{t('scanning')}</span>
          </>
        ) : (
          <div className="scanner-idle">
            <QrCode size={64} strokeWidth={1} />
            <p>{t('scannerSubtitle')}</p>
          </div>
        )}
      </div>
      <div className="scanner-controls">
        <Button
          variant={camera ? 'secondary' : 'primary'}
          loading={starting}
          onClick={camera ? stop : start}
        >
          {camera ? <Square size={14} /> : <Camera size={16} />}{' '}
          {t(camera ? 'stopCamera' : starting ? 'cameraStarting' : 'startCamera')}
        </Button>
      </div>
      <div className="or-divider">
        <span>{t('or')}</span>
      </div>
      <form onSubmit={submit} className="scanner-find">
        <Field label={t('manualCode')}>
          <Input
            placeholder={t('manualCodePlaceholder')}
            value={code}
            onChange={(e) => setCode(e.target.value)}
            required
            maxLength={120}
          />
        </Field>
        <Button type="submit" loading={busy}>
          <Search size={15} />
          {t('findEquipment')}
        </Button>
      </form>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
