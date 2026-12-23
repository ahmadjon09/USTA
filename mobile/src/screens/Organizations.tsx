import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { apiJson } from '../api';
import { theme } from '../theme';
import type { District, Organization } from '../types';

/**
 * Tashkilotlar tab: search the saved directory, tap one to see its devices,
 * and (admins) fix a name or district inline — the mobile twin of the web
 * organizations view.
 */
export function Organizations({
  districts,
  isAdmin,
  onSelect,
}: {
  districts: District[];
  isAdmin: boolean;
  onSelect: (org: Organization) => void;
}) {
  const [search, setSearch] = useState('');
  const [debounced, setDebounced] = useState('');
  const [items, setItems] = useState<Organization[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editDistrictId, setEditDistrictId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => setDebounced(search.trim()), 280);
    return () => clearTimeout(timer);
  }, [search]);

  const load = useCallback(async () => {
    setError('');
    try {
      const result = await apiJson<Organization[]>(
        `/api/organizations?q=${encodeURIComponent(debounced)}`,
      );
      setItems(result);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Yuklab bo‘lmadi.');
    } finally {
      setLoading(false);
    }
  }, [debounced]);

  useEffect(() => {
    void load();
  }, [load]);

  const refresh = async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  };

  const districtName = (id: string | null | undefined) =>
    districts.find((district) => district.id === id)?.name ?? null;

  function startEdit(org: Organization) {
    setEditingId(org.id);
    setEditName(org.name);
    setEditDistrictId(org.districtId ?? null);
    setError('');
  }

  async function saveEdit() {
    if (!editingId || saving) return;
    setSaving(true);
    setError('');
    try {
      await apiJson(`/api/organizations/${editingId}`, {
        method: 'PATCH',
        body: JSON.stringify({ name: editName.trim(), districtId: editDistrictId }),
      });
      setEditingId(null);
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Saqlab bo‘lmadi.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <View style={styles.root}>
      <View style={styles.header}>
        <TextInput
          style={styles.search}
          value={search}
          onChangeText={setSearch}
          placeholder="Tashkilot qidirish…"
          placeholderTextColor="#849278"
          autoCapitalize="none"
          autoCorrect={false}
          returnKeyType="search"
        />
      </View>
      {!!error && items.length === 0 && <Text style={styles.errorInline}>{error}</Text>}
      <FlatList
        data={items}
        keyExtractor={(item) => item.id}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} />}
        ListEmptyComponent={
          loading ? (
            <ActivityIndicator style={styles.footer} color={theme.colors.label} />
          ) : (
            <Text style={styles.empty}>Hech narsa topilmadi.</Text>
          )
        }
        renderItem={({ item: org }) => (
          <View style={styles.rowWrap}>
            <View style={styles.row}>
              <Pressable
                accessibilityRole="button"
                style={styles.rowMain}
                onPress={() => onSelect(org)}
              >
                <Text style={styles.name} numberOfLines={1}>
                  {org.name}
                </Text>
                <Text style={styles.meta} numberOfLines={1}>
                  {[districtName(org.districtId), `${org.equipmentCount} ta qurilma`]
                    .filter(Boolean)
                    .join(' · ')}
                </Text>
              </Pressable>
              {isAdmin && (
                <Pressable
                  accessibilityRole="button"
                  style={styles.editButton}
                  onPress={() => startEdit(org)}
                >
                  <Text style={styles.editButtonText}>Tahrirlash</Text>
                </Pressable>
              )}
            </View>
            {editingId === org.id && (
              <View style={styles.editor}>
                <TextInput
                  style={styles.input}
                  value={editName}
                  onChangeText={setEditName}
                  placeholder="Tashkilot nomi"
                  placeholderTextColor="#849278"
                  autoCapitalize="none"
                />
                <View style={styles.districtChips}>
                  <DistrictChip
                    label="Tumansiz"
                    active={editDistrictId === null}
                    onPress={() => setEditDistrictId(null)}
                  />
                  {districts.map((district) => (
                    <DistrictChip
                      key={district.id}
                      label={district.name}
                      active={editDistrictId === district.id}
                      onPress={() => setEditDistrictId(district.id)}
                    />
                  ))}
                </View>
                {!!error && <Text style={styles.errorInline}>{error}</Text>}
                <View style={styles.editorActions}>
                  <Pressable
                    accessibilityRole="button"
                    style={styles.cancelButton}
                    onPress={() => setEditingId(null)}
                  >
                    <Text style={styles.cancelText}>Bekor qilish</Text>
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    style={[styles.saveButton, saving && styles.saveButtonDisabled]}
                    disabled={saving}
                    onPress={() => void saveEdit()}
                  >
                    {saving ? (
                      <ActivityIndicator color="#fff" size="small" />
                    ) : (
                      <Text style={styles.saveText}>Saqlash</Text>
                    )}
                  </Pressable>
                </View>
              </View>
            )}
          </View>
        )}
      />
    </View>
  );
}

function DistrictChip({
  label,
  active,
  onPress,
}: {
  label: string;
  active: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={[styles.districtChip, active && styles.districtChipActive]}
    >
      <Text style={[styles.districtChipText, active && styles.districtChipTextActive]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#fff' },
  header: {
    paddingHorizontal: theme.spacing.screenPadding,
    paddingTop: 10,
    paddingBottom: 10,
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border,
  },
  search: {
    minHeight: 44,
    borderWidth: 1,
    borderColor: theme.colors.fieldBorder,
    borderRadius: theme.radii.input,
    paddingHorizontal: 12,
    fontSize: 15,
    color: theme.colors.fieldText,
  },
  rowWrap: { borderBottomWidth: 1, borderBottomColor: theme.colors.border },
  row: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: theme.spacing.screenPadding, paddingVertical: 12, gap: 10 },
  rowMain: { flex: 1, gap: 3 },
  name: { fontSize: 15, fontWeight: '600', color: theme.colors.ink },
  meta: { fontSize: 12.5, color: theme.colors.muted },
  editButton: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: theme.radii.button,
    borderWidth: 1,
    borderColor: '#dbe7cd',
    backgroundColor: '#f7fbf1',
  },
  editButtonText: { fontSize: 13, fontWeight: '600', color: '#4a5e40' },
  editor: {
    paddingHorizontal: theme.spacing.screenPadding,
    paddingBottom: 14,
    gap: 10,
  },
  input: {
    minHeight: 44,
    borderWidth: 1,
    borderColor: theme.colors.fieldBorder,
    borderRadius: theme.radii.input,
    paddingHorizontal: 12,
    fontSize: 15,
    color: theme.colors.fieldText,
    backgroundColor: '#fff',
  },
  districtChips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  districtChip: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: '#fff',
  },
  districtChipActive: { backgroundColor: theme.colors.primaryButton, borderColor: theme.colors.primaryButton },
  districtChipText: { fontSize: 12.5, color: theme.colors.muted },
  districtChipTextActive: { color: '#fff', fontWeight: '600' },
  editorActions: { flexDirection: 'row', gap: 8 },
  cancelButton: {
    flex: 1,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: theme.radii.button,
    borderWidth: 1,
    borderColor: '#e2e7db',
  },
  cancelText: { fontSize: 14, fontWeight: '600', color: '#626f5c' },
  saveButton: {
    flex: 1,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: theme.radii.button,
    backgroundColor: theme.colors.primaryButton,
  },
  saveButtonDisabled: { opacity: 0.6 },
  saveText: { color: '#fff', fontSize: 14, fontWeight: '600' },
  empty: { padding: 24, fontSize: 14, color: theme.colors.muted, textAlign: 'center' },
  footer: { paddingVertical: 18 },
  errorInline: { paddingHorizontal: theme.spacing.screenPadding, paddingVertical: 10, fontSize: 13.5, color: theme.colors.error },
});
