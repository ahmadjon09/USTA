'use client';
import useSWR from 'swr';
import {
  Activity,
  Cloud,
  Database,
  HardDrive,
  Image,
  Layers3,
  Server,
  Send,
  ShieldCheck,
} from 'lucide-react';
import {
  IMAGE_LOCATIONS,
  R2_STANDARD_FREE_BYTES,
  type ImageInventoryGroup,
  type SystemHealth,
  type WorkspaceInventory,
} from '@/lib/admin-metrics';
import { useI18n } from '../providers';
import { AdminRequestState, bytesText, countText, Meter, PanelHeading } from './dashboard-ui';
import styles from './dashboard.module.css';

const stateLabels = {
  ok: 'healthReadOk',
  partial: 'healthReadPartial',
  error: 'healthReadError',
  'not-configured': 'healthNotConfigured',
  configured: 'healthConfigured',
} as const;
type BadgeState = keyof typeof stateLabels;
const locationLabels = {
  r2: 'healthR2Registry',
  d1: 'healthD1Images',
  imgbb: 'imgbb',
  demo: 'healthLocalStore',
  unknown: 'healthUnknownStorage',
} as const;
function HealthBadge({ state }: { state: BadgeState }) {
  const { t } = useI18n();
  return (
    <span className={styles.badge} data-state={state}>
      <i aria-hidden="true" />
      {t(stateLabels[state])}
    </span>
  );
}

function inventoryTotals(items: ImageInventoryGroup[]) {
  return items.reduce(
    (sum, item) => ({ count: sum.count + item.count, bytes: sum.bytes + item.bytes }),
    { count: 0, bytes: 0 },
  );
}

function WorkspaceCounts({ data }: { data: WorkspaceInventory | null }) {
  const { t } = useI18n();
  const rows = [
    ['totalEquipment', data?.equipment],
    ['organizations', data?.organizations],
    [
      'healthActiveStaff',
      data ? `${countText(data.activeStaff)} / ${countText(data.staff)}` : undefined,
    ],
    ['healthSessions', data?.sessions],
    ['sparePartsTitle', data?.spareParts],
    ['recentActionsTitle', data?.eventsLast24h],
  ] as const;
  return (
    <section className={`panel ${styles.panel}`}>
      <PanelHeading title={t('healthWorkspaceCounts')} description={t('healthWorkspaceHint')} />
      <dl className={styles.details}>
        {rows.map(([label, value]) => (
          <div key={label}>
            <dt>{t(label)}</dt>
            <dd>{typeof value === 'number' ? countText(value) : (value ?? '—')}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

function Images({ inventory }: { inventory: WorkspaceInventory | null }) {
  const { t } = useI18n();
  const total = inventory && inventoryTotals(inventory.images);
  return (
    <section className={`panel ${styles.panel}`}>
      <PanelHeading title={t('healthImageRegistry')} description={t('healthImageRegistryHint')} />
      {!inventory || !total ? (
        <p className={styles.note}>{t('notAvailable')}</p>
      ) : (
        <>
          <div className={styles.tableScroll}>
            <table className={styles.table}>
              <caption className="sr-only">{t('healthImageRegistry')}</caption>
              <thead>
                <tr>
                  <th scope="col">{t('healthStorage')}</th>
                  <th scope="col">{t('healthImageCount')}</th>
                  <th scope="col">{t('healthSize')}</th>
                </tr>
              </thead>
              <tbody>
                {IMAGE_LOCATIONS.filter(
                  (location) =>
                    !['demo', 'unknown'].includes(location) ||
                    inventory.images.some((item) => item.location === location),
                ).map((location) => {
                  const { count, bytes } = inventoryTotals(
                    inventory.images.filter((item) => item.location === location),
                  );
                  return (
                    <tr key={location}>
                      <th scope="row">{t(locationLabels[location])}</th>
                      <td>{countText(count)}</td>
                      <td>{bytesText(bytes)}</td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr>
                  <th scope="row">{t('healthRegistryTotal')}</th>
                  <td>{countText(total.count)}</td>
                  <td>{bytesText(total.bytes)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
          <dl className={styles.imageKinds}>
            {(['equipment', 'receipt', 'avatar'] as const).map((kind) => {
              const { count } = inventoryTotals(
                inventory.images.filter((item) => item.purpose === kind),
              );
              return (
                <div key={kind}>
                  <dt>{t(`healthImage-${kind}`)}</dt>
                  <dd>{countText(count)}</dd>
                </div>
              );
            })}
          </dl>
        </>
      )}
    </section>
  );
}

export function SystemHealthView() {
  const { t, date } = useI18n();
  const { data, error, mutate } = useSWR<SystemHealth>('/api/admin/health');
  if (!data) return <AdminRequestState error={error} retry={() => void mutate()} />;
  const { r2, inventory } = data;
  const registered = inventory && inventoryTotals(inventory.images);
  const trackedR2 =
    inventory && inventoryTotals(inventory.images.filter((item) => item.location === 'r2'));
  const mismatch =
    r2.state === 'ok' &&
    trackedR2 &&
    (r2.count !== trackedR2.count || r2.bytes !== trackedR2.bytes);
  const lowerBound = r2.state === 'partial' ? '≥ ' : '';
  const runtime =
    data.runtime === 'demo'
      ? t('demo')
      : data.runtime === 'cloudflare'
        ? 'Cloudflare Workers'
        : t('healthServer');
  const services = [
    {
      name: data.runtime === 'demo' ? t('healthLocalStore') : 'Cloudflare D1',
      icon: Database,
      state: data.database.state,
      elapsed: data.database.elapsedMs,
      hint: t('healthDatabaseProbe'),
    },
    {
      name: 'Cloudflare KV',
      icon: Layers3,
      state: data.cache.state,
      elapsed: data.cache.elapsedMs,
      hint: t('healthCacheProbe'),
    },
    {
      name: 'imgbb',
      icon: Cloud,
      state: data.imgbbConfigured ? 'configured' : 'not-configured',
      elapsed: null,
      hint: t('healthImgbbProbe'),
    },
    {
      name: 'Telegram',
      icon: Send,
      state: data.telegramConfigured ? 'configured' : 'not-configured',
      elapsed: null,
      hint: t('healthTelegramProbe'),
    },
  ] as const;
  return (
    <div className={styles.stack} data-testid="system-health-page">
      {error && <AdminRequestState error={error} retry={() => void mutate()} />}
      <section className={`panel ${styles.hero}`} aria-label="Cloudflare R2">
        <div className={styles.heroHeading}>
          <div className={styles.heroTitle}>
            <span className={`${styles.icon} ${styles.heroIcon}`}>
              <HardDrive size={24} aria-hidden="true" />
            </span>
            <div>
              <span className={styles.eyebrow}>{t('healthObjectStorage')}</span>
              <h2>Cloudflare R2</h2>
              <p className={styles.muted}>{t('healthR2Scope')}</p>
            </div>
          </div>
          <HealthBadge state={r2.state} />
        </div>
        <dl className={styles.heroMetrics}>
          <div>
            <dt>{t('healthR2Images')}</dt>
            <dd data-testid="r2-object-count">
              {r2.count === null ? '—' : lowerBound + countText(r2.count)}
            </dd>
          </div>
          <div>
            <dt>{t('healthR2Bytes')}</dt>
            <dd data-testid="r2-bytes">
              {r2.bytes === null ? '—' : lowerBound + bytesText(r2.bytes)}
            </dd>
          </div>
          <div>
            <dt>{t('healthRegisteredImages')}</dt>
            <dd>{registered ? countText(registered.count) : '—'}</dd>
          </div>
        </dl>
        <div className={styles.capacity}>
          <div className={styles.capacityHeading}>
            <strong>{t('healthFreeReference')}</strong>
            <b>
              {bytesText(R2_STANDARD_FREE_BYTES)}-{t('healthStorageMonth')}
            </b>
          </div>
          <div className={styles.capacityDifference}>
            <span>{t('healthR2FreeSpace')}</span>
            <b>{t('healthCapacityUnavailable')}</b>
          </div>
          <p className={styles.muted}>{t('healthCapacityHint')}</p>
        </div>
        {r2.state === 'not-configured' && (
          <p className={styles.note}>
            {t(data.runtime === 'demo' ? 'healthDemoR2' : 'healthR2Missing')}
          </p>
        )}
        {r2.state === 'error' && <p className={styles.warning}>{t('healthR2Error')}</p>}
        {r2.state === 'partial' && <p className={styles.warning}>{t('healthR2Partial')}</p>}
        {mismatch && <p className={styles.warning}>{t('healthR2Mismatch')}</p>}
        {r2.checkedAt && (
          <p className={styles.muted}>
            {t('healthR2CheckedAt')}:{' '}
            <time dateTime={r2.checkedAt}>{date(r2.checkedAt, true)}</time>
            {r2.cached && <> · {t('healthR2Cached')}</>}
          </p>
        )}
      </section>

      <section className={`panel ${styles.panel}`}>
        <PanelHeading title={t('healthServices')} description={t('healthServicesHint')}>
          <span className={styles.tag}>
            <Server size={14} aria-hidden="true" />
            {runtime}
          </span>
        </PanelHeading>
        <ul className={styles.services}>
          {services.map(({ name, icon: Icon, hint, state, elapsed }) => (
            <li key={name}>
              <span className={styles.icon}>
                <Icon size={17} aria-hidden="true" />
              </span>
              <div className={styles.serviceText}>
                <strong>{name}</strong>
                <small className={styles.muted}>{hint}</small>
              </div>
              <HealthBadge state={state} />
              {elapsed != null && <span className={styles.latency}>{countText(elapsed)} ms</span>}
            </li>
          ))}
        </ul>
        <p className={styles.serviceFoot}>
          <ShieldCheck size={15} aria-hidden="true" />
          {t('healthReadOnly')}
        </p>
      </section>

      <div className={styles.columns}>
        <Images inventory={inventory} />
        <WorkspaceCounts data={inventory} />
      </div>
      <p className={styles.sampled}>
        <Activity size={14} aria-hidden="true" /> {t('healthCheckedAt')}:{' '}
        <time dateTime={data.checkedAt}>{date(data.checkedAt, true)}</time>
      </p>
    </div>
  );
}
