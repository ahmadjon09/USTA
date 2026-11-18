import { Fragment, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  CheckCheck,
  ChevronRight,
  Clock3,
  FolderOpen,
  Pin,
  RefreshCw,
  Search,
  WifiOff,
  Wrench,
} from 'lucide-react';
import type { TopicDistrict, TopicMessage, TopicMessagePage, TopicsOverview } from '@/lib/topics';
import {
  TOPICS_NO_ORGANIZATION,
  TOPICS_PREVIEW_TEXT_LIMIT,
  topicDistrictKey,
  topicOrganizationKey,
} from '@/lib/topics';
import { districtLabel, dayKey, dayLabel, shortTime, type Copy } from './copy';
import { cachedDevice, requestTopics, useDebounce, useResource } from './data';
import { goParent, openDevice, type TopicRoute } from './location';
import { rememberedView, rememberView, useListScroll, useViewState } from './view-state';
import {
  DevicePhoto,
  EmptyState,
  IconButton,
  RetryNotice,
  SearchBox,
  Skeletons,
  StatusPill,
  TopicAvatar,
} from './ui';

export function MessageCard({
  message,
  t,
  demo,
  recent,
  eager,
}: {
  message: TopicMessage;
  t: Copy;
  demo: boolean;
  recent: boolean;
  eager?: boolean;
}) {
  const open = () =>
    openDevice({
      district: topicDistrictKey(message.districtId),
      organization: topicOrganizationKey(message.organizationId),
      device: message.id,
    });
  return (
    <article className="message-item">
      <button
        className="message-card"
        type="button"
        aria-label={`${message.name} · ${t('record')} #${message.orderNumber}`}
        aria-description={
          message.unread ? `${t(message.status)} · ${t('unread')}` : t(message.status)
        }
        onClick={open}
      >
        {recent && (
          <span className="message-sender">
            <span className="sender-dot" />
            {message.organizationName || t('noOrganization')}
          </span>
        )}
        <span className="message-main">
          <DevicePhoto url={message.photoUrl} name={message.name} t={t} demo={demo} eager={eager} />
          <span className="message-copy">
            <span className="message-meta">
              <span className="order-id">#{message.orderNumber}</span>
              <StatusPill status={message.status} t={t} />
            </span>
            <strong className="message-name">{message.name}</strong>
            {message.serialNumber && (
              <span className="message-serial">
                {t('serial')}: {message.serialNumber}
              </span>
            )}
            <span className="issue-preview">
              <b>{t('fault')}:</b> {message.issue || t('noFault')}
            </span>
          </span>
        </span>
        {message.repairNote && (
          <span className="message-note">
            <Wrench size={14} aria-hidden="true" />
            <span>
              <b>{t('repair')}:</b> {message.repairNote}
            </span>
          </span>
        )}
        <span className="message-footer">
          <span className="message-link">
            {t('details')} <ChevronRight size={15} aria-hidden="true" />
          </span>
          <span className="message-time">
            <time dateTime={message.createdAt}>{shortTime(message.createdAt)}</time>
            {message.unread ? (
              <span className="unread-dot" title={t('unread')} />
            ) : (
              <CheckCheck size={15} aria-hidden="true" />
            )}
          </span>
        </span>
      </button>
    </article>
  );
}

function ThreadBar({
  area,
  name,
  route,
  t,
  online,
  busy,
  onRefresh,
  onSearch,
  searching,
  locale,
}: {
  area?: TopicDistrict;
  name?: string;
  route: TopicRoute;
  t: Copy;
  online: boolean;
  busy: boolean;
  onRefresh: () => void;
  onSearch?: () => void;
  searching?: boolean;
  locale: TopicsOverview['locale'];
}) {
  const areaName = area ? districtLabel(area.name, locale) : undefined;
  return (
    <header className="thread-header">
      {route.district && (
        <IconButton description={t('previous')} onClick={goParent} className="thread-back">
          <ArrowLeft size={23} />
        </IconButton>
      )}
      <TopicAvatar
        kind={route.organization ? 'organization' : route.district ? 'district' : 'feed'}
      />
      <div className="thread-heading">
        <p className="eyebrow">{route.organization ? (areaName ?? t('topics')) : 'USTAXONA'}</p>
        <h2 title={name ?? areaName}>{name ?? areaName ?? t('feed')}</h2>
        <p className="thread-subtitle">
          {route.organization ? t('threadDescription') : t('rootDescription')}
        </p>
      </div>
      <div className="thread-controls">
        <span className={`connection ${online ? '' : 'is-offline'}`}>
          {online ? <i /> : <WifiOff size={14} />}
          {t(online ? 'online' : 'offline')}
        </span>
        {onSearch && (
          <IconButton description={t('search')} onClick={onSearch} pressed={searching}>
            <Search size={20} />
          </IconButton>
        )}
        <IconButton description={t('refresh')} onClick={onRefresh} disabled={!online}>
          <RefreshCw size={19} className={busy ? 'spin' : ''} />
        </IconButton>
      </div>
    </header>
  );
}

function ThreadPin({
  overview,
  area,
  route,
  t,
  selection,
}: {
  overview: TopicsOverview;
  area?: TopicDistrict;
  route: TopicRoute;
  t: Copy;
  selection?: string;
}) {
  const total =
    area?.equipmentCount ??
    overview.districts.reduce((sum, current) => sum + current.equipmentCount, 0);
  const active =
    area?.activeCount ?? overview.districts.reduce((sum, current) => sum + current.activeCount, 0);
  return (
    <div className="thread-pin">
      <span className="pin-icon">
        <Pin size={16} aria-hidden="true" />
      </span>
      <span className="pin-copy">
        <strong>
          {route.organization
            ? t('records')
            : route.district
              ? t('districtDetails')
              : t('overview')}
        </strong>
        <small>{overview.workspaceName}</small>
      </span>
      <span className="pin-count">
        {(selection || !route.organization) && (
          <span>{selection ?? `${total} ${t('deviceCount')}`}</span>
        )}
        {!route.organization && (
          <span className="pin-active">
            <i />
            {active} {t('inRepair')}
          </span>
        )}
      </span>
    </div>
  );
}

function Timeline({
  items,
  overview,
  t,
  recent,
}: {
  items: TopicMessage[];
  overview: TopicsOverview;
  t: Copy;
  recent: boolean;
}) {
  return (
    <div className="timeline" aria-label={t(recent ? 'overview' : 'records')}>
      {items.map((message, index) => (
        <Fragment key={message.id}>
          {(index === 0 || dayKey(message.createdAt) !== dayKey(items[index - 1].createdAt)) && (
            <div className="day-tag">
              <time dateTime={dayKey(message.createdAt)}>
                {dayLabel(message.createdAt, t, overview.locale)}
              </time>
            </div>
          )}
          <MessageCard
            message={message}
            t={t}
            demo={overview.demo}
            recent={recent}
            eager={index === 0}
          />
        </Fragment>
      ))}
    </div>
  );
}

interface ThreadProps {
  overview: TopicsOverview;
  area?: TopicDistrict;
  route: TopicRoute;
  t: Copy;
  online: boolean;
  busy: boolean;
  epoch: number;
  viewer: string;
  refresh: () => void;
}

function Conversation({
  overview,
  area,
  route,
  t,
  online,
  busy,
  epoch,
  viewer,
  refresh,
}: ThreadProps) {
  const view = `conversation:${route.district}:${route.organization}`;
  const [searching, setSearching] = useViewState(`${view}:search-open`, false);
  const [input, setInput] = useViewState(`${view}:search`, '');
  const search = useDebounce(input);
  const params = new URLSearchParams({
    district: route.district!,
    organization: route.organization!,
    q: search,
  });
  const path = `/api/topics/messages?${params}`;
  const head = useResource<TopicMessagePage>(path, viewer, epoch);
  const [archive, setArchive] = useViewState(`${view}:archive`, {
    path,
    pages: [] as TopicMessagePage[],
  });
  const pages = archive.path === path ? archive.pages : [];
  const setPages = (pages: TopicMessagePage[]) => setArchive({ path, pages });
  const [loadingMore, setLoadingMore] = useState(false);
  const [olderError, setOlderError] = useState<string>();
  const [nearBottom, setNearBottom] = useState(true);
  const [orgName, setOrgName] = useState<string>();
  const scroll = useRef<HTMLDivElement>(null);
  const olderRequest = useRef<AbortController>(null);
  const anchor = useRef<number | null>(null);
  const lastPath = useRef(path);
  const pendingScroll = useRef(rememberedView<number | null>(`${view}:scroll`, null));
  const stick = useRef(pendingScroll.current === null);
  const first = head.value?.items[0];
  const visible = new Map<string, TopicMessage>();
  for (const page of [...pages, ...(head.value ? [head.value] : [])])
    for (const item of page.items) visible.set(item.id, item);
  const items = [...visible.values()]
    .sort((a, b) => Number(a.orderNumber) - Number(b.orderNumber))
    .map((message) => {
      const detail = cachedDevice(viewer, message.id);
      if (!detail || detail.version < message.version) return message;
      // Immediately reflect reads/repairs even in older, already loaded pages.
      return {
        ...message,
        version: detail.version,
        status: detail.status,
        unread: false,
        issue: detail.issue.slice(0, TOPICS_PREVIEW_TEXT_LIMIT),
        repairNote: detail.repairNote.slice(0, TOPICS_PREVIEW_TEXT_LIMIT),
        serialNumber: detail.serialNumber,
        photoUrl: detail.photoUrl,
        name: detail.name,
      };
    });
  const before = pages.length ? pages.at(-1)?.before : head.value?.before;
  const name =
    first?.organizationName ||
    orgName ||
    (route.organization === TOPICS_NO_ORGANIZATION ? t('noOrganization') : t('organizations'));
  useEffect(() => {
    if (first?.organizationName) setOrgName(first.organizationName);
  }, [first?.organizationName]);
  useEffect(() => {
    setLoadingMore(false);
    setOlderError(undefined);
    return () => olderRequest.current?.abort();
  }, [path]);
  useLayoutEffect(() => {
    const node = scroll.current;
    if (!node) return;
    if (lastPath.current !== path) {
      lastPath.current = path;
      pendingScroll.current = null;
      anchor.current = null;
      stick.current = true;
    }
    if (!head.value) return;
    if (pendingScroll.current !== null) {
      node.scrollTop = pendingScroll.current;
      pendingScroll.current = null;
    } else if (anchor.current !== null) {
      node.scrollTop = Math.max(0, node.scrollHeight - anchor.current);
      anchor.current = null;
    } else if (stick.current) node.scrollTop = node.scrollHeight;
  }, [head.value, archive, path]);
  const jumpLatest = () => {
    stick.current = true;
    setPages([]);
    setOlderError(undefined);
    if (scroll.current) scroll.current.scrollTop = scroll.current.scrollHeight;
  };
  const earlier = async () => {
    if (!before || loadingMore || !online) return;
    const request = new AbortController();
    olderRequest.current = request;
    setLoadingMore(true);
    setOlderError(undefined);
    try {
      const data = await requestTopics<TopicMessagePage>(
        path + '&before=' + encodeURIComponent(before),
        viewer,
        { signal: request.signal },
      );
      if (request.signal.aborted) return;
      if (scroll.current) anchor.current = scroll.current.scrollHeight - scroll.current.scrollTop;
      setPages([...pages, data]);
    } catch (error) {
      if (!request.signal.aborted) setOlderError((error as Error).message);
    } finally {
      if (!request.signal.aborted) setLoadingMore(false);
    }
  };
  const toggleSearch = () => {
    if (searching) setInput('');
    setSearching(!searching);
  };
  return (
    <main className="thread" aria-label={t('feed')}>
      <ThreadBar
        area={area}
        name={name}
        route={route}
        t={t}
        online={online}
        busy={busy || head.pending}
        onRefresh={refresh}
        onSearch={toggleSearch}
        searching={searching}
        locale={overview.locale}
      />
      <ThreadPin
        overview={overview}
        area={area}
        route={route}
        t={t}
        selection={
          head.value
            ? `${items.length}${before ? '+' : ''} ${t(search ? 'searchResults' : 'deviceCount')}`
            : undefined
        }
      />
      {searching && (
        <div className="thread-search">
          <SearchBox label={t('searchDevices')} value={input} onChange={setInput} t={t} autoFocus />
        </div>
      )}
      <div
        className="messages-scroll"
        ref={scroll}
        onScroll={() => {
          const node = scroll.current!;
          const near = node.scrollHeight - node.scrollTop - node.clientHeight < 110;
          stick.current = near;
          setNearBottom(near);
          if (head.value) rememberView(`${view}:scroll`, near ? null : node.scrollTop);
        }}
      >
        {head.error && <RetryNotice message={head.error.message} t={t} retry={refresh} />}
        {!head.value && !head.error && <Skeletons count={3} type="message" label={t('loading')} />}
        {before && (
          <div className="earlier">
            <button type="button" onClick={() => void earlier()} disabled={loadingMore || !online}>
              <Clock3 size={15} />
              {t(loadingMore ? 'loading' : 'earlier')}
            </button>
          </div>
        )}
        {olderError && <RetryNotice message={olderError} t={t} retry={() => void earlier()} />}
        {head.value && items.length === 0 && (
          <EmptyState
            title={search ? t('noMatches') : t('emptyThread')}
            description={!search ? t('emptyHint') : undefined}
          />
        )}
        <Timeline items={items} overview={overview} t={t} recent={false} />
      </div>
      {(!nearBottom || pages.length > 0) && (
        <IconButton className="jump-latest" description={t('toLatest')} onClick={jumpLatest}>
          <ArrowDown size={22} />
        </IconButton>
      )}
    </main>
  );
}

export function Thread(props: ThreadProps) {
  if (props.route.organization)
    return <Conversation key={`${props.route.district}:${props.route.organization}`} {...props} />;
  return <RecentFeed key={props.route.district ?? 'recent'} {...props} />;
}

function RecentFeed({ overview, area, route, t, online, busy, refresh }: ThreadProps) {
  const scroll = useListScroll('recent-scroll', true, !route.district);
  return (
    <main className="thread" aria-label={t('feed')}>
      <ThreadBar
        area={area}
        route={route}
        t={t}
        online={online}
        busy={busy}
        onRefresh={refresh}
        locale={overview.locale}
      />
      <ThreadPin overview={overview} area={area} route={route} t={t} />
      <div
        className={`messages-scroll ${route.district ? 'thread-welcome' : ''}`}
        {...(!route.district ? scroll : {})}
      >
        {route.district ? (
          <div className="welcome-card">
            <FolderOpen size={40} strokeWidth={1.35} />
            <h2>{t('chooseOrganization')}</h2>
            <p>{t('pickHint')}</p>
          </div>
        ) : overview.recent.length ? (
          <Timeline items={overview.recent} overview={overview} t={t} recent />
        ) : (
          <EmptyState title={t('emptyFeed')} description={t('emptyHint')} />
        )}
      </div>
    </main>
  );
}
