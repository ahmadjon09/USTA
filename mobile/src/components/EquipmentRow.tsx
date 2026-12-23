import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { theme, STATUS_STYLES } from '../theme';
import { STATUS_LABELS, type Equipment } from '../types';

/** One equipment row for lists/overview: name, order, status, meta line. */
export function EquipmentRow({
  item,
  onPress,
}: {
  item: Equipment;
  onPress: (item: Equipment) => void;
}) {
  const style = STATUS_STYLES[item.status];
  const created = new Date(item.createdAt);
  const pad = (value: number) => String(value).padStart(2, '0');
  const date = `${pad(created.getDate())}.${pad(created.getMonth() + 1)}.${created.getFullYear()}`;
  return (
    <Pressable
      accessibilityRole="button"
      onPress={() => onPress(item)}
      style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
    >
      <View style={styles.main}>
        <Text style={styles.name} numberOfLines={1}>
          {item.name}
        </Text>
        <Text style={styles.meta} numberOfLines={1}>
          № {item.orderNumber} · {item.phone}
          {item.organizationName ? ` · ${item.organizationName}` : ''}
        </Text>
      </View>
      <View style={styles.side}>
        <View style={[styles.badge, { backgroundColor: style.bg }]}>
          <Text style={[styles.badgeText, { color: style.fg }]}>{STATUS_LABELS[item.status]}</Text>
        </View>
        <Text style={styles.date}>{date}</Text>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: theme.spacing.screenPadding,
    paddingVertical: 12,
    backgroundColor: '#fff',
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border,
  },
  rowPressed: { opacity: 0.7 },
  main: { flex: 1, gap: 3 },
  name: { fontSize: 15, fontWeight: '600', color: theme.colors.ink },
  meta: { fontSize: 12.5, color: theme.colors.muted },
  side: { alignItems: 'flex-end', gap: 4 },
  badge: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999 },
  badgeText: { fontSize: 11, fontWeight: '600' },
  date: { fontSize: 11.5, color: theme.colors.muted },
});
