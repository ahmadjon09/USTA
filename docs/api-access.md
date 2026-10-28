# API access policy

- Production hosts and credentialed CORS origins are limited to `https://xolt.uz` and `https://www.xolt.uz`. `APP_ORIGIN` cannot widen production access.
- CORS is a browser policy, not authentication. A caller can forge Origin outside a browser. Every private API must verify the signed JWT and a live database session regardless of Origin.
- The router rejects missing, forged and expired JWTs before opening a repository. Dispatch checks the database session (including revocation and active user) before reading private data. Middleware's cookie-presence check is only a preliminary filter.
- API authentication does not use demo auto-login. Demo staff APIs now require an explicit login, even though the demo UI may still auto-select the demo account.
- Anonymous exceptions: `GET /api/public/<32-character-token>` and its `/photo` and `/avatar` resources, plus `POST /api/auth/login` and `/api/auth/logout`. Public resources are token-scoped, never an equipment list.
- Allowlisted OPTIONS preflight requests do not require cookies and return no application data. Foreign origins are rejected. Private unauthenticated responses return 403 / `UNAUTHENTICATED`, preserving the existing client contract.
- API responses are private/no-store, including authentication errors.

## Verification

Run `npx vitest run tests/api-access.test.ts tests/security.test.ts` and `npm run typecheck`.

After deploying to the production Cloudflare worker, test in a signed-out/private browser or with curl **without a session cookie**:

```sh
curl -i https://xolt.uz/api/equipment/
curl -i -H 'Origin: https://xolt.uz' https://xolt.uz/api/equipment/
curl -i -H 'Origin: https://evil.example' https://xolt.uz/api/equipment/
```

All three must deny access without equipment data. The foreign-origin response must not include `Access-Control-Allow-Origin`. An authenticated browser is expected to receive its own workspace equipment when opening the same API URL: that is not anonymous exposure.

If production still serves old JSON after deployment, verify the domain points to the updated worker and purge any legacy Cloudflare cache rules/cache entries for `/api/*`. The source change alone does not update a running production deployment.
