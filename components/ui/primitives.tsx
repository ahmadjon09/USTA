'use client';
import type { ButtonHTMLAttributes, ReactNode } from 'react';
import {
  LoaderCircle,
  PackageSearch,
  Smartphone,
  Laptop,
  Printer,
  Monitor,
  WashingMachine,
  Package,
  ArrowUpRight,
} from 'lucide-react';
import { cn, initials } from '@/lib/utils';
import type { DeviceKind, EquipmentStatus } from '@/lib/types';
import { useI18n } from '../providers';
export function Button({
  children,
  variant = 'primary',
  loading = false,
  className,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'ghost' | 'lime' | 'danger';
  loading?: boolean;
}) {
  return (
    <button
      type="button"
      {...props}
      disabled={props.disabled || loading}
      className={cn('button', `button-${variant}`, className)}
    >
      {loading ? <LoaderCircle size={16} className="spin" /> : null}
      {children}
    </button>
  );
}
export function StatusBadge({ status }: { status: EquipmentStatus }) {
  const { t } = useI18n();
  return (
    <span className={`status-badge status-${status}`}>
      <span />
      {t(status)}
    </span>
  );
}
export function Avatar({
  name,
  url,
  size = 'md',
  className,
}: {
  name: string;
  url?: string | null;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  className?: string;
}) {
  return (
    <span className={cn('avatar', `avatar-${size}`, className)}>
      {url ? <img src={url} alt={name} loading="lazy" /> : initials(name)}
    </span>
  );
}
export function DeviceArtwork({
  kind = 'other',
  large = false,
}: {
  kind?: DeviceKind;
  large?: boolean;
}) {
  const Icon = {
    phone: Smartphone,
    laptop: Laptop,
    printer: Printer,
    monitor: Monitor,
    appliance: WashingMachine,
    other: Package,
  }[kind];
  return (
    <div
      className={cn('device-art', `device-${kind}`, large && 'device-art-large')}
      aria-hidden="true"
    >
      <Icon size={large ? 48 : 23} strokeWidth={large ? 1.3 : 1.5} />
    </div>
  );
}
export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="empty-state">
      <span className="empty-icon">
        <PackageSearch size={29} strokeWidth={1.4} />
      </span>
      <h3>{title}</h3>
      <p>{description}</p>
      {action}
    </div>
  );
}
export function Field({
  label,
  required,
  optional,
  error,
  children,
  hint,
  className,
}: {
  label: string;
  required?: boolean;
  optional?: string;
  error?: string;
  children: ReactNode;
  hint?: string;
  className?: string;
}) {
  return (
    <label className={cn('field', className)}>
      <span className="field-label">
        {label}
        {required && <span className="required"> *</span>}
        {optional && <span className="optional">{optional}</span>}
      </span>
      {children}
      {error ? (
        <span className="field-error">{error}</span>
      ) : hint ? (
        <span className="field-hint">{hint}</span>
      ) : null}
    </label>
  );
}
export function Brand({ compact = false }: { compact?: boolean }) {
  return (
    <span className={cn('brand', compact && 'brand-compact')}>
      <span className="brand-mark">
        <svg width="23" height="23" viewBox="0 0 24 24" fill="none">
          <path
            d="M6 6l12 12M18 6L6 18"
            stroke="currentColor"
            strokeWidth="3.8"
            strokeLinecap="round"
          />
        </svg>
      </span>
      {!compact && (
        <span>
          xolt<span className="brand-dot">.</span>
        </span>
      )}
    </span>
  );
}
export function SectionHeading({
  title,
  subtitle,
  action,
}: {
  title: string;
  subtitle?: string;
  action?: ReactNode;
}) {
  return (
    <div className="page-heading">
      <div>
        <h1>{title}</h1>
        {subtitle && <p>{subtitle}</p>}
      </div>
      {action && <div className="page-actions">{action}</div>}
    </div>
  );
}
export function ArrowLink({ children, onClick }: { children: ReactNode; onClick: () => void }) {
  return (
    <button onClick={onClick} className="arrow-link">
      {children}
      <ArrowUpRight size={15} />
    </button>
  );
}
