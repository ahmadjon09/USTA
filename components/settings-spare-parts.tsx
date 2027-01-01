'use client';
import { useMemo, useState, type FormEvent } from 'react';
import { Boxes, Plus, ShieldCheck, Trash2 } from 'lucide-react';
import { normalizeSparePartName, sortSpareParts } from '@/lib/spare-parts';
import { errorMessage } from '@/lib/client/api';
import { useI18n, useSpareParts, useToast } from './providers';
import { Button, Input } from './ui/primitives';

/**
 * Settings card for the spare parts the workshop types itself.
 *
 * The same list feeds the intake form: a part added here is already a
 * suggestion in the new-device dialog, and a part typed during intake shows up
 * here. Both directions write through the shared client cache, so the UI
 * updates before the batched server request returns.
 */
export function SettingsSpareParts({ canDelete }: { canDelete: boolean }) {
  const { t } = useI18n();
  const toast = useToast();
  const { parts, loadFailed, ensureLoaded, remember, forget, update } = useSpareParts();
  const [draft, setDraft] = useState('');

  const sorted = useMemo(() => sortSpareParts(parts), [parts]);
  const name = normalizeSparePartName(draft);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (name.length < 2) return;
    void remember([name]);
    setDraft('');
    toast(t('sparePartAdded'));
  };
  const [editing, setEditing] = useState<string | null>(null);
  const [stockDraft, setStockDraft] = useState('');
  const [priceDraft, setPriceDraft] = useState('');
  const [savingStock, setSavingStock] = useState(false);
  const beginStockEdit = (part: (typeof parts)[number]) => {
    setEditing(part.id);
    setStockDraft(part.stockQuantity == null ? '' : String(part.stockQuantity));
    setPriceDraft(part.price == null ? '' : String(part.price));
  };
  const saveStock = async (id: string) => {
    setSavingStock(true);
    try {
      const stock = stockDraft.trim() === '' ? null : Number(stockDraft);
      const price = priceDraft.trim() === '' ? null : Number(priceDraft);
      if (
        (stock !== null && (!Number.isInteger(stock) || stock < 0)) ||
        (price !== null && (!Number.isInteger(price) || price < 0))
      ) {
        toast(t('invalidStock'), true);
        return;
      }
      // Contextdagi update bitta PATCH qiladi va xato bo‘lsa rollback qiladi.
      await update(id, { stockQuantity: stock, price });
      setEditing(null);
      toast(t('sparePartStockSave'));
    } catch (error) {
      toast(errorMessage(error), true);
    } finally {
      setSavingStock(false);
    }
  };
  const remove = async (id: string) => {
    try {
      await forget(id);
      toast(t('sparePartRemoved'));
    } catch (error) {
      toast(errorMessage(error), true);
    }
  };

  return (
    <section
      className="panel settings-panel spare-parts-panel"
      aria-label={t('sparePartsTitle')}
      data-testid="spare-parts-manager"
    >
      <h2>
        <Boxes size={18} />
        {t('sparePartsTitle')}
      </h2>
      <p className="settings-panel-description">{t('sparePartsHint')}</p>
      <form className="spare-part-add" onSubmit={submit}>
        <Input
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          placeholder={t('sparePartPlaceholder')}
          aria-label={t('addSparePart')}
          maxLength={80}
          autoComplete="off"
          enterKeyHint="done"
        />
        <button type="submit" disabled={name.length < 2}>
          <Plus size={14} />
          {t('add')}
        </button>
      </form>
      {sorted.length ? (
        <ul className="spare-part-list" aria-label={t('sparePartsTitle')}>
          {sorted.map((part) => (
            <li key={part.id}>
              <span>{part.name}</span>
              <small>
                {part.usageCount} {t('sparePartUsage')}
                {part.stockQuantity != null
                  ? ` · ${t('spareStock')}: ${part.stockQuantity}`
                  : ` · ${t('spareNotTracked')}`}
                {part.price != null ? ` · ${part.price.toLocaleString()} ${t('sparePrice')}` : ''}
              </small>
              {canDelete && (
                <button
                  type="button"
                  className="spare-part-remove"
                  onClick={() => (editing === part.id ? setEditing(null) : beginStockEdit(part))}
                  aria-label={t('sparePartStockSave')}
                  title={t('sparePartStockSave')}
                >
                  <Boxes size={13} />
                </button>
              )}
              {canDelete && editing === part.id && (
                <span className="spare-stock-editor">
                  <Input
                    value={stockDraft}
                    onChange={(event) => setStockDraft(event.target.value)}
                    placeholder={t('spareStock')}
                    aria-label={t('spareStock')}
                    inputMode="numeric"
                    enterKeyHint="done"
                  />
                  <Input
                    value={priceDraft}
                    onChange={(event) => setPriceDraft(event.target.value)}
                    placeholder={t('sparePrice')}
                    aria-label={t('sparePrice')}
                    inputMode="numeric"
                    enterKeyHint="done"
                  />
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={savingStock}
                    onClick={() => void saveStock(part.id)}
                  >
                    {t('sparePartStockSave')}
                  </Button>
                </span>
              )}
              {canDelete && (
                <button
                  type="button"
                  className="spare-part-remove"
                  onClick={() => remove(part.id)}
                  aria-label={`${t('sparePartDelete')}: ${part.name}`}
                  title={t('sparePartDelete')}
                >
                  <Trash2 size={13} />
                </button>
              )}
            </li>
          ))}
        </ul>
      ) : loadFailed ? (
        <div className="table-error" role="alert">
          <p>{t('sparePartsLoadError')}</p>
          <Button variant="secondary" onClick={() => void ensureLoaded()}>
            {t('retry')}
          </Button>
        </div>
      ) : (
        <p className="spare-part-empty">{t('sparePartsEmpty')}</p>
      )}
      {!canDelete && (
        <p className="spare-part-note">
          <ShieldCheck size={12} />
          {t('sparePartAdminOnly')}
        </p>
      )}
    </section>
  );
}
