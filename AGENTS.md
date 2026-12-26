# AGENTS.md — Cotejo Engineering & AX-First Guardrails

## Hard Invariants (Never Violate)

1. **No False `clean`:** `evaluateCessionControl` and `assessments` MUST NEVER return `clean` without a visible, `complete`, non-expired `sii_rpetc` snapshot (`clean_valid_until IS NOT NULL`).
2. **Bitemporal Immutability:** Runtime role `app_runtime` has `SELECT, INSERT` ONLY on ledger tables (zero `UPDATE`, zero `DELETE`). Always serialize per-entity writes via `pg_advisory_xact_lock` and read `clock_timestamp()` AFTER acquiring the lock.
3. **FORCE RLS Non-Superuser Verification:** Every DB integration test MUST run as `app_runtime` (`rolsuper = false`, `rolbypassrls = false`) inside `withTenantTx` (`set_config('app.tenant_id', ..., true)` + `set_config('app.legal_entity_id', ..., true)`).
4. **MCP is Read-Only + Draft-Proposal Only:** Never add binding write/approval tools to `@cotejo/mcp`. Agents call `propose_decision_draft` to produce a short-lived HMAC-signed review URL for authenticated human sign-off.
5. **Explicit JSON CSRF Protection:** Hono's default CSRF middleware skips `application/json`. Keep `jsonCsrfGuard` enabled on all mutating `/api/*` routes.
6. **Fail-Closed Payment Export:** `buildPaymentBatchCsv` MUST block the entire batch if ANY obligation is not `clean`, expired, or lacks an `active` `approve_for_payment` decision.
7. **Strict Layer Boundaries:**
   - `packages/core`: pure TypeScript + Zod only (zero DB, HTTP, or `Date.now()`).
   - `apps/web`: React + TanStack Router/Query/Table + Zod only (zero `effect`, zero `nuqs`, zero DB imports).

## Mandatory Verification Before Finishing Any Change

```bash
pnpm test:tla && pnpm typecheck && pnpm test && pnpm build:web && pnpm test:db && pnpm test:e2e
```

See [docs/AX-FIRST-PRINCIPLES.md](docs/AX-FIRST-PRINCIPLES.md) and [docs/BDD-SPEC.md](docs/BDD-SPEC.md).
