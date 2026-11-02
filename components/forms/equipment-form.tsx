'use client';
import { useEffect, useState, type FormEvent } from 'react';
import { ChevronRight, Info } from 'lucide-react';
import type { Equipment, EquipmentImage, EquipmentInput } from '@/lib/types';
import { fallbackOwnerName, fallbackSerialNumber } from '@/lib/utils';
import { normalizeAccessoryList } from '@/lib/accessories';
import { newCatalogEntries, type CatalogEntryInput } from '@/lib/catalog';
import { api, ApiError, errorMessage } from '@/lib/client/api';
import { useCatalog, useI18n, useOrganizations, useToast } from '../providers';
import { Button, Field } from '../ui/primitives';
import { AccessoriesInput } from './accessories-input';
import { DeviceTypeInput, type DeviceTypeValue } from './device-type-input';
import { OrganizationInput } from './organization-input';
import { UploadField } from './upload-field';
import { isValidPhoneNumber, PhoneField } from './phone-field';
export function EquipmentForm({
  record,
  onSaved,
  onCancel,
}: {
  record?: Equipment;
  onSaved: (record: Equipment) => void;
  onCancel: () => void;
}) {
  const { t } = useI18n();
  const toast = useToast();
  const { remember: rememberOrganization } = useOrganizations();
  const { catalog, remember: rememberCatalog } = useCatalog();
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
    // Built-in family or a custom type from the workspace catalog.
    [deviceType, setDeviceType] = useState<DeviceTypeValue>({
      kind: record?.kind,
      deviceType: record?.deviceType ?? '',
    }),
    // Suggested per device name; the technician can always add custom ones.
    [accessories, setAccessories] = useState<string[]>(normalizeAccessoryList(record?.accessories));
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
  const set = (key: keyof EquipmentInput, value: string) =>
    setValues((v) => ({ ...v, [key]: value }));
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (uploading) return;
    if (!isValidPhoneNumber(values.phone)) {
      setError(t('invalidPhone'));
      setFields({ phone: t('invalidPhone') });
      return;
    }
    setBusy(true);
    setError('');
    setFields({});
    try {
      const normalizedAccessories = normalizeAccessoryList(accessories);
      const body = {
        ...values,
        // Serial and owner name are optional: store the printable fallbacks.
        serialNumber: fallbackSerialNumber(values.serialNumber),
        ownerName: fallbackOwnerName(values.ownerName),
        photoId: photos[0]?.id ?? null,
        photoIds: photos.map((photo) => photo.id),
        kind: deviceType.kind,
        deviceType: deviceType.deviceType,
        accessories: normalizedAccessories,
        ...(record ? { version: record.version } : {}),
      };
      const saved = await api<Equipment>(
        record ? '/api/equipment/' + record.id : '/api/equipment',
        { method: record ? 'PATCH' : 'POST', body: JSON.stringify(body) },
      );
      rememberOrganization(values.organizationName);
      // Newly typed device types and spare parts roll into the workspace
      // catalog with one batched request. Existing entries are skipped, so a
      // normal save sends nothing extra.
      const typed: CatalogEntryInput[] = [
        ...(deviceType.deviceType
          ? ([{ kind: 'device', name: deviceType.deviceType }] as CatalogEntryInput[])
          : []),
        ...normalizedAccessories.map((name) => ({ kind: 'part' as const, name })),
      ];
      const fresh = newCatalogEntries(typed, catalog);
      if (fresh.length) void rememberCatalog(fresh);
      toast(t(record ? 'updated' : 'equipmentSaved'));
      onSaved(saved);
    } catch (error) {
      setError(errorMessage(error));
      if (error instanceof ApiError)
        setFields(Object.fromEntries((error.fields ?? []).map((f) => [f.path, f.message])));
    } finally {
      setBusy(false);
    }
  };
  return (
    <form onSubmit={submit} className="modal-form">
      <div className="modal-body">
        <div className="form-section-label">
          <span>01</span>
          {t('information')}
        </div>
        <div className="form-grid">
          <Field label={t('equipmentName')} required error={fields.name} className="span-2">
            <input
              required
              minLength={2}
              maxLength={160}
              placeholder={t('equipmentPlaceholder')}
              value={values.name}
              onChange={(e) => set('name', e.target.value)}
              autoComplete="off"
              autoCapitalize="sentences"
              enterKeyHint="next"
            />
          </Field>
          {/* Not wrapped in <Field>: the type chips are interactive controls
              and a <label> may only wrap one. */}
          <div className="field span-2 device-type-field">
            <span className="field-label">
              {t('deviceType')}
              <span className="optional">{t('optional')}</span>
            </span>
            <DeviceTypeInput value={deviceType} onChange={setDeviceType} disabled={busy} />
          </div>
          <Field
            label={t('serialNumber')}
            optional={t('optional')}
            error={fields.serialNumber}
            className="span-2"
          >
            <input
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
          <Field label={t('ownerName')} optional={t('optional')} error={fields.ownerName}>
            <input
              maxLength={120}
              placeholder={t('ownerPlaceholder')}
              value={values.ownerName}
              onChange={(e) => set('ownerName', e.target.value)}
              autoComplete="name"
              autoCapitalize="words"
              enterKeyHint="next"
            />
          </Field>
          <Field label={t('phone')} required error={fields.phone}>
            <PhoneField
              value={values.phone}
              onChange={(phone) => set('phone', phone)}
              required
              suggestions={phones}
            />
          </Field>
          <Field label={t('organization')} optional={t('optional')} className="span-2">
            <OrganizationInput
              value={values.organizationName}
              onChange={(v) => set('organizationName', v)}
            />
          </Field>
        </div>
        <div className="form-divider" />
        <div className="form-section-label">
          <span>02</span>
          {t('issue')}
        </div>
        <Field label={t('issue')} optional={t('optional')}>
          <textarea
            rows={3}
            maxLength={2000}
            placeholder={t('issuePlaceholder')}
            value={values.issue}
            onChange={(e) => set('issue', e.target.value)}
            enterKeyHint="done"
          />
        </Field>
        <div className="form-section-label">
          <span>03</span>
          {t('accessories')}
        </div>
        {/* Not wrapped in <Field>: the accessory chips/suggestions are
            interactive controls and a <label> may only wrap one. */}
        <div className="field accessories-field">
          <span className="field-label">
            {t('accessories')}
            <span className="optional">{t('optional')}</span>
          </span>
          <AccessoriesInput
            value={accessories}
            onChange={setAccessories}
            deviceName={values.name}
            disabled={busy}
          />
        </div>
        <Field label={t('devicePhoto')} optional={t('optional')}>
          <UploadField value={photos} onChange={setPhotos} onBusy={setUploading} />
        </Field>
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <p className="form-note">
          <Info size={14} />
          {t('requiredHint')}
        </p>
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
