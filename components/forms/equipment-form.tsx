'use client';
import { useEffect, useState, type FormEvent } from 'react';
import { ChevronRight, Info } from 'lucide-react';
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
import { Button, Field } from '../ui/primitives';
import { AccessoriesInput } from './accessories-input';
import { EquipmentNameInput } from './equipment-name-input';
import { OrganizationInput } from './organization-input';
import { UploadField } from './upload-field';
import { isValidPhoneNumber, PhoneField } from './phone-field';
export function EquipmentForm({
  record,
  catalog,
  onSaved,
  onCancel,
}: {
  record?: Equipment;
  catalog?: EquipmentCatalog;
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
    const typedOrganization = values.organizationName.trim();
    if (districtId && !typedOrganization) {
      setFields({ organizationName: t('institutionNameRequired') });
      return;
    }
    setBusy(true);
    setError('');
    setFields({});
    try {
      const normalizedAccessories = normalizeAccessoryList(accessories);
      const searchName = normalizeOrganizationName(typedOrganization);
      const canonical =
        districtId && organizationChoices.find((item) => item.searchName === searchName);
      const organizationName = canonical ? canonical.name : typedOrganization;
      const body = {
        ...values,
        organizationName,
        organizationDistrictId: districtId,
        // Serial and owner name are optional: store the printable fallbacks.
        serialNumber: fallbackSerialNumber(values.serialNumber),
        ownerName: fallbackOwnerName(values.ownerName),
        photoId: photos[0]?.id ?? null,
        photoIds: photos.map((photo) => photo.id),
        accessories: normalizedAccessories,
        ...(record ? { version: record.version } : {}),
      };
      const saved = await api<Equipment>(
        record ? '/api/equipment/' + record.id : '/api/equipment',
        { method: record ? 'PATCH' : 'POST', body: JSON.stringify(body) },
      );
      if (saved.organizationId)
        rememberOrganization({
          id: saved.organizationId,
          name: saved.organizationName,
          districtId: saved.organizationDistrictId ?? null,
        });
      // Parts typed for this device join the workspace suggestions with one
      // batched request. Known names are skipped, so a normal save sends
      // nothing extra.
      const fresh = newSpareParts(normalizedAccessories, parts);
      if (fresh.length) void rememberParts(fresh);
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
          <EquipmentNameInput
            value={values.name}
            onChange={(name) => set('name', name)}
            catalog={catalog}
            error={fields.name}
          />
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
          {districts.length > 0 && (
            <Field
              label={t('district')}
              optional={t('optional')}
              error={fields.organizationDistrictId}
              className="span-2"
            >
              <select
                aria-label={t('district')}
                aria-invalid={fields.organizationDistrictId ? true : undefined}
                value={district}
                onChange={(event) => {
                  setDistrict(event.target.value);
                  set('organizationName', '');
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
              </select>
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
          />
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
