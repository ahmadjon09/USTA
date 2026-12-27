'use client';

import { useEffect, useId, useRef, useState, type ComponentType } from 'react';
import { createPortal } from 'react-dom';
import { ChevronRight, Wrench } from 'lucide-react';

export interface ToolItem {
  key: string;
  label: string;
  Icon: ComponentType<{ size?: number; 'aria-hidden'?: boolean }>;
  href?: string;
  onSelect?: () => void;
  current?: boolean;
}

/**
 * One sidebar button for all tools. Hover, focus or click opens a small
 * popover with the tool list. A native-looking popover is used on purpose:
 * it closes on Escape and on outside click, and never nests another modal.
 */
export function ToolsMenu({
  label,
  hint,
  items,
  collapsed,
}: {
  label: string;
  hint: string;
  items: ToolItem[];
  collapsed: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState({ top: 0, left: 0 });
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const popRef = useRef<HTMLDivElement>(null);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const listId = useId();

  const show = () => {
    clearTimeout(closeTimer.current);
    const rect = buttonRef.current?.getBoundingClientRect();
    if (rect) setPos({ top: Math.max(8, rect.top - 6), left: rect.right + 10 });
    setOpen(true);
  };
  const hideSoon = () => {
    clearTimeout(closeTimer.current);
    closeTimer.current = setTimeout(() => setOpen(false), 160);
  };
  useEffect(() => () => clearTimeout(closeTimer.current), []);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (!rootRef.current?.contains(target) && !popRef.current?.contains(target)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        buttonRef.current?.focus();
      }
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const pick = (item: ToolItem) => {
    setOpen(false);
    item.onSelect?.();
  };

  return (
    <div
      ref={rootRef}
      className={`tools-menu ${open ? 'is-open' : ''}`}
      onMouseEnter={show}
      onMouseLeave={hideSoon}
    >
      <button
        ref={buttonRef}
        type="button"
        className="nav-item tools-trigger"
        aria-haspopup="true"
        aria-expanded={open}
        aria-controls={listId}
        aria-label={collapsed ? label : undefined}
        title={collapsed ? label : undefined}
        onFocus={show}
        onClick={() => (open ? setOpen(false) : show())}
      >
        <Wrench size={18} aria-hidden="true" />
        <span>{label}</span>
        <ChevronRight size={14} aria-hidden="true" className="tools-chevron" />
      </button>
      {open &&
        createPortal(
          <div
            id={listId}
            ref={popRef}
            className="tools-popover"
            role="menu"
            aria-label={label}
            style={{ top: pos.top, left: pos.left }}
            onMouseEnter={() => clearTimeout(closeTimer.current)}
            onMouseLeave={hideSoon}
          >
            <p className="tools-popover-hint">{hint}</p>
            {items.map(({ key, label: itemLabel, Icon, href, current }) => {
              const content = (
                <>
                  <span className="tools-popover-icon">
                    <Icon size={17} aria-hidden={true} />
                  </span>
                  <span>{itemLabel}</span>
                </>
              );
              return href ? (
                <a
                  key={key}
                  role="menuitem"
                  href={href}
                  className="tools-popover-item"
                  onClick={() => setOpen(false)}
                >
                  {content}
                </a>
              ) : (
                <button
                  key={key}
                  type="button"
                  role="menuitem"
                  className={`tools-popover-item ${current ? 'is-current' : ''}`}
                  aria-current={current ? 'page' : undefined}
                  onClick={() => pick(items.find((i) => i.key === key)!)}
                >
                  {content}
                </button>
              );
            })}
          </div>,
          document.body,
        )}
    </div>
  );
}
