'use client';
import { useI18n } from '@/components/providers';
import { Brand, Button } from '@/components/ui/primitives';
export default function ErrorPage({ reset }: { reset: () => void }) {
  const { t } = useI18n();
  return (
    <div className="error-page">
      <Brand />
      <h1>{t('error')}</h1>
      <p>
        Ulanish sozlamalarini tekshiring va qayta urinib ko‘ring. PostgreSQL, AUTH_SECRET va
        APP_ORIGIN serverda sozlangan bo‘lishi kerak.
      </p>
      <Button onClick={reset}>{t('retry')}</Button>
    </div>
  );
}
