'use client';
import { useI18n } from '@/components/providers';
import { Brand, Button } from '@/components/ui/primitives';
export default function ErrorPage({ reset }: { reset: () => void }) {
  const { t } = useI18n();
  return (
    <div className="error-page">
      <Brand />
      <h1>{t('error')}</h1>
      <p>{t('errorDescription')}</p>
      <Button onClick={reset}>{t('retry')}</Button>
    </div>
  );
}
