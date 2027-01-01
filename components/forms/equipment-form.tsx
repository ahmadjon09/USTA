'use client';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Check, ChevronRight, CircleDashed, Pencil } from 'lucide-react';
import type { Equipment, EquipmentImage, EquipmentInput } from '@/lib/types';
import type { EquipmentCatalog } from '@/lib/equipment-catalog';
import { fallbackOwnerName, fallbackSerialNumber } from '@/lib/utils';
import { normalizeAccessoryList } from '@/lib/accessories';
import { newSpareParts } from '@/lib/spare-parts';
import { api, ApiError, errorMessage } from '@/lib/client/api';
import { useI18n, useSpareParts, useToast } from '../providers';
import { useOrganizationDirectory } from '../organization-directory-provider';
import { normalizeOrganizationName, OTHER_DISTRICT } from '@/lib/organization-directory';
import { toCyrillic } from '@/lib/i18n';
import { Button, Field, Select, Input } from '../ui/primitives';
import { AccessoriesInput } from './accessories-input';
import { EquipmentNameInput } from './equipment-name-input';
import { OrganizationInput } from './organization-input';
import { UploadField } from './upload-field';
import { isValidPhoneNumber, PhoneField } from './phone-field';
import { EquipmentVoiceAssistant, type VoiceToolEvent } from './equipment-voice-assistant';
import { AiField } from '@/components/ai/ai-field';
import { MarkdownField } from '@/components/markdown-field';
import { normalizeLocalAiField } from '@/lib/local-ai';

type TrackedField =
  | 'name'
  | 'serialNumber'
  | 'ownerName'
  | 'phone'
  | 'district'
  | 'organizationName'
  | 'issue'
  | 'accessories';
type FieldOrigin = 'ai' | 'manual';

/** Other filled fields, so the AI draft matches this record. Never includes the field itself. */
function equipmentContext(values: EquipmentInput, except: keyof EquipmentInput) {
  const labels: Partial<Record<keyof EquipmentInput, string>> = {
    name: 'Qurilma nomi',
    organizationName: 'Tashkilot',
    serialNumber: 'Seriya raqami',
    ownerName: 'Egasi',
    issue: 'Muammo',
  };
  return Object.fromEntries(
    (Object.keys(labels) as Array<keyof typeof labels>)
      .filter((key) => key !== except)
      .map((key) => [labels[key]!, String(values[key] ?? '')]),
  );
}

export function EquipmentForm({
  record,
  catalog,
  voiceAssistantEnabled = false,
  onSaved,
  onCancel,
}: {
  record?: Equipment;
  catalog?: EquipmentCatalog;
  voiceAssistantEnabled?: boolean;
  onSaved: (record: Equipment) => void;
  onCancel: () => void;
}) {
  const { t, locale } = useI18n();
  const toast = useToast();
  const { districts, groups, remember: rememberOrganization } = useOrganizationDirectory();
  const [district, setDistrict] = useState(
    record?.organizationDistrictId ?? (record?.organizationName ? OTHER_DISTRICT : ''),
  );
  const districtId = district && district !== OTHER_DISTRICT ? district : null;
  const chooseDistrictFirst = districts.length > 0 && !district;
  const organizationChoices = groups.get(districtId) ?? [];
  const { parts, remember: rememberParts } = useSpareParts();
  const [busy, setBusy] = useState(false),
    [uploading, setUploading] = useState(false),
    [error, setError] = useState(''),
    [fields, setFields] = useState<Record<string, string>>({});
  const [values, setValues] = useState<EquipmentInput>({
    name: record?.name ?? '',
    serialNumber: record?.serialNumber ?? '',
    ownerName: record?.ownerName ?? '',
    phone: record?.phone ?? '',
    organizationName: record?.organizationName ?? '',
    issue: record?.issue ?? '',
    photoId: record?.photoId ?? null,
  });
  const [photos, setPhotos] = useState<EquipmentImage[]>(
      record?.photos?.length
        ? record.photos
        : record?.photoId && record.photoUrl
          ? [{ id: record.photoId, url: record.photoUrl }]
          : [],
    ),
    [phones, setPhones] = useState<string[]>([]),
    // Suggested per device name; the technician can always add custom ones.
    [accessories, setAccessories] = useState<string[]>(normalizeAccessoryList(record?.accessories));
  const [fieldOrigins, setFieldOrigins] = useState<Partial<Record<TrackedField, FieldOrigin>>>({});
  // The field the AI filled most recently gets a one-shot glow so the user
  // can *see* where the spoken words landed without hunting for changes.
  const [pulseField, setPulseField] = useState<TrackedField | null>(null);
  const pulseTimer = useRef<number | undefined>(undefined);
  const flashField = (field: TrackedField) => {
    window.clearTimeout(pulseTimer.current);
    setPulseField(null);
    // Clear first, then apply next frame so repeated fills replay the glow.
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        setPulseField(field);
        pulseTimer.current = window.setTimeout(() => setPulseField(null), 1400);
      }),
    );
  };
  useEffect(() => () => window.clearTimeout(pulseTimer.current), []);
  const pulseClass = (field: TrackedField) =>
    pulseField === field ? 'voice-just-filled' : undefined;
  const valuesRef = useRef(values);
  valuesRef.current = values;
  const busyRef = useRef(false);
  const districtRef = useRef(district);
  districtRef.current = district;
  const photosRef = useRef(photos);
  photosRef.current = photos;
  const accessoriesRef = useRef(accessories);
  accessoriesRef.current = accessories;

  const displayFieldStatus = (
    field: TrackedField,
    value: string | readonly string[] = '',
  ): FieldOrigin | 'empty' | undefined => {
    if (record) return undefined;
    const present = typeof value === 'string' ? value.trim().length > 0 : value.length > 0;
    return present ? (fieldOrigins[field] ?? 'manual') : 'empty';
  };
  const markOrigin = (field: TrackedField, origin?: FieldOrigin) =>
    setFieldOrigins((current) => {
      if (!origin) {
        if (!current[field]) return current;
        const next = { ...current };
        delete next[field];
        return next;
      }
      return current[field] === origin ? current : { ...current, [field]: origin };
    });
  const set = (key: keyof EquipmentInput, value: string, origin: FieldOrigin = 'manual') => {
    // Normalize AI output only; manual typing keeps the technician's spelling.
    const nextValue =
      origin === 'ai' && (key === 'name' || key === 'serialNumber' || key === 'issue')
        ? normalizeLocalAiField(key, value, catalog)
        : value;
    const next = { ...valuesRef.current, [key]: nextValue };
    valuesRef.current = next;
    setValues(next);
    if (
      key === 'name' ||
      key === 'serialNumber' ||
      key === 'ownerName' ||
      key === 'phone' ||
      key === 'organizationName' ||
      key === 'issue'
    )
      markOrigin(key, origin === 'ai' && !nextValue.trim() ? undefined : origin);
    if (origin === 'ai' && nextValue.trim()) flashField(key as TrackedField);
  };
  const setDistrictOption = (value: string, origin: FieldOrigin) => {
    districtRef.current = value;
    setDistrict(value);
    markOrigin('district', value ? origin : undefined);
    if (origin === 'ai' && value) flashField('district');
  };
  const setAccessoryValues = (next: string[], origin: FieldOrigin = 'manual') => {
    const normalized = normalizeAccessoryList(next);
    accessoriesRef.current = normalized;
    setAccessories(normalized);
    markOrigin('accessories', origin === 'ai' && normalized.length === 0 ? undefined : origin);
    if (origin === 'ai' && normalized.length) flashField('accessories');
  };
  const getVoiceDraft = (): EquipmentInput => ({
    ...valuesRef.current,
    organizationDistrictId:
      districtRef.current && districtRef.current !== OTHER_DISTRICT ? districtRef.current : null,
    photoId: photosRef.current[0]?.id ?? null,
    photoIds: photosRef.current.map((photo) => photo.id),
    accessories: accessoriesRef.current,
  });
  const applyVoiceEvent = (event: VoiceToolEvent) => {
    if (event.field === 'tuman') {
      setDistrictOption(event.optionId ?? '', 'ai');
      if (event.resetOrganization) {
        const next = { ...valuesRef.current, organizationName: '' };
        valuesRef.current = next;
        setValues(next);
        markOrigin('organizationName');
      }
      setFields(({ organizationDistrictId: _district, organizationName: _name, ...rest }) => rest);
      return;
    }
    if (event.field === 'accessories') {
      setAccessoryValues(Array.isArray(event.value) ? event.value : [event.value], 'ai');
      return;
    }
    if (
      event.field === 'name' ||
      event.field === 'serialNumber' ||
      event.field === 'ownerName' ||
      event.field === 'phone' ||
      event.field === 'organizationName' ||
      event.field === 'issue'
    ) {
      set(event.field, String(event.value ?? ''), 'ai');
      setFields((current) => {
        if (!current[event.field]) return current;
        const next = { ...current };
        delete next[event.field];
        return next;
      });
    }
  };
  const finalizeSavedRecord = (saved: Equipment) => {
    if (saved.organizationId)
      rememberOrganization({
        id: saved.organizationId,
        name: saved.organizationName,
        districtId: saved.organizationDistrictId ?? null,
      });
    const fresh = newSpareParts(normalizeAccessoryList(accessoriesRef.current), parts);
    if (fresh.length) void rememberParts(fresh);
    toast(t(record ? 'updated' : 'equipmentSaved'));
    onSaved(saved);
  };

  useEffect(() => {
    if (values.phone.replace(/\D/g, '').length < 3) {
      setPhones([]);
      return;
    }
    const c = new AbortController(),
      timer = setTimeout(
        () =>
          api<string[]>('/api/suggestions/phones?q=' + encodeURIComponent(values.phone), {
            signal: c.signal,
          })
            .then(setPhones)
            .catch(() => {}),
        220,
      );
    return () => {
      c.abort();
      clearTimeout(timer);
    };
  }, [values.phone]);
  const saveForm = async (): Promise<boolean> => {
    if (busyRef.current || uploading) return false;
    const draft = valuesRef.current;
    const currentDistrictId =
      districtRef.current && districtRef.current !== OTHER_DISTRICT ? districtRef.current : null;
    if (!isValidPhoneNumber(draft.phone)) {
      setError(t('invalidPhone'));
      setFields({ phone: t('invalidPhone') });
      return false;
    }
    const typedOrganization = draft.organizationName.trim();
    if (currentDistrictId && !typedOrganization) {
      setFields({ organizationName: t('institutionNameRequired') });
      return false;
    }
    busyRef.current = true;
    setBusy(true);
    setError('');
    setFields({});
    try {
      const normalizedAccessories = normalizeAccessoryList(accessoriesRef.current);
      const searchName = normalizeOrganizationName(typedOrganization);
      const canonical =
        currentDistrictId && organizationChoices.find((item) => item.searchName === searchName);
      const organizationName = canonical ? canonical.name : typedOrganization;
      const body = {
        ...draft,
        organizationName,
        organizationDistrictId: currentDistrictId,
        // Serial and owner name are optional: store the printable fallbacks.
        serialNumber: fallbackSerialNumber(draft.serialNumber),
        ownerName: fallbackOwnerName(draft.ownerName),
        photoId: photosRef.current[0]?.id ?? null,
        photoIds: photosRef.current.map((photo) => photo.id),
        accessories: normalizedAccessories,
        ...(record ? { version: record.version } : {}),
      };
      const saved = await api<Equipment>(
        record ? '/api/equipment/' + record.id : '/api/equipment',
        { method: record ? 'PATCH' : 'POST', body: JSON.stringify(body) },
      );
      finalizeSavedRecord(saved);
      return true;
    } catch (error) {
      setError(errorMessage(error));
      if (error instanceof ApiError)
        setFields(Object.fromEntries((error.fields ?? []).map((f) => [f.path, f.message])));
      return false;
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void saveForm();
  };
  const accessoryStatus = displayFieldStatus('accessories', accessories);
  const photoStatus = record ? undefined : photos.length ? 'manual' : 'empty';
  return (
    <form onSubmit={submit} className="modal-form">
      <div className="modal-body">
        {!record && voiceAssistantEnabled && (
          <EquipmentVoiceAssistant
            disabled={busy || uploading}
            getDraft={getVoiceDraft}
            onToolEvent={applyVoiceEvent}
          />
        )}
        <div className="form-section-label">
          <span>01</span>
          {t('information')}
        </div>
        <div className="form-grid">
          <EquipmentNameInput
            value={values.name}
            onChange={(name) => set('name', name)}
            catalog={catalog}
            error={fields.name}
            status={displayFieldStatus('name', values.name)}
            className={pulseClass('name')}
          />
          <AiField
            className="span-2"
            ai={{
              field: t('serialNumber'),
              value: values.serialNumber ?? '',
              onFill: (text) => set('serialNumber', text, 'ai'),
              context: () => equipmentContext(values, 'serialNumber'),
            }}
          >
            <Field
              label={t('serialNumber')}
              optional={t('optional')}
              error={fields.serialNumber}
              status={displayFieldStatus('serialNumber', values.serialNumber)}
              className={pulseClass('serialNumber')}
            >
              <Input
                maxLength={120}
                placeholder={t('serialPlaceholder')}
                value={values.serialNumber}
                onChange={(e) => set('serialNumber', e.target.value)}
                autoComplete="off"
                autoCapitalize="characters"
                spellCheck={false}
                enterKeyHint="next"
                className="mono-input"
              />
            </Field>
          </AiField>
          <AiField
            ai={{
              field: t('ownerName'),
              value: values.ownerName ?? '',
              onFill: (text) => set('ownerName', text, 'ai'),
              context: () => equipmentContext(values, 'ownerName'),
            }}
          >
            <Field
              label={t('ownerName')}
              optional={t('optional')}
              error={fields.ownerName}
              status={displayFieldStatus('ownerName', values.ownerName)}
              className={pulseClass('ownerName')}
            >
              <Input
                maxLength={120}
                placeholder={t('ownerPlaceholder')}
                value={values.ownerName}
                onChange={(e) => set('ownerName', e.target.value)}
                autoComplete="name"
                autoCapitalize="words"
                enterKeyHint="next"
              />
            </Field>
          </AiField>
          <Field
            label={t('phone')}
            required
            error={fields.phone}
            status={displayFieldStatus('phone', values.phone)}
            className={pulseClass('phone')}
          >
            <PhoneField
              value={values.phone}
              onChange={(phone) => set('phone', phone)}
              required
              suggestions={phones}
            />
          </Field>
          {districts.length > 0 && (
            <Field
              label={t('district')}
              optional={t('optional')}
              error={fields.organizationDistrictId}
              status={displayFieldStatus('district', district)}
              className={`span-2${pulseField === 'district' ? ' voice-just-filled' : ''}`}
            >
              <Select
                aria-label={t('district')}
                aria-invalid={fields.organizationDistrictId ? true : undefined}
                value={district}
                onChange={(event) => {
                  setDistrictOption(event.target.value, 'manual');
                  const next = { ...valuesRef.current, organizationName: '' };
                  valuesRef.current = next;
                  setValues(next);
                  markOrigin('organizationName');
                  setFields(
                    ({ organizationName: _name, organizationDistrictId: _district, ...rest }) =>
                      rest,
                  );
                }}
              >
                <option value="">{t('selectDistrict')}</option>
                {districts.map(({ id, name }) => (
                  <option key={id} value={id}>
                    {locale === 'cyrl' ? toCyrillic(name) : name}
                  </option>
                ))}
                <option value={OTHER_DISTRICT}>{t('otherDistrict')}</option>
              </Select>
            </Field>
          )}
          <OrganizationInput
            key={district}
            value={values.organizationName}
            onChange={(name) => set('organizationName', name)}
            choices={organizationChoices}
            institution={district !== OTHER_DISTRICT && districts.length > 0}
            required={!!districtId}
            disabled={chooseDistrictFirst}
            error={fields.organizationName}
            status={displayFieldStatus('organizationName', values.organizationName)}
            className={pulseClass('organizationName')}
          />
        </div>
        <div className="form-divider" />
        <div className="form-section-label">
          <span>02</span>
          {t('issue')}
        </div>
        <AiField
          ai={{
            field: t('issue'),
            mode: 'long',
            value: values.issue,
            onFill: (text) => set('issue', text, 'ai'),
            context: () => equipmentContext(values, 'issue'),
          }}
        >
          <Field
            label={t('issue')}
            optional={t('optional')}
            status={displayFieldStatus('issue', values.issue)}
            className={pulseClass('issue')}
          >
            <MarkdownField
              rows={3}
              maxLength={2000}
              placeholder={t('issuePlaceholder')}
              value={values.issue}
              onChange={(value) => set('issue', value)}
            />
          </Field>
        </AiField>
        <div className="form-section-label">
          <span>03</span>
          {t('accessories')}
        </div>
        {/* Not wrapped in <Field>: the accessory chips/suggestions are
            interactive controls and a <label> may only wrap one. */}
        <div className={`field accessories-field${pulseField === 'accessories' ? ' voice-just-filled' : ''}`}>
          <span className="field-label">
            {t('accessories')}
            <span className="optional">{t('optional')}</span>
            {accessoryStatus && (
              <span className={`field-origin field-origin-${accessoryStatus}`}>
                {accessoryStatus === 'ai' ? (
                  <Check size={12} aria-hidden="true" />
                ) : accessoryStatus === 'manual' ? (
                  <Pencil size={11} aria-hidden="true" />
                ) : (
                  <CircleDashed size={11} aria-hidden="true" />
                )}
                {t(
                  accessoryStatus === 'ai'
                    ? 'voiceAiFilled'
                    : accessoryStatus === 'manual'
                      ? 'voiceManualChanged'
                      : 'voiceEmpty',
                )}
              </span>
            )}
          </span>
          <AccessoriesInput
            value={accessories}
            onChange={setAccessoryValues}
            deviceName={values.name}
            disabled={busy}
          />
        </div>
        <Field label={t('devicePhoto')} optional={t('optional')} status={photoStatus}>
          <UploadField
            value={photos}
            onChange={(next) => {
              photosRef.current = next;
              setPhotos(next);
            }}
            onBusy={setUploading}
          />
        </Field>
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
      </div>
      <div className="modal-footer">
        <Button type="button" variant="secondary" onClick={onCancel}>
          {t('cancel')}
        </Button>
        <Button type="submit" loading={busy} disabled={uploading}>
          {t(record ? 'save' : 'register')}
          <ChevronRight size={16} />
        </Button>
      </div>
    </form>
  );
}
