# Deployment & operating guide

## 0. Before deploying

- Use Node 22 (`nvm use`) and the committed lockfile (`npm ci`).
- Everything below fits the **Workers Free** plan: D1 (SQLite), a KV namespace, Workers rate-limit bindings, static assets. No PostgreSQL, no Hyperdrive, no Redis/Upstash, no paid add-ons.
- Select one canonical HTTPS origin. This must be the exact `APP_ORIGIN` used by browser requests; do not use a wildcard CORS policy. `APP_ORIGIN` may list several full origins separated by commas (for example a custom domain plus `https://name.workers.dev`); every mutation must match one of them. A bare hostname is treated as `https://` + hostname.
- Generate a fresh secret: `openssl rand -base64 48`.
- Since 1.4, production image uploads go to **imgbb only**: `IMGBB_API_KEY` is required. Without the secret, `POST /api/uploads` fails with `503 UPLOAD_NOT_CONFIGURED`; if imgbb rejects an upload the client sees a `502` error — image bytes are never silently stored in D1 any more. (In 1.3 imgbb was optional and uploads fell back to D1; rows written back then are still served by the authenticated `/api/images/<id>` proxy.) imgbb images are public-by-URL, so keep that in mind for equipment/receipt/avatar photos. The local demo is unaffected and never calls imgbb.
- Photos are compressed in the browser (max 1600 px, 512 px for avatars) and iteratively re-encoded until they fit ~850 KB. Locally stored images are capped at 1.4 MB of binary data because base64 plus D1's 2 MB row limit leave no more room. Adjust the budget in `lib/client/images.ts` and the `1_400_000` guard in `lib/server/router.ts` together if you change it.

### Free-plan quotas that shape the design

| Resource | Workers Free limit | How this app stays inside it |
| --- | --- | --- |
| CPU per request | 10 ms (not configurable) | PBKDF2 instead of bcrypt; no per-row JS loops; every list is paginated |
| D1 rows read | 5M / day | indexed lookups; no table scans on hot routes |
| D1 rows written | 100k / day | one batch per write; audit row + equipment row |
| D1 queries per invocation | 50 | the heaviest route (`/api/bootstrap`) uses 9 |
| D1 database size | 500 MB | text-only rows; images live in imgbb (pre-1.4 rows may still hold image bytes in `uploads.data`) |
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
2. a **commented** example block (a half-finished manual edit — this is activated
   and the stale comment is removed),
3. `wrangler d1 list` / `wrangler kv namespace list`,
4. creating the resource — "A database with that name already exists" is treated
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

1. Set `APP_ORIGIN` to the real public HTTPS origin. Multiple origins are allowed as a comma-separated list, each with its scheme; requests must match one of them exactly.
2. Keep `DEMO_MODE = "false"`.
3. Leave `PASSWORD_ITERATIONS` at `100000`, or lower it deliberately (see below).
4. Keep the self-service binding's service name equal to the Worker's name.
5. Configure an appropriate custom domain in your Cloudflare account.

Store secrets in Cloudflare, not in the TOML:

```bash
npm run wr -- secret put AUTH_SECRET
npm run wr -- secret put IMGBB_API_KEY   # required since 1.4: uploads fail without it
```

There is no Redis secret to set: the KV binding replaces it.

### Image storage and migration 0002

`db/d1/migrations/0002_upload_storage.sql` adds `uploads.path` and `uploads.data`.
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

| `IMGBB_API_KEY` | Upload behaviour (since 1.4) |
| --- | --- |
| set | the image is uploaded to imgbb; a rejection returns `502` to the client |
| unset | uploads fail with `503 UPLOAD_NOT_CONFIGURED` — D1 fallback removed |
| demo (`npm run demo`) | file-backed `.data/demo.json`, never D1, never imgbb |

(The 1.3 behaviour stored images in D1 whenever imgbb was unset or failed;
those rows keep working through `/api/images/<id>`.) If public-by-URL hosting
ever stops being acceptable, the migration path is private object storage
(R2) with only the URL in D1 — the `uploads.path` column already separates
the public address from the stored location.

### Updating production (every release)

`wrangler deploy` uploads code only — it **never** applies D1 migrations.
When a release adds a file under `db/d1/migrations/`, the new code queries
columns that do not exist yet, so requests fail with `no such column` (login
included) until the migration runs. Always update in this order:

```bash
git pull
npm ci
npm run d1:migrate      # remote D1; a no-op when everything is applied
npm run cf:deploy       # build + deploy — never bare `wrangler deploy` (below)
```

Migrating first is safe: migrations here are additive (new nullable columns),
so the still-running previous release keeps working against the migrated
schema during the deploy window. The reverse order (deploy, then migrate)
leaves production broken in between.

> ⚠️ **Never release with bare `wrangler deploy`.** Wrangler detects OpenNext
> and delegates to `opennextjs-cloudflare deploy`, which uploads the existing
> `.open-next/` output **without rebuilding**. `.open-next/` is gitignored,
> so after a `git pull` it still contains the *previous* release's build:
> the deploy reports success — watch for `No updated asset files to upload` —
> while production keeps serving the old UI (this is exactly what happened
> to the 1.3 rollout on 2026-10-22). `npm run cf:deploy` builds first; a
> real release shows the Next.js/OpenNext build output and uploads new
> hashed assets.

The `xolt.uz` custom domain is declared in `wrangler.toml` (`[[routes]]`,
with `workers_dev = true` keeping the workers.dev URL alive). If Wrangler
warns that the local configuration differs from the remote one set via the
Cloudflare Dashboard, do not re-apply settings in the dashboard — reconcile
them into `wrangler.toml` instead, so the next deploy stops overriding them.

### Free plan and password hashing

`lib/server/password.ts` uses PBKDF2-SHA256 through WebCrypto, with the work factor in `PASSWORD_ITERATIONS` (default 100000, allowed range 10000–1000000). It replaces bcryptjs, which cost 60–250 ms of CPU per login and could never fit the 10 ms budget.

- 100000 iterations is the recommended baseline; on Free, login may still exceed 10 ms on a cold isolate.
- Lowering to 25000–50000 measurably reduces CPU at a real security cost. Only do it deliberately, and raise it again on Workers Paid.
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

`wrangler dev` serves the real Worker with a local D1 database and a local KV namespace — no remote resources and no extra configuration.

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
- Camera and Bluetooth need HTTPS and supporting browsers. The UI has manual code lookup and browser-print fallbacks.
- An embedded preview or OS policy may block camera/Bluetooth even when the application code is correct. Test these features in a normal installed/browser tab.

## 6. BLE printer setup

1. Confirm the printer uses **BLE GATT**, not only Bluetooth Classic SPP.
2. Obtain service UUID, writable characteristic UUID, and supported ESC/POS QR commands from the vendor.
3. Enter the UUIDs in Settings on the tablet/phone. Profiles are device-local in localStorage; auth tokens are not.
4. Choose native `GS ( k` QR if supported, or raster `GS v 0`.
5. Pair from a user gesture in a supporting Chrome/Android browser.
6. The helper sends sequential, conservative 20-byte chunks with a delay and disconnects cleanly.
7. Test darkness, QR module size, label margins, and 58 mm paper settings on real hardware.

ASCII order numbers/short IDs are printed. Uzbek text on ESC/POS printers requires a model-specific code page; do not assume UTF-8 support. iOS/Safari and SPP-only printers need a native/vendor bridge or browser/system print.

## 7. Excel scaling

- ExcelJS is loaded only on demand in the browser, not in the edge Worker bundle.
- The API exports 250-row keyset pages, fixing a creation watermark so new intakes do not move already-read rows.
- With-image exports fetch images through a same-workspace authenticated proxy, resize them to thumbnails, and embed real binary image parts in `.xlsx`.
- Failed image fetches preserve the image URL in the row and produce a warning; they do not silently delete equipment from the report.
- A creation watermark is not a transactional snapshot of edits happening during a long export.
- Very large, image-heavy reports require an asynchronous server job on the Node backend and short-lived private download storage. Recommend image-free exports on old low-memory devices.

## 8. Node/Docker container (no longer the supported target)

The application now depends on Cloudflare bindings (`DB` D1, `CACHE` KV, the three rate limiters) and has no PostgreSQL or Redis fallback. `deploy/Dockerfile` still builds the plain Next.js server (`npm run build:next`), but without the Workers runtime there is no `DB` binding, so every API call correctly returns `503 DATABASE_NOT_CONFIGURED`. Treat the Docker image as a UI-only preview, not a deployment target.

## 9. Production acceptance checklist

- [ ] Replace demo/sample domain and every credential; confirm no demo fallback is possible.
- [ ] Apply D1 migrations and verify a Time Travel restore (7-day window on Free).
- [ ] Check six-month cookie flags and session revocation on the real HTTPS domain.
- [ ] Verify worker/admin and tenant boundaries with two real workspaces.
- [ ] Verify `IMGBB_API_KEY` is set on the Worker and a real photo upload lands on imgbb (`i.ibb.co` URL); uploads fail closed without the secret since 1.4.
- [ ] Confirm private HTML/API/RSC responses are never edge/SW cached.
- [ ] Test required handover photo policy, concurrent status edits, and audit log persistence.
- [ ] Verify Pages binding/custom-domain routing if using the optional split deployment.
- [ ] Test camera scan and QR print on actual staff hardware and the actual printer model.
- [ ] Measure mobile p50/p95 latency, CPU and memory on a Redmi-class phone; do not claim sub-millisecond network responses.
- [ ] Set monitoring/alerts and error-retention policy without logging phone numbers, passwords, JWTs or imgbb keys.
- [ ] Add an organization-specific account recovery/password reset process before onboarding users who cannot rely on administrator assistance.
