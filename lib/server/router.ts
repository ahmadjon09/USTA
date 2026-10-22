import 'server-only';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { withRepository, type Repository } from './repository';
import { authenticatedUser, issueSession, signedOutResponse, verifiedSessionId } from './auth';
import { checkOrigin, rateLimit, readJson, readBounded, safeImgbbUrl } from './security';
import { sniffImage, uploadToImgbb } from './imgbb';
import { bootstrap } from './bootstrap';
import { assert, AppError } from './errors';
import { isDemo, runtimeEnv } from './env';
import { DUMMY_PASSWORD_HASH, hashPassword, verifyPassword } from './password';
import {
  equipmentSchema,
  equipmentUpdateSchema,
  phoneSchema,
  passwordChangeSchema,
  profileSchema,
  workerSchema,
  settingsSchema,
  organizationSchema,
} from '@/lib/validation';
import type { EquipmentStatus, Upload, User } from '@/lib/types';
const uuid = z.string().uuid();
function admin(user: User) {
  assert(user.role === 'admin', 403, 'Bu amal faqat administrator uchun', 'FORBIDDEN');
}
async function dispatch(request: Request, repo: Repository): Promise<Response> {
  const url = new URL(request.url),
    path = url.pathname.replace(/\/$/, ''),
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
    if (sid) await repo.deleteSession(sid);
    return signedOutResponse();
  }
  if (path.startsWith('/api/public/') && method === 'GET') {
    const token = path.slice('/api/public/'.length);
    assert(/^[a-zA-Z0-9_-]{32}$/.test(token), 404, 'Qurilma topilmadi');
    const item = await repo.publicEquipment(token);
    assert(item, 404, 'Qurilma topilmadi');
    const { id: _id, workspaceId: _wid, ...safe } = item;
    return NextResponse.json(safe);
  }
  const user = await authenticatedUser(request, repo);
  assert(user, 401, 'Avval tizimga kiring', 'UNAUTHENTICATED');
  const wid = user.workspaceId;
  if (path === '/api/bootstrap' && method === 'GET')
    return NextResponse.json(await bootstrap(repo, user));
  if (path === '/api/me' && method === 'GET') return NextResponse.json(user);
  if (path === '/api/me' && method === 'PATCH')
    return NextResponse.json(
      await repo.updateProfile(user, profileSchema.parse(await readJson(request))),
    );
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
    await repo.updatePassword(user.id, await hashPassword(newPassword));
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
        .max(100)
        .parse(url.searchParams.get('limit') ?? 8);
    const search = z
      .string()
      .max(160)
      .parse(url.searchParams.get('search') ?? '');
    const status = url.searchParams.get('status');
    if (status) z.enum(['repairing', 'ready', 'returned']).parse(status);
    const sort = z.enum(['newest', 'oldest']).parse(url.searchParams.get('sort') ?? 'newest');
    return NextResponse.json(
      await repo.listEquipment(wid, {
        page,
        limit,
        search,
        status: (status || undefined) as EquipmentStatus | undefined,
        sort,
      }),
    );
  }
  if (path === '/api/equipment' && method === 'POST')
    return NextResponse.json(
      await repo.createEquipment(user, equipmentSchema.parse(await readJson(request))),
      { status: 201 },
    );
  const eq = path.match(/^\/api\/equipment\/([^/]+)$/);
  if (eq) {
    const id = uuid.parse(eq[1]);
    if (method === 'GET') {
      const item = await repo.getEquipment(wid, id);
      assert(item, 404, 'Qurilma topilmadi');
      return NextResponse.json(item);
    }
    if (method === 'PATCH')
      return NextResponse.json(
        await repo.updateEquipment(user, id, equipmentUpdateSchema.parse(await readJson(request))),
      );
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
    const { name } = organizationSchema.parse(await readJson(request));
    await repo.renameOrganization(wid, uuid.parse(org[1]), name);
    return NextResponse.json({ ok: true });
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
      await repo.createWorker(wid, { ...input, passwordHash: await hashPassword(password) }),
      { status: 201 },
    );
  }
  const worker = path.match(/^\/api\/workers\/([^/]+)$/);
  if (worker && method === 'PATCH') {
    admin(user);
    const { active } = z
      .object({ active: z.boolean() })
      .strict()
      .parse(await readJson(request));
    await repo.updateWorker(user, uuid.parse(worker[1]), active);
    return NextResponse.json({ ok: true });
  }
  if (path === '/api/settings' && method === 'PATCH') {
    admin(user);
    return NextResponse.json(
      await repo.updateWorkspace(wid, settingsSchema.parse(await readJson(request))),
    );
  }
  if (path === '/api/qr/resolve' && method === 'GET') {
    const code = z.string().trim().min(1).max(120).parse(url.searchParams.get('code'));
    const item = await repo.findByCode(wid, code);
    assert(item, 404, 'Bu kod bo‘yicha qurilma topilmadi');
    return NextResponse.json({ id: item.id });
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
    return NextResponse.json(await repo.exportPage(wid, cursor, snapshot));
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
    const image = new Uint8Array(await file.arrayBuffer());
    const mime = sniffImage(image);
    assert(mime, 415, 'Faqat JPEG, PNG yoki WebP rasm tanlang');
    const id = crypto.randomUUID();
    const upload: Upload = {
      id,
      workspaceId: wid,
      ownerId: user.id,
      kind,
      mime,
      size: file.size,
      url: '',
    };
    // D1 enforces a 2 MB row limit; base64 adds ~33%, so keep the binary under
    // 1.4 MB. The browser compresses to well below that before uploading.
    const storeLocally = () => {
      // D1 caps a row at 2 MB and base64 adds ~33%, so keep the binary under
      // 1.4 MB. The browser compresses well below that before uploading.
      assert(
        image.length <= 1_400_000,
        413,
        'Rasm hajmi juda katta. Kichikroq rasm tanlang.',
        'IMAGE_TOO_LARGE',
      );
      upload.path = '/api/images/' + id;
      // `url` keeps the legacy NOT NULL/CHECK form (see 0002); `path` is the
      // authoritative, fetchable address and is what every query returns.
      upload.url = 'https://i.ibb.co/local/' + id + '.jpg';
      upload.data = Buffer.from(image).toString('base64');
    };
    // imgbb stays the preferred host when it is configured, but a deployment
    // without credentials (or a temporary imgbb failure) must still accept
    // photos, so the bytes are stored in D1 and served by /api/images/<id>.
    if (isDemo() || !runtimeEnv().IMGBB_API_KEY) storeLocally();
    else {
      try {
        upload.url = await uploadToImgbb(image, mime, `${kind}-${id}`);
      } catch (error) {
        console.error('imgbb upload failed; storing the image in D1 instead', error);
        storeLocally();
      }
    }
    await repo.saveUpload(upload);
    return NextResponse.json({ id, url: upload.path ?? upload.url }, { status: 201 });
  }
  const image = path.match(/^\/api\/images\/([^/]+)$/);
  if (image && method === 'GET') {
    const upload = await repo.getUpload(wid, uuid.parse(image[1]));
    assert(upload, 404, 'Rasm topilmadi');
    const stored = upload.data ?? upload.demoData;
    if (stored)
      return new Response(Buffer.from(stored, 'base64') as BodyInit, {
        headers: { 'Content-Type': upload.mime, 'X-Content-Type-Options': 'nosniff' },
      });
    assert(safeImgbbUrl(upload.url), 400, 'Rasm manzili noto‘g‘ri');
    const remote = await fetch(upload.url, {
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
    });
    assert(remote.ok, 502, 'Rasmni olib bo‘lmadi');
    const bytes = await readBounded(remote, 5 * 1024 * 1024);
    assert(sniffImage(bytes), 502, 'Rasm formati noto‘g‘ri');
    return new Response(bytes as BodyInit, { headers: { 'Content-Type': upload.mime } });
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
    const path = new URL(request.url).pathname;
    if (path === '/api/auth/login') await rateLimit(request, 'AUTH_LIMITER');
    if (path === '/api/uploads') await rateLimit(request, 'UPLOAD_LIMITER');
    if (path.startsWith('/api/public/')) await rateLimit(request, 'PUBLIC_LIMITER');
    response = await withRepository((repo) => dispatch(request, repo));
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
  response.headers.set('Cache-Control', 'private, no-store, max-age=0');
  response.headers.set('CDN-Cache-Control', 'no-store');
  response.headers.set('Cloudflare-CDN-Cache-Control', 'no-store');
  response.headers.set('Vary', 'Cookie');
  response.headers.set('X-Request-ID', requestId);
  response.headers.set('X-Content-Type-Options', 'nosniff');
  if (response.status === 429) response.headers.set('Retry-After', '60');
  return response;
}
