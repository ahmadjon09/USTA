import 'server-only';
import { z } from 'zod';
import type { User } from '@/lib/types';
import { WORKSPACE_AI_FUNCTIONS } from '@/lib/workspace-ai';
import { analyzeBreakdowns } from '@/lib/workspace-analytics';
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

function failure(error: string): WorkspaceAiToolResult {
  return { ok: false, error, result: { ok: false, error } };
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
        repo.listEquipment(user.workspaceId, {
          created: 'today',
          limit: 100,
          sort: 'newest',
        }),
        repo.organizationDirectory(user.workspaceId),
      ]);
      const districtNames = new Map(directory.districts.map((item) => [item.id, item.name]));
      return {
        ok: true,
        result: {
          soni: page.total,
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
  } catch {
    return failure('Statistik ma’lumot o‘qib bo‘lmadi. Qaytadan urinib ko‘ring.');
  }

  return failure('So‘ralgan AI amali qo‘llab-quvvatlanmaydi.');
}
