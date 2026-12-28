'use client';

import { useEffect, useRef, useState } from 'react';
import { CheckCircle2, Download, Loader2, Mic, Trash2 } from 'lucide-react';
import {
  deleteTinyAsrModel,
  downloadTinyAsrModel,
  formatModelBytes,
  getTinyAsrCacheStatus,
  readTinyAsrScript,
  TINYASR_MODEL_SIZE_LABEL,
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
  const { toast } = useToast();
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

  return (
    <section className={styles.card} aria-labelledby="tinyasr-settings-title">
      <div className={styles.cardHeader}>
        <div>
          <h2 id="tinyasr-settings-title" className={styles.cardTitle}>
            <Mic size={16} aria-hidden />{' '}
            {isCyrl
              ? 'Овозли киритиш (tinyasr — қурилмада)'
              : 'Ovozli kiritish (tinyasr — qurilmada)'}
          </h2>
          <p className={styles.cardDescription}>
            {isCyrl
              ? 'Ўзбек нутқини браузернинг ўзида матнга айлантиради. Аудио Gemini AI га юборилмайди — фақат тайёр матн юборилади, харажат кескин камаяди.'
              : 'O‘zbek nutqini brauzerning o‘zida matnga aylantiradi. Audio Gemini AI ga yuborilmaydi — faqat tayyor matn yuboriladi, xarajat keskin kamayadi.'}
          </p>
        </div>
        <span className={styles.badge}>
          {checking
            ? '...'
            : cache.cached
              ? isCyrl
                ? 'Сақланган'
                : 'Saqlangan'
              : TINYASR_MODEL_SIZE_LABEL}
        </span>
      </div>

      <div className={styles.cardBody}>
        <fieldset style={{ border: 0, padding: 0, margin: 0 }}>
          <legend style={{ fontSize: 13, fontWeight: 600, marginBottom: 8 }}>
            {isCyrl ? 'Ёзув турини танланг' : 'Yozuv turini tanlang'}
          </legend>
          <div style={{ display: 'grid', gap: 8 }}>
            {TINYASR_SCRIPT_OPTIONS.map((option) => {
              const selected = script === option.id;
              return (
                <label
                  key={option.id}
                  style={{
                    display: 'flex',
                    alignItems: 'flex-start',
                    gap: 10,
                    padding: '10px 12px',
                    borderRadius: 10,
                    border: selected
                      ? '1px solid var(--accent, #2563eb)'
                      : '1px solid var(--border, #e2e8f0)',
                    cursor: 'pointer',
                  }}
                >
                  <input
                    type="radio"
                    name="tinyasr-script"
                    value={option.id}
                    checked={selected}
                    onChange={() => handleScriptChange(option.id)}
                    style={{ marginTop: 3 }}
                  />
                  <div>
                    <div style={{ fontWeight: 600, fontSize: 14 }}>
                      {isCyrl ? option.labelCyrl : option.labelUz}
                    </div>
                    <div style={{ fontSize: 12, opacity: 0.78 }}>
                      {isCyrl ? option.descriptionCyrl : option.descriptionUz}
                    </div>
                  </div>
                </label>
              );
            })}
          </div>
        </fieldset>

        <div
          style={{
            marginTop: 16,
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            gap: 10,
          }}
        >
          {cache.cached ? (
            <>
              <span
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                  fontSize: 13,
                  fontWeight: 500,
                }}
              >
                <CheckCircle2 size={16} aria-hidden />
                {isCyrl
                  ? `Қурилмада кэшланган (${formatModelBytes(cache.sizeBytes)})`
                  : `Qurilmada keshlangan (${formatModelBytes(cache.sizeBytes)})`}
              </span>
              <Button type="button" variant="secondary" onClick={() => void handleDelete()}>
                <Trash2 size={14} aria-hidden />{' '}
                {isCyrl ? 'Ўчириш' : 'O‘chirish'}
              </Button>
            </>
          ) : downloading ? (
            <>
              <span
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                  fontSize: 13,
                }}
              >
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
            <Button type="button" onClick={() => void handleDownload()}>
              <Download size={14} aria-hidden />{' '}
              {isCyrl
                ? `Моделни юклаб олиш (${TINYASR_MODEL_SIZE_LABEL})`
                : `Modelni yuklab olish (${TINYASR_MODEL_SIZE_LABEL})`}
            </Button>
          )}
        </div>

        {downloading && (
          <div
            role="progressbar"
            aria-valuenow={Math.round(progress * 100)}
            aria-valuemin={0}
            aria-valuemax={100}
            style={{
              marginTop: 10,
              height: 6,
              width: '100%',
              borderRadius: 999,
              background: 'var(--border, #e2e8f0)',
              overflow: 'hidden',
            }}
          >
            <div
              style={{
                height: '100%',
                width: `${Math.round(progress * 100)}%`,
                background: 'var(--accent, #2563eb)',
                transition: 'width 150ms ease',
              }}
            />
          </div>
        )}

        {error && (
          <p role="alert" style={{ marginTop: 10, fontSize: 13, color: 'var(--danger, #dc2626)' }}>
            {error}
          </p>
        )}
      </div>
    </section>
  );
}
