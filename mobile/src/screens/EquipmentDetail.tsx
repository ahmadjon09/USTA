import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { absoluteUrl, API_BASE_URL, apiJson, uploadImage } from '../api';
import { theme, STATUS_STYLES } from '../theme';
import {
  EQUIPMENT_STATUSES,
  STATUS_LABELS,
  type Equipment,
  type EquipmentStatus,
  type Workspace,
} from '../types';

function formatDate(iso: string): string {
  const date = new Date(iso);
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${pad(date.getDate())}.${pad(date.getMonth() + 1)}.${date.getFullYear()} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/**
 * Qurilma tafsiloti: all fields, photos, status change with repair note
 * (plus the receipt photo the server requires for handover), call /
 * customer-page shortcuts, edit and delete. The web detail view’s mobile
 * twin, with call & customer-link actions added.
 */
export function EquipmentDetail({
  id,
  workspace,
  onEdit,
  onChanged,
  onDeleted,
}: {
  id: string;
  workspace: Workspace;
  onEdit: (item: Equipment) => void;
  onChanged: (item: Equipment) => void;
  onDeleted: () => void;
}) {
  const [item, setItem] = useState<Equipment | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [statusDraft, setStatusDraft] = useState<EquipmentStatus>('repairing');
  const [repairNote, setRepairNote] = useState('');
  const [receiptUri, setReceiptUri] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const applyItem = useCallback((next: Equipment) => {
    setItem(next);
    setStatusDraft(next.status);
    setRepairNote(next.repairNote ?? '');
    setReceiptUri(null);
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      applyItem(await apiJson<Equipment>(`/api/equipment/${id}`));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Yuklab bo‘lmadi.');
    } finally {
      setLoading(false);
    }
  }, [id, applyItem]);

  useEffect(() => {
    void load();
  }, [load]);

  const hasReceipt = Boolean(item && (item.receipts.length > 0 || item.receiptId));
  const needsReceipt =
    workspace.requireHandoverPhoto && statusDraft === 'returned' && !hasReceipt && !receiptUri;

  async function pickReceipt() {
    const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!permission.granted) {
      setError('Galereyaga ruxsat berilmadi.');
      return;
    }
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      quality: 0.7,
    });
    if (!result.canceled && result.assets[0]) setReceiptUri(result.assets[0].uri);
  }

  async function saveStatus() {
    if (!item || saving) return;
    if (needsReceipt) {
      setError('Topshirish uchun rasm qo‘shing.');
      return;
    }
    setError('');
    setSaving(true);
    try {
      const body: Record<string, unknown> = {
        version: item.version,
        status: statusDraft,
        repairNote: repairNote.trim() || undefined,
      };
      if (receiptUri) {
        const uploaded = await uploadImage(receiptUri, 'receipt');
        body.receiptId = uploaded.id;
        body.receiptIds = [...item.receipts.map((receipt) => receipt.id), uploaded.id];
      }
      const updated = await apiJson<Equipment>(`/api/equipment/${item.id}`, {
        method: 'PATCH',
        body: JSON.stringify(body),
      });
      applyItem(updated);
      onChanged(updated);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Saqlab bo‘lmadi.');
      void load();
    } finally {
      setSaving(false);
    }
  }

  function confirmDelete() {
    if (!item) return;
    Alert.alert('O‘chirish', 'Bu qurilma o‘chiriladi. Davom etasizmi?', [
      { text: 'Bekor qilish', style: 'cancel' },
      {
        text: 'O‘chirish',
        style: 'destructive',
        onPress: () => void deleteItem(),
      },
    ]);
  }

  async function deleteItem() {
    if (!item) return;
    setError('');
    try {
      await apiJson(`/api/equipment/${item.id}`, { method: 'DELETE' });
      onDeleted();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'O‘chirib bo‘lmadi.');
    }
  }

  if (loading && !item) {
    return (
      <View style={styles.center}>
        <ActivityIndicator color={theme.colors.label} />
      </View>
    );
  }
  if (!item) {
    return (
      <View style={styles.center}>
        <Text style={styles.errorText}>{error || 'Qurilma topilmadi.'}</Text>
        <Pressable accessibilityRole="button" style={styles.retry} onPress={() => void load()}>
          <Text style={styles.retryText}>Qayta urinish</Text>
        </Pressable>
      </View>
    );
  }

  const statusStyle = STATUS_STYLES[item.status];
  const receiptPreview = receiptUri ?? absoluteUrl(item.receipts[0]?.url);

  return (
    <ScrollView style={styles.root} contentContainerStyle={styles.body}>
      <View style={styles.titleRow}>
        <Text style={styles.name}>{item.name}</Text>
        <View style={[styles.badge, { backgroundColor: statusStyle.bg }]}>
          <Text style={[styles.badgeText, { color: statusStyle.fg }]}>
            {STATUS_LABELS[item.status]}
          </Text>
        </View>
      </View>
      <Text style={styles.order}>
        № {item.orderNumber} · {item.shortId}
      </Text>

      {item.photos.length > 0 && (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.gallery}>
          {item.photos.map((photo) => (
            <Image
              key={photo.id}
              accessibilityLabel="Qurilma rasmi"
              source={{ uri: absoluteUrl(photo.url) ?? undefined }}
              style={styles.photo}
              resizeMode="cover"
            />
          ))}
        </ScrollView>
      )}

      <View style={styles.fields}>
        <Row label="Egasi" value={item.ownerName || '—'} />
        <Row label="Telefon" value={item.phone} />
        <Row label="Seriya raqami" value={item.serialNumber} />
        <Row label="Tashkilot" value={item.organizationName || '—'} />
        <Row label="Nosozlik" value={item.issue || '—'} />
        <Row label="Qabul qilgan" value={item.createdByName} />
        <Row label="Qabul qilingan sana" value={formatDate(item.createdAt)} />
        {item.repairedAt && <Row label="Tuzatilgan sana" value={formatDate(item.repairedAt)} />}
        {item.returnedAt && <Row label="Topshirilgan sana" value={formatDate(item.returnedAt)} />}
        {item.repairNote ? <Row label="Izoh" value={item.repairNote} /> : null}
      </View>

      {item.accessories.length > 0 && (
        <View style={styles.chips}>
          {item.accessories.map((accessory) => (
            <View key={accessory} style={styles.chip}>
              <Text style={styles.chipText}>{accessory}</Text>
            </View>
          ))}
        </View>
      )}

      <View style={styles.actions}>
        <Pressable
          accessibilityRole="button"
          style={styles.actionButton}
          onPress={() => void Linking.openURL(`tel:${item.phone.replace(/\s/g, '')}`)}
        >
          <Text style={styles.actionText}>Qo‘ng‘iroq qilish</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          style={styles.actionButton}
          onPress={() => void Linking.openURL(`${API_BASE_URL}/q/${item.publicToken}`)}
        >
          <Text style={styles.actionText}>Mijoz sahifasi</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          style={styles.actionButtonPrimary}
          onPress={() => onEdit(item)}
        >
          <Text style={styles.actionTextPrimary}>Tahrirlash</Text>
        </Pressable>
      </View>

      <Text style={styles.section}>Holat</Text>
      <View style={styles.statusRow}>
        {EQUIPMENT_STATUSES.map((value) => {
          const active = statusDraft === value;
          const colors = STATUS_STYLES[value];
          return (
            <Pressable
              key={value}
              accessibilityRole="button"
              onPress={() => setStatusDraft(value)}
              style={[
                styles.statusChip,
                active && { backgroundColor: colors.bg, borderColor: colors.fg },
              ]}
            >
              <Text
                style={[
                  styles.statusChipText,
                  active && { color: colors.fg, fontWeight: '700' },
                ]}
              >
                {STATUS_LABELS[value]}
              </Text>
            </Pressable>
          );
        })}
      </View>

      <Text style={styles.label}>Izoh</Text>
      <TextInput
        style={styles.input}
        value={repairNote}
        onChangeText={setRepairNote}
        placeholder="Bajarilgan ish yoki sababi"
        placeholderTextColor="#849278"
        multiline
        numberOfLines={3}
      />

      {statusDraft === 'returned' && (
        <View style={styles.receiptBox}>
          <Text style={styles.label}>Topshirish rasmi</Text>
          <Pressable
            accessibilityRole="button"
            style={styles.receiptButton}
            onPress={() => void pickReceipt()}
          >
            {receiptPreview ? (
              <Image
                source={{ uri: receiptPreview }}
                style={styles.receiptImage}
                resizeMode="cover"
                accessibilityLabel="Qabul hujjati rasmi"
              />
            ) : (
              <Text style={styles.receiptButtonText}>Rasm tanlash</Text>
            )}
          </Pressable>
        </View>
      )}

      {!!error && (
        <View style={styles.errorBox}>
          <Text style={styles.errorText}>{error}</Text>
        </View>
      )}

      <Pressable
        accessibilityRole="button"
        style={[styles.saveButton, saving && styles.saveButtonDisabled]}
        disabled={saving}
        onPress={() => void saveStatus()}
      >
        {saving ? (
          <ActivityIndicator color="#fff" size="small" />
        ) : (
          <Text style={styles.saveText}>Holatni saqlash</Text>
        )}
      </Pressable>

      <Pressable accessibilityRole="button" style={styles.deleteButton} onPress={confirmDelete}>
        <Text style={styles.deleteText}>Qurilmani o‘chirish</Text>
      </Pressable>
      <View style={{ height: 32 }} />
    </ScrollView>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.row}>
      <Text style={styles.rowLabel}>{label}</Text>
      <Text style={styles.rowValue}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#fff' },
  body: { padding: theme.spacing.screenPadding, paddingBottom: 40 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12, padding: 24, backgroundColor: '#fff' },
  titleRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  name: { flex: 1, fontSize: 21, fontWeight: '700', letterSpacing: -0.4, color: theme.colors.ink },
  badge: { paddingHorizontal: 9, paddingVertical: 4, borderRadius: 999, marginTop: 2 },
  badgeText: { fontSize: 12, fontWeight: '600' },
  order: { marginTop: 4, fontSize: 13, color: theme.colors.muted },
  gallery: { marginTop: 14 },
  photo: { width: 180, height: 130, borderRadius: theme.radii.input, marginRight: 10 },
  fields: { marginTop: 16, gap: 2 },
  row: { flexDirection: 'row', gap: 12, paddingVertical: 7, borderBottomWidth: 1, borderBottomColor: theme.colors.border },
  rowLabel: { width: 130, fontSize: 13, color: theme.colors.muted },
  rowValue: { flex: 1, fontSize: 14, color: theme.colors.ink },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 12 },
  chip: { paddingVertical: 5, paddingHorizontal: 10, borderRadius: 999, backgroundColor: '#f5fae9', borderWidth: 1, borderColor: '#cfe0b8' },
  chipText: { fontSize: 13, color: '#445639' },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 18 },
  actionButton: {
    paddingHorizontal: 14,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: theme.radii.button,
    borderWidth: 1,
    borderColor: '#dbe7cd',
    backgroundColor: '#f7fbf1',
  },
  actionText: { fontSize: 14, fontWeight: '600', color: '#4a5e40' },
  actionButtonPrimary: {
    paddingHorizontal: 14,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: theme.radii.button,
    backgroundColor: theme.colors.primaryButton,
  },
  actionTextPrimary: { fontSize: 14, fontWeight: '600', color: '#fff' },
  section: { marginTop: 26, marginBottom: 10, fontSize: 13, fontWeight: '600', letterSpacing: 0.4, textTransform: 'uppercase', color: theme.colors.label },
  statusRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 7 },
  statusChip: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: '#fff',
  },
  statusChipText: { fontSize: 13.5, color: theme.colors.muted },
  label: { marginTop: 16, marginBottom: 7, fontSize: theme.sizes.labelFontSize, fontWeight: '500', color: theme.colors.label },
  input: {
    minHeight: 70,
    borderWidth: 1,
    borderColor: theme.colors.fieldBorder,
    borderRadius: theme.radii.input,
    backgroundColor: '#fff',
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 16,
    color: theme.colors.fieldText,
    textAlignVertical: 'top',
  },
  receiptBox: { marginTop: 4 },
  receiptButton: {
    minHeight: 46,
    borderWidth: 1,
    borderColor: theme.colors.fieldBorder,
    borderRadius: theme.radii.input,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    backgroundColor: '#fff',
  },
  receiptButtonText: { fontSize: 14, color: theme.colors.label, paddingVertical: 12 },
  receiptImage: { width: '100%', height: 150 },
  errorBox: { marginTop: 15, padding: 12, borderWidth: 1, borderColor: '#eed6cc', borderRadius: 6, backgroundColor: '#fcf4ee' },
  errorText: { fontSize: 14, color: '#8b6d5b', lineHeight: 22 },
  retry: { paddingHorizontal: 16, paddingVertical: 10, borderRadius: theme.radii.button, backgroundColor: theme.colors.primaryButton },
  retryText: { color: '#fff', fontSize: 14, fontWeight: '600' },
  saveButton: {
    marginTop: 18,
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: theme.radii.button,
    backgroundColor: theme.colors.primaryButton,
  },
  saveButtonDisabled: { opacity: 0.6 },
  saveText: { color: '#fff', fontSize: 14.5, fontWeight: '600' },
  deleteButton: { marginTop: 14, alignItems: 'center', paddingVertical: 10 },
  deleteText: { fontSize: 14, fontWeight: '600', color: theme.colors.error },
});
