import { z } from 'zod';
import type { ControlResult } from './types.js';

export const RuleModeSchema = z.enum(['shadow', 'propose', 'enforce', 'archived']);
export type RuleMode = z.infer<typeof RuleModeSchema>;

export const RuleDefinitionSchema = z.object({
  matchIssuerRut: z.string().min(3).optional(),
  matchDocumentType: z
    .enum(['dte_33', 'dte_34', 'dte_61', 'dte_56', 'dte_39', 'other'])
    .optional(),
  maxAmountClp: z.number().int().nonnegative().optional(),
  recommendedAction: z.enum([
    'approve_for_payment',
    'hold_payment',
    'redirect_to_cessionaire',
    'mark_duplicate',
    'escalate',
  ]),
  rationaleTemplate: z.string().min(3).max(500),
});
export type RuleDefinition = z.infer<typeof RuleDefinitionSchema>;

export interface RuleState {
  ruleKey: string;
  version: number;
  mode: RuleMode;
  shadowMatches: number;
  shadowConflicts: number;
  definition: RuleDefinition;
}

export interface TransitionCheckResult {
  allowed: boolean;
  nextMode: RuleMode;
  reason: string;
}

export const MIN_SHADOW_MATCHES_FOR_PROPOSE = 1;
export const MIN_SHADOW_MATCHES_FOR_ENFORCE = 2;

/**
 * Deterministic policy lifecycle guard mirroring `models/policy_lifecycle.tla.ts`.
 * Enforces `shadow -> propose -> enforce` with evidence requirements and safe demotion.
 */
export function evaluateRuleTransition(
  current: RuleState,
  targetMode: RuleMode,
): TransitionCheckResult {
  if (current.mode === 'archived') {
    return {
      allowed: false,
      nextMode: current.mode,
      reason: 'ARCHIVED_RULE_IS_TERMINAL',
    };
  }

  if (targetMode === 'archived') {
    return { allowed: true, nextMode: 'archived', reason: 'ARCHIVED_BY_HUMAN' };
  }

  if (targetMode === 'shadow') {
    return { allowed: true, nextMode: 'shadow', reason: 'DEMOTED_TO_SHADOW' };
  }

  if (targetMode === 'propose') {
    if (current.mode === 'enforce') {
      return { allowed: true, nextMode: 'propose', reason: 'DEMOTED_TO_PROPOSE' };
    }
    if (current.shadowConflicts > 0) {
      return {
        allowed: false,
        nextMode: current.mode,
        reason: 'SHADOW_CONFLICTS_PRESENT',
      };
    }
    if (current.shadowMatches < MIN_SHADOW_MATCHES_FOR_PROPOSE) {
      return {
        allowed: false,
        nextMode: current.mode,
        reason: 'INSUFFICIENT_SHADOW_EVIDENCE_FOR_PROPOSE',
      };
    }
    return { allowed: true, nextMode: 'propose', reason: 'PROMOTED_TO_PROPOSE' };
  }

  // targetMode === 'enforce'
  if (current.mode !== 'propose') {
    return {
      allowed: false,
      nextMode: current.mode,
      reason: 'CANNOT_SKIP_PROPOSE_STAGE',
    };
  }
  if (current.shadowConflicts > 0) {
    return {
      allowed: false,
      nextMode: current.mode,
      reason: 'SHADOW_CONFLICTS_BLOCK_ENFORCE',
    };
  }
  if (current.shadowMatches < MIN_SHADOW_MATCHES_FOR_ENFORCE) {
    return {
      allowed: false,
      nextMode: current.mode,
      reason: 'INSUFFICIENT_SHADOW_EVIDENCE_FOR_ENFORCE',
    };
  }

  return { allowed: true, nextMode: 'enforce', reason: 'PROMOTED_TO_ENFORCE' };
}

export interface PolicyEvaluationContext {
  issuerRut: string;
  documentType: string;
  amountClp: number;
  cessionControlResult: ControlResult;
}

export interface PolicySuggestion {
  ruleKey: string;
  version: number;
  mode: RuleMode;
  recommendedAction: RuleDefinition['recommendedAction'];
  canAutoApply: boolean;
  blockedByHardControl: boolean;
  rationale: string;
}

/**
 * Evaluates active versioned policies against an obligation.
 * HARD INVARIANT: A policy NEVER auto-approves payment if `cessionControlResult !== 'clean'`.
 */
export function evaluatePolicies(
  rules: readonly RuleState[],
  ctx: PolicyEvaluationContext,
): PolicySuggestion[] {
  const suggestions: PolicySuggestion[] = [];

  for (const rule of rules) {
    if (rule.mode === 'archived') continue;
    const def = rule.definition;

    if (def.matchIssuerRut && def.matchIssuerRut !== ctx.issuerRut) continue;
    if (def.matchDocumentType && def.matchDocumentType !== ctx.documentType) continue;
    if (def.maxAmountClp !== undefined && ctx.amountClp > def.maxAmountClp) continue;

    const triesToApproveUnsafe =
      def.recommendedAction === 'approve_for_payment' &&
      ctx.cessionControlResult !== 'clean';

    suggestions.push({
      ruleKey: rule.ruleKey,
      version: rule.version,
      mode: rule.mode,
      recommendedAction: def.recommendedAction,
      canAutoApply: rule.mode === 'enforce' && !triesToApproveUnsafe,
      blockedByHardControl: triesToApproveUnsafe,
      rationale: def.rationaleTemplate,
    });
  }

  return suggestions;
}
