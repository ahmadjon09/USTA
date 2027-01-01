'use client';
import { useMemo } from 'react';
import { renderMarkdown } from '@/lib/markdown';

/**
 * Renders Markdown produced by people or by the AI. `renderMarkdown` escapes
 * all raw HTML first, so the resulting markup is safe to inject.
 */
export function MarkdownText({ text, className }: { text: string; className?: string }) {
  const html = useMemo(() => renderMarkdown(text), [text]);
  if (!html) return null;
  return (
    <div
      className={`md-text${className ? ` ${className}` : ''}`}
      // eslint-disable-next-line react/no-danger -- sanitized by renderMarkdown
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}
