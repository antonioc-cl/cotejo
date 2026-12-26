import { Hono } from 'hono';
import type pg from 'pg';
import { z } from 'zod';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import {
  buildPaymentBatchCsv,
  parseSiiRcvCsv,
  parseSiiRpetcCsv,
  parseSiiRpetcXml,
} from '@cotejo/adapters';
import { RuleDefinitionSchema, RuleModeSchema } from '@cotejo/core';
import {
  createRuleVersion,
  evaluateAndPersistCession,
  findObligationByKey,
  getObligationAuditPack,
  ingestObligation,
  listObligationsQueue,
  listRuleVersions,
  recordCessionEvidence,
  recordDecision,
  recordShadowOutcome,
  recordSourceSnapshot,
  transitionRuleMode,
  type TenantScope,
} from '@cotejo/db';
import {
  createCotejoMcpServer,
  verifyDecisionDraftToken,
} from '@cotejo/mcp';
import { jsonCsrfGuard } from './csrf.js';

export interface SessionContext {
  actorId: string;
  scope: TenantScope;
}

export interface CreateServerOptions {
  pool: pg.Pool;
  allowedOrigins: string[];
  webBaseUrl: string;
  draftSigningSecret: string;
  /**
   * Resolves authenticated human session (Better-auth adapter in production;
   * injectable in tests for deterministic multi-tenant verification).
   */
  resolveSession: (req: Request) => Promise<SessionContext | null>;
}

const IngestRcvBodySchema = z.object({
  csv: z.string().min(1),
  source: z.string().min(1).default('sii_rcv_csv'),
});

const IngestRpetcBodySchema = z.object({
  format: z.enum(['csv', 'xml']),
  content: z.string().min(1),
  status: z.enum(['complete', 'partial', 'failed']).default('complete'),
  validForHours: z.number().positive().max(168).default(24),
});

const RecordDecisionBodySchema = z.object({
  obligationId: z.string().uuid(),
  expectedAssessmentId: z.string().uuid(),
  action: z.enum([
    'approve_for_payment',
    'hold_payment',
    'redirect_to_cessionaire',
    'mark_duplicate',
    'escalate',
  ]),
  idempotencyKey: z.string().min(4).max(200),
  rationale: z.string().min(3).max(1000),
});

const ExportBatchBodySchema = z.object({
  obligationIds: z.array(z.string().uuid()).min(1).max(500),
});

const CreatePolicyBodySchema = z.object({
  ruleKey: z
    .string()
    .min(2)
    .max(120)
    .regex(/^[a-zA-Z0-9._:-]+$/),
  definition: RuleDefinitionSchema,
});

const RecordShadowOutcomeBodySchema = z.object({
  matched: z.boolean(),
});

const TransitionPolicyBodySchema = z.object({
  targetMode: RuleModeSchema,
});

export function createCotejoApp(options: CreateServerOptions) {
  const { pool, allowedOrigins, webBaseUrl, draftSigningSecret, resolveSession } = options;

  const app = new Hono<{ Variables: { session: SessionContext } }>();

  app.get('/api/health', (c) =>
    c.json({ ok: true, service: 'cotejo-server', version: '0.0.1' }),
  );

  // Explicit CSRF protection on all mutating /api/* routes (including JSON)
  app.use('/api/*', jsonCsrfGuard(allowedOrigins));

  // Authenticated session + tenant/entity scope resolution
  app.use('/api/*', async (c, next) => {
    if (c.req.path === '/api/health') {
      await next();
      return;
    }
    const session = await resolveSession(c.req.raw);
    if (!session) {
      return c.json({ error: 'UNAUTHENTICATED' }, 401);
    }
    c.set('session', session);
    await next();
  });

  app.post('/api/ingest/rcv', async (c) => {
    const session = c.get('session');
    const body = IngestRcvBodySchema.safeParse(await c.req.json());
    if (!body.success) {
      return c.json({ error: 'INVALID_BODY', issues: body.error.issues }, 400);
    }

    const parsed = parseSiiRcvCsv(body.data.csv);
    const results: Array<{
      obligationId: string;
      folio: string;
      isDuplicate: boolean;
      assessmentResult: string;
      assessmentId: string;
    }> = [];

    for (const row of parsed.rows) {
      const ing = await ingestObligation(pool, session.scope, {
        issuerRut: row.issuerRut,
        folio: row.folio,
        documentType: row.documentType,
        amountClp: row.amountClp,
        issuedAt: row.issuedAt,
        effectiveAt: row.effectiveAt,
        source: body.data.source,
        rawHash: row.rawHash,
      });

      const assessed = await evaluateAndPersistCession(
        pool,
        session.scope,
        ing.obligationId,
      );

      results.push({
        obligationId: ing.obligationId,
        folio: row.folio,
        isDuplicate: ing.isDuplicate,
        assessmentResult: assessed.assessment.result,
        assessmentId: assessed.id,
      });
    }

    return c.json({
      ingestedCount: results.length,
      warnings: parsed.warnings,
      payloadSha256: parsed.payloadSha256,
      results,
    });
  });

  app.post('/api/ingest/rpetc', async (c) => {
    const session = c.get('session');
    const body = IngestRpetcBodySchema.safeParse(await c.req.json());
    if (!body.success) {
      return c.json({ error: 'INVALID_BODY', issues: body.error.issues }, 400);
    }

    const parsed =
      body.data.format === 'xml'
        ? parseSiiRpetcXml(body.data.content)
        : parseSiiRpetcCsv(body.data.content);

    const now = new Date();
    const validUntil = new Date(
      now.getTime() + body.data.validForHours * 60 * 60 * 1000,
    );

    const snap = await recordSourceSnapshot(pool, session.scope, {
      source: 'sii_rpetc',
      status: body.data.status,
      effectiveAt: now,
      validUntil,
      payloadSha256: parsed.payloadSha256,
    });

    let matchedCessions = 0;
    for (const ces of parsed.cessions) {
      const found = await findObligationByKey(
        pool,
        session.scope,
        ces.issuerRut,
        ces.documentType,
        ces.folio,
      );
      if (found) {
        matchedCessions += 1;
        await recordCessionEvidence(pool, session.scope, {
          obligationId: found.id,
          sourceSnapshotId: snap.id,
          cessionaireRut: ces.cessionaireRut,
          cessionaireName: ces.cessionaireName,
          effectiveAt: ces.effectiveAt,
        });
      }
    }

    // Re-evaluate all obligations in entity scope so clean_valid_until and late cessions update
    const queue = await listObligationsQueue(pool, session.scope, { limit: 500 });
    const reevaluated: Array<{
      obligationId: string;
      result: string;
      supersededDecisionIds: string[];
    }> = [];

    for (const item of queue) {
      const ass = await evaluateAndPersistCession(pool, session.scope, item.obligationId);
      reevaluated.push({
        obligationId: item.obligationId,
        result: ass.assessment.result,
        supersededDecisionIds: ass.supersededDecisionIds,
      });
    }

    return c.json({
      snapshotId: snap.id,
      status: body.data.status,
      validUntil: validUntil.toISOString(),
      parsedCessions: parsed.cessions.length,
      matchedCessions,
      warnings: parsed.warnings,
      reevaluated,
    });
  });

  app.get('/api/queue', async (c) => {
    const session = c.get('session');
    const rawResults = c.req.query('results');
    const results = rawResults
      ? (rawResults.split(',').filter(Boolean) as Array<
          'clean' | 'exception' | 'missing_evidence' | 'not_applicable'
        >)
      : undefined;

    const items = await listObligationsQueue(
      pool,
      session.scope,
      results ? { results } : {},
    );

    return c.json({ count: items.length, items });
  });

  app.get('/api/obligations/:id/audit', async (c) => {
    const session = c.get('session');
    const obligationId = c.req.param('id');
    const asOfRaw = c.req.query('asOf');
    const asOf = asOfRaw ? new Date(asOfRaw) : undefined;
    if (asOf && Number.isNaN(asOf.getTime())) {
      return c.json({ error: 'INVALID_AS_OF_TIMESTAMP' }, 400);
    }

    const pack = await getObligationAuditPack(pool, session.scope, obligationId, asOf);
    if (!pack) {
      return c.json({ error: 'NOT_FOUND' }, 404);
    }
    return c.json(pack);
  });

  app.get('/api/drafts/verify', (c) => {
    const session = c.get('session');
    const token = c.req.query('token');
    if (!token) {
      return c.json({ error: 'MISSING_TOKEN' }, 400);
    }
    try {
      const draft = verifyDecisionDraftToken(token, draftSigningSecret);
      if (
        draft.tenantId !== session.scope.tenantId ||
        draft.legalEntityId !== session.scope.legalEntityId
      ) {
        return c.json({ error: 'DRAFT_SCOPE_MISMATCH' }, 403);
      }
      return c.json({ valid: true, draft });
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : 'INVALID_DRAFT' },
        400,
      );
    }
  });

  app.post('/api/decisions', async (c) => {
    const session = c.get('session');
    const body = RecordDecisionBodySchema.safeParse(await c.req.json());
    if (!body.success) {
      return c.json({ error: 'INVALID_BODY', issues: body.error.issues }, 400);
    }

    try {
      const dec = await recordDecision(pool, session.scope, {
        obligationId: body.data.obligationId,
        expectedAssessmentId: body.data.expectedAssessmentId,
        actorId: session.actorId,
        action: body.data.action,
        idempotencyKey: body.data.idempotencyKey,
        rationale: body.data.rationale,
      });
      return c.json(dec, 201);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('STALE_ASSESSMENT_CAS')) {
        return c.json({ error: 'STALE_ASSESSMENT_CAS', detail: msg }, 409);
      }
      if (msg.includes('duplicate key') || msg.includes('idempotency_key')) {
        return c.json({ error: 'DUPLICATE_IDEMPOTENCY_KEY' }, 409);
      }
      return c.json({ error: 'DECISION_FAILED', detail: msg }, 400);
    }
  });

  app.post('/api/export/payment-batch', async (c) => {
    const session = c.get('session');
    const body = ExportBatchBodySchema.safeParse(await c.req.json());
    if (!body.success) {
      return c.json({ error: 'INVALID_BODY', issues: body.error.issues }, 400);
    }

    const queue = await listObligationsQueue(pool, session.scope, { limit: 500 });
    const byId = new Map(queue.map((q) => [q.obligationId, q]));

    const candidates = body.data.obligationIds.map((id) => {
      const item = byId.get(id);
      if (!item) {
        return {
          obligationId: id,
          issuerRut: 'unknown',
          documentType: 'other' as const,
          folio: 'unknown',
          amountClp: 0,
          latestAssessment: null,
          latestDecision: null,
        };
      }
      return {
        obligationId: item.obligationId,
        issuerRut: item.issuerRut,
        documentType: item.documentType,
        folio: item.folio,
        amountClp: item.amountClp,
        latestAssessment: item.latestAssessment
          ? {
              id: item.latestAssessment.id,
              result: item.latestAssessment.result,
              reasonCode: item.latestAssessment.reasonCode,
              cleanValidUntil: item.latestAssessment.cleanValidUntil,
            }
          : null,
        latestDecision: item.latestDecision
          ? {
              id: item.latestDecision.id,
              action: item.latestDecision.action,
              status: item.latestDecision.status,
            }
          : null,
      };
    });

    const exported = buildPaymentBatchCsv(candidates, new Date());
    if (!exported.ok) {
      return c.json(
        {
          error: 'PAYMENT_BATCH_BLOCKED',
          blockedItems: exported.blockedItems,
        },
        409,
      );
    }

    return new Response(exported.csv, {
      status: 200,
      headers: {
        'content-type': 'text/csv; charset=utf-8',
        'x-cotejo-exported-count': String(exported.exportedCount),
        'x-cotejo-total-clp': String(exported.totalAmountClp),
      },
    });
  });

  app.get('/api/policies', async (c) => {
    const session = c.get('session');
    const includeArchived = c.req.query('includeArchived') !== 'false';
    const allPolicies = await listRuleVersions(pool, session.scope);
    const policies = includeArchived
      ? allPolicies
      : allPolicies.filter((p) => p.mode !== 'archived');

    return c.json({ count: policies.length, policies });
  });

  app.post('/api/policies', async (c) => {
    const session = c.get('session');
    const body = CreatePolicyBodySchema.safeParse(await c.req.json());
    if (!body.success) {
      return c.json({ error: 'INVALID_BODY', issues: body.error.issues }, 400);
    }

    try {
      const created = await createRuleVersion(pool, session.scope, {
        ruleKey: body.data.ruleKey,
        definition: body.data.definition,
        actorId: session.actorId,
      });
      return c.json(created, 201);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.startsWith('POLICY_ALREADY_EXISTS:') || msg.includes('duplicate key')) {
        return c.json({ error: 'POLICY_ALREADY_EXISTS', detail: msg }, 409);
      }
      return c.json({ error: 'POLICY_CREATE_FAILED', detail: msg }, 400);
    }
  });

  app.post('/api/policies/:ruleKey/shadow-outcome', async (c) => {
    const session = c.get('session');
    const ruleKey = c.req.param('ruleKey');
    const body = RecordShadowOutcomeBodySchema.safeParse(await c.req.json());
    if (!body.success) {
      return c.json({ error: 'INVALID_BODY', issues: body.error.issues }, 400);
    }

    try {
      const updated = await recordShadowOutcome(pool, session.scope, {
        ruleKey,
        matched: body.data.matched,
        actorId: session.actorId,
      });
      return c.json(updated, 200);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.startsWith('POLICY_NOT_FOUND:')) {
        return c.json({ error: 'POLICY_NOT_FOUND', detail: msg }, 404);
      }
      if (msg.startsWith('POLICY_TRANSITION_DENIED:')) {
        return c.json(
          {
            error: 'POLICY_TRANSITION_DENIED',
            reason: msg.slice('POLICY_TRANSITION_DENIED:'.length),
            detail: msg,
          },
          409,
        );
      }
      return c.json({ error: 'POLICY_SHADOW_OUTCOME_FAILED', detail: msg }, 400);
    }
  });

  app.post('/api/policies/:ruleKey/transition', async (c) => {
    const session = c.get('session');
    const ruleKey = c.req.param('ruleKey');
    const body = TransitionPolicyBodySchema.safeParse(await c.req.json());
    if (!body.success) {
      return c.json({ error: 'INVALID_BODY', issues: body.error.issues }, 400);
    }

    try {
      const transitioned = await transitionRuleMode(pool, session.scope, {
        ruleKey,
        targetMode: body.data.targetMode,
        actorId: session.actorId,
      });
      return c.json(transitioned, 200);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.startsWith('POLICY_NOT_FOUND:')) {
        return c.json({ error: 'POLICY_NOT_FOUND', detail: msg }, 404);
      }
      if (msg.startsWith('POLICY_TRANSITION_DENIED:')) {
        return c.json(
          {
            error: 'POLICY_TRANSITION_DENIED',
            reason: msg.slice('POLICY_TRANSITION_DENIED:'.length),
            detail: msg,
          },
          409,
        );
      }
      return c.json({ error: 'POLICY_TRANSITION_FAILED', detail: msg }, 400);
    }
  });

  // Read-only + draft-proposal Streamable HTTP MCP surface
  app.all('/mcp', async (c) => {
    const session = await resolveSession(c.req.raw);
    if (!session) {
      return c.json({ error: 'UNAUTHENTICATED' }, 401);
    }

    const mcpServer = createCotejoMcpServer({
      pool,
      scope: session.scope,
      webBaseUrl,
      draftSigningSecret,
    });

    const transport = new WebStandardStreamableHTTPServerTransport({
      enableJsonResponse: true,
    });

    await mcpServer.connect(transport);
    try {
      return await transport.handleRequest(c.req.raw);
    } finally {
      await transport.close();
      await mcpServer.close();
    }
  });

  return app;
}
