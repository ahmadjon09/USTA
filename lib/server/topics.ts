import 'server-only';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import {
  TOPICS_DISTRICT,
  TOPICS_ALL_ORGANIZATIONS,
  TOPIC_CONTRACT_FILTERS,
  type TopicContract,
  TOPICS_NO_ORGANIZATION,
  TOPICS_RECENT_SIZE,
  TOPICS_UNASSIGNED,
  TOPIC_MESSAGE_PAGE_SIZE,
  type TopicDevice,
  type TopicReadResult,
  type TopicsOverview,
} from '@/lib/topics';
import { EQUIPMENT_STATUSES, type Equipment, type Locale, type User } from '@/lib/types';
import { equipmentUpdateSchema } from '@/lib/validation';
import type { Repository } from './repository';
import { AppError, assert } from './errors';
import { isDemo } from './env';
import { rateLimit, readJson } from './security';
import { notifyTelegramOfTopicAction } from './telegram';
import { CrmService } from './service';

const district = z
  .union([z.literal(TOPICS_UNASSIGNED), z.string().max(64).regex(TOPICS_DISTRICT)])
  .transform((id) => (id === TOPICS_UNASSIGNED ? null : id));
const organization = z
  .union([z.literal(TOPICS_NO_ORGANIZATION), z.uuid()])
  .transform((id) => (id === TOPICS_NO_ORGANIZATION ? null : id));
const threadScope = z.object({ district, organization }).strict();
const query = z.string().trim().max(160);
const patch = equipmentUpdateSchema
  .pick({ version: true, status: true, repairNote: true, receiptIds: true })
  .refine(
    (input) =>
      input.status !== undefined ||
      input.repairNote !== undefined ||
      input.receiptIds !== undefined,
    'Saqlash uchun holat yoki ta’mir izohini o‘zgartiring',
  );

const contractPatch = z
  .object({
    issued: z.boolean(),
    note: z.string().trim().max(2000).optional(),
    /** Administrator explicitly re-issues a contract; the server chooses its date. */
    correct: z.literal(true).optional(),
  })
  .strict();

function aiFields(item: Equipment) {
  return {
    modelAi: item.modelAi ?? null,
    descriptionAi: item.descriptionAi ?? null,
    aiStatus: item.aiStatus ?? 'none',
    aiUpdatedAt: item.aiUpdatedAt ?? null,
    aiSource: item.aiSource ?? null,
    aiActorId: item.aiActorId ?? null,
    aiActorName: item.aiActorName ?? null,
    aiActorPhone: item.aiActorPhone ?? null,
    aiClientId: item.aiClientId ?? null,
    aiClientName: item.aiClientName ?? null,
    aiReviewerId: item.aiReviewerId ?? null,
    aiReviewerName: item.aiReviewerName ?? null,
    aiReviewerPhone: item.aiReviewerPhone ?? null,
  };
}

function detail(item: Equipment, contract: TopicContract | null): TopicDevice {
  const {
    id,
    name,
    orderNumber,
    serialNumber,
    ownerName,
    phone,
    organizationId,
    organizationName,
    organizationDistrictId,
    status,
    issue,
    repairNote,
    createdAt,
    updatedAt,
    breakdownAt,
    repairedAt,
    unrepairedAt,
    returnedAt,
    photos,
    receipts,
    photoUrl,
    accessories,
    createdByName,
    version,
  } = item;
  return {
    id,
    name,
    orderNumber,
    serialNumber,
    ownerName,
    phone,
    organizationId,
    organizationName,
    organizationDistrictId,
    status,
    issue,
    repairNote: repairNote ?? '',
    createdAt,
    updatedAt,
    breakdownAt,
    repairedAt,
    unrepairedAt,
    returnedAt,
    photos,
    receipts,
    photoUrl,
    accessories,
    createdByName,
    version,
    ...aiFields(item),
    aiActions: item.aiActions ?? [],
    contract,
    history: (item.logs ?? []).map(
      ({ id, action, createdAt, actorName, fromStatus, toStatus, changes }) => {
        const after = changes?.after as { repairNote?: unknown; issue?: unknown } | undefined;
        return {
          id,
          action,
          createdAt,
          actorName,
          fromStatus,
          toStatus,
          ...(typeof after?.repairNote === 'string' && { repairNote: after.repairNote }),
          ...(typeof after?.issue === 'string' && { issue: after.issue }),
        };
      },
    ),
  };
}

/** Share the existing authentication, origin gate and no-store response policy. */
export async function handleTopicsRequest(
  request: Request,
  url: URL,
  path: string,
  user: User,
  repo: Repository,
) {
  assert(
    user.role === 'admin',
    403,
    'Tumanlar lentasi faqat administratorlar uchun.',
    'TOPICS_ADMIN_ONLY',
  );
  const wid = user.workspaceId;
  const svc = new CrmService(repo, { user, source: 'web' });
  const params = url.searchParams;
  try {
    if (path === '/api/topics' && request.method === 'GET') {
      const [workspace, districts, recent] = await Promise.all([
        repo.getWorkspace(wid),
        repo.topicDistricts(user),
        repo.topicMessages(user, { limit: TOPICS_RECENT_SIZE }),
      ]);
      const { id, workspaceId, fullName, role, avatarUrl } = user;
      return NextResponse.json({
        viewer: { id, workspaceId, fullName, role, avatarUrl },
        workspaceName: workspace.name,
        requireHandoverPhoto: workspace.requireHandoverPhoto,
        locale: topicsLocale(request.headers.get('cookie') ?? ''),
        demo: isDemo(),
        districts,
        recent: recent.items,
      } satisfies TopicsOverview);
    }
    if (path === '/api/topics/organizations' && request.method === 'GET') {
      return NextResponse.json(
        await repo.topicOrganizations(
          user,
          district.parse(params.get('district')),
          z.coerce
            .number()
            .int()
            .min(1)
            .max(10_000)
            .parse(params.get('page') ?? 1),
          query.parse(params.get('q') ?? ''),
        ),
      );
    }
    if (path === '/api/topics/contracts' && request.method === 'GET') {
      // A workspace-wide list for the feed's contract-issued workflow. It uses
      // the same tenant-scoped, keyset-paginated query as a district thread.
      return NextResponse.json(
        await repo.topicMessages(user, {
          contract: 'issued',
          before: z
            .string()
            .regex(/^\d{1,16}$/)
            .optional()
            .parse(params.get('before') ?? undefined),
          search: query.parse(params.get('q') ?? ''),
          status: z
            .enum(EQUIPMENT_STATUSES)
            .optional()
            .parse(params.get('status') ?? undefined),
          limit: TOPIC_MESSAGE_PAGE_SIZE,
        }),
      );
    }
    if (path === '/api/topics/messages' && request.method === 'GET') {
      return NextResponse.json(
        await repo.topicMessages(user, {
          scope: {
            districtId: district.parse(params.get('district')),
            organizationId:
              params.get('organization') === TOPICS_ALL_ORGANIZATIONS
                ? undefined
                : organization.parse(params.get('organization')),
          },
          before: z
            .string()
            .regex(/^\d{1,16}$/)
            .optional()
            .parse(params.get('before') ?? undefined),
          search: query.parse(params.get('q') ?? ''),
          status: z
            .enum(EQUIPMENT_STATUSES)
            .optional()
            .parse(params.get('status') ?? undefined),
          contract: z
            .enum(TOPIC_CONTRACT_FILTERS)
            .optional()
            .parse(params.get('contract') ?? undefined),
          limit: TOPIC_MESSAGE_PAGE_SIZE,
        }),
      );
    }
    if (path === '/api/topics/read' && request.method === 'POST') {
      const scope = threadScope.parse(await readJson(request));
      await rateLimit(request, 'PUBLIC_LIMITER', 'topics-read:' + user.id);
      const through = new Date().toISOString();
      const marked = await repo.markTopicScopeRead(
        user,
        {
          districtId: scope.district,
          organizationId: scope.organization,
        },
        through,
      );
      return NextResponse.json({ marked, through } satisfies TopicReadResult);
    }
    const aiAction = path.match(/^\/api\/topics\/devices\/([^/]+)\/ai\/(approve|reject)$/);
    if (aiAction && request.method === 'POST') {
      const id = z.uuid().parse(aiAction[1]);
      if (aiAction[2] === 'approve') return NextResponse.json(await svc.approveAi(id));
      return NextResponse.json({
        equipment: await svc.rejectAi(id),
        applied: { name: false, issue: false },
      });
    }
    const contract = path.match(/^\/api\/topics\/devices\/([^/]+)\/contract$/);
    if (contract && request.method === 'PATCH') {
      const id = z.uuid().parse(contract[1]);
      const input = contractPatch.parse(await readJson(request));
      const saved = await svc.setDeviceContract(id, input);
      return NextResponse.json({ contract: saved });
    }
    const device = path.match(/^\/api\/topics\/devices\/([^/]+)$/);
    if (device && (request.method === 'POST' || request.method === 'PATCH')) {
      const id = z.uuid().parse(device[1]);
      if (request.method === 'POST') {
        // An intentional open, not a speculative fetch or a list read.
        await rateLimit(request, 'PUBLIC_LIMITER', 'topics-view:' + user.id);
        const [item, currentContract] = await Promise.all([
          repo.getEquipment(wid, id),
          repo.getTopicContract(wid, id),
        ]);
        assert(item, 404, 'Qurilma topilmadi', 'NOT_FOUND');
        await repo.markTopicRead(user, item.id, item.version);
        notifyTelegramOfTopicAction(user, { action: 'viewed', orderNumber: item.orderNumber });
        return NextResponse.json(detail(item, currentContract));
      }
      const input = patch.parse(await readJson(request));
      const currentContract = await repo.getTopicContract(wid, id);
      const item = await svc.updateDevice(id, input);
      notifyTelegramOfTopicAction(user, {
        action: 'updated',
        orderNumber: item.orderNumber,
        status: input.status === undefined ? undefined : item.status,
        hasRepairNote: input.repairNote !== undefined,
        hasReceipt: input.receiptIds !== undefined,
      });
      // A read-receipt failure must not report an already-committed repair as failed.
      await repo.markTopicRead(user, item.id, item.version).catch(() => {
        console.warn('[Topics] Could not update read receipt');
      });
      return NextResponse.json(detail(item, currentContract));
    }
    throw new AppError(404, 'API yo‘li topilmadi', 'NOT_FOUND');
  } catch (error) {
    if (
      error instanceof Error &&
      /no such table: (?:topic_reads|topic_contracts|service_districts)\b/.test(error.message)
    )
      throw new AppError(
        503,
        'Tumanlar lentasi uchun ma’lumotlar bazasini yangilash kerak.',
        'TOPICS_NOT_CONFIGURED',
      );
    throw error;
  }
}

function topicsLocale(cookie: string): Locale {
  const value = /(?:^|;\s*)xolt_locale=(cyrl|ru)(?:;|$)/.exec(cookie)?.[1];
  return value === 'cyrl' || value === 'ru' ? value : 'latn';
}
