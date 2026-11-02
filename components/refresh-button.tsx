'use client';
import { RefreshCw } from 'lucide-react';
import { useI18n, useRefresh, useToast } from './providers';

/**
 * "Refresh data" button for every main page.
 *
 * It never reloads the browser: the app shell re-fetches the bootstrap payload
 * and every cached `/api/*` read is revalidated in the background, so the page
 * keeps its scroll position, filters and open dialogs.
 */
export function RefreshButton() {
  const { t, time } = useI18n();
  const toast = useToast();
  const { refreshing, refresh, lastRefreshedAt } = useRefresh();
  const onClick = async () => {
    try {
      const ok = await refresh();
      if (ok) toast(t('refreshDone'));
      else toast(t('refreshFailed'), true);
    } catch {
      toast(t('refreshFailed'), true);
    }
  };
  return (
    <button
      type="button"
      className="button button-secondary refresh-button"
      onClick={onClick}
      disabled={refreshing}
      aria-label={t('refreshData')}
      aria-busy={refreshing}
      data-testid="refresh-button"
      title={
        lastRefreshedAt
          ? `${t('refreshHint')} · ${time(new Date(lastRefreshedAt).toISOString())}`
          : t('refreshHint')
      }
    >
      <RefreshCw size={15} className={refreshing ? 'spin' : ''} />
      <span className="refresh-label">{t('refreshData')}</span>
    </button>
  );
}
