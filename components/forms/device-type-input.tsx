'use client';
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import {
  Check,
  Laptop,
  Monitor,
  Package,
  Plus,
  Printer,
  Smartphone,
  Sparkles,
  WashingMachine,
  Wrench,
  type LucideIcon,
} from 'lucide-react';
import type { DeviceKind } from '@/lib/types';
import { BUILT_IN_DEVICE_KINDS, catalogOfKind, normalizeCatalogName } from '@/lib/catalog';
import { normalizeSearch } from '@/lib/search-normalize';
import { useCatalog, useI18n } from '../providers';

const KIND_ICONS: Record<DeviceKind, LucideIcon> = {
  phone: Smartphone,
  laptop: Laptop,
  printer: Printer,
  monitor: Monitor,
  appliance: WashingMachine,
  other: Package,
};

export interface DeviceTypeValue {
  /** Built-in artwork family; undefined means "let the server infer from name". */
  kind?: DeviceKind;
  /** Custom type from the workspace catalog; empty for built-in kinds. */
  deviceType: string;
}

/**
 * One-tap device type picker.
 *
 * Built-in families come first, then the workspace's own types (EKG, USI,
 * infusion pump, …) and finally an inline "new type" field. A typed type is
 * stored in the shared catalog, so the next intake offers it as a chip - no
 * settings screen, no extra request while typing.
 */
export function DeviceTypeInput({
  value,
  onChange,
  disabled = false,
}: {
  value: DeviceTypeValue;
  onChange: (value: DeviceTypeValue) => void;
  disabled?: boolean;
}) {
  const { t } = useI18n();
  const { catalog, loaded, ensureLoaded, remember } = useCatalog();
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState('');
  // Bootstrap already carries the catalog; this covers screens that mount the
  // form without that payload (one GET, never per keystroke).
  useEffect(() => {
    if (!loaded) void ensureLoaded();
  }, [loaded, ensureLoaded]);
  const inputRef = useRef<HTMLInputElement>(null);
  const customTypes = useMemo(() => {
    const items = catalogOfKind(catalog, 'device').map((item) => item.name);
    // An older record may point at a type that was later removed from the
    // catalog; keep it visible and selected instead of silently dropping it.
    const typed = normalizeCatalogName(value.deviceType);
    if (typed && !items.some((name) => normalizeSearch(name) === normalizeSearch(typed)))
      items.unshift(typed);
    return items;
  }, [catalog, value.deviceType]);
  const selectedKey = value.deviceType
    ? 'custom:' + normalizeSearch(value.deviceType)
    : (value.kind ?? '');
  const openAdd = () => {
    setAdding(true);
    // Wait for the input to mount before focusing it.
    window.setTimeout(() => inputRef.current?.focus(), 0);
  };
  const add = () => {
    const name = normalizeCatalogName(draft);
    if (name.length < 2) return;
    onChange({ kind: 'other', deviceType: name });
    void remember([{ kind: 'device', name }]);
    setDraft('');
    setAdding(false);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    // Enter adds the type instead of submitting the intake form.
    if (event.key === 'Enter') {
      event.preventDefault();
      add();
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      setAdding(false);
      setDraft('');
    }
  };
  return (
    <div className="device-type-input">
      <div className="device-type-chips" role="radiogroup" aria-label={t('deviceType')}>
        {BUILT_IN_DEVICE_KINDS.map(({ kind, label }) => {
          const Icon = KIND_ICONS[kind];
          const selected = selectedKey === kind;
          return (
            <button
              key={kind}
              type="button"
              role="radio"
              aria-checked={selected}
              className={`device-type-chip ${selected ? 'selected' : ''}`}
              onClick={() => onChange({ kind, deviceType: '' })}
              disabled={disabled}
            >
              <Icon size={15} />
              <span>{t(label)}</span>
              {selected && <Check size={12} className="device-type-check" />}
            </button>
          );
        })}
        {customTypes.map((name) => {
          const selected = selectedKey === 'custom:' + normalizeSearch(name);
          return (
            <button
              key={name}
              type="button"
              role="radio"
              aria-checked={selected}
              className={`device-type-chip device-type-custom ${selected ? 'selected' : ''}`}
              onClick={() => onChange({ kind: 'other', deviceType: name })}
              disabled={disabled}
            >
              <Wrench size={15} />
              <span>{name}</span>
              {selected && <Check size={12} className="device-type-check" />}
            </button>
          );
        })}
        <button
          type="button"
          className="device-type-chip device-type-add"
          onClick={openAdd}
          disabled={disabled || adding}
          aria-expanded={adding}
        >
          <Plus size={15} />
          <span>{t('addDeviceType')}</span>
        </button>
      </div>
      {adding ? (
        <div className="device-type-new">
          <input
            ref={inputRef}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={onKeyDown}
            maxLength={80}
            placeholder={t('deviceTypePlaceholder')}
            aria-label={t('addDeviceType')}
            disabled={disabled}
            autoComplete="off"
            enterKeyHint="done"
          />
          <button
            type="button"
            className="device-type-save"
            onClick={add}
            disabled={disabled || normalizeCatalogName(draft).length < 2}
          >
            <Plus size={13} />
            {t('add')}
          </button>
        </div>
      ) : (
        <span className="field-hint device-type-hint">
          <Sparkles size={11} />
          {t('deviceTypeHint')}
        </span>
      )}
    </div>
  );
}
