'use client';
import { LoaderCircle, type LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { errorMessage } from '@/lib/client/api';
import { toCyrillic } from '@/lib/i18n';
import { useI18n } from '../providers';
import { Button } from '../ui/primitives';
import styles from './dashboard.module.css';

const number = new Intl.NumberFormat('uz-Latn-UZ', { maximumFractionDigits: 1 });
export const countText = (value: number) => number.format(value);

export function bytesText(bytes: number) {
  for (const [unit, size] of [
    ['TB', 1e12],
    ['GB', 1e9],
    ['MB', 1e6],
    ['KB', 1e3],
  ] as const)
    if (bytes >= size) return `${number.format(bytes / size)} ${unit}`;
  return `${number.format(bytes)} B`;
}

export function MetricCard({
  icon: Icon,
  label,
  value,
  hint,
}: {
  icon: LucideIcon;
  label: string;
  value: ReactNode;
  hint?: string;
}) {
  return (
    <div className={`panel ${styles.metric}`}>
      <div className={styles.metricLabel}>
        <span className={styles.icon}>
          <Icon size={17} aria-hidden="true" />
        </span>
        {label}
      </div>
      <strong className={styles.metricValue}>{value}</strong>
      {hint && <small className={styles.muted}>{hint}</small>}
    </div>
  );
}

export function PanelHeading({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children?: ReactNode;
}) {
  return (
    <header className={styles.panelHeading}>
      <div>
        <h2>{title}</h2>
        {description && <p className={styles.muted}>{description}</p>}
      </div>
      {children}
    </header>
  );
}

export function Meter({ value, max, tone }: { value: number; max: number; tone?: string }) {
  const percent = max > 0 ? Math.min(100, Math.max(0, (value / max) * 100)) : 0;
  return (
    <span className={styles.meter} aria-hidden="true" data-tone={tone}>
      <span style={{ width: `${percent}%` }} />
    </span>
  );
}

export function AdminRequestState({ error, retry }: { error?: unknown; retry: () => void }) {
  const { t, locale } = useI18n();
  const message = errorMessage(error);
  return error ? (
    <div className={`panel ${styles.requestState}`} role="alert">
      <span>{locale === 'cyrl' ? toCyrillic(message) : message}</span>
      <Button variant="secondary" onClick={retry}>
        {t('retry')}
      </Button>
    </div>
  ) : (
    <div className={`panel ${styles.requestState}`} role="status">
      <LoaderCircle size={17} className="spin" aria-hidden="true" /> {t('loading')}
    </div>
  );
}
