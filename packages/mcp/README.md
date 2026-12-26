# `@cotejo/mcp`

MCP surface built via `mcp-handler` (Streamable HTTP) exposing typed read-only truth tools (`check_cession`, `get_exception_queue`, `get_audit_pack`, `propose_decision_draft`).

## Hard Invariants
- Agents NEVER execute binding human decisions directly over MCP.
- `propose_decision_draft` returns a short-lived signed review URL requiring human authentication (Better-auth session + CSRF check) in `apps/web`.
- All queries execute inside `withTenantTx` with `app_runtime` (`FORCE RLS`).
