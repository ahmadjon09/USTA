import { KeyRound, LockKeyhole, PlugZap, ShieldCheck, TriangleAlert } from 'lucide-react';
import { OAUTH_SCOPES, getClient, isValidCodeChallenge } from '@/lib/server/oauth';

/**
 * OAuth consent + sign-in page for MCP connectors.
 *
 * Deliberately plain: a white page (`#ffffff`), one card, the workshop wordmark
 * and a single phone/password form posting to `/authorize/consent`. It never
 * reuses the app session cookie - a connector gets its own grant, and revoking
 * that grant cannot sign the person out of the app or vice versa.
 */
export const dynamic = 'force-dynamic';

type SearchParams = Record<string, string | string[] | undefined>;

const ERROR_TEXT: Record<string, string> = {
  invalid_credentials: 'Telefon raqami yoki parol noto‘g‘ri.',
  not_admin: 'Bu ulanish faqat administrator akkaunti uchun.',
  account_inactive: 'Bu akkaunt faol emas.',
  access_denied: 'Ruxsat bekor qilindi.',
  rate_limited: 'Juda ko‘p urinish. Bir daqiqadan so‘ng qayta urinib ko‘ring.',
  invalid_request: 'So‘rov to‘liq emas. Ilovadagi ulanishni qaytadan boshlang.',
  invalid_scope: 'So‘ralgan ruxsatlar qo‘llab-quvvatlanmaydi.',
  server_error: 'Kutilmagan xatolik. Qayta urinib ko‘ring.',
};

const SCOPE_TEXT: Record<string, string> = {
  'mcp:read': 'Qurilmalar ro‘yxati va rasmlarini o‘qish',
  'mcp:write': 'AI tavsifini qoralama sifatida yozish',
};

function Card({ children }: { children: React.ReactNode }) {
  return (
    <main className="flex min-h-screen items-center justify-center bg-white px-4 py-10 text-slate-900">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
        <div className="mb-6 flex items-center gap-2 text-slate-900">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-slate-900 text-white">
            <PlugZap size={18} aria-hidden="true" />
          </span>
          <span className="text-lg font-semibold tracking-tight">Ustaxona</span>
          <span className="ml-auto rounded-full border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-500">
            MCP
          </span>
        </div>
        {children}
      </div>
    </main>
  );
}

function Problem({ title, message }: { title: string; message: string }) {
  return (
    <Card>
      <div className="mb-3 flex items-center gap-2 text-rose-600">
        <TriangleAlert size={18} aria-hidden="true" />
        <h1 className="text-base font-semibold">{title}</h1>
      </div>
      <p className="text-sm leading-6 text-slate-600">{message}</p>
      <p className="mt-6 text-xs text-slate-400">
        Bu sahifa AI ulanishlarini (ChatGPT Connectors) tasdiqlash uchun.
      </p>
    </Card>
  );
}

export default async function AuthorizePage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const params = await searchParams;
  const read = (key: string) => {
    const value = params[key];
    return typeof value === 'string' ? value : '';
  };
  const clientId = read('client_id'),
    redirectUri = read('redirect_uri'),
    codeChallenge = read('code_challenge'),
    codeChallengeMethod = read('code_challenge_method') || 'S256',
    scope = read('scope'),
    state = read('state'),
    resource = read('resource'),
    responseType = read('response_type'),
    errorCode = read('error');

  const client = clientId ? await getClient(clientId) : null;

  if (!client)
    return (
      <Problem
        title="Ulanish topilmadi"
        message="Bu so‘rov noma’lum ilovadan kelgan. ChatGPT dagi ulanishni o‘chirib, qaytadan qo‘shing."
      />
    );
  if (!redirectUri || !client.redirectUris.includes(redirectUri))
    return (
      <Problem
        title="Manzil tasdiqlanmadi"
        message="Qaytish manzili ro‘yxatdan o‘tgan manzilga mos kelmadi. Xavfsizlik uchun so‘rov to‘xtatildi."
      />
    );
  if (responseType !== 'code')
    return (
      <Problem
        title="Qo‘llab-quvvatlanmaydigan so‘rov"
        message="Faqat authorization code (response_type=code) qabul qilinadi."
      />
    );
  if (codeChallengeMethod !== 'S256' || !isValidCodeChallenge(codeChallenge))
    return (
      <Problem
        title="PKCE talab qilinadi"
        message="Ulanish code_challenge (S256) yuborishi shart. Ilovani yangilab, qaytadan urinib ko‘ring."
      />
    );

  const grantedScopes = (scope ? scope.split(/[\s,]+/) : [...OAUTH_SCOPES]).filter((value) =>
    (OAUTH_SCOPES as readonly string[]).includes(value),
  );
  const errorMessage = errorCode ? (ERROR_TEXT[errorCode] ?? ERROR_TEXT.server_error) : '';

  const hidden: Record<string, string> = {
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    code_challenge: codeChallenge,
    code_challenge_method: 'S256',
    state,
    scope,
    resource,
  };

  return (
    <Card>
      <div className="mb-1 flex items-center gap-2 text-slate-900">
        <LockKeyhole size={18} aria-hidden="true" />
        <h1 className="text-lg font-semibold">Ulanishga ruxsat berish</h1>
      </div>
      <p className="text-sm leading-6 text-slate-600">
        <span className="font-medium text-slate-900">{client.clientName}</span> Ustaxona
        ma’lumotlariga ulanishni so‘raydi. Faqat o‘z akkauntingiz bilan tasdiqlang.
      </p>

      {errorMessage && (
        <p
          role="alert"
          className="mt-4 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700"
        >
          {errorMessage}
        </p>
      )}

      <ul className="mt-4 space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3 text-sm text-slate-700">
        {grantedScopes.map((value) => (
          <li key={value} className="flex items-start gap-2">
            <ShieldCheck size={16} className="mt-0.5 shrink-0 text-slate-500" aria-hidden="true" />
            <span>{SCOPE_TEXT[value] ?? value}</span>
          </li>
        ))}
      </ul>

      <form method="post" action="/authorize/consent" className="mt-5 space-y-4">
        {Object.entries(hidden)
          .filter(([, value]) => value !== '')
          .map(([name, value]) => (
            <input key={name} type="hidden" name={name} value={value} />
          ))}
        <label className="block">
          <span className="mb-1 block text-sm font-medium text-slate-700">Telefon raqami</span>
          <input
            className="w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 outline-none transition focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10"
            name="phone"
            type="tel"
            inputMode="tel"
            autoComplete="username"
            placeholder="+998 90 123 45 67"
            required
            autoFocus
          />
        </label>
        <label className="block">
          <span className="mb-1 block text-sm font-medium text-slate-700">Parol</span>
          <input
            className="w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 outline-none transition focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10"
            name="password"
            type="password"
            autoComplete="current-password"
            required
            minLength={1}
          />
        </label>
        <div className="flex flex-col gap-2 pt-1 sm:flex-row-reverse">
          <button
            type="submit"
            name="decision"
            value="allow"
            className="inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 text-sm font-semibold text-white transition hover:bg-slate-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-900"
          >
            <KeyRound size={16} aria-hidden="true" />
            Ruxsat berish
          </button>
          <button
            type="submit"
            name="decision"
            value="deny"
            className="inline-flex min-h-11 flex-1 items-center justify-center rounded-lg border border-slate-300 bg-white px-4 text-sm font-medium text-slate-700 transition hover:bg-slate-50"
          >
            Bekor qilish
          </button>
        </div>
      </form>

      <p className="mt-5 text-xs leading-5 text-slate-400">
        Ulanish faqat AI takliflarini (model va tavsif) qoralama sifatida yozadi. Asosiy ma’lumotlar
        administrator tasdiqlagach yangilanadi. Huquqni istalgan vaqtda akkaunt sozlamalaridan bekor
        qilish mumkin.
      </p>
    </Card>
  );
}
