'use client';

import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Check, ChevronDown } from 'lucide-react';
import { cn } from '@/lib/utils';

export interface CustomSelectOption<T extends string = string> {
  value: T;
  label: string;
  shortLabel?: string;
  icon?: ReactNode;
  disabled?: boolean;
}

export interface CustomSelectProps<T extends string = string> {
  value: T;
  options: CustomSelectOption<T>[];
  onChange: (value: T) => void;
  ariaLabel: string;
  placeholder?: string;
  icon?: ReactNode;
  variant?: 'default' | 'topbar' | 'login' | 'compact';
  className?: string;
  disabled?: boolean;
  invalid?: boolean;
  testId?: string;
}

/**
 * Shared accessible custom listbox select used across desktop and mobile.
 * Supports keyboard navigation (ArrowUp/Down, Enter, Space, Escape, Tab),
 * click-outside dismissal, and mobile-friendly touch targets.
 */
export function CustomSelect<T extends string = string>({
  value,
  options,
  onChange,
  ariaLabel,
  placeholder = '',
  icon,
  variant = 'default',
  className = '',
  disabled = false,
  invalid = false,
  testId,
}: CustomSelectProps<T>) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const listId = useId();
  const current = options.find((o) => o.value === value);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  const openList = () => {
    if (disabled) return;
    setActive(
      Math.max(
        0,
        options.findIndex((o) => o.value === value),
      ),
    );
    setOpen(true);
  };

  const choose = (index: number) => {
    const option = options[index];
    if (!option || option.disabled) return;
    onChange(option.value);
    setOpen(false);
    buttonRef.current?.focus();
  };

  const onKey = (event: KeyboardEvent) => {
    if (disabled) return;
    if (!open) {
      if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(event.key)) {
        event.preventDefault();
        openList();
      }
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      setOpen(false);
      buttonRef.current?.focus();
    } else if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActive((i) => (i + 1) % options.length);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActive((i) => (i - 1 + options.length) % options.length);
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      choose(active);
    } else if (event.key === 'Tab') {
      setOpen(false);
    }
  };

  return (
    <div
      ref={rootRef}
      className={cn(
        'lang-select',
        `lang-select-${variant}`,
        variant === 'default' && 'custom-select-default',
        className,
      )}
    >
      <button
        ref={buttonRef}
        type="button"
        disabled={disabled}
        className="lang-select-trigger"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listId}
        aria-invalid={invalid || undefined}
        aria-label={`${ariaLabel}${current ? `: ${current.shortLabel ?? current.label}` : ''}`}
        onClick={() => (open ? setOpen(false) : openList())}
        onKeyDown={onKey}
        data-testid={testId}
      >
        {icon ?? current?.icon ?? null}
        <span>{current ? (current.shortLabel ?? current.label) : placeholder}</span>
        <ChevronDown size={13} aria-hidden className={open ? 'is-open' : ''} />
      </button>
      {open && (
        <ul
          id={listId}
          role="listbox"
          aria-label={ariaLabel}
          className="lang-select-list"
          tabIndex={-1}
          onKeyDown={onKey}
          autoFocus
        >
          {options.map((option, index) => {
            const selected = option.value === value;
            return (
              <li
                key={option.value}
                role="option"
                aria-selected={selected}
                aria-disabled={option.disabled || undefined}
                className={cn(
                  'lang-select-option',
                  index === active && 'is-active',
                  option.disabled && 'is-disabled',
                )}
                onMouseEnter={() => setActive(index)}
                onMouseDown={(e) => {
                  e.preventDefault();
                  choose(index);
                }}
              >
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                  {option.icon}
                  {option.label}
                </span>
                {selected && <Check size={14} aria-hidden />}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
