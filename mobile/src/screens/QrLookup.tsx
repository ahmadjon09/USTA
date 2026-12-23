import React, { useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { apiJson } from '../api';
import { theme } from '../theme';

/**
 * QR / buyurtma kodi bo‘yicha qidiruv: kodni terib qurilmani topish va
 * tafsilotini ochish. (Kamera orqali skanerlash kamera ruxsatisiz ham
 * ishlaydigan qo‘l kiritish varianti — kod QR yorlig‘idan ham o‘qiladi.)
 */
export function QrLookup({ onFound }: { onFound: (id: string) => void }) {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit() {
    const value = code.trim();
    if (!value || busy) return;
    setBusy(true);
    setError('');
    try {
      const resolved = await apiJson<{ id: string }>(
        `/api/qr/resolve?code=${encodeURIComponent(value)}`,
      );
      onFound(resolved.id);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Topilmadi.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={styles.root}>
      <Text style={styles.label}>QR kod yoki buyurtma raqami</Text>
      <TextInput
        style={styles.input}
        value={code}
        onChangeText={setCode}
        placeholder="Kod"
        placeholderTextColor="#849278"
        autoCapitalize="none"
        autoCorrect={false}
        returnKeyType="search"
        onSubmitEditing={() => void submit()}
      />
      {!!error && (
        <View style={styles.errorBox}>
          <Text style={styles.errorText}>{error}</Text>
        </View>
      )}
      <Pressable
        accessibilityRole="button"
        style={[styles.button, busy && styles.buttonDisabled]}
        disabled={busy}
        onPress={() => void submit()}
      >
        {busy ? (
          <ActivityIndicator color="#fff" size="small" />
        ) : (
          <Text style={styles.buttonText}>Qidirish</Text>
        )}
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#fff', padding: theme.spacing.screenPadding },
  label: { fontSize: theme.sizes.labelFontSize, fontWeight: '500', color: theme.colors.label, marginBottom: 7 },
  input: {
    minHeight: 50,
    borderWidth: 1,
    borderColor: theme.colors.fieldBorder,
    borderRadius: theme.radii.input,
    backgroundColor: '#fff',
    paddingHorizontal: 12,
    fontSize: 16,
    color: theme.colors.fieldText,
  },
  errorBox: { marginTop: 14, padding: 12, borderWidth: 1, borderColor: '#eed6cc', borderRadius: 6, backgroundColor: '#fcf4ee' },
  errorText: { fontSize: 14, color: '#8b6d5b' },
  button: {
    marginTop: 16,
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: theme.radii.button,
    backgroundColor: theme.colors.primaryButton,
  },
  buttonDisabled: { opacity: 0.6 },
  buttonText: { color: '#fff', fontSize: 14.5, fontWeight: '600' },
});
