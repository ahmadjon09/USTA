# Deployment & operating guide

## 0. Before deploying

- Use Node 22.12 or newer (`nvm use`) and the committed lockfile (`npm ci`).
- Everything below fits the **Workers Free** plan: D1 (SQLite), a KV namespace, Workers rate-limit bindings, static assets. No PostgreSQL, no Hyperdrive, no Redis/Upstash, no paid add-ons.
- Production API hosts are hardcoded to **`xolt.uz` and `www.xolt.uz`**. The exact `https://tel.xolt.uz` browser origin may call only the [staff feed endpoints](#dedicated-staff-feed-at-telxoltuz) on `https://xolt.uz`. `APP_ORIGIN` cannot add `workers.dev` or any other host. `workers_dev` is `false`. Unauthenticated calls to every API except the customer page (`/api/public/<token>`), login and logout return **403**. Do not use a wildcard CORS policy.
- **CSP note on the capture worklet.** `AudioWorklet.addModule()` is a script fetch, and the production policy carries `'strict-dynamic'`, which some browsers apply to worklet fetches: in that case the worklet is refused and `lib/client/voice-capture.ts` silently falls back to `ScriptProcessorNode` (deprecated, still works, logged in the console as `[voice] AudioWorklet unavailable`). If that line shows up in production, the fix is to stop relying on `'strict-dynamic'` for same-origin script files (`script-src 'self' 'nonce-…' 'wasm-unsafe-eval'`), which is a security-policy decision, not a code change.
- **The voice worker and the capture worklet are static files** (`public/voice/asr-worker.js`, `public/voice/capture-worklet.js`): `worker-src 'self'` allows the first, `script-src 'self'` the second, so nothing has to be relaxed for them. They are excluded from the middleware matcher and served with `Cache-Control: no-cache` (a stale copy is a protocol mismatch); their URL carries a `?v=` that must be bumped together with the file. Never bundle them: the worker used to be a `toString()`-serialized function, and one helper injected by the compiler silently killed it.
- **On-device voice (tinyasr, since 1.14) fetches its assets from the browser, not the Worker**: the WebAssembly engine (`web/tinyasr.wasm`, ~0.9 MB), the Silero VAD and the ~33 MB Uzbek model come from `raw.githubusercontent.com/ahmadjon09/tinyasr` — the single host `VOICE_MODEL_ORIGIN` allows in `connect-src` — and are then stored in the browser Cache API, so later sessions are fully offline and cost the deployment nothing. No Worker CPU, no asset-size limit, no proxy route: only `POST /api/ai/fill` (JSON text) hits the server. If you would rather serve those three files yourself, vendor them under `public/asr-tiny/` and point `TINYASR_*_URL` in `lib/client/tinyasr-store.ts` at your own origin.
- **Legacy Whisper pipeline (kept as the permissive fallback) needs two outbound fetches from the Worker**, not from the browser: the Whisper model files (`/api/ai/model/<repo>/<file>` → `huggingface.co`) and the Transformers.js runtime + ONNX Runtime wasm (`/asr/<version>/<file>` → `cdn.jsdelivr.net`). Both are streamed same-origin with `Cache-Control: immutable`, so the strict CSP (`connect-src 'self'`) stays untouched and each file is pulled once per Cloudflare colo, then served from the browser cache. If the deployment should not call jsDelivr at all, run `npm run asr:prepare` before the build: it vendors the three runtime files (~22 MB) into `public/asr/<version>/`, which the asset layer answers before the route. The wasm is 20.6 MiB, under the 25 MiB per-Worker-asset limit, but it does count toward the account's static-asset storage.
- Generate a fresh secret: `openssl rand -base64 48 | tr '+/' '-_' | tr -d '='`. The
  forum webhook secret is checked against `^[A-Za-z0-9_-]{32,256}$`: raw base64
  output can contain `+`, `/` and `=`, and such a value silently disables the
  webhook with `503` (see [Telegram forum](TELEGRAM_FORUM_CRM.md)).
- Since 1.5 image uploads try three stores in order and only fail when all three refuse: **R2** (binding `UPLOADS`, enabled with `npm run r2:setup`), then **imgbb** (when `IMGBB_API_KEY` is set), then the **D1 row** itself (`/api/images/<id>` proxy, up to 1.4 MB of binary data). A missing imgbb key or an imgbb outage therefore no longer blocks uploads. imgbb images are public-by-URL, so prefer R2. The local demo is unaffected and never calls R2 or imgbb.
- Photos are compressed in the browser (max 1600 px, 512 px for avatars) and iteratively re-encoded until they fit ~850 KB. Locally stored images are capped at 1.4 MB of binary data because base64 plus D1's 2 MB row limit leave no more room. Adjust the budget in `lib/client/images.ts` and the `1_400_000` guard in `lib/server/router.ts` together if you change it.

### Free-plan quotas that shape the design

| Resource | Workers Free limit | How this app stays inside it |
| --- | --- | --- |
| CPU per request | 10 ms (not configurable) | PBKDF2 instead of bcrypt; no per-row JS loops; every list is paginated |
| D1 rows read | 5M / day | indexed lookups; no table scans on hot routes |
| D1 rows written | 100k / day | one batch per write; audit row + equipment row |
| D1 queries per invocation | 50 | the heaviest route (`/api/bootstrap`) uses 9 |
| D1 database size | 500 MB | text-only rows; images live in R2/imgbb (only the last-resort path keeps bytes in `uploads.data`) |
| R2 free tier | 10 GB storage, 1M Class A + 10M Class B ops / month | one object per photo, written once and read through `/api/images/<id>` |
| KV | 100k reads / 1k writes per day | summary cache only, 30 s TTL, revision-keyed; failure falls back to D1 |
| Worker bundle | 64 MiB uncompressed | currently ~6 MiB |

`[limits] cpu_ms` is deliberately commented out in `wrangler.toml`: Cloudflare rejects it on Free with API error 100328 and fails the whole deploy.

## 1. Provision D1 + KV

Wrangler must be authenticated first (`wrangler login`, or `CLOUDFLARE_API_TOKEN` + `CLOUDFLARE_ACCOUNT_ID` in CI).

```bash
npm run d1:setup
```

This is idempotent and does three things:

1. `wrangler d1 create xolt-db` (or reuses the existing database) and reads its real id.
2. `wrangler kv namespace create xolt-cache` (or reuses it).
3. Writes both binding blocks into `wrangler.toml`, marked `managed by npm run d1:setup`.

Then apply the schema and create the first administrator:

```bash
npm run d1:migrate          # remote; use d1:migrate:local for the local miniflare DB

export ADMIN_NAME='Service Administrator'
export ADMIN_PHONE='+998901234567'
# Set ADMIN_PASSWORD via secret input or your secret manager (min 10 characters).
export WORKSPACE_NAME='Your service center'
export WORKSPACE_CITY='Toshkent'
npm run d1:admin
unset ADMIN_PASSWORD
```

### Re-running setup, and Windows / PowerShell

The setup scripts never spawn `npx` or a `.cmd` shim. Node ≥ 20 refuses that on
Windows (`spawnSync npx.cmd EINVAL`), even after a successful `wrangler login`,
and `npm run cf:deploy` could fail with `"opennextjs-cloudflare" is not
recognized`. Every project script therefore runs the installed CLI directly:

| Script | Runs |
| --- | --- |
| `npm run wr -- <args>` | `node node_modules/wrangler/bin/wrangler.js <args>` |
| `npm run cf:build` / `cf:deploy` / `cf:preview` | `node node_modules/@opennextjs/cloudflare/dist/cli/index.js …` |
| `npm run d1:setup` / `d1:admin` | same Node-based resolution (see `scripts/lib/wrangler.mjs`) |

So `npm run wr -- secret put AUTH_SECRET`, `npm run wr -- d1 list`,
PowerShell, cmd.exe, Git Bash, macOS and Linux all behave identically. The
scripts print `Using Wrangler via: …`; if that path does not exist, run `npm ci`.

`npm run d1:setup` is idempotent and resolves each id in this order:

1. an active `[[d1_databases]]` / `[[kv_namespaces]]` block in `wrangler.toml`,
2. a **commented** example block (a half-finished manual edit - this is activated
   and the stale comment is removed),
3. `wrangler d1 list` / `wrangler kv namespace list`,
4. creating the resource - "A database with that name already exists" is treated
   as success and the existing id is reused.

Check the state without changing anything:

```bash
npm run d1:check
```

If Wrangler reports an authentication error:

```powershell
npm run wr -- whoami          # expects: You are logged in with an OAuth Token
npm run wr -- login           # or set CLOUDFLARE_API_TOKEN + CLOUDFLARE_ACCOUNT_ID
```

Migrations are tracked by Wrangler in `d1_migrations`. Never edit an applied file: add `0002_*.sql` and run `npm run d1:migrate` again. `npm run d1:admin` hashes the password locally with the same PBKDF2 parameters as the Worker and sends a single `wrangler d1 execute` invocation (workspace + counter + admin); it is not a public signup endpoint.

Backups: D1 Time Travel gives 7 days of point-in-time restore on the Free plan. Use `wrangler d1 export xolt-db --remote --output backup.sql` before destructive maintenance.

## 2. Configure Cloudflare Workers

The primary deployment is Next.js + OpenNext on Workers with Static Assets. The application keeps real Next.js APIs.

In `wrangler.toml`:

1. Leave `APP_ORIGIN` as `https://xolt.uz,https://www.xolt.uz`. Allowed origins are enforced in code; adding another value does not open the API.
2. Keep `DEMO_MODE = "false"`.
3. Leave `PASSWORD_ITERATIONS` at `100000`, or lower it deliberately (see below).
4. Keep the self-service binding's service name equal to the Worker's name.
5. Configure an appropriate custom domain in your Cloudflare account.

Store secrets in Cloudflare, not in the TOML:

```bash
npm run wr -- secret put AUTH_SECRET
npm run wr -- secret put IMGBB_API_KEY   # optional since 1.5 (R2 preferred, D1 as last resort)
```

There is no Redis secret to set: the KV binding replaces it.

### Equipment accessories (migration 0008)

`db/d1/migrations/0008_accessories.sql` adds `equipment.accessories`, a JSON
array of short labels (`["220V kabel","EKG kabeli"]`, default `'[]'`). It is a
plain additive column, so nothing is rebuilt and existing rows stay exportable.
Apply it with `npm run d1:migrate` before deploying the 1.6 frontend; the API
writes accessories on intake/edit and reads them back defensively (a malformed
legacy value becomes `[]` instead of failing the row).

### Image storage and migrations 0002/0003

`db/d1/migrations/0002_upload_storage.sql` adds `uploads.path` and `uploads.data`;
`0003_upload_r2.sql` adds `uploads.storage` (`r2` / `imgbb` / `d1`, nullable for
legacy rows). Both migrations are non-destructive for the same reason.
It intentionally does **not** rebuild the table: `equipment` references
`uploads(workspace_id,id)` with `ON DELETE RESTRICT`, so a `DROP TABLE`/rename
rebuild would fail on any database that already has equipment rows (and D1
cannot turn its foreign-key enforcement off inside a migration). Apply it with
the normal command:

```bash
npm run d1:migrate          # remote; d1:migrate:local for .wrangler/state
```

Existing imgbb uploads keep working unchanged (`path` is `NULL` and every query
reads `coalesce(path, url)`). `url` keeps its original `https://i.ibb.co/%`
CHECK, so a locally stored row writes a non-fetchable placeholder there and the
real, authenticated address in `path`. Storage is per the table below:

| R2 bucket (`UPLOADS`) | `IMGBB_API_KEY` | Upload behaviour (since 1.5) |
| --- | --- | --- |
| bound | any | the image goes to R2 (preferred); if the put fails, the chain continues |
| absent | set | the image goes to imgbb; a rejection falls through to D1 |
| absent | unset | the bytes are stored in the D1 row (≤ 1.4 MB) |
| demo (`npm run demo`) | - | file-backed `.data/demo.json`, never R2, never imgbb |

If all three fail the client gets a single `502 UPLOAD_FAILED` and the Worker
log names the reason per backend (`console.error`/`console.warn`). Rows written
by 1.2-1.4 keep working: `uploads.path` selects the proxy, a real `i.ibb.co`
URL is fetched, and inline base64 is served directly. Migration `0003` adds
`uploads.storage` so new rows record which of the three was used.

### Enabling R2 (recommended)

```bash
npm run r2:setup      # creates the bucket and activates [[r2_buckets]] in wrangler.toml
npm run r2:check      # report only, changes nothing
npm run d1:migrate    # applies 0003_upload_r2.sql
npm run cf:deploy
```

The binding block ships commented out because `wrangler deploy` fails on a
binding that points at a bucket which does not exist. R2 must be activated once
in the Cloudflare dashboard for the account (free tier is enough). The object
key is deterministic - `uploads/<workspace_id>/<upload_id>` - and bytes are
served through the same authenticated `/api/images/<id>` proxy, so no bucket
CORS or public bucket access is needed.

### Dedicated staff feed at tel.xolt.uz

`/topics/` on the main app remains available as a same-origin fallback and in
the demo. The identical React/Vite build can be served as static assets from
**`https://tel.xolt.uz/`**, which redirects to `/topics/` and keeps deep links,
the installable manifest and the service-worker scope. No API proxy, Next.js
runtime, additional D1/R2/KV binding or shared-cookie domain is used there.

1. Deploy the **main** `xolt` Worker with `npm run cf:deploy` so it includes the
   admin-only feed API and origin policy. Apply D1 migrations with
   `npm run d1:migrate` before deploying; `0016_topic_contracts.sql` adds the
   feed-only contract store. The bulk read action still uses `0015_topic_reads.sql`
   and does not send Telegram view events.
2. From a Cloudflare account that manages the active `xolt.uz` zone, prepare
   and deploy the frontend separately:

   ```bash
   npm run topics:prepare
   npm run wr -- deploy --config wrangler.topics.toml --dry-run
   npm run wr -- deploy --config wrangler.topics.toml
   ```

   `wrangler.topics.toml` attaches the `tel.xolt.uz` **Custom Domain** to the
   static-only `xolt-topics` deployment. Cloudflare provisions DNS and TLS.
   If `tel` already has a DNS record or another custom-domain assignment,
   confirm it is safe to detach before resolving the conflict; do not change
   the main `xolt.uz` route. Verify the custom domain and certificate are active
   before sharing the URL. No `APP_ORIGIN` or cookie change is needed.
3. Test in a browser: while signed in as an administrator on `https://xolt.uz`, following a
   `https://tel.xolt.uz/topics/` deep link opens the feed without a second login.
   A signed-out visit uses the main login and returns to that exact feed link.
   A worker is sent back to the main app and receives 403 from the feed API.
   Check a protected image, a repair update, a contract save, the read-all action, and logout
   from each origin. Separate origins revalidate on focus, visibility changes,
   and the feed's background refresh, not via cross-origin BroadcastChannel.

The browser calls `https://xolt.uz` directly with `credentials: 'include'`.
Both origins are HTTPS and same-site. `__Host-xolt_session_v2` remains Secure,
HttpOnly, host-only and is sent **to the API**, never to the static frontend.
The feed origin is allowed only for topic reads/updates, authenticated image
GETs, handover uploads and logout (including method-scoped preflights).
The existing authentication, viewer and authorization checks still apply.
Only public shell assets are stored in the PWA cache; private API and image
responses are not cached there.

Administrator statistics retains its existing workspace scope. `0013` enables
district attribution; legacy unassigned records remain visible.

### Telegram channel for new devices

This is an optional, outgoing-only integration. It does not need a webhook,
public bot route, new Cloudflare resource, or D1 migration.

1. Create a bot with Telegram's **BotFather**, then add it as a channel admin
   with **Post Messages** permission. Prefer a private channel. Keep the token
   in your secret manager, not in chat, source code, or terminal command arguments.
2. Find the target workspace ID in the Cloudflare D1 console with
   `SELECT id, name FROM workspaces ORDER BY name;`. Only this workspace sends
   notifications. The destination is a public channel's `@username` or a
   private channel's numeric `-100…` chat ID (the Bot API `channel_post.chat.id`),
   not an invite link. Use a public channel only if order and device names may
   be shared publicly.
3. Enter the three values at Wrangler's secret prompts (or use the Cloudflare
   dashboard's encrypted secrets for the `xolt` Worker):

   ```bash
   npm run wr -- secret put TELEGRAM_WORKSPACE_ID
   npm run wr -- secret put TELEGRAM_CHAT_ID
   npm run wr -- secret put TELEGRAM_BOT_TOKEN
   ```

4. If the updated code is not deployed, follow [Updating production](#updating-production-every-release).
   Keep automatic tracing disabled as in `wrangler.toml`: the Bot API needs
   the token in the request URL. Sampled Worker logs remain enabled. The
   Telegram sender logs generic failures and HTTP status, not the URL or body.
5. Register a test device in the intended workspace and check the channel for
   the order number and device name. No live message is sent by demo mode.

The Worker posts with Telegram's [`sendRichMessage`](https://core.telegram.org/bots/api#sendrichmessage)
using native blocks (Bot API 10.2+): a heading, monospace order number, divider,
device panel and Ustaxona footer. Device names are literal text, with automatic
link and mention detection disabled in the rich post. No HTML widgets or paid
broadcasting are required.

Posts are best effort: the Worker submits them in the background after
successful intake. An outage, invalid token or missing permission never makes
device intake fail. A definitive `404` “method not found” response to
`sendRichMessage` allows one fallback to formatted `sendMessage` within the same
five-second deadline. Timeouts, permission errors and uncertain failures are not
retried, to avoid duplicate posts. There is no historical replay. Demo mode,
missing configuration and any other workspace do not send messages.

### Telegram staff feed audit

Uzbek step-by-step guide: [`TELEGRAM_AUDIT_UZ.md`](TELEGRAM_AUDIT_UZ.md).

1. Add the same bot to a **private audit group** and give it permission to send
   messages. The group must be different from the intake channel. Keep access
   to the group limited to staff authorized to see the audit trail.
2. Set `TELEGRAM_WORKSPACE_ID` and `TELEGRAM_BOT_TOKEN` if not already set.
   Store the numeric (negative) group ID in `TELEGRAM_AUDIT_CHAT_ID`. If the
   group is a forum, optionally set `TELEGRAM_AUDIT_THREAD_ID` to the positive
   topic ID. No bot token, group ID, or username is taken from client input.

   ```bash
   npm run wr -- secret put TELEGRAM_AUDIT_CHAT_ID
   # Optional, for a supergroup's forum topic:
   npm run wr -- secret put TELEGRAM_AUDIT_THREAD_ID
   ```

3. On the deployed staff feed, open a known order, then save a test status or
   repair-note change. The group should receive two events identifying the
   staff member, internal order number, action and UTC time. Customer names,
   phone numbers, device specs, note contents, photos and public QR credentials
   are not copied to Telegram. Background refreshes don't generate view events.

Delivery is best effort with a five-second deadline and no automatic retries.
The app writes the change before scheduling its audit post; Telegram downtime
never rolls back a repair. Sampled Worker logs contain generic delivery errors
only. Intake channel messages are independent. Unconfigured installations,
other workspaces and demo mode do not send audit posts.

### Updating production (every release)

`wrangler deploy` uploads code only - it **never** applies D1 migrations.
When a release adds a file under `db/d1/migrations/`, the new code queries
columns that do not exist yet, so requests fail with `no such column` (login
included) until the migration runs. Always update in this order:

```bash
git pull
npm ci
npm run d1:migrate      # remote D1; a no-op when everything is applied
npm run cf:deploy       # build + deploy - never bare `wrangler deploy` (below)
```

Migrating first is safe: migrations here are additive (new nullable columns),
so the still-running previous release keeps working against the migrated
schema during the deploy window. The reverse order (deploy, then migrate)
leaves production broken in between.

> ⚠️ **Never release with bare `wrangler deploy`.** Wrangler detects OpenNext
> and delegates to `opennextjs-cloudflare deploy`, which uploads the existing
> `.open-next/` output **without rebuilding**. `.open-next/` is gitignored,
> so after a `git pull` it still contains the *previous* release's build:
> the deploy reports success - watch for `No updated asset files to upload` -
> while production keeps serving the old UI (this is exactly what happened
> to the 1.3 rollout on 2026-10-22). `npm run cf:deploy` builds first; a
> real release shows the Next.js/OpenNext build output and uploads new
> hashed assets.

The `xolt.uz` API custom domain is declared in `wrangler.toml`
(`[[routes]]`, with `workers_dev = false` so the workers.dev URL is not a
second public API). The separate `tel.xolt.uz` static route is declared in
`wrangler.topics.toml`. If Wrangler
warns that the local configuration differs from the remote one set via the
Cloudflare Dashboard, do not re-apply settings in the dashboard - reconcile
them into `wrangler.toml` instead, so the next deploy stops overriding them.

### Free plan and password hashing

`lib/server/password.ts` uses PBKDF2-SHA256 through WebCrypto, with the work factor in `PASSWORD_ITERATIONS` (default 100000, allowed range 10000-1000000). It replaces bcryptjs, which cost 60-250 ms of CPU per login and could never fit the 10 ms budget.

- 100000 iterations is the recommended baseline; on Free, login may still exceed 10 ms on a cold isolate.
- Lowering to 25000-50000 measurably reduces CPU at a real security cost. Only do it deliberately, and raise it again on Workers Paid.
- If any route returns **error 1102 (Worker exceeded resource limits)**, the honest fix is Workers Paid ($5/month), which raises the ceiling to 30 s. No code change is required.

The rate limiter bindings are declared in `wrangler.toml`. In production a missing limiter fails closed on protected endpoints rather than quietly using an unbounded in-memory map.

```bash
npm run build        # = npm run cf:build: Next build + OpenNext Worker bundle
npm run wr -- deploy --dry-run
npm run cf:deploy
```

`npm run build` performs the full OpenNext build, because `wrangler deploy` detects
`next.config.*` + `open-next.config.*` and delegates to `opennextjs-cloudflare deploy`,
which requires the compiled config in `.open-next/.build/`. A plain `next build` does
not create it, so a deploy after only `next build` fails with
"Could not find compiled Open Next config". `npm run build:next` remains available for
the plain Next build (used by the Docker/Node path). To avoid recursion,
`open-next.config.ts` pins `buildCommand: 'next build'`.

`cf:deploy` rebuilds before deploying. Avoid running a memory-heavy production build concurrently with a dev server on a 2 GB machine. The supplied source was validated with Next.js 16.4.2 and OpenNext 1.20.13.

**Middleware note:** the file deliberately uses the edge-compatible `middleware.ts` convention. Next 16 emits a deprecation warning suggesting the Node `proxy.ts` convention. Do not blindly migrate it without checking your adapter's Node middleware/proxy support. The supplied OpenNext production bundle and Wrangler dry run pass with this configuration.

### Local Workers preview

`wrangler dev` serves the real Worker with a local D1 database and a local KV namespace - no remote resources and no extra configuration.

```bash
npm run d1:migrate:local    # once, applies the schema to .wrangler/state
npm run cf:build
npx wrangler dev            # or: npm run cf:preview
```

Put local secrets in `.dev.vars`, never commit them. The development demo (`npm run demo`) is a separate, in-memory/file implementation and never touches D1.

## 3. Optional Pages frontend

For the requested Pages + Workers split:

```bash
npm run cf:build
wrangler deploy                 # backend Worker must exist first
npm run pages:prepare
wrangler pages deploy --config wrangler.pages.toml
```

- `pages-artifact/` contains static assets plus the Advanced Mode `_worker.js` proxy.
- `wrangler.pages.toml` binds `APP` to the deployed `xolt` Worker. Update the service name if you rename it.
- Pages serves `/_next/static/*`, icons, manifest, service worker and the offline shell.
- Everything else goes through `env.APP.fetch(request)`, preserving a single browser origin.
- Set the backend's `APP_ORIGIN` to the final public Pages/custom domain, not an internal service URL.
- Pin a custom domain rather than using changing deployment-preview origins for persistent sessions.
- Do not deploy `next export` as if it contained the dynamic API handlers.

This Pages proxy is provided and its artifact preparation is tested. Remote account bindings and actual domain routing still require validation in your Cloudflare account.

## 4. Caching policy

Import/merge `deploy/cache-rules.json` into your zone's `http_request_cache_settings` ruleset after replacing `__APP_HOST__`. Do not replace an existing ruleset blindly.

| Resource                            | Policy                                             |
| ----------------------------------- | -------------------------------------------------- |
| `/_next/static/*`                   | One year, immutable, edge + browser                |
| Icons                               | One day, version/update as needed                  |
| Manifest / static offline page      | One hour                                           |
| `/sw.js`                            | Always revalidate / no store                       |
| Authenticated HTML and RSC          | Private, no store                                  |
| All business APIs and exports       | Private, no store                                  |
| Public equipment status             | Fresh, no store; explicit minimal field projection |
| User/equipment/receipt images in SW | Never cached                                       |
| Summary counts in KV                | 30-second TTL, workspace + data revision key       |

A SQLite trigger bumps the workspace revision in the same `db.batch()` transaction as equipment/organization writes. A cached old revision is no longer selected after a committed edit. Sessions and customer records are never cached in KV.

Cloudflare rate limit bindings are location-scoped, best-effort protection, not a globally transactional account counter. If a single global counter becomes a requirement, add a Durable Object; do not add a second database. Consider account-level WAF/bot protection as well.

## 5. PWA and permissions

- Registration is production-only, so development source is not stuck behind a stale service worker.
- Change the `VERSION` constant in `public/sw.js` when changing the offline core.
- SW fetch handlers only cache an allowlist of static same-origin resources. They never cache API or authenticated document responses.
- Offline navigation renders a non-sensitive reconnect page. Repair/status mutations are intentionally online-only.
- Camera scanning needs HTTPS and a supporting browser; manual code lookup remains available.
- An embedded preview or OS policy may block camera access or the print dialog. Test these features in a normal installed/browser tab.

## 6. Browser label printing

1. Configure the operating-system printer driver for 58 × 40 mm labels and the correct gap.
2. Open **Sozlamalar → Servis markazi** to check the device-local label orientation and print a test sticker.
3. Print individual QR labels or selected batches using the browser/system print dialog.
4. Test the 54 × 36 mm content area, feed alignment, and QR readability on the actual printer.

## 7. Excel scaling

- ExcelJS is loaded only on demand in the browser, not in the edge Worker bundle.
- The API exports 250-row keyset pages, fixing a creation watermark so new intakes do not move already-read rows.
- The district/city caption comes from the already-loaded organization directory. Rows with no assigned district are marked as such.
- Optional QR images are encoded as PNG in the browser from each customer URL. The export makes no QR service calls or extra API requests for them. The hyperlink remains even if local QR encoding fails or QR is toggled off.
- With-image exports fetch images through a same-workspace authenticated proxy, resize them to thumbnails, and embed real binary image parts in `.xlsx`.
- Failed image fetches preserve the image URL in the row and produce a warning; they do not silently delete equipment from the report.
- A creation watermark is not a transactional snapshot of edits happening during a long export.
- Very large, image-heavy reports require an asynchronous server job on the Node backend and short-lived private download storage. Recommend turning off both photos and QR images on old low-memory devices.

## 8. Node/Docker container (no longer the supported target)

The application now depends on Cloudflare bindings (`DB` D1, `CACHE` KV, the three rate limiters) and has no PostgreSQL or Redis fallback. `deploy/Dockerfile` still builds the plain Next.js server (`npm run build:next`), but without the Workers runtime there is no `DB` binding, so every API call correctly returns `503 DATABASE_NOT_CONFIGURED`. Treat the Docker image as a UI-only preview, not a deployment target.

## 9. Production acceptance checklist

- [ ] Replace demo/sample domain and every credential; confirm no demo fallback is possible.
- [ ] Apply D1 migrations and verify a Time Travel restore (7-day window on Free).
- [ ] Check six-month cookie flags and session revocation on the real HTTPS domain.
- [ ] Verify worker/admin and tenant boundaries with two real workspaces.
- [ ] Verify a real photo upload lands in the R2 bucket (`npm run r2:check`, then inspect the object at `uploads/<workspace>/<id>`) or, without R2, that imgbb returns an `i.ibb.co` URL; the D1 fallback keeps uploads working when neither is available.
- [ ] Open a customer QR link on a phone and confirm the device photo renders (it is served from `/api/public/<token>/photo`).
- [ ] Confirm private HTML/API/RSC responses are never edge/SW cached.
- [ ] Test required handover photo policy, concurrent status edits, and audit log persistence.
- [ ] Verify Pages binding/custom-domain routing if using the optional split deployment.
- [ ] Test camera scan and QR print on actual staff hardware and the actual printer model.
- [ ] Measure mobile p50/p95 latency, CPU and memory on a Redmi-class phone; do not claim sub-millisecond network responses.
- [ ] Set monitoring/alerts and error-retention policy without logging phone numbers, passwords, JWTs or imgbb keys.
- [ ] Add an organization-specific account recovery/password reset process before onboarding users who cannot rely on administrator assistance.
