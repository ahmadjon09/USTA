# Deployment & operating guide

## 0. Before deploying

- Use Node 22 (`nvm use`) and the committed lockfile (`npm ci`).
- Provision PostgreSQL with TLS and backups / point-in-time recovery. The schema was tested on PostgreSQL 17.
- Provision the least-privilege application role documented at the end of `db/001_schema.sql`. Keep the DDL role out of the running application.
- Select one canonical HTTPS origin. This must be the exact `APP_ORIGIN` used by browser requests; do not use a wildcard CORS policy.
- Generate a fresh secret: `openssl rand -base64 48`.
- Obtain an imgbb API key. The key stays on the server and must never use a `NEXT_PUBLIC_` name.
- Decide whether public-by-URL third-party storage is appropriate for equipment/receipt/avatar images. Use genuinely private storage if it is not.

## 1. Initialize PostgreSQL

Use a privileged local environment file or your secret manager, not committed credentials:

```bash
export MIGRATION_DATABASE_URL='postgresql://DDL_ROLE:SECRET@DB_HOST/DB_NAME?sslmode=verify-full'
npm run db:migrate

export ADMIN_NAME='Service Administrator'
export ADMIN_PHONE='+998901234567'
# Set ADMIN_PASSWORD using secret input or your secret manager.
export WORKSPACE_NAME='Your service center'
export WORKSPACE_CITY='Toshkent'
npm run db:admin
unset ADMIN_PASSWORD MIGRATION_DATABASE_URL
```

The migration runner uses an advisory lock and checksums. Do not edit an already applied migration; add a new numbered SQL file. The first-admin script creates a new workspace, counter, and bcrypt-hashed administrator; it is not a public signup endpoint.

Apply the documented GRANT statements for your real application role and database name. Run routine expired-session cleanup with a maintenance role. No equipment/history deletion endpoint is exposed.

## 2. Configure Cloudflare Workers

The primary deployment is Next.js + OpenNext on Workers with Static Assets. The application keeps real Next.js APIs. Cloudflare's Pages guide distinguishes static export deployment from full-stack Next hosting. [5](https://developers.cloudflare.com/pages/framework-guides/nextjs/)

```bash
wrangler login
wrangler hyperdrive create xolt-db \
  --connection-string="$DATABASE_URL" \
  --caching-disabled
```

Use the direct TLS-enabled database endpoint behind Hyperdrive, rather than stacking a second incompatible transaction pooler. PostgreSQL drivers and Hyperdrive requirements are documented by Cloudflare. [2](https://developers.cloudflare.com/hyperdrive/examples/connect-to-postgres/)

In `wrangler.toml`:

1. Set `APP_ORIGIN` to the real public HTTPS origin.
2. Uncomment `[[hyperdrive]]`, use binding `HYPERDRIVE`, and insert the real ID returned by the command.
3. Keep `DEMO_MODE = "false"`.
4. Keep the self-service binding's service name equal to the Worker's name.
5. Configure an appropriate custom domain in your Cloudflare account.

Store secrets in Cloudflare, not in the TOML:

```bash
wrangler secret put AUTH_SECRET
wrangler secret put IMGBB_API_KEY
# Optional aggregate cache:
wrangler secret put UPSTASH_REDIS_REST_URL
wrangler secret put UPSTASH_REDIS_REST_TOKEN
```

Use a Workers plan that supports the configured CPU budget. Password hashing is deliberately expensive; measure bcrypt login CPU on the chosen plan rather than weakening its cost to fit a very small free CPU allowance.

The rate limiter bindings are already declared. In production, a missing limiter fails closed on protected rate-limited endpoints rather than quietly using an unbounded in-memory map.

```bash
npm run build        # = npm run cf:build: Next build + OpenNext Worker bundle
wrangler deploy --dry-run
npm run cf:deploy
```

`npm run build` performs the full OpenNext build, because `wrangler deploy` detects
`next.config.*` + `open-next.config.*` and delegates to `opennextjs-cloudflare deploy`,
which requires the compiled config in `.open-next/.build/`. A plain `next build` does
not create it, so a deploy after only `next build` fails with
"Could not find compiled Open Next config". `npm run build:next` remains available for
the plain Next build (used by the Docker/Node path). To avoid recursion,
`open-next.config.ts` pins `buildCommand: 'next build'`.

Cloudflare rejects custom `[limits] cpu_ms` on the Workers Free plan (API error
100328), so that block is commented out in `wrangler.toml`. Re-enable it after moving
to Workers Paid; bcrypt password hashing needs well above the Free plan's 10 ms.

`cf:deploy` rebuilds before deploying. Avoid running a memory-heavy production build concurrently with a dev server on a 2 GB machine. The supplied source was validated with Next.js 16.4.2 and OpenNext 1.20.13.

**Middleware note:** the file deliberately uses the edge-compatible `middleware.ts` convention. Next 16 emits a deprecation warning suggesting the Node `proxy.ts` convention. Do not blindly migrate it without checking your adapter's Node middleware/proxy support. The supplied OpenNext production bundle and Wrangler dry run pass with this configuration.

### Local Workers preview

After adding a real binding configuration, configure a local development database using `WRANGLER_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE` or Wrangler's documented local connection configuration. Put local secrets in `.dev.vars`, never commit them.

```bash
npm run cf:preview
```

A plain `next dev` process uses `DATABASE_URL` instead. The development demo is a separate command and never accesses PostgreSQL.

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
| Summary counts in optional Redis    | 30-second TTL, workspace + data revision key       |

A database trigger bumps the workspace revision in the same transaction as equipment/organization writes. A cached old revision is no longer selected after a committed edit. Sessions and customer records are not cached in Redis or Hyperdrive query cache.

Cloudflare rate limit bindings are location-scoped, best-effort protection, not a globally transactional account counter. Use the provided Redis-backed fixed-window option when a global counter is needed, and consider account-level WAF/bot protection. Correctly secure the origin against header spoofing if using the Node-container alternative.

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

## 8. Node container alternative

```bash
docker build -f deploy/Dockerfile -t xolt .
# Supply APP_ORIGIN, AUTH_SECRET, DATABASE_URL, IMGBB_API_KEY,
# UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN securely at runtime.
docker run --env-file /secure/path/xolt.env -p 3000:3000 xolt
```

Terminate HTTPS at a trusted Cloudflare/reverse-proxy layer. Deny direct untrusted access to the origin, strip spoofed forwarding/client-IP headers, and keep browser API URLs relative. Scale the bounded `pg` pool against your database's connection budget. No Cloudflare bindings are assumed in the container, so Redis supplies the production rate limiter.

## 9. Production acceptance checklist

- [ ] Replace demo/sample domain and every credential; confirm no demo fallback is possible.
- [ ] Apply migrations and verify the restricted database role and backup restores.
- [ ] Check six-month cookie flags and session revocation on the real HTTPS domain.
- [ ] Verify worker/admin and tenant boundaries with two real workspaces.
- [ ] Test imgbb success/failure paths with your key and approve third-party image privacy/retention.
- [ ] Confirm private HTML/API/RSC responses are never edge/SW cached.
- [ ] Test required handover photo policy, concurrent status edits, and audit log persistence.
- [ ] Verify Pages binding/custom-domain routing if using the optional split deployment.
- [ ] Test camera scan and QR print on actual staff hardware and the actual printer model.
- [ ] Measure mobile p50/p95 latency, CPU and memory on a Redmi-class phone; do not claim sub-millisecond network responses.
- [ ] Set monitoring/alerts and error-retention policy without logging phone numbers, passwords, JWTs or imgbb keys.
- [ ] Add an organization-specific account recovery/password reset process before onboarding users who cannot rely on administrator assistance.
