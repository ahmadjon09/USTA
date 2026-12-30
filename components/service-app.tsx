'use client';
import { useCallback, useEffect, useState } from 'react';
import { readLocal, writeLocal } from '@/lib/client/storage';
import dynamic from 'next/dynamic';
import { useLocationParams, navigateUrl } from '@/lib/client/navigation';
import {
  QrCode,
  Settings,
  ChevronRight,
  ChevronDown,
  Globe2,
  Bell,
  Menu,
  Plus,
  ArrowRight,
  LifeBuoy,
  Heart,
  MapPin,
  ShieldCheck,
  Download,
  FileSpreadsheet,
  Phone,
  Pencil,
  WifiOff,
  Command,
  Trash2,
  KeyRound,
  LoaderCircle,
} from 'lucide-react';
import type { Bootstrap, EquipmentReference } from '@/lib/types';
import { ACTIVITY_WINDOW_MS } from '@/lib/date-range';
import { api, errorMessage } from '@/lib/client/api';
import { announceSessionChange } from '@/lib/client/session-sync';
import { formatPhone } from '@/lib/utils';
import { useI18n, useRefresh, useSpareParts, useToast } from './providers';
import { useOrganizationDirectory } from './organization-directory-provider';
import { toCyrillic } from '@/lib/i18n';
import { Avatar, Button, SectionHeading, EmptyState, ArrowLink, PoweredBy } from './ui/primitives';
import { LanguageSelect } from './ui/language-select';
import { ThemeSwitch } from './ui/theme-switch';
import { AppSidebar, adminItems } from './sidebar';
import { OrganizationsDirectory } from './organizations-directory';
import { useModalRouter } from './url-modal';
import { StatCards, ReceiptChart, StatusChart, ActivityList } from './dashboard-charts';
import { EquipmentTable } from './equipment-table';
import { RefreshButton } from './refresh-button';
import { MobileTabBar } from './mobile-tabbar';
// Settings (and the print/QR helpers it pulls in) is not part of the first
// paint on a phone, so its chunk loads only when that view is opened.
const SettingsView = dynamic(() => import('./settings-view').then((mod) => mod.SettingsView), {
  ssr: false,
  loading: () => (
    <div className="panel loading-panel">
      <LoaderCircle size={18} className="spin" />
      Yuklanmoqda…
    </div>
  ),
});
const StatisticsView = dynamic(
  () => import('./admin/statistics-view').then((mod) => mod.StatisticsView),
  { ssr: false },
);
const AppModals = dynamic(() => import('./app-modals'), { ssr: false });
export default function ServiceApp({
  initialData,
  equipmentCatalog,
}: {
  initialData: Bootstrap;
  equipmentCatalog: EquipmentReference[];
}) {
  const { t, locale, date } = useI18n(),
    toast = useToast(),
    params = useLocationParams(),
    modalRouter = useModalRouter(),
    { register: registerRefresh } = useRefresh(),
    { districtNames } = useOrganizationDirectory(),
    { hydrate: hydrateSpareParts } = useSpareParts();
  const [data, setData] = useState(initialData),
    [refreshKey, setRefreshKey] = useState(0),
    [online, setOnline] = useState(true);
  const rawView = params.get('view') ?? 'overview';
  const adminView = adminItems.some(({ key }) => rawView === key);
  const isAdmin = data.user.role === 'admin';
  const view =
    adminView ||
    ['overview', 'equipment', 'archive', 'organizations', 'team', 'reports', 'settings'].includes(
      rawView,
    )
      ? rawView
      : 'overview';
  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    update();
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => {
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
    };
  }, []);
  useEffect(() => {
    const prune = () => {
      const cutoff = Date.now() - ACTIVITY_WINDOW_MS;
      setData((current) => {
        const nextActivity = current.activity.filter(
          (log) => new Date(log.createdAt).getTime() >= cutoff,
        );
        return nextActivity.length === current.activity.length
          ? current
          : { ...current, activity: nextActivity };
      });
    };
    prune();
    const timer = window.setInterval(prune, 60_000);
    return () => window.clearInterval(timer);
  }, []);
  useEffect(() => {
    if (modalRouter.modal !== 'menu') return;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = overflow;
    };
  }, [modalRouter.modal]);
  // The app shell owns the bootstrap payload. Registering it with the refresh
  // controller means the page button (and the background timer) re-fetch it
  // along with every cached SWR read - no browser reload.
  const loadBootstrap = useCallback(async () => {
    const updated = await api<Bootstrap>('/api/bootstrap');
    setData(updated);
    setRefreshKey((k) => k + 1);
  }, []);
  // Modal callbacks use `refresh` (it reports its own error); the toolbar
  // button and the background timer use the rejecting loader so they can
  // tell success from failure.
  const refresh = useCallback(async () => {
    try {
      await loadBootstrap();
    } catch (e) {
      toast(errorMessage(e), true);
    }
  }, [loadBootstrap, toast]);
  useEffect(() => registerRefresh(loadBootstrap), [registerRefresh, loadBootstrap]);
  // Spare parts travel with the same payload: hydrate the cache here so the
  // intake suggestions filter them without a request.
  useEffect(() => {
    hydrateSpareParts(data.spareParts ?? []);
  }, [data.spareParts, hydrateSpareParts]);
  const navigate = (next: string, values: Record<string, string> = {}) => {
    const url = new URL(window.location.href);
    url.search = '';
    if (next !== 'overview') url.searchParams.set('view', next);
    for (const [key, value] of Object.entries(values)) url.searchParams.set(key, value);
    navigateUrl(url.pathname + url.search, { replace: params.get('modal') === 'menu' });
    window.scrollTo({ top: 0, behavior: 'auto' });
  };
  const openEquipment = (id: string) => modalRouter.open('equipment', id),
    openAdd = () => modalRouter.open('add'),
    openExport = () => modalRouter.open('export');
  const logout = async () => {
    try {
      await api('/api/auth/logout', { method: 'POST', body: '{}' });
      announceSessionChange();
      window.location.assign('/login');
    } catch (e) {
      toast(errorMessage(e), true);
    }
  };
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  useEffect(() => {
    setSidebarCollapsed(readLocal('ustaxona-sidebar') === 'collapsed');
  }, []);
  const toggleSidebar = () => {
    setSidebarCollapsed((value) => {
      writeLocal('ustaxona-sidebar', value ? 'open' : 'collapsed');
      return !value;
    });
  };
  const subTitles: Record<string, string> = {
    overview: 'dashboardSubtitle',
    equipment: 'equipmentSubtitle',
    archive: 'archiveSubtitle',
    organizations: 'organizationSubtitle',
    team: 'teamSubtitle',
    reports: 'reportSubtitle',
    statistics: 'statisticsSubtitle',
    settings: 'settingsSubtitle',
  };
  return (
    <div className={`app-shell ${sidebarCollapsed ? 'sidebar-collapsed' : ''}`}>
      {modalRouter.modal === 'menu' && (
        // Ekran o‘quvchi uchun yopish tugmasi bor; bu fon faqat sichqoncha uchun.
        <div className="mobile-nav-backdrop" onClick={modalRouter.close} aria-hidden="true" />
      )}
      <AppSidebar
        user={data.user}
        workspace={data.workspace}
        demo={data.demo}
        totalEquipment={data.summary.total}
        view={view}
        menuOpen={modalRouter.modal === 'menu'}
        collapsed={sidebarCollapsed}
        onToggleCollapsed={toggleSidebar}
        navigate={navigate}
        onOpenModal={(modal) => modalRouter.open(modal)}
        onCloseMenu={modalRouter.close}
      />
      <div className="main-area">
        <header className="topbar" data-testid="app-header">
          <button
            className="icon-button mobile-menu-button"
            onClick={() => modalRouter.open('menu')}
            aria-label={t('mainMenu')}
          >
            <Menu size={20} />
          </button>
          <div className="breadcrumb">
            <span>{t('workspace')}</span>
            <ChevronRight size={12} />
            <span className="breadcrumb-current">{t(view)}</span>
          </div>
          <div className="topbar-right">
            <span className="system-status">
              <i />
              {t('systemOnline')}
            </span>
            <span className="header-divider" />
            <LanguageSelect />
            <ThemeSwitch />
            <span className="header-divider" />
            <button
              type="button"
              className={`icon-button topbar-settings ${view === 'settings' ? 'is-active' : ''}`}
              aria-label={t('settingsOpen')}
              title={t('settings')}
              onClick={() => navigate('settings')}
            >
              <Settings size={18} />
            </button>
            <button
              className="icon-button notification-button"
              aria-label={t('notifications')}
              onClick={() => modalRouter.open('notifications')}
            >
              <Bell size={17} />
              {(data.summary.ready > 0 || (data.summary.unrepaired ?? 0) > 0) && (
                <span className="notification-dot" />
              )}
            </button>
            <button
              className="topbar-avatar"
              onClick={() => modalRouter.open('profile')}
              aria-label={t('profile')}
            >
              <Avatar name={data.user.fullName} url={data.user.avatarUrl} />
            </button>
          </div>
        </header>
        {!online && (
          <div className="offline-banner">
            <WifiOff size={14} />
            {t('offline')}
            <small>{t('offlineHint')}</small>
          </div>
        )}
        <main className="main-content">
          <SectionHeading
            title={t(view === 'overview' ? 'greeting' : view)}
            subtitle={t(subTitles[view])}
            action={
              <>
                {/* Every main page offers an in-place refresh (no page reload). */}
                {(!adminView || isAdmin) && <RefreshButton />}
                {!adminView &&
                  view !== 'settings' &&
                  (view === 'archive' ? null : view === 'team' ? (
                    data.user.role === 'admin' ? (
                      <Button onClick={() => modalRouter.open('worker')}>
                        <Plus size={16} />
                        {t('addWorker')}
                      </Button>
                    ) : null
                  ) : view === 'organizations' ? (
                    <Button variant="secondary" onClick={openAdd}>
                      <Plus size={16} />
                      {t('addEquipment')}
                    </Button>
                  ) : view === 'reports' ? (
                    <Button variant="secondary" onClick={openExport}>
                      <Download size={15} />
                      {t('exportExcel')}
                    </Button>
                  ) : (
                    <>
                      <Button
                        className="scan-button"
                        variant="secondary"
                        onClick={() => modalRouter.open('scan')}
                      >
                        <QrCode size={16} />
                        <span>{t('scanQR')}</span>
                      </Button>
                      <Button onClick={openAdd}>
                        <Plus size={17} />
                        {t('addEquipment')}
                      </Button>
                    </>
                  ))}
              </>
            }
          />
          {view === 'overview' && (
            <>
              <StatCards
                summary={data.summary}
                onStatus={(status) => navigate('equipment', status === 'all' ? {} : { status })}
              />
              <div className="charts-grid">
                <ReceiptChart summary={data.summary} />
                <StatusChart
                  summary={data.summary}
                  onReady={() => navigate('equipment', { status: 'ready' })}
                />
              </div>
              <EquipmentTable
                initialPage={data.equipment}
                summary={data.summary}
                workspace={data.workspace}
                refreshKey={refreshKey}
                onOpen={openEquipment}
                onAdd={openAdd}
                onExport={openExport}
              />
              <section className="panel bottom-activity-panel">
                <div className="panel-header">
                  <h2>{t('activity')}</h2>
                  <div className="activity-panel-actions">
                    <span className="subtle-caption">{t('last24Hours')}</span>
                    <ArrowLink onClick={() => navigate('reports')}>{t('viewAll')}</ArrowLink>
                  </div>
                </div>
                <ActivityList logs={data.activity} onOpen={openEquipment} />
              </section>
            </>
          )}
          {view === 'equipment' && (
            <EquipmentTable
              initialPage={data.equipment}
              summary={data.summary}
              workspace={data.workspace}
              refreshKey={refreshKey}
              onOpen={openEquipment}
              onAdd={openAdd}
              onExport={openExport}
              full
            />
          )}
          {view === 'archive' && (
            <EquipmentTable
              initialPage={data.equipment}
              summary={data.summary}
              workspace={data.workspace}
              refreshKey={refreshKey}
              onOpen={(id) => modalRouter.open('archive-equipment', id)}
              onAdd={openAdd}
              onExport={openExport}
              archived
              full
            />
          )}
          {view === 'organizations' &&
            (data.organizations.length ? (
              <OrganizationsDirectory
                organizations={data.organizations}
                districtNames={districtNames}
                onEdit={(id) => modalRouter.open('organization', id)}
                onViewEquipment={(id) => navigate('equipment', { organizationId: id })}
              />
            ) : (
              <section className="panel">
                <EmptyState
                  title={t('noOrganizations')}
                  description={t('organizationAutoHint')}
                  action={
                    <Button onClick={openAdd}>
                      <Plus size={16} />
                      {t('addEquipment')}
                    </Button>
                  }
                />
              </section>
            ))}
          {view === 'team' && data.user.role === 'admin' && (
            <div className="card-grid">
              {data.workers.map((user, i) => (
                <article key={user.id} className="panel team-card">
                  <div className="team-card-top">
                    <Avatar
                      name={user.fullName}
                      url={user.avatarUrl}
                      size="lg"
                      className={`company-color-${i % 4}`}
                    />
                    <span className={`team-status ${user.active ? '' : 'inactive'}`}>
                      <i />
                      {t(user.active ? 'active' : 'inactive')}
                    </span>
                  </div>
                  <h3>
                    {user.fullName}
                    {user.id === data.user.id && <span className="you-tag">{t('you')}</span>}
                  </h3>
                  <p className="team-role">{t(user.role)}</p>
                  <a className="team-phone" href={'tel:' + user.phone}>
                    <Phone size={13} />
                    {formatPhone(user.phone)}
                  </a>
                  <div className="team-footer">
                    <span>{date(user.createdAt)}</span>
                    {user.id !== data.user.id ? (
                      <div className="team-member-actions">
                        {user.role === 'worker' && (
                          <button
                            className="team-password"
                            onClick={() => modalRouter.open('worker-password', user.id)}
                          >
                            <KeyRound size={12} />
                            {t('changeWorkerPassword')}
                          </button>
                        )}
                        <button onClick={() => modalRouter.open('worker-status', user.id)}>
                          {t(user.active ? 'deactivate' : 'activate')}
                        </button>
                        <button
                          className="team-delete"
                          onClick={() => modalRouter.open('worker-delete', user.id)}
                          aria-label={`${t('deleteWorker')}: ${user.fullName}`}
                        >
                          <Trash2 size={12} />
                          {t('delete')}
                        </button>
                      </div>
                    ) : (
                      <button className="team-edit" onClick={() => modalRouter.open('profile')}>{t('edit')}</button>
                    )}
                  </div>
                </article>
              ))}
            </div>
          )}
          {view === 'reports' && (
            <>
              <section className="reports-hero">
                <div>
                  <span className="eyebrow">
                    <ShieldCheck size={12} />
                    {t('analyticsEyebrow')}
                  </span>
                  <h2>{t('exportTitle')}</h2>
                  <p>{t('exportSubtitle')}</p>
                  <Button onClick={openExport}>
                    <FileSpreadsheet size={16} />
                    {t('downloadExcel')}
                    <ArrowRight size={14} />
                  </Button>
                </div>
                <div className="reports-art">
                  <FileSpreadsheet size={122} strokeWidth={1} />
                </div>
              </section>
              <StatCards
                summary={data.summary}
                onStatus={(status) => navigate('equipment', status === 'all' ? {} : { status })}
              />
              <div className="charts-grid">
                <ReceiptChart summary={data.summary} />
                <StatusChart
                  summary={data.summary}
                  onReady={() => navigate('equipment', { status: 'ready' })}
                />
              </div>
              <section className="panel bottom-activity-panel">
                <div className="panel-header">
                  <h2>{t('activity')}</h2>
                  <span className="subtle-caption">{t('last24Hours')}</span>
                </div>
                <ActivityList expanded logs={data.activity} onOpen={openEquipment} />
              </section>
            </>
          )}
          {isAdmin && view === 'statistics' && <StatisticsView />}
          {adminView && !isAdmin && (
            <section className="panel">
              <EmptyState
                title={t('permissionNotice')}
                description=""
                action={
                  <Button variant="secondary" onClick={() => navigate('overview')}>
                    {t('overview')}
                  </Button>
                }
              />
            </section>
          )}
          {view === 'settings' && (
            <SettingsView
              data={data}
              onSaved={() => {
                refresh();
              }}
              onProfile={() => modalRouter.open('profile')}
              onLogout={logout}
            />
          )}
          <footer className="footer">
            <span>
              © {new Date().getFullYear()} Ustaxona. <PoweredBy text={t('poweredBy')} />
              <Heart size={10} className="footer-heart" />
            </span>
            <span>
              <MapPin size={10} />
              {data.workspace.city}, O‘zbekiston<span>·</span>
              <ShieldCheck size={10} />
              {t('systemOnline')}
            </span>
          </footer>
        </main>
      </div>
      {/* A full-screen dialog owns the phone; the bar would otherwise peek
          through its translucent overlay. */}
      {!modalRouter.modal && (
        <MobileTabBar
          view={view}
          repairing={data.summary.repairing}
          onNavigate={navigate}
          onAdd={openAdd}
        />
      )}
      {modalRouter.modal && modalRouter.modal !== 'menu' && (
        <AppModals data={data} equipmentCatalog={equipmentCatalog} refresh={refresh} />
      )}
    </div>
  );
}
