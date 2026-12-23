import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { apiJson } from '../api';
import { EquipmentRow } from '../components/EquipmentRow';
import { theme, STATUS_STYLES } from '../theme';
import {
  EQUIPMENT_STATUSES,
  STATUS_LABELS,
  type Equipment,
  type EquipmentPage,
  type EquipmentStatus,
} from '../types';

const PAGE_SIZE = 20;

interface OrgFilter {
  id: string;
  name: string;
}

/**
 * Qurilmalar tab: debounced search, status filter chips, organization
 * filter from the Tashkilotlar tab, paginated infinite list and
 * pull-to-refresh — the mobile twin of the web equipment table.
 */
export function EquipmentList({
  initialStatus,
  initialOrganization,
  refreshKey,
  onOpen,
  onQr,
  onClearOrganization,
}: {
  initialStatus: EquipmentStatus | null;
  initialOrganization: OrgFilter | null;
  refreshKey: number;
  onOpen: (item: Equipment) => void;
  onQr: () => void;
  onClearOrganization: () => void;
}) {
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [status, setStatus] = useState<EquipmentStatus | null>(initialStatus);
  const [items, setItems] = useState<Equipment[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const requestRef = useRef(0);

  useEffect(() => {
    setStatus(initialStatus);
  }, [initialStatus]);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search.trim()), 280);
    return () => clearTimeout(timer);
  }, [search]);

  const buildQuery = useCallback(
    (pageToLoad: number) => {
      const params = new URLSearchParams();
      params.set('page', String(pageToLoad));
      params.set('limit', String(PAGE_SIZE));
      params.set('sort', 'newest');
      if (debouncedSearch) params.set('search', debouncedSearch);
      if (status) params.set('status', status);
      if (initialOrganization) params.set('organizationId', initialOrganization.id);
      return params.toString();
    },
    [debouncedSearch, status, initialOrganization],
  );

  const loadFirst = useCallback(async () => {
    const requestId = ++requestRef.current;
    setLoading(true);
    setError('');
    try {
      const result = await apiJson<EquipmentPage>(`/api/equipment?${buildQuery(1)}`);
      if (requestRef.current !== requestId) return;
      setItems(result.items);
      setTotal(result.total);
      setPage(result.page);
    } catch (cause) {
      if (requestRef.current === requestId) {
        setError(cause instanceof Error ? cause.message : 'Yuklab bo‘lmadi.');
      }
    } finally {
      if (requestRef.current === requestId) setLoading(false);
    }
  }, [buildQuery]);

  useEffect(() => {
    void loadFirst();
  }, [loadFirst, refreshKey]);

  const loadMore = async () => {
    if (loadingMore || loading || items.length >= total) return;
    setLoadingMore(true);
    try {
      const result = await apiJson<EquipmentPage>(`/api/equipment?${buildQuery(page + 1)}`);
      setItems((current) => [...current, ...result.items]);
      setPage(result.page);
      setTotal(result.total);
    } catch {
      /* Keep the loaded rows; scrolling again retries. */
    } finally {
      setLoadingMore(false);
    }
  };

  const refresh = async () => {
    setRefreshing(true);
    await loadFirst();
    setRefreshing(false);
  };

  return (
    <View style={styles.root}>
      <View style={styles.header}>
        <View style={styles.searchRow}>
          <TextInput
            style={styles.search}
            value={search}
            onChangeText={setSearch}
            placeholder="Qurilma, mijoz yoki buyurtma…"
            placeholderTextColor="#849278"
            autoCapitalize="none"
            autoCorrect={false}
            returnKeyType="search"
          />
          <Pressable accessibilityRole="button" style={styles.qrButton} onPress={onQr}>
            <Text style={styles.qrButtonText}>QR</Text>
          </Pressable>
        </View>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.chips}
        >
          <StatusChip
            label="Hammasi"
            active={status === null}
            onPress={() => setStatus(null)}
          />
          {EQUIPMENT_STATUSES.map((value) => (
            <StatusChip
              key={value}
              label={STATUS_LABELS[value]}
              active={status === value}
              colors={STATUS_STYLES[value]}
              onPress={() => setStatus(value)}
            />
          ))}
        </ScrollView>
        {initialOrganization && (
          <Pressable
            accessibilityRole="button"
            style={styles.orgChip}
            onPress={onClearOrganization}
          >
            <Text style={styles.orgChipText}>{initialOrganization.name} ✕</Text>
          </Pressable>
        )}
      </View>

      {!!error && items.length === 0 ? (
        <View style={styles.center}>
          <Text style={styles.errorText}>{error}</Text>
          <Pressable accessibilityRole="button" style={styles.retry} onPress={() => void loadFirst()}>
            <Text style={styles.retryText}>Qayta urinish</Text>
          </Pressable>
        </View>
      ) : (
        <FlatList
          data={items}
          keyExtractor={(item) => item.id}
          renderItem={({ item }) => <EquipmentRow item={item} onPress={onOpen} />}
          onEndReached={() => void loadMore()}
          onEndReachedThreshold={0.4}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} />}
          ListFooterComponent={
            loadingMore ? (
              <ActivityIndicator style={styles.footer} color={theme.colors.label} />
            ) : null
          }
          ListEmptyComponent={
            loading ? (
              <ActivityIndicator style={styles.footer} color={theme.colors.label} />
            ) : (
              <Text style={styles.empty}>Hech narsa topilmadi.</Text>
            )
          }
          contentContainerStyle={items.length === 0 ? styles.emptyWrap : undefined}
        />
      )}
    </View>
  );
}

function StatusChip({
  label,
  active,
  colors,
  onPress,
}: {
  label: string;
  active: boolean;
  colors?: { bg: string; fg: string };
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={[
        styles.chip,
        active && colors ? { backgroundColor: colors.bg, borderColor: colors.fg } : null,
        active && !colors ? styles.chipActive : null,
      ]}
    >
      <Text
        style={[
          styles.chipText,
          active && colors ? { color: colors.fg, fontWeight: '700' } : null,
          active && !colors ? styles.chipTextActive : null,
        ]}
      >
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#fff' },
  header: {
    paddingHorizontal: theme.spacing.screenPadding,
    paddingTop: 10,
    paddingBottom: 10,
    gap: 10,
    backgroundColor: '#fff',
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border,
  },
  searchRow: { flexDirection: 'row', gap: 8 },
  search: {
    flex: 1,
    minHeight: 44,
    borderWidth: 1,
    borderColor: theme.colors.fieldBorder,
    borderRadius: theme.radii.input,
    backgroundColor: '#fff',
    paddingHorizontal: 12,
    fontSize: 15,
    color: theme.colors.fieldText,
  },
  qrButton: {
    minWidth: 48,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: theme.radii.input,
    backgroundColor: theme.colors.primaryButton,
  },
  qrButtonText: { color: '#fff', fontWeight: '700', fontSize: 13 },
  chips: { flexDirection: 'row', gap: 7, paddingVertical: 2 },
  chip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: '#fff',
  },
  chipActive: { backgroundColor: theme.colors.primaryButton, borderColor: theme.colors.primaryButton },
  chipText: { fontSize: 13, color: theme.colors.muted },
  chipTextActive: { color: '#fff', fontWeight: '700' },
  orgChip: {
    alignSelf: 'flex-start',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: '#eef3e4',
  },
  orgChipText: { fontSize: 12.5, fontWeight: '600', color: '#4a5e40' },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12, padding: 24 },
  errorText: { fontSize: 14, color: theme.colors.error, textAlign: 'center' },
  retry: {
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: theme.radii.button,
    backgroundColor: theme.colors.primaryButton,
  },
  retryText: { color: '#fff', fontSize: 14, fontWeight: '600' },
  empty: { fontSize: 14, color: theme.colors.muted, textAlign: 'center' },
  emptyWrap: { flexGrow: 1, justifyContent: 'center', padding: 24 },
  footer: { paddingVertical: 18 },
});
