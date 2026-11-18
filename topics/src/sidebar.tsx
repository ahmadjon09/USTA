import {
  ArrowLeft,
  ArrowUpRight,
  ChevronRight,
  Download,
  LayoutGrid,
  LogOut,
  MapPin,
  MessageSquare,
  Plus,
} from 'lucide-react';
import type {
  TopicDistrict,
  TopicOrganizationPage,
  TopicViewer,
  TopicsOverview,
} from '@/lib/topics';
import { TOPICS_NO_ORGANIZATION_NAME, topicDistrictKey, topicOrganizationKey } from '@/lib/topics';
import { normalizeSearch } from '@/lib/search-normalize';
import type { Locale } from '@/lib/types';
import { goParent, navigateTopic, routeUrl, type TopicRoute } from './location';
import { displayDate, districtLabel, shortTime, dayKey, type Copy } from './copy';
import { useDebounce, useResource } from './data';
import { useListScroll, useViewState } from './view-state';
import {
  Badge,
  BrandMark,
  EmptyState,
  IconButton,
  RetryNotice,
  SearchBox,
  Skeletons,
  TopicAvatar,
} from './ui';

function timeLabel(timestamp: string, locale: Locale) {
  return dayKey(timestamp) === dayKey(Date.now())
    ? shortTime(timestamp)
    : displayDate(timestamp, locale, false);
}

function Account({ viewer, t, logout }: { viewer: TopicViewer; t: Copy; logout: () => void }) {
  const initials = viewer.fullName
    .trim()
    .split(/\s+/u)
    .slice(0, 2)
    .map((word) => word[0]?.toUpperCase())
    .join('');
  return (
    <div className="sidebar-account">
      <span className="account-avatar" aria-hidden="true">
        {initials || 'U'}
      </span>
      <span className="account-copy">
        <strong>{viewer.fullName}</strong>
        <small>{t(viewer.role)}</small>
      </span>
      <IconButton description={t('logout')} onClick={logout}>
        <LogOut size={18} />
      </IconButton>
    </div>
  );
}

export function Rail({ t, install, route }: { t: Copy; install: () => void; route: TopicRoute }) {
  return (
    <aside className="rail" aria-label="Ustaxona">
      <a
        href={routeUrl({})}
        aria-label={t('topicFeed')}
        onClick={(event) => {
          if (!event.metaKey && !event.ctrlKey) {
            event.preventDefault();
            navigateTopic({});
          }
        }}
      >
        <BrandMark />
      </a>
      <nav className="rail-nav" aria-label={t('topics')}>
        <IconButton
          description={t('topics')}
          pressed={!route.district}
          onClick={() => navigateTopic({})}
        >
          <MessageSquare size={23} strokeWidth={1.8} />
        </IconButton>
        <a
          className="icon-action"
          href="/"
          aria-label={t('workspaceHome')}
          title={t('workspaceHome')}
        >
          <LayoutGrid size={21} strokeWidth={1.8} />
        </a>
      </nav>
      <div className="rail-bottom">
        <IconButton description={t('install')} onClick={install}>
          <Download size={21} strokeWidth={1.8} />
        </IconButton>
      </div>
    </aside>
  );
}

const tones = ['blue', 'mint', 'violet', 'amber', 'sky', 'rose'];

function DistrictRows({ areas, locale, t }: { areas: TopicDistrict[]; locale: Locale; t: Copy }) {
  const [input, setInput] = useViewState('district-search', '');
  const [unreadOnly, setUnreadOnly] = useViewState('district-unread-only', false);
  const scroll = useListScroll('district-scroll', true);
  const needle = normalizeSearch(input);
  const districts = [...areas].sort((a, b) => {
    return (
      Number(!a.id) - Number(!b.id) ||
      Number(b.equipmentCount > 0) - Number(a.equipmentCount > 0) ||
      b.equipmentCount - a.equipmentCount ||
      a.name.localeCompare(b.name, 'uz')
    );
  });
  const visible = districts.filter(
    (district) =>
      (!unreadOnly || district.unreadCount > 0) && normalizeSearch(district.name).includes(needle),
  );
  return (
    <>
      <div className="side-title">
        <div>
          <p className="eyebrow">{t('districtsRegion')}</p>
          <h1>{t('topics')}</h1>
        </div>
        <span className="side-title-icon" aria-hidden="true">
          <MapPin size={21} strokeWidth={1.8} />
        </span>
      </div>
      <div className="side-tools">
        <SearchBox label={t('searchDistricts')} value={input} onChange={setInput} t={t} />
        <div className="folder-filters" aria-label={t('topics')}>
          <button type="button" aria-pressed={!unreadOnly} onClick={() => setUnreadOnly(false)}>
            {t('all')}
          </button>
          <button type="button" aria-pressed={unreadOnly} onClick={() => setUnreadOnly(true)}>
            <span className="tiny-dot" />
            {t('unread')}
          </button>
        </div>
      </div>
      <div className="side-list" aria-label={t('topics')} {...scroll}>
        <div className="side-list-caption">
          <span>{t('chooseDistrict')}</span>
          <span>
            {visible.length} {t('regionCount')}
          </span>
        </div>
        {visible.length === 0 && (
          <EmptyState title={input.trim() ? t('noMatches') : t('noUnread')} kind="district" />
        )}
        <ul className="topic-rows">
          {visible.map((area) => {
            const id = topicDistrictKey(area.id);
            const tone = area.id ? tones[districts.indexOf(area) % tones.length] : 'gray';
            const name = districtLabel(area.name, locale);
            return (
              <li key={id}>
                <button
                  type="button"
                  className="topic-row"
                  aria-label={name}
                  aria-description={
                    area.unreadCount ? `${t('unread')}: ${area.unreadCount}` : undefined
                  }
                  onClick={() => navigateTopic({ district: id })}
                >
                  <TopicAvatar kind="district" tone={tone} />
                  <span className="topic-row-copy">
                    <strong>{name}</strong>
                    <small>
                      {area.organizationCount} {t('organizationCount')} <b>·</b>{' '}
                      {area.equipmentCount} {t('deviceCount')}
                    </small>
                  </span>
                  <span className="topic-row-meta">
                    <Badge count={area.unreadCount} label={t('unread')} />
                    <ChevronRight size={16} aria-hidden="true" />
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </>
  );
}

function OrganizationRows({
  area,
  route,
  viewer,
  locale,
  t,
  epoch,
  refresh,
}: {
  area?: TopicDistrict;
  route: TopicRoute;
  viewer: string;
  locale: Locale;
  t: Copy;
  epoch: number;
  refresh: () => void;
}) {
  const stateKey = `organizations:${route.district}`;
  const [input, setInput] = useViewState(`${stateKey}:search`, '');
  const [page, setPage] = useViewState(`${stateKey}:page`, 1);
  const search = useDebounce(input);
  const params = new URLSearchParams({ district: route.district!, page: `${page}`, q: search });
  const groups = useResource<TopicOrganizationPage>(
    `/api/topics/organizations?${params}`,
    viewer,
    epoch,
  );
  const scroll = useListScroll(`${stateKey}:scroll`, !!groups.value, !route.organization);
  const choosePage = (next: number) => {
    setPage(next);
    if (scroll.ref.current?.clientHeight) scroll.ref.current.scrollTop = 0;
  };
  const areaName = area ? districtLabel(area.name, locale) : t('districtDetails');
  return (
    <>
      <div className="side-title has-back">
        <IconButton
          description={t('previous')}
          onClick={() => (route.organization ? navigateTopic({}) : goParent())}
        >
          <ArrowLeft size={22} />
        </IconButton>
        <div>
          <p className="eyebrow" title={areaName}>
            {areaName}
          </p>
          <h1>{t('organizations')}</h1>
        </div>
      </div>
      <div className="side-tools organization-tools">
        <SearchBox
          label={t('searchOrganizations')}
          value={input}
          onChange={(value) => {
            setInput(value);
            choosePage(1);
          }}
          t={t}
        />
      </div>
      <div className="side-list" aria-label={t('organizations')} {...scroll}>
        <div className="side-list-caption">
          <span>{t('districtDescription')}</span>
          {area && <span>{area.organizationCount}</span>}
        </div>
        {groups.error && <RetryNotice message={groups.error.message} t={t} retry={refresh} />}
        {!groups.value && !groups.error && <Skeletons label={t('loading')} />}
        {groups.value?.items.length === 0 && (
          <EmptyState
            title={search ? t('noMatches') : t('emptyArea')}
            description={!search ? t('emptyHint') : undefined}
            kind="organization"
          />
        )}
        <ul className="topic-rows">
          {groups.value?.items.map((group, index) => {
            const id = topicOrganizationKey(group.id);
            const label =
              group.name === TOPICS_NO_ORGANIZATION_NAME ? t('noOrganization') : group.name;
            return (
              <li key={id}>
                <button
                  type="button"
                  className="topic-row organization-row"
                  aria-label={label}
                  aria-description={
                    group.unreadCount ? `${t('unread')}: ${group.unreadCount}` : undefined
                  }
                  aria-current={route.organization === id ? 'page' : undefined}
                  onClick={() =>
                    navigateTopic(
                      { district: route.district, organization: id },
                      !!route.organization,
                    )
                  }
                >
                  <TopicAvatar kind="organization" tone={tones[index % tones.length]} />
                  <span className="topic-row-copy">
                    <strong>{label}</strong>
                    <small>
                      {group.equipmentCount} {t('deviceCount')}
                    </small>
                  </span>
                  <span className="topic-row-meta has-time">
                    <small>{timeLabel(group.latestAt, locale)}</small>
                    <Badge count={group.unreadCount} label={t('unread')} />
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
        {(page > 1 || groups.value?.nextPage) && (
          <div className="group-pagination">
            <IconButton
              description={t('previous')}
              disabled={page === 1}
              onClick={() => choosePage(page - 1)}
            >
              <ArrowLeft size={17} />
            </IconButton>
            <span>{page}</span>
            <IconButton
              description={t('moreGroups')}
              disabled={!groups.value?.nextPage}
              onClick={() => choosePage(page + 1)}
            >
              <ChevronRight size={17} />
            </IconButton>
          </div>
        )}
      </div>
    </>
  );
}

export function Sidebar({
  overview,
  viewer,
  route,
  area,
  t,
  epoch,
  install,
  refresh,
  logout,
}: {
  overview: TopicsOverview;
  viewer: string;
  route: TopicRoute;
  area?: TopicDistrict;
  t: Copy;
  epoch: number;
  install: () => void;
  refresh: () => void;
  logout: () => void;
}) {
  return (
    <aside className="sidebar" aria-label={t('topics')}>
      <div className="sidebar-brand">
        <BrandMark small />
        <span>
          <strong>Ustaxona</strong>
          <small>{t('feed')}</small>
        </span>
        <div className="sidebar-mobile-tools">
          <IconButton description={t('install')} onClick={install}>
            <Download size={19} />
          </IconButton>
          <a
            href="/"
            className="icon-action"
            aria-label={t('workspaceHome')}
            title={t('workspaceHome')}
          >
            <ArrowUpRight size={20} />
          </a>
        </div>
      </div>
      {route.district ? (
        <OrganizationRows
          key={route.district}
          area={area}
          route={route}
          viewer={viewer}
          locale={overview.locale}
          t={t}
          epoch={epoch}
          refresh={refresh}
        />
      ) : (
        <DistrictRows areas={overview.districts} locale={overview.locale} t={t} />
      )}
      <div className="sidebar-bottom">
        <a className="main-shortcut" href="/?modal=add">
          <Plus size={16} />
          {t('newIntake')}
          <ArrowUpRight size={14} />
        </a>
        <Account viewer={overview.viewer} t={t} logout={logout} />
      </div>
    </aside>
  );
}
