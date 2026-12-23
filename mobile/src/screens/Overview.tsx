import React from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { EquipmentRow } from '../components/EquipmentRow';
import { theme, STATUS_STYLES } from '../theme';
import type { Equipment, EquipmentStatus, Summary, User, Workspace } from '../types';

/** Home tab: greeting, key counts, quick actions and the latest devices. */
export function Overview({
  user,
  workspace,
  summary,
  recent,
  refreshing,
  onRefresh,
  onOpen,
  onAdd,
  onQr,
  onOpenStatus,
}: {
  user: User;
  workspace: Workspace;
  summary: Summary;
  recent: Equipment[];
  refreshing: boolean;
  onRefresh: () => void;
  onOpen: (item: Equipment) => void;
  onAdd: () => void;
  onQr: () => void;
  onOpenStatus: (status: EquipmentStatus | null) => void;
}) {
  const firstName = user.fullName.trim().split(/\s+/)[0] ?? '';
  const cards: { label: string; value: number; status: EquipmentStatus | null }[] = [
    { label: 'Jami', value: summary.total, status: null },
    { label: 'Ta’mirlanmoqda', value: summary.repairing, status: 'repairing' },
    { label: 'Tayyor', value: summary.ready, status: 'ready' },
    { label: 'Shu oyda', value: summary.thisMonth, status: null },
  ];
  return (
    <ScrollView
      style={styles.root}
      contentContainerStyle={styles.body}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
    >
      <Text style={styles.greeting}>Salom, {firstName}</Text>
      <Text style={styles.workspace}>{workspace.name}</Text>

      <View style={styles.stats}>
        {cards.map((card) => (
          <Pressable
            key={card.label}
            accessibilityRole="button"
            style={styles.statCard}
            onPress={() => onOpenStatus(card.status)}
          >
            <Text style={styles.statValue}>{card.value}</Text>
            <Text style={styles.statLabel}>{card.label}</Text>
          </Pressable>
        ))}
      </View>

      <View style={styles.actions}>
        <Pressable accessibilityRole="button" style={styles.addButton} onPress={onAdd}>
          <Text style={styles.addButtonText}>＋ Qurilma qo‘shish</Text>
        </Pressable>
        <Pressable accessibilityRole="button" style={styles.qrButton} onPress={onQr}>
          <Text style={styles.qrButtonText}>QR kod</Text>
        </Pressable>
      </View>

      <Text style={styles.section}>So‘nggi qurilmalar</Text>
      <View style={styles.recent}>
        {recent.length === 0 ? (
          <Text style={styles.empty}>Hozircha qurilmalar yo‘q.</Text>
        ) : (
          recent.map((item) => (
            <EquipmentRow key={item.id} item={item} onPress={onOpen} />
          ))
        )}
      </View>
      <View style={{ height: 24 }} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: theme.colors.bg },
  body: { paddingTop: 18 },
  greeting: {
    paddingHorizontal: theme.spacing.screenPadding,
    fontSize: 22,
    fontWeight: '700',
    letterSpacing: -0.5,
    color: theme.colors.ink,
  },
  workspace: {
    paddingHorizontal: theme.spacing.screenPadding,
    marginTop: 3,
    fontSize: 13.5,
    color: theme.colors.muted,
  },
  stats: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
    paddingHorizontal: theme.spacing.screenPadding,
    marginTop: 18,
  },
  statCard: {
    width: '48%',
    flexGrow: 1,
    backgroundColor: '#fff',
    borderWidth: 1,
    borderColor: theme.colors.border,
    borderRadius: theme.radii.card,
    padding: 14,
  },
  statValue: { fontSize: 24, fontWeight: '700', color: theme.colors.ink },
  statLabel: { marginTop: 2, fontSize: 12.5, color: theme.colors.muted },
  actions: {
    flexDirection: 'row',
    gap: 10,
    paddingHorizontal: theme.spacing.screenPadding,
    marginTop: 14,
  },
  addButton: {
    flex: 1,
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: theme.radii.button,
    backgroundColor: theme.colors.primaryButton,
  },
  addButtonText: { color: '#fff', fontSize: 14.5, fontWeight: '600' },
  qrButton: {
    minHeight: 48,
    paddingHorizontal: 18,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: theme.radii.button,
    backgroundColor: '#fff',
    borderWidth: 1,
    borderColor: '#dbe7cd',
  },
  qrButtonText: { color: '#4a5e40', fontSize: 14.5, fontWeight: '600' },
  section: {
    paddingHorizontal: theme.spacing.screenPadding,
    marginTop: 24,
    marginBottom: 8,
    fontSize: 13,
    fontWeight: '600',
    letterSpacing: 0.4,
    textTransform: 'uppercase',
    color: theme.colors.label,
  },
  recent: {
    backgroundColor: '#fff',
    borderTopWidth: 1,
    borderBottomWidth: 1,
    borderColor: theme.colors.border,
  },
  empty: {
    paddingHorizontal: theme.spacing.screenPadding,
    paddingVertical: 18,
    fontSize: 14,
    color: theme.colors.muted,
  },
});
