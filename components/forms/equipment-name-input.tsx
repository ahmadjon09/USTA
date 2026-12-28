'use client';
import { useId, useMemo, useState } from 'react';
import { Check, CircleDashed, Package, Pencil, Zap } from 'lucide-react';
import type { EquipmentCatalog } from '@/lib/equipment-catalog';
import { useI18n } from '../providers';
import { Input } from '../ui/primitives';

/** Catalog suggestions are optional; an uncatalogued device is still valid intake. */
export function EquipmentNameInput({
  value,
  onChange,
  catalog,
  error,
  status,
  className,
}: {
  value: string;
  onChange: (name: string) => void;
  catalog?: EquipmentCatalog;
  error?: string;
  status?: 'empty' | 'ai' | 'manual';
  className?: string;
}) {
  const { t } = useI18n();
  const id = useId(),
    listId = `${id}-catalog`;
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  // Brauzer `required` xatosi (forma yuborilganda) matn sifatida ko‘rsatiladi.
  const [nativeError, setNativeError] = useState<string | null>(null);
  const shownError = error ?? nativeError ?? undefined;
  const options = useMemo(() => catalog?.suggest(value) ?? [], [catalog, value]);
  const visible = open && options.length > 0;
  const select = (name: string) => {
    onChange(name);
    setOpen(false);
    setActive(-1);
  };

  return (
    <div className={`field span-2${status ? ` voice-field-${status}` : ''}${className ? ` ${className}` : ''}`}>
      <label className="field-label" htmlFor={id}>
        {t('equipmentName')}{' '}
        <span className="required" aria-hidden="true">
          *
        </span>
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
        <Input
          id={id}
          value={value}
          onInvalid={(event) => {
            event.preventDefault();
            event.currentTarget.focus();
            setNativeError(t('fieldRequired'));
          }}
          onChange={(event) => {
            onChange(event.target.value);
            setNativeError(null);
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
          aria-invalid={shownError ? true : undefined}
          aria-describedby={shownError ? `${id}-error` : undefined}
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
      {shownError && (
        <span className="field-error" id={`${id}-error`} role="alert">
          {shownError}
        </span>
      )}
    </div>
  );
}
