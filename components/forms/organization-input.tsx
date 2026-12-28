'use client';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Building2, Check, CircleDashed, Plus, ChevronDown, Pencil, Zap } from 'lucide-react';
import {
  normalizeOrganizationName,
  searchOrganizations,
  type OrganizationSuggestion,
} from '@/lib/organization-directory';
import { useI18n } from '../providers';
import { Input } from '../ui/primitives';

/** A free-text combobox. All options already belong to the selected district. */
export function OrganizationInput({
  value,
  onChange,
  choices,
  disabled = false,
  institution = false,
  required = false,
  mode = 'intake',
  error,
  status,
  className,
}: {
  value: string;
  onChange: (value: string) => void;
  choices: readonly OrganizationSuggestion[];
  disabled?: boolean;
  institution?: boolean;
  required?: boolean;
  mode?: 'intake' | 'edit-organization';
  error?: string;
  status?: 'empty' | 'ai' | 'manual';
  className?: string;
}) {
  const { t } = useI18n();
  // Brauzer `required` xatosi (forma yuborilganda) matn sifatida ko‘rsatiladi.
  const [nativeError, setNativeError] = useState<string | null>(null);
  const shownError = error ?? nativeError ?? undefined;
  const id = useId(),
    listId = `${id}-options`;
  const list = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [filtering, setFiltering] = useState(false);
  const editingOrganization = mode === 'edit-organization';
  // An organization edit opens with a prefilled name. Browse the whole area
  // until the user types, without clearing the name they are editing.
  const query = editingOrganization && !filtering ? '' : value;
  const items = useMemo(() => searchOrganizations(choices, query), [choices, query]);
  const key = institution ? normalizeOrganizationName(value) : value.trim().toLowerCase();
  const isNew =
    !editingOrganization &&
    !!key &&
    !choices.some(
      (item) => (institution ? item.searchName : item.name.trim().toLowerCase()) === key,
    );
  const hint = isNew
    ? t('newOrganization')
    : editingOrganization && choices.length
      ? t('editOrganizationNameHint')
      : undefined;
  const visible = !disabled && open && items.length > 0;
  const close = () => {
    setOpen(false);
    setActive(-1);
    setFiltering(false);
  };
  const select = (name: string) => {
    onChange(name);
    close();
  };
  useEffect(() => {
    if (visible && active >= 0)
      list.current?.children[active]?.scrollIntoView({ block: 'nearest' });
  }, [visible, active]);

  return (
    <div className={`field span-2${status ? ` voice-field-${status}` : ''}${className ? ` ${className}` : ''}`}>
      <label className="field-label" htmlFor={id}>
        {t(editingOrganization ? 'companyName' : institution ? 'institution' : 'organization')}
        {required ? (
          <span className="required" aria-hidden="true">
            {' '}
            *
          </span>
        ) : (
          <span className="optional" aria-hidden="true">
            {t('optional')}
          </span>
        )}
        {status && (
          <span className={`field-origin field-origin-${status}`}>
            {status === 'ai' ? (
              <Check size={12} aria-hidden="true" />
            ) : status === 'manual' ? (
              <Pencil size={11} aria-hidden="true" />
            ) : (
              <CircleDashed size={11} aria-hidden="true" />
            )}
            {t(
              status === 'ai'
                ? 'voiceAiFilled'
                : status === 'manual'
                  ? 'voiceManualChanged'
                  : 'voiceEmpty',
            )}
          </span>
        )}
      </label>
      <div className="autocomplete">
        <div className="input-with-icon">
          <Building2 size={16} aria-hidden="true" />
          <Input
            id={id}
            role="combobox"
            className="organization-combobox"
            value={value}
            maxLength={160}
            required={required}
            disabled={disabled}
            placeholder={t(
              disabled
                ? 'selectDistrictFirst'
                : institution
                  ? 'institutionPlaceholder'
                  : 'organizationPlaceholder',
            )}
            autoComplete="off"
            aria-expanded={visible}
            aria-controls={visible ? listId : undefined}
            aria-autocomplete="list"
            aria-activedescendant={visible && items[active] ? `${listId}-${active}` : undefined}
            aria-invalid={shownError ? true : undefined}
            aria-describedby={shownError ? `${id}-error` : hint ? `${id}-hint` : undefined}
            onInvalid={(event) => {
              event.preventDefault();
              event.currentTarget.focus();
              setNativeError(t('fieldRequired'));
            }}
            onChange={(event) => {
              onChange(event.target.value);
              setNativeError(null);
              if (editingOrganization) setFiltering(true);
              setOpen(true);
              setActive(-1);
            }}
            onFocus={() => setOpen(true)}
            onClick={() => setOpen(true)}
            onBlur={close}
            onKeyDown={(event) => {
              if (event.key === 'Escape' && open) {
                event.stopPropagation();
                close();
              } else if (items.length && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
                event.preventDefault();
                setOpen(true);
                setActive((index) =>
                  event.key === 'ArrowDown'
                    ? Math.min(index + 1, items.length - 1)
                    : index < 0
                      ? items.length - 1
                      : Math.max(index - 1, 0),
                );
              } else if (event.key === 'Enter' && visible && items[active]) {
                event.preventDefault();
                select(items[active].name);
              }
            }}
          />
          <ChevronDown size={14} className="input-end" aria-hidden="true" />
        </div>
        {visible && (
          <div
            className={`autocomplete-menu${editingOrganization ? ' autocomplete-menu-inline' : ''}`}
            ref={list}
            role="listbox"
            id={listId}
            aria-label={t(institution ? 'selectInstitution' : 'selectOrganization')}
          >
            {items.map((item, index) => (
              <button
                key={`${item.source}:${item.id}`}
                type="button"
                role="option"
                aria-selected={active === index}
                id={`${listId}-${index}`}
                className={active === index ? 'active' : undefined}
                tabIndex={-1}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => select(item.name)}
              >
                <span className="autocomplete-icon" aria-hidden="true">
                  <Building2 size={15} />
                </span>
                <span>
                  {item.name}
                  <small>
                    {t(item.source === 'directory' ? 'institutionDirectory' : 'savedOrganization')}
                  </small>
                </span>
              </button>
            ))}
            <div className="autocomplete-local" aria-hidden="true">
              <Zap size={11} aria-hidden="true" />
              {t('localSearchHint')}
            </div>
          </div>
        )}
      </div>
      {shownError ? (
        <span className="field-error" id={`${id}-error`} role="alert">
          {shownError}
        </span>
      ) : (
        hint && (
          <span className="field-hint institution-save-hint" id={`${id}-hint`}>
            {!editingOrganization && <Plus size={13} aria-hidden="true" />}
            {hint}
          </span>
        )
      )}
    </div>
  );
}
