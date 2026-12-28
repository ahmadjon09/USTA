'use client';
import { useState } from 'react';
import useSWR from 'swr';
import {
  BarChart3,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Layers3,
  MapPin,
  Package,
  Tag,
} from 'lucide-react';
import {
  NO_DISTRICT,
  STATISTICS_MAX_NAME_PAGE,
  type EquipmentStatistics,
  type StatisticsPeriod,
  type StatisticsResponse,
} from '@/lib/admin-metrics';
import { EQUIPMENT_STATUSES, type DeviceKind, type EquipmentStatus } from '@/lib/types';
import { toCyrillic } from '@/lib/i18n';
import { useOrganizationDirectory } from '../organization-directory-provider';
import { useI18n } from '../providers';
import { Button, StatusBadge, Select } from '../ui/primitives';
import { AdminRequestState, countText, Meter, MetricCard, PanelHeading } from './dashboard-ui';
import styles from './dashboard.module.css';

const kindLabels: Record<DeviceKind, string> = {
  phone: 'statsKindPhone',
  laptop: 'statsKindLaptop',
  printer: 'statsKindPrinter',
  monitor: 'statsKindMonitor',
  appliance: 'statsKindAppliance',
  other: 'statsKindOther',
};
const emptyStatuses = (): Record<EquipmentStatus, number> => ({
  repairing: 0,
  ready: 0,
  unrepaired: 0,
  returned: 0,
});

function summarize(data: EquipmentStatistics, selected: string) {
  const districts = new Map<string, number>();
  const status = emptyStatuses();
  const kinds = new Map<DeviceKind, number>();
  let total = 0;
  for (const group of data.groups) {
    const key = group.districtId ?? NO_DISTRICT;
    districts.set(key, (districts.get(key) ?? 0) + group.count);
    if (selected && selected !== key) continue;
    total += group.count;
    status[group.status] += group.count;
    kinds.set(group.kind, (kinds.get(group.kind) ?? 0) + group.count);
  }
  const areaCount = districts.size - Number(districts.has(NO_DISTRICT));
  return { districts, areaCount, total, status, kinds };
}

export function StatisticsView() {
  const { t, date, locale } = useI18n();
  const { districts, districtNames } = useOrganizationDirectory();
  const [period, setPeriod] = useState<StatisticsPeriod>('all');
  const [district, setDistrict] = useState('');
  const [namePage, setNamePage] = useState(1);
  const params = new URLSearchParams({ period, page: String(namePage) });
  if (district) params.set('district', district);
  const { data, error, mutate } = useSWR<StatisticsResponse>('/api/admin/statistics?' + params, {
    keepPreviousData: true,
  });
  const selectDistrict = (value: string) => {
    setDistrict(value);
    setNamePage(1);
  };
  const areaLabel = (id: string) => {
    if (!id) return t('statsAllDistricts');
    if (id === NO_DISTRICT) return t('statsNoDistrict');
    const name = districtNames.get(id);
    return name && locale === 'cyrl' ? toCyrillic(name) : (name ?? t('statsUnknownDistrict'));
  };
  // The summary covers the entire period, so it can stay visible while a
  // district or name page loads. Never show another district's names as ours.
  const summary = data?.period === period ? summarize(data, district) : null;
  const names = summary && data?.district === (district || null) ? data.names : null;
  const namesLoading = !error && names?.page !== namePage;
  const sortedAreas = summary
    ? [...summary.districts].sort(
        (a, b) => b[1] - a[1] || areaLabel(a[0]).localeCompare(areaLabel(b[0])),
      )
    : [];
  const maxAreaCount = sortedAreas[0]?.[1] ?? 0;
  const areaOptions = [
    ...new Set([
      ...districts.map(({ id }) => id),
      ...sortedAreas.map(([id]) => id).filter((id) => id !== NO_DISTRICT),
      ...(district && district !== NO_DISTRICT ? [district] : []),
    ]),
  ];
  const pages = names
    ? Math.min(STATISTICS_MAX_NAME_PAGE, Math.max(1, Math.ceil(names.total / names.pageSize)))
    : 1;
  return (
    <div className={styles.stack} data-testid="statistics-page">
      <section className={`panel ${styles.filters}`} aria-label={t('statsFilters')}>
        <div className={styles.filterIntro}>
          <span className={styles.icon}>
            <CalendarDays size={19} aria-hidden="true" />
          </span>
          <span>
            <strong>{t('statsFilters')}</strong>
            <small className={styles.muted}>{t('statsIntakeHint')}</small>
          </span>
        </div>
        <label className="field">
          <span className="field-label">{t('statsPeriod')}</span>
          <Select
            value={period}
            onChange={(e) => {
              setPeriod(e.target.value as StatisticsPeriod);
              setNamePage(1);
            }}
          >
            <option value="all">{t('exportAllTime')}</option>
            <option value="month">{t('exportThisMonth')}</option>
            <option value="year">{t('exportThisYear')}</option>
          </Select>
        </label>
        <label className="field">
          <span className="field-label">{t('district')}</span>
          <Select value={district} onChange={(e) => selectDistrict(e.target.value)}>
            <option value="">{t('statsAllDistricts')}</option>
            {areaOptions.map((id) => (
              <option key={id} value={id}>
                {areaLabel(id)}
              </option>
            ))}
            <option value={NO_DISTRICT}>{t('statsNoDistrict')}</option>
          </Select>
        </label>
      </section>
      {(!summary || error) && <AdminRequestState error={error} retry={() => void mutate()} />}
      {data && summary && (
        <>
          <div className={styles.metricGrid}>
            <MetricCard
              icon={Package}
              label={t('totalEquipment')}
              value={countText(summary.total)}
              hint={areaLabel(district)}
            />
            <MetricCard
              icon={Tag}
              label={t('statsDistinctNames')}
              value={names ? countText(names.total) : '—'}
              hint={areaLabel(district)}
            />
            <MetricCard
              icon={MapPin}
              label={t('statsDistrictCoverage')}
              value={countText(summary.areaCount)}
              hint={t('statsPeriodTotal')}
            />
            <MetricCard
              icon={Layers3}
              label={t('statsUnassignedCount')}
              value={countText(summary.districts.get(NO_DISTRICT) ?? 0)}
              hint={t('statsPeriodTotal')}
            />
          </div>
          <div className={styles.columns}>
            <section className={`panel ${styles.panel}`}>
              <PanelHeading title={t('statsByDistrict')} description={t('statsDistrictHint')} />
              {!sortedAreas.length ? (
                <p className={styles.note}>{t('exportEmpty')}</p>
              ) : (
                <ul className={styles.areaList}>
                  {sortedAreas.map(([id, total]) => (
                    <li key={id}>
                      <button
                        type="button"
                        aria-pressed={district === id}
                        className={styles.areaRow}
                        onClick={() => selectDistrict(district === id ? '' : id)}
                      >
                        <span className={styles.areaLabel}>{areaLabel(id)}</span>
                        <strong>{countText(total)}</strong>
                        <Meter value={total} max={maxAreaCount} />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
            <section className={`panel ${styles.panel}`}>
              <PanelHeading title={t('statsByStatus')} description={areaLabel(district)} />
              <dl className={styles.statusList}>
                {EQUIPMENT_STATUSES.map((status) => (
                  <div key={status}>
                    <dt>
                      <StatusBadge status={status} />
                    </dt>
                    <dd>{countText(summary.status[status])}</dd>
                    <dd className={styles.statusMeter} aria-hidden="true">
                      <Meter value={summary.status[status]} max={summary.total} tone={status} />
                    </dd>
                  </div>
                ))}
              </dl>
              <h3 className={styles.subheading}>{t('statsStoredKinds')}</h3>
              <p className={styles.muted}>{t('statsStoredKindsHint')}</p>
              {summary.kinds.size ? (
                <dl className={styles.details}>
                  {[...summary.kinds]
                    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
                    .map(([kind, count]) => (
                      <div key={kind}>
                        <dt>{t(kindLabels[kind])}</dt>
                        <dd>{countText(count)}</dd>
                      </div>
                    ))}
                </dl>
              ) : (
                <p className={styles.note}>{t('exportEmpty')}</p>
              )}
            </section>
          </div>
          <section className={`panel ${styles.panel}`} aria-busy={namesLoading}>
            <PanelHeading title={t('statsNames')} description={t('statsNamesHint')}>
              <span className={styles.tag}>
                <MapPin size={14} aria-hidden="true" />
                {areaLabel(district)}
              </span>
            </PanelHeading>
            {!names ? (
              <p className={styles.note} role="status">
                {t(error ? 'notAvailable' : 'loading')}
              </p>
            ) : names.items.length ? (
              <div className={styles.tableScroll}>
                <table className={styles.table}>
                  <caption className="sr-only">{t('statsNames')}</caption>
                  <thead>
                    <tr>
                      <th scope="col">{t('equipmentName')}</th>
                      <th scope="col">{t('statsDeviceCount')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {names.items.map(({ name, count }) => (
                      <tr key={name}>
                        <th scope="row">{name}</th>
                        <td>{countText(count)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className={styles.note}>{t(names.total ? 'noResults' : 'exportEmpty')}</p>
            )}
            {names && (pages > 1 || namePage > 1) && (
              <div className={styles.paging}>
                <span>
                  {t('page')} {countText(names.page)} / {countText(pages)}
                  {namesLoading && <> · {t('loading')}</>}
                </span>
                <div>
                  <Button
                    variant="secondary"
                    aria-label={t('previous')}
                    onClick={() => setNamePage(Math.max(1, Math.min(pages, namePage - 1)))}
                    disabled={namesLoading || namePage === 1}
                  >
                    <ChevronLeft size={17} />
                  </Button>
                  <Button
                    variant="secondary"
                    aria-label={t('next')}
                    onClick={() => setNamePage(namePage + 1)}
                    disabled={names.page !== namePage || namePage >= pages}
                  >
                    <ChevronRight size={17} />
                  </Button>
                </div>
              </div>
            )}
          </section>
          <p className={styles.sampled}>
            <BarChart3 size={14} aria-hidden="true" /> {t('statisticsCheckedAt')}:{' '}
            <time dateTime={data.checkedAt}>{date(data.checkedAt, true)}</time>
          </p>
        </>
      )}
    </div>
  );
}
