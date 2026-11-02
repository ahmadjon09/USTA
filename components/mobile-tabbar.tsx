'use client';
import { Building2, LayoutDashboard, Package, Plus, Settings } from 'lucide-react';
import { useI18n } from './providers';

/**
 * Native-style bottom navigation for phones.
 *
 * Installed PWAs are used one-handed, so the most frequent destinations sit at
 * the bottom edge, within thumb reach, and accepting a new device is a raised
 * centre action. The sidebar/hamburger keeps the remaining views (team,
 * reports) and the QR scanner stays in the page actions. Hidden above 760px by
 * CSS.
 */
export function MobileTabBar({
  view,
  repairing,
  onNavigate,
  onAdd,
}: {
  view: string;
  repairing: number;
  onNavigate: (view: string) => void;
  onAdd: () => void;
}) {
  const { t } = useI18n();
  const items = [
    { key: 'overview', label: t('overview'), Icon: LayoutDashboard },
    { key: 'equipment', label: t('equipment'), Icon: Package },
    { key: 'organizations', label: t('organizations'), Icon: Building2 },
    { key: 'settings', label: t('settings'), Icon: Settings },
  ];
  return (
    <nav className="mobile-tabbar" aria-label={t('mobileNav')} data-testid="mobile-tabbar">
      {items.slice(0, 2).map(({ key, label, Icon }) => (
        <button
          key={key}
          type="button"
          className={`mobile-tab ${view === key ? 'active' : ''}`}
          onClick={() => onNavigate(key)}
          aria-current={view === key ? 'page' : undefined}
        >
          <span className="mobile-tab-icon">
            <Icon size={21} />
            {key === 'equipment' && repairing > 0 && (
              <span className="mobile-tab-badge" aria-hidden="true">
                {repairing > 99 ? '99+' : repairing}
              </span>
            )}
          </span>
          <span className="mobile-tab-label">{label}</span>
        </button>
      ))}
      <button
        type="button"
        className="mobile-tab-add"
        onClick={onAdd}
        aria-label={t('addEquipment')}
        title={t('addEquipment')}
      >
        <Plus size={26} strokeWidth={2.2} />
      </button>
      {items.slice(2).map(({ key, label, Icon }) => (
        <button
          key={key}
          type="button"
          className={`mobile-tab ${view === key ? 'active' : ''}`}
          onClick={() => onNavigate(key)}
          aria-current={view === key ? 'page' : undefined}
        >
          <span className="mobile-tab-icon">
            <Icon size={21} />
          </span>
          <span className="mobile-tab-label">{label}</span>
        </button>
      ))}
    </nav>
  );
}
