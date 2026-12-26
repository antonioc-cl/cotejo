# `@cotejo/server`

Single backend origin: Hono + oRPC + Better-auth + `mcp-handler`, also serving the built `apps/web` SPA in production (single cookie domain, zero SSR tenant-cache leaks).

## Security Guardrails
- Mandatory `Origin`/`Sec-Fetch-Site` CSRF guard on all `POST/PUT/PATCH/DELETE` JSON endpoints (Hono's built-in CSRF skips `application/json`).
- Effect v4 confined to backend workers/adapters (never imported in `apps/web`).
- All Postgres access runs through `app_runtime` (`NOSUPERUSER NOBYPASSRLS`).
