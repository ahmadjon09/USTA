'use client';
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { updateQuery, useLocationParams } from '@/lib/client/navigation';
import useSWR, { useSWRConfig } from 'swr';
import {
  LoaderCircle,
  UserPlus,
  CheckCircle2,
  PackagePlus,
  Wrench,
  PackageCheck,
  ArrowRight,
  Trash2,
} from 'lucide-react';
import type {
  Bootstrap,
  Equipment,
  EquipmentReference,
  OrganizationChoice,
  User,
} from '@/lib/types';
import { equipmentCatalogIndex, type EquipmentCatalog } from '@/lib/equipment-catalog';
import { api, ApiError, errorMessage } from '@/lib/client/api';
import { toCyrillic } from '@/lib/i18n';
import { useI18n, useToast } from './providers';
import { useOrganizationDirectory } from './organization-directory-provider';
import { URLDrivenModal, useModalRouter } from './url-modal';
import { Avatar, Button, Field, Select, Input } from './ui/primitives';
import { EquipmentForm } from './forms/equipment-form';
import { OrganizationInput } from './forms/organization-input';
import { isValidPhoneNumber, PhoneField } from './forms/phone-field';
import { ProfileForm } from './forms/profile-form';
import { PasswordForm } from './forms/password-form';
import { PasswordInput } from './forms/password-input';
import { WorkerPasswordForm } from './forms/worker-password-form';
import { ExportForm } from './forms/export-form';
import { QRScanner } from './forms/qr-scanner';
import { EquipmentDetails } from './equipment-details';
import { ActivityList } from './dashboard-charts';

function EditEquipment({
  id,
  catalog,
  onSaved,
  onCancel,
}: {
  id: string;
  catalog: EquipmentCatalog;
  onSaved: (r: Equipment) => void;
  onCancel: () => void;
}) {
  const { t } = useI18n();
  // Same SWR key as EquipmentDetails: opening "edit" right after the
  // details drawer renders from cache with no extra request.
  const { data: record, error, mutate: retry } = useSWR<Equipment>('/api/equipment/' + id);
  if (record) {
    return <EquipmentForm record={record} catalog={catalog} onSaved={onSaved} onCancel={onCancel} />;
  }
  // Xato bo‘lsa aniq xabar va qayta urinish; bo‘lmasa yuklanish.
  return error ? (
    <div className="table-error" role="alert">
      <p>{errorMessage(error)}</p>
      <Button variant="secondary" onClick={() => void retry()}>
        {t('retry')}
      </Button>
    </div>
  ) : (
    <div className="loading-panel" role="status">
      <LoaderCircle size={18} className="spin" />
      {t('loading')}
    </div>
  );
}
function WorkerForm({ onSaved, onCancel }: { onSaved: () => void; onCancel: () => void }) {
  const { t } = useI18n(),
    toast = useToast();
  const [fullName, setFullName] = useState(''),
    [phone, setPhone] = useState(''),
    [password, setPassword] = useState(''),
    [role, setRole] = useState('worker'),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!isValidPhoneNumber(phone)) {
      setError(t('invalidPhone'));
      return;
    }
    setBusy(true);
    setError('');
    try {
      await api('/api/workers', {
        method: 'POST',
        body: JSON.stringify({ fullName, phone, password, role }),
      });
      toast(t('workerAdded'));
      onSaved();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <form onSubmit={submit} className="modal-form">
      <div className="modal-body">
        <div className="profile-fields">
          <Field label={t('fullName')} required>
            <Input
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              required
              minLength={2}
              maxLength={120}
              placeholder={t('ownerPlaceholder')}
              autoComplete="off"
            />
          </Field>
          <Field label={t('phone')} required>
            <PhoneField value={phone} onChange={setPhone} required autoComplete="off" />
          </Field>
          <Field label={t('password')} required hint={t('passwordHint')}>
            <PasswordInput
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              minLength={6}
              maxLength={72}
              autoComplete="new-password"
            />
          </Field>
          <Field label={t('role')}>
            <Select value={role} onChange={(e) => setRole(e.target.value)}>
              <option value="worker">{t('worker')}</option>
              <option value="admin">{t('admin')}</option>
            </Select>
          </Field>
        </div>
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
        <Button type="submit" loading={busy}>
          <UserPlus size={15} />
          {t('addWorker')}
        </Button>
      </div>
    </form>
  );
}
function EditOrganization({
  organization,
  onSaved,
  onCancel,
}: {
  organization: OrganizationChoice;
  onSaved: () => void;
  onCancel: () => void;
}) {
  const { t, locale } = useI18n();
  const { districts, groups, remember } = useOrganizationDirectory();
  const originalDistrict = organization.districtId ?? '';
  const [name, setName] = useState(organization.name),
    [district, setDistrict] = useState(originalDistrict),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  // Renaming updates this organization in place, unlike intake which can
  // link to a different saved organization. Don't offer conflicting names.
  const choices = useMemo(
    () =>
      (groups.get(district || null) ?? []).filter(
        (item) => item.source === 'directory' || item.id === organization.id,
      ),
    [groups, district, organization.id],
  );
  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const trimmedName = name.trim();
    if (!trimmedName) {
      setError(t('organizationNameRequired'));
      return;
    }
    setBusy(true);
    setError('');
    try {
      const { organization: saved } = await api<{ organization: OrganizationChoice }>(
        '/api/organizations/' + organization.id,
        {
          method: 'PATCH',
          body: JSON.stringify({
            name: trimmedName,
            ...(districts.length && district !== originalDistrict
              ? { districtId: district || null }
              : {}),
          }),
        },
      );
      remember(saved);
      onSaved();
    } catch (caught) {
      const message = errorMessage(caught);
      setError(
        caught instanceof ApiError && caught.code === 'ORGANIZATION_EXISTS'
          ? t('organizationExists')
          : locale === 'cyrl'
            ? toCyrillic(message)
            : message,
      );
    } finally {
      setBusy(false);
    }
  };
  return (
    <form onSubmit={save} className="modal-form">
      <div className="modal-body">
        <div className="profile-fields">
          {districts.length > 0 ? (
            <Field label={t('district')} hint={t('organizationDistrictHint')}>
              <Select
                aria-label={t('district')}
                value={district}
                onChange={(e) => {
                  setDistrict(e.target.value);
                  setError('');
                }}
                disabled={busy}
              >
                <option value="">{t('otherDistrict')}</option>
                {districts.map(({ id, name }) => (
                  <option key={id} value={id}>
                    {locale === 'cyrl' ? toCyrillic(name) : name}
                  </option>
                ))}
              </Select>
            </Field>
          ) : (
            <p className="field-hint">{t('organizationDistrictUnavailable')}</p>
          )}
          <OrganizationInput
            key={district}
            mode="edit-organization"
            value={name}
            onChange={(value) => {
              setName(value);
              setError('');
            }}
            choices={choices}
            institution={!!district}
            required
            disabled={busy}
          />
        </div>
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
      </div>
      <div className="modal-footer">
        <Button type="button" variant="secondary" onClick={onCancel} disabled={busy}>
          {t('cancel')}
        </Button>
        <Button loading={busy} type="submit">
          {t('save')}
        </Button>
      </div>
    </form>
  );
}
function DeleteWorker({
  user,
  onSaved,
  onCancel,
}: {
  user: User;
  onSaved: () => void;
  onCancel: () => void;
}) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const remove = async () => {
    setBusy(true);
    setError('');
    try {
      await api('/api/workers/' + user.id, { method: 'DELETE' });
      onSaved();
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <div className="confirm-body">
        <p>{t('deleteWorkerHint')}</p>
        <div className="confirm-user">
          <Avatar name={user.fullName} url={user.avatarUrl} />
          <strong>{user.fullName}</strong>
        </div>
        {error && <p className="form-error">{error}</p>}
      </div>
      <div className="modal-footer">
        <Button variant="secondary" onClick={onCancel} disabled={busy}>
          {t('cancel')}
        </Button>
        <Button variant="danger" loading={busy} onClick={remove}>
          <Trash2 size={15} />
          {t('delete')}
        </Button>
      </div>
    </>
  );
}
function WorkerStatus({
  user,
  onSaved,
  onCancel,
}: {
  user: User;
  onSaved: () => void;
  onCancel: () => void;
}) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const save = async () => {
    setBusy(true);
    try {
      await api('/api/workers/' + user.id, {
        method: 'PATCH',
        body: JSON.stringify({ active: !user.active }),
      });
      onSaved();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <div className="confirm-body">
        <p>{t('workerStatusHint')}</p>
        <div className="confirm-user">
          <Avatar name={user.fullName} url={user.avatarUrl} />
          <strong>{user.fullName}</strong>
        </div>
        {error && <p className="form-error">{error}</p>}
      </div>
      <div className="modal-footer">
        <Button variant="secondary" onClick={onCancel}>
          {t('cancel')}
        </Button>
        <Button variant={user.active ? 'danger' : 'primary'} loading={busy} onClick={save}>
          {t(user.active ? 'deactivate' : 'activate')}
        </Button>
      </div>
    </>
  );
}
export default function AppModals({
  data,
  equipmentCatalog,
  refresh,
}: {
  data: Bootstrap;
  equipmentCatalog: EquipmentReference[];
  refresh: () => Promise<void>;
}) {
  const { t } = useI18n(),
    toast = useToast();
  const { mutate } = useSWRConfig();
  const { modal, id, close, replace } = useModalRouter();
  const locationParams = useLocationParams();
  const archiveModalAllowed = locationParams.get('view') === 'archive';
  // Ignore old analyzer bookmarks without opening the generic not-found dialog.
  const retired = modal === 'csv-analysis';
  useEffect(() => {
    if (retired) updateQuery({ modal: null, id: null });
  }, [retired]);
  if (!modal || modal === 'menu' || retired) return null;
  const afterSave = () => {
    refresh();
    close();
  };
  const savedRecord = (r: Equipment) => {
    void mutate('/api/equipment/' + r.id, r, { revalidate: false });
    refresh();
    replace('equipment', r.id);
  };
  if (modal === 'add')
    return (
      <URLDrivenModal title={t('addTitle')} onClose={close} drawer wide>
        <EquipmentForm
          catalog={equipmentCatalogIndex(equipmentCatalog)}
          voiceAssistantEnabled={data.workspace.voiceAssistantEnabled}
          onSaved={savedRecord}
          onCancel={close}
        />
      </URLDrivenModal>
    );
  if (modal === 'equipment' && id)
    return (
      <URLDrivenModal title={t('details')} onClose={close} drawer>
        <EquipmentDetails
          key={id}
          id={id}
          workspace={data.workspace}
          canReview={data.user.role === 'admin'}
          onEdit={() => replace('edit', id)}
          onUpdated={() => {
            refresh();
          }}
          onDeleted={() => {
            refresh();
            close();
          }}
          onArchived={() => {
            refresh();
            close();
          }}
        />
      </URLDrivenModal>
    );
  if (modal === 'archive-equipment' && id && archiveModalAllowed)
    return (
      <URLDrivenModal title={t('archivedEquipment')} onClose={close} drawer>
        <EquipmentDetails
          key={id}
          id={id}
          workspace={data.workspace}
          archived
          canReview={data.user.role === 'admin'}
          onEdit={() => undefined}
          onUpdated={() => refresh()}
          onDeleted={() => undefined}
          onRestored={() => {
            refresh();
            close();
          }}
        />
      </URLDrivenModal>
    );
  if (modal === 'edit' && id)
    return (
      <URLDrivenModal title={t('edit')} onClose={close} drawer>
        <EditEquipment
          id={id}
          catalog={equipmentCatalogIndex(equipmentCatalog)}
          onSaved={savedRecord}
          onCancel={() => replace('equipment', id)}
        />
      </URLDrivenModal>
    );
  if (modal === 'profile')
    return (
      <URLDrivenModal title={t('profileTitle')} subtitle={t('profileSubtitle')} onClose={close}>
        <ProfileForm
          user={data.user}
          onSaved={afterSave}
          onCancel={close}
          onChangePassword={() => replace('password')}
        />
      </URLDrivenModal>
    );
  if (modal === 'password')
    return (
      <URLDrivenModal
        title={t('passwordSection')}
        subtitle={t('passwordSectionHint')}
        onClose={close}
      >
        <div className="modal-body">
          <PasswordForm onDone={close} />
        </div>
      </URLDrivenModal>
    );
  if (modal === 'scan')
    return (
      <URLDrivenModal title={t('scannerTitle')} subtitle={t('scannerSubtitle')} onClose={close}>
        <QRScanner
          onFound={(id, archived) => {
            if (archived)
              updateQuery({
                view: 'archive',
                modal: 'archive-equipment',
                id,
                q: null,
                status: null,
                created: null,
                organizationId: null,
                page: null,
                sort: null,
              });
            else replace('equipment', id);
          }}
        />
      </URLDrivenModal>
    );
  if (modal === 'export')
    return (
      <URLDrivenModal title={t('exportTitle')} subtitle={t('exportSubtitle')} onClose={close}>
        <ExportForm onDone={close} onCancel={close} />
      </URLDrivenModal>
    );
  if (modal === 'worker' && data.user.role === 'admin')
    return (
      <URLDrivenModal title={t('newWorker')} subtitle={t('workerSubtitle')} onClose={close}>
        <WorkerForm onSaved={afterSave} onCancel={close} />
      </URLDrivenModal>
    );
  if (modal === 'worker-password' && id && data.user.role === 'admin') {
    const user = data.workers.find((worker) => worker.id === id);
    if (user && user.role === 'worker')
      return (
        <URLDrivenModal
          title={t('workerPasswordTitle')}
          subtitle={t('workerPasswordHint')}
          onClose={close}
        >
          <WorkerPasswordForm user={user} onSaved={afterSave} onCancel={close} />
        </URLDrivenModal>
      );
  }
  if (modal === 'worker-status' && id && data.user.role === 'admin') {
    const user = data.workers.find((u) => u.id === id);
    if (user)
      return (
        <URLDrivenModal title={t('workerStatusTitle')} onClose={close}>
          <WorkerStatus user={user} onSaved={afterSave} onCancel={close} />
        </URLDrivenModal>
      );
  }
  if (modal === 'worker-delete' && id && data.user.role === 'admin') {
    const user = data.workers.find((worker) => worker.id === id);
    if (user)
      return (
        <URLDrivenModal title={t('deleteWorkerTitle')} onClose={close}>
          <DeleteWorker
            user={user}
            onSaved={() => {
              toast(t('workerDeleted'));
              afterSave();
            }}
            onCancel={close}
          />
        </URLDrivenModal>
      );
  }
  if (modal === 'organization' && id) {
    const org = data.organizations.find((o) => o.id === id);
    if (org)
      return (
        <URLDrivenModal
          title={t('editOrganization')}
          subtitle={t('editOrganizationHint')}
          onClose={close}
        >
          <EditOrganization
            key={org.id}
            organization={org}
            onSaved={() => {
              // A move affects every linked device and the per-district
              // aggregates. Clear old entries even for unmounted views.
              void mutate(
                (key) =>
                  typeof key === 'string' &&
                  (key.startsWith('/api/equipment?') ||
                    key.startsWith('/api/equipment/') ||
                    key.startsWith('/api/admin/statistics?')),
                undefined,
                { revalidate: true },
              );
              toast(t('updated'));
              afterSave();
            }}
            onCancel={close}
          />
        </URLDrivenModal>
      );
  }
  if (modal === 'notifications')
    return (
      <URLDrivenModal title={t('notifications')} onClose={close}>
        <div className="modal-body">
          <div className="notification-summary">
            <CheckCircle2 size={23} />
            <div>
              <strong>
                {data.summary.ready} {t('readyHint')}
              </strong>
              {(data.summary.unrepaired ?? 0) > 0 && (
                <strong className="notification-unrepaired">
                  {data.summary.unrepaired} {t('unrepairedCountHint')}
                </strong>
              )}
              <p>{t('notificationHint')}</p>
            </div>
          </div>
          <p className="notification-window">{t('activityWindowHint')}</p>
          <ActivityList
            logs={data.activity.slice(0, 6)}
            onOpen={(id) => replace('equipment', id)}
          />
        </div>
      </URLDrivenModal>
    );
  if (modal === 'help')
    return (
      <URLDrivenModal title={t('helpTitle')} onClose={close}>
        <div className="modal-body">
          <div className="help-steps">
            {[PackagePlus, Wrench, PackageCheck].map((Icon, i) => (
              <div className="help-step" key={i}>
                <span>
                  <Icon size={19} />
                </span>
                <div>
                  <h3>{t(`help${i + 1}Title`)}</h3>
                  <p>{t(`help${i + 1}`)}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
        <div className="modal-footer">
          <Button onClick={close}>
            {t('understood')}
            <ArrowRight size={15} />
          </Button>
        </div>
      </URLDrivenModal>
    );
  return (
    <URLDrivenModal title={t('noResults')} onClose={close}>
      <div className="modal-body">
        <Button variant="secondary" onClick={close}>
          {t('close')}
        </Button>
      </div>
    </URLDrivenModal>
  );
}
