'use client';
import {
  ArrowUpRight,
  ArrowRight,
  Package,
  Wrench,
  CheckCheck,
  CheckCircle2,
  CalendarDays,
} from 'lucide-react';
import type { Summary, RepairLog } from '@/lib/types';
import { useI18n, usePreferences } from './providers';
import { Avatar } from './ui/primitives';
import { useEffect, useState } from 'react';
function MiniBars({ values, color }: { values: number[]; color: string }) {
  const max = Math.max(1, ...values);
  return (
    <span className="mini-bars" aria-hidden="true">
      {values.map((v, i) => (
        <i
          key={i}
          style={{
            height: `${Math.max(12, (v / max) * 100)}%`,
            background: color,
            opacity: i === values.length - 1 ? 1 : 0.45 + i * 0.065,
          }}
        />
      ))}
    </span>
  );
}
export function StatCards({
  summary,
  onStatus,
}: {
  summary: Summary;
  onStatus: (status: string) => void;
}) {
  const { t } = useI18n();
  const cards = [
    {
      key: 'all',
      label: 'totalEquipment',
      value: summary.total,
      Icon: Package,
      kind: 'total',
      hint: `${summary.thisMonth} ${t('thisMonth')}`,
      values: summary.daily.map((d) => d.received),
      color: '#63826d',
    },
    {
      key: 'repairing',
      label: 'repairing',
      value: summary.repairing,
      Icon: Wrench,
      kind: 'repairing',
      hint: t('inProgress'),
      values: summary.daily.map((d) => Math.max(0, d.received - d.returned)),
      color: '#c8a05a',
    },
    {
      key: 'ready',
      label: 'ready',
      value: summary.ready,
      Icon: CheckCircle2,
      kind: 'ready',
      hint: t('readyForPickup'),
      values: summary.daily.map((d) => d.received),
      color: '#96ba66',
    },
    {
      key: 'returned',
      label: 'returned',
      value: summary.returned,
      Icon: CheckCheck,
      kind: 'returned',
      hint: t('successfullyReturned'),
      values: summary.daily.map((d) => d.returned),
      color: '#9aa49c',
    },
  ];
  return (
    <div className="stats-grid">
      {cards.map(({ key, label, value, Icon, kind, hint, values, color }) => (
        <button className={`stat-card stat-${kind}`} key={key} onClick={() => onStatus(key)}>
          <span className="stat-top">
            <span>{t(label)}</span>
            <span className="stat-icon">
              <Icon size={17} strokeWidth={1.7} />
            </span>
          </span>
          <span className="stat-value">
            {String(value).padStart(2, '0')}
            <span>{t('unit')}</span>
          </span>
          <span className="stat-bottom">
            <span>
              {kind === 'total' && <ArrowUpRight size={13} />} {hint}
            </span>
            <MiniBars values={values} color={color} />
          </span>
        </button>
      ))}
    </div>
  );
}
export function ReceiptChart({ summary }: { summary: Summary }) {
  const { t, date, dayOfWeek } = useI18n();
  const max = Math.max(
    4,
    Math.ceil(Math.max(...summary.daily.map((d) => Math.max(d.received, d.returned))) / 2) * 2,
  );
  return (
    <section className="panel receipt-panel">
      <div className="panel-header">
        <h2>{t('receiptAndReturn')}</h2>
        <span className="date-chip">
          <CalendarDays size={13} />
          {t('last7Days')}
        </span>
      </div>
      <div className="chart-summary">
        <span className="chart-main-number">
          {summary.weekReceived}
          <small>{t('received').toLowerCase()}</small>
        </span>
        <div className="chart-legend">
          <span>
            <i className="dot dot-dark" />
            {t('received')}
          </span>
          <span>
            <i className="dot dot-lime" />
            {t('delivered')}
          </span>
        </div>
      </div>
      <div
        className="bar-chart"
        role="img"
        aria-label={`${t('last7Days')}: ${summary.weekReceived} ${t('received')}, ${summary.weekReturned} ${t('delivered')}`}
      >
        <div className="chart-y">
          {[max, max * 0.75, max * 0.5, max * 0.25, 0].map((n, i) => (
            <span key={i}>{Number.isInteger(n) ? n : n.toFixed(1)}</span>
          ))}
        </div>
        <div className="chart-plot">
          <div className="chart-grid">
            {[0, 1, 2, 3, 4].map((i) => (
              <i key={i} />
            ))}
          </div>
          <div className="chart-columns">
            {summary.daily.map((day) => (
              <div className="chart-column" key={day.date}>
                <div className="bars-pair">
                  <div className="chart-tooltip">
                    {date(day.date + 'T12:00:00Z')}
                    <strong>
                      {day.received} / {day.returned}
                    </strong>
                  </div>
                  <span
                    className="bar bar-dark"
                    style={{ height: `${(day.received / max) * 100}%` }}
                  />
                  <span
                    className="bar bar-lime"
                    style={{ height: `${(day.returned / max) * 100}%` }}
                  />
                </div>
                <span className="x-label">{dayOfWeek(day.date + 'T12:00:00Z')}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
export function StatusChart({ summary, onReady }: { summary: Summary; onReady: () => void }) {
  const { t } = useI18n();
  const unrepaired = summary.unrepaired ?? 0;
  const a = summary.total ? (summary.repairing / summary.total) * 100 : 0,
    b = summary.total ? ((summary.repairing + summary.ready) / summary.total) * 100 : 0,
    // Devices that could not be repaired get their own ring segment: they are
    // waiting for the owner just like the fixed ones, with the opposite outcome.
    c = summary.total
      ? ((summary.repairing + summary.ready + unrepaired) / summary.total) * 100
      : 0;
  return (
    <section className="panel status-panel">
      <div className="panel-header">
        <h2>{t('processStatus')}</h2>
        <span className="subtle-caption">{t('allOrders')}</span>
      </div>
      <div className="status-chart-body">
        <div
          className="donut"
          style={{
            background: `conic-gradient(#2d4635 0% ${a}%, #b8da86 ${a}% ${b}%, #d9a79c ${b}% ${c}%, #e9ece6 ${c}% 100%)`,
          }}
          role="img"
          aria-label={`${summary.repairing} ${t('repairing')}, ${summary.ready} ${t('ready')}, ${unrepaired} ${t('unrepaired')}, ${summary.returned} ${t('returned')}`}
        >
          <div className="donut-hole">
            <strong>{summary.total}</strong>
            <span>{t('devices')}</span>
          </div>
        </div>
        <div className="donut-legend">
          {[
            ['repairing', summary.repairing, 'dark'],
            ['ready', summary.ready, 'lime'],
            ['unrepaired', unrepaired, 'rose'],
            ['returned', summary.returned, 'gray'],
          ].map(([key, count, color]) => (
            <div key={key}>
              <span>
                <i className={`dot dot-${color}`} />
                {t(String(key))}
              </span>
              <strong>{count}</strong>
            </div>
          ))}
        </div>
      </div>
      <button className="ready-notice" onClick={onReady}>
        <span className="ready-notice-icon">
          <CheckCircle2 size={14} />
        </span>
        <span>
          <b>{summary.ready}</b> {t('readyHint')}
        </span>
        <ArrowRight size={15} />
      </button>
    </section>
  );
}
function timeAgo(
  value: string,
  t: (key: string) => string,
  now: number | null,
  date: (value: string) => string,
) {
  if (now === null) return date(value);
  const m = Math.max(0, Math.floor((now - new Date(value).getTime()) / 60000));
  if (m < 1) return t('justNow');
  if (m < 60) return `${m} ${t('minutesAgo')}`;
  if (m < 1440) return `${Math.floor(m / 60)} ${t('hoursAgo')}`;
  return `${Math.floor(m / 1440)} ${t('daysAgo')}`;
}
export function ActivityList({
  logs,
  onOpen,
  expanded = false,
}: {
  logs: RepairLog[];
  onOpen: (id: string) => void;
  expanded?: boolean;
}) {
  const { t, date } = useI18n();
  const { preferences } = usePreferences();
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 60000);
    return () => clearInterval(timer);
  }, []);
  return (
    <div className="activity-list">
      {logs.length === 0 ? (
        <p className="muted activity-empty">{t('emptyActivity')}</p>
      ) : (
        logs.slice(0, expanded ? 12 : 5).map((log) => (
          <button key={log.id} className="activity-item" onClick={() => onOpen(log.equipmentId)}>
            <Avatar name={log.actorName} url={log.actorAvatarUrl} size="sm" />
            <span className="activity-copy">
              <span>
                <b>{log.actorName}</b>{' '}
                {t(
                  log.action === 'created'
                    ? 'createdAction'
                    : log.action === 'updated'
                      ? 'updatedAction'
                      : log.toStatus === 'returned'
                        ? 'returnedAction'
                        : log.toStatus === 'ready'
                          ? 'repairedAction'
                          : log.toStatus === 'unrepaired'
                            ? 'unrepairedAction'
                            : 'reopenedAction',
                )}
              </span>
              <small>
                #{log.orderNumber}
                <i /> {log.equipmentName}
              </small>
            </span>
            <time
              className="activity-time"
              dateTime={log.createdAt}
              title={date(log.createdAt, true)}
            >
              {preferences.relativeTime
                ? timeAgo(log.createdAt, t, now, date)
                : date(log.createdAt, true)}
            </time>
          </button>
        ))
      )}
    </div>
  );
}
