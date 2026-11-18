'use client';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Building2, Plus, ChevronDown, Zap } from 'lucide-react';
import {
  normalizeOrganizationName,
  searchOrganizations,
  type OrganizationSuggestion,
} from '@/lib/organization-directory';
import { useI18n } from '../providers';

/** A free-text combobox. All options already belong to the selected district. */
export function OrganizationInput({
  value,
  onChange,
  choices,
  disabled = false,
  institution = false,
  required = false,
  error,
}: {
  value: string;
  onChange: (value: string) => void;
  choices: readonly OrganizationSuggestion[];
  disabled?: boolean;
  institution?: boolean;
  required?: boolean;
  error?: string;
}) {
  const { t } = useI18n();
  const id = useId(),
    listId = `${id}-options`;
  const list = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const items = useMemo(() => searchOrganizations(choices, value), [choices, value]);
  const key = institution ? normalizeOrganizationName(value) : value.trim().toLowerCase();
  const isNew =
    !!key &&
    !choices.some(
      (item) => (institution ? item.searchName : item.name.trim().toLowerCase()) === key,
    );
  const visible = !disabled && open && items.length > 0;
  const close = () => {
    setOpen(false);
    setActive(-1);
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
    <div className="field span-2">
      <label className="field-label" htmlFor={id}>
        {t(institution ? 'institution' : 'organization')}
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
      </label>
      <div className="autocomplete">
        <div className="input-with-icon">
          <Building2 size={16} aria-hidden="true" />
          <input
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
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? `${id}-error` : isNew ? `${id}-new` : undefined}
            onChange={(event) => {
              onChange(event.target.value);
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
            className="autocomplete-menu"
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
      {error ? (
        <span className="field-error" id={`${id}-error`}>
          {error}
        </span>
      ) : (
        isNew && (
          <span className="field-hint institution-save-hint" id={`${id}-new`}>
            <Plus size={13} aria-hidden="true" /> {t('newOrganization')}
          </span>
        )
      )}
    </div>
  );
}
