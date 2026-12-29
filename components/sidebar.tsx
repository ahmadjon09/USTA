'use client';
import {
  Building2,
  ChartNoAxesCombined,
  ArrowUpRight,
  Archive,
  BarChart3,
  ChevronsUpDown,
  LayoutDashboard,
  Newspaper,
  Package,
  PanelLeftClose,
  PanelLeftOpen,
  QrCode,
  ScanQrCode,
  Send,
  Settings,
  UsersRound,
  X,
} from 'lucide-react';
import type { Bootstrap } from '@/lib/types';
import { TOPICS_PATH } from '@/lib/topics';
import { Avatar, Brand } from './ui/primitives';
import { ToolsMenu } from './sidebar-tools';
import { useI18n } from './providers';

export const adminItems = [{ key: 'statistics', Icon: BarChart3 }] as const;

/** Yon panel: asosiy navigatsiya, vositalar, admin va yordam kartasi. Holat ota komponentdan keladi. */
export function AppSidebar({
  user,
  workspace,
  demo,
  totalEquipment,
  view,
  menuOpen,
  collapsed,
  onToggleCollapsed,
  navigate,
  onOpenModal,
  onCloseMenu,
}: {
  user: Bootstrap['user'];
  workspace: Bootstrap['workspace'];
  demo: boolean;
  totalEquipment: number;
  view: string;
  menuOpen: boolean;
  collapsed: boolean;
  onToggleCollapsed: () => void;
  navigate: (key: string) => void;
  onOpenModal: (modal: string) => void;
  onCloseMenu: () => void;
}) {
  const { t } = useI18n();
  const isAdmin = user.role === 'admin';
  const navItems = [
    { key: 'overview', Icon: LayoutDashboard },
    { key: 'equipment', Icon: Package },
    { key: 'archive', Icon: Archive },
    { key: 'organizations', Icon: Building2 },
    ...(isAdmin ? [{ key: 'team', Icon: UsersRound }] : []),
    { key: 'settings', Icon: Settings },
  ];
  return (
  <aside
        className={`sidebar ${menuOpen ? 'open' : ''}`}
        aria-label={t('mainMenu')}
      >
        <div className="sidebar-logo">
          <a
            href="/"
            aria-label="Ustaxona"
            onClick={(e) => {
              e.preventDefault();
              navigate('overview');
            }}
          >
            <Brand />
          </a>
          <button
            type="button"
            className="icon-button sidebar-collapse"
            onClick={onToggleCollapsed}
            aria-label={collapsed ? t('expandSidebar') : t('collapseSidebar')}
            aria-expanded={!collapsed}
            title={collapsed ? t('expandSidebar') : t('collapseSidebar')}
          >
            {collapsed ? <PanelLeftOpen size={17} /> : <PanelLeftClose size={17} />}
          </button>
          <button
            className="icon-button sidebar-mobile-close"
            onClick={onCloseMenu}
            aria-label={t('close')}
          >
            <X size={18} />
          </button>
        </div>
        <span className="workspace-copy sr-only">
          <strong>{workspace.name}</strong>
          <small>
            {workspace.city} · {t('workspace')}
          </small>
        </span>
        <div className="nav-group-label">{t('mainMenu')}</div>
        <nav className="sidebar-nav" aria-label={t('mainMenu')}>
          {navItems.map(({ key, Icon }) => (
            <button
              key={key}
              onClick={() => navigate(key)}
              className={`nav-item ${view === key ? 'active' : ''}`}
              aria-current={view === key ? 'page' : undefined}
            >
              <Icon size={18} />
              <span>{t(key)}</span>
              {key === 'equipment' && <span className="nav-count">{totalEquipment}</span>}
            </button>
          ))}
        </nav>
        <nav className="sidebar-nav sidebar-tools" aria-label={t('tools')}>
          <ToolsMenu
            label={t('tools')}
            hint={t('toolsHint')}
            collapsed={collapsed}
            items={[
              ...(isAdmin
                ? [{ key: 'topics', label: t('topicsFeed'), Icon: Newspaper, href: TOPICS_PATH }]
                : []),
              { key: 'crm', label: 'Telegram CRM', Icon: Send, href: '/crm' },
              {
                key: 'scan',
                label: t('qrScanner'),
                Icon: ScanQrCode,
                onSelect: () => onOpenModal('scan'),
              },
              {
                key: 'reports',
                label: t('reports'),
                Icon: ChartNoAxesCombined,
                onSelect: () => navigate('reports'),
                current: view === 'reports',
              },
            ]}
          />
        </nav>
        {isAdmin && (
          <>
            <div className="nav-group-label nav-tools-label">{t('adminMenu')}</div>
            <nav className="sidebar-nav" aria-label={t('adminMenu')}>
              {adminItems.map(({ key, Icon }) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => navigate(key)}
                  className={`nav-item ${view === key ? 'active' : ''}`}
                  aria-current={view === key ? 'page' : undefined}
                >
                  <Icon size={18} aria-hidden="true" />
                  <span>{t(key)}</span>
                </button>
              ))}
            </nav>
          </>
        )}
        <div className="sidebar-bottom">
          <div className="help-card">
            <div className="help-card-top">
              <span>Ustaxona</span>
            </div>
            <QrCode size={100} className="help-card-art" />
            <h3>{t('supportTitle')}</h3>
            <p>{t('supportText')}</p>
            <button onClick={() => onOpenModal('help')}>
              {t('help')}
              <ArrowUpRight size={13} />
            </button>
          </div>
          <button className="sidebar-user" onClick={() => onOpenModal('profile')}>
            <Avatar name={user.fullName} url={user.avatarUrl} />
            <span className="sidebar-user-copy">
              <strong>{user.fullName}</strong>
              <small>{t(user.role)}</small>
            </span>
            <ChevronsUpDown size={12} />
          </button>
          <div className="sidebar-demo">
            <span>
              {demo ? t('demo') : 'Ustaxona'}
            </span>
            <span>v1.6</span>
          </div>
        </div>
      </aside>
  );
}
