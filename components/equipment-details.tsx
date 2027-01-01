'use client';
import { useEffect, useRef, useState } from 'react';
import useSWR, { useSWRConfig } from 'swr';
import {
  Pencil,
  Archive,
  ArchiveRestore,
  History,
  UserRound,
  Phone,
  Building2,
  CalendarDays,
  Hash,
  ClipboardList,
  LoaderCircle,
  CheckCircle2,
  Ban,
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
import { useDistrictName } from './organization-directory-provider';
import { Avatar, Button, DeviceArtwork, Field, StatusBadge, Input } from './ui/primitives';
import { UploadField } from './forms/upload-field';
import { QRLabel } from './qr-label';
import { AiField } from '@/components/ai/ai-field';
import { MarkdownText } from '@/components/markdown-text';
import { MarkdownField } from '@/components/markdown-field';
import { AiSuggestionCard } from '@/components/ai/ai-suggestion-card';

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
/**
 * Which outcome of the repair stage a record carries.
 *
 * A handed-over device keeps the outcome it was closed with, so the checkboxes
 * re-open exactly as the technician left them: fixed devices show "Tuzatildi",
 * devices that could not be repaired show "Tuzatilmadi".
 */
const isFixed = (e: Equipment) =>
  e.status === 'ready' || (e.status === 'returned' && !e.unrepairedAt);
const isUnfixable = (e: Equipment) => e.status === 'unrepaired' || !!e.unrepairedAt;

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
  onArchived,
  onRestored,
  archived = false,
  initialTab = 'information',
  canReview = false,
}: {
  id: string;
  workspace: Workspace;
  onEdit: () => void;
  onUpdated: () => void;
  onDeleted: () => void;
  onArchived?: () => void;
  onRestored?: () => void;
  archived?: boolean;
  initialTab?: 'information' | 'history';
  /** Workers can read AI suggestions but only administrators can review them. */
  canReview?: boolean;
}) {
  const { t, date } = useI18n(),
    toast = useToast(),
    viewImage = useImageViewer();
  const { mutate: mutateCache } = useSWRConfig();
  const detailKey = '/api/equipment/' + id;
  const archivedDetailKey = detailKey + '?archived=true';
  const {
    data: fetched,
    error: fetchError,
    mutate,
  } = useSWR<Equipment>(archived ? archivedDetailKey : detailKey);
  const [record, setRecord] = useState<Equipment | null>(() => fetched ?? null),
    [error, setError] = useState(''),
    [tab, setTab] = useState<'information' | 'history'>(initialTab),
    [busy, setBusy] = useState(false),
    [uploading, setUploading] = useState(false),
    [repaired, setRepaired] = useState(() => (fetched ? isFixed(fetched) : false)),
    [unrepaired, setUnrepaired] = useState(() => (fetched ? isUnfixable(fetched) : false)),
    [returned, setReturned] = useState(() => (fetched ? fetched.status === 'returned' : false)),
    [repairNote, setRepairNote] = useState(() => fetched?.repairNote ?? ''),
    [receipts, setReceipts] = useState<EquipmentImage[]>(() => extractReceipts(fetched)),
    [confirmDelete, setConfirmDelete] = useState(false),
    [deleteBusy, setDeleteBusy] = useState(false),
    [deleteError, setDeleteError] = useState(''),
    [confirmArchive, setConfirmArchive] = useState(false),
    [archiveBusy, setArchiveBusy] = useState(false),
    [archiveError, setArchiveError] = useState('');
  const districtName = useDistrictName(record?.organizationDistrictId);
  const hydratedFor = useRef(
    fetched ? `${fetched.id}:${fetched.version}:${fetched.updatedAt}` : '',
  );
  const hydrate = (e: Equipment) => {
    setRecord(e);
    setRepaired(isFixed(e));
    setUnrepaired(isUnfixable(e));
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
  // "Tuzatildi" and "Tuzatilmadi" are the two exits of the repair stage; the
  // handover checkbox closes the order on top of either of them.
  const nextStatus = returned
    ? 'returned'
    : unrepaired
      ? 'unrepaired'
      : repaired
        ? 'ready'
        : 'repairing';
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
  const changeArchive = async (value: boolean) => {
    if (!record || archiveBusy) return;
    setArchiveBusy(true);
    setArchiveError('');
    try {
      const updated = await api<Equipment>('/api/equipment/' + id, {
        method: 'PATCH',
        body: JSON.stringify({ version: record.version, archived: value }),
      });
      // Archiving changes the detail scope. Drop the old scope's cached record
      // and seed the destination scope, so reopening either drawer can never
      // show stale edit/restore controls from the previous state.
      await mutateCache(archived ? archivedDetailKey : detailKey, undefined, {
        revalidate: false,
      });
      await mutateCache(value ? archivedDetailKey : detailKey, updated, {
        revalidate: false,
      });
      toast(t(value ? 'equipmentArchived' : 'equipmentRestored'));
      if (value) onArchived?.();
      else onRestored?.();
    } catch (caught) {
      setArchiveError(errorMessage(caught));
    } finally {
      setArchiveBusy(false);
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
  const stageClosed = record.status !== 'repairing';
  const isUnrepaired = isUnfixable(record);
  const isRepaired = stageClosed && !isUnrepaired;
  const isReturned = record.status === 'returned';
  const completedCount = isReturned ? 4 : stageClosed ? 3 : 2;
  /** When the repair stage ended, whichever way it ended. */
  const closedAt = record.repairedAt ?? record.unrepairedAt;
  const repairDurationText = stageClosed ? formatDuration(record.createdAt, closedAt, t) : null;
  const totalDurationText = isReturned
    ? formatDuration(record.createdAt, record.returnedAt, t)
    : null;
  const repairedLog = record.logs?.find(
    (log) =>
      log.action === 'status_changed' &&
      (log.toStatus === 'ready' ||
        log.toStatus === 'unrepaired' ||
        (log.toStatus === 'returned' && log.fromStatus === 'repairing')),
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
          <div className="detail-status-row">
            <StatusBadge status={record.status} />
            {record.archivedAt && (
              <span className="archive-badge">
                <Archive size={12} />
                {t('archived')}
              </span>
            )}
          </div>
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
        {!archived && (
          <>
            <button className="detail-edit" onClick={onEdit}>
              <Pencil size={12} />
              {t('edit')}
            </button>
            <button
              type="button"
              className="detail-archive"
              onClick={() => {
                setArchiveError('');
                setConfirmArchive(true);
              }}
              aria-label={t('archiveEquipment')}
              title={t('archiveEquipment')}
            >
              <Archive size={13} />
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
          </>
        )}
        {archived && (
          <button
            type="button"
            className="detail-restore"
            onClick={() => changeArchive(false)}
            disabled={archiveBusy}
            aria-label={t('restoreEquipment')}
            title={t('restoreEquipment')}
          >
            <ArchiveRestore size={13} />
            {t('restoreEquipment')}
          </button>
        )}
      </div>
      {archived && archiveError && <p className="form-error">{archiveError}</p>}
      {confirmArchive && (
        <div className="delete-confirmation archive-confirmation" role="alert">
          <div>
            <strong>{t('archiveEquipmentTitle')}</strong>
            <p>{t('archiveEquipmentHint')}</p>
          </div>
          {archiveError && <p className="form-error">{archiveError}</p>}
          <div className="delete-confirmation-actions">
            <Button
              variant="secondary"
              onClick={() => setConfirmArchive(false)}
              disabled={archiveBusy}
            >
              {t('cancel')}
            </Button>
            <Button onClick={() => changeArchive(true)} loading={archiveBusy}>
              <Archive size={14} />
              {t('archive')}
            </Button>
          </div>
        </div>
      )}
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
            <div>
              <dt>
                <Building2 size={12} />
                {t('organization')}
              </dt>
              <dd>
                {record.organizationName || t('privateClient')}
                {districtName && ` · ${districtName}`}
              </dd>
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
            {record.archivedAt && (
              <div>
                <dt>
                  <Archive size={12} />
                  {t('archivedAt')}
                </dt>
                <dd>{date(record.archivedAt, true)}</dd>
              </div>
            )}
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
            {record.unrepairedAt && (
              <div>
                <dt>
                  <Ban size={12} />
                  {t('unrepairedDate')}
                </dt>
                <dd>{date(record.unrepairedAt, true)}</dd>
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
            {record.issue ? (
              <MarkdownText text={record.issue} />
            ) : (
              <p>{t('issueEmpty')}</p>
            )}
          </div>
          {/* AI/MCP draft written by ChatGPT; a human merges or rejects it. */}
          <AiSuggestionCard
            equipment={record}
            readOnly={archived || !canReview}
            className="detail-ai-suggestion"
            onUpdated={(updated) => {
              void mutate(updated, { revalidate: false });
              onUpdated();
            }}
          />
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
            <div
              className={`detail-issue detail-repair-note ${isUnrepaired ? 'is-unrepaired' : ''}`}
            >
              <h4>{t(isUnrepaired ? 'unrepairedReason' : 'repairNote')}</h4>
              <MarkdownText text={record.repairNote} />
            </div>
          )}
          {!!record.repairEntries?.length && (
            <section className="detail-repair-entries">
              <h4>{t('repairHistoryEntries')}</h4>
              <ul className="repair-entries-list">
                {record.repairEntries.map((entry) => (
                  <li key={entry.id} className="repair-entry">
                    <div className="repair-entry-head">
                      <strong>{date(entry.createdAt, true)}</strong>
                      <span>
                        {entry.actorName}
                        {entry.source === 'mcp' ? ` · ${t('repairEntryVia')}` : ''}
                      </span>
                    </div>
                    <MarkdownText text={entry.fixed} />
                    {!!entry.parts?.length && (
                      <p className="repair-entry-parts">
                        {t('repairEntryParts')}:{' '}
                        {entry.parts
                          .map((part) => `${part.name} × ${part.quantity}`)
                          .join(', ')}
                      </p>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          )}
          {!archived && (
            <section className="status-editor">
              <h3>{t('updateStatus')}</h3>
              <label className={`check-option ${repaired ? 'checked' : ''}`}>
                <Input
                  type="checkbox"
                  checked={repaired}
                  onChange={(e) => {
                    setRepaired(e.target.checked);
                    // The two outcomes are exclusive, and a handover needs one of
                    // them: unchecking the last outcome reopens the repair stage.
                    if (e.target.checked) setUnrepaired(false);
                    else if (!unrepaired) setReturned(false);
                  }}
                />
                <span>
                  <strong>{t('repairedCheck')}</strong>
                  <small>{t('repairedHint')}</small>
                </span>
              </label>
              <label className={`check-option is-unrepaired ${unrepaired ? 'checked' : ''}`}>
                <Input
                  type="checkbox"
                  checked={unrepaired}
                  onChange={(e) => {
                    setUnrepaired(e.target.checked);
                    if (e.target.checked) setRepaired(false);
                    else if (!repaired) setReturned(false);
                  }}
                />
                <span>
                  <strong>{t('unrepairedCheck')}</strong>
                  <small>{t('unrepairedHint')}</small>
                </span>
              </label>
              {(repaired || unrepaired) && (
                <AiField
                  className={`repair-note-field ${unrepaired ? 'is-unrepaired' : ''}`}
                  ai={{
                    field: unrepaired ? t('unrepairedReason') : t('repairNote'),
                    mode: 'long',
                    value: repairNote,
                    onFill: (text) => setRepairNote(text),
                    context: () => ({
                      'Qurilma nomi': record.name,
                      Muammo: record.issue ?? '',
                      Tashkilot: record.organizationName ?? '',
                    }),
                  }}
                >
                  <Field
                    label={unrepaired ? t('unrepairedReason') : t('repairNote')}
                    optional={t('optional')}
                    hint={unrepaired ? t('unrepairedReasonHint') : t('repairNoteHint')}
                  >
                    <MarkdownField
                      rows={3}
                      maxLength={2000}
                      placeholder={
                        unrepaired ? t('unrepairedReasonPlaceholder') : t('repairNotePlaceholder')
                      }
                      value={repairNote}
                      onChange={setRepairNote}
                    />
                  </Field>
                </AiField>
              )}
              <label className={`check-option ${returned ? 'checked' : ''}`}>
                <Input
                  type="checkbox"
                  checked={returned}
                  onChange={(e) => {
                    setReturned(e.target.checked);
                    // Handing the device over without closing the repair stage is
                    // not a real case: assume the device was fixed, as before.
                    if (e.target.checked && !unrepaired) setRepaired(true);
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
          )}
        </>
      ) : (
        <div className="history-view" data-testid="equipment-history">
          <div className={`history-summary-card is-${record.status}`}>
            <div className="history-summary-top">
              <span className="history-summary-icon" aria-hidden="true">
                {isReturned ? (
                  <PackageCheck size={18} strokeWidth={1.7} />
                ) : isUnrepaired ? (
                  <Ban size={18} strokeWidth={1.7} />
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
                      : isUnrepaired
                        ? 'historyUnrepairedTitle'
                        : isRepaired
                          ? 'historyReadyTitle'
                          : 'historyRepairingTitle',
                  )}
                </h4>
                <p>
                  {t(
                    isReturned
                      ? isUnrepaired
                        ? 'historyReturnedUnrepairedDesc'
                        : 'historyReturnedDesc'
                      : isUnrepaired
                        ? 'historyUnrepairedDesc'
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
              <span className={stageClosed ? 'is-done' : 'is-current'} />
              <span className={isReturned ? 'is-done' : stageClosed ? 'is-current' : ''} />
            </div>
            {(repairDurationText || totalDurationText || closedAt) && (
              <div className="history-metrics">
                {repairDurationText && (
                  <div className="history-metric">
                    <span>
                      <Clock3 size={11} />
                      {t(isUnrepaired ? 'unrepairedDuration' : 'repairDuration')}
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
                  closedAt && (
                    <div className="history-metric">
                      <span>
                        {isUnrepaired ? <Ban size={11} /> : <CalendarDays size={11} />}
                        {t(isUnrepaired ? 'unrepairedDate' : 'repairedDate')}
                      </span>
                      <strong>{date(closedAt)}</strong>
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

            <li
              className={`history-item history-stage ${
                stageClosed ? (isUnrepaired ? 'is-unrepaired' : 'is-done') : 'is-current'
              }`}
            >
              <span
                className={`history-marker ${
                  stageClosed ? (isUnrepaired ? 'is-unrepaired' : 'is-done') : 'is-current'
                }`}
                aria-hidden="true"
              >
                {isUnrepaired ? (
                  <Ban size={11} />
                ) : stageClosed ? (
                  <CheckCircle2 size={11} />
                ) : (
                  <Wrench size={11} />
                )}
              </span>
              <div className="history-stage-head">
                <h4>
                  {t(
                    isUnrepaired
                      ? 'unrepairedStageTitle'
                      : stageClosed
                        ? 'repairedStageTitle'
                        : 'repairing',
                  )}
                </h4>
                {stageClosed && closedAt ? (
                  <time dateTime={closedAt}>{date(closedAt, true)}</time>
                ) : (
                  <span className="history-stage-tag is-amber">{t('inProgress')}</span>
                )}
              </div>
              {stageClosed ? (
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
                          <small>{t(isUnrepaired ? 'unrepairedByStaff' : 'repairedByStaff')}</small>
                          <strong>{repairedLog.actorName}</strong>
                        </span>
                      </div>
                    </div>
                  ) : (
                    <p className="history-stage-desc">
                      {t(isUnrepaired ? 'unrepairedStageDesc' : 'repairedStageDoneDesc')}
                    </p>
                  )}
                  {record.repairNote && (
                    <div
                      className={`history-callout ${isUnrepaired ? 'is-unrepaired' : 'is-repair'}`}
                    >
                      <strong>{t(isUnrepaired ? 'unrepairedReason' : 'repairNote')}:</strong>
                      <MarkdownText text={record.repairNote} />
                    </div>
                  )}
                </>
              ) : (
                <p className="history-stage-desc">{t('inProgress')}</p>
              )}
            </li>

            <li
              className={`history-item history-stage ${
                isReturned ? 'is-done' : stageClosed ? 'is-current' : 'is-pending'
              }`}
            >
              <span
                className={`history-marker ${
                  isReturned ? 'is-done' : stageClosed ? 'is-ready-wait' : 'is-pending'
                }`}
                aria-hidden="true"
              >
                {isReturned ? <PackageCheck size={11} /> : <Clock3 size={11} />}
              </span>
              <div className="history-stage-head">
                <h4>{t(isReturned || !stageClosed ? 'returnedCheck' : 'awaitingHandover')}</h4>
                {isReturned && record.returnedAt ? (
                  <time dateTime={record.returnedAt}>{date(record.returnedAt, true)}</time>
                ) : stageClosed ? (
                  <span className={`history-stage-tag ${isUnrepaired ? 'is-rose' : 'is-lime'}`}>
                    {t(isUnrepaired ? 'awaitingHandoverUnrepaired' : 'readyForPickup')}
                  </span>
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
              ) : stageClosed ? (
                <p className="history-stage-desc">
                  {t(isUnrepaired ? 'awaitingHandoverUnrepaired' : 'readyForPickup')}
                </p>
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
