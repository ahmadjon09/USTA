'use client';
import { useState } from 'react';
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
  Maximize2,
  UserRoundCheck,
} from 'lucide-react';
import type { PublicEquipment } from '@/lib/types';
import { formatPhone, inferKind, initials } from '@/lib/utils';
import { useI18n, useImageViewer } from './providers';
import { Brand, StatusBadge, DeviceArtwork } from './ui/primitives';
/** Shared customer page. Without a token this is a visual preview: there are
 * no active links or controls, and live updates are owned by the route. */
export function PublicStatusView({
  equipment,
  token,
}: {
  equipment: PublicEquipment;
  token?: string;
}) {
  const viewImage = useImageViewer();
  const { t, locale, date: displayDate, toggleLocale } = useI18n();
  // A photo can become unreachable. Show the usual artwork instead.
  const [brokenPhotoUrl, setBrokenPhotoUrl] = useState<string | null>(null);
  const { qrSettings, acceptedBy } = equipment;
  const photoUrl =
    qrSettings.showPhoto && equipment.photoUrl !== brokenPhotoUrl ? equipment.photoUrl : null;
  const Card = token ? 'main' : 'article';
  const PageTitle = token ? 'h1' : 'h4';
  const DeviceTitle = token ? 'h2' : 'h5';
  const VisualControl = token ? 'button' : 'span';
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
    <div
      className={`public-layout theme-${qrSettings.theme}${token ? '' : ' public-layout-preview'}`}
    >
      <header className="public-top">
        <a href={token ? '/' : undefined} aria-label="Ustaxona">
          <Brand />
        </a>
        <VisualControl
          className="language-button"
          {...(token && { type: 'button', onClick: toggleLocale, 'aria-label': t('language') })}
        >
          <Globe2 size={14} />
          {locale === 'latn' ? 'O‘zbekcha' : 'Ўзбекча'}
          <ChevronDown size={11} />
        </VisualControl>
      </header>
      <Card className="public-card">
        <div className="public-card-heading">
          <span className="eyebrow">
            <ShieldCheck size={12} />
            {equipment.workspaceName}
          </span>
          <PageTitle className="public-title">{t('publicTitle')}</PageTitle>
          <p>{t('publicSubtitle')}</p>
        </div>
        <div className="public-device">
          {photoUrl ? (
            <VisualControl
              className="public-photo-button"
              {...(token && {
                type: 'button',
                title: t('publicPhotoHint'),
                'aria-label': t('publicPhotoHint'),
                onClick: () => viewImage(photoUrl, equipment.name),
              })}
            >
              <img
                className="public-photo"
                src={photoUrl}
                alt={equipment.name}
                loading="eager"
                decoding="async"
                onError={() => setBrokenPhotoUrl(photoUrl)}
              />
              <span className="public-photo-zoom" aria-hidden="true">
                <Maximize2 size={11} />
              </span>
            </VisualControl>
          ) : (
            <DeviceArtwork kind={inferKind(equipment.name)} />
          )}
          <div>
            <DeviceTitle className="public-device-name">{equipment.name}</DeviceTitle>
            <p>
              #{equipment.orderNumber} · {equipment.shortId}
            </p>
          </div>
        </div>
        <section className="public-status" aria-live={token ? 'polite' : undefined}>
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
        {qrSettings.showTimeline && (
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
        {qrSettings.showAcceptedBy && acceptedBy && (
          <section className="public-accepted">
            <span className="public-accepted-label">
              <UserRoundCheck size={12} />
              {t('publicAcceptedBy')}
            </span>
            <div className="public-accepted-row">
              {acceptedBy.avatarUrl ? (
                <img
                  className="public-accepted-avatar"
                  src={acceptedBy.avatarUrl}
                  alt={acceptedBy.fullName}
                  loading="lazy"
                  {...(token && {
                    title: t('viewPhoto'),
                    role: 'button',
                    tabIndex: 0,
                    onClick: () => viewImage(acceptedBy.avatarUrl!, acceptedBy.fullName),
                    onKeyDown: (event) => {
                      if (event.key !== 'Enter' && event.key !== ' ') return;
                      event.preventDefault();
                      viewImage(acceptedBy.avatarUrl!, acceptedBy.fullName);
                    },
                  })}
                />
              ) : (
                <span className="public-accepted-avatar fallback" aria-hidden="true">
                  {initials(acceptedBy.fullName)}
                </span>
              )}
              <div>
                <strong>{acceptedBy.fullName}</strong>
                {acceptedBy.phone && (
                  <a href={token ? 'tel:' + acceptedBy.phone : undefined}>
                    {formatPhone(acceptedBy.phone)}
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
      </Card>
      <footer className="public-footer">
        <a href={token ? '/login?next=' + encodeURIComponent('/q/' + token) : undefined}>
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
