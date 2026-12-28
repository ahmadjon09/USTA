import React, { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { createAsrEngine } from '../asr';
import { absoluteUrl, apiJson, uploadImage } from '../api';
import { theme } from '../theme';
import type { District, Equipment } from '../types';
import type { VoiceToolEvent } from '../voiceFill';
import { VoiceAssistant } from './VoiceAssistant';

interface Fields {
  name: string;
  serialNumber: string;
  ownerName: string;
  phone: string;
  organizationName: string;
  issue: string;
}

const emptyFields: Fields = {
  name: '',
  serialNumber: '',
  ownerName: '',
  phone: '',
  organizationName: '',
  issue: '',
};

/**
 * Equipment form shared by create and edit — the mobile twin of the web
 * intake modal: same voice card (only when the workspace enables it) and
 * the same field order (01 Ma’lumot, 02 Nosozlik, 03 Aksessuarlar). Create
 * posts to `/api/equipment`; edit patches with the optimistic-locking
 * `version`. Manual entry always works, with or without any AI model.
 */
export function EquipmentForm({
  districts,
  initial,
  voiceEnabled,
  onSaved,
  onCancel,
}: {
  districts: District[];
  initial: Equipment | null;
  voiceEnabled: boolean;
  onSaved: (item: Equipment) => void;
  onCancel: () => void;
}) {
  const editing = initial !== null;
  const [fields, setFields] = useState<Fields>(
    initial
      ? {
          name: initial.name,
          serialNumber: initial.serialNumber === 'xxxxxxxx' ? '' : initial.serialNumber,
          ownerName: initial.ownerName === '####' ? '' : initial.ownerName,
          phone: initial.phone,
          organizationName: initial.organizationName,
          issue: initial.issue,
        }
      : emptyFields,
  );
  const [districtId, setDistrictId] = useState<string | null>(
    initial?.organizationDistrictId ?? null,
  );
  const [districtOpen, setDistrictOpen] = useState(false);
  const [accessories, setAccessories] = useState<string[]>(initial?.accessories ?? []);
  const [accessoryDraft, setAccessoryDraft] = useState('');
  const [pickedUri, setPickedUri] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const engine = useMemo(() => createAsrEngine(), []);

  const set = (key: keyof Fields, value: string) =>
    setFields((current) => ({ ...current, [key]: value }));

  const applyVoiceEvent = (event: VoiceToolEvent) => {
    if (event.field === 'tuman') {
      setDistrictId(event.optionId || null);
      if (event.resetOrganization) set('organizationName', '');
      return;
    }
    if (event.field === 'accessories') {
      setAccessories(Array.isArray(event.value) ? event.value : [event.value]);
      return;
    }
    set(event.field, String(event.value ?? ''));
  };

  const selectedDistrict = districts.find((district) => district.id === districtId);
  const existingPhotoUrl = absoluteUrl(initial?.photos?.[0]?.url ?? initial?.photoUrl);
  const photoPreview = pickedUri ?? existingPhotoUrl;

  async function pickPhoto() {
    const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!permission.granted) {
      setError('Galereyaga ruxsat berilmadi.');
      return;
    }
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      quality: 0.7,
    });
    if (!result.canceled && result.assets[0]) setPickedUri(result.assets[0].uri);
  }

  async function save() {
    if (saving) return;
    const phoneDigits = fields.phone.replace(/\D/g, '');
    if (phoneDigits.length < 9) {
      setError('Telefon raqamini to‘liq kiriting.');
      return;
    }
    setError('');
    setSaving(true);
    try {
      let photoId: string | null = initial?.photos?.[0]?.id ?? initial?.photoId ?? null;
      if (pickedUri) {
        photoId = (await uploadImage(pickedUri, 'equipment')).id;
      }
      const body = {
        name: fields.name.trim(),
        serialNumber: fields.serialNumber.trim() || undefined,
        ownerName: fields.ownerName.trim() || undefined,
        phone: fields.phone.trim(),
        organizationName: fields.organizationName.trim(),
        organizationDistrictId: districtId,
        issue: fields.issue.trim(),
        accessories,
        photoId,
      };
      const item = editing
        ? await apiJson<Equipment>(`/api/equipment/${initial.id}`, {
            method: 'PATCH',
            body: JSON.stringify({ ...body, version: initial.version }),
          })
        : await apiJson<Equipment>('/api/equipment', {
            method: 'POST',
            body: JSON.stringify(body),
          });
      onSaved(item);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Saqlab bo‘lmadi.');
    } finally {
      setSaving(false);
    }
  }

  const addAccessory = () => {
    const value = accessoryDraft.trim();
    if (!value) return;
    setAccessories((current) =>
      current.some((item) => item.toLowerCase() === value.toLowerCase())
        ? current
        : [...current, value],
    );
    setAccessoryDraft('');
  };

  return (
    <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
      {voiceEnabled && (
        <VoiceAssistant
          disabled={saving}
          engine={engine}
          selectedDistrictId={districtId}
          onToolEvent={applyVoiceEvent}
        />
      )}

      <SectionLabel number="01" title="Ma’lumot" />
      <View style={styles.grid}>
        <Field label="Qurilma nomi" value={fields.name} onChangeText={(v) => set('name', v)} placeholder="Masalan, Mindray DP-10 UTT apparati" />
        <Field label="Seriya raqami" optional value={fields.serialNumber} onChangeText={(v) => set('serialNumber', v)} placeholder="Qurilmaning seriya raqami" mono />
        <Field label="Egasining ismi" optional value={fields.ownerName} onChangeText={(v) => set('ownerName', v)} placeholder="Ism va familiya" />
        <Field label="Telefon raqami" required value={fields.phone} onChangeText={(v) => set('phone', v)} placeholder="+998 __ ___ __ __" keyboardType="phone-pad" />
        {districts.length > 0 && (
          <View style={styles.field}>
            <Text style={styles.label}>
              Tuman yoki shahar <Text style={styles.optional}>ixtiyoriy</Text>
            </Text>
            <Pressable
              accessibilityRole="button"
              style={styles.select}
              onPress={() => setDistrictOpen((open) => !open)}
            >
              <Text style={styles.selectText}>{selectedDistrict?.name ?? 'Tumanni tanlang'}</Text>
            </Pressable>
            {districtOpen && (
              <View style={styles.selectMenu}>
                {districts.map((district) => (
                  <Pressable
                    key={district.id}
                    style={styles.selectOption}
                    onPress={() => {
                      setDistrictId(district.id);
                      set('organizationName', '');
                      setDistrictOpen(false);
                    }}
                  >
                    <Text style={styles.selectOptionText}>{district.name}</Text>
                  </Pressable>
                ))}
              </View>
            )}
          </View>
        )}
        <Field label="Muassasa" optional value={fields.organizationName} onChangeText={(v) => set('organizationName', v)} placeholder="Tashkilotni qidiring yoki yangi nom kiriting" />
        <View style={styles.field}>
          <Text style={styles.label}>
            Rasm <Text style={styles.optional}>ixtiyoriy</Text>
          </Text>
          <Pressable accessibilityRole="button" style={styles.photoButton} onPress={() => void pickPhoto()}>
            {photoPreview ? (
              <Image
                source={{ uri: photoPreview }}
                style={styles.photoPreview}
                resizeMode="cover"
                accessibilityLabel="Tanlangan qurilma rasmi"
              />
            ) : (
              <Text style={styles.photoButtonText}>Rasm tanlash</Text>
            )}
          </Pressable>
        </View>
      </View>

      <View style={styles.divider} />
      <SectionLabel number="02" title="Nosozlik" />
      <Field label="Nosozlik tavsifi" optional value={fields.issue} onChangeText={(v) => set('issue', v)} placeholder="Qurilmada qanday nosozlik bor?" multiline />

      <SectionLabel number="03" title="Aksessuarlar" />
      <View style={styles.field}>
        <Text style={styles.label}>
          Aksessuarlar <Text style={styles.optional}>ixtiyoriy</Text>
        </Text>
        {accessories.length > 0 && (
          <View style={styles.chips}>
            {accessories.map((item) => (
              <Pressable
                key={item}
                accessibilityLabel={`${item} ni olib tashlash`}
                style={styles.chip}
                onPress={() => setAccessories((current) => current.filter((entry) => entry !== item))}
              >
                <Text style={styles.chipText}>{item} ×</Text>
              </Pressable>
            ))}
          </View>
        )}
        <View style={styles.accessoryRow}>
          <TextInput
            style={[styles.input, styles.accessoryInput]}
            value={accessoryDraft}
            onChangeText={setAccessoryDraft}
            placeholder="Aksessuar qo‘shish"
            onSubmitEditing={addAccessory}
          />
          <Pressable style={styles.addButton} onPress={addAccessory}>
            <Text style={styles.addButtonText}>Qo‘shish</Text>
          </Pressable>
        </View>
      </View>

      {!!error && (
        <View style={styles.errorBox}>
          <Text style={styles.errorText}>{error}</Text>
        </View>
      )}

      <View style={styles.footer}>
        <Pressable style={styles.cancelButton} onPress={onCancel}>
          <Text style={styles.cancelText}>Bekor qilish</Text>
        </Pressable>
        <Pressable style={[styles.saveButton, saving && styles.saveButtonDisabled]} onPress={() => void save()} disabled={saving}>
          {saving ? <ActivityIndicator color="#fff" size="small" /> : <Text style={styles.saveText}>{editing ? 'Saqlash' : 'Qabul qilish'}</Text>}
        </Pressable>
      </View>
    </ScrollView>
  );
}

function SectionLabel({ number, title }: { number: string; title: string }) {
  return (
    <View style={styles.sectionLabel}>
      <View style={styles.sectionNumber}>
        <Text style={styles.sectionNumberText}>{number}</Text>
      </View>
      <Text style={styles.sectionTitle}>{title}</Text>
    </View>
  );
}

function Field({
  label,
  value,
  onChangeText,
  placeholder,
  optional,
  required,
  mono,
  multiline,
  keyboardType,
}: {
  label: string;
  value: string;
  onChangeText: (value: string) => void;
  placeholder?: string;
  optional?: boolean;
  required?: boolean;
  mono?: boolean;
  multiline?: boolean;
  keyboardType?: 'default' | 'phone-pad';
}) {
  return (
    <View style={styles.field}>
      <Text style={styles.label}>
        {label}{' '}
        {required ? <Text style={styles.required}>*</Text> : null}
        {optional ? <Text style={styles.optional}>ixtiyoriy</Text> : null}
      </Text>
      <TextInput
        style={[styles.input, mono && styles.monoInput, multiline && styles.textarea]}
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor="#849278"
        multiline={multiline}
        numberOfLines={multiline ? 3 : 1}
        keyboardType={keyboardType}
        autoCapitalize="none"
        autoCorrect={false}
        enterKeyHint={multiline ? 'done' : 'next'}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  body: { padding: theme.spacing.screenPadding, paddingBottom: 40, backgroundColor: theme.colors.surface },
  sectionLabel: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 17 },
  sectionNumber: {
    minWidth: 21,
    padding: 2,
    borderWidth: 1,
    borderColor: '#e1ead5',
    borderRadius: 4,
    backgroundColor: '#f4f8ec',
    alignItems: 'center',
  },
  sectionNumberText: { fontSize: 9, color: '#697963' },
  sectionTitle: { fontSize: 11, fontWeight: '600', color: '#677a5b' },
  grid: { gap: theme.spacing.fieldGap },
  divider: { height: 1, backgroundColor: theme.colors.border, marginVertical: 22 },
  field: { gap: theme.spacing.labelGap, marginBottom: 4 },
  label: { fontSize: theme.sizes.labelFontSize, fontWeight: '500', color: theme.colors.label },
  optional: { fontSize: 9, color: '#7c8c6f' },
  required: { color: '#7a745e' },
  input: {
    minHeight: theme.sizes.inputMinHeight,
    borderWidth: 1,
    borderColor: theme.colors.fieldBorder,
    borderRadius: theme.radii.input,
    backgroundColor: '#fff',
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: theme.sizes.inputFontSize,
    color: theme.colors.fieldText,
  },
  monoInput: { fontVariant: ['tabular-nums'] },
  textarea: { minHeight: 86, textAlignVertical: 'top' },
  select: {
    minHeight: theme.sizes.inputMinHeight,
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: theme.colors.fieldBorder,
    borderRadius: theme.radii.input,
    backgroundColor: '#fff',
    paddingHorizontal: 12,
  },
  selectText: { fontSize: theme.sizes.inputFontSize, color: theme.colors.label },
  selectMenu: {
    marginTop: 5,
    borderWidth: 1,
    borderColor: theme.colors.border,
    borderRadius: 9,
    backgroundColor: '#fff',
    padding: 5,
  },
  selectOption: { paddingHorizontal: 8, paddingVertical: 9, borderRadius: 5 },
  selectOptionText: { fontSize: 14, color: '#657a57' },
  photoButton: {
    minHeight: 46,
    borderWidth: 1,
    borderColor: theme.colors.fieldBorder,
    borderRadius: theme.radii.input,
    backgroundColor: '#fff',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  photoButtonText: { fontSize: 14, color: theme.colors.label, paddingVertical: 12 },
  photoPreview: { width: '100%', height: 140 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 9 },
  chip: {
    paddingVertical: 5,
    paddingHorizontal: 10,
    borderWidth: 1,
    borderColor: '#cfe0b8',
    borderRadius: 999,
    backgroundColor: '#f5fae9',
  },
  chipText: { fontSize: 13, color: '#445639' },
  accessoryRow: { flexDirection: 'row', gap: 7 },
  accessoryInput: { flex: 1 },
  addButton: {
    justifyContent: 'center',
    paddingHorizontal: 13,
    minHeight: 46,
    borderWidth: 1,
    borderColor: '#dbe7cd',
    borderRadius: 8,
    backgroundColor: '#f7fbf1',
  },
  addButtonText: { fontSize: 14, color: '#4a5e40' },
  errorBox: { marginTop: 15, padding: 12, borderWidth: 1, borderColor: '#eed6cc', borderRadius: 6, backgroundColor: '#fcf4ee' },
  errorText: { fontSize: 14, color: '#8b6d5b', lineHeight: 22 },
  footer: { flexDirection: 'row', gap: 8, marginTop: 20 },
  cancelButton: {
    flex: 1,
    minHeight: 46,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 7,
    borderWidth: 1,
    borderColor: '#e2e7db',
    backgroundColor: '#fff',
  },
  cancelText: { fontSize: 14, fontWeight: '600', color: '#626f5c' },
  saveButton: {
    flex: 1,
    minHeight: 46,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 7,
    backgroundColor: theme.colors.primaryButton,
  },
  saveButtonDisabled: { opacity: 0.6 },
  saveText: { fontSize: 14, fontWeight: '600', color: '#fff' },
});
