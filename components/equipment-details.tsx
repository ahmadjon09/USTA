'use client';
import { useEffect, useRef, useState } from 'react';
import useSWR from 'swr';
import {
  Pencil,
  History,
  UserRound,
  Phone,
  Building2,
  CalendarDays,
  Hash,
  ClipboardList,
  LoaderCircle,
  CheckCircle2,
  Trash2,
  Wrench,
  PackagePlus,
  PackageCheck,
  Clock3,
} from 'lucide-react';
import type { Equipment, EquipmentImage, RepairLog, Workspace } from '@/lib/types';
import { api, errorMessage } from '@/lib/client/api';
import { formatDuration, formatPhone, initials } from '@/lib/utils';
import { useI18n, useImageViewer, useToast } from './providers';
import { Avatar, Button, DeviceArtwork, Field, StatusBadge } from './ui/primitives';
import { UploadField } from './forms/upload-field';
import { QRLabel } from './qr-label';

/** The repair note recorded in a status-change log entry, if any. */
function repairNoteFromLog(log: RepairLog) {
  const changes = log.changes as
    | {
        after?: Record<string, unknown>;
        repairNote?: { to?: unknown } | string;
      }
    | undefined;
  if (typeof changes?.after?.repairNote === 'string') return changes.after.repairNote;
  if (typeof changes?.repairNote === 'string') return changes.repairNote;
  if (
    changes?.repairNote &&
    typeof changes.repairNote === 'object' &&
    typeof changes.repairNote.to === 'string'
  ) {
    return changes.repairNote.to;
  }
  return '';
}
function extractReceipts(e?: Equipment | null): EquipmentImage[] {
  if (!e) return [];
  if (e.receipts?.length) return e.receipts;
  return e.receiptId && e.receiptUrl ? [{ id: e.receiptId, url: e.receiptUrl }] : [];
}

export function EquipmentDetails({
  id,
  workspace,
  onEdit,
  onUpdated,
  onDeleted,
  initialTab = 'information',
}: {
  id: string;
  workspace: Workspace;
  onEdit: () => void;
  onUpdated: () => void;
  onDeleted: () => void;
  initialTab?: 'information' | 'history';
}) {
  const { t, date } = useI18n(),
    toast = useToast(),
    viewImage = useImageViewer();
  const { data: fetched, error: fetchError, mutate } = useSWR<Equipment>('/api/equipment/' + id);
  const [record, setRecord] = useState<Equipment | null>(() => fetched ?? null),
    [error, setError] = useState(''),
    [tab, setTab] = useState<'information' | 'history'>(initialTab),
    [busy, setBusy] = useState(false),
    [uploading, setUploading] = useState(false),
    [repaired, setRepaired] = useState(() => (fetched ? fetched.status !== 'repairing' : false)),
    [returned, setReturned] = useState(() => (fetched ? fetched.status === 'returned' : false)),
    [repairNote, setRepairNote] = useState(() => fetched?.repairNote ?? ''),
    [receipts, setReceipts] = useState<EquipmentImage[]>(() => extractReceipts(fetched)),
    [confirmDelete, setConfirmDelete] = useState(false),
    [deleteBusy, setDeleteBusy] = useState(false),
    [deleteError, setDeleteError] = useState('');
  const hydratedFor = useRef(
    fetched ? `${fetched.id}:${fetched.version}:${fetched.updatedAt}` : '',
  );
  const hydrate = (e: Equipment) => {
    setRecord(e);
    setRepaired(e.status !== 'repairing');
    setReturned(e.status === 'returned');
    setRepairNote(e.repairNote ?? '');
    setReceipts(extractReceipts(e));
  };
  // Reopening the drawer reuses the SWR cache instead of refetching. The
  // editable checkbox state re-hydrates only when the record actually
  // changed on the server (version/updatedAt), never under the user's hands.
  useEffect(() => {
    if (!fetched) return;
    const stamp = `${fetched.id}:${fetched.version}:${fetched.updatedAt}`;
    if (hydratedFor.current === stamp) return;
    hydratedFor.current = stamp;
    hydrate(fetched);
  }, [fetched]);
  const nextStatus = returned ? 'returned' : repaired ? 'ready' : 'repairing';
  const receiptIds = receipts.map((receipt) => receipt.id),
    currentReceiptIds = (record?.receipts ?? []).map((receipt) => receipt.id);
  const dirty =
    record &&
    (nextStatus !== record.status ||
      repairNote.trim() !== (record.repairNote ?? '') ||
      JSON.stringify(receiptIds) !== JSON.stringify(currentReceiptIds));
  const update = async () => {
    if (!record) return;
    setBusy(true);
    setError('');
    try {
      const updated = await api<Equipment>('/api/equipment/' + id, {
        method: 'PATCH',
        body: JSON.stringify({
          version: record.version,
          status: nextStatus,
          receiptId: receiptIds[0] ?? null,
          receiptIds,
          repairNote: repairNote.trim(),
        }),
      });
      // Seed the SWR cache with the saved record: the hydrate effect picks
      // it up, and the next open renders instantly without a request.
      await mutate(updated, { revalidate: false });
      toast(t('statusUpdated'));
      onUpdated();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const remove = async () => {
    if (!record || deleteBusy) return;
    setDeleteBusy(true);
    setDeleteError('');
    try {
      await api('/api/equipment/' + id, { method: 'DELETE' });
      toast(t('equipmentDeleted'));
      onDeleted();
    } catch (caught) {
      setDeleteError(errorMessage(caught));
    } finally {
      setDeleteBusy(false);
    }
  };
  if (!record) {
    const shownError = error || (fetchError ? errorMessage(fetchError) : '');
    return (
      <div className="modal-body">
        {shownError ? (
          <div className="table-error">
            <p>{shownError}</p>
            <Button variant="secondary" onClick={() => mutate()}>
              {t('retry')}
            </Button>
          </div>
        ) : (
          <div className="loading-panel">
            <LoaderCircle className="spin" size={18} />
            {t('loading')}
          </div>
        )}
      </div>
    );
  }
  const devicePhotos = record.photos?.length
    ? record.photos
    : record.photoId && record.photoUrl
      ? [{ id: record.photoId, url: record.photoUrl }]
      : [];
  const handoverPhotos = record.receipts?.length
    ? record.receipts
    : record.receiptId && record.receiptUrl
      ? [{ id: record.receiptId, url: record.receiptUrl }]
      : [];
  const isRepaired = record.status !== 'repairing';
  const isReturned = record.status === 'returned';
  const completedCount = isReturned ? 4 : isRepaired ? 3 : 2;
  const repairDurationText = isRepaired
    ? formatDuration(record.createdAt, record.repairedAt, t)
    : null;
  const totalDurationText = isReturned
    ? formatDuration(record.createdAt, record.returnedAt, t)
    : null;
  const repairedLog = record.logs?.find(
    (log) =>
      log.action === 'status_changed' &&
      (log.toStatus === 'ready' || (log.toStatus === 'returned' && log.fromStatus === 'repairing')),
  );
  const returnedLog = record.logs?.find(
    (log) => log.action === 'status_changed' && log.toStatus === 'returned',
  );
  return (
    <div className="details-body">
      <div className="detail-hero">
        {record.photoUrl ? (
          <img
            className="detail-photo"
            src={record.photoUrl}
            alt={record.name}
            title={t('viewPhoto')}
            decoding="async"
            onClick={() => viewImage(record.photoUrl!, `${record.name} · #${record.orderNumber}`)}
          />
        ) : (
          <DeviceArtwork kind={record.kind} large />
        )}
        <div>
          <span className="detail-order">
            #{record.orderNumber}
            <i />
            {record.shortId}
          </span>
          <h3>{record.name}</h3>
          <StatusBadge status={record.status} />
        </div>
      </div>
      {devicePhotos.length > 1 && (
        <div className="detail-additional-photos">
          <span>{t('additionalPhotos')}</span>
          <div>
            {devicePhotos.slice(1).map((photo, index) => (
              <button
                type="button"
                key={photo.id}
                title={t('viewPhoto')}
                aria-label={`${t('viewPhoto')}: ${index + 2}`}
                onClick={() =>
                  viewImage(photo.url, `${record.name} · ${index + 2}/${devicePhotos.length}`)
                }
              >
                <img src={photo.url} alt={`${record.name} ${index + 2}`} loading="lazy" />
              </button>
            ))}
          </div>
        </div>
      )}
      <div className="detail-tabs">
        <button
          className={tab === 'information' ? 'active' : ''}
          onClick={() => setTab('information')}
        >
          <ClipboardList size={13} />
          {t('information')}
        </button>
        <button className={tab === 'history' ? 'active' : ''} onClick={() => setTab('history')}>
          <History size={13} />
          {t('history')}
        </button>
        <button className="detail-edit" onClick={onEdit}>
          <Pencil size={12} />
          {t('edit')}
        </button>
        <button
          type="button"
          className="detail-delete"
          onClick={() => {
            setDeleteError('');
            setConfirmDelete(true);
          }}
          aria-label={t('deleteEquipment')}
          title={t('deleteEquipment')}
        >
          <Trash2 size={13} />
        </button>
      </div>
      {confirmDelete && (
        <div className="delete-confirmation" role="alert">
          <div>
            <strong>{t('deleteEquipmentTitle')}</strong>
            <p>{t('deleteEquipmentHint')}</p>
          </div>
          {deleteError && <p className="form-error">{deleteError}</p>}
          <div className="delete-confirmation-actions">
            <Button
              variant="secondary"
              onClick={() => setConfirmDelete(false)}
              disabled={deleteBusy}
            >
              {t('cancel')}
            </Button>
            <Button variant="danger" onClick={remove} loading={deleteBusy}>
              <Trash2 size={14} />
              {t('delete')}
            </Button>
          </div>
        </div>
      )}
      {tab === 'information' ? (
        <>
          <dl className="detail-data-grid">
            <div>
              <dt>
                <UserRound size={12} />
                {t('ownerName')}
              </dt>
              <dd>{record.ownerName}</dd>
            </div>
            <div>
              <dt>
                <Phone size={12} />
                {t('phone')}
              </dt>
              <dd>
                <a href={'tel:' + record.phone}>{formatPhone(record.phone)}</a>
              </dd>
            </div>
            <div>
              <dt>
                <Hash size={12} />
                {t('serialNumber')}
              </dt>
              <dd>{record.serialNumber}</dd>
            </div>
            {record.deviceType && (
              <div>
                <dt>
                  <Wrench size={12} />
                  {t('deviceTypeLabel')}
                </dt>
                <dd>{record.deviceType}</dd>
              </div>
            )}
            <div>
              <dt>
                <Building2 size={12} />
                {t('organization')}
              </dt>
              <dd>{record.organizationName || t('privateClient')}</dd>
            </div>
            <div className="detail-accepted">
              <dt>
                <UserRound size={12} />
                {t('acceptedByStaff')}
              </dt>
              <dd>
                {record.createdByAvatarUrl ? (
                  <img
                    className="detail-accepted-avatar"
                    src={record.createdByAvatarUrl}
                    alt={record.createdByName}
                    title={t('viewPhoto')}
                    loading="lazy"
                    decoding="async"
                    role="button"
                    tabIndex={0}
                    onClick={() => viewImage(record.createdByAvatarUrl!, record.createdByName)}
                    onKeyDown={(e) => {
                      if (e.key !== 'Enter' && e.key !== ' ') return;
                      e.preventDefault();
                      viewImage(record.createdByAvatarUrl!, record.createdByName);
                    }}
                  />
                ) : (
                  <span className="detail-accepted-avatar fallback" aria-hidden="true">
                    {initials(record.createdByName)}
                  </span>
                )}
                <span>
                  <strong>{record.createdByName}</strong>
                  {record.createdByPhone && (
                    <a href={'tel:' + record.createdByPhone}>
                      {formatPhone(record.createdByPhone)}
                    </a>
                  )}
                </span>
              </dd>
            </div>
            <div>
              <dt>
                <CalendarDays size={12} />
                {t('acceptedDate')}
              </dt>
              <dd>{date(record.createdAt, true)}</dd>
            </div>
            <div>
              <dt>
                <CalendarDays size={12} />
                {t('breakdownDate')}
              </dt>
              <dd>{date(record.breakdownAt, true)}</dd>
            </div>
            {record.repairedAt && (
              <div>
                <dt>
                  <CheckCircle2 size={12} />
                  {t('repairedDate')}
                </dt>
                <dd>{date(record.repairedAt, true)}</dd>
              </div>
            )}
            {record.returnedAt && (
              <div>
                <dt>
                  <PackageCheck size={12} />
                  {t('returnedDate')}
                </dt>
                <dd>{date(record.returnedAt, true)}</dd>
              </div>
            )}
          </dl>
          <div className="detail-issue">
            <h4>{t('issue')}</h4>
            <p>{record.issue || t('issueEmpty')}</p>
          </div>
          {!!record.accessories?.length && (
            <div className="detail-accessories">
              <h4>{t('accessories')}</h4>
              <ul className="detail-accessory-chips">
                {record.accessories.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </div>
          )}
          {record.repairNote && (
            <div className="detail-issue detail-repair-note">
              <h4>{t('repairNote')}</h4>
              <p>{record.repairNote}</p>
            </div>
          )}
          <section className="status-editor">
            <h3>{t('updateStatus')}</h3>
            <label className={`check-option ${repaired ? 'checked' : ''}`}>
              <input
                type="checkbox"
                checked={repaired}
                onChange={(e) => {
                  setRepaired(e.target.checked);
                  if (!e.target.checked) setReturned(false);
                }}
              />
              <span>
                <strong>{t('repairedCheck')}</strong>
                <small>{t('repairedHint')}</small>
              </span>
            </label>
            {repaired && (
              <Field
                label={t('repairNote')}
                optional={t('optional')}
                hint={t('repairNoteHint')}
                className="repair-note-field"
              >
                <textarea
                  rows={3}
                  maxLength={2000}
                  placeholder={t('repairNotePlaceholder')}
                  value={repairNote}
                  onChange={(e) => setRepairNote(e.target.value)}
                />
              </Field>
            )}
            <label className={`check-option ${returned ? 'checked' : ''}`}>
              <input
                type="checkbox"
                checked={returned}
                onChange={(e) => {
                  setReturned(e.target.checked);
                  if (e.target.checked) setRepaired(true);
                }}
              />
              <span>
                <strong>{t('returnedCheck')}</strong>
                <small>{t('returnedHint')}</small>
              </span>
            </label>
            {returned && (
              <div className="handover-field">
                <label className="field">
                  <span className="field-label">
                    {t('handoverPhoto')}
                    <span className="optional">
                      {t(workspace.requireHandoverPhoto ? 'photoRequired' : 'optional')}
                    </span>
                  </span>
                  <UploadField
                    kind="receipt"
                    value={receipts}
                    onChange={setReceipts}
                    onBusy={setUploading}
                  />
                  <span className="field-hint">{t('handoverHint')}</span>
                </label>
              </div>
            )}
            {error && (
              <p className="form-error" role="alert">
                {error}
              </p>
            )}
            <div className="status-save-row">
              <Button
                onClick={update}
                loading={busy}
                disabled={
                  !dirty ||
                  uploading ||
                  (returned && workspace.requireHandoverPhoto && !receipts.length)
                }
              >
                <CheckCircle2 size={15} />
                {t('saveStatus')}
              </Button>
            </div>
          </section>
        </>
      ) : (
        <div className="history-view" data-testid="equipment-history">
          <div className={`history-summary-card is-${record.status}`}>
            <div className="history-summary-top">
              <span className="history-summary-icon" aria-hidden="true">
                {isReturned ? (
                  <PackageCheck size={18} strokeWidth={1.7} />
                ) : isRepaired ? (
                  <CheckCircle2 size={18} strokeWidth={1.7} />
                ) : (
                  <Wrench size={18} strokeWidth={1.7} />
                )}
              </span>
              <div className="history-summary-copy">
                <h4>
                  {t(
                    isReturned
                      ? 'historyReturnedTitle'
                      : isRepaired
                        ? 'historyReadyTitle'
                        : 'historyRepairingTitle',
                  )}
                </h4>
                <p>
                  {t(
                    isReturned
                      ? 'historyReturnedDesc'
                      : isRepaired
                        ? 'historyReadyDesc'
                        : 'historyRepairingDesc',
                  )}
                </p>
              </div>
              <span className="history-step-pill">
                {completedCount}/4 {t('historyCompletedBadge')}
              </span>
            </div>
            <div className="history-progress" aria-hidden="true">
              <span className="is-done" />
              <span className="is-done" />
              <span className={isRepaired ? 'is-done' : 'is-current'} />
              <span className={isReturned ? 'is-done' : isRepaired ? 'is-current' : ''} />
            </div>
            {(repairDurationText || totalDurationText || record.repairedAt) && (
              <div className="history-metrics">
                {repairDurationText && (
                  <div className="history-metric">
                    <span>
                      <Clock3 size={11} />
                      {t('repairDuration')}
                    </span>
                    <strong>{repairDurationText}</strong>
                  </div>
                )}
                {totalDurationText ? (
                  <div className="history-metric">
                    <span>
                      <PackageCheck size={11} />
                      {t('totalDuration')}
                    </span>
                    <strong>{totalDurationText}</strong>
                  </div>
                ) : (
                  record.repairedAt && (
                    <div className="history-metric">
                      <span>
                        <CalendarDays size={11} />
                        {t('repairedDate')}
                      </span>
                      <strong>{date(record.repairedAt)}</strong>
                    </div>
                  )
                )}
              </div>
            )}
          </div>

          <div className="history-section-title">{t('historyStagesLabel')}</div>
          <ol className="detail-history history-timeline" data-testid="equipment-history-timeline">
            <li className="history-item history-stage is-done">
              <span className="history-marker is-done" aria-hidden="true">
                <Wrench size={11} />
              </span>
              <div className="history-stage-head">
                <h4>{t('breakdownDate')}</h4>
                <time dateTime={record.breakdownAt}>{date(record.breakdownAt, true)}</time>
              </div>
              <p className="history-stage-desc">{t('breakdownStageDesc')}</p>
              {record.issue && (
                <div className="history-callout">
                  <strong>{t('issue')}:</strong> {record.issue}
                </div>
              )}
            </li>

            <li className="history-item history-stage is-done">
              <span className="history-marker is-done" aria-hidden="true">
                <PackagePlus size={11} />
              </span>
              <div className="history-stage-head">
                <h4>{t('received')}</h4>
                <time dateTime={record.createdAt}>{date(record.createdAt, true)}</time>
              </div>
              <div className="history-meta-row">
                <div className="history-person-chip">
                  <Avatar name={record.createdByName} url={record.createdByAvatarUrl} size="sm" />
                  <span>
                    <small>{t('acceptedBy')}</small>
                    <strong>{record.createdByName}</strong>
                  </span>
                </div>
                <div className="history-person-chip">
                  <span className="history-chip-icon" aria-hidden="true">
                    <UserRound size={12} />
                  </span>
                  <span>
                    <small>{t('client')}</small>
                    <strong>{record.ownerName}</strong>
                  </span>
                </div>
              </div>
              {devicePhotos.length > 0 && (
                <div className="history-thumbs">
                  <span>{t('devicePhoto')}</span>
                  <div>
                    {devicePhotos.map((photo, index) => (
                      <button
                        type="button"
                        key={photo.id}
                        title={t('viewPhoto')}
                        aria-label={`${t('devicePhoto')}: ${index + 1}`}
                        onClick={() =>
                          viewImage(
                            photo.url,
                            `${record.name} · #${record.orderNumber} (${index + 1}/${devicePhotos.length})`,
                          )
                        }
                      >
                        <img src={photo.url} alt={`${record.name} ${index + 1}`} loading="lazy" />
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </li>

            <li className={`history-item history-stage ${isRepaired ? 'is-done' : 'is-current'}`}>
              <span
                className={`history-marker ${isRepaired ? 'is-done' : 'is-current'}`}
                aria-hidden="true"
              >
                {isRepaired ? <CheckCircle2 size={11} /> : <Wrench size={11} />}
              </span>
              <div className="history-stage-head">
                <h4>{t(isRepaired ? 'repairedStageTitle' : 'repairing')}</h4>
                {isRepaired && record.repairedAt ? (
                  <time dateTime={record.repairedAt}>{date(record.repairedAt, true)}</time>
                ) : (
                  <span className="history-stage-tag is-amber">{t('inProgress')}</span>
                )}
              </div>
              {isRepaired ? (
                <>
                  {repairedLog ? (
                    <div className="history-meta-row">
                      <div className="history-person-chip">
                        <Avatar
                          name={repairedLog.actorName}
                          url={repairedLog.actorAvatarUrl}
                          size="sm"
                        />
                        <span>
                          <small>{t('repairedByStaff')}</small>
                          <strong>{repairedLog.actorName}</strong>
                        </span>
                      </div>
                    </div>
                  ) : (
                    <p className="history-stage-desc">{t('repairedStageDoneDesc')}</p>
                  )}
                  {record.repairNote && (
                    <div className="history-callout is-repair">
                      <strong>{t('repairNote')}:</strong> {record.repairNote}
                    </div>
                  )}
                </>
              ) : (
                <p className="history-stage-desc">{t('inProgress')}</p>
              )}
            </li>

            <li
              className={`history-item history-stage ${
                isReturned ? 'is-done' : isRepaired ? 'is-current' : 'is-pending'
              }`}
            >
              <span
                className={`history-marker ${
                  isReturned ? 'is-done' : isRepaired ? 'is-ready-wait' : 'is-pending'
                }`}
                aria-hidden="true"
              >
                {isReturned ? <PackageCheck size={11} /> : <Clock3 size={11} />}
              </span>
              <div className="history-stage-head">
                <h4>
                  {t(
                    isReturned
                      ? 'returnedCheck'
                      : isRepaired
                        ? 'awaitingHandover'
                        : 'returnedCheck',
                  )}
                </h4>
                {isReturned && record.returnedAt ? (
                  <time dateTime={record.returnedAt}>{date(record.returnedAt, true)}</time>
                ) : isRepaired ? (
                  <span className="history-stage-tag is-lime">{t('readyForPickup')}</span>
                ) : (
                  <span className="history-stage-tag is-muted">{t('pending')}</span>
                )}
              </div>
              {isReturned ? (
                <>
                  <div className="history-meta-row">
                    {returnedLog && (
                      <div className="history-person-chip">
                        <Avatar
                          name={returnedLog.actorName}
                          url={returnedLog.actorAvatarUrl}
                          size="sm"
                        />
                        <span>
                          <small>{t('returnedByStaff')}</small>
                          <strong>{returnedLog.actorName}</strong>
                        </span>
                      </div>
                    )}
                    <div className="history-person-chip">
                      <span className="history-chip-icon" aria-hidden="true">
                        <UserRound size={12} />
                      </span>
                      <span>
                        <small>{t('handedOverTo')}</small>
                        <strong>
                          {record.ownerName}
                          {record.phone ? ` · ${formatPhone(record.phone)}` : ''}
                        </strong>
                      </span>
                    </div>
                  </div>
                  {handoverPhotos.length > 0 && (
                    <div className="history-thumbs">
                      <span>{t('handoverPhoto')}</span>
                      <div>
                        {handoverPhotos.map((receipt, index) => (
                          <button
                            type="button"
                            key={receipt.id}
                            title={t('viewPhoto')}
                            aria-label={`${t('handoverPhoto')}: ${index + 1}`}
                            onClick={() =>
                              viewImage(
                                receipt.url,
                                `${t('handoverPhoto')} · #${record.orderNumber} (${index + 1}/${handoverPhotos.length})`,
                              )
                            }
                          >
                            <img
                              src={receipt.url}
                              alt={`${t('handoverPhoto')} ${index + 1}`}
                              loading="lazy"
                            />
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </>
              ) : isRepaired ? (
                <p className="history-stage-desc">{t('readyForPickup')}</p>
              ) : (
                <p className="history-stage-desc">{t('pendingRepairFirst')}</p>
              )}
            </li>
          </ol>

          {record.logs && record.logs.length > 0 && (
            <div className="history-recent-logs" data-testid="equipment-recent-logs">
              <div className="history-section-title">{t('recentActionsTitle')}</div>
              <ol className="detail-history history-log-list">
                {record.logs.map((log) => (
                  <li className="history-item history-log-item" key={log.id}>
                    <span className="history-dot" />
                    <div className="history-log-row">
                      <Avatar name={log.actorName} url={log.actorAvatarUrl} size="sm" />
                      <div className="history-log-copy">
                        <h4>
                          {t(
                            log.action === 'created'
                              ? 'received'
                              : log.action === 'updated'
                                ? 'updated'
                                : log.toStatus,
                          )}
                        </h4>
                        <p>
                          {log.actorName}
                          <time dateTime={log.createdAt}>· {date(log.createdAt, true)}</time>
                        </p>
                        {log.action === 'status_changed' && (
                          <small>
                            {t(log.fromStatus ?? 'repairing')} → {t(log.toStatus)}
                          </small>
                        )}
                        {repairNoteFromLog(log) && (
                          <p className="history-note">
                            <strong>{t('repairNote')}:</strong> {repairNoteFromLog(log)}
                          </p>
                        )}
                      </div>
                    </div>
                  </li>
                ))}
              </ol>
            </div>
          )}
        </div>
      )}
      <QRLabel record={record} workspace={workspace} />
    </div>
  );
}
