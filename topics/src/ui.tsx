import { Component, useState, type ReactNode } from 'react';
import { Activity, Check, CircleAlert, Clock3, Hospital, MapPin, Search, X } from 'lucide-react';
import type { EquipmentStatus } from '@/lib/types';
import type { Copy } from './copy';
import { goParent } from './location';

// Ustaxona mark: a chat bubble (the feed) carrying a "U" (Ustaxona).
export function BrandMark() {
  return (
    <span className="brand-mark" aria-hidden="true">
      <svg viewBox="0 0 512 512" focusable="false">
        <defs>
          <linearGradient id="ustaxona-mark" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#5ccbff" />
            <stop offset="1" stopColor="#1769cc" />
          </linearGradient>
        </defs>
        <rect width="512" height="512" rx="124" fill="url(#ustaxona-mark)" />
        <path d="M150 318 L132 402 L238 336 Z" fill="#fff" />
        <rect x="108" y="108" width="296" height="232" rx="78" fill="#fff" />
        <path
          d="M196 166 V226 a60 60 0 0 0 120 0 V166"
          fill="none"
          stroke="#1769cc"
          strokeWidth="32"
          strokeLinecap="round"
        />
      </svg>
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
