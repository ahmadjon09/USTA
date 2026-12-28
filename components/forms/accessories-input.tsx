'use client';
import { useMemo, useState, type KeyboardEvent } from 'react';
import { Plus, Sparkles, X } from 'lucide-react';
import { MAX_ACCESSORIES, accessorySuggestions, normalizeAccessoryList } from '@/lib/accessories';
import { sortSpareParts } from '@/lib/spare-parts';
import { normalizeSearch } from '@/lib/search-normalize';
import { useI18n, useSpareParts } from '../providers';
import { Input } from '../ui/primitives';

/**
 * Accessories delivered with the device: suggested per device name, plus a
 * free-form field so the technician can add anything the list does not know.
 * Suggestions are matched alphabet-insensitively (Cyrillic or Latin).
 */
export function AccessoriesInput({
  value,
  onChange,
  deviceName,
  disabled = false,
}: {
  value: string[];
  onChange: (value: string[]) => void;
  deviceName: string;
  disabled?: boolean;
}) {
  const { t } = useI18n();
  const { parts } = useSpareParts();
  const [query, setQuery] = useState('');
  // Parts entered earlier in this workspace are offered next to the built-in
  // suggestions ("EKG" → 220V kabel, EKG kabeli, ...). The list is already in
  // memory from bootstrap, so this costs no request and works offline.
  const savedParts = useMemo(() => sortSpareParts(parts).map((part) => part.name), [parts]);
  // The dataset is small, so suggestions are computed locally for every
  // keystroke — no request, and the same list in either alphabet.
  const suggestions = useMemo(
    () => accessorySuggestions(deviceName, savedParts),
    [deviceName, savedParts],
  );
  const available = useMemo(() => {
    const selected = new Set(value.map(normalizeSearch));
    const needle = normalizeSearch(query);
    return suggestions
      .filter((item) => {
        const key = normalizeSearch(item);
        if (!key || selected.has(key)) return false;
        return !needle || key.includes(needle);
      })
      .slice(0, 8);
  }, [suggestions, value, query]);
  const add = (raw: string) => {
    const next = normalizeAccessoryList([...value, raw]);
    if (next.length !== value.length) onChange(next);
    setQuery('');
  };
  const remove = (item: string) => {
    const key = normalizeSearch(item);
    onChange(value.filter((entry) => normalizeSearch(entry) !== key));
  };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') {
      // Enter must add the accessory, not submit the intake form.
      event.preventDefault();
      if (query.trim()) add(query);
    }
    if (event.key === 'Backspace' && !query && value.length) remove(value[value.length - 1]);
  };
  const limitReached = value.length >= MAX_ACCESSORIES;
  return (
    <div className="accessories-input">
      {value.length > 0 && (
        <ul className="accessory-chips" aria-label={t('accessories')}>
          {value.map((item) => (
            <li key={normalizeSearch(item)} className="accessory-chip">
              <span>{item}</span>
              <button
                type="button"
                onClick={() => remove(item)}
                disabled={disabled}
                aria-label={`${t('remove')}: ${item}`}
              >
                <X size={11} />
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="accessory-add">
        <Input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={onKeyDown}
          placeholder={t('accessoryPlaceholder')}
          aria-label={t('addAccessory')}
          maxLength={80}
          disabled={disabled || limitReached}
          autoComplete="off"
        />
        <button
          type="button"
          className="accessory-add-button"
          onClick={() => query.trim() && add(query)}
          disabled={disabled || limitReached || !query.trim()}
        >
          <Plus size={13} />
          {t('add')}
        </button>
      </div>
      {available.length > 0 && (
        <div className="accessory-suggestions">
          <span className="accessory-suggestions-label">
            <Sparkles size={11} />
            {t('suggestedAccessories')}
          </span>
          <div className="accessory-suggestion-list">
            {available.map((item) => (
              <button
                type="button"
                key={normalizeSearch(item)}
                className="accessory-suggestion"
                onClick={() => add(item)}
                disabled={disabled || limitReached}
              >
                <Plus size={11} />
                {item}
              </button>
            ))}
          </div>
        </div>
      )}
      <span className="field-hint">
        {limitReached ? t('accessoryLimit') : t('accessoriesHint')}
      </span>
    </div>
  );
}
