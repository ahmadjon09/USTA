import 'server-only';
import { EQUIPMENT_STATUSES, type User } from '@/lib/types';
import { equipmentSchema } from '@/lib/validation';
import { roleLabel } from '../service';

/**
 * Domain context for the AI, generated from the real schema/enums wherever
 * possible so it cannot go stale silently. Exposed both as the
 * `get_app_context` tool and the `usta://app-context` resource.
 */

export const STATUS_LABELS_UZ: Record<string, string> = {
  repairing: 'Ta’mirda',
  ready: 'Tayyor (tuzatildi, egasi kutmoqda)',
  unrepaired: 'Tuzatilmadi (egasi kutmoqda)',
  returned: 'Egasiga qaytarildi',
};

export const KIND_LABELS_UZ: Record<string, string> = {
  phone: 'Telefon',
  laptop: 'Noutbuk',
  printer: 'Printer',
  monitor: 'Monitor',
  appliance: 'Maishiy texnika',
  other: 'Boshqa',
};

const FIELD_DESCRIPTIONS_UZ: Record<string, string> = {
  name: 'Qurilma nomi/modeli (majburiy, kamida 2 belgi)',
  serialNumber: 'Seriya raqami (ixtiyoriy; noma’lum bo‘lsa bo‘sh qoldiring)',
  ownerName: 'Egasi ismi (ixtiyoriy; noma’lum bo‘lsa bo‘sh qoldiring)',
  phone: 'Egasi telefoni +998… formatida (majburiy)',
  organizationName: 'Muassasa/tashkilot nomi (ixtiyoriy)',
  organizationDistrictId: 'Tuman id-si (ixtiyoriy; get_organization_directorydan olinadi)',
  issue: 'Nosozlik tavsifi — mijoz shikoyati, Markdown (yangi qurilmada aniq so‘raladi; noma’lum bo‘lsa bo‘sh matn)',
  photoId: 'Asosiy rasm id-si',
  photoIds: 'Qurilma rasmlari id-lari (ko‘pi bilan 10 ta)',
  breakdownAt: 'Nosozlik sanasi (ISO 8601)',
  kind: 'Qurilma turi: phone|laptop|printer|monitor|appliance|other',
  accessories: 'Qurilma bilan topshirilgan aksessuarlar (kabel va h.k.)',
};

const ADMIN_ONLY = [
  'approve_ai_suggestion / reject_ai_suggestion (AI taklifni tasdiqlash)',
  'create_worker / list_workers / set_worker_active / reset_worker_password / delete_worker',
  'update_workspace_settings',
  'get_statistics',
  'list_audit_log',
  'delete_spare_part / update_spare_part',
  'set_device_contract',
  'Tumanlar lentasi tool’lari (topic*)',
];

const ALL_ROLES = [
  'Qurilma: ro‘yxat/search/get, yangi qabul (create_device), tahrirlash, holat va ta’mir yozuvlari',
  'Rasm biriktirish (ChatGPT fayllari), arxivlash/arxivdan chiqarish, o‘chirish (tasdiq bilan)',
  'Tashkilotlar va ehtiyot qismlar ro‘yxati, eksport, xulosa (summary), telefon takliflari, QR qidiruv',
  'Shaxsiy profil va parolni o‘zgartirish, MCP ulanishni uzish',
  'AI qoralama yozish (update_device_ai); tasdiqlash faqat administrator',
];

function schemaFieldRequired(key: string): boolean {
  try {
    const field = (equipmentSchema.shape as Record<string, { isOptional?: () => boolean }>)[key];
    return !(field?.isOptional?.() ?? false);
  } catch {
    return key === 'name' || key === 'phone';
  }
}

export function buildAppContext(actor: User) {
  const isAdmin = actor.role === 'admin';
  const fields = Object.keys(equipmentSchema.shape).map((key) => ({
    field: key,
    required: schemaFieldRequired(key),
    description: FIELD_DESCRIPTIONS_UZ[key] ?? key,
  }));
  const data = {
    app: 'Ustaxona — ta’mir ustaxonasi registri',
    user: {
      id: actor.id,
      full_name: actor.fullName,
      phone: actor.phone,
      role: actor.role === 'worker' ? 'usta (worker)' : roleLabel(actor.role),
      workspace_id: actor.workspaceId,
    },
    entities: {
      device: {
        fields,
        statuses: EQUIPMENT_STATUSES.map((status) => ({
          value: status,
          label_uz: STATUS_LABELS_UZ[status] ?? status,
        })),
        kinds: Object.entries(KIND_LABELS_UZ).map(([value, label_uz]) => ({ value, label_uz })),
        photos: 'photos[] (equipment) va receipts[] (topshirish rasmlari); photoId/photoUrl — asosiy rasm',
        archive: 'archived_at: arxivdagi qurilma oddiy ro‘yxatda chiqmaydi; archived=true bilan ko‘rinadi va avval arxivdan chiqarilishi kerak',
      },
      repair_entry:
        'Bitta ta’mir tashrifi: fixed (nima tuzatildi, Markdown), parts[] {name, quantity, price}, notes (Markdown), outcome in_progress|repaired|unrepaired. Takroriy ta’mir yangi yozuv qo‘shadi, eskisi saqlanadi.',
      organization: 'id, name, districtId; tumanlar va muassasalar — get_organization_directory',
      spare_part: 'id, name, usageCount, stockQuantity (null = qoldiq hisobga olinmaydi), price (so‘m, null = narx noma’lum)',
      user: 'id, fullName, phone, role (admin|usta/worker), active',
      contract: 'Tumanlar lentasi shartnomasi: issuedAt, note (faqat admin yozadi)',
    },
    status_transitions: [
      'repairing → ready: ta’mir tafsiloti bilan (set_device_status yoki record_repair_entry, outcome=repaired)',
      'repairing → unrepaired: tuzatilmaganlik sababi bilan (outcome=unrepaired)',
      'ready / unrepaired → returned: egaga topshirish (ishxona topshirish rasmini talab qilsa receipt kerak)',
      'returned → repairing: qurilma qayta kelsa (record_repair_entry reopen) — eski tarix saqlanadi',
      'Istalgan faol holat → arxiv (archive_device) va orqaga (unarchive_device); arxivdagi yozuv tahrirlanmaydi',
    ],
    rules: [
      'Yangi qurilmada barcha maydonlar so‘raladi, ma’lumot o‘ylab topilmaydi; yetishmayotganlar MISSING_FIELDS ro‘yxati bilan qaytadi.',
      '“Tayyor” qilishdan oldin so‘raladi: nima tuzatildi, qaysi qismlar (nom, soni, narx) yoki “qism ishlatilmadi”, izoh.',
      'Bir nechta qurilma mos kelsa — ro‘yxat ko‘rsatiladi va foydalanuvchidan tanlash so‘raladi; taxminan bittasini tanlamang.',
      'O‘chirishdan oldin ta’sir doirasi ko‘rsatiladi; confirm=true siz o‘chirilmaydi.',
      'Tavsiflar/izohlar Markdown bo‘lishi mumkin; xavfsiz render qilinadi.',
      'AI qoralama (model_ai/description_ai) — faqat taklif; asosiyga admin tasdiqlagach ko‘chadi.',
    ],
    your_permissions: {
      role: actor.role === 'worker' ? 'usta' : actor.role,
      can: isAdmin ? [...ALL_ROLES, ...ADMIN_ONLY] : ALL_ROLES,
      admin_only: ADMIN_ONLY,
    },
  };

  const text = [
    `# Ustaxona MCP konteksti (${actor.fullName}, rol: ${data.user.role})`,
    '',
    '## Holatlar',
    ...data.entities.device.statuses.map((s) => `- \`${s.value}\` — ${s.label_uz}`),
    '',
    '## Qurilma maydonlari (schema’dan avtomatik)',
    ...fields.map((f) => `- \`${f.field}\`${f.required ? ' (majburiy)' : ''} — ${f.description}`),
    '',
    '## Holat o‘tishlari',
    ...data.status_transitions.map((line) => `- ${line}`),
    '',
    '## Qoidalar',
    ...data.rules.map((line) => `- ${line}`),
    '',
    `## Sizning huquqlaringiz (${actor.role})`,
    ...(isAdmin ? ALL_ROLES.concat(ADMIN_ONLY) : ALL_ROLES).map((line) => `- ${line}`),
    '',
    'Batafsil JSON: get_app_context toolining structured javobida.',
  ].join('\n');

  return { data, text };
}
