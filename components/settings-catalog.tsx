'use client';
import { useMemo, useState, type FormEvent } from 'react';
import { Boxes, Plus, ShieldCheck, Trash2, Wrench } from 'lucide-react';
import type { CatalogKind } from '@/lib/types';
import { catalogOfKind, normalizeCatalogName } from '@/lib/catalog';
import { errorMessage } from '@/lib/client/api';
import { useCatalog, useI18n, useToast } from './providers';

/**
 * Settings card for the workspace catalog.
 *
 * The same list powers the intake form: an entry added here is already a chip
 * in the new-device dialog, and an entry typed during intake shows up here.
 * Both directions write through the shared client cache, so the UI updates
 * before the batched server request returns.
 */
export function SettingsCatalog({ canDelete }: { canDelete: boolean }) {
  const { t } = useI18n();
  const toast = useToast();
  const { catalog, remember, forget } = useCatalog();
  const devices = useMemo(() => catalogOfKind(catalog, 'device'), [catalog]);
  const parts = useMemo(() => catalogOfKind(catalog, 'part'), [catalog]);

  const remove = async (id: string) => {
    try {
      await forget(id);
      toast(t('catalogRemoved'));
    } catch (error) {
      toast(errorMessage(error), true);
    }
  };

  return (
    <section
      className="panel settings-panel catalog-panel"
      aria-label={t('catalogTitle')}
      data-testid="catalog-manager"
    >
      <h2>
        <Boxes size={18} />
        {t('catalogTitle')}
      </h2>
      <p className="settings-panel-description">{t('catalogHint')}</p>
      <div className="catalog-columns">
        <CatalogGroup
          kind="device"
          title={t('deviceTypes')}
          icon={<Wrench size={14} />}
          placeholder={t('deviceTypePlaceholder')}
          empty={t('catalogEmptyDevices')}
          addLabel={t('addDeviceType')}
          items={devices}
          canDelete={canDelete}
          onAdd={(name) => remember([{ kind: 'device', name }])}
          onRemove={remove}
        />
        <CatalogGroup
          kind="part"
          title={t('spareParts')}
          icon={<Boxes size={14} />}
          placeholder={t('sparePartPlaceholder')}
          empty={t('catalogEmptyParts')}
          addLabel={t('addSparePart')}
          items={parts}
          canDelete={canDelete}
          onAdd={(name) => remember([{ kind: 'part', name }])}
          onRemove={remove}
        />
      </div>
      {!canDelete && (
        <p className="catalog-note">
          <ShieldCheck size={12} />
          {t('catalogAdminOnly')}
        </p>
      )}
    </section>
  );
}

function CatalogGroup({
  kind,
  title,
  icon,
  placeholder,
  empty,
  addLabel,
  items,
  canDelete,
  onAdd,
  onRemove,
}: {
  kind: CatalogKind;
  title: string;
  icon: React.ReactNode;
  placeholder: string;
  empty: string;
  addLabel: string;
  items: { id: string; name: string; usageCount: number }[];
  canDelete: boolean;
  onAdd: (name: string) => Promise<void> | void;
  onRemove: (id: string) => void;
}) {
  const { t } = useI18n();
  const toast = useToast();
  const [draft, setDraft] = useState('');
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const name = normalizeCatalogName(draft);
    if (name.length < 2) return;
    void onAdd(name);
    setDraft('');
    toast(t('catalogAdded'));
  };
  return (
    <div className="catalog-group" data-catalog-kind={kind}>
      <h3>
        {icon}
        {title}
        <span className="catalog-count">{items.length}</span>
      </h3>
      <form className="catalog-add" onSubmit={submit}>
        <input
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          placeholder={placeholder}
          aria-label={addLabel}
          maxLength={80}
          autoComplete="off"
          enterKeyHint="done"
        />
        <button type="submit" disabled={normalizeCatalogName(draft).length < 2}>
          <Plus size={14} />
          {t('add')}
        </button>
      </form>
      {items.length ? (
        <ul className="catalog-list">
          {items.map((item) => (
            <li key={item.id}>
              <span>{item.name}</span>
              <small>
                {item.usageCount} {t('catalogUsage')}
              </small>
              {canDelete && (
                <button
                  type="button"
                  className="catalog-remove"
                  onClick={() => onRemove(item.id)}
                  aria-label={`${t('catalogDelete')}: ${item.name}`}
                  title={t('catalogDelete')}
                >
                  <Trash2 size={13} />
                </button>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="catalog-empty">{empty}</p>
      )}
    </div>
  );
}
