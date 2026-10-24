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
} from 'lucide-react';
import type { Equipment, EquipmentImage, RepairLog, Workspace } from '@/lib/types';
import { api, errorMessage } from '@/lib/client/api';
import { formatPhone, initials } from '@/lib/utils';
import { useI18n, useImageViewer, useToast } from './providers';
import { Button, DeviceArtwork, Field, StatusBadge } from './ui/primitives';
import { UploadField } from './forms/upload-field';
import { QRLabel } from './qr-label';

/** The repair note recorded in a status-change log entry, if any. */
function repairNoteFromLog(log: RepairLog) {
  const after = (log.changes as { after?: Record<string, unknown> } | undefined)?.after;
  return typeof after?.repairNote === 'string' ? after.repairNote : '';
}
export function EquipmentDetails({
  id,
  workspace,
  onEdit,
  onUpdated,
  onDeleted,
}: {
  id: string;
  workspace: Workspace;
  onEdit: () => void;
  onUpdated: () => void;
  onDeleted: () => void;
}) {
  const { t, date } = useI18n(),
    toast = useToast(),
    viewImage = useImageViewer();
  const { data: fetched, error: fetchError, mutate } = useSWR<Equipment>('/api/equipment/' + id);
  const [record, setRecord] = useState<Equipment | null>(null),
    [error, setError] = useState(''),
    [tab, setTab] = useState<'information' | 'history'>('information'),
    [busy, setBusy] = useState(false),
    [uploading, setUploading] = useState(false),
    [repaired, setRepaired] = useState(false),
    [returned, setReturned] = useState(false),
    [repairNote, setRepairNote] = useState(''),
    [receipts, setReceipts] = useState<EquipmentImage[]>([]),
    [confirmDelete, setConfirmDelete] = useState(false),
    [deleteBusy, setDeleteBusy] = useState(false),
    [deleteError, setDeleteError] = useState('');
  const hydratedFor = useRef('');
  const hydrate = (e: Equipment) => {
    setRecord(e);
    setRepaired(e.status !== 'repairing');
    setReturned(e.status === 'returned');
    setRepairNote(e.repairNote ?? '');
    setReceipts(
      e.receipts?.length
        ? e.receipts
        : e.receiptId && e.receiptUrl
          ? [{ id: e.receiptId, url: e.receiptUrl }]
          : [],
    );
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
  return (
    <div className="details-body">
      <div className="detail-hero">
        {record.photoUrl ? (
          <img
            className="detail-photo"
            src={record.photoUrl}
            alt={record.name}
            title={t('viewPhoto')}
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
          </dl>
          <div className="detail-issue">
            <h4>{t('issue')}</h4>
            <p>{record.issue || t('issueEmpty')}</p>
          </div>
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
        <ol className="detail-history">
          {record.logs?.map((log) => (
            <li className="history-item" key={log.id}>
              <span className="history-dot" />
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
                <time>· {date(log.createdAt, true)}</time>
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
            </li>
          ))}
        </ol>
      )}
      <QRLabel record={record} workspace={workspace} />
    </div>
  );
}
