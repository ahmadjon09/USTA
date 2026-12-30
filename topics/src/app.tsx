import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowUpRight, Info, WifiOff, X } from 'lucide-react';
import { announceSessionChange, watchSessionChange } from '@/lib/client/session-sync';
import { TOPICS_ORIGIN, topicDistrictKey, topicViewerKey, type TopicsOverview } from '@/lib/topics';
import { makeCopy } from './copy';
import {
  clearTopicsCache,
  requestTopics,
  TOPIC_ADMIN_ONLY,
  TOPIC_SESSION_CHANGED,
  useResource,
} from './data';
import {
  goParent,
  initializeHistory,
  readRoute,
  routeUrl,
  useRoute,
  type TopicRoute,
} from './location';
import { clearViewState } from './view-state';
import { shouldAutoRefresh } from './refresh-gate';
import { promptInstall } from './pwa';
import { DistrictPane, OrganizationPane } from './sidebar';
import { backendUrl, dedicatedFeed } from './hosts';
import { ImageViewerProvider } from './image-viewer';
import { Thread } from './thread';
import { ContractList } from './contracts';
import { BrandMark, DrawerLoadBoundary, IconButton, RetryNotice, Skeletons } from './ui';

const DeviceDrawer = lazy(() => import('./device'));
const UPDATE_MS = 30_000;

function returnToLogin() {
  clearTopicsCache();
  clearViewState();
  const path = routeUrl(readRoute(location.search));
  const next = dedicatedFeed() ? TOPICS_ORIGIN + path : path;
  location.replace(backendUrl(`/login?next=${encodeURIComponent(next)}`));
}

const compactMedia = '(max-width: 820px)';

// Hold the outgoing pane's contents until it has slid out of view. After that,
// unmount its thread so hidden panes do not duplicate polling or trap focus.
function usePaneRoute(route: TopicRoute, shown: boolean) {
  const [leaving, setLeaving] = useState(route);
  useLayoutEffect(() => {
    if (shown) {
      setLeaving(route);
      return;
    }
    const timeout = window.setTimeout(() => setLeaving(route), 260);
    return () => window.clearTimeout(timeout);
  }, [route, shown]);
  return shown ? route : leaving;
}

export function App() {
  const route = useRoute();
  const depth = route.contracts
    ? 'contracts'
    : route.organization
      ? 'thread'
      : route.district
        ? 'district'
        : 'topics';
  const [compact, setCompact] = useState(() => matchMedia(compactMedia).matches);
  const appNode = useRef<HTMLDivElement>(null);
  const previousDepth = useRef(depth);
  const organizationRoute = usePaneRoute(route, !compact || depth !== 'topics');
  const threadRoute = usePaneRoute(route, !compact || depth === 'thread');
  useEffect(() => {
    const media = matchMedia(compactMedia);
    const size = () => setCompact(media.matches);
    media.addEventListener('change', size);
    return () => media.removeEventListener('change', size);
  }, []);
  useLayoutEffect(() => {
    if (compact && previousDepth.current !== depth && !route.device) {
      appNode.current
        ?.querySelector<HTMLElement>(`[data-pane="${depth}"] [data-pane-heading]`)
        ?.focus({ preventScroll: true });
    }
    previousDepth.current = depth;
  }, [depth, compact, route.device]);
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
  const findArea = (current: TopicRoute) =>
    data?.districts.find((district) => topicDistrictKey(district.id) === current.district);
  useEffect(() => {
    function changed() {
      setClosingSession(true);
      returnToLogin();
    }
    function denied() {
      setClosingSession(true);
      clearTopicsCache();
      clearViewState();
      location.replace(backendUrl('/'));
    }
    window.addEventListener(TOPIC_ADMIN_ONLY, denied);
    function onlineChanged() {
      setOnline(navigator.onLine);
      if (navigator.onLine) refresh();
    }
    // Avtomatik yangilash: fokus, ko‘rinish va taymer bir-biriga yaqin ishlasa, bitta so‘rov yetarli.
    let lastRefresh = Date.now();
    const refreshGated = () => {
      if (!navigator.onLine || document.hidden) return;
      if (!shouldAutoRefresh(lastRefresh, Date.now())) return;
      lastRefresh = Date.now();
      refresh();
    };
    function visible() {
      refreshGated();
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
    window.addEventListener('focus', visible);
    window.addEventListener('pagehide', suspend);
    window.addEventListener('pageshow', restored);
    document.addEventListener('visibilitychange', visible);
    const timer = window.setInterval(visible, UPDATE_MS);
    return () => {
      unwatch();
      window.removeEventListener(TOPIC_SESSION_CHANGED, changed);
      window.removeEventListener(TOPIC_ADMIN_ONLY, denied);
      window.removeEventListener('online', onlineChanged);
      window.removeEventListener('offline', onlineChanged);
      window.removeEventListener('focus', visible);
      window.removeEventListener('pagehide', suspend);
      window.removeEventListener('pageshow', restored);
      document.removeEventListener('visibilitychange', visible);
      window.clearInterval(timer);
    };
  }, [refresh]);
  useEffect(() => {
    document.documentElement.lang =
      data?.locale === 'cyrl' ? 'uz-Cyrl' : data?.locale === 'ru' ? 'ru' : 'uz';
    document.title = `${t('topicFeed')} · Ustaxona`;
  }, [data?.locale]);
  const install = async () => {
    if (!(await promptInstall())) setNotice(t('installHint'));
  };
  const logout = async () => {
    try {
      await requestTopics('/api/auth/logout', key, { method: 'POST', body: '{}' });
      setClosingSession(true);
      announceSessionChange();
      returnToLogin();
    } catch (error) {
      setNotice((error as Error).message);
    }
  };
  if (closingSession || changedViewer || !data || !key || data.viewer.role !== 'admin')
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
          <a className="launch-back" href={backendUrl('/')}>
            {t('workspaceHome')}
            <ArrowUpRight size={14} />
          </a>
        </div>
      </main>
    );
  return (
    <ImageViewerProvider key={key} t={t}>
      <div className="topics-app" ref={appNode} data-depth={depth}>
        <DistrictPane
          route={route}
          overview={data}
          t={t}
          inactive={compact && depth !== 'topics'}
          install={() => void install()}
          logout={() => void logout()}
        />
        {route.contracts ? (
          <ContractList
            overview={data}
            viewer={key}
            t={t}
            epoch={epoch}
            refresh={refresh}
            online={online}
            inactive={compact && depth !== 'contracts'}
          />
        ) : (
          <>
        <OrganizationPane
          route={organizationRoute}
          area={findArea(organizationRoute)}
          viewer={key}
          locale={data.locale}
          t={t}
          epoch={epoch}
          refresh={refresh}
          inactive={compact && depth !== 'district'}
        />
        <Thread
          route={threadRoute}
          area={findArea(threadRoute)}
          overview={data}
          viewer={key}
          t={t}
          epoch={epoch}
          refresh={refresh}
          online={online}
          busy={overview.pending}
          overviewStarted={overview.started}
          inactive={compact && depth !== 'thread'}
        />
          </>
        )}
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
    </ImageViewerProvider>
  );
}
