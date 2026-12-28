import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import Link from 'next/link';
import { authenticatedUser } from '@/lib/server/auth';
import { d1Database, isDemo } from '@/lib/server/env';
import { withRepository } from '@/lib/server/repository';
import { forumStore } from '@/lib/server/telegram-forum-store';
import { assert } from '@/lib/server/errors';
import styles from './forum.module.css';
import { AlertTriangle } from 'lucide-react';

export const dynamic = 'force-dynamic';
export default async function ForumCrm({
  searchParams,
}: {
  searchParams: Promise<{ district?: string | string[]; before?: string | string[] }>;
}) {
  const request = new Request('http://internal/crm', { headers: await headers() });
  const user = await withRepository((repo) => authenticatedUser(request, repo, true));
  if (!user) redirect('/login?next=%2Fcrm');
  const params = await searchParams;
  const raw = params.district;
  const district = typeof raw === 'string' && raw.length <= 120 ? raw : null;
  const cursor =
    typeof params.before === 'string'
      ? params.before.match(/^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z)_(\d{1,12})$/)
      : null;
  const before = cursor ? { at: cursor[1], id: Number(cursor[2]) } : undefined;
  const db = d1Database();
  assert(db || isDemo(), 503, 'D1 ma’lumotlar bazasi ulanmagan');
  const store = db && forumStore(db);
  const [districts, page] = store
    ? await Promise.all([
        store.districts(user.workspaceId),
        store.list(user.workspaceId, district, 51, before),
      ])
    : [[], []];
  const records = page.slice(0, 50);
  const last = records.at(-1);
  const next =
    page.length > 50 && last
      ? `/crm?${new URLSearchParams({ ...(district ? { district } : {}), before: `${last.messageAt}_${last.messageId}` })}`
      : null;
  return (
    <main className={styles.shell}>
      <header className={styles.top}>
        <div>
          <h1>Telegram · CRM</h1>
          <p>Forum mavzularidan kelgan murojaatlar</p>
        </div>
        <Link className={styles.back} href="/">
          ← Bosh sahifa
        </Link>
      </header>
      <nav className={styles.filter} aria-label="Tuman bo‘yicha filter">
        <Link className={!district ? styles.selected : ''} href="/crm">
          Barchasi
        </Link>
        {districts.map((name) => (
          <Link
            key={name}
            className={district === name ? styles.selected : ''}
            href={`/crm?district=${encodeURIComponent(name)}`}
          >
            {name}
          </Link>
        ))}
      </nav>
      <div className={styles.list}>
        {records.map((row) => (
          <Link className={styles.card} href={`/crm/records/${row.id}`} key={row.id}>
            <div className={styles.meta}>
              <strong>{row.district}</strong>
              <span>{row.senderName}</span>
              <time dateTime={row.messageAt}>
                {new Date(row.messageAt).toLocaleString('uz-UZ', { timeZone: 'Asia/Tashkent' })}
              </time>
              {row.status === 'review' && (
                <span className={styles.warning}><AlertTriangle size={14} aria-hidden="true" />Qo‘lda tekshiring</span>
              )}
            </div>
            <p className={styles.summary}>{row.summary || 'Qayta ishlanmoqda…'}</p>
            <small className={styles.muted}>
              {row.messageType} · #{row.messageId}
            </small>
          </Link>
        ))}
        {!records.length && <div className={styles.card}>Hozircha yozuv yo‘q.</div>}
        {next && (
          <Link className={styles.card} href={next}>
            Keyingi yozuvlar →
          </Link>
        )}
      </div>
    </main>
  );
}
