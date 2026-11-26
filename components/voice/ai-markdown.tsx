'use client';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

/** Safe, minimal Markdown for assistant transcripts. Raw HTML is never rendered. */
export function AiMarkdown({ text, streaming = false }: { text: string; streaming?: boolean }) {
  return (
    <div className={`ai-markdown${streaming ? ' is-streaming' : ''}`}>
      <ReactMarkdown
        skipHtml
        remarkPlugins={[remarkGfm]}
        components={{
          a: ({ children, href }) => (
            <a href={href} target="_blank" rel="noreferrer noopener">
              {children}
            </a>
          ),
        }}
      >
        {text}
      </ReactMarkdown>
      {streaming && <span className="ai-stream-cursor" aria-hidden="true" />}
    </div>
  );
}
