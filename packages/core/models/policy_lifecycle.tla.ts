// Formal TLA+ model (checked exhaustively by tla-ts) for Cotejo's cumulative
// decision-to-rule lifecycle: shadow -> propose -> enforce (and demote/archive).
//
// Hard Invariants:
// 1. Rules are born in 'shadow' and CANNOT jump directly from 'shadow' to 'enforce'.
// 2. Promotion to 'enforce' requires >= 2 shadow agreements, zero shadow conflicts, and human approval.
// 3. Even an 'enforce' rule can NEVER force a ceded obligation to 'clean' (legal precedence).

let mode = 'shadow'; // 'shadow' | 'propose' | 'enforce' | 'archived'
let shadowMatches = 0; // bounded 0..3
let shadowConflicts = 0; // bounded 0..2
let humanPromotedToPropose = false;
let humanPromotedToEnforce = false;
let hasActiveCession = false;
let finalVerdict = 'pending'; // 'pending' | 'clean' | 'exception'

export const recordShadowMatch = () => {
  if ((mode === 'shadow' || mode === 'propose') && shadowMatches < 3) {
    shadowMatches = shadowMatches + 1;
  }
};

export const recordShadowConflict = () => {
  if (mode !== 'archived' && shadowConflicts < 2) {
    shadowConflicts = shadowConflicts + 1;
    // Any shadow/production conflict automatically demotes an enforced rule back to propose
    if (mode === 'enforce') {
      mode = 'propose';
      humanPromotedToEnforce = false;
    }
  }
};

export const promoteToPropose = () => {
  if (mode === 'shadow' && shadowMatches >= 1 && shadowConflicts === 0) {
    mode = 'propose';
    humanPromotedToPropose = true;
  }
};

export const promoteToEnforce = () => {
  if (
    mode === 'propose' &&
    humanPromotedToPropose &&
    shadowMatches >= 2 &&
    shadowConflicts === 0
  ) {
    mode = 'enforce';
    humanPromotedToEnforce = true;
  }
};

export const demoteToShadow = () => {
  if (mode === 'propose' || mode === 'enforce') {
    mode = 'shadow';
    humanPromotedToEnforce = false;
  }
};

export const archiveRule = () => {
  if (mode !== 'archived') {
    mode = 'archived';
    humanPromotedToEnforce = false;
  }
};

export const detectCession = () => {
  hasActiveCession = true;
  if (finalVerdict === 'clean') {
    finalVerdict = 'exception';
  }
};

export const applyPolicyDecision = () => {
  // Hard legal precedence: an active RPETC cession ALWAYS yields 'exception'
  if (hasActiveCession) {
    finalVerdict = 'exception';
  } else if (mode === 'enforce') {
    finalVerdict = 'clean';
  }
};

// --- Formal Safety Invariants ---

export const enforceRequiresProposeAndEvidence = () =>
  mode !== 'enforce' ||
  (humanPromotedToPropose &&
    humanPromotedToEnforce &&
    shadowMatches >= 2 &&
    shadowConflicts === 0);

export const policyNeverOverridesCession = () =>
  !hasActiveCession || finalVerdict !== 'clean';

export const archivedRuleNeverEnforces = () =>
  mode !== 'archived' || !humanPromotedToEnforce;
