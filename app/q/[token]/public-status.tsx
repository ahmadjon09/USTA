'use client';
import { useEffect, useState } from 'react';
import {
  Check,
  LockKeyhole,
  Globe2,
  ChevronDown,
  ArrowUpRight,
  ShieldCheck,
  Wrench,
  Clock3,
  CheckCircle2,
  PackageCheck,
  CalendarDays,
} from 'lucide-react';
import type { PublicEquipment } from '@/lib/types';
import { api } from '@/lib/client/api';
import { inferKind } from '@/lib/utils';
import { useI18n } from '@/components/providers';
import { Brand, StatusBadge, DeviceArtwork } from '@/components/ui/primitives';
export default function PublicStatus({
  initialEquipment,
  token,
}: {
  initialEquipment: PublicEquipment;
  token: string;
}) {
  const [equipment, setEquipment] = useState(initialEquipment),
    // A stored photo can become unreachable (the external host deleted it, the
    // Worker is mid-deploy). Fall back to the artwork instead of a broken icon.
    [photoBroken, setPhotoBroken] = useState(false),
    { t, locale, date: displayDate, toggleLocale } = useI18n();
  useEffect(() => setPhotoBroken(false), [equipment.photoUrl]);
  useEffect(() => {
    const controller = new AbortController();
    const timer = setInterval(() => {
      if (!document.hidden && navigator.onLine)
        api<PublicEquipment>('/api/public/' + token, { signal: controller.signal })
          .then(setEquipment)
          .catch(() => {});
    }, 30000);
    return () => {
      clearInterval(timer);
      controller.abort();
    };
  }, [token]);
  const steps = [
    { key: 'breakdownDate', date: equipment.breakdownAt, done: true, Icon: Wrench },
    { key: 'received', date: equipment.createdAt, done: true, Icon: Check },
    {
      key: 'repairedCheck',
      date: equipment.repairedAt,
      done: equipment.status !== 'repairing',
      Icon: Check,
    },
    {
      key: 'returnedCheck',
      date: equipment.returnedAt,
      done: equipment.status === 'returned',
      Icon: Check,
    },
  ];
  return (
    <div className="public-layout">
      <header className="public-top">
        <a href="/" aria-label="Xolt">
          <Brand />
        </a>
        <button className="language-button" onClick={toggleLocale} aria-label={t('language')}>
          <Globe2 size={14} />
          {locale === 'latn' ? 'O‘zbekcha' : 'Ўзбекча'}
          <ChevronDown size={11} />
        </button>
      </header>
      <main className="public-card">
        <div className="public-card-heading">
          <span className="eyebrow">
            <ShieldCheck size={12} />
            {equipment.workspaceName}
          </span>
          <h1>{t('publicTitle')}</h1>
          <p>{t('publicSubtitle')}</p>
        </div>
        <div className="public-device">
          {equipment.photoUrl && !photoBroken ? (
            // The device photo is served through the token, never the upload id,
            // so a customer link can only ever show its own device.
            <img
              className="public-photo"
              src={equipment.photoUrl}
              alt={equipment.name}
              loading="eager"
              decoding="async"
              onError={() => setPhotoBroken(true)}
            />
          ) : (
            <DeviceArtwork kind={inferKind(equipment.name)} />
          )}
          <div>
            <h2>{equipment.name}</h2>
            <p>
              #{equipment.orderNumber} · {equipment.shortId}
            </p>
          </div>
        </div>
        <section className="public-status" aria-live="polite">
          <StatusBadge status={equipment.status} />
          <p>
            {t(
              equipment.status === 'repairing'
                ? 'publicRepairing'
                : equipment.status === 'ready'
                  ? 'publicReady'
                  : 'publicReturned',
            )}
          </p>
        </section>
        <ol className="public-timeline">
          {steps.map(({ key, date, done, Icon }) => (
            <li key={key} className={done ? 'completed' : ''}>
              <span className="timeline-check">
                {done ? <Icon size={11} /> : <Clock3 size={10} />}
              </span>
              <strong>{t(key)}</strong>
              <small>{date ? displayDate(date, true) : '—'}</small>
            </li>
          ))}
        </ol>
        <div className="public-card-footer">
          <LockKeyhole size={13} />
          <span>{t('publicPrivacy')}</span>
        </div>
      </main>
      <footer className="public-footer">
        <a href={'/login?next=' + encodeURIComponent('/q/' + token)}>
          {t('staffLogin')}
          <ArrowUpRight size={12} />
        </a>
        <p>
          <CheckCircle2 size={11} />
          {t('poweredBy')}
        </p>
      </footer>
    </div>
  );
}
