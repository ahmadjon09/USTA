'use client';

import {
  Children,
  forwardRef,
  isValidElement,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type FocusEvent,
  type KeyboardEvent,
  type InputHTMLAttributes,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';
import { Check, ChevronDown } from 'lucide-react';
import { cn } from '@/lib/utils';
import { searchMatches } from '@/lib/search-normalize';
import { useI18n } from '../providers';

/**
 * Input-like select (combobox).
 *
 * Every dropdown in the app looked like the browser's default widget: the text
 * was dimmed like a placeholder, the arrow was the OS one and the list was the
 * OS menu — next to the plain text inputs (e.g. the organization field) they
 * did not belong to the same form. This renders the field as a normal input
 * (same border, height, font and focus ring as every other field) and draws the
 * option list itself.
 *
 * Focus rules, the same as the organization field on the add form
 * (`components/forms/organization-input.tsx`), for every select in the app:
 * one click on a desktop and one tap on a phone both focus the text right away
 * — no second tap — and the list opens at the same time, so the technician can
 * type to filter immediately.
 *
 * The `<option>` children keep working, so call sites stay declarative:
 *   <Select value={x} onChange={(e) => setX(e.target.value)}>
 *     <option value="a">A</option>
 *   </Select>
 */

export interface SelectChangeEvent {
  target: { value: string };
}

interface SelectOptionItem {
  value: string;
  label: string;
  disabled?: boolean;
}

export interface SelectProps
  extends Omit<
    InputHTMLAttributes<HTMLInputElement>,
    'onChange' | 'value' | 'defaultValue' | 'children' | 'placeholder' | 'size' | 'type'
  > {
  value?: string | number;
  defaultValue?: string | number;
  onChange?: (event: SelectChangeEvent) => void;
  children?: ReactNode;
  /** Holat tanlanmaganda ko‘rinadigan matn. */
  placeholder?: string;
  invalid?: boolean;
  icon?: ReactNode;
}

function flattenText(node: ReactNode): string {
  if (node === null || node === undefined || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(flattenText).join('');
  if (isValidElement<{ children?: ReactNode }>(node)) return flattenText(node.props.children);
  return '';
}

/** `<option>` / `<optgroup>` bolalarini ro‘yxat elementlariga aylantiradi. */
function toOptions(children: ReactNode): SelectOptionItem[] {
  const items: SelectOptionItem[] = [];
  Children.forEach(children, (child) => {
    if (!isValidElement<{ value?: unknown; disabled?: boolean; children?: ReactNode }>(child))
      return;
    if (child.type === 'optgroup') {
      items.push(...toOptions(child.props.children));
      return;
    }
    if (child.type !== 'option') return;
    const label = flattenText(child.props.children);
    items.push({
      value: String(child.props.value ?? label),
      label,
      disabled: child.props.disabled,
    });
  });
  return items;
}

export const Select = forwardRef<HTMLInputElement, SelectProps>(function Select(
  {
    value,
    defaultValue,
    onChange,
    children,
    className,
    invalid,
    placeholder = '',
    icon,
    disabled,
    id,
    ...rest
  },
  forwardedRef,
) {
  const { t } = useI18n();
  const options = useMemo(() => toOptions(children), [children]);
  const [uncontrolled, setUncontrolled] = useState(() =>
    defaultValue === undefined ? '' : String(defaultValue),
  );
  const current = value === undefined ? uncontrolled : String(value ?? '');
  const selected = options.find((option) => option.value === current);
  const label = selected?.label ?? '';

  const [open, setOpen] = useState(false);
  // `null` = the field shows the selected label; a string = the user is typing.
  const [query, setQuery] = useState<string | null>(null);
  const [active, setActive] = useState(-1);

  const choosingRef = useRef(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const listId = useId();

  // Typing only filters when the text actually differs from the selected label,
  // so opening the list (which prefills the label) still shows every option.
  const filter = query !== null && query !== label ? query : '';
  const items = useMemo(
    () => (filter ? options.filter((option) => searchMatches(option.label, filter)) : options),
    [options, filter],
  );

  // Filtrlash ro‘yxatni qisqartirganda faol indeks chetdan chiqib ketmasin.
  const activeIndex = items.length ? Math.min(Math.max(active, 0), items.length - 1) : -1;

  useEffect(() => {
    if (!open || activeIndex < 0) return;
    const node = listRef.current?.children[activeIndex] as HTMLElement | undefined;
    node?.scrollIntoView({ block: 'nearest' });
  }, [open, activeIndex]);

  useEffect(() => {
    if (!open) return;
    const onDown = (event: Event) => {
      if (!rootRef.current?.contains(event.target as Node)) close();
    };
    document.addEventListener('pointerdown', onDown, true);
    return () => document.removeEventListener('pointerdown', onDown, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, label, current]);

  function close() {
    setOpen(false);
    setQuery(null);
    setActive(-1);
  }

  /**
   * Ro‘yxatni ochadi. Fokus matnga o‘tadi (yozib filtrash uchun), faqat o‘qcha
   * bilan ochilganda esa yo‘q — u holda ro‘yxat klaviatura ostida qolmaydi.
   */
  function openList(focusField = true) {
    setOpen(true);
    setQuery(label);
    const index = options.findIndex((option) => option.value === current);
    setActive(index >= 0 ? index : 0);
    const field = inputRef.current;
    if (focusField && field) {
      if (document.activeElement !== field) field.focus();
      // Matn tanlanadi: birinchi harf yozilishi bilan u filtrga aylanadi.
      field.select();
    }
  }

  function choose(option: SelectOptionItem) {
    if (option.disabled) return;
    if (value === undefined) setUncontrolled(option.value);
    if (option.value !== current) onChange?.({ target: { value: option.value } });
    choosingRef.current = true;
    close();
    // Fokus maydonning o‘zida qoladi, lekin ro‘yxat qayta ochilmaydi.
    inputRef.current?.focus();
    choosingRef.current = false;
  }

  function onPointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (disabled) return;
    const target = event.target as HTMLElement;
    // Clicks inside the open list belong to the option buttons.
    if (target.closest(`[data-select-menu="${listId}"]`)) return;
    // The arrow is a toggle, like every native select's arrow.
    if (target.closest('.select-chevron')) {
      event.preventDefault();
      if (open) close();
      else openList(false);
      return;
    }
    // A tap on the padding (the arrow's surroundings) focuses the field too, so
    // the first tap anywhere on a select behaves like a click on its text.
    if (target !== inputRef.current) {
      event.preventDefault();
      inputRef.current?.focus();
      if (!open) openList();
    }
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!open) {
        openList();
        return;
      }
      const step = event.key === 'ArrowDown' ? 1 : -1;
      setActive((index) => {
        if (!items.length) return -1;
        if (index < 0) return step > 0 ? 0 : items.length - 1;
        return (index + step + items.length) % items.length;
      });
      return;
    }
    if (event.key === 'Enter') {
      if (!open) {
        event.preventDefault();
        openList();
        return;
      }
      const option = items[activeIndex];
      if (option) {
        event.preventDefault();
        choose(option);
      }
      return;
    }
    if (event.key === 'Escape' && open) {
      event.preventDefault();
      close();
      return;
    }
    if (event.key === 'Tab') close();
  }

  function onBlur(event: FocusEvent<HTMLDivElement>) {
    if (rootRef.current?.contains(event.relatedTarget as Node)) return;
    close();
  }

  return (
    <div
      ref={rootRef}
      className={cn('select-field', className)}
      data-open={open || undefined}
      data-disabled={disabled || undefined}
      onPointerDown={onPointerDown}
      onBlur={onBlur}
    >
      {icon ? (
        <span className="select-icon" aria-hidden="true">
          {icon}
        </span>
      ) : null}
      <input
        {...rest}
        id={id}
        ref={(node) => {
          inputRef.current = node;
          if (typeof forwardedRef === 'function') forwardedRef(node);
          else if (forwardedRef) forwardedRef.current = node;
        }}
        type="text"
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={open && activeIndex >= 0 ? `${listId}-${activeIndex}` : undefined}
        aria-invalid={invalid ? true : rest['aria-invalid']}
        autoComplete="off"
        spellCheck={false}
        enterKeyHint="done"
        // The machine value (not the visible label) — for tests and for anyone
        // reading the form state from the DOM.
        data-value={current}
        value={query ?? label}
        placeholder={label ? undefined : placeholder}
        className={cn('select-input', icon ? 'has-icon' : undefined)}
        onChange={(event) => {
          setQuery(event.target.value);
          if (!open) setOpen(true);
          setActive(0);
        }}
        onKeyDown={onKeyDown}
        // Fokus — birinchi bosish yoki birinchi tegishda (brauzer o‘zi beradi).
        onFocus={() => {
          if (!open && !choosingRef.current) openList();
        }}
      />
      <ChevronDown className="select-chevron" size={16} aria-hidden="true" />
      {open ? (
        <div
          ref={listRef}
          id={listId}
          role="listbox"
          aria-label={rest['aria-label']}
          className="select-menu"
          data-select-menu={listId}
        >
          {items.length === 0 ? (
            <p className="select-menu-empty">{t('selectNoMatches')}</p>
          ) : (
            items.map((option, index) => (
              <button
                key={`${option.value}-${index}`}
                type="button"
                role="option"
                id={`${listId}-${index}`}
                data-value={option.value}
                aria-selected={option.value === current}
                className={cn(
                  'select-option',
                  option.value === current && 'is-selected',
                  index === activeIndex && 'is-active',
                )}
                disabled={option.disabled}
                tabIndex={-1}
                onClick={() => choose(option)}
              >
                <span>{option.label || '\u00a0'}</span>
                {option.value === current ? <Check size={14} aria-hidden="true" /> : null}
              </button>
            ))
          )}
        </div>
      ) : null}
    </div>
  );
});
