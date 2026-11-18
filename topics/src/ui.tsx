import { Component, useState, type ReactNode } from 'react';
import {
  Activity,
  Check,
  CircleAlert,
  Clock3,
  Hospital,
  MapPin,
  Search,
  Stethoscope,
  X,
} from 'lucide-react';
import type { EquipmentStatus } from '@/lib/types';
import type { Copy } from './copy';
import { goParent } from './location';

export function BrandMark({ small = false }: { small?: boolean }) {
  return (
    <span className={`brand-mark${small ? ' compact' : ''}`} aria-hidden="true">
      <Activity size={small ? 20 : 25} strokeWidth={2.4} />
    </span>
  );
}

export function IconButton({
  description,
  children,
  onClick,
  pressed,
  disabled,
  className = '',
}: {
  description: string;
  children: ReactNode;
  onClick: () => void;
  pressed?: boolean;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <button
      className={`icon-action ${className}`}
      type="button"
      onClick={onClick}
      aria-label={description}
      title={description}
      aria-pressed={pressed}
      disabled={disabled}
    >
      {children}
    </button>
  );
}

type AvatarKind = 'district' | 'organization' | 'feed' | 'unassigned';
export function TopicAvatar({ kind, tone = 'blue' }: { kind: AvatarKind; tone?: string }) {
  const Icon = kind === 'organization' ? Hospital : kind === 'feed' ? Activity : MapPin;
  return (
    <span className={`topic-avatar tone-${tone}`} aria-hidden="true">
      <Icon size={21} strokeWidth={1.85} />
    </span>
  );
}

export function Badge({ count, label }: { count: number; label: string }) {
  return count > 0 ? (
    <span className="unread-badge" title={`${label}: ${count}`} aria-label={`${label}: ${count}`}>
      {count > 99 ? '99+' : count}
    </span>
  ) : null;
}

export function SearchBox({
  label,
  value,
  onChange,
  t,
  autoFocus,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  t: Copy;
  autoFocus?: boolean;
}) {
  return (
    <div className="search-box">
      <Search size={17} aria-hidden="true" />
      <input
        type="search"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        aria-label={label}
        placeholder={label}
        maxLength={160}
        autoComplete="off"
        autoFocus={autoFocus}
      />
      {value && (
        <button type="button" onClick={() => onChange('')} aria-label={t('clear')}>
          <X size={16} aria-hidden="true" />
        </button>
      )}
    </div>
  );
}

export function StatusPill({ status, t }: { status: EquipmentStatus; t: Copy }) {
  const Icon = status === 'repairing' ? Clock3 : status === 'unrepaired' ? CircleAlert : Check;
  return (
    <span className={`status-pill status-${status}`}>
      <Icon size={13} aria-hidden="true" />
      {t(status)}
    </span>
  );
}

function demoPhoto(name: string) {
  if (/^Mindray DP-10/i.test(name)) return 'ultrasound';
  if (/^(?:Cardioline ECG|GE MAC)/i.test(name)) return 'ecg';
  if (/^Philips IntelliVue/i.test(name)) return 'monitor';
  if (/^(?:Siemens Multix|Canon RadPRO)/i.test(name)) return 'xray';
  return null;
}

export function DevicePhoto({
  url,
  name,
  demo,
  t,
  eager = false,
}: {
  url: string | null;
  name: string;
  demo: boolean;
  t: Copy;
  eager?: boolean;
}) {
  const sample = demo && !url ? demoPhoto(name) : null;
  const image = url || (sample ? `/topics/demo/${sample}.webp` : null);
  const [failed, setFailed] = useState<string | null>(null);
  return (
    <span className="device-photo">
      {image && image !== failed ? (
        <>
          <img
            src={image}
            alt={sample ? `${t('referencePhoto')}: ${name}` : name}
            loading={eager ? 'eager' : 'lazy'}
            decoding="async"
            referrerPolicy="no-referrer"
            onError={() => setFailed(image)}
          />
          {sample && (
            <span className="sample-photo" aria-hidden="true">
              {t('referencePhoto')}
            </span>
          )}
        </>
      ) : (
        <span className="photo-fallback" title={t('noPhoto')}>
          <Stethoscope size={29} strokeWidth={1.5} aria-hidden="true" />
          <span className="sr-only">{t('noPhoto')}</span>
        </span>
      )}
    </span>
  );
}

export function EmptyState({
  title,
  description,
  action,
  kind = 'feed',
}: {
  title: string;
  description?: string;
  action?: ReactNode;
  kind?: AvatarKind;
}) {
  return (
    <div className="empty-state">
      <TopicAvatar kind={kind} />
      <h2>{title}</h2>
      {description && <p>{description}</p>}
      {action}
    </div>
  );
}

export function RetryNotice({
  message,
  t,
  retry,
}: {
  message: string;
  t: Copy;
  retry: () => void;
}) {
  return (
    <div className="retry-notice" role="status">
      <CircleAlert size={17} aria-hidden="true" />
      <span>{message}</span>
      <button type="button" onClick={retry}>
        {t('retry')}
      </button>
    </div>
  );
}

export function Skeletons({
  count = 4,
  type = 'row',
  label,
}: {
  count?: number;
  type?: 'row' | 'message';
  label: string;
}) {
  return (
    <div className={`skeletons skeleton-${type}`} role="status" aria-label={label}>
      {Array.from({ length: count }, (_, index) => (
        <div key={index} className="skeleton">
          <i />
          <span>
            <i />
            <i />
          </span>
        </div>
      ))}
    </div>
  );
}

// A rollout may remove a lazy chunk while an older tab is still open. Keep
// the feed usable instead of unmounting it when the detail chunk cannot load.
export class DrawerLoadBoundary extends Component<
  { t: Copy; children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    if (!this.state.failed) return this.props.children;
    const { t } = this.props;
    return (
      <div className="drawer-loading">
        <RetryNotice message={t('drawerLoadError')} t={t} retry={() => location.reload()} />
        <IconButton description={t('close')} onClick={goParent}>
          <X size={18} />
        </IconButton>
      </div>
    );
  }
}
