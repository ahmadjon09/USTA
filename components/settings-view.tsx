'use client';
import { useEffect, useRef, useState, useId, type FormEvent, type ReactNode } from 'react';
import {
  Building2,
  ShieldCheck,
  Smartphone,
  LogOut,
  Save,
  Download,
  CalendarClock,
  Type,
  SlidersHorizontal,
  CheckCircle2,
  RotateCcw,
  Monitor,
  Clock3,
  Info,
  AlertTriangle,
  ArrowUpRight,
  HardDrive,
  Globe2,
  KeyRound,
  ImagePlus,
  QrCode,
  Unplug,
  Printer,
  Trash2,
} from 'lucide-react';
import {
  DEFAULT_QR_PAGE_SETTINGS,
  type Bootstrap,
  type PublicEquipment,
  type QrPageSettings,
} from '@/lib/types';
import { api, errorMessage } from '@/lib/client/api';
import { uploadImage } from '@/lib/client/images';
import { DATE_FORMATS, PREFERENCES_KEY, type DisplayPreferences } from '@/lib/display-preferences';
import { formatDate } from '@/lib/utils';
import { writeLocal } from '@/lib/client/storage';
import {
  LABEL_ORIENTATION_KEY,
  LABEL_ORIENTATION_OPTIONS,
  LABEL_ROTATION_FIX,
  printLabelTest,
  readLabelOrientation,
  type LabelOrientation,
  type LabelRotationResult,
} from '@/lib/client/print';
import { useLocationParams, updateQuery } from '@/lib/client/navigation';
import { useI18n, useToast, usePreferences } from './providers';
import { Button, Field, Brand, StatusBadge, Select, Input } from './ui/primitives';
import { LanguageSelect } from './ui/language-select';
import { PasswordForm } from './forms/password-form';
import { SettingsSpareParts } from './settings-spare-parts';
import { SettingsVoiceModel } from './settings-voice-model';
import { PublicStatusView } from './public-status-view';
import { installApp } from './pwa';
import styles from './settings-view.module.css';

/**
 * The "Yorliq chop etish sozlamalari" card is hidden from the settings page on
 * request (commented out of the UI). Printing itself is unchanged: labels are
 * still printed from a device, and the stored orientation keeps being applied.
 * Flip this to `true` to show the card again.
 */
const SHOW_LABEL_PRINT_SETTINGS: boolean = false;

function ControlGroup({ label, children }: { label: string; children: ReactNode }) {
  const id = useId();
  return (
    <div className="setting-control" role="group" aria-labelledby={id}>
      <span className="field-label" id={id}>
        {label}
      </span>
      {children}
    </div>
  );
}

const SAMPLE_DATE = '2026-10-22T09:45:30.000Z';
const QR_SAMPLE: Omit<PublicEquipment, 'qrSettings' | 'workspaceName' | 'acceptedBy'> = {
  name: 'Mindray DP-10 UTT apparati',
  orderNumber: '000036',
  shortId: 'NAMUNA',
  status: 'ready',
  breakdownAt: '2026-10-21T07:25:00.000Z',
  createdAt: SAMPLE_DATE,
  repairedAt: '2026-10-23T06:15:00.000Z',
  unrepairedAt: null,
  returnedAt: null,
  // This small illustrative image ships with the static Topics demo assets.
  photoUrl: '/topics/demo/ultrasound.webp',
};

function Toggle({
  checked,
  onChange,
  title,
  hint,
  testId,
}: {
  checked: boolean;
  onChange: () => void;
  title: string;
  hint?: string;
  testId?: string;
}) {
  return (
    <button
      type="button"
      className="setting-toggle"
      role="switch"
      aria-checked={checked}
      aria-label={title}
      onClick={onChange}
      data-testid={testId}
    >
      <span>
        <strong>{title}</strong>
        {hint && <small className="toggle-hint">{hint}</small>}
      </span>
      <span className={`switch ${checked ? 'on' : ''}`} />
    </button>
  );
}

export function SettingsView({
  data,
  onSaved,
  onProfile,
  onLogout,
}: {
  data: Bootstrap;
  onSaved: () => void;
  onProfile: () => void;
  onLogout: () => void;
}) {
  const { t, locale, date, time } = useI18n(),
    toast = useToast();
  const { preferences, updatePreferences, resetPreferences, storageAvailable } = usePreferences();
  const params = useLocationParams();
  const rawTab = params.get('tab') ?? 'appearance';
  const tab = ['appearance', 'workspace', 'security'].includes(rawTab) ? rawTab : 'appearance';
  const [name, setName] = useState(data.workspace.name),
    [city, setCity] = useState(data.workspace.city),
    [requirePhoto, setRequirePhoto] = useState(data.workspace.requireHandoverPhoto),
    [voiceAssistantEnabled, setVoiceAssistantEnabled] = useState(
      data.workspace.voiceAssistantEnabled ?? false,
    ),
    [logoId, setLogoId] = useState<string | null>(data.workspace.logoId ?? null),
    [logoUrl, setLogoUrl] = useState<string | null>(data.workspace.logoUrl ?? null),
    [qrSettings, setQrSettings] = useState(data.workspace.qrSettings ?? DEFAULT_QR_PAGE_SETTINGS),
    [logoUploading, setLogoUploading] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const logoInput = useRef<HTMLInputElement>(null);
  const workspaceFormId = useId();
  const qrTitleId = useId();
  const { showPhoto, showTimeline, showAcceptedBy, theme } =
    data.workspace.qrSettings ?? DEFAULT_QR_PAGE_SETTINGS;
  useEffect(() => {
    setName(data.workspace.name);
    setCity(data.workspace.city);
    setRequirePhoto(data.workspace.requireHandoverPhoto);
    setVoiceAssistantEnabled(data.workspace.voiceAssistantEnabled ?? false);
    setLogoId(data.workspace.logoId ?? null);
    setLogoUrl(data.workspace.logoUrl ?? null);
    setQrSettings({ showPhoto, showTimeline, showAcceptedBy, theme });
  }, [
    data.workspace.name,
    data.workspace.city,
    data.workspace.requireHandoverPhoto,
    data.workspace.voiceAssistantEnabled,
    data.workspace.logoId,
    data.workspace.logoUrl,
    showPhoto,
    showTimeline,
    showAcceptedBy,
    theme,
  ]);
  const [orientation, setOrientation] = useState<LabelOrientation>('horizontal'),
    [calibrating, setCalibrating] = useState(false);
  useEffect(() => setOrientation(readLabelOrientation()), []);
  const save = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api('/api/settings', {
        method: 'PATCH',
        body: JSON.stringify({
          name,
          city,
          requireHandoverPhoto: requirePhoto,
          voiceAssistantEnabled,
          logoId,
          qrSettings,
        }),
      });
      toast(t('updated'));
      onSaved();
    } catch (error) {
      setError(errorMessage(error));
    } finally {
      setBusy(false);
    }
  };
  const saveAppearance = () => {
    const saved = writeLocal(PREFERENCES_KEY, JSON.stringify(preferences));
    toast(t(saved ? 'localSettingsSaved' : 'sessionOnlySaved'));
  };
  const tabs = [
    { key: 'appearance', label: 'appearanceTab', Icon: SlidersHorizontal },
    { key: 'workspace', label: 'workspaceTab', Icon: Building2 },
    { key: 'security', label: 'securityTab', Icon: ShieldCheck },
  ];
  return (
    <div
      className={`settings-page ${styles.page}`}
      data-testid="settings-page"
      data-style-version="2"
    >
      <div className="settings-tabs" role="tablist" aria-label={t('settings')}>
        {tabs.map(({ key, label, Icon }) => (
          <button
            type="button"
            role="tab"
            tabIndex={tab === key ? 0 : -1}
            onKeyDown={(event) => {
              const index = tabs.findIndex((item) => item.key === key);
              const next =
                event.key === 'ArrowRight'
                  ? (index + 1) % tabs.length
                  : event.key === 'ArrowLeft'
                    ? (index + tabs.length - 1) % tabs.length
                    : event.key === 'Home'
                      ? 0
                      : event.key === 'End'
                        ? tabs.length - 1
                        : -1;
              if (next < 0) return;
              event.preventDefault();
              updateQuery({ tab: tabs[next].key === 'appearance' ? null : tabs[next].key });
              event.currentTarget.parentElement
                ?.querySelectorAll<HTMLButtonElement>('[role=tab]')
                [next]?.focus();
            }}
            aria-selected={tab === key}
            key={key}
            onClick={() => updateQuery({ tab: key === 'appearance' ? null : key })}
          >
            <Icon size={16} />
            <span>{t(label)}</span>
            {key === 'appearance' && <span className="settings-tab-dot" />}
          </button>
        ))}
      </div>
      {!storageAvailable && (
        <div className="storage-warning" role="status">
          <AlertTriangle size={19} />
          <div>
            <strong>{t('storageRestricted')}</strong>
            <p>{t('storageRestrictedHint')}</p>
          </div>
        </div>
      )}
      {tab === 'appearance' && (
        <div className="settings-appearance-grid">
          <section className="panel preferences-panel" aria-label={t('displaySettings')}>
            <div className="preferences-heading">
              <span className="preferences-icon">
                <SlidersHorizontal size={21} />
              </span>
              <div>
                <h2>{t('displaySettings')}</h2>
                <p>{t('displaySubtitle')}</p>
              </div>
              <span className="local-scope-badge">
                <HardDrive size={11} />
                {t('deviceOnly')}
              </span>
            </div>
            <div className="preferences-section">
              <div className="settings-section-heading">
                <span className="settings-section-icon">
                  <CalendarClock size={19} />
                </span>
                <div>
                  <h3>{t('dateAndTime')}</h3>
                  <p>{t('formatTimezone')}</p>
                </div>
                <span className="section-step">01</span>
              </div>
              <div className="preferences-form-grid date-format-controls">
                <Field label={t('dateFormat')}>
                  <Select
                    value={preferences.dateFormat}
                    onChange={(event) =>
                      updatePreferences({
                        dateFormat: event.target.value as DisplayPreferences['dateFormat'],
                      })
                    }
                    data-testid="date-format"
                  >
                    {DATE_FORMATS.map((format) => (
                      <option key={format} value={format}>
                        {formatDate(SAMPLE_DATE, locale, false, {
                          ...preferences,
                          dateFormat: format,
                        })}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label={t('timeFormat')}>
                  <Select
                    value={preferences.timeFormat}
                    onChange={(event) =>
                      updatePreferences({ timeFormat: event.target.value as '24h' | '12h' })
                    }
                    data-testid="time-format"
                  >
                    <option value="24h">{t('clock24')}</option>
                    <option value="12h">{t('clock12')}</option>
                  </Select>
                </Field>
              </div>
              <div className="preferences-toggles">
                <Toggle
                  checked={preferences.showSeconds}
                  onChange={() => updatePreferences({ showSeconds: !preferences.showSeconds })}
                  title={t('showSeconds')}
                  hint={t('showSecondsHint')}
                  testId="show-seconds"
                />
                <Toggle
                  checked={preferences.relativeTime}
                  onChange={() => updatePreferences({ relativeTime: !preferences.relativeTime })}
                  title={t('relativeTime')}
                  hint={t('relativeTimeHint')}
                  testId="relative-time"
                />
                <Toggle
                  checked={preferences.motion === 'reduced'}
                  onChange={() =>
                    updatePreferences({
                      motion: preferences.motion === 'reduced' ? 'auto' : 'reduced',
                    })
                  }
                  title={t('reduceMotion')}
                  hint={t('reduceMotionHint')}
                  testId="reduce-motion"
                />
              </div>
            </div>
            <div className="preferences-section">
              <div className="settings-section-heading">
                <span className="settings-section-icon">
                  <Type size={19} />
                </span>
                <div>
                  <h3>{t('textAppearance')}</h3>
                  <p>{t('textAppearanceHint')}</p>
                </div>
                <span className="section-step">02</span>
              </div>
              <ControlGroup label={t('fontFamily')}>
                <div className="font-options">
                  {(
                    [
                      { value: 'inter', name: 'Inter', sample: "'Inter Variable', sans-serif" },
                      { value: 'system', name: t('systemFont'), sample: 'Arial, sans-serif' },
                      { value: 'serif', name: t('serifFont'), sample: 'Georgia, serif' },
                    ] as const
                  ).map((font) => (
                    <button
                      type="button"
                      key={font.value}
                      aria-pressed={preferences.fontFamily === font.value}
                      className={preferences.fontFamily === font.value ? 'selected' : ''}
                      onClick={() => updatePreferences({ fontFamily: font.value })}
                      data-testid={`font-${font.value}`}
                    >
                      <span className="font-sample" style={{ fontFamily: font.sample }}>
                        Aa
                      </span>
                      <span>{font.name}</span>
                      {preferences.fontFamily === font.value && <CheckCircle2 size={14} />}
                    </button>
                  ))}
                </div>
              </ControlGroup>
              <div className="preferences-form-grid appearance-secondary-controls">
                <ControlGroup label={t('textSize')}>
                  <div className="size-options">
                    {(['small', 'medium', 'large'] as const).map((size) => (
                      <button
                        type="button"
                        key={size}
                        aria-pressed={preferences.textSize === size}
                        className={preferences.textSize === size ? 'selected' : ''}
                        onClick={() => updatePreferences({ textSize: size })}
                        data-testid={`text-size-${size}`}
                      >
                        {t(size + 'Text')}
                      </button>
                    ))}
                  </div>
                </ControlGroup>
                <Field label={t('textWeight')}>
                  <Select
                    value={preferences.textWeight}
                    onChange={(event) =>
                      updatePreferences({ textWeight: event.target.value as 'regular' | 'medium' })
                    }
                    data-testid="text-weight"
                  >
                    <option value="regular">{t('regularWeight')}</option>
                    <option value="medium">{t('mediumWeight')}</option>
                  </Select>
                </Field>
                <Field label="Sahifadagi qurilmalar soni">
                  <Select
                    value={preferences.pageSize}
                    onChange={(event) =>
                      updatePreferences({ pageSize: Number(event.target.value) as 8 | 16 | 32 })
                    }
                  >
                    {[8, 16, 32].map((count) => (
                      <option key={count} value={count}>
                        {count} ta
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label={t('theme')}>
                  <Select
                    value={preferences.theme}
                    onChange={(event) =>
                      updatePreferences({
                        theme: event.target.value as 'system' | 'light' | 'dark',
                      })
                    }
                    data-testid="theme"
                  >
                    <option value="system">{t('themeSystem')}</option>
                    <option value="light">{t('themeLight')}</option>
                    <option value="dark">{t('themeDark')}</option>
                  </Select>
                </Field>
                <Field label={t('density')}>
                  <Select
                    value={preferences.density}
                    onChange={(event) =>
                      updatePreferences({
                        density: event.target.value as 'comfortable' | 'compact',
                      })
                    }
                    data-testid="density"
                  >
                    <option value="comfortable">{t('comfortableDensity')}</option>
                    <option value="compact">{t('compactDensity')}</option>
                  </Select>
                </Field>
                <Field label={t('language')}>
                  <LanguageSelect variant="compact" />
                </Field>
              </div>
            </div>
            <div className="preferences-bottom">
              <span>
                <CheckCircle2 size={14} />
                {t(storageAvailable ? 'savedAutomatically' : 'sessionOnlySaved')}
              </span>
              <div>
                <Button
                  variant="ghost"
                  onClick={() => {
                    resetPreferences();
                    toast(t('preferencesReset'));
                  }}
                >
                  <RotateCcw size={14} />
                  {t('resetPreferences')}
                </Button>
                <Button onClick={saveAppearance}>
                  <Save size={14} />
                  {t('saveLocalSettings')}
                </Button>
              </div>
            </div>
          </section>
          <aside className="preferences-preview-column">
            <section className="panel preferences-live-preview">
              <div className="preview-card-heading">
                <span>
                  <i />
                  {t('livePreview')}
                </span>
                <Monitor size={15} />
              </div>
              <div className="preview-card-content">
                <Brand />
                <h3>{t('settingsSample')}</h3>
                <p>{t('settingsDeviceHint')}</p>
                <div className="preview-order-row">
                  <span>#000036</span>
                  <StatusBadge status="ready" />
                </div>
                <div className="preview-equipment-row">
                  <span className="preview-device-icon">
                    <Smartphone size={21} strokeWidth={1.5} />
                  </span>
                  <span className="preview-equipment-name">Mindray DP-10 ultratovush apparati</span>
                </div>
                <dl>
                  <div>
                    <dt>{t('acceptedDate')}</dt>
                    <dd data-testid="date-preview">{date(SAMPLE_DATE)}</dd>
                  </div>
                  <div>
                    <dt>{t('timeFormat')}</dt>
                    <dd data-testid="time-preview">{time(SAMPLE_DATE)}</dd>
                  </div>
                </dl>
                <span className="preview-phone">+998 90 123 45 67</span>
              </div>
              <div className="preview-card-footer">
                <Globe2 size={13} />
                {t('allPages')}
              </div>
            </section>
            <section className="local-preferences-note">
              <ShieldCheck size={21} />
              <h3>{t('deviceOnly')}</h3>
              <p>{t('localSettingsNote')}</p>
              <p>{t('livePreviewHint')}</p>
              <div className="settings-summary-chips">
                <span>{preferences.dateFormat}</span>
                <span>{preferences.timeFormat === '24h' ? '24h' : '12h'}</span>
                <span>
                  {preferences.fontFamily === 'inter'
                    ? 'Inter'
                    : preferences.fontFamily === 'serif'
                      ? 'Georgia'
                      : t('systemFont')}
                </span>
              </div>
            </section>
          </aside>
          <SettingsVoiceModel />
        </div>
      )}
      {tab === 'workspace' && (
        <div className="settings-grid">
          <section className="panel settings-panel">
            {data.user.role === 'admin' ? (
              <form id={workspaceFormId} onSubmit={save}>
                <h2>
                  <Building2 size={18} />
                  {t('workspaceSettings')}
                </h2>
                <Field label={t('centerName')} required>
                  <Input
                    required
                    value={name}
                    onChange={(event) => setName(event.target.value)}
                    minLength={2}
                    maxLength={120}
                  />
                </Field>
                <Field label={t('city')} required>
                  <Input
                    required
                    value={city}
                    onChange={(event) => setCity(event.target.value)}
                    minLength={2}
                    maxLength={80}
                  />
                </Field>
                <div className="workspace-logo-field">
                  <div className="workspace-logo-box">
                    {logoUrl ? (
                      <img
                        src={logoUrl}
                        alt={name || data.workspace.name}
                        data-testid="workspace-logo-preview"
                      />
                    ) : (
                      <Building2 size={22} strokeWidth={1.5} />
                    )}
                  </div>
                  <div className="workspace-logo-copy">
                    <strong>{t('centerLogo')}</strong>
                    <small>{t('centerLogoHint')}</small>
                  </div>
                  <div className="workspace-logo-actions">
                    <Button
                      type="button"
                      variant="secondary"
                      loading={logoUploading}
                      onClick={() => logoInput.current?.click()}
                      data-testid="upload-logo-btn"
                    >
                      <ImagePlus size={14} />
                      {t(logoUrl ? 'replace' : 'uploadLogo')}
                    </Button>
                    {logoUrl && (
                      <Button
                        type="button"
                        variant="ghost"
                        disabled={logoUploading}
                        onClick={() => {
                          setLogoId(null);
                          setLogoUrl(null);
                        }}
                        data-testid="remove-logo-btn"
                      >
                        <Trash2 size={14} />
                        {t('remove')}
                      </Button>
                    )}
                  </div>
                  <Input
                    ref={logoInput}
                    type="file"
                    className="sr-only"
                    accept="image/*,.heic,.heif"
                    data-testid="workspace-logo-input"
                    onChange={async (event) => {
                      const file = event.target.files?.[0];
                      event.target.value = '';
                      if (!file) return;
                      setLogoUploading(true);
                      setError('');
                      try {
                        const uploaded = await uploadImage(file, 'avatar');
                        setLogoId(uploaded.id);
                        setLogoUrl(uploaded.url);
                      } catch (caught) {
                        const message = errorMessage(caught);
                        setError(message);
                        toast(message, true);
                      } finally {
                        setLogoUploading(false);
                      }
                    }}
                  />
                </div>
                <Toggle
                  checked={requirePhoto}
                  onChange={() => setRequirePhoto(!requirePhoto)}
                  title={t('receiptSetting')}
                  hint={t('receiptSettingHint')}
                />
                <Toggle
                  checked={voiceAssistantEnabled}
                  onChange={() => setVoiceAssistantEnabled(!voiceAssistantEnabled)}
                  title={t('voiceAssistantSetting')}
                  testId="voice-assistant-setting"
                />
              </form>
            ) : (
              <>
                <h2>{t('profile')}</h2>
                <p className="muted">{t('permissionNotice')}</p>
                <Button variant="secondary" onClick={onProfile}>
                  {t('profile')}
                </Button>
              </>
            )}
          </section>
          {data.user.role === 'admin' && (
            <section className={styles.qrSettings} aria-labelledby={qrTitleId}>
              <div className={`panel ${styles.qrControls}`}>
                <div className="settings-section-heading">
                  <span className="settings-section-icon">
                    <QrCode size={18} />
                  </span>
                  <div>
                    <h3 id={qrTitleId}>{t('qrPageSettings')}</h3>
                    <p>{t('qrPageSettingsHint')}</p>
                  </div>
                </div>
                <Field label={t('qrPageTheme')}>
                  <Select
                    value={qrSettings.theme}
                    onChange={(event) =>
                      setQrSettings({
                        ...qrSettings,
                        theme: event.target.value as QrPageSettings['theme'],
                      })
                    }
                  >
                    <option value="clinical">{t('qrPageClinical')}</option>
                    <option value="minimal">{t('qrPageMinimal')}</option>
                  </Select>
                </Field>
                <div className="preferences-toggles">
                  {(
                    [
                      ['showPhoto', 'qrPagePhoto'],
                      ['showTimeline', 'qrPageTimeline'],
                      ['showAcceptedBy', 'qrPageAcceptedBy'],
                    ] as const
                  ).map(([key, label]) => (
                    <Toggle
                      key={key}
                      checked={qrSettings[key]}
                      onChange={() =>
                        setQrSettings((settings) => ({ ...settings, [key]: !settings[key] }))
                      }
                      title={t(label)}
                    />
                  ))}
                </div>
                <p className={styles.qrSaveHint}>{t('qrPageSaveHint')}</p>
                {error && (
                  <p className="form-error" role="alert">
                    {error}
                  </p>
                )}
                <div className="settings-save">
                  <Button
                    type="submit"
                    form={workspaceFormId}
                    loading={busy}
                    disabled={logoUploading}
                  >
                    <Save size={15} />
                    {t('save')}
                  </Button>
                </div>
              </div>
              <aside
                className={styles.qrPreview}
                aria-label={t('livePreview')}
                data-testid="qr-page-preview"
              >
                <div className={styles.qrPreviewBar}>
                  <span>{t('livePreview')}</span>
                  <small>{t('qrPreviewSample')}</small>
                </div>
                <PublicStatusView
                  equipment={{
                    ...QR_SAMPLE,
                    workspaceName: name.trim() || data.workspace.name,
                    qrSettings,
                    acceptedBy: {
                      fullName: t('qrPreviewStaff'),
                      avatarUrl: null,
                      phone: '+998000000000',
                    },
                  }}
                />
              </aside>
            </section>
          )}
          <section className={`panel settings-info ${styles.workspaceLabel}`}>
            <span className="info-icon">
              <Building2 size={19} />
            </span>
            <h3>{t('labelPreviewTitle')}</h3>
            <p>{t('labelPreviewHint')}</p>
            <div
              className="workspace-label-preview"
              data-testid="workspace-label-preview"
              data-orientation={orientation}
            >
              <div className="workspace-label-preview-head">
                <div className="workspace-label-preview-brand">
                  {logoUrl && (
                    <img
                      src={logoUrl}
                      alt=""
                      className="workspace-label-preview-logo"
                      data-testid="workspace-label-preview-logo"
                    />
                  )}
                  <strong>{name.trim() || data.workspace.name}</strong>
                </div>
                <span>#000036</span>
              </div>
              <div className="workspace-label-preview-body">
                <div className="workspace-label-preview-info">
                  <b>Mindray DP-10 UTT apparati</b>
                  <span>Akmal Karimov</span>
                  <small>+998 90 123 45 67</small>
                </div>
                <div className="workspace-label-preview-qr">
                  <span className="workspace-label-preview-qricon">
                    <QrCode size={34} strokeWidth={1.6} />
                  </span>
                  <small className="workspace-label-preview-short">UXA341</small>
                </div>
              </div>
            </div>
            <p style={{ marginTop: 14 }}>{t('dataNoticeHint')}</p>
          </section>
          <SettingsSpareParts canDelete={data.user.role === 'admin'} />
          {/* Hidden from the settings page on request; see
              SHOW_LABEL_PRINT_SETTINGS above. */}
          {SHOW_LABEL_PRINT_SETTINGS && (
            <section className="panel settings-panel" aria-label={t('labelPrintSettings')}>
              <h2>
                <Printer size={18} />
                {t('labelPrintSettings')}
              </h2>
              <p className="settings-panel-description">{t('localSettingsNote')}</p>
              <Field label={t('labelOrientation')} hint={t('labelOrientationHint')}>
                <Select
                  value={orientation}
                  data-testid="label-orientation"
                  onChange={(event) => {
                    const next = event.target.value as LabelOrientation;
                    setOrientation(next);
                    writeLocal(LABEL_ORIENTATION_KEY, next);
                  }}
                >
                  {LABEL_ORIENTATION_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {t(option.key)}
                    </option>
                  ))}
                </Select>
              </Field>
              <p className="settings-panel-description">{t('labelPrintSize')}</p>
              <div className="print-setup-hint" data-testid="print-setup-hint">
                <h3>
                  <Info size={15} />
                  {t('printSetupTitle')}
                </h3>
                <ul>
                  <li>{t('printSetup1')}</li>
                  <li>{t('printSetup2')}</li>
                  <li>{t('printSetup3')}</li>
                  <li>{t('printSetup4')}</li>
                </ul>
                <p className="print-setup-source">{t('printSetupMore')}</p>
                {/* Two-click calibration: print, say how it came out, done. The
                  app then pre-rotates the label by the same amount in the
                  opposite direction, so the sticker prints upright. */}
                <div className="print-calibrator" data-testid="print-calibrator">
                  <Button
                    variant="secondary"
                    data-testid="print-label-test"
                    onClick={() => {
                      const option = LABEL_ORIENTATION_OPTIONS.find((o) => o.value === orientation);
                      setCalibrating(true);
                      toast(t('printTestDone'));
                      void printLabelTest(orientation, option ? t(option.key) : orientation);
                    }}
                  >
                    <Printer size={15} />
                    {t('printTest')}
                  </Button>
                  {calibrating && (
                    <div className="print-calibrator-ask">
                      <p>{t('calibrationAsk')}</p>
                      <div className="print-calibrator-options">
                        {(
                          [
                            ['upright', 'calibrateUpright'],
                            ['ccw', 'calibrateLeft'],
                            ['cw', 'calibrateRight'],
                            ['flip', 'calibrateFlip'],
                          ] as [LabelRotationResult, string][]
                        ).map(([result, key]) => (
                          <button
                            key={result}
                            type="button"
                            data-testid={`calibrate-${result}`}
                            onClick={() => {
                              const next = LABEL_ROTATION_FIX[result];
                              setOrientation(next);
                              writeLocal(LABEL_ORIENTATION_KEY, next);
                              setCalibrating(false);
                              toast(t('calibrationSaved'));
                            }}
                          >
                            {t(key)}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                  <p className="print-calibrator-current">
                    {t('currentOrientation')}:{' '}
                    <b>
                      {t(
                        LABEL_ORIENTATION_OPTIONS.find((o) => o.value === orientation)?.key ??
                          'labelOrientationHorizontal',
                      )}
                    </b>
                  </p>
                </div>
              </div>
            </section>
          )}
        </div>
      )}
      {tab === 'security' && (
        <div className="settings-grid">
          <section className="panel settings-panel">
            <h2>
              <KeyRound size={18} />
              {t('passwordSection')}
            </h2>
            <p className="settings-panel-description">{t('passwordSectionHint')}</p>
            <PasswordForm />
          </section>
          <section className="panel settings-panel">
            <h2>
              <Unplug size={18} />
              {t('mcpSettingsTitle')}
            </h2>
            <p className="settings-panel-description">{t('mcpSettingsHint')}</p>
            <McpDisconnectPanel />
          </section>
          <section className="panel settings-info">
            <span className="info-icon">
              <ShieldCheck size={20} />
            </span>
            <h3>{t('sessionDuration')}</h3>
            <p>{t('sessionHint')}</p>
            <div className="settings-security-actions">
              <Button variant="secondary" onClick={onProfile}>
                {t('profile')}
                <ArrowUpRight size={14} />
              </Button>
              <Button variant="secondary" onClick={onLogout}>
                <LogOut size={14} />
                {t('signOut')}
              </Button>
            </div>
          </section>
          <section className="panel settings-info">
            <span className="info-icon">
              <Smartphone size={20} />
            </span>
            <h3>{t('installApp')}</h3>
            <p>{t('installHint')}</p>
            <Button
              variant="secondary"
              onClick={async () => {
                try {
                  if (!(await installApp())) toast(t('installManual'));
                } catch (error) {
                  toast(errorMessage(error), true);
                }
              }}
            >
              <Download size={14} />
              {t('install')}
            </Button>
          </section>
        </div>
      )}
    </div>
  );
}

/**
 * ChatGPT (MCP) ulanishini uzish: shu hisobning barcha MCP tokenlari
 * serverda darhol bekor qilinadi (POST /api/me/mcp/revoke).
 */
function McpDisconnectPanel() {
  const { t } = useI18n();
  const toast = useToast();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const disconnect = async () => {
    setBusy(true);
    try {
      await api('/api/me/mcp/revoke', { method: 'POST' });
      setConfirming(false);
      toast(t('mcpDisconnected'));
    } catch (error) {
      toast(errorMessage(error), true);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="mcp-disconnect">
      {confirming ? (
        <>
          <p role="alert">{t('mcpDisconnectConfirm')}</p>
          <div className="settings-security-actions">
            <Button variant="danger" disabled={busy} onClick={() => void disconnect()}>
              {t('mcpDisconnect')}
            </Button>
            <Button variant="secondary" disabled={busy} onClick={() => setConfirming(false)}>
              {t('cancel')}
            </Button>
          </div>
        </>
      ) : (
        <Button variant="secondary" onClick={() => setConfirming(true)}>
          <Unplug size={14} />
          {t('mcpDisconnect')}
        </Button>
      )}
    </div>
  );
}
