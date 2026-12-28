'use client';
import { useEffect, useId, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import {
  useLocationParams,
  openUrlModal,
  closeUrlModal,
  replaceUrlModal,
} from '@/lib/client/navigation';
import { X } from 'lucide-react';
import { useI18n } from '../providers';
export function useModalRouter() {
  const params = useLocationParams();
  return {
    modal: params.get('modal'),
    id: params.get('id'),
    open: openUrlModal,
    close: closeUrlModal,
    replace: replaceUrlModal,
  };
}
export function URLDrivenModal({
  children,
  title,
  subtitle,
  onClose,
  wide = false,
  drawer = false,
}: {
  children: ReactNode;
  title: string;
  subtitle?: string;
  onClose: () => void;
  wide?: boolean;
  drawer?: boolean;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const { t } = useI18n();
  // Dialog nomi ko‘rinadigan sarlavha orqali beriladi.
  const titleId = useId();
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const first = panel.current?.querySelector<HTMLElement>(
      'input:not([type=file]),button,textarea,[tabindex="0"]',
    );
    first?.focus();
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeRef.current();
      if (e.key === 'Tab') {
        const nodes = panel.current?.querySelectorAll<HTMLElement>(
          'button:not(:disabled),input:not(:disabled):not([type=file]),select,textarea,a[href],[tabindex="0"]',
        );
        if (!nodes?.length) return;
        const first = nodes[0],
          last = nodes[nodes.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener('keydown', key);
    return () => {
      document.body.style.overflow = overflow;
      document.removeEventListener('keydown', key);
      previous?.focus();
    };
  }, []);
  if (typeof document === 'undefined') return null;
  return createPortal(
    <div
      className={`modal-overlay ${drawer ? 'modal-drawer' : ''}`}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className={`modal-card ${wide ? 'modal-wide' : ''}`}
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
      >
        <div className="modal-heading">
          <div>
            <h2 id={titleId}>{title}</h2>
            {subtitle && <p>{subtitle}</p>}
          </div>
          <button className="icon-button modal-close" onClick={onClose} aria-label={t('close')}>
            <X size={20} />
          </button>
        </div>
        {children}
      </div>
    </div>,
    document.body,
  );
}
