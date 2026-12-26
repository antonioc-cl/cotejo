import { z } from 'zod';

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
      result: z.enum(['clean', 'exception', 'missing_evidence', 'not_applicable']),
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

export const DraftVerifyResponseSchema = z.object({
  valid: z.literal(true),
  draft: z.object({
    obligationId: z.string(),
    expectedAssessmentId: z.string(),
    proposedAction: z.enum([
      'approve_for_payment',
      'hold_payment',
      'redirect_to_cessionaire',
      'mark_duplicate',
      'escalate',
    ]),
    rationale: z.string(),
    agentLabel: z.string(),
    expiresAtEpochMs: z.number(),
  }),
});

export async function fetchQueue(filter: 'exceptions' | 'all'): Promise<QueueItem[]> {
  const qs =
    filter === 'exceptions' ? '?results=exception,missing_evidence' : '';
  const res = await fetch(`/api/queue${qs}`, { credentials: 'include' });
  if (!res.ok) throw new Error(`Queue fetch failed (${res.status})`);
  const parsed = QueueResponseSchema.parse(await res.json());
  return parsed.items;
}

export async function verifyDraft(token: string) {
  const res = await fetch(`/api/drafts/verify?token=${encodeURIComponent(token)}`, {
    credentials: 'include',
  });
  if (!res.ok) throw new Error(`Draft verification failed (${res.status})`);
  return DraftVerifyResponseSchema.parse(await res.json());
}

export async function submitHumanDecision(input: {
  obligationId: string;
  expectedAssessmentId: string;
  action:
    | 'approve_for_payment'
    | 'hold_payment'
    | 'redirect_to_cessionaire'
    | 'mark_duplicate'
    | 'escalate';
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
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error ?? `Decision failed (${res.status})`);
  }
  return res.json();
}
