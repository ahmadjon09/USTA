import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { apiJson } from '../api';
import { theme } from '../theme';
import type { SparePart, User, Workspace } from '../types';

/**
 * Sozlamalar tab — the mobile twin of the web settings view: profile,
 * password, workspace (admins: handover photo + voice assistant toggles),
 * spare parts and the team list. Everything works with no AI model present;
 * the voice toggle only controls whether the form shows the mic button.
 */
export function Settings({
  user,
  workspace,
  workers: initialWorkers,
  onUserUpdated,
  onWorkspaceUpdated,
  onLogout,
}: {
  user: User;
  workspace: Workspace;
  workers: User[];
  onUserUpdated: (user: User) => void;
  onWorkspaceUpdated: (workspace: Workspace) => void;
  onLogout: () => void | Promise<void>;
}) {
  const isAdmin = user.role === 'admin';

  // Profile
  const [fullName, setFullName] = useState(user.fullName);
  const [phone, setPhone] = useState(user.phone);
  const [profileBusy, setProfileBusy] = useState(false);
  const [profileNote, setProfileNote] = useState('');
  const [profileError, setProfileError] = useState('');

  // Password
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [passwordBusy, setPasswordBusy] = useState(false);
  const [passwordNote, setPasswordNote] = useState('');
  const [passwordError, setPasswordError] = useState('');

  // Workspace (admin)
  const [wsName, setWsName] = useState(workspace.name);
  const [wsCity, setWsCity] = useState(workspace.city);
  const [requireHandoverPhoto, setRequireHandoverPhoto] = useState(workspace.requireHandoverPhoto);
  const [voiceAssistantEnabled, setVoiceAssistantEnabled] = useState(workspace.voiceAssistantEnabled);
  const [wsBusy, setWsBusy] = useState(false);
  const [wsNote, setWsNote] = useState('');
  const [wsError, setWsError] = useState('');

  // Spare parts
  const [spareParts, setSpareParts] = useState<SparePart[]>([]);
  const [partDraft, setPartDraft] = useState('');
  const [partsError, setPartsError] = useState('');

  // Workers (admin)
  const [workers, setWorkers] = useState<User[]>(initialWorkers);
  const [workerName, setWorkerName] = useState('');
  const [workerPhone, setWorkerPhone] = useState('');
  const [workerPassword, setWorkerPassword] = useState('');
  const [workerRole, setWorkerRole] = useState<'worker' | 'admin'>('worker');
  const [workerBusy, setWorkerBusy] = useState(false);
  const [workerError, setWorkerError] = useState('');

  const loadSpareParts = useCallback(async () => {
    try {
      setSpareParts(await apiJson<SparePart[]>('/api/spare-parts'));
    } catch {
      /* Section stays empty; saving elsewhere is unaffected. */
    }
  }, []);

  const loadWorkers = useCallback(async () => {
    if (!isAdmin) return;
    try {
      setWorkers(await apiJson<User[]>('/api/workers'));
    } catch {
      /* Keep bootstrap data. */
    }
  }, [isAdmin]);

  useEffect(() => {
    void loadSpareParts();
    void loadWorkers();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function saveProfile() {
    if (profileBusy) return;
    setProfileBusy(true);
    setProfileNote('');
    setProfileError('');
    try {
      const updated = await apiJson<User>('/api/me', {
        method: 'PATCH',
        body: JSON.stringify({ fullName: fullName.trim(), phone: phone.trim() }),
      });
      onUserUpdated(updated);
      setProfileNote('Saqlandi.');
    } catch (cause) {
      setProfileError(cause instanceof Error ? cause.message : 'Saqlab bo‘lmadi.');
    } finally {
      setProfileBusy(false);
    }
  }

  async function savePassword() {
    if (passwordBusy) return;
    setPasswordBusy(true);
    setPasswordNote('');
    setPasswordError('');
    try {
      await apiJson('/api/me/password', {
        method: 'POST',
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      setCurrentPassword('');
      setNewPassword('');
      setPasswordNote('Parol yangilandi.');
    } catch (cause) {
      setPasswordError(cause instanceof Error ? cause.message : 'Yangilab bo‘lmadi.');
    } finally {
      setPasswordBusy(false);
    }
  }

  async function saveWorkspace() {
    if (wsBusy) return;
    setWsBusy(true);
    setWsNote('');
    setWsError('');
    try {
      const updated = await apiJson<Workspace>('/api/settings', {
        method: 'PATCH',
        body: JSON.stringify({
          name: wsName.trim(),
          city: wsCity.trim(),
          requireHandoverPhoto,
          voiceAssistantEnabled,
        }),
      });
      onWorkspaceUpdated(updated);
      setWsNote('Saqlandi.');
    } catch (cause) {
      setWsError(cause instanceof Error ? cause.message : 'Saqlab bo‘lmadi.');
    } finally {
      setWsBusy(false);
    }
  }

  async function addSparePart() {
    const name = partDraft.trim();
    if (!name) return;
    setPartsError('');
    try {
      await apiJson('/api/spare-parts', {
        method: 'POST',
        body: JSON.stringify({ names: [name] }),
      });
      setPartDraft('');
      await loadSpareParts();
    } catch (cause) {
      setPartsError(cause instanceof Error ? cause.message : 'Qo‘shib bo‘lmadi.');
    }
  }

  async function deleteSparePart(part: SparePart) {
    try {
      await apiJson(`/api/spare-parts/${part.id}`, { method: 'DELETE' });
      await loadSpareParts();
    } catch (cause) {
      setPartsError(cause instanceof Error ? cause.message : 'O‘chirib bo‘lmadi.');
    }
  }

  async function addWorker() {
    if (workerBusy) return;
    setWorkerBusy(true);
    setWorkerError('');
    try {
      await apiJson('/api/workers', {
        method: 'POST',
        body: JSON.stringify({
          fullName: workerName.trim(),
          phone: workerPhone.trim(),
          password: workerPassword,
          role: workerRole,
        }),
      });
      setWorkerName('');
      setWorkerPhone('');
      setWorkerPassword('');
      await loadWorkers();
    } catch (cause) {
      setWorkerError(cause instanceof Error ? cause.message : 'Qo‘shib bo‘lmadi.');
    } finally {
      setWorkerBusy(false);
    }
  }

  async function toggleWorkerActive(worker: User) {
    try {
      await apiJson(`/api/workers/${worker.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ active: !worker.active }),
      });
      await loadWorkers();
    } catch (cause) {
      setWorkerError(cause instanceof Error ? cause.message : 'Yangilab bo‘lmadi.');
    }
  }

  function confirmDeleteWorker(worker: User) {
    Alert.alert('O‘chirish', `${worker.fullName} o‘chiriladi. Davom etasizmi?`, [
      { text: 'Bekor qilish', style: 'cancel' },
      {
        text: 'O‘chirish',
        style: 'destructive',
        onPress: () => void deleteWorker(worker),
      },
    ]);
  }

  async function deleteWorker(worker: User) {
    try {
      await apiJson(`/api/workers/${worker.id}`, { method: 'DELETE' });
      await loadWorkers();
    } catch (cause) {
      setWorkerError(cause instanceof Error ? cause.message : 'O‘chirib bo‘lmadi.');
    }
  }

  return (
    <ScrollView style={styles.root} contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
      <SectionTitle title="Profil" />
      <Field label="Ism familiya" value={fullName} onChangeText={setFullName} />
      <Field label="Telefon" value={phone} onChangeText={setPhone} keyboardType="phone-pad" />
      <Note error={profileError} note={profileNote} />
      <SaveButton busy={profileBusy} label="Saqlash" onPress={() => void saveProfile()} />

      <SectionTitle title="Xavfsizlik" />
      <Field label="Joriy parol" value={currentPassword} onChangeText={setCurrentPassword} secure />
      <Field label="Yangi parol" value={newPassword} onChangeText={setNewPassword} secure />
      <Note error={passwordError} note={passwordNote} />
      <SaveButton busy={passwordBusy} label="Parolni yangilash" onPress={() => void savePassword()} />

      {isAdmin && (
        <>
          <SectionTitle title="Servis markazi" />
          <Field label="Nomi" value={wsName} onChangeText={setWsName} />
          <Field label="Shahar" value={wsCity} onChangeText={setWsCity} />
          <ToggleRow
            title="Topshirishda rasm majburiy"
            value={requireHandoverPhoto}
            onChange={setRequireHandoverPhoto}
          />
          <ToggleRow
            title="Ovozli yordamchi"
            value={voiceAssistantEnabled}
            onChange={setVoiceAssistantEnabled}
          />
          <Note error={wsError} note={wsNote} />
          <SaveButton busy={wsBusy} label="Saqlash" onPress={() => void saveWorkspace()} />
        </>
      )}

      <SectionTitle title="Ehtiyot qismlar" />
      {spareParts.length > 0 ? (
        <View style={styles.chips}>
          {spareParts.map((part) => (
            <View key={part.id} style={styles.chip}>
              <Text style={styles.chipText}>{part.name}</Text>
              {isAdmin && (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`${part.name} ni o‘chirish`}
                  onPress={() => void deleteSparePart(part)}
                >
                  <Text style={styles.chipDelete}>×</Text>
                </Pressable>
              )}
            </View>
          ))}
        </View>
      ) : (
        <Text style={styles.empty}>Hozircha bo‘sh.</Text>
      )}
      <View style={styles.inlineRow}>
        <TextInput
          style={[styles.input, styles.inlineInput]}
          value={partDraft}
          onChangeText={setPartDraft}
          placeholder="Yangi ehtiyot qism"
          placeholderTextColor="#849278"
          autoCapitalize="none"
          onSubmitEditing={() => void addSparePart()}
        />
        <Pressable accessibilityRole="button" style={styles.inlineButton} onPress={() => void addSparePart()}>
          <Text style={styles.inlineButtonText}>Qo‘shish</Text>
        </Pressable>
      </View>
      {!!partsError && <Text style={styles.errorText}>{partsError}</Text>}

      {isAdmin && (
        <>
          <SectionTitle title="Jamoa" />
          {workers.map((worker) => (
            <View key={worker.id} style={styles.workerRow}>
              <View style={styles.workerMain}>
                <Text style={styles.workerName} numberOfLines={1}>
                  {worker.fullName}
                </Text>
                <Text style={styles.workerMeta} numberOfLines={1}>
                  {worker.phone} · {worker.role === 'admin' ? 'Administrator' : 'Ishchi'}
                  {worker.active ? '' : ' · Faol emas'}
                </Text>
              </View>
              <Pressable
                accessibilityRole="button"
                style={styles.smallButton}
                onPress={() => void toggleWorkerActive(worker)}
              >
                <Text style={styles.smallButtonText}>{worker.active ? 'Faolsizlantirish' : 'Faollashtirish'}</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                style={styles.smallButtonDanger}
                onPress={() => confirmDeleteWorker(worker)}
              >
                <Text style={styles.smallButtonDangerText}>O‘chirish</Text>
              </Pressable>
            </View>
          ))}
          <Field label="Ism familiya" value={workerName} onChangeText={setWorkerName} />
          <Field label="Telefon" value={workerPhone} onChangeText={setWorkerPhone} keyboardType="phone-pad" />
          <Field label="Parol" value={workerPassword} onChangeText={setWorkerPassword} secure />
          <Text style={styles.label}>Rol</Text>
          <View style={styles.roleRow}>
            <RoleChip label="Ishchi" active={workerRole === 'worker'} onPress={() => setWorkerRole('worker')} />
            <RoleChip label="Administrator" active={workerRole === 'admin'} onPress={() => setWorkerRole('admin')} />
          </View>
          {!!workerError && <Text style={styles.errorText}>{workerError}</Text>}
          <SaveButton busy={workerBusy} label="Xodim qo‘shish" onPress={() => void addWorker()} />
        </>
      )}

      <Pressable
        accessibilityRole="button"
        style={styles.logoutButton}
        onPress={() => void onLogout()}
      >
        <Text style={styles.logoutText}>Chiqish</Text>
      </Pressable>
      <View style={{ height: 32 }} />
    </ScrollView>
  );
}

function SectionTitle({ title }: { title: string }) {
  return <Text style={styles.sectionTitle}>{title}</Text>;
}

function Field({
  label,
  value,
  onChangeText,
  secure,
  keyboardType,
}: {
  label: string;
  value: string;
  onChangeText: (value: string) => void;
  secure?: boolean;
  keyboardType?: 'phone-pad';
}) {
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <TextInput
        style={styles.input}
        value={value}
        onChangeText={onChangeText}
        placeholder={label}
        placeholderTextColor="#849278"
        secureTextEntry={secure}
        keyboardType={keyboardType}
        autoCapitalize="none"
        autoCorrect={false}
      />
    </View>
  );
}

function Note({ error, note }: { error: string; note: string }) {
  if (error) return <Text style={styles.errorText}>{error}</Text>;
  if (note) return <Text style={styles.noteText}>{note}</Text>;
  return null;
}

function SaveButton({
  busy,
  label,
  onPress,
}: {
  busy: boolean;
  label: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      style={[styles.saveButton, busy && styles.saveButtonDisabled]}
      disabled={busy}
      onPress={onPress}
    >
      {busy ? (
        <ActivityIndicator color="#fff" size="small" />
      ) : (
        <Text style={styles.saveText}>{label}</Text>
      )}
    </Pressable>
  );
}

function ToggleRow({
  title,
  value,
  onChange,
}: {
  title: string;
  value: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityState={{ checked: value }}
      style={styles.toggleRow}
      onPress={() => onChange(!value)}
    >
      <Text style={styles.toggleTitle}>{title}</Text>
      <View style={[styles.toggleTrack, value && styles.toggleTrackOn]}>
        <View style={[styles.toggleKnob, value && styles.toggleKnobOn]} />
      </View>
    </Pressable>
  );
}

function RoleChip({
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
      style={[styles.roleChip, active && styles.roleChipActive]}
    >
      <Text style={[styles.roleChipText, active && styles.roleChipTextActive]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#fff' },
  body: { padding: theme.spacing.screenPadding, paddingBottom: 40 },
  sectionTitle: {
    marginTop: 26,
    marginBottom: 12,
    fontSize: 13,
    fontWeight: '600',
    letterSpacing: 0.4,
    textTransform: 'uppercase',
    color: theme.colors.label,
  },
  field: { gap: 7, marginBottom: 14 },
  label: { fontSize: theme.sizes.labelFontSize, fontWeight: '500', color: theme.colors.label },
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
  noteText: { marginBottom: 10, fontSize: 13.5, color: '#3f5c2a' },
  errorText: { marginBottom: 10, fontSize: 13.5, color: theme.colors.error },
  saveButton: {
    minHeight: 46,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: theme.radii.button,
    backgroundColor: theme.colors.primaryButton,
  },
  saveButtonDisabled: { opacity: 0.6 },
  saveText: { color: '#fff', fontSize: 14, fontWeight: '600' },
  toggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 12,
  },
  toggleTitle: { flex: 1, fontSize: 14.5, color: theme.colors.ink },
  toggleTrack: {
    width: 46,
    height: 27,
    borderRadius: 999,
    backgroundColor: '#d9ded2',
    justifyContent: 'center',
    paddingHorizontal: 3,
  },
  toggleTrackOn: { backgroundColor: theme.colors.holdButton },
  toggleKnob: { width: 21, height: 21, borderRadius: 999, backgroundColor: '#fff' },
  toggleKnobOn: { alignSelf: 'flex-end' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 12 },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 5,
    paddingHorizontal: 10,
    borderRadius: 999,
    backgroundColor: '#f5fae9',
    borderWidth: 1,
    borderColor: '#cfe0b8',
  },
  chipText: { fontSize: 13, color: '#445639' },
  chipDelete: { fontSize: 16, fontWeight: '700', color: '#8c2b2b', paddingHorizontal: 2 },
  empty: { fontSize: 13.5, color: theme.colors.muted, marginBottom: 12 },
  inlineRow: { flexDirection: 'row', gap: 7 },
  inlineInput: { flex: 1 },
  inlineButton: {
    justifyContent: 'center',
    paddingHorizontal: 13,
    minHeight: 46,
    borderWidth: 1,
    borderColor: '#dbe7cd',
    borderRadius: theme.radii.input,
    backgroundColor: '#f7fbf1',
  },
  inlineButtonText: { fontSize: 14, fontWeight: '600', color: '#4a5e40' },
  workerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border,
  },
  workerMain: { flex: 1, gap: 2 },
  workerName: { fontSize: 14.5, fontWeight: '600', color: theme.colors.ink },
  workerMeta: { fontSize: 12.5, color: theme.colors.muted },
  smallButton: {
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: theme.radii.button,
    borderWidth: 1,
    borderColor: '#dbe7cd',
    backgroundColor: '#f7fbf1',
  },
  smallButtonText: { fontSize: 12, fontWeight: '600', color: '#4a5e40' },
  smallButtonDanger: {
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: theme.radii.button,
    borderWidth: 1,
    borderColor: '#eed6cc',
    backgroundColor: '#fcf4ee',
  },
  smallButtonDangerText: { fontSize: 12, fontWeight: '600', color: theme.colors.error },
  roleRow: { flexDirection: 'row', gap: 7, marginBottom: 14 },
  roleChip: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: '#fff',
  },
  roleChipActive: { backgroundColor: theme.colors.primaryButton, borderColor: theme.colors.primaryButton },
  roleChipText: { fontSize: 13, color: theme.colors.muted },
  roleChipTextActive: { color: '#fff', fontWeight: '600' },
  logoutButton: {
    marginTop: 30,
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: theme.radii.button,
    borderWidth: 1,
    borderColor: '#eed6cc',
    backgroundColor: '#fcf4ee',
  },
  logoutText: { fontSize: 14.5, fontWeight: '600', color: theme.colors.error },
});
