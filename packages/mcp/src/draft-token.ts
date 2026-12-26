import crypto from 'node:crypto';
import { z } from 'zod';

export const DecisionDraftPayloadSchema = z.object({
  tenantId: z.string().uuid(),
  legalEntityId: z.string().uuid(),
  obligationId: z.string().uuid(),
  expectedAssessmentId: z.string().uuid(),
  proposedAction: z.enum([
    'approve_for_payment',
    'hold_payment',
    'redirect_to_cessionaire',
    'mark_duplicate',
    'escalate',
  ]),
  rationale: z.string().min(3).max(1000),
  agentLabel: z.string().min(1).max(120),
  issuedAtEpochMs: z.number().int().positive(),
  expiresAtEpochMs: z.number().int().positive(),
});
export type DecisionDraftPayload = z.infer<typeof DecisionDraftPayloadSchema>;

function base64UrlEncode(buf: Buffer | string): string {
  return Buffer.from(buf)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function base64UrlDecode(str: string): string {
  const padded = str.replace(/-/g, '+').replace(/_/g, '/');
  return Buffer.from(padded, 'base64').toString('utf8');
}

export function signDecisionDraftToken(
  payload: DecisionDraftPayload,
  secret: string,
): string {
  const validated = DecisionDraftPayloadSchema.parse(payload);
  const encoded = base64UrlEncode(JSON.stringify(validated));
  const sig = crypto.createHmac('sha256', secret).update(encoded).digest();
  return `${encoded}.${base64UrlEncode(sig)}`;
}

export function verifyDecisionDraftToken(
  token: string,
  secret: string,
  nowMs: number = Date.now(),
): DecisionDraftPayload {
  const parts = token.split('.');
  if (parts.length !== 2) {
    throw new Error('INVALID_DRAFT_TOKEN_FORMAT');
  }
  const [encoded, sigPart] = parts as [string, string];
  const expectedSig = base64UrlEncode(
    crypto.createHmac('sha256', secret).update(encoded).digest(),
  );

  const a = Buffer.from(sigPart);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    throw new Error('INVALID_DRAFT_TOKEN_SIGNATURE');
  }

  const parsed = DecisionDraftPayloadSchema.parse(
    JSON.parse(base64UrlDecode(encoded)),
  );
  if (parsed.expiresAtEpochMs < nowMs) {
    throw new Error('DRAFT_TOKEN_EXPIRED');
  }
  return parsed;
}
