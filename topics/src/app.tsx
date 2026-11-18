import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowUpRight, Info, WifiOff, X } from 'lucide-react';
import { announceSessionChange, watchSessionChange } from '@/lib/client/session-sync';
import { topicDistrictKey, topicViewerKey, type TopicsOverview } from '@/lib/topics';
import { makeCopy } from './copy';
import { clearTopicsCache, requestTopics, TOPIC_SESSION_CHANGED, useResource } from './data';
import { goParent, initializeHistory, readRoute, routeUrl, useRoute } from './location';
import { clearViewState } from './view-state';
import { promptInstall } from './pwa';
import { Rail, Sidebar } from './sidebar';
import { Thread } from './thread';
import { BrandMark, DrawerLoadBoundary, IconButton, RetryNotice, Skeletons } from './ui';

const DeviceDrawer = lazy(() => import('./device'));
const UPDATE_MS = 30_000;

function returnToLogin() {
  clearTopicsCache();
  clearViewState();
  const next = routeUrl(readRoute(location.search));
  location.replace(`/login?next=${encodeURIComponent(next)}`);
}

export function App() {
  const route = useRoute();
  const [epoch, setEpoch] = useState(0);
  const [online, setOnline] = useState(navigator.onLine);
  const [notice, setNotice] = useState<string>();
  const [closingSession, setClosingSession] = useState(false);
  const viewer = useRef<string | undefined>(undefined);
  const refresh = useCallback(() => setEpoch((current) => current + 1), []);
  const overview = useResource<TopicsOverview>(
    closingSession ? null : '/api/topics',
    undefined,
    epoch,
  );
  const data = overview.value;
  const t = makeCopy(data?.locale ?? 'latn');
  const key = data ? topicViewerKey(data.viewer) : undefined;
  // The bootstrap checks the actual cookie; if the browser switched accounts,
  // never mix cached organization pages from the outgoing staff member.
  const changedViewer = !!key && !!viewer.current && viewer.current !== key;
  // Do not add history entries for a deep link before its session is verified.
  useLayoutEffect(() => {
    if (key) initializeHistory();
  }, [key]);
  useEffect(() => {
    if (!key) return;
    if (viewer.current && viewer.current !== key) {
      clearTopicsCache();
      clearViewState();
      refresh();
    }
    viewer.current = key;
  }, [key, refresh]);
  const area = data?.districts.find((district) => topicDistrictKey(district.id) === route.district);
  useEffect(() => {
    function changed() {
      setClosingSession(true);
      returnToLogin();
    }
    function onlineChanged() {
      setOnline(navigator.onLine);
      if (navigator.onLine) refresh();
    }
    function visible() {
      if (navigator.onLine && !document.hidden) refresh();
    }
    // A bfcache restoration can follow a logout on a different page.
    function suspend(event: PageTransitionEvent) {
      if (event.persisted) {
        clearTopicsCache();
        clearViewState();
      }
    }
    function restored(event: PageTransitionEvent) {
      if (event.persisted) refresh();
    }
    const unwatch = watchSessionChange(() => {
      clearTopicsCache();
      clearViewState();
      refresh();
    });
    window.addEventListener(TOPIC_SESSION_CHANGED, changed);
    window.addEventListener('online', onlineChanged);
    window.addEventListener('offline', onlineChanged);
    window.addEventListener('pagehide', suspend);
    window.addEventListener('pageshow', restored);
    document.addEventListener('visibilitychange', visible);
    const timer = window.setInterval(visible, UPDATE_MS);
    return () => {
      unwatch();
      window.removeEventListener(TOPIC_SESSION_CHANGED, changed);
      window.removeEventListener('online', onlineChanged);
      window.removeEventListener('offline', onlineChanged);
      window.removeEventListener('pagehide', suspend);
      window.removeEventListener('pageshow', restored);
      document.removeEventListener('visibilitychange', visible);
      window.clearInterval(timer);
    };
  }, [refresh]);
  useEffect(() => {
    document.documentElement.lang = data?.locale === 'cyrl' ? 'uz-Cyrl' : 'uz';
    document.title = `${t('topicFeed')} · Ustaxona`;
  }, [data?.locale]);
  const install = async () => {
    if (!(await promptInstall())) setNotice(t('installHint'));
  };
  const logout = async () => {
    try {
      await requestTopics('/api/auth/logout', undefined, { method: 'POST', body: '{}' });
      setClosingSession(true);
      announceSessionChange();
      returnToLogin();
    } catch (error) {
      setNotice((error as Error).message);
    }
  };
  if (closingSession || changedViewer || !data || !key)
    return (
      <main className="launch-screen">
        <div className="launch-card">
          <BrandMark />
          <div>
            <h1>Ustaxona</h1>
            <p>{t('topicFeed')}</p>
          </div>
          {overview.error ? (
            <RetryNotice
              message={!online ? t('offlineStart') : overview.error.message}
              t={t}
              retry={refresh}
            />
          ) : (
            <Skeletons count={3} label={t('loading')} />
          )}
          <a className="launch-back" href="/">
            {t('workspaceHome')}
            <ArrowUpRight size={14} />
          </a>
        </div>
      </main>
    );
  return (
    <div
      className="topics-app"
      data-depth={route.organization ? 'thread' : route.district ? 'district' : 'topics'}
    >
      <Rail route={route} t={t} install={() => void install()} />
      <Sidebar
        key={key}
        route={route}
        area={area}
        overview={data}
        viewer={key}
        t={t}
        epoch={epoch}
        refresh={refresh}
        install={() => void install()}
        logout={() => void logout()}
      />
      <Thread
        key={key}
        route={route}
        area={area}
        overview={data}
        viewer={key}
        t={t}
        epoch={epoch}
        refresh={refresh}
        online={online}
        busy={overview.pending}
      />
      {!online && (
        <div className="cache-banner" role="status">
          <WifiOff size={15} />
          {t('cachedData')}
        </div>
      )}
      {!closingSession && online && overview.error && (
        <div className="overview-error">
          <RetryNotice message={overview.error.message} t={t} retry={refresh} />
        </div>
      )}
      {notice && (
        <div className="app-notice" role="status">
          <Info size={18} />
          <span>{notice}</span>
          <IconButton description={t('close')} onClick={() => setNotice(undefined)}>
            <X size={18} />
          </IconButton>
        </div>
      )}
      {route.device && (
        <DrawerLoadBoundary key={route.device} t={t}>
          <Suspense
            fallback={
              <div className="drawer-loading" role="status">
                {t('loading')}
              </div>
            }
          >
            <DeviceDrawer
              key={route.device}
              id={route.device}
              viewer={key}
              t={t}
              locale={data.locale}
              online={online}
              demo={data.demo}
              handoverRequired={data.requireHandoverPhoto}
              onClose={goParent}
              onRead={refresh}
            />
          </Suspense>
        </DrawerLoadBoundary>
      )}
    </div>
  );
}
