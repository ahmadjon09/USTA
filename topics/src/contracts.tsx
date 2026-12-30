import { useEffect, useState } from 'react';
import { ArrowLeft, FileCheck2, RefreshCw, Search } from 'lucide-react';
import type { TopicMessage, TopicMessagePage, TopicsOverview } from '@/lib/topics';
import { presentMessage, requestStamp, requestTopics, useDebounce, useResource } from './data';
import { goParent } from './location';
import { MessageCard } from './thread';
import { EmptyState, IconButton, RetryNotice, SearchBox, Skeletons } from './ui';
import type { Copy } from './copy';

interface OlderPage extends TopicMessagePage {
  started: number;
}

/** Workspace-wide contract-issued list, separate from a district conversation. */
export function ContractList({
  overview,
  viewer,
  t,
  epoch,
  refresh,
  online,
  inactive,
}: {
  overview: TopicsOverview;
  viewer: string;
  t: Copy;
  epoch: number;
  refresh: () => void;
  online: boolean;
  inactive: boolean;
}) {
  const [input, setInput] = useState('');
  const search = useDebounce(input);
  const params = new URLSearchParams({ q: search });
  const path = `/api/topics/contracts?${params}`;
  const head = useResource<TopicMessagePage>(path, viewer, epoch);
  const [pages, setPages] = useState<OlderPage[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string>();
  useEffect(() => {
    setPages([]);
    setError(undefined);
  }, [path, epoch]);

  const items = new Map<string, TopicMessage>();
  for (const page of pages)
    for (const item of page.items) items.set(item.id, presentMessage(item, viewer, page.started));
  for (const item of head.value?.items ?? [])
    items.set(item.id, presentMessage(item, viewer, head.started));
  const records = [...items.values()].sort(
    (a, b) => Number(b.orderNumber) - Number(a.orderNumber),
  );
  const before = pages.at(-1)?.before ?? head.value?.before;

  const earlier = async () => {
    if (!before || loading || !online) return;
    setLoading(true);
    setError(undefined);
    const started = requestStamp();
    try {
      const data = await requestTopics<TopicMessagePage>(
        `${path}&before=${encodeURIComponent(before)}`,
        viewer,
      );
      setPages((current) => [...current, { ...data, started }]);
    } catch (caught) {
      setError((caught as Error).message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <section
      className="contract-list-pane thread"
      data-pane="contracts"
      aria-label={t('contractDevices')}
      inert={inactive}
      aria-hidden={inactive || undefined}
    >
      <header className="feed-bar">
        <IconButton description={t('previous')} onClick={goParent} className="pane-back">
          <ArrowLeft size={21} />
        </IconButton>
        <span className="topic-avatar tone-blue" aria-hidden="true">
          <FileCheck2 size={21} />
        </span>
        <div className="feed-bar-copy">
          <h2 tabIndex={-1} data-pane-heading>
            {t('contractDevices')}
          </h2>
          <p>{t('contractDevicesHint')}</p>
        </div>
        <div className="feed-bar-actions">
          <IconButton
            description={t('search')}
            onClick={() => setInput('')}
            pressed={!!input}
          >
            <Search size={19} />
          </IconButton>
          <IconButton description={t('refresh')} onClick={refresh} disabled={!online}>
            <RefreshCw size={18} className={head.pending ? 'spin' : ''} />
          </IconButton>
        </div>
      </header>
      <div className="feed-search contract-list-search">
        <SearchBox label={t('searchDevices')} value={input} onChange={setInput} t={t} />
      </div>
      <div className="feed-scroll contract-list-scroll">
        {head.error && <RetryNotice message={head.error.message} t={t} retry={refresh} />}
        {error && <RetryNotice message={error} t={t} retry={() => void earlier()} />}
        {!head.value && !head.error && <Skeletons count={3} type="message" label={t('loading')} />}
        {head.value && records.length === 0 && (
          <EmptyState title={search ? t('noMatches') : t('noContracts')} kind="feed" />
        )}
        {before && (
          <div className="feed-earlier">
            <button type="button" onClick={() => void earlier()} disabled={loading || !online}>
              {loading ? t('loading') : t('earlier')}
            </button>
          </div>
        )}
        <div className="feed-timeline" aria-label={t('contractDevices')}>
          {records.map((message, index) => (
            <MessageCard
              key={message.id}
              message={message}
              t={t}
              demo={overview.demo}
              recent
              eager={index === 0}
              contractList
              locale={overview.locale}
            />
          ))}
        </div>
      </div>
    </section>
  );
}
