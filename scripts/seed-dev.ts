/**
 * Idempotent Development Demo Seeder for Cotejo (PostgreSQL 17 + FORCE RLS).
 *
 * Seeds:
 * - Tenant: "Grupo Andino Demo"
 * - Legal Entity 1: "Andino Logistica SpA" (primary DEV_ENTITY_ID)
 *   - Folio 4003 (DTE 33): missing_evidence (ingested prior to RPETC snapshot, never false clean)
 *   - Complete fresh SII RPETC snapshot (valid 24h)
 *   - Folio 4001 (DTE 33): clean + active CFO `approve_for_payment` decision + duplicate ingestion occurrence
 *   - Folio 4002 (DTE 33): exception (`CESSION_DETECTED` to Factoring Austral S.A.)
 *   - Folio 801  (DTE 61): not_applicable (Credit Note, non-cedible under Ley 19.983)
 * - Legal Entity 2: "Andino Inmobiliaria Ltda" (multi-RUT isolation demo)
 *   - Partial SII RPETC snapshot
 *   - Folio 7001 (DTE 33): missing_evidence (`RPETC_SNAPSHOT_INCOMPLETE`)
 *
 * Safe to run repeatedly: uses fixed deterministic UUIDs + `ON CONFLICT DO NOTHING`
 * for tenant bootstrap, and inspects existing append-only ledger rows under `app_runtime`
 * before inserting so re-runs produce zero duplicates and zero errors.
 */

import crypto from 'node:crypto';
import { computeRutDv, normalizeRut } from '../packages/adapters/src/index.js';
import {
  createPool,
  evaluateAndPersistCession,
  findObligationByKey,
  getObligationAuditPack,
  ingestObligation,
  listObligationsQueue,
  recordCessionEvidence,
  recordDecision,
  recordSourceSnapshot,
  withTenantTx,
  type TenantScope,
} from '../packages/db/src/index.js';

const ADMIN_URL =
  process.env.DATABASE_ADMIN_URL ??
  'postgres://postgres:postgres_dev_only@127.0.0.1:5439/cotejo_dev';
const RUNTIME_URL =
  process.env.DATABASE_URL ??
  'postgres://app_runtime:app_runtime_dev_only@127.0.0.1:5439/cotejo_dev';
const SERVER_BASE_URL = process.env.COTEJO_SERVER_URL ?? 'http://127.0.0.1:4100';

// Fixed deterministic IDs for repeatable local demos
const DEMO_TENANT_ID = '11111111-1111-4111-8111-111111111111';
const ENTITY_LOGISTICA_ID = '22222222-2222-4222-8222-222222222221';
const ENTITY_INMOBILIARIA_ID = '22222222-2222-4222-8222-222222222222';
const TAX_ID_LOGISTICA = '33333333-3333-4333-8333-333333333321';
const TAX_ID_INMOBILIARIA = '33333333-3333-4333-8333-333333333322';

function makeValidRut(bodyDigits: string): string {
  return normalizeRut(`${bodyDigits}-${computeRutDv(bodyDigits)}`);
}

const RUT_ANDINO_LOGISTICA = makeValidRut('76111222');
const RUT_ANDINO_INMOBILIARIA = makeValidRut('76111333');
const RUT_PROV_INDUSTRIAL = makeValidRut('76086428');
const RUT_PROV_MAESTRANZA = makeValidRut('76555444');
const RUT_PROV_CORDILLERA = makeValidRut('77234567');
const RUT_PROV_PACIFICO = makeValidRut('77890123');
const RUT_FACTORING_AUSTRAL = makeValidRut('96888777');

const SNAPSHOT_HASH_LOGISTICA_COMPLETE = 'seed:sii_rpetc:andino_logistica:complete:v1';
const SNAPSHOT_HASH_INMOBILIARIA_PARTIAL = 'seed:sii_rpetc:andino_inmobiliaria:partial:v1';
const APPROVE_IDEMPOTENCY_KEY = 'seed-approve-andino-logistica-4001-v1';

async function main() {
  const adminPool = createPool(ADMIN_URL);
  const runtimePool = createPool(RUNTIME_URL);

  try {
    // -----------------------------------------------------------------------
    // 1. Admin bootstrap: Tenant, Legal Entities, and Chilean RUT Tax IDs
    // -----------------------------------------------------------------------
    await adminPool.query(
      `INSERT INTO tenants (id, name)
       VALUES ($1, 'Grupo Andino Demo')
       ON CONFLICT (id) DO NOTHING`,
      [DEMO_TENANT_ID],
    );

    await adminPool.query(
      `INSERT INTO legal_entities (tenant_id, id, legal_name, country_code)
       VALUES
         ($1, $2, 'Andino Logistica SpA', 'CL'),
         ($1, $3, 'Andino Inmobiliaria Ltda', 'CL')
       ON CONFLICT (tenant_id, id) DO NOTHING`,
      [DEMO_TENANT_ID, ENTITY_LOGISTICA_ID, ENTITY_INMOBILIARIA_ID],
    );

    await adminPool.query(
      `INSERT INTO tax_identifiers (tenant_id, legal_entity_id, id, scheme, value)
       VALUES
         ($1, $2, $4, 'CL_RUT', $6),
         ($1, $3, $5, 'CL_RUT', $7)
       ON CONFLICT DO NOTHING`,
      [
        DEMO_TENANT_ID,
        ENTITY_LOGISTICA_ID,
        ENTITY_INMOBILIARIA_ID,
        TAX_ID_LOGISTICA,
        TAX_ID_INMOBILIARIA,
        RUT_ANDINO_LOGISTICA,
        RUT_ANDINO_INMOBILIARIA,
      ],
    );

    const scopeLogistica: TenantScope = {
      tenantId: DEMO_TENANT_ID,
      legalEntityId: ENTITY_LOGISTICA_ID,
    };
    const scopeInmobiliaria: TenantScope = {
      tenantId: DEMO_TENANT_ID,
      legalEntityId: ENTITY_INMOBILIARIA_ID,
    };

    const stats = { created: 0, reused: 0 };

    // -----------------------------------------------------------------------
    // 2. Entity 1: Andino Logistica SpA
    // -----------------------------------------------------------------------

    // 2a. Missing-evidence DTE 33 (Folio 4003) — ingested & evaluated BEFORE any RPETC snapshot
    let oblMissing = await findObligationByKey(
      runtimePool,
      scopeLogistica,
      RUT_PROV_CORDILLERA,
      'dte_33',
      '4003',
    );
    if (!oblMissing) {
      const ing = await ingestObligation(runtimePool, scopeLogistica, {
        issuerRut: RUT_PROV_CORDILLERA,
        folio: '4003',
        documentType: 'dte_33',
        amountClp: 6_450_000,
        issuedAt: new Date('2026-11-04T14:00:00Z'),
        effectiveAt: new Date('2026-11-04T14:00:00Z'),
        source: 'sii_rcv_csv',
        rawHash: crypto
          .createHash('sha256')
          .update('seed:logistica:dte_33:4003')
          .digest('hex'),
      });
      await evaluateAndPersistCession(runtimePool, scopeLogistica, ing.obligationId);
      oblMissing = { id: ing.obligationId };
      stats.created += 1;
    } else {
      stats.reused += 1;
    }

    // 2b. Fresh complete SII RPETC snapshot for Andino Logistica SpA
    let completeSnapshotId = await withTenantTx(
      runtimePool,
      scopeLogistica,
      async (client) => {
        const res = await client.query<{ id: string }>(
          `SELECT id
             FROM source_snapshots
            WHERE source = 'sii_rpetc'
              AND status = 'complete'
              AND payload_sha256 = $1
              AND valid_until > clock_timestamp() + interval '1 hour'
            ORDER BY recorded_at DESC
            LIMIT 1`,
          [SNAPSHOT_HASH_LOGISTICA_COMPLETE],
        );
        return res.rows[0]?.id ?? null;
      },
    );

    if (!completeSnapshotId) {
      const now = new Date();
      const validUntil = new Date(now.getTime() + 24 * 60 * 60 * 1000);
      const snap = await recordSourceSnapshot(runtimePool, scopeLogistica, {
        source: 'sii_rpetc',
        status: 'complete',
        effectiveAt: now,
        validUntil,
        payloadSha256: SNAPSHOT_HASH_LOGISTICA_COMPLETE,
      });
      completeSnapshotId = snap.id;
      stats.created += 1;
    } else {
      stats.reused += 1;
    }

    // 2c. Clean + Approved DTE 33 (Folio 4001) + duplicate ingestion occurrence
    let oblClean = await findObligationByKey(
      runtimePool,
      scopeLogistica,
      RUT_PROV_INDUSTRIAL,
      'dte_33',
      '4001',
    );
    if (!oblClean) {
      const ing = await ingestObligation(runtimePool, scopeLogistica, {
        issuerRut: RUT_PROV_INDUSTRIAL,
        folio: '4001',
        documentType: 'dte_33',
        amountClp: 14_850_000,
        issuedAt: new Date('2026-11-01T12:00:00Z'),
        effectiveAt: new Date('2026-11-01T12:00:00Z'),
        source: 'sii_rcv_csv',
        rawHash: crypto
          .createHash('sha256')
          .update('seed:logistica:dte_33:4001:rcv')
          .digest('hex'),
      });
      oblClean = { id: ing.obligationId };
      stats.created += 1;
    } else {
      stats.reused += 1;
    }

    // Ensure duplicate ingestion occurrence exists (exactly once, idempotently)
    const cleanIngCount = await withTenantTx(runtimePool, scopeLogistica, async (client) => {
      const res = await client.query<{ cnt: string }>(
        `SELECT count(*)::text AS cnt FROM obligation_ingestions WHERE obligation_id = $1`,
        [oblClean.id],
      );
      return Number(res.rows[0]?.cnt ?? '0');
    });

    if (cleanIngCount < 2) {
      await ingestObligation(runtimePool, scopeLogistica, {
        issuerRut: RUT_PROV_INDUSTRIAL,
        folio: '4001',
        documentType: 'dte_33',
        amountClp: 14_850_000,
        issuedAt: new Date('2026-11-01T12:00:00Z'),
        effectiveAt: new Date('2026-11-01T12:00:00Z'),
        source: 'email_pdf',
        rawHash: crypto
          .createHash('sha256')
          .update('seed:logistica:dte_33:4001:email_pdf_duplicate')
          .digest('hex'),
      });
      stats.created += 1;
    } else {
      stats.reused += 1;
    }

    // Ensure clean assessment + active CFO approval decision exist
    const cleanPack = await getObligationAuditPack(runtimePool, scopeLogistica, oblClean.id);
    let latestCleanAssessment = cleanPack?.assessments[cleanPack.assessments.length - 1] ?? null;

    if (!latestCleanAssessment || latestCleanAssessment.result !== 'clean') {
      const persisted = await evaluateAndPersistCession(
        runtimePool,
        scopeLogistica,
        oblClean.id,
      );
      latestCleanAssessment = {
        id: persisted.id,
        result: persisted.assessment.result,
        reasonCode: persisted.assessment.reasonCode,
        summary: persisted.assessment.summary,
        cleanValidUntil: persisted.assessment.cleanValidUntil,
        recordedAt: persisted.recordedAt,
      };
      stats.created += 1;
    } else {
      stats.reused += 1;
    }

    const hasApproveDecision = await withTenantTx(
      runtimePool,
      scopeLogistica,
      async (client) => {
        const res = await client.query<{ id: string }>(
          `SELECT id FROM decisions WHERE idempotency_key = $1 LIMIT 1`,
          [APPROVE_IDEMPOTENCY_KEY],
        );
        return Boolean(res.rows[0]);
      },
    );

    if (!hasApproveDecision && latestCleanAssessment) {
      await recordDecision(runtimePool, scopeLogistica, {
        obligationId: oblClean.id,
        expectedAssessmentId: latestCleanAssessment.id,
        actorId: 'cfo@grupoandino.cl',
        action: 'approve_for_payment',
        idempotencyKey: APPROVE_IDEMPOTENCY_KEY,
        rationale: 'Verified clean against complete SII RPETC snapshot; approved for payment batch.',
      });
      stats.created += 1;
    } else {
      stats.reused += 1;
    }

    // 2d. Ceded exception DTE 33 (Folio 4002)
    let oblCeded = await findObligationByKey(
      runtimePool,
      scopeLogistica,
      RUT_PROV_MAESTRANZA,
      'dte_33',
      '4002',
    );
    if (!oblCeded) {
      const ing = await ingestObligation(runtimePool, scopeLogistica, {
        issuerRut: RUT_PROV_MAESTRANZA,
        folio: '4002',
        documentType: 'dte_33',
        amountClp: 22_900_000,
        issuedAt: new Date('2026-11-02T10:30:00Z'),
        effectiveAt: new Date('2026-11-02T10:30:00Z'),
        source: 'sii_rcv_csv',
        rawHash: crypto
          .createHash('sha256')
          .update('seed:logistica:dte_33:4002')
          .digest('hex'),
      });
      oblCeded = { id: ing.obligationId };
      stats.created += 1;
    } else {
      stats.reused += 1;
    }

    const cededPack = await getObligationAuditPack(runtimePool, scopeLogistica, oblCeded.id);
    if (!cededPack || cededPack.evidence.length === 0) {
      await recordCessionEvidence(runtimePool, scopeLogistica, {
        obligationId: oblCeded.id,
        sourceSnapshotId: completeSnapshotId,
        cessionaireRut: RUT_FACTORING_AUSTRAL,
        cessionaireName: 'Factoring Austral S.A.',
        effectiveAt: new Date('2026-11-03T15:00:00Z'),
      });
      await evaluateAndPersistCession(runtimePool, scopeLogistica, oblCeded.id);
      stats.created += 1;
    } else if (cededPack.assessments.length === 0) {
      await evaluateAndPersistCession(runtimePool, scopeLogistica, oblCeded.id);
      stats.created += 1;
    } else {
      stats.reused += 1;
    }

    // 2e. Credit Note DTE 61 (Folio 801) -> not_applicable
    let oblCreditNote = await findObligationByKey(
      runtimePool,
      scopeLogistica,
      RUT_PROV_MAESTRANZA,
      'dte_61',
      '801',
    );
    if (!oblCreditNote) {
      const ing = await ingestObligation(runtimePool, scopeLogistica, {
        issuerRut: RUT_PROV_MAESTRANZA,
        folio: '801',
        documentType: 'dte_61',
        amountClp: 1_900_000,
        issuedAt: new Date('2026-11-03T18:00:00Z'),
        effectiveAt: new Date('2026-11-03T18:00:00Z'),
        source: 'sii_rcv_csv',
        rawHash: crypto
          .createHash('sha256')
          .update('seed:logistica:dte_61:801')
          .digest('hex'),
      });
      await evaluateAndPersistCession(runtimePool, scopeLogistica, ing.obligationId);
      oblCreditNote = { id: ing.obligationId };
      stats.created += 1;
    } else {
      stats.reused += 1;
    }

    // -----------------------------------------------------------------------
    // 3. Entity 2: Andino Inmobiliaria Ltda (Multi-RUT Isolation + Partial Snapshot)
    // -----------------------------------------------------------------------
    const hasPartialSnap = await withTenantTx(
      runtimePool,
      scopeInmobiliaria,
      async (client) => {
        const res = await client.query<{ id: string }>(
          `SELECT id
             FROM source_snapshots
            WHERE source = 'sii_rpetc'
              AND status = 'partial'
              AND payload_sha256 = $1
            LIMIT 1`,
          [SNAPSHOT_HASH_INMOBILIARIA_PARTIAL],
        );
        return Boolean(res.rows[0]);
      },
    );

    if (!hasPartialSnap) {
      const now = new Date();
      await recordSourceSnapshot(runtimePool, scopeInmobiliaria, {
        source: 'sii_rpetc',
        status: 'partial',
        effectiveAt: now,
        validUntil: new Date(now.getTime() + 12 * 60 * 60 * 1000),
        payloadSha256: SNAPSHOT_HASH_INMOBILIARIA_PARTIAL,
      });
      stats.created += 1;
    } else {
      stats.reused += 1;
    }

    let oblInmob = await findObligationByKey(
      runtimePool,
      scopeInmobiliaria,
      RUT_PROV_PACIFICO,
      'dte_33',
      '7001',
    );
    if (!oblInmob) {
      const ing = await ingestObligation(runtimePool, scopeInmobiliaria, {
        issuerRut: RUT_PROV_PACIFICO,
        folio: '7001',
        documentType: 'dte_33',
        amountClp: 35_200_000,
        issuedAt: new Date('2026-11-05T11:00:00Z'),
        effectiveAt: new Date('2026-11-05T11:00:00Z'),
        source: 'sii_rcv_csv',
        rawHash: crypto
          .createHash('sha256')
          .update('seed:inmobiliaria:dte_33:7001')
          .digest('hex'),
      });
      await evaluateAndPersistCession(runtimePool, scopeInmobiliaria, ing.obligationId);
      oblInmob = { id: ing.obligationId };
      stats.created += 1;
    } else {
      stats.reused += 1;
    }

    // -----------------------------------------------------------------------
    // 4. Read back live queues under app_runtime (FORCE RLS) & print summary
    // -----------------------------------------------------------------------
    const logisticaQueue = await listObligationsQueue(runtimePool, scopeLogistica);
    const inmobiliariaQueue = await listObligationsQueue(runtimePool, scopeInmobiliaria);

    console.log('\n=== Cotejo Dev Seed Complete (Idempotent) ===');
    console.log(
      `Operations: ${stats.created} created, ${stats.reused} reused (zero duplicates)`,
    );
    console.log('\nTenant: Grupo Andino Demo');
    console.log(
      `  - Andino Logistica SpA     (${RUT_ANDINO_LOGISTICA}): ${ENTITY_LOGISTICA_ID} [${logisticaQueue.length} obligations]`,
    );
    for (const item of logisticaQueue) {
      const dec = item.latestDecision
        ? `${item.latestDecision.action} (${item.latestDecision.status})`
        : 'none';
      console.log(
        `      • ${item.documentType} folio=${item.folio} clp=${item.amountClp} result=${item.latestAssessment?.result ?? 'none'} (${item.latestAssessment?.reasonCode ?? '-'}) dup=${item.hasDuplicateIngestion} ingestions=${item.ingestionCount} decision=${dec}`,
      );
    }

    console.log(
      `  - Andino Inmobiliaria Ltda (${RUT_ANDINO_INMOBILIARIA}): ${ENTITY_INMOBILIARIA_ID} [${inmobiliariaQueue.length} obligations]`,
    );
    for (const item of inmobiliariaQueue) {
      console.log(
        `      • ${item.documentType} folio=${item.folio} clp=${item.amountClp} result=${item.latestAssessment?.result ?? 'none'} (${item.latestAssessment?.reasonCode ?? '-'})`,
      );
    }

    console.log('\n# Export these in your shell before starting the server:');
    console.log(`export DEV_TENANT_ID="${DEMO_TENANT_ID}"`);
    console.log(`export DEV_ENTITY_ID="${ENTITY_LOGISTICA_ID}"`);
    console.log(`# Secondary entity (Andino Inmobiliaria Ltda):`);
    console.log(`# export DEV_ENTITY_ID="${ENTITY_INMOBILIARIA_ID}"`);

    console.log('\n# Sample curl commands:');
    console.log(`curl -s ${SERVER_BASE_URL}/api/health | jq`);
    console.log(
      `curl -s ${SERVER_BASE_URL}/api/queue \\\n  -H "x-cotejo-tenant-id: ${DEMO_TENANT_ID}" \\\n  -H "x-cotejo-entity-id: ${ENTITY_LOGISTICA_ID}" | jq`,
    );
    console.log(
      `curl -s ${SERVER_BASE_URL}/api/obligations/${oblCeded.id}/audit \\\n  -H "x-cotejo-tenant-id: ${DEMO_TENANT_ID}" \\\n  -H "x-cotejo-entity-id: ${ENTITY_LOGISTICA_ID}" | jq`,
    );
    console.log(
      `curl -s -X POST ${SERVER_BASE_URL}/mcp \\\n  -H "Content-Type: application/json" \\\n  -H "Accept: application/json, text/event-stream" \\\n  -H "x-cotejo-tenant-id: ${DEMO_TENANT_ID}" \\\n  -H "x-cotejo-entity-id: ${ENTITY_LOGISTICA_ID}" \\\n  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}' | jq`,
    );
    console.log('');
  } finally {
    await runtimePool.end();
    await adminPool.end();
  }
}

main()
  .then(() => {
    process.exit(0);
  })
  .catch((err) => {
    console.error('[dev:seed] Failed:', err);
    process.exit(1);
  });
