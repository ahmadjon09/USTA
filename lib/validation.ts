import { z } from 'zod';
import { EQUIPMENT_STATUSES } from './types';
import { normalizePhone } from './utils';
import { MAX_ACCESSORIES, MAX_ACCESSORY_LENGTH } from './accessories';
import { MAX_SPARE_PART_BATCH, MAX_SPARE_PART_NAME } from './spare-parts';
const text = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .refine((s) => !/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(s), 'Noto‘g‘ri belgi');
export const phoneSchema = z
  .string()
  .transform(normalizePhone)
  .pipe(z.string().regex(/^\+[1-9]\d{7,14}$/, 'Telefon raqamini tekshiring'));
export const passwordSchema = z
  .string()
  .min(6, 'Parol kamida 6 belgidan iborat bo‘lsin')
  .refine((s) => new TextEncoder().encode(s).length <= 72, 'Parol 72 baytdan oshmasin');
const imageIds = z
  .array(z.string().uuid())
  .max(10, 'Bir qurilmaga eng ko‘pi bilan 10 ta rasm yuklanadi')
  .refine((ids) => new Set(ids).size === ids.length, 'Bir rasmni takroran tanlamang');
const districtIdSchema = z
  .string()
  .max(64)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Tumanni tanlang')
  .nullable()
  .optional();
const equipmentBase = z
  .object({
    name: text(160).min(2),
    // Optional at intake: labels fall back to 'XXXXXXXX' / '####' when the
    // customer does not know the serial number or refuses to give a name.
    serialNumber: text(120).optional(),
    ownerName: text(120).optional(),
    phone: phoneSchema,
    organizationName: text(160),
    organizationDistrictId: districtIdSchema,
    issue: text(2000),
    photoId: z.string().uuid().nullable(),
    photoIds: imageIds.optional(),
    breakdownAt: z.iso.datetime({ offset: true }).optional(),
    kind: z.enum(['phone', 'laptop', 'printer', 'monitor', 'appliance', 'other']).optional(),
    // Suggested per device name, but free-form: the technician can add any
    // accessory. Duplicates are collapsed when the row is written.
    accessories: z
      .array(text(MAX_ACCESSORY_LENGTH))
      .max(MAX_ACCESSORIES, `Eng ko‘pi bilan ${MAX_ACCESSORIES} ta aksessuar`)
      .optional(),
  })
  .strict();
export const equipmentSchema = equipmentBase.extend({
  organizationName: text(160).default(''),
  issue: text(2000).default(''),
  photoId: z.string().uuid().nullable().default(null),
});
export const equipmentUpdateSchema = equipmentBase
  .partial()
  .extend({
    version: z.number().int().min(1),
    status: z.enum(EQUIPMENT_STATUSES).optional(),
    receiptId: z.string().uuid().nullable().optional(),
    receiptIds: imageIds.optional(),
    repairNote: text(2000).optional(),
    archived: z.boolean().optional(),
  })
  .strict();
export const profileSchema = z
  .object({
    fullName: text(120).min(2),
    phone: phoneSchema,
    avatarId: z.string().uuid().nullable().optional(),
  })
  .strict();
export const passwordChangeSchema = z
  .object({
    currentPassword: z.string().min(1, 'Joriy parolni kiriting').max(128),
    newPassword: passwordSchema,
  })
  .strict()
  .refine((value) => value.currentPassword !== value.newPassword, {
    message: 'Yangi parol joriy paroldan farq qilsin',
    path: ['newPassword'],
  });
export const workerSchema = z
  .object({
    fullName: text(120).min(2),
    phone: phoneSchema,
    password: passwordSchema,
    role: z.enum(['admin', 'worker']).default('worker'),
  })
  .strict();
export const workerPasswordSchema = z
  .object({ password: passwordSchema })
  .strict();
export const settingsSchema = z
  .object({
    name: text(120).min(2),
    city: text(80).min(2),
    requireHandoverPhoto: z.boolean(),
    voiceAssistantEnabled: z.boolean().optional(),
    logoId: z.string().uuid().nullable().optional(),
    qrSettings: z
      .object({
        showPhoto: z.boolean(),
        showTimeline: z.boolean(),
        showAcceptedBy: z.boolean(),
        theme: z.enum(['clinical', 'minimal']),
      })
      .strict()
      .optional(),
  })
  .strict();
export const organizationSchema = z
  .object({ name: text(160).min(1), districtId: districtIdSchema })
  .strict();
// Spare parts typed by staff: one batched write, no per-keystroke request.
export const sparePartsSchema = z
  .object({
    names: z.array(text(MAX_SPARE_PART_NAME).min(2)).min(1).max(MAX_SPARE_PART_BATCH),
  })
  .strict();
