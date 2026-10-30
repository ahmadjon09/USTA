'use client';
import Link from 'next/link';
import { Brand } from '@/components/ui/primitives';
import { useI18n } from '@/components/providers';
export default function NotFound() {
  const { t } = useI18n();
  return (
    <div className="error-page">
      <Brand />
      <h1>{t('notFoundTitle')}</h1>
      <p>{t('notFoundHint')}</p>
      <Link href="/" className="button button-primary">
        {t('returnWorkspace')}
      </Link>
    </div>
  );
}
