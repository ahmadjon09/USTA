'use client';
import {
  cloneElement,
  forwardRef,
  isValidElement,
  useEffect,
  useId,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactElement,
  type ReactNode,
  type SelectHTMLAttributes,
  type TableHTMLAttributes,
} from 'react';
import {
  AlertCircle,
  CheckCircle2,
  LoaderCircle,
  X,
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
/** Yagona matnli maydon. `invalid` aria-invalid qo‘yadi; xato matnini `Field` ko‘rsatadi. */
export const Input = forwardRef<
  HTMLInputElement,
  InputHTMLAttributes<HTMLInputElement> & { invalid?: boolean }
>(function Input({ invalid, className, ...props }, ref) {
  return (
    <input
      ref={ref}
      {...props}
      aria-invalid={invalid ? true : props['aria-invalid']}
      className={cn('ui-input', className)}
    />
  );
});

/** Yagona tanlash maydoni (native select). Stil ota qoidalardan keladi. */
export const Select = forwardRef<
  HTMLSelectElement,
  SelectHTMLAttributes<HTMLSelectElement> & { invalid?: boolean }
>(function Select({ invalid, className, children, ...props }, ref) {
  return (
    <select
      ref={ref}
      {...props}
      aria-invalid={invalid ? true : props['aria-invalid']}
      className={cn('ui-select', className)}
    >
      {children}
    </select>
  );
});

/** Bildirishnoma. Xato `role="alert"` (darhol o‘qiladi), muvaffaqiyat `role="status"`. */
export function Toast({
  message,
  error = false,
  onClose,
  closeLabel,
}: {
  message: string;
  error?: boolean;
  onClose: () => void;
  closeLabel: string;
}) {
  return (
    <div
      className={cn('toast', error && 'toast-error')}
      role={error ? 'alert' : 'status'}
    >
      {error ? <AlertCircle size={19} aria-hidden="true" /> : <CheckCircle2 size={19} aria-hidden="true" />}
      <span>{message}</span>
      <button type="button" className="icon-button" onClick={onClose} aria-label={closeLabel}>
        <X size={15} aria-hidden="true" />
      </button>
    </div>
  );
}

/** Jadval: gorizontal siljish konteyneri ichida. `loading` yuklanish holatini ko‘rsatadi. */
export function Table({
  loading = false,
  wrapClassName,
  className,
  children,
  ...props
}: TableHTMLAttributes<HTMLTableElement> & {
  loading?: boolean;
  wrapClassName?: string;
}) {
  return (
    <div className={cn('table-scroll', loading && 'is-loading', wrapClassName)}>
      <table {...props} className={className} aria-busy={loading || undefined}>
        {children}
      </table>
    </div>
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
  // Brauzer tekshiruvi xatosi matn sifatida ko‘rsatiladi (bubble emas).
  const [nativeError, setNativeError] = useState<string | null>(null);
  const shownError = error ?? nativeError ?? undefined;
  // Yerli maydon bo‘lsa: label va xato xabari unga bog‘lanadi (ekran o‘qish dasturi uchun).
  const native =
    isValidElement<{ id?: string; 'aria-describedby'?: string }>(children) &&
    (children.type === Input ||
      children.type === Select ||
      (typeof children.type === 'string' && ['input', 'select', 'textarea'].includes(children.type)) ||
      // Maxsus komponent (telefon) o‘z ichki inputiga id/aria uzatadi: `nativeControl` belgisi.
      (typeof children.type === 'function' &&
        (children.type as { nativeControl?: boolean }).nativeControl === true));
  const fieldId = native ? (children.props.id ?? reactId) : undefined;
  const message = shownError ? (
    <span id={msgId} className="field-error" role="alert">
      {shownError}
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
          'aria-invalid': shownError ? true : undefined,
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
  // Xato ushlash: `invalid` hodisasi bubble qilmaydi, shuning uchun root’da native capture listener.
  // Maxsus komponent ichidagi input (autocomplete, telefon) uchun ham ishlaydi.
  const rootRef = useRef<HTMLDivElement & HTMLLabelElement>(null);
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const onInvalid = (event: Event) => {
      const el = event.target as HTMLInputElement;
      if (!el || typeof el.validity !== 'object') return;
      event.preventDefault();
      setNativeError(el.validity.valueMissing ? t('fieldRequired') : el.validationMessage);
    };
    const onInput = (event: Event) => {
      const el = event.target as HTMLInputElement;
      if (el && typeof el.validity === 'object' && el.validity.valid) setNativeError(null);
    };
    root.addEventListener('invalid', onInvalid, true);
    root.addEventListener('input', onInput, true);
    return () => {
      root.removeEventListener('invalid', onInvalid, true);
      root.removeEventListener('input', onInput, true);
    };
  }, [t, native]);
  if (native) {
    return (
      <div ref={rootRef} className={cn('field', status && `voice-field-${status}`, className)}>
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
    <label ref={rootRef} className={cn('field', status && `voice-field-${status}`, className)}>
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
/**
 * Footer credit ("Vebox tomonidan boshqariladi") with the Vebox brand itself
 * linking to vebox.uz. The sentence stays a single translated string; only
 * the brand token becomes the link, in every locale.
 */
export function PoweredBy({ text }: { text: string }) {
  const at = text.indexOf('Vebox');
  if (at < 0) return <>{text}</>;
  return (
    <>
      {text.slice(0, at)}
      <a href="https://vebox.uz" target="_blank" rel="noopener noreferrer">
        Vebox
      </a>
      {text.slice(at + 'Vebox'.length)}
    </>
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
