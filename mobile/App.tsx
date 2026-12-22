import React, { useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { apiJson, login } from './src/api';
import { IntakeForm, type District } from './src/components/IntakeForm';
import { theme } from './src/theme';

interface BootstrapResponse {
  organizationDirectory?: { districts?: District[] };
}

/**
 * Ustaxona mobile intake. After login (same phone/password + session cookie
 * as web) it loads the district directory once from `/api/bootstrap` and
 * shows the intake form — the mobile twin of the web modal.
 */
export default function App() {
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [districts, setDistricts] = useState<District[] | null>(null);

  async function signIn() {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await login(phone.trim(), password);
      const bootstrap = await apiJson<BootstrapResponse>('/api/bootstrap');
      setDistricts(bootstrap.organizationDirectory?.districts ?? []);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Kirish muvaffaqiyatsiz.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={styles.root}>
      <StatusBar style="dark" />
      {districts ? (
        <KeyboardAvoidingView
          style={styles.flex}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <View style={styles.header}>
            <Text style={styles.brand}>Ustaxona</Text>
            <Text style={styles.headerTitle}>Yangi qurilma</Text>
            <Text style={styles.headerSubtitle}>
              Ma’lumotlarni kiriting. Buyurtma raqami va QR kod avtomatik yaratiladi.
            </Text>
          </View>
          <IntakeForm districts={districts} />
        </KeyboardAvoidingView>
      ) : (
        <KeyboardAvoidingView
          style={styles.loginWrap}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <Text style={styles.brand}>Ustaxona</Text>
          <Text style={styles.loginTitle}>Tizimga kirish</Text>
          <Text style={styles.loginSubtitle}>Telefon raqami va parolingizni kiriting.</Text>
          <View style={styles.field}>
            <Text style={styles.label}>Telefon raqami</Text>
            <TextInput
              style={styles.input}
              value={phone}
              onChangeText={setPhone}
              placeholder="+998 __ ___ __ __"
              keyboardType="phone-pad"
              autoCapitalize="none"
              autoCorrect={false}
            />
          </View>
          <View style={styles.field}>
            <Text style={styles.label}>Parol</Text>
            <TextInput
              style={styles.input}
              value={password}
              onChangeText={setPassword}
              placeholder="Parol"
              secureTextEntry
              autoCapitalize="none"
            />
          </View>
          {!!error && (
            <View style={styles.errorBox}>
              <Text style={styles.errorText}>{error}</Text>
            </View>
          )}
          <Pressable
            style={[styles.signInButton, busy && styles.signInButtonDisabled]}
            onPress={() => void signIn()}
            disabled={busy}
          >
            {busy ? (
              <ActivityIndicator color="#fff" size="small" />
            ) : (
              <Text style={styles.signInText}>Kirish</Text>
            )}
          </Pressable>
        </KeyboardAvoidingView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: theme.colors.bg },
  flex: { flex: 1 },
  header: { paddingHorizontal: theme.spacing.screenPadding, paddingTop: 24, paddingBottom: 4, backgroundColor: '#fff' },
  brand: { fontSize: 24, fontWeight: '800', letterSpacing: -1, color: theme.colors.ink },
  headerTitle: { marginTop: 14, fontSize: 20, fontWeight: '600', letterSpacing: -0.6, color: '#304e23' },
  headerSubtitle: { marginTop: 6, fontSize: 13, lineHeight: 19, color: '#748669' },
  loginWrap: { flex: 1, justifyContent: 'center', paddingHorizontal: 26, backgroundColor: '#fff' },
  loginTitle: { marginTop: 26, fontSize: 27, fontWeight: '700', letterSpacing: -1, color: '#627c4f' },
  loginSubtitle: { marginTop: 8, marginBottom: 22, fontSize: 14, color: '#6a7866' },
  field: { gap: 7, marginBottom: 16 },
  label: { fontSize: 12, fontWeight: '500', color: theme.colors.label },
  input: {
    minHeight: 46,
    borderWidth: 1,
    borderColor: theme.colors.fieldBorder,
    borderRadius: theme.radii.input,
    backgroundColor: '#fff',
    paddingHorizontal: 12,
    fontSize: 16,
    color: theme.colors.fieldText,
  },
  errorBox: { padding: 12, borderWidth: 1, borderColor: '#eed6cc', borderRadius: 6, backgroundColor: '#fcf4ee' },
  errorText: { fontSize: 14, color: '#8b6d5b', lineHeight: 22 },
  signInButton: {
    marginTop: 8,
    height: 46,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 7,
    backgroundColor: theme.colors.primaryButton,
  },
  signInButtonDisabled: { opacity: 0.6 },
  signInText: { color: '#fff', fontSize: 14, fontWeight: '600' },
});
