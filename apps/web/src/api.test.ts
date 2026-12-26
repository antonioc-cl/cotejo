import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AuditPackSchema,
  DraftVerifyResponseSchema,
  IngestRcvResponseSchema,
  IngestRpetcResponseSchema,
  PaymentBatchBlockedSchema,
  QueueResponseSchema,
  classifyBlockedReason,
  exportPaymentBatch,
  fetchObligationAudit,
} from './api';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('QueueResponseSchema', () => {
  it('parses a valid exception-first queue with all 4 coverage states and nullable fields', () => {
    const payload = {
      count: 4,
      items: [
        {
          obligationId: '11111111-1111-4111-8111-111111111111',
          issuerRut: '76.543.210-K',
          folio: '10421',
          documentType: 'dte_33',
          amountClp: 1850000,
          issuedAt: '2026-12-15T12:00:00.000Z',
          ingestionCount: 2,
          hasDuplicateIngestion: true,
          latestAssessment: {
            id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
            result: 'exception',
            reasonCode: 'CESSION_REGISTERED_IN_RPETC',
            summary: 'DTE cedido a Factoring Pacífico S.A.',
            cleanValidUntil: null,
            recordedAt: '2026-12-26T14:00:00.000Z',
          },
          latestDecision: {
            id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
            action: 'approve_for_payment',
            status: 'superseded_by_recheck',
            actorId: 'cfo@andino.cl',
            rationale: 'Aprobado antes de cesión tardía',
            recordedAt: '2026-12-26T14:00:00.000Z',
          },
        },
        {
          obligationId: '22222222-2222-4222-8222-222222222222',
          issuerRut: '77.111.222-3',
          folio: '8820',
          documentType: 'dte_33',
          amountClp: 4200000,
          issuedAt: '2026-12-16T12:00:00.000Z',
          ingestionCount: 1,
          hasDuplicateIngestion: false,
          latestAssessment: {
            id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
            result: 'clean',
            reasonCode: 'NO_CESSION_COMPLETE_SNAPSHOT',
            summary: 'Snapshot RPETC complete vigente',
            cleanValidUntil: '2026-12-27T14:00:00.000Z',
            recordedAt: '2026-12-26T14:00:00.000Z',
          },
          latestDecision: {
            id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
            action: 'approve_for_payment',
            status: 'active',
            actorId: 'cfo@andino.cl',
            rationale: 'Factura validada sin cesión',
            recordedAt: '2026-12-26T14:05:00.000Z',
          },
        },
        {
          obligationId: '33333333-3333-4333-8333-333333333333',
          issuerRut: '78.222.333-4',
          folio: '501',
          documentType: 'dte_61',
          amountClp: 250000,
          issuedAt: '2026-12-16T12:00:00.000Z',
          ingestionCount: 1,
          hasDuplicateIngestion: false,
          latestAssessment: {
            id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
            result: 'not_applicable',
            reasonCode: 'DOC_TYPE_NOT_CEDABLE',
            summary: 'Nota de crédito no cedible',
            cleanValidUntil: null,
            recordedAt: '2026-12-26T14:00:00.000Z',
          },
          latestDecision: null,
        },
        {
          obligationId: '44444444-4444-4444-8444-444444444444',
          issuerRut: '79.333.444-5',
          folio: '991',
          documentType: 'dte_33',
          amountClp: 980000,
          issuedAt: '2026-12-16T12:00:00.000Z',
          ingestionCount: 1,
          hasDuplicateIngestion: false,
          latestAssessment: null,
          latestDecision: null,
        },
      ],
    };

    const parsed = QueueResponseSchema.parse(payload);
    expect(parsed.count).toBe(4);
    expect(parsed.items[0]?.latestAssessment?.result).toBe('exception');
    expect(parsed.items[0]?.latestDecision?.status).toBe('superseded_by_recheck');
    expect(parsed.items[1]?.latestAssessment?.cleanValidUntil).toBe('2026-12-27T14:00:00.000Z');
    expect(parsed.items[2]?.latestAssessment?.result).toBe('not_applicable');
    expect(parsed.items[3]?.latestAssessment).toBeNull();
  });

  it('rejects an invalid assessment result enum value', () => {
    const invalid = {
      count: 1,
      items: [
        {
          obligationId: '11111111-1111-4111-8111-111111111111',
          issuerRut: '76.543.210-K',
          folio: '10421',
          documentType: 'dte_33',
          amountClp: 1850000,
          issuedAt: '2026-12-15T12:00:00.000Z',
          ingestionCount: 1,
          hasDuplicateIngestion: false,
          latestAssessment: {
            id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
            result: 'probably_ok',
            reasonCode: 'UNKNOWN',
            summary: 'Invalid verdict',
            cleanValidUntil: null,
            recordedAt: '2026-12-26T14:00:00.000Z',
          },
          latestDecision: null,
        },
      ],
    };

    const result = QueueResponseSchema.safeParse(invalid);
    expect(result.success).toBe(false);
  });
});

describe('AuditPackSchema', () => {
  it('parses a bitemporal audit pack comparing t1 clean vs t2 exception + superseded_by_recheck', () => {
    const t2Pack = {
      obligation: {
        id: '11111111-1111-4111-8111-111111111111',
        issuerRut: '77.111.222-3',
        folio: '8820',
        documentType: 'dte_33',
        amountClp: 4200000,
        issuedAt: '2026-12-16T12:00:00.000Z',
        recordedAt: '2026-12-26T10:00:00.000Z',
      },
      asOfRecordedAt: '2026-12-26T15:00:00.000Z',
      assessments: [
        {
          id: 'ass-t1',
          result: 'clean',
          reasonCode: 'NO_CESSION_COMPLETE_SNAPSHOT',
          summary: 'Clean en t1 bajo snapshot completo',
          cleanValidUntil: '2026-12-27T10:00:00.000Z',
          recordedAt: '2026-12-26T10:05:00.000Z',
        },
        {
          id: 'ass-t2',
          result: 'exception',
          reasonCode: 'CESSION_REGISTERED_IN_RPETC',
          summary: 'Cesión tardía detectada en t2',
          cleanValidUntil: null,
          recordedAt: '2026-12-26T14:30:00.000Z',
        },
      ],
      evidence: [
        {
          id: 'ev-1',
          kind: 'sii_rpetc_cession',
          sourceSnapshotId: 'snap-2',
          payload: {
            cessionaireRut: '96.888.777-1',
            cessionaireName: 'Factoring Pacífico S.A.',
          },
          effectiveAt: '2026-12-17T12:00:00.000Z',
          recordedAt: '2026-12-26T14:29:00.000Z',
        },
      ],
      decisions: [
        {
          id: 'dec-1',
          assessmentId: 'ass-t1',
          actorId: 'tesoreria@andino.cl',
          action: 'approve_for_payment',
          rationale: 'Aprobado en t1 con snapshot complete',
          recordedAt: '2026-12-26T10:10:00.000Z',
          events: [
            {
              id: 'de-1',
              status: 'active',
              causedByAssessmentId: null,
              reason: 'Initial authenticated decision',
              recordedAt: '2026-12-26T10:10:00.000Z',
            },
            {
              id: 'de-2',
              status: 'superseded_by_recheck',
              causedByAssessmentId: 'ass-t2',
              reason: 'Superseded by recheck (CESSION_REGISTERED_IN_RPETC)',
              recordedAt: '2026-12-26T14:30:00.000Z',
            },
          ],
        },
      ],
    };

    const parsed = AuditPackSchema.parse(t2Pack);
    expect(parsed.assessments).toHaveLength(2);
    expect(parsed.assessments[0]?.result).toBe('clean');
    expect(parsed.assessments[1]?.result).toBe('exception');
    expect(parsed.evidence[0]?.kind).toBe('sii_rpetc_cession');
    expect(parsed.decisions[0]?.events).toHaveLength(2);
    expect(parsed.decisions[0]?.events[1]?.status).toBe('superseded_by_recheck');
    expect(parsed.decisions[0]?.events[1]?.causedByAssessmentId).toBe('ass-t2');
  });

  it('rejects audit packs missing mandatory obligation metadata', () => {
    const res = AuditPackSchema.safeParse({
      asOfRecordedAt: '2026-12-26T15:00:00.000Z',
      assessments: [],
      evidence: [],
      decisions: [],
    });
    expect(res.success).toBe(false);
  });

  it('passes asOf query parameter when fetching audit pack', async () => {
    const mockFetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          obligation: {
            id: 'obl-1',
            issuerRut: '76.543.210-K',
            folio: '10421',
            documentType: 'dte_33',
            amountClp: 100000,
            issuedAt: '2026-12-15T00:00:00.000Z',
            recordedAt: '2026-12-26T10:00:00.000Z',
          },
          asOfRecordedAt: '2026-12-26T10:05:00.000Z',
          assessments: [],
          evidence: [],
          decisions: [],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    );
    vi.stubGlobal('fetch', mockFetch);

    const pack = await fetchObligationAudit('obl-1', '2026-12-26T10:05:00.000Z');
    expect(pack.asOfRecordedAt).toBe('2026-12-26T10:05:00.000Z');
    expect(mockFetch).toHaveBeenCalledWith(
      '/api/obligations/obl-1/audit?asOf=2026-12-26T10%3A05%3A00.000Z',
      { credentials: 'include' },
    );
  });
});

describe('PaymentBatchBlockedSchema & exportPaymentBatch', () => {
  it('parses 409 PAYMENT_BATCH_BLOCKED with deterministic reasons', () => {
    const blockedPayload = {
      error: 'PAYMENT_BATCH_BLOCKED',
      blockedItems: [
        {
          obligationId: '11111111-1111-4111-8111-111111111111',
          folio: '8820',
          reason: 'ASSESSMENT_NOT_CLEAN:exception:CESSION_REGISTERED_IN_RPETC',
        },
        {
          obligationId: '22222222-2222-4222-8222-222222222222',
          folio: '10421',
          reason: 'CLEAN_TTL_EXPIRED',
        },
        {
          obligationId: '33333333-3333-4333-8333-333333333333',
          folio: '9912',
          reason: 'NO_ACTIVE_APPROVAL:superseded_by_recheck',
        },
      ],
    };

    const parsed = PaymentBatchBlockedSchema.parse(blockedPayload);
    expect(parsed.error).toBe('PAYMENT_BATCH_BLOCKED');
    expect(parsed.blockedItems).toHaveLength(3);
    expect(classifyBlockedReason(parsed.blockedItems[0]!.reason).code).toBe(
      'ASSESSMENT_NOT_CLEAN',
    );
    expect(classifyBlockedReason(parsed.blockedItems[1]!.reason).code).toBe('CLEAN_TTL_EXPIRED');
    expect(classifyBlockedReason(parsed.blockedItems[2]!.reason).code).toBe('NO_ACTIVE_APPROVAL');
  });

  it('rejects a PAYMENT_BATCH_BLOCKED payload with empty blockedItems or wrong error literal', () => {
    expect(
      PaymentBatchBlockedSchema.safeParse({
        error: 'PAYMENT_BATCH_BLOCKED',
        blockedItems: [],
      }).success,
    ).toBe(false);

    expect(
      PaymentBatchBlockedSchema.safeParse({
        error: 'SOME_OTHER_ERROR',
        blockedItems: [{ obligationId: 'id-1', folio: '1', reason: 'CLEAN_TTL_EXPIRED' }],
      }).success,
    ).toBe(false);
  });

  it('returns structured blockedItems on 409 and CSV payload on 200', async () => {
    const blockedResponse = new Response(
      JSON.stringify({
        error: 'PAYMENT_BATCH_BLOCKED',
        blockedItems: [
          {
            obligationId: 'obl-1',
            folio: '8820',
            reason: 'NO_ACTIVE_APPROVAL:none',
          },
        ],
      }),
      { status: 409, headers: { 'content-type': 'application/json' } },
    );
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(blockedResponse));

    const blockedOutcome = await exportPaymentBatch(['obl-1']);
    expect(blockedOutcome.ok).toBe(false);
    if (!blockedOutcome.ok) {
      expect(blockedOutcome.error).toBe('PAYMENT_BATCH_BLOCKED');
      expect(blockedOutcome.blockedItems[0]?.folio).toBe('8820');
    }

    const csvText =
      'RUT Beneficiario;Nombre;Tipo Doc;Folio;Monto CLP;Assessment ID;Decision ID;Clean Valid Until\n' +
      '77.111.222-3;;dte_33;8820;4200000;ass-1;dec-1;2026-12-27T14:00:00.000Z\n';
    const okResponse = new Response(csvText, {
      status: 200,
      headers: {
        'content-type': 'text/csv; charset=utf-8',
        'x-cotejo-exported-count': '1',
        'x-cotejo-total-clp': '4200000',
      },
    });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(okResponse));

    const okOutcome = await exportPaymentBatch(['obl-1']);
    expect(okOutcome.ok).toBe(true);
    if (okOutcome.ok) {
      expect(okOutcome.filename).toBe('cotejo-nomina-pagos.csv');
      expect(okOutcome.exportedCount).toBe(1);
      expect(okOutcome.totalAmountClp).toBe(4200000);
      expect(okOutcome.csv).toContain('77.111.222-3');
    }
  });
});

describe('Ingest & Draft schemas', () => {
  it('validates RCV, RPETC, and draft verification responses', () => {
    const rcv = IngestRcvResponseSchema.parse({
      ingestedCount: 1,
      warnings: [],
      payloadSha256: 'abc123',
      results: [
        {
          obligationId: 'obl-1',
          folio: '10421',
          isDuplicate: false,
          assessmentResult: 'missing_evidence',
          assessmentId: 'ass-1',
        },
      ],
    });
    expect(rcv.ingestedCount).toBe(1);

    const rpetc = IngestRpetcResponseSchema.parse({
      snapshotId: 'snap-1',
      status: 'complete',
      validUntil: '2026-12-27T14:00:00.000Z',
      parsedCessions: 1,
      matchedCessions: 1,
      warnings: [],
      reevaluated: [
        {
          obligationId: 'obl-1',
          result: 'exception',
          supersededDecisionIds: ['dec-1'],
        },
      ],
    });
    expect(rpetc.reevaluated[0]?.supersededDecisionIds).toEqual(['dec-1']);

    const draft = DraftVerifyResponseSchema.parse({
      valid: true,
      draft: {
        obligationId: 'obl-1',
        expectedAssessmentId: 'ass-1',
        proposedAction: 'redirect_to_cessionaire',
        rationale: 'Cesión verificada en RPETC',
        agentLabel: 'claude-desktop',
        expiresAtEpochMs: 1798300000000,
      },
    });
    expect(draft.draft.proposedAction).toBe('redirect_to_cessionaire');
  });
});
