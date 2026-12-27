'use client';

import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { Check, ChevronDown, Globe2 } from 'lucide-react';
import { useI18n } from '@/components/providers';
import type { Locale } from '@/lib/types';

const OPTIONS: { value: Locale; label: string; short: string }[] = [
  { value: 'latn', label: 'O‘zbekcha (lotin)', short: 'O‘zbekcha' },
  { value: 'cyrl', label: 'Ўзбекча (кирилл)', short: 'Ўзбекча' },
  { value: 'ru', label: 'Русский', short: 'Русский' },
];

/** Custom-styled language listbox. Replaces the native <select> and the old toggle. */
export function LanguageSelect({
  variant = 'topbar',
  className = '',
}: {
  variant?: 'topbar' | 'login' | 'compact';
  className?: string;
}) {
  const { t, locale, setLocale } = useI18n();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const listId = useId();
  const current = OPTIONS.find((o) => o.value === locale) ?? OPTIONS[0];

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  const openList = () => {
    setActive(
      Math.max(
        0,
        OPTIONS.findIndex((o) => o.value === locale),
      ),
    );
    setOpen(true);
  };

  const choose = (index: number) => {
    setLocale(OPTIONS[index].value);
    setOpen(false);
    buttonRef.current?.focus();
  };

  const onKey = (event: KeyboardEvent) => {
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
      setActive((i) => (i + 1) % OPTIONS.length);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActive((i) => (i - 1 + OPTIONS.length) % OPTIONS.length);
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      choose(active);
    } else if (event.key === 'Tab') {
      setOpen(false);
    }
  };

  return (
    <div ref={rootRef} className={`lang-select lang-select-${variant} ${className}`.trim()}>
      <button
        ref={buttonRef}
        type="button"
        className="lang-select-trigger"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listId}
        aria-label={`${t('language')}: ${current.short}`}
        onClick={() => (open ? setOpen(false) : openList())}
        onKeyDown={onKey}
        data-testid="language-select"
      >
        <Globe2 size={15} aria-hidden />
        <span>{current.short}</span>
        <ChevronDown size={13} aria-hidden className={open ? 'is-open' : ''} />
      </button>
      {open && (
        <ul
          id={listId}
          role="listbox"
          aria-label={t('language')}
          className="lang-select-list"
          tabIndex={-1}
          onKeyDown={onKey}
          autoFocus
        >
          {OPTIONS.map((option, index) => {
            const selected = option.value === locale;
            return (
              <li
                key={option.value}
                role="option"
                aria-selected={selected}
                className={`lang-select-option ${index === active ? 'is-active' : ''}`}
                onMouseEnter={() => setActive(index)}
                onMouseDown={(e) => {
                  e.preventDefault();
                  choose(index);
                }}
              >
                <span>{option.label}</span>
                {selected && <Check size={14} aria-hidden />}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
