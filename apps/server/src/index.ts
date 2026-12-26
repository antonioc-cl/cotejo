import { serve } from '@hono/node-server';
import { createPool } from '@cotejo/db';
import { createCotejoApp } from './app.js';

const PORT = Number(process.env.PORT ?? 4100);
const DATABASE_URL =
  process.env.DATABASE_URL ??
  'postgres://app_runtime:app_runtime_dev_only@127.0.0.1:5439/cotejo_dev';
const WEB_BASE_URL = process.env.WEB_BASE_URL ?? 'http://localhost:5173';
const DRAFT_SIGNING_SECRET =
  process.env.DRAFT_SIGNING_SECRET ?? 'cotejo-dev-draft-secret-change-in-prod!';

const pool = createPool(DATABASE_URL);

const app = createCotejoApp({
  pool,
  allowedOrigins: [WEB_BASE_URL, `http://localhost:${PORT}`, `http://127.0.0.1:${PORT}`],
  webBaseUrl: WEB_BASE_URL,
  draftSigningSecret: DRAFT_SIGNING_SECRET,
  // Local dev adapter: binds explicit session headers (replaced by Better-auth session lookup in prod)
  resolveSession: async (req) => {
    const tenantId = req.headers.get('x-cotejo-tenant-id') ?? process.env.DEV_TENANT_ID;
    const legalEntityId =
      req.headers.get('x-cotejo-entity-id') ?? process.env.DEV_ENTITY_ID;
    const actorId = req.headers.get('x-cotejo-actor-id') ?? 'dev-cfo@cotejo.local';
    if (!tenantId || !legalEntityId) return null;
    return { actorId, scope: { tenantId, legalEntityId } };
  },
});

serve({ fetch: app.fetch, port: PORT }, (info) => {
  console.log(`Cotejo API + MCP server listening on http://127.0.0.1:${info.port}`);
});
