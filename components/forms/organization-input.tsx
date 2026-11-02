'use client';
import { useId, useMemo, useState } from 'react';
import { Building2, Check, Plus, LoaderCircle, ChevronDown, Zap } from 'lucide-react';
import { filterLocal, normalizeSearch } from '@/lib/search-normalize';
import { useI18n, useOrganizations } from '../providers';

/**
 * Organization autocomplete backed by the in-memory cache.
 *
 * The organization list is loaded once (bootstrap on first paint, with a
 * one-time `/api/organizations` fallback) and then filtered locally. Typing
 * never sends a request to the Worker; Cyrillic and Latin spellings match the
 * same organization.
 */
export function OrganizationInput({
  value,
  onChange,
  disabled = false,
}: {
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
}) {
  const { t } = useI18n();
  const id = useId();
  const { organizations, loaded, ensureLoaded } = useOrganizations();
  const [open, setOpen] = useState(false),
    [active, setActive] = useState(-1);
  const items = useMemo(
    () => filterLocal(organizations, value, (org) => org.name).slice(0, 6),
    [organizations, value],
  );
  const select = (name: string) => {
    onChange(name);
    setOpen(false);
  };
  const isNew =
    value.trim().length >= 2 &&
    !organizations.some((o) => normalizeSearch(o.name) === normalizeSearch(value));
  const loading = !loaded && organizations.length === 0;
  return (
    <div className="autocomplete">
      <div className="input-with-icon">
        <Building2 size={16} />
        <input
          value={value}
          maxLength={160}
          disabled={disabled}
          placeholder={t('organizationPlaceholder')}
          autoComplete="off"
          role="combobox"
          aria-expanded={open}
          aria-controls={id}
          aria-autocomplete="list"
          aria-activedescendant={active >= 0 ? `${id}-${active}` : undefined}
          onChange={(e) => {
            onChange(e.target.value);
            setOpen(true);
            setActive(-1);
          }}
          onFocus={() => {
            // The app shell hydrates the cache from bootstrap on first paint.
            // This fallback only runs on a screen that never received it, and
            // still fires at most once per session - never per keystroke.
            if (!loaded) void ensureLoaded();
            setOpen(true);
          }}
          onBlur={() => setTimeout(() => setOpen(false), 120)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              setOpen(true);
              setActive((a) => Math.min(items.length - 1, a + 1));
            }
            if (e.key === 'ArrowUp') {
              e.preventDefault();
              setActive((a) => Math.max(0, a - 1));
            }
            if (e.key === 'Enter' && open && active >= 0 && items[active]) {
              e.preventDefault();
              select(items[active].name);
            }
            if (e.key === 'Escape') {
              e.stopPropagation();
              setOpen(false);
            }
          }}
        />
        {loading ? (
          <LoaderCircle size={14} className="spin input-end" />
        ) : (
          <ChevronDown size={14} className="input-end" />
        )}
      </div>
      {open && (
        <div
          className="autocomplete-menu"
          id={id}
          role="listbox"
          aria-label={t('selectOrganization')}
        >
          {items.map((item, index) => (
            <button
              type="button"
              role="option"
              aria-selected={active === index}
              id={`${id}-${index}`}
              className={active === index ? 'active' : ''}
              key={item.id}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => select(item.name)}
            >
              <span className="autocomplete-icon">
                <Building2 size={15} />
              </span>
              <span>
                {item.name}
                <small>
                  {item.equipmentCount} {t('devices')}
                </small>
              </span>
              {normalizeSearch(item.name) === normalizeSearch(value) && <Check size={15} />}
            </button>
          ))}
          {isNew && (
            <div className="autocomplete-new">
              <Plus size={15} />
              <span>
                <b>“{value.trim()}”</b>
                <small>{t('newOrganization')}</small>
              </span>
            </div>
          )}
          {!items.length && !isNew && !loading && (
            <div className="autocomplete-empty">{t('organizationPlaceholder')}</div>
          )}
          {organizations.length > 0 && (
            <div className="autocomplete-local">
              <Zap size={11} />
              {t('localSearchHint')}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
