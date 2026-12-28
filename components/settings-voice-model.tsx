'use client';

import { useEffect, useRef, useState } from 'react';
import { CheckCircle2, Download, Loader2, Mic, Trash2 } from 'lucide-react';
import {
  deleteTinyAsrModel,
  downloadTinyAsrModel,
  formatModelBytes,
  getTinyAsrCacheStatus,
  readTinyAsrScript,
  TINYASR_TOTAL_SIZE_LABEL,
  TINYASR_SCRIPT_OPTIONS,
  writeTinyAsrScript,
  type TinyAsrCacheStatus,
  type UzbekScriptMode,
} from '@/lib/client/tinyasr-store';
import { useI18n, useToast } from './providers';
import { Button } from './ui/primitives';
import styles from './settings-view.module.css';

export function SettingsVoiceModel() {
  const { locale } = useI18n();
  const toast = useToast();
  const isCyrl = locale === 'cyrl';

  const [script, setScript] = useState<UzbekScriptMode>('latn');
  const [cache, setCache] = useState<TinyAsrCacheStatus>({
    cached: false,
    sizeBytes: 0,
    url: '',
  });
  const [checking, setChecking] = useState(true);
  const [downloading, setDownloading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState('');
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    setScript(readTinyAsrScript());
    void getTinyAsrCacheStatus()
      .then((status) => setCache(status))
      .finally(() => setChecking(false));
    return () => abortRef.current?.abort();
  }, []);

  const handleScriptChange = (next: UzbekScriptMode) => {
    setScript(next);
    writeTinyAsrScript(next);
    toast(
      isCyrl
        ? 'Овоз модели ёзуви сақланди'
        : 'Ovoz modeli yozuvi saqlandi',
    );
  };

  const handleDownload = async () => {
    if (downloading) return;
    setError('');
    setDownloading(true);
    setProgress(0);
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      const next = await downloadTinyAsrModel((p) => setProgress(p), controller.signal);
      setCache(next);
      toast(
        isCyrl
          ? 'Ўзбек овоздан матнга модели қурилмага сақланди'
          : 'O‘zbek ovozdan matnga modeli qurilmaga saqlandi',
      );
    } catch (cause) {
      if (cause instanceof DOMException && cause.name === 'AbortError') return;
      setError(
        cause instanceof Error
          ? cause.message
          : isCyrl
            ? 'Моделни юклаб олишда хатолик'
            : 'Modelni yuklab olishda xatolik',
      );
    } finally {
      setDownloading(false);
      abortRef.current = null;
    }
  };

  const handleCancelDownload = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setDownloading(false);
    setProgress(0);
  };

  const handleDelete = async () => {
    await deleteTinyAsrModel();
    setCache({ cached: false, sizeBytes: 0, url: '' });
    toast(
      isCyrl ? 'Кэшдаги модел ўчирилди' : 'Keshdagi model o‘chirildi',
    );
  };

  // Same heading/card pattern as the appearance sections above it
  // (settings-section-heading + step number, font-options selected state):
  // this is the third device-local section, not a separate widget.
  return (
    <section className={styles.voiceCard} aria-labelledby="tinyasr-settings-title">
      <div className="settings-section-heading">
        <span className="settings-section-icon">
          <Mic size={19} aria-hidden />
        </span>
        <div>
          <h3 id="tinyasr-settings-title">
            {isCyrl
              ? 'Овозли киритиш (tinyasr — қурилмада)'
              : 'Ovozli kiritish (tinyasr — qurilmada)'}
          </h3>
          <p>
            {isCyrl
              ? 'Ўзбек нутқини браузернинг ўзида матнга айлантиради. Аудио Gemini AI га юборилмайди — фақат тайёр матн юборилади, харажат кескин камаяди.'
              : 'O‘zbek nutqini brauzerning o‘zida matnga aylantiradi. Audio Gemini AI ga yuborilmaydi — faqat tayyor matn yuboriladi, xarajat keskin kamayadi.'}
          </p>
        </div>
        <span className="section-step">03</span>
      </div>

      <fieldset className={styles.voiceFieldset}>
        <legend className={`field-label ${styles.voiceLegend}`}>
          {isCyrl ? 'Ёзув турини танланг' : 'Yozuv turini tanlang'}
        </legend>
        <div className={styles.voiceOptions}>
          {TINYASR_SCRIPT_OPTIONS.map((option) => {
            const selected = script === option.id;
            return (
              <label
                key={option.id}
                className={`${styles.voiceOption} ${selected ? styles.voiceOptionSelected : ''}`}
              >
                <input
                  type="radio"
                  name="tinyasr-script"
                  value={option.id}
                  checked={selected}
                  onChange={() => handleScriptChange(option.id)}
                />
                <span>
                  <span className={styles.voiceOptionName}>
                    {isCyrl ? option.labelCyrl : option.labelUz}
                  </span>
                  <span className={styles.voiceOptionDescription}>
                    {isCyrl ? option.descriptionCyrl : option.descriptionUz}
                  </span>
                </span>
              </label>
            );
          })}
        </div>
      </fieldset>

      <div className={styles.voiceActions}>
        {cache.cached ? (
          <>
            <span className={`${styles.voiceStatus} ${styles.voiceStatusCached}`}>
              <CheckCircle2 size={16} aria-hidden />
              {isCyrl
                ? `Қурилмада кэшланган (${formatModelBytes(cache.sizeBytes)})`
                : `Qurilmada keshlangan (${formatModelBytes(cache.sizeBytes)})`}
            </span>
            <Button type="button" variant="secondary" onClick={() => void handleDelete()}>
              <Trash2 size={14} aria-hidden /> {isCyrl ? 'Ўчириш' : 'O‘chirish'}
            </Button>
          </>
        ) : downloading ? (
          <>
            <span className={styles.voiceStatus}>
              <Loader2 size={15} className="ai-spin" aria-hidden />
              {isCyrl
                ? `Юкланмоқда... ${Math.round(progress * 100)}%`
                : `Yuklanmoqda... ${Math.round(progress * 100)}%`}
            </span>
            <Button type="button" variant="secondary" onClick={handleCancelDownload}>
              {isCyrl ? 'Бекор қилиш' : 'Bekor qilish'}
            </Button>
          </>
        ) : (
          <Button type="button" onClick={() => void handleDownload()} disabled={checking}>
            <Download size={14} aria-hidden />{' '}
            {isCyrl
              ? `Моделни юклаб олиш (${TINYASR_TOTAL_SIZE_LABEL})`
              : `Modelni yuklab olish (${TINYASR_TOTAL_SIZE_LABEL})`}
          </Button>
        )}
      </div>

      {downloading && (
        <div
          role="progressbar"
          aria-valuenow={Math.round(progress * 100)}
          aria-valuemin={0}
          aria-valuemax={100}
          className={styles.voiceProgress}
        >
          <div
            className={styles.voiceProgressBar}
            style={{ width: `${Math.round(progress * 100)}%` }}
          />
        </div>
      )}

      {error && (
        <p role="alert" className="form-error">
          {error}
        </p>
      )}
    </section>
  );
}
