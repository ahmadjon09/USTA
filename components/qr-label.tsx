'use client';
import { useEffect, useRef, useState } from 'react';
import { Printer, Bluetooth, Download, ExternalLink, Copy, ShieldCheck } from 'lucide-react';
import type { Equipment, Workspace } from '@/lib/types';
import { useI18n, useToast } from './providers';
import { Button } from './ui/primitives';
import {
  buildLabel,
  printBluetooth,
  printBrowserLabel,
  type PrinterProfile,
} from '@/lib/client/printer';
import { errorMessage } from '@/lib/client/api';
import { readLocal } from '@/lib/client/storage';
import { copyText } from '@/lib/client/clipboard';
import { formatPhone } from '@/lib/utils';
export function QRLabel({ record, workspace }: { record: Equipment; workspace?: Workspace }) {
  const { t } = useI18n();
  const toast = useToast();
  const canvas = useRef<HTMLCanvasElement>(null);
  const [url, setUrl] = useState(''),
    [busy, setBusy] = useState(false),
    [ready, setReady] = useState(false);
  useEffect(() => {
    let cancelled = false;
    const link = window.location.origin + '/q/' + record.publicToken;
    setUrl(link);
    import('qrcode')
      .then((qr) => {
        if (cancelled || !canvas.current) return;
        return qr
          .toCanvas(canvas.current, link, {
            width: 256,
            margin: 2,
            errorCorrectionLevel: 'M',
            color: { dark: '#17291d', light: '#ffffff' },
          })
          .then(() => setReady(true));
      })
      .catch(() => toast(t('error'), true));
    return () => {
      cancelled = true;
    };
  }, [record.publicToken]);
  const bluetooth = async () => {
    if (!canvas.current) return;
    try {
      const saved = readLocal('xolt-printer') ?? readLocal('ustax-printer');
      if (!saved) throw new Error(t('printerNotConfigured'));
      const profile = JSON.parse(saved) as PrinterProfile;
      setBusy(true);
      await printBluetooth(
        profile,
        buildLabel(
          record.orderNumber,
          record.shortId,
          url,
          canvas.current,
          profile.qrMode,
          workspace?.name,
        ),
      );
    } catch (error) {
      if ((error as Error).name !== 'NotFoundError') toast(errorMessage(error), true);
    } finally {
      setBusy(false);
    }
  };
  const download = () => {
    if (!canvas.current) return;
    const a = document.createElement('a');
    a.href = canvas.current.toDataURL('image/png');
    a.download = `xolt-${record.orderNumber}-qr.png`;
    a.click();
  };
  return (
    <div className="qr-section">
      <div className="qr-content">
        <div className="qr-canvas">
          <canvas ref={canvas} />
        </div>
        <div>
          <div className="qr-brand-badge">
            {workspace?.logoUrl && (
              <img
                src={workspace.logoUrl}
                alt={workspace.name}
                className="qr-brand-logo"
                data-testid="qr-brand-logo"
              />
            )}
            <span className="eyebrow" data-testid="qr-brand-name">
              {workspace?.name || t('qrLabel')}
            </span>
          </div>
          <h3>#{record.orderNumber}</h3>
          <p>{t('qrHint')}</p>
          <div className="qr-small-actions">
            <button onClick={download} disabled={!ready}>
              <Download size={13} />
              {t('downloadQR')}
            </button>
            <a href={url} target="_blank" rel="noreferrer">
              <ExternalLink size={13} />
              {t('publicPage')}
            </a>
          </div>
        </div>
      </div>
      <div className="qr-buttons">
        <Button
          variant="secondary"
          onClick={() =>
            canvas.current &&
            printBrowserLabel(
              canvas.current,
              record.orderNumber,
              record.shortId,
              workspace?.name,
              workspace?.logoUrl,
              {
                name: record.name,
                ownerName: record.ownerName,
                phone: formatPhone(record.phone),
                scanHint: t('qrHint'),
              },
            )
          }
          disabled={!ready}
        >
          <Printer size={15} />
          {t('print')}
        </Button>
        <Button variant="secondary" loading={busy} disabled={!ready} onClick={bluetooth}>
          <Bluetooth size={15} />
          {t('bluetoothPrint')}
        </Button>
        <button
          className="icon-button copy-link"
          aria-label={t('copyLink')}
          onClick={async () => {
            try {
              await copyText(url);
              toast(t('linkCopied'));
            } catch {
              toast(url);
            }
          }}
        >
          <Copy size={16} />
        </button>
      </div>
      <p className="privacy-note">
        <ShieldCheck size={13} />
        {t('qrPrivacy')}
      </p>
    </div>
  );
}
