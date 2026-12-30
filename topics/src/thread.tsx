import {
  Fragment,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';
import {
  ArrowDown,
  ArrowLeft,
  Camera,
  Check,
  CheckCheck,
  ChevronRight,
  Clock3,
  FileCheck2,
  FolderOpen,
  RefreshCw,
  Search,
  Sparkles,
  Wrench,
} from 'lucide-react';
import { hasAiDraft } from '@/lib/ai-fields';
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
import { MessageMenu, type MenuAction } from './message-menu';
import { rememberedView, rememberView, useListScroll, useViewState } from './view-state';
import {
  EmptyState,
  IconButton,
  RetryNotice,
  SearchBox,
  Skeletons,
  StatusPill,
  TopicAvatar,
} from './ui';

// Telegram's fixed name-colour palette. Each organization keeps one colour, so
// a sender is recognisable at a glance in the mixed district feed.
const NAME_TONES = ['#e17076', '#faa774', '#a695e7', '#7bc862', '#6ec9cb', '#65aadd', '#ee7aae'];

function nameTone(key: string) {
  let hash = 0;
  for (const char of key) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return NAME_TONES[hash % NAME_TONES.length];
}

export function MessageCard({
  message,
  t,
  demo,
  recent,
  eager,
  grouped,
  locale,
  districtWide,
  contractList = false,
}: {
  message: TopicMessage;
  t: Copy;
  demo: boolean;
  recent: boolean;
  eager?: boolean;
  grouped?: boolean;
  districtWide?: boolean;
  contractList?: boolean;
  locale: TopicsOverview['locale'];
}) {
  const open = () =>
    openDevice({
      district: topicDistrictKey(message.districtId),
      organization: districtWide
        ? TOPICS_ALL_ORGANIZATIONS
        : topicOrganizationKey(message.organizationId),
      device: message.id,
      contracts: contractList ? true : undefined,
    });
  const receipt = makePhoto(message.receiptUrl, `${t('handoverPhoto')} · #${message.orderNumber}`);
  const sender = message.organizationName || t('noOrganization');
  const showSender = recent || districtWide;
  const tone = nameTone(message.organizationId ?? sender);
  const read = !message.unread;
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const press = useRef<number | undefined>(undefined);
  const pressStart = useRef<{ x: number; y: number } | null>(null);
  // Uzoq bosishdan keyin keladigan “click” ochilishni ikkinchi marta boshlamasin.
  const longPressed = useRef(false);
  const cancelPress = () => {
    window.clearTimeout(press.current);
    pressStart.current = null;
  };
  const copy = (value: string) => void navigator.clipboard?.writeText(value).catch(() => {});
  const actions: MenuAction[] = [
    { label: t('details'), onSelect: open },
    { label: t('copyOrder'), onSelect: () => copy(message.orderNumber) },
    ...(message.serialNumber
      ? [{ label: t('copySerial'), onSelect: () => copy(message.serialNumber!) }]
      : []),
  ];
  const onOpenClick = () => {
    if (longPressed.current) {
      longPressed.current = false;
      return;
    }
    open();
  };
  return (
    <article
      className={`message-card${message.contract ? ' is-contract' : ''}${grouped ? ' is-grouped' : ''}`}
      style={{ '--name': tone } as CSSProperties}
      onContextMenu={(event) => {
        event.preventDefault();
        setMenu({ x: event.clientX, y: event.clientY });
      }}
      onPointerDown={(event) => {
        // Har yangi bosishda eski “uzoq bosish” belgisini tozalaymiz: aks holda keyingi oddiy bosish yutiladi.
        longPressed.current = false;
        if (event.pointerType !== 'touch') return;
        cancelPress();
        const { clientX: x, clientY: y } = event;
        pressStart.current = { x, y };
        press.current = window.setTimeout(() => {
          longPressed.current = true;
          setMenu({ x, y });
        }, 500);
      }}
      onPointerUp={cancelPress}
      onPointerCancel={cancelPress}
      onPointerLeave={cancelPress}
      onPointerMove={(event) => {
        // Barmoq siljisa, bu uzoq bosish emas: menyu ochilmaydi.
        const start = pressStart.current;
        if (start && Math.hypot(event.clientX - start.x, event.clientY - start.y) > 10) cancelPress();
      }}
    >
      <DevicePhoto url={message.photoUrl} name={message.name} t={t} demo={demo} eager={eager} />
      <div className="bubble-body">
        {showSender && !grouped && <p className="bubble-sender">{sender}</p>}
        <div className="bubble-head">
          <span className="order-id">#{message.orderNumber}</span>
          <StatusPill status={message.status} t={t} />
        </div>
        <h3 className="bubble-title">{message.name}</h3>
        {message.serialNumber && (
          <p className="bubble-serial">
            {t('serial')}: {message.serialNumber}
          </p>
        )}
        <p className="bubble-text">
          <b>{t('fault')}:</b> {message.issue || t('noFault')}
        </p>
        {hasAiDraft(message) && (
          <div className="bubble-ai" data-testid="topic-ai-suggestion">
            <div>
              <Sparkles size={14} aria-hidden="true" />
              <strong>{t('aiSuggestion')}</strong>
              <span>{t(message.aiStatus === 'approved' ? 'aiStatusApproved' : message.aiStatus === 'rejected' ? 'aiStatusRejected' : 'aiStatusDraft')}</span>
            </div>
            {(message.modelAi || message.descriptionAi) && (
              <p>{message.modelAi || message.descriptionAi}</p>
            )}
            <small>
              {[message.aiActorName && `${t('aiBy')}: ${message.aiActorName}`, message.aiClientName || message.aiSource]
                .filter(Boolean)
                .join(' · ')}
            </small>
          </div>
        )}
        {message.contract && (
          <div className="bubble-quote is-contract">
            <FileCheck2 size={15} aria-hidden="true" />
            <div>
              <strong>{t('contractIssued')}</strong>
              <time dateTime={message.contract.issuedAt}>
                {displayDate(message.contract.issuedAt, locale)}
              </time>
              {message.contract.note && <p>{message.contract.note}</p>}
            </div>
          </div>
        )}
        {message.repairNote && (
          <blockquote className="bubble-quote">
            <Wrench size={14} aria-hidden="true" />
            <p>
              <b>{t('repair')}:</b> {message.repairNote}
            </p>
          </blockquote>
        )}
        {message.status === 'returned' && (receipt || message.returnedAt) && (
          <div className="bubble-quote is-handover">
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
        <div className="bubble-foot">
          <time dateTime={message.createdAt}>{shortTime(message.createdAt)}</time>
          <span
            className={`bubble-ticks${read ? ' is-read' : ''}`}
            title={read ? t('read') : t('unread')}
          >
            {read ? <CheckCheck size={15} aria-hidden="true" /> : <Check size={15} aria-hidden="true" />}
            <span className="sr-only">{read ? t('read') : t('unread')}</span>
          </span>
        </div>
      </div>
      <button
        className="bubble-action"
        type="button"
        onClick={onOpenClick}
        aria-label={`${message.name} · ${t('record')} #${message.orderNumber}`}
        aria-description={
          message.unread ? `${t(message.status)} · ${t('unread')}` : t(message.status)
        }
      >
        {t('details')}
        <ChevronRight size={15} aria-hidden="true" />
      </button>
      {menu && (
        <MessageMenu
          x={menu.x}
          y={menu.y}
          label={t('messageActions')}
          actions={actions}
          onClose={() => setMenu(null)}
        />
      )}
    </article>
  );
}

function ThreadBar({
  area,
  name,
  subtitle,
  t,
  locale,
  online,
  busy,
  kind,
  onRefresh,
  onSearch,
  searching,
  actions,
}: {
  area?: TopicDistrict;
  name: string;
  subtitle?: string;
  t: Copy;
  locale: TopicsOverview['locale'];
  online: boolean;
  busy: boolean;
  kind: 'organization' | 'feed';
  onRefresh: () => void;
  onSearch?: () => void;
  searching?: boolean;
  actions?: ReactNode;
}) {
  const line = [area && districtLabel(area.name, locale), subtitle].filter(Boolean).join(' · ');
  return (
    <header className="feed-bar">
      <IconButton description={t('previous')} onClick={goParent} className="pane-back">
        <ArrowLeft size={21} />
      </IconButton>
      <TopicAvatar kind={kind} />
      <div className="feed-bar-copy">
        <h2 tabIndex={-1} data-pane-heading title={name}>
          {name}
        </h2>
        {line && <p>{line}</p>}
      </div>
      <div className="feed-bar-actions">
        {onSearch && (
          <IconButton description={t('search')} onClick={onSearch} pressed={searching}>
            <Search size={19} />
          </IconButton>
        )}
        {actions}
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
  // Oldest first, so the unread boundary is the first unread item in order.
  const firstUnread = items.findIndex((item) => item.unread);
  const grouping = recent || !!districtWide;
  return (
    <div className="feed-timeline" aria-label={t(recent ? 'overview' : 'records')}>
      {items.map((message, index) => {
        const previous = items[index - 1];
        const newDay = index === 0 || dayKey(message.createdAt) !== dayKey(previous.createdAt);
        // Consecutive messages from one organization are grouped like a chat burst.
        const grouped =
          grouping &&
          !newDay &&
          message.organizationId === previous.organizationId &&
          message.organizationName === previous.organizationName;
        return (
          <Fragment key={message.id}>
            {newDay && (
              <div className="feed-day">
                <time dateTime={dayKey(message.createdAt)}>
                  {dayLabel(message.createdAt, t, overview.locale)}
                </time>
              </div>
            )}
            {index === firstUnread && (
              <div className="feed-unread" role="separator">
                <span>{t('newMessages')}</span>
              </div>
            )}
            <MessageCard
              message={message}
              t={t}
              demo={overview.demo}
              recent={recent}
              districtWide={districtWide}
              grouped={grouped}
              eager={index === 0}
              locale={overview.locale}
            />
          </Fragment>
        );
      })}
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

function FilterChip({
  active,
  onClick,
  dot,
  children,
}: {
  active: boolean;
  onClick: () => void;
  dot?: EquipmentStatus;
  children: ReactNode;
}) {
  return (
    <button type="button" className="feed-chip" aria-pressed={active} onClick={onClick}>
      {dot && <i className={`feed-dot status-${dot}`} aria-hidden="true" />}
      {children}
    </button>
  );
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
  const unreadCount = items.filter((item) => item.unread).length;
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
  const countLine = head.value
    ? [
        `${items.length}${before ? '+' : ''} ${t(filtered ? 'searchResults' : 'deviceCount')}`,
        unreadCount > 0 && `${unreadCount} ${t('unread').toLowerCase()}`,
      ]
        .filter(Boolean)
        .join(' · ')
    : t('records');
  return (
    <>
      <ThreadBar
        area={area}
        name={name}
        subtitle={countLine}
        t={t}
        online={online}
        busy={busy || head.pending}
        kind="organization"
        onRefresh={refresh}
        onSearch={toggleSearch}
        searching={searching}
        locale={overview.locale}
        actions={
          !districtWide && (
            <IconButton
              description={t(readPending ? 'markingRead' : 'markAllRead')}
              onClick={() => void markAll()}
              disabled={readPending || !online}
            >
              <CheckCheck size={19} />
            </IconButton>
          )
        }
      />
      <div className="feed-chips" role="group" aria-label={t('statusFilter')}>
        <FilterChip
          active={!status && !contract}
          onClick={() => {
            setStatus('');
            setContract('');
          }}
        >
          {t('all')}
        </FilterChip>
        {EQUIPMENT_STATUSES.map((value) => (
          <FilterChip
            key={value}
            dot={value}
            active={status === value}
            onClick={() => setStatus(status === value ? '' : value)}
          >
            {t(value)}
          </FilterChip>
        ))}
        <span className="feed-chip-sep" aria-hidden="true" />
        <FilterChip
          active={contract === 'issued'}
          onClick={() => setContract(contract === 'issued' ? '' : 'issued')}
        >
          {t('contractIssued')}
        </FilterChip>
        <FilterChip
          active={contract === 'pending'}
          onClick={() => setContract(contract === 'pending' ? '' : 'pending')}
        >
          {t('contractPending')}
        </FilterChip>
      </div>
      {readFeedback && (
        <p
          className={`feed-notice${readFeedback.error ? ' is-error' : ''}`}
          role={readFeedback.error ? 'alert' : 'status'}
        >
          {readFeedback.text}
        </p>
      )}
      {searching && (
        <div className="feed-search">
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
        className="feed-scroll"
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
          <div className="feed-earlier">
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
        <IconButton className="feed-jump" description={t('toLatest')} onClick={jumpLatest}>
          <ArrowDown size={22} />
          {unreadCount > 0 && (
            <span className="feed-jump-count" aria-hidden="true">
              {unreadCount > 99 ? '99+' : unreadCount}
            </span>
          )}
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
        kind="feed"
        onRefresh={refresh}
        locale={overview.locale}
      />
      {route.district ? (
        <div className="feed-scroll feed-welcome">
          <div className="welcome-card">
            <FolderOpen size={40} strokeWidth={1.35} />
            <h2>{t('chooseOrganization')}</h2>
            <p>{t('pickHint')}</p>
          </div>
        </div>
      ) : (
        <div className="feed-scroll" {...scroll}>
          {overview.recent.length ? (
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
      )}
    </>
  );
}
