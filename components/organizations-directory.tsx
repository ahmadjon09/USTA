'use client';

import { useMemo, useState } from 'react';
import { ArrowUpRight, Building2, ChevronLeft, ChevronRight, Pencil, Search } from 'lucide-react';
import { useI18n } from '@/components/providers';
import { Organization } from '@/lib/types';
import { toCyrillic } from '@/lib/i18n';
import { Button, EmptyState, Select, Input } from '@/components/ui/primitives';

const PAGE_SIZE = 12;
type SortKey = 'name' | 'devices';

export function OrganizationsDirectory({
  organizations,
  districtNames,
  onEdit,
  onViewEquipment,
}: {
  organizations: Organization[];
  districtNames: Map<string, string>;
  onEdit: (id: string) => void;
  onViewEquipment: (id: string) => void;
}) {
  const { t, locale } = useI18n();
  const [query, setQuery] = useState('');
  const [district, setDistrict] = useState('all');
  const [sort, setSort] = useState<SortKey>('name');
  const [page, setPage] = useState(1);

  const districtOptions = useMemo(() => {
    const ids = new Set(organizations.map((o) => o.districtId).filter(Boolean) as string[]);
    return [...ids]
      .map((id) => ({ id, name: districtNames.get(id) ?? id }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [organizations, districtNames]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = organizations.filter((org) => {
      if (district === 'none' && org.districtId) return false;
      if (district !== 'all' && district !== 'none' && org.districtId !== district) return false;
      if (q && !org.name.toLowerCase().includes(q)) return false;
      return true;
    });
    return list.sort((a, b) =>
      sort === 'devices'
        ? b.equipmentCount - a.equipmentCount || a.name.localeCompare(b.name)
        : a.name.localeCompare(b.name),
    );
  }, [organizations, query, district, sort]);

  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount);
  const start = (currentPage - 1) * PAGE_SIZE;
  const pageItems = filtered.slice(start, start + PAGE_SIZE);
  const filtersActive = query.trim() !== '' || district !== 'all' || sort !== 'name';

  const update =
    <T,>(setter: (value: T) => void) =>
    (value: T) => {
      setter(value);
      setPage(1);
    };

  const resetFilters = () => {
    setQuery('');
    setDistrict('all');
    setSort('name');
    setPage(1);
  };

  const pageNumbers = Array.from({ length: pageCount }, (_, i) => i + 1).filter(
    (n) => n === 1 || n === pageCount || Math.abs(n - currentPage) <= 1,
  );

  return (
    <section className="org-directory">
      <div className="org-toolbar">
        <label className="org-search">
          <Search size={15} aria-hidden="true" />
          <Input
            type="search"
            value={query}
            placeholder={t('orgSearch')}
            aria-label={t('orgSearch')}
            onChange={(e) => update(setQuery)(e.target.value)}
          />
        </label>
        <Select
          aria-label={t('filterDistrict')}
          value={district}
          onChange={(e) => update(setDistrict)(e.target.value)}
        >
          <option value="all">{t('allDistricts')}</option>
          <option value="none">{t('statsNoDistrict')}</option>
          {districtOptions.map((d) => (
            <option key={d.id} value={d.id}>
              {locale === 'cyrl' ? toCyrillic(d.name) : d.name}
            </option>
          ))}
        </Select>
        <Select
          aria-label={t('sortBy')}
          value={sort}
          onChange={(e) => update(setSort)(e.target.value as SortKey)}
        >
          <option value="name">{t('sortName')}</option>
          <option value="devices">{t('sortDevices')}</option>
        </Select>
        {filtersActive && (
          <button type="button" className="org-reset" onClick={resetFilters}>
            {t('resetFilters')}
          </button>
        )}
      </div>

      {filtered.length === 0 ? (
        <EmptyState
          title={t('noMatchingOrganizations')}
          description={t('resetFilters')}
          action={
            <Button variant="secondary" onClick={resetFilters}>
              {t('resetFilters')}
            </Button>
          }
        />
      ) : (
        <div className="card-grid">
          {pageItems.map((org, i) => {
            const globalIndex = start + i;
            const districtName = org.districtId ? districtNames.get(org.districtId) : undefined;
            const districtLabel =
              districtName && locale === 'cyrl' ? toCyrillic(districtName) : districtName;
            return (
              <article key={org.id} className="panel org-card">
                <div className="org-card-top">
                  <span className={`company-icon company-color-${globalIndex % 4}`}>
                    <Building2 size={23} strokeWidth={1.4} />
                  </span>
                  <button
                    type="button"
                    className="icon-button"
                    onClick={() => onEdit(org.id)}
                    aria-label={t('editOrganization') + ': ' + org.name}
                  >
                    <Pencil size={14} />
                  </button>
                </div>
                <h3>{org.name}</h3>
                <p>
                  {districtLabel && `${districtLabel} · `}
                  {org.equipmentCount} {t('devices')}
                </p>
                <div className="org-card-bottom">
                  <button type="button" onClick={() => onViewEquipment(org.id)}>
                    {t('viewEquipment')}
                    <ArrowUpRight size={14} />
                  </button>
                  <span className="org-number">{String(globalIndex + 1).padStart(2, '0')}</span>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {filtered.length > PAGE_SIZE && (
        <nav className="org-pagination" aria-label={t('organizations')}>
          <span className="org-range">
            {t('pageRange')
              .replace('{from}', String(start + 1))
              .replace('{to}', String(Math.min(start + PAGE_SIZE, filtered.length)))
              .replace('{total}', String(filtered.length))}
          </span>
          <div className="org-pages">
            <button
              type="button"
              className="icon-button"
              onClick={() => setPage(currentPage - 1)}
              disabled={currentPage <= 1}
              aria-label={t('previousPage')}
            >
              <ChevronLeft size={16} />
            </button>
            {pageNumbers.map((n, idx) => (
              <span key={n} className="org-page-group">
                {idx > 0 && n - pageNumbers[idx - 1] > 1 && <span className="org-gap">…</span>}
                <button
                  type="button"
                  className={`org-page ${n === currentPage ? 'is-current' : ''}`}
                  aria-current={n === currentPage ? 'page' : undefined}
                  onClick={() => setPage(n)}
                >
                  {n}
                </button>
              </span>
            ))}
            <button
              type="button"
              className="icon-button"
              onClick={() => setPage(currentPage + 1)}
              disabled={currentPage >= pageCount}
              aria-label={t('nextPage')}
            >
              <ChevronRight size={16} />
            </button>
          </div>
        </nav>
      )}
    </section>
  );
}
