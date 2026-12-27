import { headers } from 'next/headers';
import { redirect, notFound } from 'next/navigation';
import Link from 'next/link';
import { authenticatedUser } from '@/lib/server/auth';
import { d1Database, isDemo } from '@/lib/server/env';
import { withRepository } from '@/lib/server/repository';
import { forumStore } from '@/lib/server/telegram-forum-store';
import { assert } from '@/lib/server/errors';
import styles from '../../forum.module.css';
import { AlertTriangle } from 'lucide-react';

export const dynamic = 'force-dynamic';
export default async function ForumRecord({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const request = new Request('http://internal/crm/records/' + id, { headers: await headers() });
  const user = await withRepository((repo) => authenticatedUser(request, repo, true));
  if (!user) redirect('/login?next=' + encodeURIComponent(`/crm/records/${id}`));
  const db = d1Database();
  assert(db || isDemo(), 503, 'D1 ma’lumotlar bazasi ulanmagan');
  const record = db ? await forumStore(db).get(user.workspaceId, id) : null;
  if (!record) notFound();
  return (
    <main className={styles.shell}>
      <header className={styles.top}>
        <div>
          <h1>{record.district}</h1>
          <p>Telegram · CRM yozuvi</p>
        </div>
        <Link className={styles.back} href="/crm">
          ← CRM ro‘yxati
        </Link>
      </header>
      <div className={styles.detail}>
        <section className={styles.card}>
          <h2>Mazmuni</h2>
          <p>{record.summary || 'Qayta ishlanmoqda…'}</p>
          {record.status === 'review' && <p className={styles.warning}><AlertTriangle size={14} aria-hidden="true" />Qo‘lda tekshiring</p>}
        </section>
        <section className={styles.card}>
          <h2>Yuboruvchi va manba</h2>
          <p>
            {record.senderName} {record.username ? `(@${record.username})` : ''}
          </p>
          <p className={styles.muted}>
            User ID: {record.senderId ?? 'Anonim admin'} · Xabar: #{record.messageId} · Topic:{' '}
            {record.threadId}
          </p>
          <p className={styles.muted}>
            Vaqt:{' '}
            {new Date(record.messageAt).toLocaleString('uz-UZ', { timeZone: 'Asia/Tashkent' })} ·
            Turi: {record.messageType}
          </p>
          <p className={styles.muted}>
            CRM ID: {record.id} · Bot javobi: {record.replyMessageId ?? '—'}
          </p>
        </section>
        {record.originalText && (
          <section className={styles.card}>
            <h2>Asl xabar / izoh</h2>
            <p>{record.originalText}</p>
          </section>
        )}
        {record.transcript && (
          <section className={styles.card}>
            <h2>Transkripsiya / rasmdagi matn</h2>
            <p>{record.transcript}</p>
          </section>
        )}
        {record.photoFileId && (
          <section className={styles.card}>
            <h2>Rasm file_id</h2>
            <p>{record.photoFileId}</p>
            <small className={styles.muted}>
              Telegram file_id faqat bot orqali ochiladi; ochiq havola emas.
            </small>
          </section>
        )}
      </div>
    </main>
  );
}
