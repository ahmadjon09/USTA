'use client';
import { useRef, useState, type ChangeEvent } from 'react';
import { Download, FileUp } from 'lucide-react';
import type { EquipmentCatalog } from '@/lib/equipment-catalog';
import {
  analyzeEquipmentCsv,
  decodeEquipmentCsv,
  EquipmentCsvError,
  MAX_CSV_BYTES,
  type EquipmentCsvAnalysis,
} from '@/lib/equipment-csv';
import { useI18n } from '../providers';
import { Button } from '../ui/primitives';
import styles from './equipment-csv-form.module.css';

const PAGE_SIZE = 20;

function download(report: EquipmentCsvAnalysis, filename: string) {
  const href = URL.createObjectURL(
    new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' }),
  );
  const link = document.createElement('a');
  link.href = href;
  link.download = `${filename.replace(/\.csv$/i, '')}-analysis.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(href), 30_000);
}

export function EquipmentCsvForm({
  catalog,
  onClose,
}: {
  catalog: EquipmentCatalog;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const input = useRef<HTMLInputElement>(null);
  const [report, setReport] = useState<EquipmentCsvAnalysis | null>(null);
  const [filename, setFilename] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [page, setPage] = useState(0);
  const [reviewOnly, setReviewOnly] = useState(false);

  const analyze = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = '';
    if (!file) return;
    setBusy(true);
    setFilename(file.name);
    setReport(null);
    setError('');
    setPage(0);
    setReviewOnly(false);
    try {
      if (file.size > MAX_CSV_BYTES) throw new EquipmentCsvError('too-large');
      setReport(analyzeEquipmentCsv(decodeEquipmentCsv(await file.arrayBuffer()), catalog));
    } catch (cause) {
      setError(`csv-error-${cause instanceof EquipmentCsvError ? cause.code : 'invalid'}`);
    } finally {
      setBusy(false);
    }
  };

  const rows = (report?.rows ?? []).filter(
    (row) => !reviewOnly || row.nameMatch !== 'matched' || row.conditionReview || row.rowReview,
  );
  return (
    <>
      <div className={`modal-body ${styles.body}`} aria-busy={busy}>
        <section className={styles.pick}>
          <input
            type="file"
            accept=".csv,.tsv,text/csv,text/tab-separated-values"
            aria-label={t('csvFile')}
            ref={input}
            hidden
            onChange={analyze}
          />
          <Button variant="secondary" onClick={() => input.current?.click()} loading={busy}>
            <FileUp size={16} />
            {t('csvChoose')}
          </Button>
          <div>
            {filename && <strong className={styles.filename}>{filename}</strong>}
            <p>{t('csvFileHint')}</p>
          </div>
        </section>
        {error && (
          <p className="form-error" role="alert">
            {t(error)}
          </p>
        )}
        {!catalog.size && (
          <p className={styles.notice} role="status">
            {t('csvCatalogEmpty')}
          </p>
        )}
        {report && (
          <>
            <dl className={styles.summary} aria-live="polite">
              <div>
                <dt>{t('csvRows')}</dt>
                <dd>{report.summary.total}</dd>
              </div>
              <div>
                <dt>{t('csvMatched')}</dt>
                <dd>{report.summary.matched}</dd>
              </div>
              <div>
                <dt>{t('csvNameReview')}</dt>
                <dd>{report.summary.nameReview}</dd>
              </div>
              <div>
                <dt>{t('csvConditionReview')}</dt>
                <dd>{report.summary.conditionReview}</dd>
              </div>
            </dl>
            {report.kind === 'catalog' && <p className={styles.notice}>{t('csvCatalogOnly')}</p>}
            {report.summary.conditionReview > 0 && <p className="muted">{t('csvConditionHint')}</p>}
            <details className={styles.schema}>
              <summary>{t('csvColumns')}</summary>
              <ul>
                {report.columns.map(({ header, role, language }) => (
                  <li key={header}>
                    {header} — {t(`csv-role-${role}`)}
                    {language ? ` (${language.toUpperCase()})` : ''}
                  </li>
                ))}
              </ul>
            </details>
            <label className={styles.filter}>
              <input
                type="checkbox"
                checked={reviewOnly}
                onChange={(event) => {
                  setReviewOnly(event.target.checked);
                  setPage(0);
                }}
              />
              {t('csvReviewOnly')}
            </label>
            {rows.length ? (
              <>
                <div className={styles.tableScroll}>
                  <table className={styles.table} aria-label={t('csvResults')}>
                    <thead>
                      <tr>
                        <th scope="col">#</th>
                        <th scope="col">{t('csvSourceName')}</th>
                        <th scope="col">{t('csvCatalogName')}</th>
                        <th scope="col">{t('csvCondition')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE).map((row) => (
                        <tr key={row.row}>
                          <td>{row.row}</td>
                          <td>
                            {row.originalName ?? '—'}
                            {row.rowReview && <small>{t('csvRowShape')}</small>}
                          </td>
                          <td>
                            {row.candidates[0]?.name ?? '—'}
                            {row.nameMatch !== 'matched' && (
                              <small>{t(`csv-match-${row.nameMatch}`)}</small>
                            )}
                          </td>
                          <td>
                            <code>{row.condition}</code>
                            {row.conditionReview && (
                              <small>{t(`csv-review-${row.conditionReview}`)}</small>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {rows.length > PAGE_SIZE && (
                  <div className={styles.pager}>
                    <Button variant="secondary" disabled={!page} onClick={() => setPage(page - 1)}>
                      {t('previous')}
                    </Button>
                    <span>
                      {page + 1} / {Math.ceil(rows.length / PAGE_SIZE)}
                    </span>
                    <Button
                      variant="secondary"
                      disabled={(page + 1) * PAGE_SIZE >= rows.length}
                      onClick={() => setPage(page + 1)}
                    >
                      {t('next')}
                    </Button>
                  </div>
                )}
              </>
            ) : (
              <p className="muted">{t('csvNoReview')}</p>
            )}
          </>
        )}
      </div>
      <div className="modal-footer">
        <Button variant="secondary" onClick={onClose}>
          {t('close')}
        </Button>
        <Button disabled={!report} onClick={() => report && download(report, filename)}>
          <Download size={16} />
          {t('csvDownload')}
        </Button>
      </div>
    </>
  );
}
