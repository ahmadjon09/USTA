import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import {
  Camera,
  Check,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  ClipboardList,
  FileCheck2,
  Clock3,
  LoaderCircle,
  Phone,
  Wrench,
  X,
} from 'lucide-react';
import { MAX_INPUT_BYTES, optimizeImage } from '@/lib/client/image-prepare';
import { EQUIPMENT_STATUSES, type EquipmentStatus, type Locale } from '@/lib/types';
import { topicDevicePath, type TopicDevice, type TopicContract } from '@/lib/topics';
import { ApiFailure, cachedDevice, cacheDevice, confirmContract, requestTopics } from './data';
import { displayDate, shortTime, type Copy } from './copy';
import { IconButton, RetryNotice, Skeletons, StatusPill } from './ui';
import { DevicePhoto, makePhoto, PhotoThumb } from './photo';
import { AiSuggestionCard } from '@/components/ai/ai-suggestion-card';
import { MarkdownText } from '@/components/markdown-text';

export interface DeviceDrawerProps {
  id: string;
  viewer: string;
  t: Copy;
  locale: Locale;
  online: boolean;
  demo: boolean;
  handoverRequired: boolean;
  onClose: () => void;
  onRead: () => void;
}

function DetailGallery({ item, demo, t }: { item: TopicDevice; demo: boolean; t: Copy }) {
  const [selected, setSelected] = useState(0);
  const photos = item.photos
    .map(({ url }, index) =>
      makePhoto(url, item.photos.length > 1 ? `${item.name} · ${index + 1}` : item.name),
    )
    .filter((photo) => photo !== null);
  return (
    <div className="detail-gallery">
      {photos.length ? (
        <PhotoThumb photos={photos} index={selected} t={t} eager />
      ) : (
        <DevicePhoto url={item.photoUrl} name={item.name} demo={demo} t={t} eager />
      )}
      {photos.length > 1 && (
        <div className="gallery-controls">
          <IconButton
            description={t('previousPhoto')}
            onClick={() => setSelected((selected - 1 + photos.length) % photos.length)}
          >
            <ChevronLeft size={18} />
          </IconButton>
          <span>
            {selected + 1} / {photos.length}
          </span>
          <IconButton
            description={t('nextPhoto')}
            onClick={() => setSelected((selected + 1) % photos.length)}
          >
            <ChevronRight size={18} />
          </IconButton>
        </div>
      )}
    </div>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{children || '—'}</dd>
    </div>
  );
}

function DetailInfo({
  item,
  demo,
  t,
  locale,
}: {
  item: TopicDevice;
  demo: boolean;
  t: Copy;
  locale: Locale;
}) {
  const receipts = item.receipts
    .map(({ id, url }, index) => ({
      id,
      photo: makePhoto(url, `${t('handoverPhoto')} ${index + 1} · #${item.orderNumber}`),
    }))
    .flatMap(({ id, photo }) => (photo ? [{ id, photo }] : []));
  const receiptPhotos = receipts.map(({ photo }) => photo);
  return (
    <>
      <div className="detail-hero">
        <DetailGallery item={item} t={t} demo={demo} />
        <div className="detail-hero-copy">
          <StatusPill status={item.status} t={t} />
          <h3>{item.name}</h3>
          <p>{item.organizationName || t('noOrganization')}</p>
          <span className="order-id">#{item.orderNumber}</span>
        </div>
      </div>
      <dl className="detail-facts">
        <Fact label={t('serial')}>{item.serialNumber}</Fact>
        <Fact label={t('customer')}>{item.ownerName}</Fact>
        <Fact label={t('telephone')}>
          {/^\+[0-9]{7,15}$/.test(item.phone) ? (
            <a href={`tel:${item.phone}`}>
              <Phone size={14} />
              {item.phone}
            </a>
          ) : (
            item.phone
          )}
        </Fact>
        <Fact label={t('acceptedBy')}>{item.createdByName}</Fact>
        <Fact label={t('acceptedAt')}>
          {displayDate(item.createdAt, locale)} · {shortTime(item.createdAt)}
        </Fact>
        <Fact label={t('breakdownAt')}>{displayDate(item.breakdownAt, locale)}</Fact>
      </dl>
      <section className="detail-section">
        <h3>
          <CircleAlert size={17} />
          {t('faultDescription')}
        </h3>
        {item.issue ? (
          <MarkdownText text={item.issue} />
        ) : (
          <p className="detail-text">{t('noFault')}</p>
        )}
      </section>
      <section className="detail-section">
        <h3>
          <Wrench size={17} />
          {t('repair')}
        </h3>
        {item.repairNote ? (
          <MarkdownText text={item.repairNote} />
        ) : (
          <p className="detail-text">{t('noRepair')}</p>
        )}
      </section>
      {item.accessories.length > 0 && (
        <section className="detail-section">
          <h3>
            <ClipboardList size={17} />
            {t('accessories')}
          </h3>
          <ul className="accessory-tags">
            {item.accessories.map((part) => (
              <li key={part}>{part}</li>
            ))}
          </ul>
        </section>
      )}
      {receipts.length > 0 && (
        <section className="detail-section">
          <h3>
            <Camera size={17} />
            {t('handoverPhoto')}
          </h3>
          <ul className="receipt-list">
            {receipts.map(({ id }, index) => (
              <li key={id}>
                <PhotoThumb photos={receiptPhotos} index={index} t={t} />
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

function History({ item, t, locale }: { item: TopicDevice; t: Copy; locale: Locale }) {
  const steps = [
    { label: t('received'), at: item.createdAt },
    { label: t('repairedAt'), at: item.repairedAt },
    { label: t('unrepairedAt'), at: item.unrepairedAt },
    { label: t('handedAt'), at: item.returnedAt },
  ].filter((step): step is { label: string; at: string } => !!step.at);
  return (
    <section className="detail-section history-section">
      <h3>
        <Clock3 size={17} />
        {t('serviceHistory')}
      </h3>
      <p className="detail-kicker">{t('timeline')}</p>
      <ol className="history-list">
        {steps.map(({ label, at }) => (
          <li key={label}>
            <b>{label}</b>
            <time dateTime={at}>
              {displayDate(at, locale)} · {shortTime(at)}
            </time>
          </li>
        ))}
      </ol>
      <p className="detail-kicker">{t('recentHistory')}</p>
      {item.history.length ? (
        <ol className="history-list">
          {item.history.map((entry) => (
            <li key={entry.id}>
              <b>
                {t(
                  entry.action === 'created'
                    ? 'created'
                    : entry.action === 'status_changed'
                      ? 'statusChanged'
                      : 'updated',
                )}
              </b>
              <span>
                {entry.actorName} · {displayDate(entry.createdAt, locale)}{' '}
                {shortTime(entry.createdAt)}
              </span>
              {entry.fromStatus && entry.fromStatus !== entry.toStatus && (
                <p>
                  {t(entry.fromStatus)} → {t(entry.toStatus)}
                </p>
              )}
              {entry.issue !== undefined && (
                <p>
                  {t('fault')}: {entry.issue || '—'}
                </p>
              )}
              {entry.repairNote !== undefined && entry.repairNote && (
                <MarkdownText text={entry.repairNote} />
              )}
            </li>
          ))}
        </ol>
      ) : (
        <p className="detail-text">{t('noHistory')}</p>
      )}
    </section>
  );
}

function ContractForm({
  item,
  viewer,
  t,
  locale,
  disabled,
  busy,
  setBusy,
  onSaved,
}: {
  item: TopicDevice;
  viewer: string;
  t: Copy;
  locale: Locale;
  disabled: boolean;
  busy: boolean;
  setBusy: (value: boolean) => void;
  onSaved: (contract: TopicContract | null) => void;
}) {
  const [issued, setIssued] = useState(!!item.contract);
  const [note, setNote] = useState(item.contract?.note ?? '');
  const [correct, setCorrect] = useState(false);
  const [feedback, setFeedback] = useState<{ error: boolean; text: string }>();
  const active = useRef<AbortController>(null);
  const dirty =
    correct ||
    issued !== !!item.contract ||
    (issued && note.trim() !== (item.contract?.note ?? ''));
  useEffect(() => {
    setIssued(!!item.contract);
    setNote(item.contract?.note ?? '');
    setCorrect(false);
  }, [item.id, item.contract?.issuedAt, item.contract?.note]);
  useEffect(() => () => active.current?.abort(), []);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (disabled || busy || !dirty) return;
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    setFeedback(undefined);
    try {
      const { contract } = await requestTopics<{ contract: TopicContract | null }>(
        `${topicDevicePath(item.id)}/contract`,
        viewer,
        {
          method: 'PATCH',
          signal: controller.signal,
          body: JSON.stringify({ issued, ...(issued && { note }), ...(correct && { correct: true }) }),
        },
      );
      if (controller.signal.aborted) return;
      setNote(contract?.note ?? '');
      setCorrect(false);
      setFeedback({ error: false, text: t(correct ? 'contractCorrected' : 'contractSaved') });
      onSaved(contract);
    } catch (caught) {
      if (!controller.signal.aborted) setFeedback({ error: true, text: (caught as Error).message });
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  };
  return (
    <form className="contract-form repair-form detail-section" onSubmit={submit}>
      <h3>
        <FileCheck2 size={17} aria-hidden="true" />
        {t('contract')}
      </h3>
      <label className="contract-checkbox">
        <input
          type="checkbox"
          checked={issued}
          disabled={disabled || busy}
          onChange={(event) => {
            setIssued(event.currentTarget.checked);
            if (!event.currentTarget.checked) setCorrect(false);
            setFeedback(undefined);
          }}
        />
        {t('contractIssued')}
      </label>
      {issued && (
        <>
          {item.contract && (
            <>
              <p className="contract-date">
                {t('contractDate')}:{' '}
                <time dateTime={item.contract.issuedAt}>
                  {displayDate(item.contract.issuedAt, locale)}
                </time>
              </p>
              <label className="contract-correct-checkbox">
                <input
                  type="checkbox"
                  checked={correct}
                  disabled={disabled || busy}
                  onChange={(event) => setCorrect(event.currentTarget.checked)}
                />
                {t('contractCorrect')}
              </label>
              {(item.contract.issuedByName || item.contract.updatedByName) && (
                <p className="contract-audit">
                  {item.contract.issuedByName && (
                    <span>
                      {t('contractIssuedBy')}: {item.contract.issuedByName}
                    </span>
                  )}
                  {item.contract.updatedByName && (
                    <span>
                      {t('contractUpdatedBy')}: {item.contract.updatedByName}
                    </span>
                  )}
                </p>
              )}
            </>
          )}
          <div className="repair-field">
            <label htmlFor="topic-contract-note">{t('contractNote')}</label>
            <textarea
              id="topic-contract-note"
              rows={2}
              maxLength={2000}
              value={note}
              disabled={disabled || busy}
              onChange={(event) => {
                setNote(event.currentTarget.value);
                setFeedback(undefined);
              }}
            />
          </div>
        </>
      )}
      {feedback && (
        <p
          className={feedback.error ? 'save-error' : 'contract-feedback'}
          role={feedback.error ? 'alert' : 'status'}
        >
          {feedback.text}
        </p>
      )}
      <button className="primary-button" type="submit" disabled={disabled || busy || !dirty}>
        {t(busy ? 'saving' : 'saveContract')}
      </button>
    </form>
  );
}

function DeviceForm({
  item,
  viewer,
  t,
  locale,
  online,
  validating,
  demo,
  handoverRequired,
  onSaved,
  onContractSaved,
  reload,
}: {
  item: TopicDevice;
  viewer: string;
  t: Copy;
  locale: Locale;
  online: boolean;
  validating: boolean;
  demo: boolean;
  handoverRequired: boolean;
  onSaved: (value: TopicDevice) => void;
  onContractSaved: (contract: TopicContract | null) => void;
  reload: () => void;
}) {
  const [status, setStatus] = useState(item.status);
  const [note, setNote] = useState(item.repairNote);
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState<string>();
  const [conflict, setConflict] = useState(false);
  const [busy, setBusy] = useState(false);
  const [contractBusy, setContractBusy] = useState(false);
  const [aiFeedback, setAiFeedback] = useState<{ error: boolean; text: string }>();
  const active = useRef<AbortController>(null);
  const uploaded = useRef<{ file: File; id: string }>(null);
  const noteChanged = note.trim() !== item.repairNote;
  const statusChanged = status !== item.status;
  const receiptNeeded = status === 'returned' && handoverRequired && !item.receipts.length;
  const canChooseReceipt =
    status === 'returned' && (statusChanged || receiptNeeded) && item.receipts.length < 10;
  const dirty = statusChanged || noteChanged || (canChooseReceipt && !!file);
  useEffect(() => () => active.current?.abort(), []);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!online || validating || busy || contractBusy || !dirty || conflict) return;
    if (receiptNeeded && !file) {
      setError(t('photoRequired'));
      return;
    }
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    setError(undefined);
    try {
      let id: string | undefined;
      if (canChooseReceipt && file) {
        if (uploaded.current?.file === file) id = uploaded.current.id;
        else {
          const optimized = await optimizeImage(file);
          if (controller.signal.aborted) return;
          const data = new FormData();
          data.set('kind', 'receipt');
          data.set('image', optimized, 'receipt.jpg');
          const result = await requestTopics<{ id: string }>('/api/uploads', viewer, {
            method: 'POST',
            body: data,
            signal: controller.signal,
          });
          uploaded.current = { file, id: result.id };
          id = result.id;
        }
      }
      const saved = await requestTopics<TopicDevice>(topicDevicePath(item.id), viewer, {
        method: 'PATCH',
        signal: controller.signal,
        body: JSON.stringify({
          version: item.version,
          ...(statusChanged && { status }),
          ...(noteChanged && { repairNote: note.trim() }),
          ...(id && { receiptIds: [...item.receipts.map((photo) => photo.id), id] }),
        }),
      });
      if (!controller.signal.aborted) onSaved(saved);
    } catch (caught) {
      if (controller.signal.aborted) return;
      setConflict(caught instanceof ApiFailure && caught.code === 'VERSION_CONFLICT');
      setError((caught as Error).message);
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  };
  return (
    <>
      <div className="detail-scroll">
        <DetailInfo item={item} demo={demo} t={t} locale={locale} />
        <AiSuggestionCard
          equipment={item}
          apiBase={`/api/topics/devices`}
          request={<T,>(path: string, options?: RequestInit) =>
            requestTopics<T>(path, viewer, options)
          }
          locale={locale}
          reviewDisabled={!online || validating}
          onToast={(text, error) => setAiFeedback({ error: !!error, text })}
          onReviewed={reload}
          className="topic-ai-suggestion"
        />
        {aiFeedback && (
          <p
            className={aiFeedback.error ? 'save-error' : 'contract-feedback'}
            role={aiFeedback.error ? 'alert' : 'status'}
          >
            {aiFeedback.text}
          </p>
        )}
        <ContractForm
          item={item}
          viewer={viewer}
          t={t}
          locale={locale}
          disabled={!online || validating || busy}
          busy={contractBusy}
          setBusy={setContractBusy}
          onSaved={onContractSaved}
        />
        <form id="topic-repair-form" className="repair-form detail-section" onSubmit={submit}>
          <h3>
            <Wrench size={17} />
            {t('update')}
          </h3>
          <div className="repair-field">
            <label htmlFor="topic-device-status">{t('status')}</label>
            <select
              id="topic-device-status"
              value={status}
              onChange={(event) => {
                setStatus(event.target.value as EquipmentStatus);
                setError(undefined);
              }}
              disabled={!online || busy || contractBusy || validating}
            >
              {EQUIPMENT_STATUSES.map((value) => (
                <option key={value} value={value}>
                  {t(value)}
                </option>
              ))}
            </select>
          </div>
          <div className="repair-field">
            <label htmlFor="topic-device-note">{t('repair')}</label>
            <textarea
              id="topic-device-note"
              rows={3}
              value={note}
              onChange={(event) => {
                setNote(event.target.value);
                setError(undefined);
              }}
              disabled={!online || busy || contractBusy || validating}
              maxLength={2000}
              placeholder={t('notePlaceholder')}
            />
          </div>
          {canChooseReceipt && (
            <label className="receipt-field">
              <span>
                {t('handoverPhoto')}
                {receiptNeeded ? ' *' : ''}
              </span>
              <input
                type="file"
                accept="image/*,.heic,.heif"
                disabled={!online || busy || contractBusy || validating}
                onChange={(event) => {
                  const next = event.currentTarget.files?.[0];
                  if (next && next.size > MAX_INPUT_BYTES) {
                    event.currentTarget.value = '';
                    setFile(null);
                    setError(t('photoInvalid'));
                  } else {
                    setFile(next ?? null);
                    setError(undefined);
                  }
                }}
              />
              <small>{t('photoHint')}</small>
            </label>
          )}
        </form>
        <History item={item} t={t} locale={locale} />
      </div>
      <footer className="detail-footer">
        {error && (
          <div className="save-error" role="alert">
            {error}
            {conflict && (
              <button type="button" onClick={reload}>
                {t('currentVersion')}
              </button>
            )}
          </div>
        )}
        {!online && <p className="save-error">{t('offline')}</p>}
        <button
          className="primary-button"
          type="submit"
          form="topic-repair-form"
          disabled={!online || validating || !dirty || busy || contractBusy || conflict}
        >
          {busy ? <LoaderCircle size={17} className="spin" /> : <Check size={17} />}
          {t(busy ? 'saving' : 'save')}
        </button>
      </footer>
    </>
  );
}

export default function DeviceDrawer({
  id,
  viewer,
  t,
  locale,
  online,
  demo,
  handoverRequired,
  onClose,
  onRead,
}: DeviceDrawerProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [item, setItem] = useState(() => cachedDevice(viewer, id));
  const [validating, setValidating] = useState(online);
  const read = useRef(false);
  const [error, setError] = useState<string>();
  const [attempt, retry] = useState(0);
  const [saved, setSaved] = useState(false);
  const reload = () => {
    setItem(undefined);
    setError(undefined);
    setSaved(false);
    read.current = false;
    retry((value) => value + 1);
  };
  useEffect(() => {
    const element = dialog.current;
    if (element && !element.open) element.showModal();
    return () => {
      element?.close();
    };
  }, []);
  useEffect(() => {
    if (!online || read.current) return;
    const request = new AbortController();
    setValidating(true);
    setError(undefined);
    void requestTopics<TopicDevice>(topicDevicePath(id), viewer, {
      method: 'POST',
      signal: request.signal,
    })
      .then(
        (record) => {
          if (request.signal.aborted) return;
          read.current = true;
          cacheDevice(viewer, record);
          setItem(record);
          onRead();
        },
        (failure: Error) => {
          if (!request.signal.aborted) {
            if (failure instanceof ApiFailure && failure.status === 404) setItem(undefined);
            setError(failure.message);
          }
        },
      )
      .finally(() => {
        if (!request.signal.aborted) setValidating(false);
      });
    return () => request.abort();
  }, [id, attempt, viewer, online, onRead]);
  return (
    <dialog
      ref={dialog}
      className="device-dialog"
      aria-labelledby="device-title"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        if (event.target !== event.currentTarget) return;
        const bounds = event.currentTarget.getBoundingClientRect();
        if (
          event.clientX < bounds.left ||
          event.clientX > bounds.right ||
          event.clientY < bounds.top ||
          event.clientY > bounds.bottom
        )
          onClose();
      }}
    >
      <header className="detail-header">
        <span className="detail-header-icon">
          <ClipboardList size={20} aria-hidden="true" />
        </span>
        <span>
          <p className="eyebrow">
            {t('records')}
            {item ? ` · #${item.orderNumber}` : ''}
          </p>
          <h2 id="device-title">{t('deviceInfo')}</h2>
        </span>
        <IconButton description={t('close')} onClick={onClose}>
          <X size={23} />
        </IconButton>
      </header>
      {saved && (
        <div className="saved-banner" role="status">
          <Check size={16} />
          {t('saved')}
        </div>
      )}
      {error && <RetryNotice message={error} t={t} retry={reload} />}
      {!item && !online && (
        <p className="drawer-offline" role="status">
          {t('offlineStart')}
        </p>
      )}
      {!item && !error && online && <Skeletons count={3} type="message" label={t('loading')} />}
      {item && (
        <DeviceForm
          key={item.version}
          item={item}
          viewer={viewer}
          t={t}
          locale={locale}
          online={online}
          validating={online && validating}
          demo={demo}
          handoverRequired={handoverRequired}
          reload={reload}
          onContractSaved={(contract) => {
            const updated = { ...item, contract };
            confirmContract(viewer, item.id, contract);
            cacheDevice(viewer, updated);
            setItem(updated);
            onRead();
          }}
          onSaved={(record) => {
            cacheDevice(viewer, record);
            setItem(record);
            setSaved(true);
            onRead();
          }}
        />
      )}
    </dialog>
  );
}
