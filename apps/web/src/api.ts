import { z } from 'zod';

export const ControlResultSchema = z.enum([
  'clean',
  'exception',
  'missing_evidence',
  'not_applicable',
]);
export type ControlResult = z.infer<typeof ControlResultSchema>;

export const SnapshotStatusSchema = z.enum(['complete', 'partial', 'failed']);
export type SnapshotStatus = z.infer<typeof SnapshotStatusSchema>;

export const DecisionActionSchema = z.enum([
  'approve_for_payment',
  'hold_payment',
  'redirect_to_cessionaire',
  'mark_duplicate',
  'escalate',
]);
export type DecisionAction = z.infer<typeof DecisionActionSchema>;

export const QueueItemSchema = z.object({
  obligationId: z.string(),
  issuerRut: z.string(),
  folio: z.string(),
  documentType: z.string(),
  amountClp: z.number(),
  issuedAt: z.string(),
  ingestionCount: z.number(),
  hasDuplicateIngestion: z.boolean(),
  latestAssessment: z
    .object({
      id: z.string(),
      result: ControlResultSchema,
      reasonCode: z.string(),
      summary: z.string(),
      cleanValidUntil: z.string().nullable(),
      recordedAt: z.string(),
    })
    .nullable(),
  latestDecision: z
    .object({
      id: z.string(),
      action: z.string(),
      status: z.string(),
      actorId: z.string(),
      rationale: z.string(),
      recordedAt: z.string(),
    })
    .nullable(),
});
export type QueueItem = z.infer<typeof QueueItemSchema>;

export const QueueResponseSchema = z.object({
  count: z.number(),
  items: z.array(QueueItemSchema),
});
export type QueueResponse = z.infer<typeof QueueResponseSchema>;

export const DraftVerifyResponseSchema = z.object({
  valid: z.literal(true),
  draft: z.object({
    obligationId: z.string(),
    expectedAssessmentId: z.string(),
    proposedAction: DecisionActionSchema,
    rationale: z.string(),
    agentLabel: z.string(),
    expiresAtEpochMs: z.number(),
  }),
});
export type DraftVerifyResponse = z.infer<typeof DraftVerifyResponseSchema>;

export const IngestRcvResultItemSchema = z.object({
  obligationId: z.string(),
  folio: z.string(),
  isDuplicate: z.boolean(),
  assessmentResult: z.string(),
  assessmentId: z.string(),
});

export const IngestRcvResponseSchema = z.object({
  ingestedCount: z.number(),
  warnings: z.array(z.string()),
  payloadSha256: z.string(),
  results: z.array(IngestRcvResultItemSchema),
});
export type IngestRcvResponse = z.infer<typeof IngestRcvResponseSchema>;

export const IngestRpetcReevaluatedItemSchema = z.object({
  obligationId: z.string(),
  result: z.string(),
  supersededDecisionIds: z.array(z.string()),
});

export const IngestRpetcResponseSchema = z.object({
  snapshotId: z.string(),
  status: SnapshotStatusSchema,
  validUntil: z.string(),
  parsedCessions: z.number(),
  matchedCessions: z.number(),
  warnings: z.array(z.string()),
  reevaluated: z.array(IngestRpetcReevaluatedItemSchema),
});
export type IngestRpetcResponse = z.infer<typeof IngestRpetcResponseSchema>;

export const AuditObligationSchema = z.object({
  id: z.string(),
  issuerRut: z.string(),
  folio: z.string(),
  documentType: z.string(),
  amountClp: z.number(),
  issuedAt: z.string(),
  recordedAt: z.string(),
});

export const AuditAssessmentSchema = z.object({
  id: z.string(),
  result: ControlResultSchema,
  reasonCode: z.string(),
  summary: z.string(),
  cleanValidUntil: z.string().nullable(),
  recordedAt: z.string(),
});

export const AuditEvidenceSchema = z.object({
  id: z.string(),
  kind: z.string(),
  sourceSnapshotId: z.string(),
  payload: z.unknown(),
  effectiveAt: z.string(),
  recordedAt: z.string(),
});

export const AuditDecisionEventSchema = z.object({
  id: z.string(),
  status: z.string(),
  causedByAssessmentId: z.string().nullable(),
  reason: z.string(),
  recordedAt: z.string(),
});

export const AuditDecisionSchema = z.object({
  id: z.string(),
  assessmentId: z.string(),
  actorId: z.string(),
  action: z.string(),
  rationale: z.string(),
  recordedAt: z.string(),
  events: z.array(AuditDecisionEventSchema),
});

export const AuditPackSchema = z.object({
  obligation: AuditObligationSchema,
  asOfRecordedAt: z.string(),
  assessments: z.array(AuditAssessmentSchema),
  evidence: z.array(AuditEvidenceSchema),
  decisions: z.array(AuditDecisionSchema),
});
export type AuditPack = z.infer<typeof AuditPackSchema>;

export const BlockedPaymentItemSchema = z.object({
  obligationId: z.string(),
  folio: z.string(),
  reason: z.string().min(1),
});
export type BlockedPaymentItem = z.infer<typeof BlockedPaymentItemSchema>;

export const PaymentBatchBlockedSchema = z.object({
  error: z.literal('PAYMENT_BATCH_BLOCKED'),
  blockedItems: z.array(BlockedPaymentItemSchema).min(1),
});
export type PaymentBatchBlocked = z.infer<typeof PaymentBatchBlockedSchema>;

export type PaymentBatchExportOutcome =
  | {
      ok: true;
      csv: string;
      filename: string;
      exportedCount: number;
      totalAmountClp: number;
    }
  | {
      ok: false;
      error: 'PAYMENT_BATCH_BLOCKED';
      blockedItems: BlockedPaymentItem[];
    };

export type BlockedReasonCategory =
  | 'ASSESSMENT_NOT_CLEAN'
  | 'CLEAN_TTL_EXPIRED'
  | 'NO_ACTIVE_APPROVAL'
  | 'NO_ASSESSMENT'
  | 'UNKNOWN';

export function classifyBlockedReason(reason: string): {
  code: BlockedReasonCategory;
  label: string;
} {
  if (reason.startsWith('ASSESSMENT_NOT_CLEAN')) {
    return {
      code: 'ASSESSMENT_NOT_CLEAN',
      label: 'Evaluación no está CLEAN (excepción o sin evidencia)',
    };
  }
  if (reason.startsWith('CLEAN_TTL_EXPIRED')) {
    return {
      code: 'CLEAN_TTL_EXPIRED',
      label: 'Ventana TTL de evidencia CLEAN expirada',
    };
  }
  if (reason.startsWith('NO_ACTIVE_APPROVAL')) {
    return {
      code: 'NO_ACTIVE_APPROVAL',
      label: 'Sin aprobación humana activa (o reemplazada por recheck)',
    };
  }
  if (reason.startsWith('NO_ASSESSMENT')) {
    return {
      code: 'NO_ASSESSMENT',
      label: 'Sin evaluación determinística registrada',
    };
  }
  return {
    code: 'UNKNOWN',
    label: 'Bloqueo determinístico de nómina',
  };
}

async function parseErrorMessage(res: Response, fallback: string): Promise<string> {
  const payload = (await res.json().catch(() => null)) as
    | { error?: string; detail?: string }
    | null;
  if (payload?.detail) {
    return `${payload.error ?? 'ERROR'}: ${payload.detail}`;
  }
  if (payload?.error) {
    return payload.error;
  }
  return `${fallback} (${res.status})`;
}

export async function fetchQueue(filter: 'exceptions' | 'all'): Promise<QueueItem[]> {
  const qs = filter === 'exceptions' ? '?results=exception,missing_evidence' : '';
  const res = await fetch(`/api/queue${qs}`, { credentials: 'include' });
  if (!res.ok) throw new Error(await parseErrorMessage(res, 'Queue fetch failed'));
  const parsed = QueueResponseSchema.parse(await res.json());
  return parsed.items;
}

export async function verifyDraft(token: string): Promise<DraftVerifyResponse> {
  const res = await fetch(`/api/drafts/verify?token=${encodeURIComponent(token)}`, {
    credentials: 'include',
  });
  if (!res.ok) throw new Error(await parseErrorMessage(res, 'Draft verification failed'));
  return DraftVerifyResponseSchema.parse(await res.json());
}

export async function submitHumanDecision(input: {
  obligationId: string;
  expectedAssessmentId: string;
  action: DecisionAction;
  rationale: string;
}) {
  const idempotencyKey = `ui-${input.obligationId}-${input.expectedAssessmentId}-${input.action}-${Date.now()}`;
  const res = await fetch('/api/decisions', {
    method: 'POST',
    credentials: 'include',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ...input, idempotencyKey }),
  });
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res, 'Decision failed'));
  }
  return res.json();
}

export async function ingestRcv(input: {
  csv: string;
  source?: string;
}): Promise<IngestRcvResponse> {
  const res = await fetch('/api/ingest/rcv', {
    method: 'POST',
    credentials: 'include',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      csv: input.csv,
      source: input.source?.trim() || 'sii_rcv_csv',
    }),
  });
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res, 'RCV ingest failed'));
  }
  return IngestRcvResponseSchema.parse(await res.json());
}

export async function ingestRpetc(input: {
  format: 'csv' | 'xml';
  content: string;
  status: SnapshotStatus;
  validForHours: number;
}): Promise<IngestRpetcResponse> {
  const res = await fetch('/api/ingest/rpetc', {
    method: 'POST',
    credentials: 'include',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(input),
  });
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res, 'RPETC ingest failed'));
  }
  return IngestRpetcResponseSchema.parse(await res.json());
}

export async function fetchObligationAudit(
  obligationId: string,
  asOf?: string,
): Promise<AuditPack> {
  const params = new URLSearchParams();
  if (asOf && asOf.trim().length > 0) {
    params.set('asOf', asOf.trim());
  }
  const qs = params.toString();
  const url = `/api/obligations/${encodeURIComponent(obligationId)}/audit${qs ? `?${qs}` : ''}`;
  const res = await fetch(url, { credentials: 'include' });
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res, 'Audit pack fetch failed'));
  }
  return AuditPackSchema.parse(await res.json());
}

export async function exportPaymentBatch(
  obligationIds: string[],
): Promise<PaymentBatchExportOutcome> {
  const res = await fetch('/api/export/payment-batch', {
    method: 'POST',
    credentials: 'include',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ obligationIds }),
  });

  if (res.status === 409) {
    const blocked = PaymentBatchBlockedSchema.parse(await res.json());
    return {
      ok: false,
      error: blocked.error,
      blockedItems: blocked.blockedItems,
    };
  }

  if (!res.ok) {
    throw new Error(await parseErrorMessage(res, 'Payment batch export failed'));
  }

  const csv = await res.text();
  const exportedCount = Number(res.headers.get('x-cotejo-exported-count') ?? obligationIds.length);
  const totalAmountClp = Number(res.headers.get('x-cotejo-total-clp') ?? 0);

  return {
    ok: true,
    csv,
    filename: 'cotejo-nomina-pagos.csv',
    exportedCount: Number.isFinite(exportedCount) ? exportedCount : obligationIds.length,
    totalAmountClp: Number.isFinite(totalAmountClp) ? totalAmountClp : 0,
  };
}
