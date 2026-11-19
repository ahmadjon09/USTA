import { Fragment, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  Camera,
  CheckCheck,
  FileCheck2,
  ChevronRight,
  Clock3,
  FolderOpen,
  RefreshCw,
  Search,
  Wrench,
} from 'lucide-react';
import type {
  TopicDistrict,
  TopicContractFilter,
  TopicMessage,
  TopicMessagePage,
  TopicReadResult,
  TopicsOverview,
} from '@/lib/topics';
import { EQUIPMENT_STATUSES, type EquipmentStatus } from '@/lib/types';
import {
  TOPICS_ALL_ORGANIZATIONS,
  TOPICS_NO_ORGANIZATION,
  topicDistrictKey,
  topicOrganizationKey,
} from '@/lib/topics';
import { displayDate, districtLabel, dayKey, dayLabel, shortTime, type Copy } from './copy';
import {
  confirmScopeRead,
  presentMessage,
  requestStamp,
  requestTopics,
  useDebounce,
  useResource,
} from './data';
import { DevicePhoto, makePhoto, PhotoThumb } from './photo';
import { goParent, openDevice, type TopicRoute } from './location';
import { rememberedView, rememberView, useListScroll, useViewState } from './view-state';
import { EmptyState, IconButton, RetryNotice, SearchBox, Skeletons, StatusPill } from './ui';

export function MessageCard({
  message,
  t,
  demo,
  recent,
  eager,
  locale,
  districtWide,
}: {
  message: TopicMessage;
  t: Copy;
  demo: boolean;
  recent: boolean;
  eager?: boolean;
  districtWide?: boolean;
  locale: TopicsOverview['locale'];
}) {
  const open = () =>
    openDevice({
      district: topicDistrictKey(message.districtId),
      organization: districtWide
        ? TOPICS_ALL_ORGANIZATIONS
        : topicOrganizationKey(message.organizationId),
      device: message.id,
    });
  const receipt = makePhoto(message.receiptUrl, `${t('handoverPhoto')} · #${message.orderNumber}`);
  return (
    <article className={`message-card${message.contract ? ' contract-issued' : ''}`}>
      {(recent || districtWide) && (
        <p className="message-sender">
          <span className="sender-dot" aria-hidden="true" />
          {message.organizationName || t('noOrganization')}
        </p>
      )}
      <div className="message-main">
        <DevicePhoto url={message.photoUrl} name={message.name} t={t} demo={demo} eager={eager} />
        <div className="message-copy">
          <div className="message-meta">
            <span className="order-id">#{message.orderNumber}</span>
            <StatusPill status={message.status} t={t} />
          </div>
          <h3 className="message-name">{message.name}</h3>
          {message.serialNumber && (
            <p className="message-serial">
              {t('serial')}: {message.serialNumber}
            </p>
          )}
          <p className="issue-preview">
            <b>{t('fault')}:</b> {message.issue || t('noFault')}
          </p>
        </div>
      </div>
      {message.contract && (
        <div className="message-contract">
          <span className="contract-label">
            <FileCheck2 size={15} aria-hidden="true" />
            {t('contractIssued')}
          </span>
          <time dateTime={message.contract.issuedAt}>
            {displayDate(message.contract.issuedAt, locale)}
          </time>
          {message.contract.note && <p>{message.contract.note}</p>}
        </div>
      )}
      {message.repairNote && (
        <div className="message-note">
          <Wrench size={14} aria-hidden="true" />
          <p>
            <b>{t('repair')}:</b> {message.repairNote}
          </p>
        </div>
      )}
      {message.status === 'returned' && (receipt || message.returnedAt) && (
        <div className="message-handover">
          {receipt && <PhotoThumb photos={[receipt]} t={t} />}
          <div>
            <strong>
              {receipt ? (
                <Camera size={14} aria-hidden="true" />
              ) : (
                <CheckCheck size={15} aria-hidden="true" />
              )}
              {t(receipt ? 'handoverPhoto' : 'handedAt')}
            </strong>
            {message.returnedAt && (
              <time dateTime={message.returnedAt}>
                {displayDate(message.returnedAt, locale)} · {shortTime(message.returnedAt)}
              </time>
            )}
          </div>
        </div>
      )}
      <footer className="message-footer">
        <button
          className="message-link"
          type="button"
          onClick={open}
          aria-label={`${message.name} · ${t('record')} #${message.orderNumber}`}
          aria-description={
            message.unread ? `${t(message.status)} · ${t('unread')}` : t(message.status)
          }
        >
          {t('details')} <ChevronRight size={15} aria-hidden="true" />
        </button>
        <span className="message-time">
          <time dateTime={message.createdAt}>{shortTime(message.createdAt)}</time>
          {message.unread ? (
            <span className="unread-dot" title={t('unread')} />
          ) : (
            <CheckCheck size={15} aria-hidden="true" />
          )}
        </span>
      </footer>
    </article>
  );
}

function ThreadBar({
  area,
  name,
  t,
  locale,
  online,
  busy,
  onRefresh,
  onSearch,
  searching,
}: {
  area?: TopicDistrict;
  name: string;
  t: Copy;
  locale: TopicsOverview['locale'];
  online: boolean;
  busy: boolean;
  onRefresh: () => void;
  onSearch?: () => void;
  searching?: boolean;
}) {
  return (
    <header className="thread-header">
      {onSearch && (
        <IconButton description={t('previous')} onClick={goParent} className="pane-back">
          <ArrowLeft size={21} />
        </IconButton>
      )}
      <div className="thread-heading">
        {area && <p className="eyebrow">{districtLabel(area.name, locale)}</p>}
        <h2 tabIndex={-1} data-pane-heading title={name}>
          {name}
        </h2>
      </div>
      <div className="thread-controls">
        {onSearch && (
          <IconButton description={t('search')} onClick={onSearch} pressed={searching}>
            <Search size={19} />
          </IconButton>
        )}
        <IconButton description={t('refresh')} onClick={onRefresh} disabled={!online}>
          <RefreshCw size={18} className={busy ? 'spin' : ''} />
        </IconButton>
      </div>
    </header>
  );
}

function Timeline({
  items,
  overview,
  t,
  recent,
  districtWide,
}: {
  items: TopicMessage[];
  overview: TopicsOverview;
  t: Copy;
  recent: boolean;
  districtWide?: boolean;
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
            districtWide={districtWide}
            eager={index === 0}
            locale={overview.locale}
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
  inactive: boolean;
  overviewStarted: number;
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
  const [status, setStatus] = useViewState<EquipmentStatus | ''>(`${view}:status`, '');
  const [contract, setContract] = useViewState<TopicContractFilter | ''>(`${view}:contract`, '');
  const districtWide = route.organization === TOPICS_ALL_ORGANIZATIONS;
  const [input, setInput] = useViewState(`${view}:search`, '');
  const [focusSearch, setFocusSearch] = useState(false);
  const [readPending, setReadPending] = useState(false);
  const [readFeedback, setReadFeedback] = useState<{ error: boolean; text: string }>();
  const marking = useRef(false);
  const search = useDebounce(input);
  const params = new URLSearchParams({
    district: route.district!,
    organization: route.organization!,
    q: search,
  });
  if (status) params.set('status', status);
  if (contract) params.set('contract', contract);
  const filtered = !!(search || status || contract);
  const path = `/api/topics/messages?${params}`;
  const head = useResource<TopicMessagePage>(path, viewer, epoch);
  const [archive, setArchive] = useViewState(`${view}:archive`, {
    path,
    pages: [] as Array<TopicMessagePage & { started: number }>,
  });
  const pages = archive.path === path ? archive.pages : [];
  const setPages = (pages: typeof archive.pages) => setArchive({ path, pages });
  const [loadingMore, setLoadingMore] = useState(false);
  const [olderError, setOlderError] = useState<string>();
  const [nearBottom, setNearBottom] = useState(true);
  const [orgName, setOrgName] = useViewState(`${view}:name`, '');
  const scroll = useRef<HTMLDivElement>(null);
  const olderRequest = useRef<AbortController>(null);
  const anchor = useRef<number | null>(null);
  const lastPath = useRef(path);
  const pendingScroll = useRef(rememberedView<number | null>(`${view}:scroll`, null));
  const stick = useRef(pendingScroll.current === null);
  const first = head.value?.items[0];
  const visible = new Map<string, TopicMessage>();
  for (const page of pages)
    for (const item of page.items) visible.set(item.id, presentMessage(item, viewer, page.started));
  for (const item of head.value?.items ?? [])
    visible.set(item.id, presentMessage(item, viewer, head.started));
  const items = [...visible.values()]
    .filter(
      (item) =>
        (!status || item.status === status) &&
        (!contract || Boolean(item.contract) === (contract === 'issued')),
    )
    .sort((a, b) => Number(a.orderNumber) - Number(b.orderNumber));
  const before = pages.length ? pages.at(-1)?.before : head.value?.before;
  const name = districtWide
    ? t('districtDevices')
    : first?.organizationName ||
      orgName ||
      (route.organization === TOPICS_NO_ORGANIZATION ? t('noOrganization') : t('organizations'));
  useEffect(() => {
    if (!districtWide && first?.organizationName) setOrgName(first.organizationName);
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
    if (!before || loadingMore || !online || marking.current) return;
    const request = new AbortController();
    olderRequest.current = request;
    setLoadingMore(true);
    setOlderError(undefined);
    const started = requestStamp();
    try {
      const data = await requestTopics<TopicMessagePage>(
        path + '&before=' + encodeURIComponent(before),
        viewer,
        { signal: request.signal },
      );
      if (request.signal.aborted) return;
      if (scroll.current) anchor.current = scroll.current.scrollHeight - scroll.current.scrollTop;
      setPages([...pages, { ...data, started }]);
    } catch (error) {
      if (!request.signal.aborted) setOlderError((error as Error).message);
    } finally {
      if (!request.signal.aborted) setLoadingMore(false);
    }
  };
  const toggleSearch = () => {
    if (searching) setInput('');
    setFocusSearch(!searching);
    setSearching(!searching);
  };
  const markAll = async () => {
    if (!online || marking.current) return;
    marking.current = true;
    setReadPending(true);
    setReadFeedback(undefined);
    const started = requestStamp();
    try {
      const result = await requestTopics<TopicReadResult>('/api/topics/read', viewer, {
        method: 'POST',
        body: JSON.stringify({ district: route.district, organization: route.organization }),
      });
      confirmScopeRead(viewer, route.district!, route.organization!, started, result);
      // Re-fetch authoritative parent badge counts, including sibling groups.
      refresh();
      setReadFeedback({ error: false, text: t(result.marked ? 'markedRead' : 'noUnread') });
    } catch (error) {
      setReadFeedback({ error: true, text: (error as Error).message });
    } finally {
      marking.current = false;
      setReadPending(false);
    }
  };
  return (
    <>
      <ThreadBar
        area={area}
        name={name}
        t={t}
        online={online}
        busy={busy || head.pending}
        onRefresh={refresh}
        onSearch={toggleSearch}
        searching={searching}
        locale={overview.locale}
      />
      <div className="thread-tools">
        <p>
          {head.value
            ? `${items.length}${before ? '+' : ''} ${t(filtered ? 'searchResults' : 'deviceCount')}`
            : t('records')}
        </p>
        {!districtWide && (
          <button
            className="read-all"
            type="button"
            disabled={readPending || !online}
            onClick={() => void markAll()}
          >
            <CheckCheck size={18} aria-hidden="true" />
            {t(readPending ? 'markingRead' : 'markAllRead')}
          </button>
        )}
      </div>
      {readFeedback && (
        <p
          className={`read-feedback${readFeedback.error ? ' is-error' : ''}`}
          role={readFeedback.error ? 'alert' : 'status'}
        >
          {readFeedback.text}
        </p>
      )}
      <div className="thread-filters">
        <label>
          {t('statusFilter')}
          <select
            value={status}
            onChange={(event) => setStatus(event.currentTarget.value as typeof status)}
          >
            <option value="">{t('all')}</option>
            {EQUIPMENT_STATUSES.map((value) => (
              <option key={value} value={value}>
                {t(value)}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t('contract')}
          <select
            value={contract}
            onChange={(event) => setContract(event.currentTarget.value as typeof contract)}
          >
            <option value="">{t('all')}</option>
            <option value="issued">{t('contractIssued')}</option>
            <option value="pending">{t('contractPending')}</option>
          </select>
        </label>
      </div>
      {searching && (
        <div className="thread-search">
          <SearchBox
            label={t('searchDevices')}
            value={input}
            onChange={setInput}
            t={t}
            autoFocus={focusSearch}
          />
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
            <button
              type="button"
              onClick={() => void earlier()}
              disabled={loadingMore || !online || readPending}
            >
              <Clock3 size={15} />
              {t(loadingMore ? 'loading' : 'earlier')}
            </button>
          </div>
        )}
        {olderError && <RetryNotice message={olderError} t={t} retry={() => void earlier()} />}
        {head.value && items.length === 0 && (
          <EmptyState
            title={filtered ? t('noMatches') : t('emptyThread')}
            description={!filtered ? t('emptyHint') : undefined}
          />
        )}
        <Timeline
          items={items}
          overview={overview}
          t={t}
          recent={false}
          districtWide={districtWide}
        />
      </div>
      {(!nearBottom || pages.length > 0) && (
        <IconButton className="jump-latest" description={t('toLatest')} onClick={jumpLatest}>
          <ArrowDown size={22} />
        </IconButton>
      )}
    </>
  );
}

export function Thread(props: ThreadProps) {
  return (
    <main
      className="thread"
      data-pane="thread"
      aria-label={props.t('feed')}
      inert={props.inactive}
      aria-hidden={props.inactive || undefined}
    >
      {props.route.organization ? (
        <Conversation key={`${props.route.district}:${props.route.organization}`} {...props} />
      ) : (
        <RecentFeed key={props.route.district ?? 'recent'} {...props} />
      )}
    </main>
  );
}

function RecentFeed({
  overview,
  overviewStarted,
  viewer,
  area,
  route,
  t,
  online,
  busy,
  refresh,
}: ThreadProps) {
  const scroll = useListScroll('recent-scroll', true, !route.district);
  return (
    <>
      <ThreadBar
        area={area}
        name={route.district ? t('records') : t('overview')}
        t={t}
        online={online}
        busy={busy}
        onRefresh={refresh}
        locale={overview.locale}
      />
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
          <Timeline
            items={overview.recent.map((item) => presentMessage(item, viewer, overviewStarted))}
            overview={overview}
            t={t}
            recent
          />
        ) : (
          <EmptyState title={t('emptyFeed')} description={t('emptyHint')} />
        )}
      </div>
    </>
  );
}
