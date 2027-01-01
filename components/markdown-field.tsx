'use client';
import { useState } from 'react';
import { useI18n } from './providers';
import { MarkdownText } from './markdown-text';

/**
 * Textarea with a Markdown preview toggle. The value stays plain Markdown
 * text; the preview renders exactly what other users will see.
 */
export function MarkdownField({
  value,
  onChange,
  placeholder,
  rows = 3,
  maxLength = 2000,
  disabled,
  id,
  name,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  rows?: number;
  maxLength?: number;
  disabled?: boolean;
  id?: string;
  name?: string;
}) {
  const { t } = useI18n();
  const [preview, setPreview] = useState(false);
  return (
    <div className="markdown-field">
      <div className="markdown-field-tabs" role="tablist" aria-label="Markdown">
        <button
          type="button"
          role="tab"
          aria-selected={!preview}
          className={!preview ? 'is-active' : ''}
          onClick={() => setPreview(false)}
        >
          {t('markdownWrite')}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={preview}
          className={preview ? 'is-active' : ''}
          onClick={() => setPreview(true)}
        >
          {t('markdownPreview')}
        </button>
      </div>
      {preview ? (
        value.trim() ? (
          <div className="markdown-field-preview">
            <MarkdownText text={value} />
          </div>
        ) : (
          <p className="markdown-field-empty">{t('markdownPreviewEmpty')}</p>
        )
      ) : (
        <textarea
          id={id}
          name={name}
          rows={rows}
          maxLength={maxLength}
          placeholder={placeholder}
          value={value}
          disabled={disabled}
          onChange={(event) => onChange(event.target.value)}
        />
      )}
      <p className="markdown-field-hint">{t('markdownHint')}</p>
    </div>
  );
}
