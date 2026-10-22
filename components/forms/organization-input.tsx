'use client';
import { useEffect, useId, useState } from 'react';
import { Building2, Check, Plus, LoaderCircle, ChevronDown } from 'lucide-react';
import type { Organization } from '@/lib/types';
import { api } from '@/lib/client/api';
import { useI18n } from '../providers';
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
  const [open, setOpen] = useState(false),
    [items, setItems] = useState<Organization[]>([]),
    [loading, setLoading] = useState(false),
    [active, setActive] = useState(-1),
    [focusVersion, setFocusVersion] = useState(0);
  useEffect(() => {
    if (!open) return;
    const abort = new AbortController();
    const timeout = setTimeout(() => {
      setLoading(true);
      api<Organization[]>('/api/organizations?q=' + encodeURIComponent(value), {
        signal: abort.signal,
      })
        .then((items) => {
          setItems(items);
          setActive(-1);
        })
        .catch(() => {})
        .finally(() => {
          if (!abort.signal.aborted) setLoading(false);
        });
    }, 180);
    return () => {
      clearTimeout(timeout);
      abort.abort();
    };
  }, [value, open, focusVersion]);
  const select = (name: string) => {
    onChange(name);
    setOpen(false);
  };
  const isNew =
    value.trim().length >= 2 &&
    !items.some((o) => o.name.toLowerCase() === value.trim().toLowerCase());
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
          }}
          onFocus={() => {
            setOpen(true);
            setFocusVersion((v) => v + 1);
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
          {items.slice(0, 6).map((item, index) => (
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
              {item.name.toLowerCase() === value.toLowerCase() && <Check size={15} />}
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
        </div>
      )}
    </div>
  );
}
