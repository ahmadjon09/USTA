'use client';
import { useEffect, useRef, useState } from 'react';
import useSWR, { preload, useSWRConfig } from 'swr';
import { useLocationParams, updateQuery } from '@/lib/client/navigation';
import { isActivationKey } from '@/lib/keyboard';
import {
  Search,
  SlidersHorizontal,
  Download,
  ChevronLeft,
  ChevronRight,
  MoreHorizontal,
  ArrowUpDown,
  Plus,
  X,
  LoaderCircle,
  Printer,
  CalendarDays,
  Building2,
  Archive,
  Sparkles,
} from 'lucide-react';
import type { Equipment, EquipmentPage, Summary, Workspace } from '@/lib/types';
import { api, errorMessage, fetcher } from '@/lib/client/api';
import { printBrowserLabelSheet } from '@/lib/client/print';
import { useI18n, useImageViewer, useToast, usePreferences, useRefresh } from './providers';
import { useDistrictName, useOrganizationDirectory } from './organization-directory-provider';
import { Button, DeviceArtwork, EmptyState, StatusBadge, Input, Table } from './ui/primitives';
import { formatPhone } from '@/lib/utils';
import { isAiPending } from '@/lib/ai-fields';
const setQuery = updateQuery;

/** SWR key for one equipment list page; pure so prefetch/tests share it. */
export function equipmentPageKey(params: {
  page: number;
  limit: number;
  sort: string;
  q?: string;
  status?: string;
  created?: string;
  organizationId?: string;
  archived?: boolean;
}) {
  const query = new URLSearchParams({
    page: String(params.page),
    limit: String(params.limit),
    sort: params.sort,
  });
  if (params.q) query.set('search', params.q);
  if (params.status) query.set('status', params.status);
  if (params.created) query.set('created', params.created);
  if (params.organizationId) query.set('organizationId', params.organizationId);
  if (params.archived) query.set('archived', 'true');
  return '/api/equipment?' + query.toString();
}

export function EquipmentTable({
  initialPage,
  summary,
  workspace,
  refreshKey,
  onOpen,
  onAdd,
  onExport,
  full = false,
  archived = false,
}: {
  initialPage: EquipmentPage;
  summary: Summary;
  workspace?: Workspace;
  refreshKey: number;
  onOpen: (id: string) => void;
  onAdd: () => void;
  onExport: () => void;
  full?: boolean;
  archived?: boolean;
}) {
  const { t, date, time } = useI18n();
  const toast = useToast();
  const { preferences } = usePreferences();
  const { refresh } = useRefresh();
  const viewImage = useImageViewer();
  const params = useLocationParams();
  const q = params.get('q') ?? '',
    status = params.get('status') ?? '',
    page = Number(params.get('page') ?? 1),
    sort = params.get('sort') ?? 'newest',
    created = params.get('created') ?? '',
    organizationId = params.get('organizationId') ?? '';
  const { saved: organizations } = useOrganizationDirectory();
  const organization = organizations.get(organizationId);
  const districtName = useDistrictName(organization?.districtId);
  const [search, setSearch] = useState(q),
    [showSort, setShowSort] = useState(false),
    // Label-print selection. Records (not just ids) are kept so devices can
    // be picked across several pages and printed without extra requests.
    [selected, setSelected] = useState<Map<string, Equipment>>(new Map()),
    [printing, setPrinting] = useState(false),
    [archiving, setArchiving] = useState(false),
    [confirmArchive, setConfirmArchive] = useState(false),
    [archiveError, setArchiveError] = useState('');
  useEffect(() => setSearch(q), [q]);
  useEffect(() => {
    if (search === q) return;
    const timeout = setTimeout(() => setQuery({ q: search || null, page: null }), 280);
    return () => clearTimeout(timeout);
  }, [search, q]);
  const isDefaultPage =
    !archived && !q && !status && !created && !organizationId && page === 1 && sort === 'newest';
  const filtered = !!(q || status || created || organizationId);
  const equipmentKey = equipmentPageKey({
    page,
    limit: preferences.pageSize,
    sort,
    q,
    status,
    created,
    organizationId,
    archived,
  });
  const { mutate: globalMutate } = useSWRConfig();
  const {
    data,
    error: fetchError,
    isValidating,
    mutate,
  } = useSWR<EquipmentPage>(equipmentKey, {
    // The first page arrives inside the bootstrap payload: render it
    // immediately instead of requesting it again on first paint. Later
    // visits to an already-seen page/filter come from the SWR cache as-is;
    // refreshes happen through refreshKey after mutations, not on mount.
    fallbackData: isDefaultPage ? initialPage : undefined,
    keepPreviousData: !organizationId && !archived,
    revalidateIfStale: false,
  });
  // Boshlang‘ich sahifa fallbackData da: filtr bekor qilinib shu sahifaga qaytilganda SWR
  // yangilamaydi (kesh yo‘q, fallback “yangi” hisoblanadi). Shu holatda qayta so‘rov qilinadi.
  // Birinchi render bootstrap ma’lumotidan, qo‘shimcha so‘rovsiz.
  const mountedKey = useRef(equipmentKey);
  useEffect(() => {
    if (mountedKey.current === equipmentKey) return;
    mountedKey.current = equipmentKey;
    if (isDefaultPage) void mutate();
  }, [equipmentKey, isDefaultPage, mutate]);
  const result =
      data ??
      (archived || organizationId
        ? { items: [], total: 0, page, pageSize: preferences.pageSize }
        : initialPage),
    loading = isValidating,
    error = fetchError ? errorMessage(fetchError) : '';
  // Mutations elsewhere (add/edit/status) bump refreshKey via the parent's
  // bootstrap refresh; revalidate the visible page when that happens.
  const seenRefresh = useRef(refreshKey);
  useEffect(() => {
    if (seenRefresh.current === refreshKey) return;
    seenRefresh.current = refreshKey;
    // A mutation happened elsewhere: the visible page revalidates below,
    // and every other cached page is dropped so revisiting it refetches
    // instead of serving the pre-mutation copy (revalidateIfStale is off).
    void globalMutate(
      (key) => typeof key === 'string' && key.startsWith('/api/equipment?') && key !== equipmentKey,
      undefined,
      { revalidate: false },
    );
    mutate();
  }, [refreshKey, mutate, globalMutate, equipmentKey]);
  const toggleSelected = (record: Equipment, checked: boolean) =>
    setSelected((prev) => {
      const next = new Map(prev);
      if (checked) next.set(record.id, record);
      else next.delete(record.id);
      return next;
    });
  const pageAllSelected = result.items.length > 0 && result.items.every((e) => selected.has(e.id));
  const pageSomeSelected = result.items.some((e) => selected.has(e.id));
  const togglePage = (checked: boolean) =>
    setSelected((prev) => {
      const next = new Map(prev);
      for (const e of result.items) {
        if (checked) next.set(e.id, e);
        else next.delete(e.id);
      }
      return next;
    });
  const printLabels = async () => {
    if (!selected.size || printing || archiving) return;
    setPrinting(true);
    try {
      await printBrowserLabelSheet(
        [...selected.values()].map((e) => ({
          orderNumber: e.orderNumber,
          shortId: e.shortId,
          name: e.name,
          ownerName: e.ownerName,
          phone: formatPhone(e.phone),
          publicUrl: window.location.origin + '/q/' + e.publicToken,
        })),
        {
          workspaceName: workspace?.name,
          logoUrl: workspace?.logoUrl,
        },
      );
    } catch (err) {
      toast(errorMessage(err), true);
    } finally {
      setPrinting(false);
    }
  };
  const archiveSelected = async () => {
    if (!selected.size || archiving || printing || archived) return;
    const records = [...selected.values()];
    setArchiving(true);
    setArchiveError('');
    try {
      // Reuse the same guarded archive operation as the details drawer. The
      // selection can span pages, so each record carries its own version.
      const results = await Promise.allSettled(
        records.map((record) =>
          api<Equipment>('/api/equipment/' + record.id, {
            method: 'PATCH',
            body: JSON.stringify({ version: record.version, archived: true }),
          }),
        ),
      );
      const archivedIds: string[] = [];
      const failures: unknown[] = [];
      results.forEach((result, index) => {
        if (result.status === 'fulfilled') archivedIds.push(records[index].id);
        else failures.push(result.reason);
      });
      if (archivedIds.length) {
        const archived = new Set(archivedIds);
        setSelected((current) => {
          const next = new Map(current);
          for (const id of archived) next.delete(id);
          return next;
        });
      }
      // A partial failure must not leave the operational list stale: refresh
      // even when only some of the parallel writes succeeded.
      await refresh();
      if (failures.length) {
        const message = errorMessage(failures[0]);
        setArchiveError(message);
        toast(message, true);
        return;
      }
      setConfirmArchive(false);
      toast(t('selectedDevicesArchived'));
    } catch (caught) {
      const message = errorMessage(caught);
      setArchiveError(message);
      toast(message, true);
    } finally {
      setArchiving(false);
    }
  };
  const tabs = [
    { key: '', label: 'all', count: summary.total },
    { key: 'repairing', label: 'inRepair', count: summary.repairing },
    { key: 'ready', label: 'ready', count: summary.ready },
    { key: 'unrepaired', label: 'unrepaired', count: summary.unrepaired },
    { key: 'returned', label: 'returned', count: summary.returned },
  ];
  const dateFilters = [
    { key: '', label: 'allDates' },
    { key: 'today', label: 'addedToday' },
    { key: 'yesterday', label: 'addedYesterday' },
    { key: 'thisMonth', label: 'addedThisMonth' },
  ];
  const pageSize = result.pageSize || preferences.pageSize;
  const pages = Math.max(1, Math.ceil(result.total / pageSize));
  // Navigation stays clickable while a background validation runs (the
  // previous page stays on screen); only a first load with nothing to show
  // blocks. Intent (hover/focus) warms the target page in the SWR cache,
  // so the click itself usually needs no network at all.
  const navDisabled = loading && !data;
  const warmPage = (target: number) => {
    if (target < 1 || target > pages || target === page) return;
    preload(
      equipmentPageKey({
        page: target,
        limit: pageSize,
        sort,
        q,
        status,
        created,
        organizationId,
        archived,
      }),
      fetcher,
    );
  };
  return (
    <section className="panel equipment-panel">
      <div className="equipment-title-row">
        <div className="section-title-with-count">
          <h2>{t(archived ? 'archivedEquipment' : full ? 'allDevices' : 'recentEquipment')}</h2>
          <span className="count-badge">{result.total}</span>
        </div>
        {!archived && (
          <Button variant="secondary" onClick={onExport}>
            <Download size={15} />
            <span>{t('export')}</span>
          </Button>
        )}
      </div>
      {selected.size > 0 && (
        <div className="label-select-bar" role="status">
          <span>
            {selected.size} {t('selectedDevices')}
          </span>
          <div className="label-select-actions">
            {!archived && (
              <Button
                variant="secondary"
                onClick={() => {
                  setArchiveError('');
                  setConfirmArchive(true);
                }}
                disabled={printing || archiving}
              >
                <Archive size={15} />
                {t('archiveSelected')}
              </Button>
            )}
            <Button onClick={printLabels} loading={printing} disabled={archiving}>
              <Printer size={15} />
              {t('printLabels')}
            </Button>
            <Button
              variant="secondary"
              onClick={() => {
                setSelected(new Map());
                setConfirmArchive(false);
                setArchiveError('');
              }}
              disabled={printing || archiving}
            >
              {t('clearSelection')}
            </Button>
          </div>
          {archiveError && !confirmArchive && (
            <p className="form-error" role="alert">
              {archiveError}
            </p>
          )}
          {confirmArchive && !archived && (
            <div
              className="delete-confirmation archive-confirmation bulk-archive-confirmation"
              role="alert"
            >
              <div>
                <strong>{t('archiveSelectedTitle')}</strong>
                <p>{t('archiveSelectedHint')}</p>
              </div>
              {archiveError && <p className="form-error">{archiveError}</p>}
              <div className="delete-confirmation-actions">
                <Button
                  variant="secondary"
                  onClick={() => {
                    setConfirmArchive(false);
                    setArchiveError('');
                  }}
                  disabled={archiving}
                >
                  {t('cancel')}
                </Button>
                <Button onClick={archiveSelected} loading={archiving}>
                  <Archive size={14} />
                  {t('archive')}
                </Button>
              </div>
            </div>
          )}
        </div>
      )}
      {organizationId && (
        <div className="organization-filter">
          <Button
            variant="secondary"
            aria-label={t('clearOrganizationFilter')}
            onClick={() => setQuery({ organizationId: null, page: null })}
          >
            <Building2 size={14} />
            <span>
              {organization?.name ?? t('organization')}
              {districtName && ` · ${districtName}`}
            </span>
            <X size={14} />
          </Button>
        </div>
      )}
      <div className="table-toolbar">
        {!archived && (
          <div className="status-tabs" aria-label={t('status')}>
            {tabs.map((tab) => (
              <button
                key={tab.key}
                className={status === tab.key ? 'active' : ''}
                onClick={() => setQuery({ status: tab.key || null, page: null })}
              >
                {t(tab.label)}
                <span>{tab.count}</span>
              </button>
            ))}
          </div>
        )}
        <div className="table-tools">
          <div className="search-input">
            <Search size={16} />
            <Input
              aria-label={t('search')}
              placeholder={t('searchEquipment')}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            {search && (
              <button
                onClick={() => {
                  setSearch('');
                  setQuery({ q: null, page: null });
                }}
                aria-label={t('clearFilters')}
              >
                <X size={13} />
              </button>
            )}
          </div>
          <div className="dropdown-anchor">
            <button
              className={`icon-button sort-button ${sort === 'oldest' || created ? 'selected' : ''}`}
              onClick={() => setShowSort(!showSort)}
              aria-label={t('filters')}
              aria-expanded={showSort}
            >
              <SlidersHorizontal size={17} />
            </button>
            {showSort && (
              <>
                <div className="dropdown-dismiss" onClick={() => setShowSort(false)} />
                <div className="dropdown-menu sort-menu">
                  <span className="dropdown-label">{t('sortOrder')}</span>
                  {['newest', 'oldest'].map((s) => (
                    <button
                      key={s}
                      onClick={() => {
                        setQuery({ sort: s === 'newest' ? null : s, page: null });
                        setShowSort(false);
                      }}
                      className={s === sort ? 'active' : ''}
                    >
                      <ArrowUpDown size={14} />
                      {t(s)}
                    </button>
                  ))}
                  <div className="dropdown-separator" />
                  <span className="dropdown-label">{t('addedDate')}</span>
                  {dateFilters.map((filter) => (
                    <button
                      key={filter.key || 'all-dates'}
                      onClick={() => {
                        setQuery({ created: filter.key || null, page: null });
                        setShowSort(false);
                      }}
                      className={filter.key === created ? 'active' : ''}
                    >
                      <CalendarDays size={14} />
                      {t(filter.label)}
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>
        </div>
      </div>
      {error ? (
        <div className="table-error">
          <p>{error}</p>
          <Button variant="secondary" onClick={() => mutate()}>
            {t('retry')}
          </Button>
        </div>
      ) : (organizationId || archived) && loading && !data ? (
        <div className="loading-panel" role="status">
          <LoaderCircle size={16} className="spin" /> {t('loading')}
        </div>
      ) : result.items.length === 0 ? (
        <EmptyState
          title={t(filtered ? 'noResults' : archived ? 'noArchivedEquipment' : 'noEquipment')}
          description={t(
            filtered ? 'noResultsHint' : archived ? 'noArchivedEquipmentHint' : 'noEquipmentHint',
          )}
          action={
            archived && !filtered ? null : filtered ? (
              <Button
                variant="secondary"
                onClick={() =>
                  setQuery({
                    q: null,
                    status: null,
                    created: null,
                    organizationId: null,
                    page: null,
                  })
                }
              >
                {t('clearFilters')}
              </Button>
            ) : (
              <Button onClick={onAdd}>
                <Plus size={16} />
                {t('addEquipment')}
              </Button>
            )
          }
        />
      ) : (
        <>
          <Table className="equipment-table" loading={loading}>
              <thead>
                <tr>
                  <th className="select-col">
                    <Input
                      type="checkbox"
                      checked={pageAllSelected}
                      ref={(el) => {
                        if (el) el.indeterminate = !pageAllSelected && pageSomeSelected;
                      }}
                      onChange={(e) => togglePage(e.target.checked)}
                      aria-label={t('selectPageDevices')}
                    />
                  </th>
                  <th>{t('order')}</th>
                  <th>{t('device')}</th>
                  <th>{t('client')}</th>
                  <th className="organization-col">{t('organization')}</th>
                  <th>{t('status')}</th>
                  <th className="date-col">{t('acceptedDate')}</th>
                  <th>
                    <span className="sr-only">{t('actions')}</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {result.items.map((e) => (
                  <tr
                    key={e.id}
                    className={selected.has(e.id) ? 'row-selected' : ''}
                    onClick={() => onOpen(e.id)}
                    tabIndex={0}
                    onKeyDown={(event) => {
                      // Enter va Space: klaviatura bilan ochish (tugma kabi).
                      if (isActivationKey(event.key)) {
                        event.preventDefault();
                        onOpen(e.id);
                      }
                    }}
                    aria-label={`${e.name}, ${e.orderNumber}`}
                  >
                    <td className="select-col" onClick={(event) => event.stopPropagation()}>
                      <Input
                        type="checkbox"
                        checked={selected.has(e.id)}
                        onChange={(event) => toggleSelected(e, event.target.checked)}
                        onKeyDown={(event) => event.stopPropagation()}
                        aria-label={`${t('selectDevice')}: ${e.name}`}
                      />
                    </td>
                    <td>
                      <span className="order-number">#{e.orderNumber}</span>
                      <span className="table-secondary mono">{e.shortId}</span>
                    </td>
                    <td>
                      <div className="device-cell">
                        {e.photoUrl ? (
                          <img
                            className="device-thumbnail"
                            src={e.photoUrl}
                            alt=""
                            loading="lazy"
                            decoding="async"
                            title={t('viewPhoto')}
                            onClick={(event) => {
                              event.stopPropagation();
                              viewImage(e.photoUrl!, `${e.name} · #${e.orderNumber}`);
                            }}
                          />
                        ) : (
                          <DeviceArtwork kind={e.kind} />
                        )}
                        <span>
                          <strong>{e.name}</strong>
                          <span className="table-secondary">
                            {e.serialNumber}
                            {isAiPending(e) && (
                              <span
                                className="ml-2 inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-1.5 py-0.5 align-middle text-[10px] font-medium text-amber-700"
                                title={t('aiSuggestion')}
                              >
                                <Sparkles size={10} aria-hidden="true" />
                                {t('aiDraftChip')}
                              </span>
                            )}
                          </span>
                        </span>
                      </div>
                    </td>
                    <td>
                      <span className="client-name">{e.ownerName}</span>
                      <span className="table-secondary">{formatPhone(e.phone)}</span>
                    </td>
                    <td className="organization-col">
                      <span className={e.organizationName ? 'org-tag' : 'muted'}>
                        {e.organizationName || t('notAvailable')}
                      </span>
                    </td>
                    <td>
                      <StatusBadge status={e.status} />
                    </td>
                    <td className="date-col">
                      <span className="date-value">{date(e.createdAt)}</span>
                      <span className="table-secondary">{time(e.createdAt)}</span>
                    </td>
                    <td>
                      <button
                        className="icon-button row-more"
                        onClick={(event) => {
                          event.stopPropagation();
                          onOpen(e.id);
                        }}
                        aria-label={`${t('details')}: ${e.name}`}
                      >
                        <MoreHorizontal size={18} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
          </Table>
          <div className={`mobile-equipment-list ${loading ? 'is-loading' : ''}`}>
            {result.items.map((e) => (
              <button key={e.id} onClick={() => onOpen(e.id)} className="mobile-equipment-item">
                <DeviceArtwork kind={e.kind} />
                <span className="mobile-device-main">
                  <strong>
                    {e.name}
                    {isAiPending(e) && (
                      <span
                        className="ml-2 inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-1.5 py-0.5 align-middle text-[10px] font-medium text-amber-700"
                        title={t('aiSuggestion')}
                      >
                        <Sparkles size={10} aria-hidden="true" />
                        {t('aiDraftChip')}
                      </span>
                    )}
                  </strong>
                  <span>{e.ownerName}</span>
                  <small>
                    #{e.orderNumber} · {date(e.createdAt)}
                  </small>
                </span>
                <StatusBadge status={e.status} />
              </button>
            ))}
          </div>
        </>
      )}
      <div className="table-pagination">
        <span>
          {loading ? <LoaderCircle size={14} className="spin" /> : null}
          <span>
            {result.total
              ? `${(page - 1) * pageSize + 1} ${t('of')} ${Math.min(page * pageSize, result.total)} ${t('upTo')}`
              : '0'}{' '}
            <span className="pagination-separator">/</span> {result.total} {t('devices')}
          </span>
        </span>
        <div>
          <button
            className="pagination-arrow"
            disabled={page <= 1 || navDisabled}
            aria-label={t('previous')}
            onClick={() => setQuery({ page: page === 2 ? null : String(page - 1) })}
            onPointerEnter={() => warmPage(page - 1)}
            onFocus={() => warmPage(page - 1)}
          >
            <ChevronLeft size={16} />
          </button>
          {Array.from({ length: Math.min(pages, 5) }, (_, i) => {
            let p = i + 1;
            if (pages > 5 && page > 3) p = Math.min(pages - 4, page - 2) + i;
            return (
              <button
                key={p}
                className={`pagination-page ${page === p ? 'active' : ''}`}
                disabled={navDisabled}
                onClick={() => setQuery({ page: p === 1 ? null : String(p) })}
                onPointerEnter={() => warmPage(p)}
                onFocus={() => warmPage(p)}
              >
                {p}
              </button>
            );
          })}
          <button
            className="pagination-arrow"
            disabled={page >= pages || navDisabled}
            aria-label={t('next')}
            onClick={() => setQuery({ page: String(page + 1) })}
            onPointerEnter={() => warmPage(page + 1)}
            onFocus={() => warmPage(page + 1)}
          >
            <ChevronRight size={16} />
          </button>
        </div>
      </div>
    </section>
  );
}
