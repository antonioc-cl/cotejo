import { describe, expect, it } from 'vitest';
import {
  evaluatePolicies,
  evaluateRuleTransition,
  type RuleState,
} from './policy-engine.js';

const baseRule: RuleState = {
  ruleKey: 'auto_approve_trusted_logistics',
  version: 1,
  mode: 'shadow',
  shadowMatches: 0,
  shadowConflicts: 0,
  definition: {
    matchIssuerRut: '76086428-5',
    matchDocumentType: 'dte_33',
    maxAmountClp: 5_000_000,
    recommendedAction: 'approve_for_payment',
    rationaleTemplate: 'Trusted recurring supplier under 5M CLP',
  },
};

describe('Feature 3: Cumulative Policy Lifecycle (shadow -> propose -> enforce)', () => {
  it('blocks jumping directly from shadow to enforce', () => {
    const res = evaluateRuleTransition(
      { ...baseRule, shadowMatches: 5, shadowConflicts: 0 },
      'enforce',
    );
    expect(res.allowed).toBe(false);
    expect(res.reason).toBe('CANNOT_SKIP_PROPOSE_STAGE');
  });

  it('requires clean shadow evidence to move shadow -> propose -> enforce', () => {
    expect(evaluateRuleTransition(baseRule, 'propose').allowed).toBe(false);

    const toPropose = evaluateRuleTransition(
      { ...baseRule, shadowMatches: 1, shadowConflicts: 0 },
      'propose',
    );
    expect(toPropose.allowed).toBe(true);
    expect(toPropose.nextMode).toBe('propose');

    const blockedConflict = evaluateRuleTransition(
      { ...baseRule, mode: 'propose', shadowMatches: 3, shadowConflicts: 1 },
      'enforce',
    );
    expect(blockedConflict.allowed).toBe(false);
    expect(blockedConflict.reason).toBe('SHADOW_CONFLICTS_BLOCK_ENFORCE');

    const toEnforce = evaluateRuleTransition(
      { ...baseRule, mode: 'propose', shadowMatches: 2, shadowConflicts: 0 },
      'enforce',
    );
    expect(toEnforce.allowed).toBe(true);
    expect(toEnforce.nextMode).toBe('enforce');
  });

  it('NEVER allows an enforced auto-approve policy to override a cession exception or missing_evidence', () => {
    const enforcedRule: RuleState = {
      ...baseRule,
      mode: 'enforce',
      shadowMatches: 5,
    };

    const onException = evaluatePolicies([enforcedRule], {
      issuerRut: '76086428-5',
      documentType: 'dte_33',
      amountClp: 2_000_000,
      cessionControlResult: 'exception',
    });
    expect(onException).toHaveLength(1);
    expect(onException[0]?.canAutoApply).toBe(false);
    expect(onException[0]?.blockedByHardControl).toBe(true);

    const onClean = evaluatePolicies([enforcedRule], {
      issuerRut: '76086428-5',
      documentType: 'dte_33',
      amountClp: 2_000_000,
      cessionControlResult: 'clean',
    });
    expect(onClean[0]?.canAutoApply).toBe(true);
    expect(onClean[0]?.blockedByHardControl).toBe(false);
  });
});
