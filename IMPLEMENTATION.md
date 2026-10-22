# Xolt — implementation reference

The complete configurations, PostgreSQL DDL, and core code requested in the brief. These are separate source files, not a single file to paste into an application. See [README.md](README.md) for the running app, demo, tested workflows, and limitations, and [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) before deployment.

Production credentials, real resource IDs, domain setup, and printer hardware are intentionally not invented. The workspace preview is a development-only demo.

## 1. Project directory structure

```text
app/                         Next.js App Router, dynamic server bootstrap
  api/[...path]/route.ts      GET/POST/PATCH/DELETE Next route handler
  login/                     phone + password
  q/[token]/                 public QR status, staff redirect
components/                  responsive views, URL dialogs, forms
lib/client/                  image optimization, Excel, BLE/ESC-POS
lib/server/                  auth, scoped repositories, APIs, caching
public/                      manifest, icons, headers, service worker
middleware.ts                nonce CSP, dynamic-response cache controls
next.config.ts               native Next configuration, Worker pg tracing
open-next.config.ts          Cloudflare adapter
wrangler.toml                Workers + Static Assets
wrangler.pages.toml          optional Pages proxy frontend
/db                          executable migrations
/scripts                     migration, first administrator, demo, Pages build
/deploy                      Pages proxy, cache rules, Node container
/tests                       unit, real PostgreSQL, browser workflows
```

## 2. Cloudflare & PWA configurations

Full-stack App Router routes run on the OpenNext Worker. The optional Pages frontend serves static assets and service-proxies dynamic routes to that Worker; a Pages-only static export would not run the Next API. [4](https://developers.cloudflare.com/workers/framework-guides/web-apps/opennext/) [5](https://developers.cloudflare.com/pages/framework-guides/nextjs/)

The database binding is commented until you provide a **real** Hyperdrive ID. Secrets must be provisioned server-side. The configuration does not pretend that an unset database is production-ready.

### `wrangler.toml`

```toml
name = "xolt"
main = ".open-next/worker.js"
compatibility_date = "2026-10-01"
compatibility_flags = ["nodejs_compat", "global_fetch_strictly_public"]

[assets]
directory = ".open-next/assets"
binding = "ASSETS"

[vars]
APP_ORIGIN = "https://service.example.com"
DEMO_MODE = "false"

[observability]
enabled = true
head_sampling_rate = 0.1

[limits]
cpu_ms = 5000

# Create with: wrangler hyperdrive create xolt-db --connection-string="$DATABASE_URL" --caching-disabled
# Uncomment and replace with the REAL ID returned by that command.
# Query caching must be disabled for transactional, read-after-write consistency.
# [[hyperdrive]]
# binding = "HYPERDRIVE"
# id = "<REAL_HYPERDRIVE_ID>"

[[services]]
binding = "WORKER_SELF_REFERENCE"
service = "xolt"

[[ratelimits]]
name = "AUTH_LIMITER"
namespace_id = "1001"
simple = { limit = 8, period = 60 }

[[ratelimits]]
name = "UPLOAD_LIMITER"
namespace_id = "1002"
simple = { limit = 20, period = 60 }

[[ratelimits]]
name = "PUBLIC_LIMITER"
namespace_id = "1003"
simple = { limit = 120, period = 60 }

# Secrets, never vars/NEXT_PUBLIC_*:
# wrangler secret put AUTH_SECRET
# wrangler secret put IMGBB_API_KEY
# Optional aggregate-only cache:
# wrangler secret put UPSTASH_REDIS_REST_URL
# wrangler secret put UPSTASH_REDIS_REST_TOKEN
```

### `open-next.config.ts`

```ts
import { defineCloudflareConfig } from '@opennextjs/cloudflare';
// All business routes are dynamic. Static assets are cached by Cloudflare.
// No shared Next/ISR cache is used for private equipment or sessions.
export default defineCloudflareConfig({});
```

### `next.config.ts`

```ts
import type { NextConfig } from 'next';
const config: NextConfig = {
  poweredByHeader: false,
  devIndicators: false,
  reactStrictMode: true,
  allowedDevOrigins: ['*.e2b.app', 'localhost'],
  serverExternalPackages: ['pg'],
  // Next's Node tracer otherwise keeps only pg-cloudflare's empty Node export.
  // The Worker bundle must also contain its workerd/TCP implementation.
  outputFileTracingIncludes: {
    '/*': [
      './node_modules/pg-cloudflare/dist/**/*.js',
      './node_modules/pg-cloudflare/esm/**/*.mjs',
    ],
  },
  experimental: { optimizePackageImports: ['lucide-react'] },
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Permissions-Policy', value: 'camera=(self), bluetooth=(self), geolocation=()' },
        ],
      },
      {
        source: '/sw.js',
        headers: [
          { key: 'Cache-Control', value: 'no-cache, no-store, must-revalidate' },
          { key: 'Service-Worker-Allowed', value: '/' },
        ],
      },
    ];
  },
};
export default config;
```

### `public/_headers`

```text
/_next/static/*
  Cache-Control: public, max-age=31536000, immutable
  X-Content-Type-Options: nosniff
/icons/*
  Cache-Control: public, max-age=86400
  X-Content-Type-Options: nosniff
/manifest.json
  Cache-Control: public, max-age=3600
  Content-Type: application/manifest+json
/sw.js
  Cache-Control: no-cache, no-store, must-revalidate
  Service-Worker-Allowed: /
/offline.html
  Cache-Control: public, max-age=3600
```

### `public/manifest.json`

```json
{
  "id": "/",
  "name": "Xolt — Servis markazi",
  "short_name": "Xolt",
  "description": "Qabul qiling. Tuzating. Topshiring. Servis jarayonlari nazorat ostida.",
  "lang": "uz",
  "dir": "ltr",
  "start_url": "/?source=pwa",
  "scope": "/",
  "display": "standalone",
  "orientation": "any",
  "background_color": "#f7f8f5",
  "theme_color": "#f7f8f5",
  "categories": ["business", "productivity"],
  "icons": [
    { "src": "/icons/icon-192.png", "sizes": "192x192", "type": "image/png", "purpose": "any" },
    { "src": "/icons/icon-512.png", "sizes": "512x512", "type": "image/png", "purpose": "any" },
    {
      "src": "/icons/maskable-512.png",
      "sizes": "512x512",
      "type": "image/png",
      "purpose": "maskable"
    }
  ],
  "shortcuts": [
    {
      "name": "Qurilma qo‘shish",
      "url": "/?modal=add",
      "icons": [{ "src": "/icons/icon-192.png", "sizes": "192x192" }]
    },
    {
      "name": "QR skanerlash",
      "url": "/?modal=scan",
      "icons": [{ "src": "/icons/icon-192.png", "sizes": "192x192" }]
    }
  ]
}
```

### `public/sw.js`

```js
/* Private-by-design: never cache authenticated HTML, RSC, API responses, photos,
   customer data, or mutations. Offline mode is a static, non-sensitive shell. */
const VERSION = 'xolt-static-v2';
const CORE = [
  '/offline.html',
  '/manifest.json',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/icon.svg',
];
self.addEventListener('install', (event) =>
  event.waitUntil(
    caches
      .open(VERSION)
      .then((cache) => cache.addAll(CORE))
      .then(() => self.skipWaiting()),
  ),
);
self.addEventListener('activate', (event) =>
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => (k.startsWith('xolt-') || k.startsWith('ustax-')) && k !== VERSION)
            .map((k) => caches.delete(k)),
        ),
      )
      .then(() => self.clients.claim()),
  ),
);
self.addEventListener('fetch', (event) => {
  const request = event.request,
    url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (request.mode === 'navigate') {
    event.respondWith(fetch(request).catch(() => caches.match('/offline.html')));
    return;
  }
  const safe = url.pathname.startsWith('/_next/static/') || CORE.includes(url.pathname);
  if (!safe) return;
  event.respondWith(
    caches.open(VERSION).then(async (cache) => {
      const hit = await cache.match(request);
      if (hit) return hit;
      const response = await fetch(request);
      if (response.ok && response.type === 'basic') {
        const copy = response.clone();
        event.waitUntil(
          (async () => {
            await cache.put(request, copy);
            const keys = await cache.keys();
            if (keys.length > 100)
              await cache.delete(
                keys.find((k) => !CORE.includes(new URL(k.url).pathname)) || keys[0],
              );
          })(),
        );
      }
      return response;
    }),
  );
});
```

### `wrangler.pages.toml`

```toml
name = "xolt-frontend"
pages_build_output_dir = "pages-artifact"
compatibility_date = "2026-10-01"

[[services]]
binding = "APP"
service = "xolt"
```

### `deploy/pages/_worker.js`

```js
// Cloudflare Pages Advanced Mode: static assets on Pages, dynamic Next routes
// and APIs on the service-bound OpenNext Worker. Keep both on ONE public origin.
const CORE = new Set(['/manifest.json', '/sw.js', '/offline.html']);
export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (
      pathname.startsWith('/_next/static/') ||
      pathname.startsWith('/icons/') ||
      CORE.has(pathname)
    ) {
      const response = await env.ASSETS.fetch(request);
      const headers = new Headers(response.headers);
      if (pathname.startsWith('/_next/static/'))
        headers.set('Cache-Control', 'public, max-age=31536000, immutable');
      else if (pathname === '/sw.js') {
        headers.set('Cache-Control', 'no-store');
        headers.set('Service-Worker-Allowed', '/');
      }
      headers.set('X-Content-Type-Options', 'nosniff');
      return new Response(response.body, { status: response.status, headers });
    }
    return env.APP.fetch(request);
  },
};
```

### `deploy/cache-rules.json`

```json
{
  "name": "Xolt safe cache policy",
  "kind": "zone",
  "phase": "http_request_cache_settings",
  "rules": [
    {
      "description": "Never edge-cache private HTML, RSC, API, QR status or uploads",
      "enabled": true,
      "expression": "(http.host eq \"__APP_HOST__\" and not starts_with(http.request.uri.path, \"/_next/static/\") and not starts_with(http.request.uri.path, \"/icons/\") and not (http.request.uri.path in {\"/manifest.json\" \"/offline.html\"}))",
      "action": "set_cache_settings",
      "action_parameters": {
        "cache": false
      }
    },
    {
      "description": "Immutable, content-hashed Next.js assets only",
      "enabled": true,
      "expression": "(http.host eq \"__APP_HOST__\" and starts_with(http.request.uri.path, \"/_next/static/\"))",
      "action": "set_cache_settings",
      "action_parameters": {
        "cache": true,
        "edge_ttl": {
          "mode": "override_origin",
          "default": 31536000
        },
        "browser_ttl": {
          "mode": "override_origin",
          "default": 31536000
        }
      }
    }
  ]
}
```

## 3. Database schema

Run these as numbered migrations with `npm run db:migrate` using a DDL-capable connection. The four requested tables are joined by workspace, counter, session and upload tables needed for tenant isolation, revocation and image authorization. Audit logs are immutable; every equipment write supplies a transaction-local actor ID. A non-owner application role and backup policy remain required.

### `db/001_schema.sql`

```sql
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE TABLE workspaces (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name varchar(120) NOT NULL,
  city varchar(80) NOT NULL DEFAULT 'Toshkent',
  require_handover_photo boolean NOT NULL DEFAULT false,
  data_version bigint NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE workspace_counters (
  workspace_id uuid PRIMARY KEY REFERENCES workspaces(id) ON DELETE RESTRICT,
  last_order bigint NOT NULL DEFAULT 0 CHECK (last_order >= 0)
);
CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE RESTRICT,
  full_name varchar(120) NOT NULL,
  phone varchar(16) NOT NULL UNIQUE CHECK (phone ~ '^\+[1-9][0-9]{7,14}$'),
  password_hash text NOT NULL,
  role text NOT NULL DEFAULT 'worker' CHECK (role IN ('admin','worker')),
  avatar_id uuid,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(workspace_id,id)
);
CREATE INDEX users_workspace_idx ON users(workspace_id,created_at);
CREATE TABLE sessions (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX sessions_user_idx ON sessions(user_id);
CREATE INDEX sessions_expiry_idx ON sessions(expires_at);

CREATE TABLE organizations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE RESTRICT,
  name varchar(160) NOT NULL CHECK (length(btrim(name)) > 0),
  normalized_name text GENERATED ALWAYS AS (lower(btrim(name))) STORED,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(workspace_id,normalized_name),
  UNIQUE(workspace_id,id)
);
CREATE INDEX organizations_name_trgm ON organizations USING gin(normalized_name gin_trgm_ops);

CREATE TABLE uploads (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE RESTRICT,
  owner_id uuid NOT NULL,
  kind text NOT NULL CHECK(kind IN ('equipment','receipt','avatar')),
  url text NOT NULL CHECK (url LIKE 'https://i.ibb.co/%'),
  mime text NOT NULL CHECK(mime IN ('image/jpeg','image/png','image/webp')),
  size_bytes integer NOT NULL CHECK(size_bytes > 0 AND size_bytes <= 5242880),
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY(workspace_id,owner_id) REFERENCES users(workspace_id,id) ON DELETE RESTRICT,
  UNIQUE(workspace_id,id)
);
ALTER TABLE users ADD CONSTRAINT users_avatar_workspace_fk
  FOREIGN KEY(workspace_id,avatar_id) REFERENCES uploads(workspace_id,id) ON DELETE RESTRICT;

CREATE TABLE equipment (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE RESTRICT,
  order_no bigint NOT NULL CHECK(order_no > 0),
  short_id varchar(10) NOT NULL UNIQUE DEFAULT upper(encode(gen_random_bytes(5),'hex')),
  -- 192 bits of entropy. Never use order_no or short_id as a public access credential.
  public_token varchar(32) NOT NULL UNIQUE DEFAULT rtrim(translate(encode(gen_random_bytes(24),'base64'),'+/','-_'),'='),
  name varchar(160) NOT NULL,
  serial_number varchar(120) NOT NULL,
  owner_name varchar(120) NOT NULL,
  phone varchar(16) NOT NULL CHECK(phone ~ '^\+[1-9][0-9]{7,14}$'),
  organization_id uuid,
  issue text NOT NULL DEFAULT '' CHECK(length(issue)<=2000),
  kind text NOT NULL DEFAULT 'other' CHECK(kind IN ('phone','laptop','printer','monitor','appliance','other')),
  status text NOT NULL DEFAULT 'repairing' CHECK(status IN ('repairing','ready','returned')),
  photo_id uuid,
  receipt_id uuid,
  breakdown_at timestamptz NOT NULL DEFAULT now(),
  repaired_at timestamptz,
  returned_at timestamptz,
  created_by uuid NOT NULL,
  version integer NOT NULL DEFAULT 1 CHECK(version>0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  search_text text GENERATED ALWAYS AS (lower(name||' '||serial_number||' '||owner_name||' '||phone||' '||short_id)) STORED,
  FOREIGN KEY(workspace_id,organization_id) REFERENCES organizations(workspace_id,id) ON DELETE RESTRICT,
  FOREIGN KEY(workspace_id,created_by) REFERENCES users(workspace_id,id) ON DELETE RESTRICT,
  FOREIGN KEY(workspace_id,photo_id) REFERENCES uploads(workspace_id,id) ON DELETE RESTRICT,
  FOREIGN KEY(workspace_id,receipt_id) REFERENCES uploads(workspace_id,id) ON DELETE RESTRICT,
  UNIQUE(workspace_id,order_no),
  UNIQUE(workspace_id,id),
  CHECK((status='repairing' AND repaired_at IS NULL AND returned_at IS NULL)
     OR (status='ready' AND repaired_at IS NOT NULL AND returned_at IS NULL)
     OR (status='returned' AND repaired_at IS NOT NULL AND returned_at IS NOT NULL))
);
CREATE INDEX equipment_recent_idx ON equipment(workspace_id,order_no DESC);
CREATE INDEX equipment_status_idx ON equipment(workspace_id,status,order_no DESC);
CREATE INDEX equipment_org_idx ON equipment(workspace_id,organization_id);
CREATE INDEX equipment_phone_idx ON equipment(workspace_id,phone);
CREATE INDEX equipment_created_idx ON equipment(workspace_id,created_at);
CREATE INDEX equipment_returned_idx ON equipment(workspace_id,returned_at) WHERE returned_at IS NOT NULL;
CREATE INDEX equipment_search_trgm ON equipment USING gin(search_text gin_trgm_ops);

CREATE TABLE repair_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE RESTRICT,
  equipment_id uuid NOT NULL,
  actor_id uuid NOT NULL,
  actor_name varchar(120) NOT NULL,
  action text NOT NULL CHECK(action IN ('created','status_changed','updated')),
  from_status text CHECK(from_status IN ('repairing','ready','returned')),
  to_status text NOT NULL CHECK(to_status IN ('repairing','ready','returned')),
  changes jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY(workspace_id,equipment_id) REFERENCES equipment(workspace_id,id) ON DELETE RESTRICT,
  FOREIGN KEY(workspace_id,actor_id) REFERENCES users(workspace_id,id) ON DELETE RESTRICT
);
CREATE INDEX repair_logs_equipment_idx ON repair_logs(workspace_id,equipment_id,created_at DESC);
CREATE INDEX repair_logs_recent_idx ON repair_logs(workspace_id,created_at DESC);

CREATE FUNCTION protect_repair_logs() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Repair history is append-only'; END $$;
CREATE TRIGGER repair_logs_append_only BEFORE UPDATE OR DELETE ON repair_logs
  FOR EACH ROW EXECUTE FUNCTION protect_repair_logs();

CREATE FUNCTION audit_equipment() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE actor uuid; actor_label text; delta jsonb; previous_status text;
BEGIN
  actor := nullif(current_setting('app.actor_id',true),'')::uuid;
  IF actor IS NULL THEN RAISE EXCEPTION 'Equipment writes require app.actor_id'; END IF;
  SELECT full_name INTO actor_label FROM users WHERE id=actor AND workspace_id=NEW.workspace_id AND is_active;
  IF actor_label IS NULL THEN RAISE EXCEPTION 'Invalid equipment actor'; END IF;
  IF NEW.status='returned' AND NEW.receipt_id IS NULL AND
    (SELECT require_handover_photo FROM workspaces WHERE id=NEW.workspace_id)
    THEN RAISE EXCEPTION 'Handover photo required'; END IF;
  IF TG_OP='INSERT' THEN
    delta := jsonb_build_object('after',to_jsonb(NEW)-'search_text'); previous_status := NULL;
  ELSE
    delta := jsonb_build_object('before',to_jsonb(OLD)-'search_text','after',to_jsonb(NEW)-'search_text'); previous_status := OLD.status;
  END IF;
  INSERT INTO repair_logs(workspace_id,equipment_id,actor_id,actor_name,action,from_status,to_status,changes)
  VALUES(NEW.workspace_id,NEW.id,actor,actor_label,
    CASE WHEN TG_OP='INSERT' THEN 'created' WHEN previous_status IS DISTINCT FROM NEW.status THEN 'status_changed' ELSE 'updated' END,
    previous_status,NEW.status,delta);
  RETURN NEW;
END $$;
CREATE TRIGGER equipment_audit AFTER INSERT OR UPDATE ON equipment FOR EACH ROW EXECUTE FUNCTION audit_equipment();

CREATE FUNCTION bump_workspace_version() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN UPDATE workspaces SET data_version=data_version+1 WHERE id=NEW.workspace_id; RETURN NEW; END $$;
CREATE TRIGGER equipment_revision AFTER INSERT OR UPDATE ON equipment FOR EACH ROW EXECUTE FUNCTION bump_workspace_version();
CREATE TRIGGER organizations_revision AFTER INSERT OR UPDATE ON organizations FOR EACH ROW EXECUTE FUNCTION bump_workspace_version();

-- Run once using your DBA account, after creating a non-owner LOGIN role xolt_app:
-- GRANT CONNECT ON DATABASE xolt TO xolt_app;
-- GRANT USAGE ON SCHEMA public TO xolt_app;
-- GRANT SELECT ON ALL TABLES IN SCHEMA public TO xolt_app;
-- GRANT INSERT, UPDATE ON workspaces,workspace_counters,users,organizations,equipment TO xolt_app;
-- GRANT INSERT ON repair_logs,uploads TO xolt_app;
-- GRANT INSERT, DELETE ON sessions TO xolt_app;
-- No DELETE on equipment/users; no UPDATE or DELETE on repair_logs.
-- Schedule DELETE FROM sessions WHERE expires_at < now() as a privileged maintenance job.
COMMIT;
```

### `db/002_last_admin.sql`

```sql
BEGIN;
-- Serialize changes to a workspace's administrators, preventing two concurrent
-- deactivation requests from leaving a service center without an active admin.
CREATE FUNCTION protect_last_admin() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.role='admin' AND OLD.is_active AND (NOT NEW.is_active OR NEW.role<>'admin') THEN
    PERFORM 1 FROM workspaces WHERE id=OLD.workspace_id FOR UPDATE;
    IF NOT EXISTS(SELECT 1 FROM users WHERE workspace_id=OLD.workspace_id AND id<>OLD.id AND role='admin' AND is_active)
      THEN RAISE EXCEPTION 'Cannot deactivate the last active administrator' USING ERRCODE='23514'; END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER users_last_admin BEFORE UPDATE ON users FOR EACH ROW EXECUTE FUNCTION protect_last_admin();
COMMIT;
```

## 4. Core components & code snippets

The following are the complete core modules. QR generation, Cropper, camera fallback, and Excel code are lazy loaded. BLE is model-specific and cannot support Classic SPP/iOS by pretending all printers share a GATT UUID. See the deployment guide for physical-printer acceptance testing and the browser print fallback.

### `components/forms/organization-input.tsx`

```tsx
'use client';
import { useEffect, useId, useState } from 'react';
import { Building2, Check, Plus, LoaderCircle, ChevronDown } from 'lucide-react';
import type { Organization } from '@/lib/types';
import { api } from '@/lib/client/api';
import { useI18n } from '../providers';
export function OrganizationInput({
  value,
  onChange,
  disabled = false,
}: {
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
}) {
  const { t } = useI18n();
  const id = useId();
  const [open, setOpen] = useState(false),
    [items, setItems] = useState<Organization[]>([]),
    [loading, setLoading] = useState(false),
    [active, setActive] = useState(-1),
    [focusVersion, setFocusVersion] = useState(0);
  useEffect(() => {
    if (!open) return;
    const abort = new AbortController();
    const timeout = setTimeout(() => {
      setLoading(true);
      api<Organization[]>('/api/organizations?q=' + encodeURIComponent(value), {
        signal: abort.signal,
      })
        .then((items) => {
          setItems(items);
          setActive(-1);
        })
        .catch(() => {})
        .finally(() => {
          if (!abort.signal.aborted) setLoading(false);
        });
    }, 180);
    return () => {
      clearTimeout(timeout);
      abort.abort();
    };
  }, [value, open, focusVersion]);
  const select = (name: string) => {
    onChange(name);
    setOpen(false);
  };
  const isNew =
    value.trim().length >= 2 &&
    !items.some((o) => o.name.toLowerCase() === value.trim().toLowerCase());
  return (
    <div className="autocomplete">
      <div className="input-with-icon">
        <Building2 size={16} />
        <input
          value={value}
          maxLength={160}
          disabled={disabled}
          placeholder={t('organizationPlaceholder')}
          autoComplete="off"
          role="combobox"
          aria-expanded={open}
          aria-controls={id}
          aria-autocomplete="list"
          aria-activedescendant={active >= 0 ? `${id}-${active}` : undefined}
          onChange={(e) => {
            onChange(e.target.value);
            setOpen(true);
          }}
          onFocus={() => {
            setOpen(true);
            setFocusVersion((v) => v + 1);
          }}
          onBlur={() => setTimeout(() => setOpen(false), 120)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              setOpen(true);
              setActive((a) => Math.min(items.length - 1, a + 1));
            }
            if (e.key === 'ArrowUp') {
              e.preventDefault();
              setActive((a) => Math.max(0, a - 1));
            }
            if (e.key === 'Enter' && open && active >= 0 && items[active]) {
              e.preventDefault();
              select(items[active].name);
            }
            if (e.key === 'Escape') {
              e.stopPropagation();
              setOpen(false);
            }
          }}
        />
        {loading ? (
          <LoaderCircle size={14} className="spin input-end" />
        ) : (
          <ChevronDown size={14} className="input-end" />
        )}
      </div>
      {open && (
        <div
          className="autocomplete-menu"
          id={id}
          role="listbox"
          aria-label={t('selectOrganization')}
        >
          {items.slice(0, 6).map((item, index) => (
            <button
              type="button"
              role="option"
              aria-selected={active === index}
              id={`${id}-${index}`}
              className={active === index ? 'active' : ''}
              key={item.id}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => select(item.name)}
            >
              <span className="autocomplete-icon">
                <Building2 size={15} />
              </span>
              <span>
                {item.name}
                <small>
                  {item.equipmentCount} {t('devices')}
                </small>
              </span>
              {item.name.toLowerCase() === value.toLowerCase() && <Check size={15} />}
            </button>
          ))}
          {isNew && (
            <div className="autocomplete-new">
              <Plus size={15} />
              <span>
                <b>“{value.trim()}”</b>
                <small>{t('newOrganization')}</small>
              </span>
            </div>
          )}
          {!items.length && !isNew && !loading && (
            <div className="autocomplete-empty">{t('organizationPlaceholder')}</div>
          )}
        </div>
      )}
    </div>
  );
}
```

### `components/qr-label.tsx`

```tsx
'use client';
import { useEffect, useRef, useState } from 'react';
import { Printer, Bluetooth, Download, ExternalLink, Copy, ShieldCheck } from 'lucide-react';
import type { Equipment } from '@/lib/types';
import { useI18n, useToast } from './providers';
import { Button } from './ui/primitives';
import {
  buildLabel,
  printBluetooth,
  printBrowserLabel,
  type PrinterProfile,
} from '@/lib/client/printer';
import { errorMessage } from '@/lib/client/api';
import { readLocal } from '@/lib/client/storage';
import { copyText } from '@/lib/client/clipboard';
export function QRLabel({ record }: { record: Equipment }) {
  const { t } = useI18n();
  const toast = useToast();
  const canvas = useRef<HTMLCanvasElement>(null);
  const [url, setUrl] = useState(''),
    [busy, setBusy] = useState(false),
    [ready, setReady] = useState(false);
  useEffect(() => {
    let cancelled = false;
    const link = window.location.origin + '/q/' + record.publicToken;
    setUrl(link);
    import('qrcode')
      .then((qr) => {
        if (cancelled || !canvas.current) return;
        return qr
          .toCanvas(canvas.current, link, {
            width: 256,
            margin: 2,
            errorCorrectionLevel: 'M',
            color: { dark: '#17291d', light: '#ffffff' },
          })
          .then(() => setReady(true));
      })
      .catch(() => toast(t('error'), true));
    return () => {
      cancelled = true;
    };
  }, [record.publicToken]);
  const bluetooth = async () => {
    if (!canvas.current) return;
    try {
      const saved = readLocal('xolt-printer') ?? readLocal('ustax-printer');
      if (!saved) throw new Error(t('printerNotConfigured'));
      const profile = JSON.parse(saved) as PrinterProfile;
      setBusy(true);
      await printBluetooth(
        profile,
        buildLabel(record.orderNumber, record.shortId, url, canvas.current, profile.qrMode),
      );
    } catch (error) {
      if ((error as Error).name !== 'NotFoundError') toast(errorMessage(error), true);
    } finally {
      setBusy(false);
    }
  };
  const download = () => {
    if (!canvas.current) return;
    const a = document.createElement('a');
    a.href = canvas.current.toDataURL('image/png');
    a.download = `xolt-${record.orderNumber}-qr.png`;
    a.click();
  };
  return (
    <div className="qr-section">
      <div className="qr-content">
        <div className="qr-canvas">
          <canvas ref={canvas} />
        </div>
        <div>
          <span className="eyebrow">{t('qrLabel')}</span>
          <h3>#{record.orderNumber}</h3>
          <p>{t('qrHint')}</p>
          <div className="qr-small-actions">
            <button onClick={download} disabled={!ready}>
              <Download size={13} />
              {t('downloadQR')}
            </button>
            <a href={url} target="_blank" rel="noreferrer">
              <ExternalLink size={13} />
              {t('publicPage')}
            </a>
          </div>
        </div>
      </div>
      <div className="qr-buttons">
        <Button
          variant="secondary"
          onClick={() =>
            canvas.current && printBrowserLabel(canvas.current, record.orderNumber, record.shortId)
          }
          disabled={!ready}
        >
          <Printer size={15} />
          {t('print')}
        </Button>
        <Button variant="secondary" loading={busy} disabled={!ready} onClick={bluetooth}>
          <Bluetooth size={15} />
          {t('bluetoothPrint')}
        </Button>
        <button
          className="icon-button copy-link"
          aria-label={t('copyLink')}
          onClick={async () => {
            try {
              await copyText(url);
              toast(t('linkCopied'));
            } catch {
              toast(url);
            }
          }}
        >
          <Copy size={16} />
        </button>
      </div>
      <p className="privacy-note">
        <ShieldCheck size={13} />
        {t('qrPrivacy')}
      </p>
    </div>
  );
}
```

### `lib/client/printer.ts`

```ts
// Web Bluetooth only supports BLE GATT, not Bluetooth Classic/SPP or iOS Safari.
// UUIDs/command support are model-specific; obtain them from the printer vendor.
export interface PrinterProfile {
  serviceUuid: string;
  characteristicUuid: string;
  chunkSize?: number;
  qrMode?: 'native' | 'raster';
}
interface GattCharacteristic {
  properties: { writeWithoutResponse?: boolean; write?: boolean };
  writeValueWithoutResponse?: (data: BufferSource) => Promise<void>;
  writeValueWithResponse?: (data: BufferSource) => Promise<void>;
  writeValue?: (data: BufferSource) => Promise<void>;
}
interface BluetoothDevice {
  gatt?: {
    connect: () => Promise<{
      getPrimaryService: (
        uuid: string,
      ) => Promise<{ getCharacteristic: (uuid: string) => Promise<GattCharacteristic> }>;
    }>;
    disconnect: () => void;
  };
}
interface BluetoothNavigator {
  requestDevice: (options: {
    filters: { services: string[] }[];
    optionalServices: string[];
  }) => Promise<BluetoothDevice>;
}
const encode = (s: string) => new TextEncoder().encode(s);
function concat(parts: Uint8Array[]) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let i = 0;
  for (const p of parts) {
    out.set(p, i);
    i += p.length;
  }
  return out;
}
export function escPosQr(url: string): Uint8Array {
  const data = encode(url);
  if (data.length > 2000) throw new Error('QR URL too long');
  const n = data.length + 3;
  return concat([
    new Uint8Array([29, 40, 107, 4, 0, 49, 65, 50, 0]),
    new Uint8Array([29, 40, 107, 3, 0, 49, 67, 4]),
    new Uint8Array([29, 40, 107, 3, 0, 49, 69, 49]),
    new Uint8Array([29, 40, 107, n & 255, n >> 8, 49, 80, 48]),
    data,
    new Uint8Array([29, 40, 107, 3, 0, 49, 81, 48]),
  ]);
}
export function escPosRaster(canvas: HTMLCanvasElement): Uint8Array {
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas unavailable');
  const w = Math.ceil(canvas.width / 8),
    h = canvas.height;
  const pixels = ctx.getImageData(0, 0, canvas.width, h).data;
  const data = new Uint8Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < canvas.width; x++) {
      const i = (y * canvas.width + x) * 4;
      if (pixels[i] + pixels[i + 1] + pixels[i + 2] < 384) data[y * w + (x >> 3)] |= 128 >> x % 8;
    }
  return concat([new Uint8Array([29, 118, 48, 0, w & 255, w >> 8, h & 255, h >> 8]), data]);
}
export function buildLabel(
  orderNumber: string,
  shortId: string,
  url: string,
  canvas?: HTMLCanvasElement,
  mode: 'native' | 'raster' = 'native',
) {
  // Only ASCII on the printer: Uzbek characters require a model-specific code page.
  if (!/^\d+$/.test(orderNumber) || !/^[A-Z0-9]+$/.test(shortId)) throw new Error('Invalid label');
  return concat([
    new Uint8Array([27, 64, 27, 97, 1, 27, 69, 1]),
    encode('XOLT SERVICE\n'),
    new Uint8Array([27, 69, 0]),
    encode(`Order #${orderNumber}\n`),
    mode === 'raster' && canvas ? escPosRaster(canvas) : escPosQr(url),
    encode(`\n${shortId}\n\n\n`),
  ]);
}
export async function printBluetooth(profile: PrinterProfile, data: Uint8Array) {
  const bluetooth = (navigator as Navigator & { bluetooth?: BluetoothNavigator }).bluetooth;
  if (!bluetooth) throw new Error('Web Bluetooth LE mavjud emas. Brauzer orqali chop eting.');
  const valid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (!valid.test(profile.serviceUuid) || !valid.test(profile.characteristicUuid))
    throw new Error('Printer GATT UUID sozlamalarini tekshiring.');
  const device = await bluetooth.requestDevice({
    filters: [{ services: [profile.serviceUuid] }],
    optionalServices: [profile.serviceUuid],
  });
  try {
    if (!device.gatt) throw new Error('GATT mavjud emas');
    const server = await device.gatt.connect(),
      service = await server.getPrimaryService(profile.serviceUuid),
      characteristic = await service.getCharacteristic(profile.characteristicUuid);
    const chunk = Math.max(1, Math.min(180, profile.chunkSize ?? 20));
    for (let i = 0; i < data.length; i += chunk) {
      const part = data.slice(i, i + chunk);
      if (
        characteristic.properties.writeWithoutResponse &&
        characteristic.writeValueWithoutResponse
      )
        await characteristic.writeValueWithoutResponse(part);
      else if (characteristic.writeValueWithResponse)
        await characteristic.writeValueWithResponse(part);
      else if (characteristic.writeValue) await characteristic.writeValue(part);
      else throw new Error('Characteristic is not writable');
      await new Promise((r) => setTimeout(r, 8));
    }
  } finally {
    device.gatt?.disconnect();
  }
}
export function printBrowserLabel(canvas: HTMLCanvasElement, orderNumber: string, shortId: string) {
  document.getElementById('thermal-print-root')?.remove();
  const root = document.createElement('div');
  root.id = 'thermal-print-root';
  const heading = document.createElement('h2');
  heading.textContent = 'XOLT';
  const order = document.createElement('h3');
  order.textContent = '#' + orderNumber;
  const image = document.createElement('img');
  image.src = canvas.toDataURL('image/png');
  image.alt = 'QR';
  const short = document.createElement('p');
  short.textContent = shortId;
  root.append(heading, order, image, short);
  document.body.append(root);
  const clean = () => root.remove();
  window.addEventListener('afterprint', clean, { once: true });
  window.print();
  setTimeout(clean, 30000);
}
```

### `components/url-modal.tsx`

```tsx
'use client';
import { useEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import {
  useLocationParams,
  openUrlModal,
  closeUrlModal,
  replaceUrlModal,
} from '@/lib/client/navigation';
import { X } from 'lucide-react';
import { useI18n } from './providers';
export function useModalRouter() {
  const params = useLocationParams();
  return {
    modal: params.get('modal'),
    id: params.get('id'),
    open: openUrlModal,
    close: closeUrlModal,
    replace: replaceUrlModal,
  };
}
export function URLDrivenModal({
  children,
  title,
  subtitle,
  onClose,
  wide = false,
  drawer = false,
}: {
  children: ReactNode;
  title: string;
  subtitle?: string;
  onClose: () => void;
  wide?: boolean;
  drawer?: boolean;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const { t } = useI18n();
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const first = panel.current?.querySelector<HTMLElement>(
      'input:not([type=file]),button,textarea,[tabindex="0"]',
    );
    first?.focus();
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeRef.current();
      if (e.key === 'Tab') {
        const nodes = panel.current?.querySelectorAll<HTMLElement>(
          'button:not(:disabled),input:not(:disabled):not([type=file]),select,textarea,a[href],[tabindex="0"]',
        );
        if (!nodes?.length) return;
        const first = nodes[0],
          last = nodes[nodes.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener('keydown', key);
    return () => {
      document.body.style.overflow = overflow;
      document.removeEventListener('keydown', key);
      previous?.focus();
    };
  }, []);
  if (typeof document === 'undefined') return null;
  return createPortal(
    <div
      className={`modal-overlay ${drawer ? 'modal-drawer' : ''}`}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className={`modal-card ${wide ? 'modal-wide' : ''}`}
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label={title}
      >
        <div className="modal-heading">
          <div>
            <h2>{title}</h2>
            {subtitle && <p>{subtitle}</p>}
          </div>
          <button className="icon-button modal-close" onClick={onClose} aria-label={t('close')}>
            <X size={20} />
          </button>
        </div>
        {children}
      </div>
    </div>,
    document.body,
  );
}
```

### `lib/client/images.ts`

```ts
import { api } from './api';
export async function optimizeImage(
  file: Blob,
  maxDimension = 1600,
  quality = 0.78,
): Promise<Blob> {
  if (file.size > 20 * 1024 * 1024) throw new Error('Rasm 20 MB dan oshmasin');
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.decoding = 'async';
    image.src = url;
    await image.decode();
    if (image.width * image.height > 50000000) throw new Error('Rasm o‘lchami juda katta');
    const scale = Math.min(1, maxDimension / Math.max(image.width, image.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.width * scale));
    canvas.height = Math.max(1, Math.round(image.height * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Rasmni tayyorlab bo‘lmadi');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    return await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob(
        (blob) => (blob ? resolve(blob) : reject(new Error('Rasmni tayyorlab bo‘lmadi'))),
        'image/jpeg',
        quality,
      ),
    );
  } finally {
    URL.revokeObjectURL(url);
  }
}
export async function uploadImage(file: Blob, kind: 'equipment' | 'receipt' | 'avatar') {
  const optimized = await optimizeImage(file, kind === 'avatar' ? 512 : 1600);
  const form = new FormData();
  form.set('image', optimized, `${kind}.jpg`);
  form.set('kind', kind);
  return api<{ id: string; url: string }>('/api/uploads', { method: 'POST', body: form });
}
```

### `lib/server/imgbb.ts`

```ts
import 'server-only';
import { runtimeEnv, isDemo } from './env';
import { assert } from './errors';
import { safeImgbbUrl } from './security';
export function sniffImage(bytes: Uint8Array): 'image/jpeg' | 'image/png' | 'image/webp' | null {
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return 'image/jpeg';
  if (bytes.slice(0, 8).join(',') === '137,80,78,71,13,10,26,10') return 'image/png';
  if (
    new TextDecoder().decode(bytes.slice(0, 4)) === 'RIFF' &&
    new TextDecoder().decode(bytes.slice(8, 12)) === 'WEBP'
  )
    return 'image/webp';
  return null;
}
export async function uploadToImgbb(
  bytes: Uint8Array,
  mime: string,
  name: string,
): Promise<string> {
  const key = runtimeEnv().IMGBB_API_KEY;
  assert(key, 503, 'imgbb ulanmagan. Serverda IMGBB_API_KEY ni sozlang.', 'UPLOAD_NOT_CONFIGURED');
  const body = new FormData();
  body.set('key', key);
  body.set('image', new Blob([bytes as BlobPart], { type: mime }), name);
  body.set('name', name);
  const response = await fetch('https://api.imgbb.com/1/upload', {
    method: 'POST',
    body,
    signal: AbortSignal.timeout(20000),
    redirect: 'error',
  });
  assert(response.ok, 502, 'Rasm serveriga yuklab bo‘lmadi');
  const result = (await response.json()) as { success?: boolean; data?: { url?: string } };
  const url = result.data?.url;
  assert(result.success && url && safeImgbbUrl(url), 502, 'Rasm serveridan noto‘g‘ri javob');
  return url;
}
```

### `components/avatar-cropper.tsx`

```tsx
'use client';
import { useRef } from 'react';
import Cropper, { type ReactCropperElement } from 'react-cropper';
import 'cropperjs/dist/cropper.css';
import { useI18n } from './providers';
import { Button } from './ui/primitives';
export default function AvatarCropper({
  source,
  onCrop,
  onCancel,
}: {
  source: string;
  onCrop: (blob: Blob) => void;
  onCancel: () => void;
}) {
  const ref = useRef<ReactCropperElement>(null),
    { t } = useI18n();
  return (
    <div className="avatar-crop-area">
      <Cropper
        ref={ref}
        src={source}
        style={{ height: 245, width: '100%' }}
        aspectRatio={1}
        viewMode={1}
        guides={false}
        background={false}
        responsive
        autoCropArea={0.9}
        checkOrientation={false}
      />
      <div className="avatar-crop-controls">
        <Button type="button" variant="secondary" onClick={onCancel}>
          {t('cancel')}
        </Button>
        <Button
          type="button"
          onClick={() =>
            ref.current?.cropper
              .getCroppedCanvas({ width: 512, height: 512, fillColor: '#fff' })
              .toBlob((blob) => blob && onCrop(blob), 'image/jpeg', 0.85)
          }
        >
          {t('usePhoto')}
        </Button>
      </div>
    </div>
  );
}
```

### Device-local display settings (1.1)

Settings now has Appearance, Workspace, Printer and Security tabs. All staff can adjust local display preferences; workspace changes remain admin-only. See [docs/YANGILANISH.md](docs/YANGILANISH.md) for the complete Uzbek guide and the authenticated external-preview testing boundary. `components/settings-view.tsx` contains the live controls and preview; every date consumer uses the shared provider formatters. `lib/client/storage.ts` safely degrades to tab memory when persistence is denied.

### `lib/display-preferences.ts`

```ts
import type { Locale } from './types';

export const DATE_FORMATS = [
  'dd.MM.yyyy',
  'dd/MM/yyyy',
  'yyyy-MM-dd',
  'dd MMM yyyy',
  'dd-MMM',
] as const;
export type DateFormat = (typeof DATE_FORMATS)[number];
export interface DisplayPreferences {
  locale: Locale;
  dateFormat: DateFormat;
  timeFormat: '24h' | '12h';
  showSeconds: boolean;
  fontFamily: 'inter' | 'system' | 'serif';
  textSize: 'small' | 'medium' | 'large';
  textWeight: 'regular' | 'medium';
  density: 'comfortable' | 'compact';
  relativeTime: boolean;
}
export const DEFAULT_PREFERENCES: DisplayPreferences = {
  locale: 'latn',
  dateFormat: 'dd.MM.yyyy',
  timeFormat: '24h',
  showSeconds: false,
  fontFamily: 'inter',
  textSize: 'medium',
  textWeight: 'regular',
  density: 'comfortable',
  relativeTime: true,
};
export const PREFERENCES_KEY = 'xolt.preferences.v1';

// Ignore corrupt/older/unknown values, rather than crashing the whole application.
export function normalizePreferences(
  value: unknown,
  fallback = DEFAULT_PREFERENCES,
): DisplayPreferences {
  if (!value || typeof value !== 'object') return { ...fallback };
  const input = value as Record<string, unknown>;
  const pick = <T extends string>(
    key: keyof DisplayPreferences,
    options: readonly T[],
    defaultValue: T,
  ): T =>
    typeof input[key] === 'string' && options.includes(input[key] as T)
      ? (input[key] as T)
      : defaultValue;
  return {
    locale: pick('locale', ['latn', 'cyrl'], fallback.locale),
    dateFormat: pick('dateFormat', DATE_FORMATS, fallback.dateFormat),
    timeFormat: pick('timeFormat', ['24h', '12h'], fallback.timeFormat),
    showSeconds: typeof input.showSeconds === 'boolean' ? input.showSeconds : fallback.showSeconds,
    fontFamily: pick('fontFamily', ['inter', 'system', 'serif'], fallback.fontFamily),
    textSize: pick('textSize', ['small', 'medium', 'large'], fallback.textSize),
    textWeight: pick('textWeight', ['regular', 'medium'], fallback.textWeight),
    density: pick('density', ['comfortable', 'compact'], fallback.density),
    relativeTime:
      typeof input.relativeTime === 'boolean' ? input.relativeTime : fallback.relativeTime,
  };
}

export function excelDateFormat(preferences: DisplayPreferences, withTime = false) {
  const dates: Record<DateFormat, string> = {
    'dd.MM.yyyy': 'dd.mm.yyyy',
    'dd/MM/yyyy': 'dd/mm/yyyy',
    'yyyy-MM-dd': 'yyyy-mm-dd',
    'dd MMM yyyy': 'dd mmm yyyy',
    'dd-MMM': 'dd-mmm',
  };
  const clock =
    preferences.timeFormat === '12h'
      ? `hh:mm${preferences.showSeconds ? ':ss' : ''} AM/PM`
      : `hh:mm${preferences.showSeconds ? ':ss' : ''}`;
  return dates[preferences.dateFormat] + (withTime ? ' ' + clock : '');
}
```

### `lib/client/storage.ts`

```ts
// Storage/cookies can be denied in embedded previews, private mode, or full disks.
// Preferences still work for this tab; failures must never tear down the app.
const fallback = new Map<string, string>();
const unsaved = new Set<string>();
export function readLocal(key: string): string | null {
  if (typeof window === 'undefined') return null;
  if (unsaved.has(key)) return fallback.get(key) ?? null;
  try {
    return window.localStorage.getItem(key) ?? fallback.get(key) ?? null;
  } catch {
    return fallback.get(key) ?? null;
  }
}
export function writeLocal(key: string, value: string): boolean {
  if (typeof window === 'undefined') return false;
  fallback.set(key, value);
  try {
    window.localStorage.setItem(key, value);
    unsaved.delete(key);
    return true;
  } catch {
    unsaved.add(key);
    return false;
  }
}
export function localStorageAvailable(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const key = '__xolt_storage_check__';
    window.localStorage.setItem(key, '1');
    window.localStorage.removeItem(key);
    return true;
  } catch {
    return false;
  }
}
export function setLocaleCookie(locale: string) {
  try {
    document.cookie = `xolt_locale=${locale};Path=/;Max-Age=31536000;SameSite=Lax`;
  } catch {
    /* Sandboxed frames may deny cookies; locale is still kept in memory. */
  }
}
```

### `lib/client/navigation.ts`

```ts
'use client';
import { useMemo, useSyncExternalStore } from 'react';
import { useSearchParams } from 'next/navigation';

const EVENT = 'xolt:locationchange';
let virtualSearch: string | null = null;
let virtualModalParent: string | null = null;
let closeTimer: ReturnType<typeof setTimeout> | null = null;

function notify() {
  window.dispatchEvent(new Event(EVENT));
}
function subscribe(callback: () => void) {
  const pop = () => {
    virtualSearch = null;
    callback();
  };
  window.addEventListener(EVENT, callback);
  window.addEventListener('popstate', pop);
  return () => {
    window.removeEventListener(EVENT, callback);
    window.removeEventListener('popstate', pop);
  };
}
function snapshot() {
  return virtualSearch ?? window.location.search;
}

// Subscribe to our own event as well as native Back/Forward. This avoids depending
// on Next's private history state, server roundtrips, or iframe router timing.
export function useLocationParams() {
  const nextParams = useSearchParams();
  const serverSearch = nextParams.size ? '?' + nextParams.toString() : '';
  const search = useSyncExternalStore(subscribe, snapshot, () => serverSearch);
  return useMemo(() => new URLSearchParams(search), [search]);
}

export function navigateUrl(
  relative: string,
  options: { replace?: boolean; modalParent?: string | null } = {},
) {
  const url = new URL(relative, window.location.href);
  if (url.origin !== window.location.origin)
    throw new Error('Only same-origin application navigation is allowed');
  if (closeTimer) {
    clearTimeout(closeTimer);
    closeTimer = null;
  }
  virtualSearch = null;
  virtualModalParent = options.modalParent ?? null;
  try {
    // Do not copy Next's internal __NA state; Next merges its own state itself.
    const state = {
      xoltModal: options.modalParent !== undefined && options.modalParent !== null,
      xoltModalParent: options.modalParent ?? null,
    };
    window.history[options.replace ? 'replaceState' : 'pushState'](
      state,
      '',
      url.pathname + url.search + url.hash,
    );
  } catch {
    // An opaque sandbox may prohibit History APIs. Keep this tab interactive.
    virtualSearch = url.search;
  }
  notify();
}

export function updateQuery(values: Record<string, string | null>, replace = true) {
  const url = new URL(window.location.href);
  url.search = snapshot();
  for (const [key, value] of Object.entries(values)) {
    if (value !== null && value !== '') url.searchParams.set(key, value);
    else url.searchParams.delete(key);
  }
  navigateUrl(url.pathname + url.search, { replace });
}

export function openUrlModal(name: string, id?: string) {
  const url = new URL(window.location.href);
  url.search = snapshot();
  const alreadyOpen = url.searchParams.has('modal');
  let parent = url.pathname + url.search;
  try {
    if (alreadyOpen && window.history.state?.xoltModalParent)
      parent = window.history.state.xoltModalParent;
  } catch {
    if (alreadyOpen && virtualModalParent) parent = virtualModalParent;
  }
  if (alreadyOpen && !parent.includes('modal=')) {
    /* keep original parent */
  } else if (alreadyOpen) {
    const base = new URL(parent, window.location.href);
    base.searchParams.delete('modal');
    base.searchParams.delete('id');
    parent = base.pathname + base.search;
  }
  url.searchParams.set('modal', name);
  if (id) url.searchParams.set('id', id);
  else url.searchParams.delete('id');
  navigateUrl(url.pathname + url.search, { replace: alreadyOpen, modalParent: parent });
}

export function replaceUrlModal(name: string, id?: string) {
  const url = new URL(window.location.href);
  url.search = snapshot();
  url.searchParams.set('modal', name);
  if (id) url.searchParams.set('id', id);
  else url.searchParams.delete('id');
  let parent = virtualModalParent;
  try {
    parent = window.history.state?.xoltModalParent ?? parent;
  } catch {}
  navigateUrl(url.pathname + url.search, { replace: true, modalParent: parent });
}

export function closeUrlModal() {
  const url = new URL(window.location.href);
  url.search = snapshot();
  url.searchParams.delete('modal');
  url.searchParams.delete('id');
  const clean = url.pathname + url.search;
  let state: { xoltModal?: boolean; xoltModalParent?: string } | null = null;
  try {
    state = window.history.state;
  } catch {}
  const parent = state?.xoltModalParent ?? virtualModalParent;
  if (state?.xoltModal && parent && virtualSearch === null) {
    // Close visually at once; restore the actual history entry with Back.
    virtualSearch = new URL(parent, window.location.href).search;
    notify();
    try {
      window.history.back();
    } catch {
      navigateUrl(parent, { replace: true });
      return;
    }
    closeTimer = setTimeout(() => {
      closeTimer = null;
      if (new URLSearchParams(window.location.search).has('modal'))
        navigateUrl(parent, { replace: true });
      else {
        virtualSearch = null;
        notify();
      }
    }, 250);
  } else navigateUrl(parent ?? clean, { replace: true });
}
```

### `components/providers.tsx`

```tsx
'use client';
import {
  createContext,
  useContext,
  useEffect,
  useState,
  useCallback,
  useMemo,
  useRef,
  type ReactNode,
} from 'react';
import { CheckCircle2, AlertCircle, X } from 'lucide-react';
import type { Locale } from '@/lib/types';
import { translate } from '@/lib/i18n';
import { formatDate, formatTime, weekDay } from '@/lib/utils';
import {
  DEFAULT_PREFERENCES,
  PREFERENCES_KEY,
  normalizePreferences,
  type DisplayPreferences,
} from '@/lib/display-preferences';
import {
  readLocal,
  writeLocal,
  localStorageAvailable,
  setLocaleCookie,
} from '@/lib/client/storage';

interface LocaleContextValue {
  locale: Locale;
  t: (key: string) => string;
  toggleLocale: () => void;
  date: (value: string, withTime?: boolean) => string;
  time: (value: string) => string;
  dayOfWeek: (value: string) => string;
}
const LocaleContext = createContext<LocaleContextValue>({
  locale: 'latn',
  t: (k) => k,
  toggleLocale: () => {},
  date: (value) => formatDate(value),
  time: (value) => formatTime(value),
  dayOfWeek: (value) => weekDay(value),
});
export const useI18n = () => useContext(LocaleContext);
interface PreferencesContextValue {
  preferences: DisplayPreferences;
  updatePreferences: (patch: Partial<DisplayPreferences>) => void;
  resetPreferences: () => void;
  storageAvailable: boolean;
  hydrated: boolean;
}
const PreferencesContext = createContext<PreferencesContextValue>({
  preferences: DEFAULT_PREFERENCES,
  updatePreferences: () => {},
  resetPreferences: () => {},
  storageAvailable: true,
  hydrated: false,
});
export const usePreferences = () => useContext(PreferencesContext);
const ToastContext = createContext<(message: string, error?: boolean) => void>(() => {});
export const useToast = () => useContext(ToastContext);

export function Providers({
  children,
  initialLocale = 'latn',
}: {
  children: ReactNode;
  initialLocale?: Locale;
}) {
  const [preferences, setPreferences] = useState<DisplayPreferences>({
    ...DEFAULT_PREFERENCES,
    locale: initialLocale,
  });
  const preferencesRef = useRef(preferences);
  const [hydrated, setHydrated] = useState(false);
  const [storageAvailable, setStorageAvailable] = useState(true);
  const [toasts, setToasts] = useState<{ id: number; message: string; error: boolean }[]>([]);
  useEffect(() => {
    setStorageAvailable(localStorageAvailable());
    const read = () => {
      const saved = readLocal(PREFERENCES_KEY);
      if (saved) {
        try {
          const loaded = normalizePreferences(JSON.parse(saved), {
            ...DEFAULT_PREFERENCES,
            locale: initialLocale,
          });
          preferencesRef.current = loaded;
          setPreferences(loaded);
        } catch {}
      } else {
        // One-time migration from the original demo's locale key.
        const locale = readLocal('xolt-locale') ?? readLocal('ustax-locale');
        if (locale === 'latn' || locale === 'cyrl') {
          const loaded: DisplayPreferences = { ...preferencesRef.current, locale };
          preferencesRef.current = loaded;
          setPreferences(loaded);
        }
      }
    };
    read();
    setHydrated(true);
    const change = (event: StorageEvent) => {
      if (event.key === PREFERENCES_KEY) read();
    };
    window.addEventListener('storage', change);
    return () => window.removeEventListener('storage', change);
  }, [initialLocale]);
  useEffect(() => {
    if (!hydrated) return;
    preferencesRef.current = preferences;
    setStorageAvailable(writeLocal(PREFERENCES_KEY, JSON.stringify(preferences)));
    setLocaleCookie(preferences.locale);
    const root = document.documentElement;
    root.lang = preferences.locale === 'cyrl' ? 'uz-Cyrl' : 'uz';
    root.dataset.density = preferences.density;
    root.dataset.textSize = preferences.textSize;
    const families = {
      inter: "'Inter Variable', Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
      system: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Arial, sans-serif",
      serif: "Georgia, 'Times New Roman', serif",
    };
    root.style.setProperty('--font-sans', families[preferences.fontFamily]);
    root.style.setProperty(
      '--text-scale',
      { small: '0.93', medium: '1', large: '1.16' }[preferences.textSize],
    );
    root.style.setProperty(
      '--body-text-weight',
      preferences.textWeight === 'medium' ? '500' : '400',
    );
  }, [preferences, hydrated]);
  const commitPreferences = useCallback((next: DisplayPreferences) => {
    // Persist in the originating user event, not just after paint. A quick Reload
    // immediately after changing a control must keep the selection too.
    preferencesRef.current = next;
    setStorageAvailable(writeLocal(PREFERENCES_KEY, JSON.stringify(next)));
    setLocaleCookie(next.locale);
    setPreferences(next);
  }, []);
  const updatePreferences = useCallback(
    (patch: Partial<DisplayPreferences>) => {
      commitPreferences(normalizePreferences({ ...preferencesRef.current, ...patch }));
    },
    [commitPreferences],
  );
  const resetPreferences = useCallback(
    () => commitPreferences({ ...DEFAULT_PREFERENCES }),
    [commitPreferences],
  );
  const localeValue = useMemo<LocaleContextValue>(
    () => ({
      locale: preferences.locale,
      t: (key) => translate(preferences.locale, key),
      toggleLocale: () =>
        updatePreferences({ locale: preferences.locale === 'latn' ? 'cyrl' : 'latn' }),
      date: (value, withTime = false) =>
        formatDate(value, preferences.locale, withTime, preferences),
      time: (value) => formatTime(value, preferences),
      dayOfWeek: (value) => weekDay(value, preferences.locale),
    }),
    [preferences, updatePreferences],
  );
  const toast = useCallback((message: string, error = false) => {
    const id = Date.now() + Math.random();
    setToasts((old) => [...old.slice(-2), { id, message, error }]);
    window.setTimeout(() => setToasts((old) => old.filter((t) => t.id !== id)), 5500);
  }, []);
  return (
    <PreferencesContext.Provider
      value={{ preferences, updatePreferences, resetPreferences, storageAvailable, hydrated }}
    >
      <LocaleContext.Provider value={localeValue}>
        <ToastContext.Provider value={toast}>
          {children}
          <div className="toast-stack" aria-live="polite">
            {toasts.map((item) => (
              <div key={item.id} className={`toast ${item.error ? 'toast-error' : ''}`}>
                {item.error ? <AlertCircle size={19} /> : <CheckCircle2 size={19} />}
                <span>{item.message}</span>
                <button
                  type="button"
                  className="icon-button"
                  onClick={() => setToasts((old) => old.filter((t) => t.id !== item.id))}
                  aria-label={translate(preferences.locale, 'close')}
                >
                  <X size={15} />
                </button>
              </div>
            ))}
          </div>
        </ToastContext.Provider>
      </LocaleContext.Provider>
    </PreferencesContext.Provider>
  );
}
```

## 5. API / server actions

Next.js route handlers implement the backend. All business writes validate the exact Origin; private responses are no-store at browser/CDN level. Role and tenant checks occur on the server. Authentication validates a signed token **and** a live PostgreSQL session; the cookie is never stored in localStorage.

The six-month period uses calendar-month arithmetic with end-of-month clamping. Both workers and administrators can export, as specified in requirement 6. Handover-photo enforcement is an administrator workspace setting, defaulting to optional.

### `app/api/[...path]/route.ts`

```ts
import { handleRequest } from '@/lib/server/router';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const GET = handleRequest;
export const POST = handleRequest;
export const PATCH = handleRequest;
export const DELETE = handleRequest;
```

### `lib/server/auth.ts`

```ts
import 'server-only';
import { SignJWT, jwtVerify } from 'jose';
import { NextResponse } from 'next/server';
import type { Repository } from './repository';
import type { User } from '@/lib/types';
import { isDemo, runtimeEnv } from './env';
import { assert } from './errors';
const COOKIE = process.env.NODE_ENV === 'production' ? '__Host-xolt_session' : 'xolt_session';
export function parseCookies(header: string | null) {
  const result: Record<string, string> = {};
  for (const item of (header ?? '').split(';')) {
    const i = item.indexOf('=');
    if (i < 1) continue;
    try {
      result[item.slice(0, i).trim()] = decodeURIComponent(item.slice(i + 1));
    } catch {
      /* Ignore malformed cookie encodings rather than returning a 500. */
    }
  }
  return result;
}
function secret() {
  const value = runtimeEnv().AUTH_SECRET;
  assert(
    value && value.length >= 32,
    503,
    'AUTH_SECRET xavfsiz sozlanmagan',
    'AUTH_NOT_CONFIGURED',
  );
  return new TextEncoder().encode(value);
}
export function sixMonthsFrom(now: Date) {
  const date = new Date(now);
  const day = date.getUTCDate();
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() + 6);
  const last = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
  date.setUTCDate(Math.min(day, last));
  return date;
}
export async function verifiedSessionId(request: Request): Promise<string | null> {
  const token = parseCookies(request.headers.get('cookie'))[COOKIE];
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, secret(), {
      algorithms: ['HS256'],
      issuer: 'xolt',
      audience: 'xolt-web',
    });
    return typeof payload.jti === 'string' ? payload.jti : null;
  } catch {
    return null;
  }
}
export async function authenticatedUser(
  request: Request,
  repo: Repository,
  publicRoute = false,
): Promise<User | null> {
  const sid = await verifiedSessionId(request);
  if (sid) {
    const session = await repo.session(sid);
    if (session) return session.user;
  }
  if (
    isDemo() &&
    !publicRoute &&
    !parseCookies(request.headers.get('cookie')).xolt_demo_signedout
  ) {
    return repo.getUser('11111111-1111-4111-8111-111111111111');
  }
  return null;
}
export async function issueSession(user: User, repo: Repository) {
  const now = new Date(),
    expires = sixMonthsFrom(now),
    id = crypto.randomUUID();
  const token = await new SignJWT({})
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setSubject(user.id)
    .setJti(id)
    .setIssuer('xolt')
    .setAudience('xolt-web')
    .setIssuedAt()
    .setExpirationTime(Math.floor(expires.getTime() / 1000))
    .sign(secret());
  await repo.createSession(id, user.id, expires.toISOString());
  const response = NextResponse.json({ user });
  response.cookies.set(COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    expires,
    maxAge: Math.floor((expires.getTime() - now.getTime()) / 1000),
  });
  response.cookies.delete('xolt_demo_signedout');
  return response;
}
export function signedOutResponse() {
  const response = NextResponse.json({ ok: true });
  response.cookies.set(COOKIE, '', {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: 0,
  });
  if (isDemo())
    response.cookies.set('xolt_demo_signedout', '1', {
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
    });
  return response;
}
```

### `lib/server/router.ts`

```ts
import 'server-only';
import { NextResponse } from 'next/server';
import { compare, hash } from 'bcryptjs';
import { z } from 'zod';
import { withRepository, type Repository } from './repository';
import { authenticatedUser, issueSession, signedOutResponse, verifiedSessionId } from './auth';
import { checkOrigin, rateLimit, readJson, readBounded, safeImgbbUrl } from './security';
import { sniffImage, uploadToImgbb } from './imgbb';
import { bootstrap } from './bootstrap';
import { assert, AppError } from './errors';
import { isDemo } from './env';
import {
  equipmentSchema,
  equipmentUpdateSchema,
  phoneSchema,
  profileSchema,
  workerSchema,
  settingsSchema,
  organizationSchema,
} from '@/lib/validation';
import type { EquipmentStatus, Upload, User } from '@/lib/types';
const uuid = z.string().uuid();
const dummyHash = '$2b$12$yqCwJM41lP9ZGwwzP0CN2upj6MIOJQkUsAX1YgWaQst2YPWkxXO0y';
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
    const valid = await compare(input.password, found?.passwordHash ?? dummyHash);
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
      await repo.createWorker(wid, { ...input, passwordHash: await hash(password, 12) }),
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
    if (isDemo()) {
      upload.url = '/api/images/' + id;
      upload.demoData = Buffer.from(image).toString('base64');
    } else upload.url = await uploadToImgbb(image, mime, `${kind}-${id}`);
    await repo.saveUpload(upload);
    return NextResponse.json({ id, url: upload.url }, { status: 201 });
  }
  const image = path.match(/^\/api\/images\/([^/]+)$/);
  if (image && method === 'GET') {
    const upload = await repo.getUpload(wid, uuid.parse(image[1]));
    assert(upload, 404, 'Rasm topilmadi');
    if (isDemo() && upload.demoData)
      return new Response(Buffer.from(upload.demoData, 'base64'), {
        headers: { 'Content-Type': upload.mime },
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
    else if ((error as { code?: string }).code === '23514')
      response = NextResponse.json(
        {
          error: 'Bu amal cheklangan. Oxirgi administratorni o‘chirish mumkin emas.',
          code: 'CONSTRAINT',
        },
        { status: 409 },
      );
    else if ((error as { code?: string }).code === '23505')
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
```

### `lib/server/cache.ts`

```ts
import 'server-only';
import { runtimeEnv } from './env';
import type { Summary } from '@/lib/types';
// Cache aggregate counts only, keyed by a DB-transactionally bumped revision.
// No auth, equipment lists, customer details, public status, or images are cached here.
export async function cachedSummary(
  workspaceId: string,
  revision: number,
  load: () => Promise<Summary>,
): Promise<Summary> {
  const env = runtimeEnv(),
    url = env.UPSTASH_REDIS_REST_URL,
    token = env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) return load();
  const key = `xolt:summary:${workspaceId}:${revision}`;
  const command = async (body: unknown[]) => {
    const r = await fetch(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(1500),
    });
    if (!r.ok) throw new Error('cache unavailable');
    return r.json() as Promise<{ result: unknown }>;
  };
  try {
    const hit = (await command(['GET', key])).result;
    if (typeof hit === 'string') return JSON.parse(hit);
  } catch {
    /* Cache is best effort; DB is the source of truth. */
  }
  const result = await load();
  try {
    await command(['SET', key, JSON.stringify(result), 'EX', 30]);
  } catch {}
  return result;
}
```

### Pooling, correctness and performance

See `lib/server/pg-repository.ts` for the complete parameterized PostgreSQL implementation. Worker pools are request-scoped; Hyperdrive supplies origin connection pooling. Node processes reuse a bounded pool. Hyperdrive query caching is disabled for transactional correctness. Optional Redis aggregate keys include a DB-transactionally bumped workspace revision and expire after 30 seconds.

There is no unsafe shared cache for sessions, customer records, authenticated HTML, RSC payloads, or fresh public status. The service worker caches only static assets and a non-sensitive offline shell. Offline repair mutations are not queued. Sub-millisecond end-to-end network/database response times are not a promise the implementation can truthfully make.

### Verification and external prerequisites

The delivered project passed TypeScript checking, 29 unit tests, 11 real PostgreSQL 17 integration tests, 18 browser workflows, a Next production build, an OpenNext Worker bundle build, a Wrangler dry run, and Pages artifact preparation. No real deployment was performed. imgbb/Hyperdrive credentials, real printer compatibility, and actual Redmi hardware performance require environment-specific testing.

imgbb URLs are public-by-URL, not private objects. Never infer that the authenticated image proxy makes an external imgbb URL private. Large image exports and strict point-in-time reports need a server job and appropriate private download storage; the provided client export uses a stable creation watermark, not a database-wide repeatable-read snapshot.
