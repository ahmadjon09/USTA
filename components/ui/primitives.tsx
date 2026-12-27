'use client';
import { cloneElement, isValidElement, useId, type ButtonHTMLAttributes, type ReactElement, type ReactNode } from 'react';
import {
  LoaderCircle,
  Check,
  CircleDashed,
  Pencil,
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
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
  loading?: boolean;
}) {
  return (
    <button
      type="button"
      {...props}
      disabled={props.disabled || loading}
      aria-busy={loading || undefined}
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
  status,
}: {
  label: string;
  required?: boolean;
  optional?: string;
  error?: string;
  children: ReactNode;
  hint?: string;
  className?: string;
  status?: 'empty' | 'ai' | 'manual';
}) {
  const { t } = useI18n();
  const reactId = useId();
  const msgId = `${reactId}-msg`;
  // Yerli maydon bo‘lsa: label va xato xabari unga bog‘lanadi (ekran o‘qish dasturi uchun).
  const native =
    isValidElement<{ id?: string; 'aria-describedby'?: string }>(children) &&
    typeof children.type === 'string' &&
    ['input', 'select', 'textarea'].includes(children.type);
  const fieldId = native ? (children.props.id ?? reactId) : undefined;
  const message = error ? (
    <span id={msgId} className="field-error" role="alert">
      {error}
    </span>
  ) : hint ? (
    <span id={msgId} className="field-hint">
      {hint}
    </span>
  ) : null;
  const control =
    native && isValidElement<Record<string, unknown>>(children)
      ? cloneElement(children as ReactElement<Record<string, unknown>>, {
          id: fieldId,
          'aria-invalid': error ? true : undefined,
          'aria-describedby':
            [children.props['aria-describedby'], message ? msgId : null].filter(Boolean).join(' ') ||
            undefined,
        })
      : children;
  const origin = status ? (
    <span className={`field-origin field-origin-${status}`}>
      {status === 'ai' ? (
        <Check size={12} aria-hidden="true" />
      ) : status === 'manual' ? (
        <Pencil size={11} aria-hidden="true" />
      ) : (
        <CircleDashed size={11} aria-hidden="true" />
      )}
      {t(
        status === 'ai' ? 'voiceAiFilled' : status === 'manual' ? 'voiceManualChanged' : 'voiceEmpty',
      )}
    </span>
  ) : null;
  const labelText = (
    <>
      {label}
      {required && <span className="required"> *</span>}
      {optional && <span className="optional">{optional}</span>}
      {origin}
    </>
  );
  if (native) {
    return (
      <div className={cn('field', status && `voice-field-${status}`, className)}>
        <span className="field-label">
          <label htmlFor={fieldId}>{labelText}</label>
        </span>
        {control}
        {message}
      </div>
    );
  }
  // Yerli bo‘lmagan boshqaruv (komponent): eski tuzilma saqlanadi.
  return (
    <label className={cn('field', status && `voice-field-${status}`, className)}>
      <span className="field-label">{labelText}</span>
      {children}
      {message}
    </label>
  );
}
export function Brand({ compact = false }: { compact?: boolean }) {
  return (
    <span className={cn('brand', compact && 'brand-compact')}>
      <span className="brand-mark">
        <img src="/icons/icon.svg?v=ustaxona-2" alt="" aria-hidden="true" />
      </span>
      <span className={compact ? 'sr-only' : undefined}>Ustaxona</span>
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
