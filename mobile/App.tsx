import React, { useCallback, useState } from 'react';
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
import { ApiError, fetchBootstrap, login, logout as apiLogout } from './src/api';
import { EquipmentForm } from './src/components/EquipmentForm';
import { EquipmentDetail } from './src/screens/EquipmentDetail';
import { EquipmentList } from './src/screens/EquipmentList';
import { Organizations } from './src/screens/Organizations';
import { Overview } from './src/screens/Overview';
import { QrLookup } from './src/screens/QrLookup';
import { Settings } from './src/screens/Settings';
import { theme } from './src/theme';
import type {
  Bootstrap,
  Equipment,
  EquipmentStatus,
  Organization,
  User,
  Workspace,
} from './src/types';

type TabKey = 'overview' | 'equipment' | 'organizations' | 'settings';

type Overlay =
  | { name: 'tabs' }
  | { name: 'detail'; id: string }
  | { name: 'add' }
  | { name: 'edit'; item: Equipment }
  | { name: 'qr' };

const TAB_TITLES: Record<TabKey, string> = {
  overview: 'Umumiy',
  equipment: 'Qurilmalar',
  organizations: 'Tashkilotlar',
  settings: 'Sozlamalar',
};

/**
 * Ustaxona mobile shell: phone login (same session cookie as web), then
 * the full workspace — overview, equipment list/detail, organizations and
 * settings — with a raised centre "+" for intake, mirroring the web
 * MobileTabBar. Everything manual works offline of any AI model; the
 * voice card appears only when the workspace enables it.
 */
export default function App() {
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [loginBusy, setLoginBusy] = useState(false);
  const [loginError, setLoginError] = useState('');
  const [booting, setBooting] = useState(false);
  const [bootstrap, setBootstrap] = useState<Bootstrap | null>(null);
  const [tab, setTab] = useState<TabKey>('overview');
  const [overlay, setOverlay] = useState<Overlay>({ name: 'tabs' });
  const [listStatus, setListStatus] = useState<EquipmentStatus | null>(null);
  const [listOrg, setListOrg] = useState<{ id: string; name: string } | null>(null);
  const [listRefresh, setListRefresh] = useState(0);
  const [overviewRefreshing, setOverviewRefreshing] = useState(false);

  const refreshBootstrap = useCallback(async (showSpinner = false) => {
    if (showSpinner) setOverviewRefreshing(true);
    try {
      setBootstrap(await fetchBootstrap());
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) setBootstrap(null);
    } finally {
      if (showSpinner) setOverviewRefreshing(false);
    }
  }, []);

  const afterMutation = useCallback(() => {
    setListRefresh((value) => value + 1);
    void refreshBootstrap();
  }, [refreshBootstrap]);

  async function signIn() {
    if (loginBusy) return;
    setLoginBusy(true);
    setLoginError('');
    try {
      await login(phone.trim(), password);
      setBooting(true);
      setBootstrap(await fetchBootstrap());
      setTab('overview');
      setOverlay({ name: 'tabs' });
    } catch (cause) {
      setLoginError(cause instanceof Error ? cause.message : 'Kirish muvaffaqiyatsiz.');
    } finally {
      setLoginBusy(false);
      setBooting(false);
    }
  }

  async function signOut() {
    await apiLogout();
    setBootstrap(null);
    setOverlay({ name: 'tabs' });
    setTab('overview');
    setPassword('');
  }

  const openDetail = (item: Equipment) => setOverlay({ name: 'detail', id: item.id });

  const openStatus = (status: EquipmentStatus | null) => {
    setListStatus(status);
    setTab('equipment');
  };

  const selectOrganization = (org: Organization) => {
    setListOrg({ id: org.id, name: org.name });
    setTab('equipment');
  };

  const updateUser = (user: User) =>
    setBootstrap((current) => (current ? { ...current, user } : current));
  const updateWorkspace = (workspace: Workspace) =>
    setBootstrap((current) => (current ? { ...current, workspace } : current));

  if (booting) {
    return (
      <View style={styles.center}>
        <StatusBar style="dark" />
        <ActivityIndicator color={theme.colors.label} />
      </View>
    );
  }

  if (!bootstrap) {
    return (
      <View style={styles.root}>
        <StatusBar style="dark" />
        <KeyboardAvoidingView
          style={styles.loginWrap}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <Text style={styles.brand}>Ustaxona</Text>
          <Text style={styles.loginTitle}>Kirish</Text>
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
              onSubmitEditing={() => void signIn()}
            />
          </View>
          {!!loginError && (
            <View style={styles.errorBox}>
              <Text style={styles.errorText}>{loginError}</Text>
            </View>
          )}
          <Pressable
            style={[styles.signInButton, loginBusy && styles.signInButtonDisabled]}
            onPress={() => void signIn()}
            disabled={loginBusy}
          >
            {loginBusy ? (
              <ActivityIndicator color="#fff" size="small" />
            ) : (
              <Text style={styles.signInText}>Kirish</Text>
            )}
          </Pressable>
        </KeyboardAvoidingView>
      </View>
    );
  }

  const { user, workspace, summary } = bootstrap;
  const districts = bootstrap.organizationDirectory?.districts ?? [];
  const isAdmin = user.role === 'admin';
  const inTabs = overlay.name === 'tabs';

  const overlayTitle =
    overlay.name === 'detail'
      ? 'Qurilma'
      : overlay.name === 'add'
        ? 'Qurilma qo‘shish'
        : overlay.name === 'edit'
          ? 'Tahrirlash'
          : 'QR kod';

  const goBack = () => {
    if (overlay.name === 'edit') setOverlay({ name: 'detail', id: overlay.item.id });
    else setOverlay({ name: 'tabs' });
  };

  return (
    <View style={styles.root}>
      <StatusBar style="dark" />
      <View style={styles.header}>
        {inTabs ? (
          <>
            <Text style={styles.headerWorkspace}>{workspace.name}</Text>
            <Text style={styles.headerTitle}>{TAB_TITLES[tab]}</Text>
          </>
        ) : (
          <View style={styles.headerRow}>
            <Pressable accessibilityRole="button" style={styles.backButton} onPress={goBack}>
              <Text style={styles.backText}>‹</Text>
            </Pressable>
            <Text style={styles.headerTitleInline}>{overlayTitle}</Text>
          </View>
        )}
      </View>

      <View style={styles.flex}>
        {inTabs ? (
          tab === 'overview' ? (
            <Overview
              user={user}
              workspace={workspace}
              summary={summary}
              recent={bootstrap.equipment.items}
              refreshing={overviewRefreshing}
              onRefresh={() => void refreshBootstrap(true)}
              onOpen={openDetail}
              onAdd={() => setOverlay({ name: 'add' })}
              onQr={() => setOverlay({ name: 'qr' })}
              onOpenStatus={openStatus}
            />
          ) : tab === 'equipment' ? (
            <EquipmentList
              initialStatus={listStatus}
              initialOrganization={listOrg}
              refreshKey={listRefresh}
              onOpen={openDetail}
              onQr={() => setOverlay({ name: 'qr' })}
              onClearOrganization={() => setListOrg(null)}
            />
          ) : tab === 'organizations' ? (
            <Organizations districts={districts} isAdmin={isAdmin} onSelect={selectOrganization} />
          ) : (
            <Settings
              user={user}
              workspace={workspace}
              workers={bootstrap.workers}
              onUserUpdated={updateUser}
              onWorkspaceUpdated={updateWorkspace}
              onLogout={signOut}
            />
          )
        ) : overlay.name === 'detail' ? (
          <EquipmentDetail
            id={overlay.id}
            workspace={workspace}
            onEdit={(item) => setOverlay({ name: 'edit', item })}
            onChanged={() => afterMutation()}
            onDeleted={() => {
              afterMutation();
              setTab('equipment');
              setOverlay({ name: 'tabs' });
            }}
          />
        ) : overlay.name === 'add' ? (
          <EquipmentForm
            districts={districts}
            initial={null}
            voiceEnabled={workspace.voiceAssistantEnabled}
            onSaved={(item) => {
              afterMutation();
              setOverlay({ name: 'detail', id: item.id });
            }}
            onCancel={() => setOverlay({ name: 'tabs' })}
          />
        ) : overlay.name === 'edit' ? (
          <EquipmentForm
            districts={districts}
            initial={overlay.item}
            voiceEnabled={workspace.voiceAssistantEnabled}
            onSaved={(item) => {
              afterMutation();
              setOverlay({ name: 'detail', id: item.id });
            }}
            onCancel={() => setOverlay({ name: 'detail', id: overlay.item.id })}
          />
        ) : (
          <QrLookup onFound={(id) => setOverlay({ name: 'detail', id })} />
        )}
      </View>

      {inTabs && (
        <View style={styles.tabBar}>
          <TabButton
            label="Umumiy"
            active={tab === 'overview'}
            onPress={() => setTab('overview')}
          />
          <TabButton
            label="Qurilmalar"
            active={tab === 'equipment'}
            badge={summary.repairing}
            onPress={() => setTab('equipment')}
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Qurilma qo‘shish"
            style={styles.addTab}
            onPress={() => setOverlay({ name: 'add' })}
          >
            <Text style={styles.addTabText}>＋</Text>
          </Pressable>
          <TabButton
            label="Tashkilotlar"
            active={tab === 'organizations'}
            onPress={() => setTab('organizations')}
          />
          <TabButton
            label="Sozlamalar"
            active={tab === 'settings'}
            onPress={() => setTab('settings')}
          />
        </View>
      )}
    </View>
  );
}

function TabButton({
  label,
  active,
  badge,
  onPress,
}: {
  label: string;
  active: boolean;
  badge?: number;
  onPress: () => void;
}) {
  return (
    <Pressable accessibilityRole="button" style={styles.tabButton} onPress={onPress}>
      <Text style={[styles.tabLabel, active && styles.tabLabelActive]} numberOfLines={1}>
        {label}
        {badge !== undefined && badge > 0 ? ` ${badge > 99 ? '99+' : badge}` : ''}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: theme.colors.bg },
  flex: { flex: 1 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.colors.bg },
  header: {
    paddingHorizontal: theme.spacing.screenPadding,
    paddingTop: 26,
    paddingBottom: 10,
    backgroundColor: '#fff',
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border,
  },
  headerWorkspace: { fontSize: 11.5, fontWeight: '600', letterSpacing: 0.6, textTransform: 'uppercase', color: theme.colors.muted },
  headerTitle: { marginTop: 3, fontSize: 20, fontWeight: '700', letterSpacing: -0.5, color: '#304e23' },
  headerRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  backButton: {
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 999,
    backgroundColor: theme.colors.limeLight,
  },
  backText: { fontSize: 24, lineHeight: 26, color: theme.colors.holdButton, fontWeight: '600' },
  headerTitleInline: { fontSize: 18, fontWeight: '700', letterSpacing: -0.4, color: '#304e23' },
  tabBar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 8,
    paddingTop: 8,
    paddingBottom: 14,
    backgroundColor: '#fff',
    borderTopWidth: 1,
    borderTopColor: theme.colors.border,
  },
  tabButton: { flex: 1, alignItems: 'center', paddingVertical: 8 },
  tabLabel: { fontSize: 12, color: theme.colors.muted },
  tabLabelActive: { color: theme.colors.holdButton, fontWeight: '700' },
  addTab: {
    width: 52,
    height: 52,
    marginHorizontal: 4,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: theme.colors.primaryButton,
  },
  addTabText: { color: '#fff', fontSize: 26, lineHeight: 28, fontWeight: '600' },
  loginWrap: { flex: 1, justifyContent: 'center', paddingHorizontal: 26, backgroundColor: '#fff' },
  brand: { fontSize: 24, fontWeight: '800', letterSpacing: -1, color: theme.colors.ink },
  loginTitle: { marginTop: 18, marginBottom: 20, fontSize: 20, fontWeight: '700', letterSpacing: -0.6, color: '#304e23' },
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
  errorBox: { padding: 12, borderWidth: 1, borderColor: '#eed6cc', borderRadius: 6, backgroundColor: '#fcf4ee', marginBottom: 14 },
  errorText: { fontSize: 14, color: '#8b6d5b', lineHeight: 22 },
  signInButton: {
    marginTop: 4,
    height: 48,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 7,
    backgroundColor: theme.colors.primaryButton,
  },
  signInButtonDisabled: { opacity: 0.6 },
  signInText: { color: '#fff', fontSize: 14, fontWeight: '600' },
});
