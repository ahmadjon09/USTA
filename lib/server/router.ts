import 'server-only';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { withRepository, type Repository } from './repository';
import { authenticatedUser, issueSession, signedOutResponse, verifiedSessionId } from './auth';
import { applyCors, checkOrigin, rateLimit, readJson, readBounded } from './security';
import { sniffImage } from './imgbb';
import { readUploadImage, storeImage } from './image-store';
import { bootstrap } from './bootstrap';
import { assert, AppError } from './errors';
import { DUMMY_PASSWORD_HASH, hashPassword, verifyPassword } from './password';
import {
  equipmentSchema,
  equipmentUpdateSchema,
  phoneSchema,
  passwordChangeSchema,
  profileSchema,
  workerSchema,
  workerPasswordSchema,
  settingsSchema,
  organizationSchema,
  sparePartsSchema,
} from '@/lib/validation';
import { EQUIPMENT_STATUSES } from '@/lib/types';
import type { EquipmentStatus, ExportFilter, Upload, User } from '@/lib/types';
import { exportDateRange, isIsoDate } from '@/lib/date-range';
import {
  NO_DISTRICT,
  STATISTICS_PERIODS,
  STATISTICS_MAX_NAME_PAGE,
  type StatisticsResponse,
} from '@/lib/admin-metrics';
import { TOPICS_CONTEXT_HEADER, TOPICS_ORIGIN, topicViewerKey } from '@/lib/topics';
import { handleTopicsRequest } from './topics';
import { notifyTelegramOfIntake } from './telegram';
import { CrmService } from './service';
import { extractFieldsFromTranscript } from './voice-assistant';
import { streamFillFromTranscript } from './voice-fill';
import { draftFieldText } from './ai-text';
import { looksLikeAudioPayload } from '@/lib/voice-fill';
import { isPublicApi, normalizePath } from '@/lib/security-policy';
const uuid = z.string().uuid();
function admin(user: User) {
  assert(user.role === 'admin', 403, 'Bu amal faqat administrator uchun', 'FORBIDDEN');
}
async function dispatch(request: Request, repo: Repository): Promise<Response> {
  const url = new URL(request.url),
    path = normalizePath(url.pathname),
    method = request.method;
  if (path === '/api/auth/login' && method === 'POST') {
    const input = z
      .object({ phone: phoneSchema, password: z.string().min(1).max(128) })
      .strict()
      .parse(await readJson(request));
    await rateLimit(request, 'AUTH_LIMITER', 'account:' + input.phone);
    const found = await repo.userByPhone(input.phone);
    const valid = await verifyPassword(input.password, found?.passwordHash ?? DUMMY_PASSWORD_HASH);
    assert(
      found && valid && found.active,
      401,
      'Telefon raqami yoki parol noto‘g‘ri',
      'INVALID_CREDENTIALS',
    );
    const { passwordHash: _hash, ...user } = found;
    return issueSession(user, repo);
  }
  if (path === '/api/auth/logout' && method === 'POST') {
    const sid = await verifiedSessionId(request);
    const expected = request.headers.get(TOPICS_CONTEXT_HEADER);
    if (expected && sid) {
      const live = await authenticatedUser(request, repo, true);
      assert(
        !live || expected === topicViewerKey(live),
        409,
        'Seans o‘zgardi. Ilovani qayta oching.',
        'SESSION_CHANGED',
      );
    }
    if (sid) await repo.deleteSession(sid);
    return signedOutResponse();
  }
  // Token-scoped device photo. Resolving the token (never an upload id) means a
  // customer link can only reach its own device photo, and the customer finally
  // sees the picture of the device they handed in.
  const publicImage = path.match(/^\/api\/public\/([a-zA-Z0-9_-]{32})\/(photo|avatar)$/);
  if (publicImage && method === 'GET') {
    const [, token, kind] = publicImage;
    const upload =
      kind === 'avatar'
        ? await repo.publicAvatarUpload(token)
        : await repo.publicPhotoUpload(token);
    assert(upload, 404, 'Rasm topilmadi');
    const etag = `"${upload.id}"`;
    if (request.headers.get('if-none-match') === etag) {
      return new Response(null, {
        status: 304,
        headers: {
          ETag: etag,
          'Cache-Control': 'public, max-age=300, stale-while-revalidate=3600',
          'X-Content-Type-Options': 'nosniff',
        },
      });
    }
    const stored = await readUploadImage(upload);
    assert(stored, 404, 'Rasm topilmadi');
    return new Response(stored.bytes as BodyInit, {
      headers: {
        'Content-Type': stored.mime,
        ETag: etag,
        'Cache-Control': 'public, max-age=300, stale-while-revalidate=3600',
        'X-Content-Type-Options': 'nosniff',
        'Content-Disposition': 'inline',
      },
    });
  }
  if (path.startsWith('/api/public/') && method === 'GET') {
    const token = path.slice('/api/public/'.length);
    assert(/^[a-zA-Z0-9_-]{32}$/.test(token), 404, 'Qurilma topilmadi');
    const item = await repo.publicEquipment(token);
    assert(item, 404, 'Qurilma topilmadi');
    const { id: _id, workspaceId: _wid, archivedAt: _archivedAt, ...safe } = item;
    return NextResponse.json(safe, {
      headers: {
        // Public token identifies exactly one public status view. A short
        // edge cache reduces repeat scans while keeping status freshness bounded.
        'Cache-Control': 'public, max-age=0, s-maxage=15, stale-while-revalidate=30',
        'CDN-Cache-Control': 'public, max-age=15, stale-while-revalidate=30',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  }
  // API authentication never uses the demo page auto-login fallback.
  const user = await authenticatedUser(request, repo, true);
  // Client page (`/api/public/<token>`) and login/logout are handled above.
  // Every other API is closed: no session is 403, not a public 401.
  assert(user, 403, 'Avval tizimga kiring', 'UNAUTHENTICATED');
  // An optional concurrency guard for tabs that remember a viewer. The
  // authenticated cookie, never this header, controls access and tenant scope.
  const expectedViewer = request.headers.get(TOPICS_CONTEXT_HEADER);
  assert(
    expectedViewer === null || expectedViewer === topicViewerKey(user),
    409,
    'Seans o‘zgardi. Ilovani qayta oching.',
    'SESSION_CHANGED',
  );
  const wid = user.workspaceId;
  // One service layer for web and MCP: permissions, attribution, audit.
  const svc = new CrmService(repo, { user, source: 'web' });
  if (path === '/api/topics' || path.startsWith('/api/topics/'))
    return handleTopicsRequest(request, url, path, user, repo);
  if (path === '/api/admin/statistics' && method === 'GET') {
    admin(user);
    const period = z.enum(STATISTICS_PERIODS).parse(url.searchParams.get('period') ?? 'all');
    const district = url.searchParams.get('district');
    const districtId =
      district === NO_DISTRICT
        ? null
        : district === null
          ? undefined
          : z
              .string()
              .max(64)
              .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
              .parse(district);
    const page = z.coerce
      .number()
      .int()
      .min(1)
      .max(STATISTICS_MAX_NAME_PAGE)
      .parse(url.searchParams.get('page') ?? 1);
    const range = exportDateRange(period) ?? undefined;
    const statistics = await repo.equipmentStatistics(wid, { range, districtId, page });
    return NextResponse.json({ ...statistics, period, district } satisfies StatisticsResponse);
  }
  if (path === '/api/bootstrap' && method === 'GET') {
    // The API payload also carries the district directory: native clients
    // have no SSR pass to receive it with, and the intake form needs the
    // district names (organizations only carry district ids).
    const [initial, organizationDirectory] = await Promise.all([
      bootstrap(repo, user),
      repo.organizationDirectory(wid),
    ]);
    return NextResponse.json({ ...initial, organizationDirectory });
  }
  // Text-only voice fill: audio is transcribed on the device and only the
  // transcript text reaches this server. `/api/ai/fill` (alias `/api/fill`)
  // streams Gemini field updates as SSE while the user speaks; the legacy
  // `/api/ai/voice` returns the same extraction as one JSON document.
  if ((path === '/api/ai/fill' || path === '/api/fill') && method === 'POST') {
    await rateLimit(request, 'PUBLIC_LIMITER', 'ai-fill:' + user.id);
    return streamFillFromTranscript(repo, wid, request);
  }
  // One-shot text drafting for a single form field (the AI button next to an input).
  if (path === '/api/ai/text' && method === 'POST') {
    await rateLimit(request, 'PUBLIC_LIMITER', 'ai-text:' + user.id);
    return NextResponse.json(await draftFieldText(repo, wid, await readJson(request)));
  }
  if (path === '/api/ai/voice' && method === 'POST') {
    await rateLimit(request, 'PUBLIC_LIMITER', 'ai-voice:' + user.id);
    const body = await readJson(request);
    assert(
      !looksLikeAudioPayload(body),
      400,
      'Ovoz fayli qabul qilinmaydi. Faqat transkript matni yuboring.',
      'TEXT_ONLY',
    );
    // Loose parse on purpose: the workspace-enabled check inside
    // extractFieldsFromTranscript must win over body validation, and an
    // empty/missing transcript is reported there as TRANSCRIPT_EMPTY.
    const input = z
      .object({
        transcript: z.string().max(2000).default(''),
        selectedDistrictId: z.string().trim().max(64).nullable().optional(),
      })
      .passthrough()
      .parse(body);
    return NextResponse.json(await extractFieldsFromTranscript(repo, wid, input));
  }
  if (path === '/api/me' && method === 'GET') return NextResponse.json(user);
  if (path === '/api/me' && method === 'PATCH')
    return NextResponse.json(await svc.updateMyProfile(profileSchema.parse(await readJson(request))));
  // Disconnect every MCP (ChatGPT) token of the signed-in account.
  if (path === '/api/me/mcp/revoke' && method === 'POST') {
    const revoked = await svc.disconnectMcp(null);
    return NextResponse.json({ ok: true, revoked });
  }
  if (path === '/api/me/password' && method === 'POST') {
    const { currentPassword, newPassword } = passwordChangeSchema.parse(await readJson(request));
    await rateLimit(request, 'AUTH_LIMITER', 'account:' + user.phone);
    const credential = await repo.userByPhone(user.phone);
    assert(credential, 404, 'Foydalanuvchi topilmadi');
    assert(
      await verifyPassword(currentPassword, credential.passwordHash),
      400,
      'Joriy parol noto‘g‘ri',
      'INVALID_PASSWORD',
    );
    // Same service as MCP: a password change revokes MCP tokens immediately.
    await svc.changeMyPassword(await hashPassword(newPassword));
    const currentSession = await verifiedSessionId(request);
    await repo.deleteUserSessions(user.id, currentSession ?? undefined);
    return NextResponse.json({ ok: true });
  }
  if (path === '/api/equipment' && method === 'GET') {
    const page = z.coerce
        .number()
        .int()
        .min(1)
        .max(1000)
        .parse(url.searchParams.get('page') ?? 1),
      limit = z.coerce
        .number()
        .int()
        .min(1)
        .max(32)
        .parse(url.searchParams.get('limit') ?? 8);
    const search = z
      .string()
      .max(160)
      .parse(url.searchParams.get('search') ?? '');
    const status = url.searchParams.get('status');
    if (status) z.enum(EQUIPMENT_STATUSES).parse(status);
    const sort = z.enum(['newest', 'oldest']).parse(url.searchParams.get('sort') ?? 'newest');
    const created = z
      .enum(['today', 'yesterday', 'thisMonth'])
      .optional()
      .parse(url.searchParams.get('created') ?? undefined);
    const archived = z
      .enum(['true', '1', 'false', '0'])
      .optional()
      .parse(url.searchParams.get('archived') ?? undefined);
    return NextResponse.json(
      await repo.listEquipment(wid, {
        page,
        limit,
        search,
        organizationId: uuid.optional().parse(url.searchParams.get('organizationId') ?? undefined),
        status: (status || undefined) as EquipmentStatus | undefined,
        sort,
        created,
        ...(archived === undefined ? {} : { archived: archived === 'true' || archived === '1' }),
      }),
    );
  }
  if (path === '/api/equipment' && method === 'POST') {
    const item = await svc.createDevice(equipmentSchema.parse(await readJson(request)));
    notifyTelegramOfIntake(wid, { name: item.name, orderNumber: item.orderNumber });
    return NextResponse.json(item, { status: 201 });
  }
  const eq = path.match(/^\/api\/equipment\/([^/]+)$/);
  if (eq) {
    const id = uuid.parse(eq[1]);
    if (method === 'GET') {
      const includeArchived = ['true', '1'].includes(url.searchParams.get('archived') ?? '');
      const item = includeArchived
        ? await repo.getEquipment(wid, id, { includeArchived: true })
        : await repo.getEquipment(wid, id);
      assert(item, 404, 'Qurilma topilmadi');
      return NextResponse.json(item);
    }
    if (method === 'PATCH')
      return NextResponse.json(
        await svc.updateDevice(id, equipmentUpdateSchema.parse(await readJson(request))),
      );
    if (method === 'DELETE') {
      await svc.deleteDevice(id);
      return NextResponse.json({ ok: true });
    }
  }
  // AI/MCP review actions (see docs/MCP-SERVER.md). The MCP server can only
  // write draft fields; promoting a draft to the real record is an explicit
  // administrator action, audited in the repair history.
  const equipmentAi = path.match(/^\/api\/equipment\/([^/]+)\/ai\/(approve|reject)$/);
  if (equipmentAi && method === 'POST') {
    admin(user);
    const id = uuid.parse(equipmentAi[1]);
    if (equipmentAi[2] === 'approve') return NextResponse.json(await svc.approveAi(id));
    return NextResponse.json({
      equipment: await svc.rejectAi(id),
      applied: { name: false, issue: false },
    });
  }
  if (path === '/api/organizations' && method === 'GET')
    return NextResponse.json(
      await repo.organizations(
        wid,
        z
          .string()
          .max(160)
          .parse(url.searchParams.get('q') ?? ''),
      ),
    );
  const org = path.match(/^\/api\/organizations\/([^/]+)$/);
  if (org && method === 'PATCH') {
    const input = organizationSchema.parse(await readJson(request));
    const organization = await svc.updateOrganization(uuid.parse(org[1]), input);
    return NextResponse.json({ ok: true, organization });
  }
  if (path === '/api/spare-parts' && method === 'GET')
    return NextResponse.json(await repo.spareParts(wid));
  // Parts are typed by whoever receives the device, so any authenticated
  // worker may extend the list. Removing one is curated by an administrator.
  if (path === '/api/spare-parts' && method === 'POST')
    return NextResponse.json(
      await svc.rememberSpareParts(sparePartsSchema.parse(await readJson(request)).names),
      { status: 201 },
    );
  const sparePart = path.match(/^\/api\/spare-parts\/([^/]+)$/);
  if (sparePart && method === 'DELETE') {
    admin(user);
    await svc.deleteSparePart(uuid.parse(sparePart[1]));
    return NextResponse.json({ ok: true });
  }
  if (sparePart && method === 'PATCH') {
    admin(user);
    const input = z
      .object({
        name: z.string().trim().min(2).max(80).optional(),
        stockQuantity: z.number().int().min(0).nullable().optional(),
        price: z.number().int().min(0).nullable().optional(),
      })
      .strict()
      .parse(await readJson(request));
    return NextResponse.json(await svc.updateSparePart(uuid.parse(sparePart[1]), input));
  }
  if (path === '/api/suggestions/phones' && method === 'GET')
    return NextResponse.json(
      await repo.phoneSuggestions(
        wid,
        z
          .string()
          .max(30)
          .parse(url.searchParams.get('q') ?? ''),
      ),
    );
  if (path === '/api/workers' && method === 'GET') {
    admin(user);
    return NextResponse.json(await repo.workers(wid));
  }
  if (path === '/api/workers' && method === 'POST') {
    admin(user);
    const { password, ...input } = workerSchema.parse(await readJson(request));
    return NextResponse.json(
      await svc.createWorker({ ...input, passwordHash: await hashPassword(password) }),
      { status: 201 },
    );
  }
  const workerPassword = path.match(/^\/api\/workers\/([^/]+)\/password$/);
  if (workerPassword && (method === 'PATCH' || method === 'POST')) {
    admin(user);
    const id = uuid.parse(workerPassword[1]);
    const { password } = workerPasswordSchema.parse(await readJson(request));
    await svc.resetWorkerPassword(id, await hashPassword(password));
    return NextResponse.json({ ok: true });
  }
  const worker = path.match(/^\/api\/workers\/([^/]+)$/);
  if (worker && method === 'PATCH') {
    admin(user);
    const { active } = z
      .object({ active: z.boolean() })
      .strict()
      .parse(await readJson(request));
    await svc.setWorkerActive(uuid.parse(worker[1]), active);
    return NextResponse.json({ ok: true });
  }
  if (worker && method === 'DELETE') {
    admin(user);
    await svc.deleteWorker(uuid.parse(worker[1]));
    return NextResponse.json({ ok: true });
  }
  if (path === '/api/settings' && method === 'PATCH') {
    admin(user);
    return NextResponse.json(
      await svc.updateWorkspaceSettings(settingsSchema.parse(await readJson(request))),
    );
  }
  if (path === '/api/qr/resolve' && method === 'GET') {
    const code = z.string().trim().min(1).max(120).parse(url.searchParams.get('code'));
    const item = await repo.findByCode(wid, code);
    assert(item, 404, 'Bu kod bo‘yicha qurilma topilmadi');
    return NextResponse.json({
      id: item.id,
      ...(item.archivedAt ? { archived: true } : {}),
    });
  }
  if (path === '/api/export' && method === 'GET') {
    const cursor = url.searchParams.get('cursor');
    if (cursor)
      z.string()
        .regex(/^\d{1,18}$/)
        .parse(cursor);
    const snapshot = z.iso
      .datetime({ offset: true })
      .parse(url.searchParams.get('snapshot') ?? new Date().toISOString());
    // Excel filters: status plus an intake-date window. `range=all` keeps the
    // previous "everything up to this snapshot" behaviour for old clients.
    const status = z
      .enum(['all', ...EQUIPMENT_STATUSES])
      .parse(url.searchParams.get('status') ?? 'all');
    const range = z
      .enum(['all', 'month', 'year', 'custom'])
      .parse(url.searchParams.get('range') ?? 'all');
    // `from_date` / `to_date` are accepted as aliases of the shorter names.
    const dateParam = (name: string, alias: string) => {
      const value = url.searchParams.get(name) ?? url.searchParams.get(alias);
      if (!value) return null;
      assert(isIsoDate(value), 400, 'Sana YYYY-MM-DD formatida bo‘lsin', 'INVALID_DATE');
      return value;
    };
    const from = dateParam('from', 'from_date'),
      to = dateParam('to', 'to_date');
    if (range === 'custom') {
      assert(from, 400, 'Eksport uchun boshlanish sanasini tanlang', 'INVALID_DATE');
      assert(!to || to >= from, 400, 'Tugash sanasi boshlanishdan keyin bo‘lsin', 'INVALID_DATE');
    }
    const bounds = exportDateRange(range, from, to);
    const filter: ExportFilter = {
      ...(status === 'all' ? {} : { status: status as EquipmentStatus }),
      ...(bounds ?? {}),
    };
    return NextResponse.json(await repo.exportPage(wid, cursor, snapshot, filter));
  }
  if (path === '/api/uploads' && method === 'POST') {
    const bytes = await readBounded(request, 5 * 1024 * 1024 + 8192);
    const type = request.headers.get('content-type');
    assert(type && type.startsWith('multipart/form-data'), 415, 'multipart/form-data format kerak');
    const form = await new Response(bytes as BodyInit, {
      headers: { 'Content-Type': type },
    }).formData();
    const file = form.get('image');
    assert(file instanceof File, 400, 'Rasm tanlanmagan');
    assert(file.size > 0 && file.size <= 5 * 1024 * 1024, 413, 'Rasm 5 MB dan oshmasin');
    const kind = z.enum(['equipment', 'receipt', 'avatar']).parse(form.get('kind'));
    assert(
      request.headers.get('origin') !== TOPICS_ORIGIN || kind === 'receipt',
      403,
      'Bu amal lentada ruxsat etilmagan',
      'FORBIDDEN',
    );
    const image = new Uint8Array(await file.arrayBuffer());
    const mime = sniffImage(image);
    assert(mime, 415, 'Faqat JPEG, PNG yoki WebP rasm tanlang');
    const id = crypto.randomUUID();
    // R2 is tried first, then imgbb (when a key exists), then the D1 row. The
    // chain only fails when all three refuse, so an imgbb outage - or a
    // deployment without IMGBB_API_KEY - no longer blocks device registration.
    const stored = await storeImage({ id, workspaceId: wid, bytes: image, mime, kind });
    const upload: Upload = {
      id,
      workspaceId: wid,
      ownerId: user.id,
      kind,
      mime,
      size: file.size,
      url: stored.url,
      path: stored.path ?? null,
      data: stored.data,
      storage: stored.storage,
    };
    await repo.saveUpload(upload);
    return NextResponse.json({ id, url: upload.path ?? upload.url }, { status: 201 });
  }
  const image = path.match(/^\/api\/images\/([^/]+)$/);
  if (image && method === 'GET') {
    const upload = await repo.getUpload(wid, uuid.parse(image[1]));
    assert(upload, 404, 'Rasm topilmadi');
    const etag = `"${upload.id}"`;
    if (request.headers.get('if-none-match') === etag) {
      return new Response(null, {
        status: 304,
        headers: {
          ETag: etag,
          'Cache-Control': 'private, max-age=31536000, immutable',
          'X-Content-Type-Options': 'nosniff',
        },
      });
    }
    const stored = await readUploadImage(upload);
    assert(stored, 502, 'Rasmni olib bo‘lmadi');
    return new Response(stored.bytes as BodyInit, {
      headers: {
        'Content-Type': stored.mime,
        ETag: etag,
        'Cache-Control': 'private, max-age=31536000, immutable',
        'X-Content-Type-Options': 'nosniff',
        'Content-Disposition': 'inline',
      },
    });
  }
  throw new AppError(404, 'API yo‘li topilmadi', 'NOT_FOUND');
}
/**
 * Map D1/SQLite constraint failures onto API responses. D1 surfaces trigger
 * `RAISE(ABORT, 'CODE')` messages and UNIQUE violations as plain error text.
 */
function dbFailure(error: unknown): 'LAST_ADMIN' | 'HANDOVER_PHOTO_REQUIRED' | 'DUPLICATE' | null {
  const message = String((error as { message?: string })?.message ?? '');
  if (message.includes('LAST_ADMIN')) return 'LAST_ADMIN';
  if (message.includes('HANDOVER_PHOTO_REQUIRED')) return 'HANDOVER_PHOTO_REQUIRED';
  if (/UNIQUE constraint failed/i.test(message)) return 'DUPLICATE';
  return null;
}
export async function handleRequest(request: Request): Promise<Response> {
  const requestId = crypto.randomUUID();
  let response: Response;
  try {
    checkOrigin(request);
    if (request.method === 'OPTIONS') {
      response = new Response(null, { status: 204 });
    } else {
      const path = normalizePath(new URL(request.url).pathname);
      // Fail closed before opening a repository, including when middleware is
      // bypassed by an adapter. CORS/Origin and cookie presence are not auth.
      // dispatch additionally checks that the session is still active in D1.
      if (!isPublicApi(path, request.method)) {
        assert(await verifiedSessionId(request), 403, 'Avval tizimga kiring', 'UNAUTHENTICATED');
      }
      if (path === '/api/auth/login') await rateLimit(request, 'AUTH_LIMITER');
      if (path === '/api/uploads') await rateLimit(request, 'UPLOAD_LIMITER');
      if (path.startsWith('/api/public/')) await rateLimit(request, 'PUBLIC_LIMITER');
      response = await withRepository((repo) => dispatch(request, repo));
    }
  } catch (error) {
    if (error instanceof z.ZodError)
      response = NextResponse.json(
        {
          error: 'Ma’lumotlarni tekshiring',
          code: 'VALIDATION_ERROR',
          fields: error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
        },
        { status: 400 },
      );
    else if (error instanceof AppError)
      response = NextResponse.json(
        { error: error.message, code: error.code },
        { status: error.status },
      );
    else if (dbFailure(error) === 'LAST_ADMIN')
      response = NextResponse.json(
        {
          error: 'Bu amal cheklangan. Oxirgi administratorni o‘chirish mumkin emas.',
          code: 'CONSTRAINT',
        },
        { status: 409 },
      );
    else if (dbFailure(error) === 'HANDOVER_PHOTO_REQUIRED')
      response = NextResponse.json(
        { error: 'Topshirish rasmi majburiy', code: 'HANDOVER_PHOTO_REQUIRED' },
        { status: 400 },
      );
    else if (dbFailure(error) === 'DUPLICATE')
      response = NextResponse.json(
        { error: 'Bu ma’lumot allaqachon mavjud', code: 'DUPLICATE' },
        { status: 409 },
      );
    else {
      console.error('[API]', requestId, {
        name: (error as Error).name,
        code: (error as { code?: string }).code,
      });
      response = NextResponse.json(
        { error: 'Serverda xatolik. Qayta urinib ko‘ring.', code: 'INTERNAL_ERROR', requestId },
        { status: 500 },
      );
    }
  }
  if (!response.headers.has('Cache-Control')) {
    response.headers.set('Cache-Control', 'private, no-store, max-age=0');
    response.headers.set('CDN-Cache-Control', 'no-store');
    response.headers.set('Cloudflare-CDN-Cache-Control', 'no-store');
  }
  response.headers.set('Vary', 'Cookie, Origin');
  response.headers.set('X-Request-ID', requestId);
  response.headers.set('X-Content-Type-Options', 'nosniff');
  response.headers.set('X-Frame-Options', 'DENY');
  response.headers.set('Cross-Origin-Resource-Policy', 'same-origin');
  applyCors(request, response);
  if (response.status === 429) response.headers.set('Retry-After', '60');
  return response;
}
