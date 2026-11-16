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
  Ban,
  PackageCheck,
  CalendarDays,
  Maximize2,
  UserRoundCheck,
} from 'lucide-react';
import type { PublicEquipment } from '@/lib/types';
import { api } from '@/lib/client/api';
import { formatPhone, inferKind, initials } from '@/lib/utils';
import { useI18n, useImageViewer } from '@/components/providers';
import { Brand, StatusBadge, DeviceArtwork } from '@/components/ui/primitives';
export default function PublicStatus({
  initialEquipment,
  token,
}: {
  initialEquipment: PublicEquipment;
  token: string;
}) {
  const viewImage = useImageViewer();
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
    }, 60000);
    return () => {
      clearInterval(timer);
      controller.abort();
    };
  }, [token]);
  // A device the workshop could not repair still finishes this step: the customer
  // sees "Tuzatilmadi" with the date of that decision instead of a false "fixed".
  const unfixable = !!equipment.unrepairedAt || equipment.status === 'unrepaired';
  const steps = [
    { key: 'breakdownDate', date: equipment.breakdownAt, done: true, Icon: Wrench, tone: '' },
    { key: 'received', date: equipment.createdAt, done: true, Icon: Check, tone: '' },
    {
      key: unfixable ? 'unrepairedCheck' : 'repairedCheck',
      date: equipment.repairedAt ?? equipment.unrepairedAt,
      done: equipment.status !== 'repairing',
      Icon: unfixable ? Ban : Check,
      tone: unfixable ? 'is-unrepaired' : '',
    },
    {
      key: 'returnedCheck',
      date: equipment.returnedAt,
      done: equipment.status === 'returned',
      Icon: Check,
      tone: '',
    },
  ];
  return (
    <div className={`public-layout theme-${equipment.qrSettings.theme}`}>
      <header className="public-top">
        <a href="/" aria-label="Ustaxona">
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
          {equipment.qrSettings.showPhoto && equipment.photoUrl && !photoBroken ? (
            // The device photo is served through the token, never the upload id,
            // so a customer link can only ever show its own device. Tapping it
            // opens the same full-size viewer the staff app uses.
            <button
              type="button"
              className="public-photo-button"
              title={t('publicPhotoHint')}
              aria-label={t('publicPhotoHint')}
              onClick={() => viewImage(equipment.photoUrl!, equipment.name)}
            >
              <img
                className="public-photo"
                src={equipment.photoUrl}
                alt={equipment.name}
                loading="eager"
                decoding="async"
                onError={() => setPhotoBroken(true)}
              />
              <span className="public-photo-zoom" aria-hidden="true">
                <Maximize2 size={11} />
              </span>
            </button>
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
                  : equipment.status === 'unrepaired'
                    ? 'publicUnrepaired'
                    : 'publicReturned',
            )}
          </p>
        </section>
        {equipment.qrSettings.showTimeline && (
          <ol className="public-timeline">
            {steps.map(({ key, date, done, Icon, tone }) => (
              <li key={key} className={`${done ? 'completed' : ''} ${tone}`.trim()}>
                <span className="timeline-check">
                  {done ? <Icon size={11} /> : <Clock3 size={10} />}
                </span>
                <strong>{t(key)}</strong>
                <small>{date ? displayDate(date, true) : t('pending')}</small>
              </li>
            ))}
          </ol>
        )}
        {equipment.qrSettings.showAcceptedBy && equipment.acceptedBy && (
          <section className="public-accepted">
            <span className="public-accepted-label">
              <UserRoundCheck size={12} />
              {t('publicAcceptedBy')}
            </span>
            <div className="public-accepted-row">
              {equipment.acceptedBy.avatarUrl ? (
                <img
                  className="public-accepted-avatar"
                  src={equipment.acceptedBy.avatarUrl}
                  alt={equipment.acceptedBy.fullName}
                  title={t('viewPhoto')}
                  loading="lazy"
                  role="button"
                  tabIndex={0}
                  onClick={() =>
                    viewImage(equipment.acceptedBy!.avatarUrl!, equipment.acceptedBy!.fullName)
                  }
                  onKeyDown={(e) => {
                    if (e.key !== 'Enter' && e.key !== ' ') return;
                    e.preventDefault();
                    viewImage(equipment.acceptedBy!.avatarUrl!, equipment.acceptedBy!.fullName);
                  }}
                />
              ) : (
                <span className="public-accepted-avatar fallback" aria-hidden="true">
                  {initials(equipment.acceptedBy.fullName)}
                </span>
              )}
              <div>
                <strong>{equipment.acceptedBy.fullName}</strong>
                {equipment.acceptedBy.phone && (
                  <a href={'tel:' + equipment.acceptedBy.phone}>
                    {formatPhone(equipment.acceptedBy.phone)}
                  </a>
                )}
              </div>
            </div>
          </section>
        )}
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
