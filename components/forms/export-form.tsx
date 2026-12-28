'use client';
import { useState } from 'react';
import {
  FileSpreadsheet,
  Image,
  ShieldCheck,
  Info,
  Download,
  LoaderCircle,
  Filter,
  CalendarRange,
  QrCode,
} from 'lucide-react';
import type { EquipmentStatus, ExportPeriod } from '@/lib/types';
import { tashkentDay } from '@/lib/date-range';
import { Button, Field, Input } from '../ui/primitives';
import { useI18n, useToast, usePreferences } from '../providers';
import { useOrganizationDirectory } from '../organization-directory-provider';
import { errorMessage } from '@/lib/client/api';

type StatusSelection = EquipmentStatus | 'all';

export function ExportForm({ onCancel, onDone }: { onCancel: () => void; onDone: () => void }) {
  const { t, locale } = useI18n();
  const toast = useToast();
  const { preferences } = usePreferences();
  const { districtNames } = useOrganizationDirectory();
  const today = tashkentDay();
  const [images, setImages] = useState(false),
    [qrCodes, setQrCodes] = useState(true),
    [status, setStatus] = useState<StatusSelection>('all'),
    [period, setPeriod] = useState<ExportPeriod>('month'),
    [from, setFrom] = useState(today.slice(0, 8) + '01'),
    [to, setTo] = useState(today),
    [busy, setBusy] = useState(false),
    [progress, setProgress] = useState(0);
  const statusOptions: { key: StatusSelection; label: string }[] = [
    { key: 'all', label: 'all' },
    { key: 'repairing', label: 'repairing' },
    { key: 'ready', label: 'ready' },
    { key: 'unrepaired', label: 'unrepaired' },
    { key: 'returned', label: 'returned' },
  ];
  const periodOptions: { key: ExportPeriod; label: string }[] = [
    { key: 'month', label: 'exportThisMonth' },
    { key: 'year', label: 'exportThisYear' },
    { key: 'custom', label: 'exportCustomRange' },
    { key: 'all', label: 'exportAllTime' },
  ];
  const invalidRange = period === 'custom' && (!from || !to || to < from);
  const download = async () => {
    if (invalidRange) return;
    setBusy(true);
    setProgress(0);
    try {
      const { exportEquipment } = await import('@/lib/client/export');
      const result = await exportEquipment(
        {
          withImages: images,
          withQrCodes: qrCodes,
          districtNames,
          status,
          range: period,
          ...(period === 'custom' ? { from, to } : {}),
        },
        locale,
        setProgress,
        preferences,
      );
      // No row matched the chosen status/date filters: the dialog stays open
      // so they can be adjusted instead of downloading an empty workbook.
      if (!result.downloaded) {
        toast(t('exportEmpty'), true);
        return;
      }
      toast(t('exportReady'));
      if (result.imageFailures) toast(t('imageFailure'), true);
      if (result.qrFailures) toast(t('exportQrFailure'), true);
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
        <section className="export-filter-group" aria-labelledby="export-status-label">
          <div className="export-filter-head">
            <span id="export-status-label">
              <Filter size={13} />
              {t('exportStatusFilter')}
            </span>
            <small>{t('exportStatusHint')}</small>
          </div>
          <div className="export-chips" role="radiogroup" aria-label={t('exportStatusFilter')}>
            {statusOptions.map((option) => (
              <button
                type="button"
                role="radio"
                aria-checked={status === option.key}
                key={option.key}
                className={`export-chip ${status === option.key ? 'selected' : ''}`}
                onClick={() => setStatus(option.key)}
                disabled={busy}
              >
                {t(option.label)}
              </button>
            ))}
          </div>
        </section>
        <section className="export-filter-group" aria-labelledby="export-period-label">
          <div className="export-filter-head">
            <span id="export-period-label">
              <CalendarRange size={13} />
              {t('exportPeriodFilter')}
            </span>
            <small>{t('exportPeriodHint')}</small>
          </div>
          <div className="export-chips" role="radiogroup" aria-label={t('exportPeriodFilter')}>
            {periodOptions.map((option) => (
              <button
                type="button"
                role="radio"
                aria-checked={period === option.key}
                key={option.key}
                className={`export-chip ${period === option.key ? 'selected' : ''}`}
                onClick={() => setPeriod(option.key)}
                disabled={busy}
              >
                {t(option.label)}
              </button>
            ))}
          </div>
          {period === 'custom' && (
            <div className="export-date-range">
              <Field label={t('fromDate')} required>
                <Input
                  type="date"
                  value={from}
                  max={to || undefined}
                  onChange={(e) => setFrom(e.target.value)}
                  disabled={busy}
                  aria-label={t('fromDate')}
                />
              </Field>
              <Field label={t('toDate')} required>
                <Input
                  type="date"
                  value={to}
                  min={from || undefined}
                  onChange={(e) => setTo(e.target.value)}
                  disabled={busy}
                  aria-label={t('toDate')}
                />
              </Field>
              {invalidRange && (
                <p className="form-error" role="alert">
                  {t('dateRangeInvalid')}
                </p>
              )}
            </div>
          )}
        </section>
        <div className="export-divider" />
        <div className="export-options">
          {[false, true].map((withImages) => (
            <label
              className={`export-option ${images === withImages ? 'selected' : ''}`}
              key={String(withImages)}
            >
              <Input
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
        <label className={`export-option export-qr-option ${qrCodes ? 'selected' : ''}`}>
          <Input
            type="checkbox"
            checked={qrCodes}
            onChange={(event) => setQrCodes(event.target.checked)}
            disabled={busy}
            aria-label={t('exportQrCodes')}
            aria-describedby="export-qr-hint"
          />
          <QrCode size={23} strokeWidth={1.5} aria-hidden="true" />
          <span>
            <strong>{t('exportQrCodes')}</strong>
            <small id="export-qr-hint">{t('exportQrHint')}</small>
          </span>
        </label>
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
        <Button loading={busy} onClick={download} disabled={invalidRange}>
          {!busy && <Download size={16} />} {t(busy ? 'exporting' : 'downloadExcel')}
        </Button>
      </div>
    </>
  );
}
