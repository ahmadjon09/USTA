'use client';
import { useState } from 'react';
import { FileSpreadsheet, Image, ShieldCheck, Info, Download, LoaderCircle } from 'lucide-react';
import { Button } from '../ui/primitives';
import { useI18n, useToast, usePreferences } from '../providers';
import { errorMessage } from '@/lib/client/api';
export function ExportForm({ onCancel, onDone }: { onCancel: () => void; onDone: () => void }) {
  const { t, locale } = useI18n();
  const toast = useToast();
  const { preferences } = usePreferences();
  const [images, setImages] = useState(false),
    [busy, setBusy] = useState(false),
    [progress, setProgress] = useState(0);
  const download = async () => {
    setBusy(true);
    setProgress(0);
    try {
      const { exportEquipment } = await import('@/lib/client/export');
      const result = await exportEquipment(images, locale, setProgress, preferences);
      toast(t('exportReady'));
      if (result.imageFailures) toast(t('imageFailure'), true);
      onDone();
    } catch (e) {
      toast(errorMessage(e), true);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <div className="modal-body">
        <span className="export-intro-icon">
          <FileSpreadsheet size={29} strokeWidth={1.4} />
        </span>
        <div className="export-options">
          {[false, true].map((withImages) => (
            <label
              className={`export-option ${images === withImages ? 'selected' : ''}`}
              key={String(withImages)}
            >
              <input
                type="radio"
                name="export-images"
                checked={images === withImages}
                onChange={() => setImages(withImages)}
                disabled={busy}
              />
              {withImages ? (
                <Image size={23} strokeWidth={1.5} />
              ) : (
                <FileSpreadsheet size={23} strokeWidth={1.5} />
              )}
              <span>
                <strong>{t(withImages ? 'withImages' : 'withoutImages')}</strong>
                <small>{t(withImages ? 'withImagesHint' : 'withoutImagesHint')}</small>
              </span>
              <span className="export-format">.xlsx</span>
            </label>
          ))}
        </div>
        <div className="export-privacy">
          <ShieldCheck size={17} />
          <div>
            <strong>{t('personalData')}</strong>
            <p>{t('exportPrivacy')}</p>
          </div>
        </div>
        <p className="export-note">
          <Info size={12} />
          {t('exportNote')}
        </p>
        {busy && (
          <p className="export-progress">
            <LoaderCircle className="spin" size={14} />
            {progress} {t('exportProgress')}
          </p>
        )}
      </div>
      <div className="modal-footer">
        <Button variant="secondary" disabled={busy} onClick={onCancel}>
          {t('cancel')}
        </Button>
        <Button loading={busy} onClick={download}>
          {!busy && <Download size={16} />} {t(busy ? 'exporting' : 'downloadExcel')}
        </Button>
      </div>
    </>
  );
}
