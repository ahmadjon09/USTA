import 'server-only';
import { z } from 'zod';
import type { EquipmentStatus, User } from '@/lib/types';
import { WORKSPACE_AI_FUNCTIONS } from '@/lib/workspace-ai';
import { analyzeBreakdowns } from '@/lib/workspace-analytics';
import { normalizeOrganizationName } from '@/lib/organization-directory';
import { equipmentSchema } from '@/lib/validation';
import { formatPhone } from '@/lib/utils';
import { draftPrintPayload, type AiPrintPayload } from '@/lib/ai-print';
import type { Repository } from './repository';
import { requireVoiceAssistantEnabled } from './voice-assistant';

const requestSchema = z
  .object({
    callId: z.string().min(1).max(160),
    name: z.enum(WORKSPACE_AI_FUNCTIONS.map((tool) => tool.name) as [string, ...string[]]),
    args: z.record(z.string(), z.unknown()).default({}),
  })
  .strict();

export type WorkspaceAiToolResult = {
  ok: boolean;
  error?: string;
  result?: Record<string, unknown>;
};

function failure(error: string, result: Record<string, unknown> = {}): WorkspaceAiToolResult {
  return { ok: false, error, result: { ok: false, error, ...result } };
}

function limitArg(args: Record<string, unknown>, fallback: number, max: number) {
  const parsed = z
    .number()
    .int()
    .min(1)
    .max(max)
    .safeParse(args.limit ?? fallback);
  return parsed.success ? parsed.data : fallback;
}

function actionText(action: string, toStatus: string | null) {
  if (action === 'created') return 'qurilmani qabul qildi';
  if (action === 'updated') return 'ma’lumotlarni yangiladi';
  if (toStatus === 'returned') return 'qurilmani topshirdi';
  if (toStatus === 'ready') return 'tuzatib tayyorladi';
  if (toStatus === 'unrepaired') return 'tuzatib bo‘lmasligini belgiladi';
  return 'holatni qayta ochdi';
}

/** Read-only stats tools for the workshop-wide spoken assistant. */
export async function executeWorkspaceAiTool(
  repo: Repository,
  user: User,
  rawRequest: unknown,
): Promise<WorkspaceAiToolResult> {
  await requireVoiceAssistantEnabled(repo, user.workspaceId);
  const request = requestSchema.parse(rawRequest);
  const { name, args } = request;

  try {
    if (name === 'get_workspace_summary') {
      const summary = await repo.summary(user.workspaceId);
      return {
        ok: true,
        result: {
          jami: summary.total,
          tuzatilayotgan: summary.repairing,
          tayyor: summary.ready,
          tuzatilmadi: summary.unrepaired,
          topshirildi: summary.returned,
          shuOy: summary.thisMonth,
          oxirgiHaftaQabul: summary.weekReceived,
          oxirgiHaftaTopshirildi: summary.weekReturned,
        },
      };
    }

    if (name === 'get_recent_activity') {
      const logs = (await repo.activity(user.workspaceId)).slice(0, limitArg(args, 8, 20));
      return {
        ok: true,
        result: {
          harakatlar: logs.map((log) => ({
            kim: log.actorName,
            nimaQildi: actionText(log.action, log.toStatus),
            qurilma: log.equipmentName,
            buyurtma: log.orderNumber,
            vaqt: log.createdAt,
          })),
        },
      };
    }

    if (name === 'get_today_intake') {
      const [page, directory] = await Promise.all([
        // Every tool result stays in the live session context and is billed as
        // input on later turns, so only a short list is returned. The total
        // (`soni`) is still exact.
        repo.listEquipment(user.workspaceId, {
          created: 'today',
          limit: 25,
          sort: 'newest',
        }),
        repo.organizationDirectory(user.workspaceId),
      ]);
      const districtNames = new Map(directory.districts.map((item) => [item.id, item.name]));
      return {
        ok: true,
        result: {
          soni: page.total,
          korsatilgan: page.items.length,
          qurilmalar: page.items.map((item) => ({
            buyurtma: item.orderNumber,
            qurilma: item.name,
            kimQabulQildi: item.createdByName,
            tuman: item.organizationDistrictId
              ? (districtNames.get(item.organizationDistrictId) ?? null)
              : null,
            tashkilot: item.organizationName,
            vaqt: item.createdAt,
            holat: item.status,
          })),
        },
      };
    }

    if (name === 'get_breakdown_analysis') {
      const [directory, page] = await Promise.all([
        repo.organizationDirectory(user.workspaceId),
        repo.listEquipment(user.workspaceId, { limit: 2000, sort: 'newest' }),
      ]);
      const analysis = analyzeBreakdowns(page.items, directory);
      return {
        ok: true,
        result: {
          jami: analysis.total,
          tumanlar: analysis.topDistricts,
          tashkilotlar: analysis.topOrganizations,
          qurilmaTurlari: analysis.topKinds,
          nosozlikTurlari: analysis.topIssues,
          namunalar: analysis.samples.map((sample) => ({
            qurilma: sample.name,
            nosozlik: sample.issue,
            tuman: sample.district,
            tashkilot: sample.organization,
          })),
        },
      };
    }

    if (name === 'get_equipment_search') {
      const query = z.string().min(1).max(120).safeParse(args.query);
      if (!query.success) return failure('Qidiruv matnini kiriting.');
      const page = await repo.listEquipment(user.workspaceId, {
        search: query.data,
        limit: limitArg(args, 5, 10),
        sort: 'newest',
      });
      return {
        ok: true,
        result: {
          topildi: page.total,
          qurilmalar: page.items.map((item) => ({
            equipment_id: item.id,
            buyurtma: item.orderNumber,
            qurilma: item.name,
            tashkilot: item.organizationName,
            nosozlik: item.issue,
            holat: item.status,
            kimQabulQildi: item.createdByName,
          })),
        },
      };
    }
    if (name === 'get_organizations') {
      const query = z.string().max(120).optional().safeParse(args.query);
      const districtId = z.string().max(64).optional().safeParse(args.district_id);
      const district = districtId.success && districtId.data ? districtId.data : null;
      const queryText = query.success && query.data ? query.data : '';
      const [saved, directory] = await Promise.all([
        repo.organizations(user.workspaceId),
        repo.organizationDirectory(user.workspaceId),
      ]);
      const districtNames = new Map(directory.districts.map((item) => [item.id, item.name]));
      const seen = new Set<string>();
      const organizations = [
        ...saved.map((item) => ({
          id: item.id,
          name: item.name,
          districtId: item.districtId ?? null,
          district: item.districtId ? (districtNames.get(item.districtId) ?? null) : null,
          qurilmaSoni: item.equipmentCount,
          manba: 'saved' as const,
        })),
        ...directory.institutions.map((item) => ({
          id: item.id,
          name: item.name,
          districtId: item.districtId,
          district: districtNames.get(item.districtId) ?? null,
          qurilmaSoni: null,
          manba: 'directory' as const,
        })),
      ]
        .filter((item) => {
          if (!seen.has(normalizeOrganizationName(item.name))) {
            seen.add(normalizeOrganizationName(item.name));
            return true;
          }
          return false;
        })
        .filter((item) => !district || item.districtId === district)
        .filter(
          (item) =>
            !queryText ||
            normalizeOrganizationName(item.name).includes(normalizeOrganizationName(queryText)),
        )
        .slice(0, 40);
      return { ok: true, result: { tashkilotlar: organizations } };
    }

    if (name === 'get_organization_devices') {
      const organizationId = z.string().max(80).optional().safeParse(args.organization_id);
      const organizationName = z.string().max(160).optional().safeParse(args.organization_name);
      const query = z.string().max(120).optional().safeParse(args.query);
      const targetId = organizationId.success && organizationId.data ? organizationId.data : '';
      const targetName =
        organizationName.success && organizationName.data ? organizationName.data : '';
      if (!targetId && !targetName) return failure('Tashkilot IDsi yoki nomini bering.');
      const [saved, directory, page] = await Promise.all([
        repo.organizations(user.workspaceId),
        repo.organizationDirectory(user.workspaceId),
        repo.listEquipment(user.workspaceId, { limit: 2000, sort: 'newest' }),
      ]);
      const allOrganizations = [
        ...saved.map((item) => ({ id: item.id, name: item.name, districtId: item.districtId })),
        ...directory.institutions.map((item) => ({
          id: item.id,
          name: item.name,
          districtId: item.districtId,
        })),
      ];
      const target = targetId
        ? allOrganizations.find((item) => item.id === targetId)
        : allOrganizations.find(
            (item) =>
              normalizeOrganizationName(item.name) === normalizeOrganizationName(targetName),
          );
      if (!target) return failure('Bu tashkilot topilmadi. Avval get_organizations chaqiring.');
      const need = normalizeOrganizationName(query.success ? (query.data ?? '') : '');
      const items = page.items
        .filter(
          (item) =>
            normalizeOrganizationName(item.organizationName) ===
            normalizeOrganizationName(target.name),
        )
        .filter(
          (item) =>
            !need ||
            normalizeOrganizationName(`${item.name} ${item.issue} ${item.orderNumber}`).includes(
              need,
            ),
        )
        .slice(0, limitArg(args, 10, 20));
      return {
        ok: true,
        result: {
          tashkilot: target.name,
          soni: items.length,
          qurilmalar: items.map((item) => ({
            buyurtma: item.orderNumber,
            qurilma: item.name,
            nosozlik: item.issue,
            holat: item.status,
            vaqt: item.createdAt,
            kimQabulQildi: item.createdByName,
          })),
        },
      };
    }

    if (name === 'get_equipment_by_order') {
      const code = z.string().min(1).max(80).safeParse(args.code);
      if (!code.success) return failure('Buyurtma raqamini ayting yoki yozing.');
      const [record, workspace] = await Promise.all([
        repo.findByCode(user.workspaceId, code.data.trim()),
        repo.getWorkspace(user.workspaceId),
      ]);
      if (!record) return failure('Bu buyurtma raqami topilmadi.');
      return {
        ok: true,
        result: {
          equipment_id: record.id,
          buyurtma: record.orderNumber,
          qurilma: record.name,
          holat: record.status,
          izoh: record.repairNote,
          nosozlik: record.issue,
          tashkilot: record.organizationName,
          kimQabulQildi: record.createdByName,
          tuzatishRasmiSoni: record.photos.length,
          topshirishRasmiSoni: record.receipts.length,
          topshirishRasmiMajburiy: workspace.requireHandoverPhoto,
          version: record.version,
        },
      };
    }

    if (name === 'update_equipment') {
      const code = z.string().min(1).max(80).safeParse(args.code);
      const version = z.number().int().min(1).safeParse(args.version);
      if (!code.success || !version.success)
        return failure('Buyurtma raqami va version kerak. Avval qurilmani oching.');
      const status = z
        .enum(['repairing', 'ready', 'unrepaired', 'returned'])
        .optional()
        .safeParse(args.status);
      const repairNote = z.string().max(2000).optional().safeParse(args.repair_note);
      const receiptIds = z.array(z.string().uuid()).max(10).optional().safeParse(args.receipt_ids);
      if (!status.success || !repairNote.success || !receiptIds.success)
        return failure('Holat yoki izoh noto‘g‘ri formatda.');
      const [record, workspace] = await Promise.all([
        repo.findByCode(user.workspaceId, code.data.trim()),
        repo.getWorkspace(user.workspaceId),
      ]);
      if (!record) return failure('Bu buyurtma raqami topilmadi.');
      if (record.version !== version.data)
        return failure('Qurilma boshqa xodim tomonidan yangilandi. Qaytadan oching.');
      const nextStatus: EquipmentStatus = status.data ?? record.status;
      const hasReceipt = (receiptIds.data?.length ?? 0) > 0 || record.receipts.length > 0;
      if (nextStatus === 'returned' && workspace.requireHandoverPhoto && !hasReceipt)
        return failure(
          'Topshirish rasmi majburiy. Qurilma kartochkasini ochib, topshirish rasmini yuklang, keyin holatni saqlang.',
          { equipment_id: record.id, talab: 'topshirish_rasmi' },
        );
      const updated = await repo.updateEquipment(user, record.id, {
        version: version.data,
        ...(status.data !== undefined ? { status: status.data } : {}),
        ...(repairNote.data !== undefined ? { repairNote: repairNote.data } : {}),
        ...(receiptIds.data !== undefined ? { receiptIds: receiptIds.data } : {}),
      });
      return {
        ok: true,
        result: {
          saved: true,
          equipment_id: updated.id,
          buyurtma: updated.orderNumber,
          holat: updated.status,
          izoh: updated.repairNote,
        },
      };
    }
    if (name === 'stage_equipment') {
      const parsed = equipmentSchema.safeParse({
        name: args.name,
        phone: args.phone,
        serialNumber: typeof args.serialNumber === 'string' ? args.serialNumber : '',
        ownerName: typeof args.ownerName === 'string' ? args.ownerName : '',
        organizationName: typeof args.organizationName === 'string' ? args.organizationName : '',
        issue: typeof args.issue === 'string' ? args.issue : '',
        accessories: Array.isArray(args.accessories)
          ? args.accessories.filter((item): item is string => typeof item === 'string')
          : [],
        photoId: null,
      });
      if (!parsed.success)
        return failure('Qurilma ma’lumotlari yetarli emas. Nomi va haqiqiy telefon raqami kerak.');
      return {
        ok: true,
        result: {
          requiresConfirmation: true,
          saved: false,
          qurilma: parsed.data.name,
          draft: parsed.data,
        },
      };
    }

    if (name === 'print_label') {
      if (args.confirm !== true)
        return failure('Chop etish uchun avval foydalanuvchidan ruxsat so‘rang.');
      const code = z.string().max(80).optional().safeParse(args.code);
      const workspace = await repo.getWorkspace(user.workspaceId);
      let print: AiPrintPayload;
      if (code.success && code.data?.trim()) {
        const record = await repo.findByCode(user.workspaceId, code.data.trim());
        if (!record) return failure('Bu buyurtma raqami topilmadi.');
        print = {
          orderNumber: record.orderNumber,
          shortId: record.shortId,
          publicToken: record.publicToken,
          name: record.name,
          ownerName: record.ownerName,
          phone: formatPhone(record.phone),
          workspaceName: workspace.name,
          logoUrl: workspace.logoUrl ?? null,
        };
      } else {
        const nameValue = typeof args.name === 'string' ? args.name.trim() : '';
        const phoneValue = typeof args.phone === 'string' ? args.phone.trim() : '';
        if (!nameValue || !phoneValue)
          return failure('Draft yorliq uchun apparat nomi va telefon raqami kerak.');
        print = {
          ...draftPrintPayload(
            {
              name: nameValue,
              phone: phoneValue,
              ownerName: typeof args.ownerName === 'string' ? args.ownerName : '',
              orderNumber: typeof args.orderNumber === 'string' ? args.orderNumber : '',
            },
            workspace,
          ),
          phone: formatPhone(phoneValue),
        };
      }
      return { ok: true, result: { print, qurilma: print.name, saqlangan: false } };
    }
  } catch {
    return failure('Statistik ma’lumot o‘qib bo‘lmadi. Qaytadan urinib ko‘ring.');
  }

  return failure('So‘ralgan AI amali qo‘llab-quvvatlanmaydi.');
}
