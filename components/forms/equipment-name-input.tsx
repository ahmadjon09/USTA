'use client';
import { useId, useMemo, useState } from 'react';
import { Package, Zap } from 'lucide-react';
import type { EquipmentCatalog } from '@/lib/equipment-catalog';
import { useI18n } from '../providers';

/** Catalog suggestions are optional; an uncatalogued device is still valid intake. */
export function EquipmentNameInput({
  value,
  onChange,
  catalog,
  error,
}: {
  value: string;
  onChange: (name: string) => void;
  catalog?: EquipmentCatalog;
  error?: string;
}) {
  const { t } = useI18n();
  const id = useId(),
    listId = `${id}-catalog`;
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const options = useMemo(() => catalog?.suggest(value) ?? [], [catalog, value]);
  const visible = open && options.length > 0;
  const select = (name: string) => {
    onChange(name);
    setOpen(false);
    setActive(-1);
  };

  return (
    <div className="field span-2">
      <label className="field-label" htmlFor={id}>
        {t('equipmentName')}{' '}
        <span className="required" aria-hidden="true">
          *
        </span>
      </label>
      <div className="autocomplete">
        <input
          id={id}
          value={value}
          onChange={(event) => {
            onChange(event.target.value);
            setOpen(true);
            setActive(-1);
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => {
            setOpen(false);
            setActive(-1);
          }}
          onKeyDown={(event) => {
            if (!options.length) return;
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              event.preventDefault();
              setOpen(true);
              setActive((index) =>
                event.key === 'ArrowDown'
                  ? Math.min(index + 1, options.length - 1)
                  : index < 0
                    ? options.length - 1
                    : Math.max(index - 1, 0),
              );
            } else if (visible && event.key === 'Enter' && options[active]) {
              event.preventDefault();
              select(options[active].reference.nameUz);
            } else if (visible && event.key === 'Escape') {
              event.stopPropagation();
              setOpen(false);
              setActive(-1);
            }
          }}
          placeholder={t('equipmentPlaceholder')}
          autoComplete="off"
          autoCapitalize="sentences"
          enterKeyHint="next"
          required
          minLength={2}
          maxLength={160}
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={visible}
          aria-controls={visible ? listId : undefined}
          aria-activedescendant={visible && options[active] ? `${listId}-${active}` : undefined}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-error` : undefined}
        />
        {visible && (
          <div
            className="autocomplete-menu"
            id={listId}
            role="listbox"
            aria-label={t('equipmentCatalog')}
          >
            {options.map(({ reference }, index) => (
              <button
                key={reference.id}
                id={`${listId}-${index}`}
                role="option"
                aria-selected={index === active}
                className={index === active ? 'active' : undefined}
                type="button"
                tabIndex={-1}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => select(reference.nameUz)}
              >
                <span className="autocomplete-icon">
                  <Package size={15} />
                </span>
                <span>
                  {reference.nameUz}
                  <small>
                    {reference.nameEn} · {reference.nameRu}
                  </small>
                </span>
              </button>
            ))}
            <div className="autocomplete-local" role="presentation">
              <Zap size={11} />
              {t('localSearchHint')}
            </div>
          </div>
        )}
      </div>
      {error && (
        <span className="field-error" id={`${id}-error`}>
          {error}
        </span>
      )}
    </div>
  );
}
