# AX-First & Exception-First Product Principles

> Guiding thesis: **"RSI / AI agents may reduce demand for our UI, while dramatically increasing demand for our verified infrastructure."**

These 8 principles define how **Cotejo** and our portfolio products should be engineered so both **human teams** and **their own AI agents (Claude, Gemini, Copilot, Codex, Pi)** can operate on top of them safely, deterministically, and without UI lock-in.

## 1. Single Typed Contract → Multi-Surface Projection
- Business capabilities are defined once with runtime-validated schemas (**Zod** + **oRPC** / **Effect RPC**) and projected to Web UI, CLI, and MCP without hand-mirroring registries.
- Agents never scrape HTML or call undocumented internal routes.

## 2. Agent-First Surface (MCP / Robot CLI) with Progressive Discovery
- Expose a typed **Streamable HTTP MCP** endpoint (`mcp-handler`) and/or structured JSON CLI focused on high-signal domain queries (`check_*`, `get_exception_queue`, `get_audit_pack`, `propose_*`).
- Never dump 40+ raw CRUD endpoints into an LLM's tool context.

## 3. Exception-First UX (Invert the Work)
- Deterministic code resolves the 85–95% routine cases automatically.
- Human interfaces (and agent summaries) default to the **exception queue** requiring judgment, not browse-only dashboards or pagination over hundreds of "OK" rows.

## 4. Honest Evidence & Coverage Semantics (Never False `Clean`)
- Every control or check produces an explicit 4-state verdict:
  - `clean` (only when backed by fresh, complete evidence with an explicit `valid_until` TTL)
  - `exception` (concrete conflict/anomaly with linked evidence)
  - `missing_evidence` (source unavailable, partial, or stale — **never** degraded into `clean`)
  - `not_applicable`

## 5. Deterministic Policy & Side-Effect Gate
- Generative and decision models are **sensors and drafters**, never authorities.
- MCP tools and autonomous agents are **read-only + draft-proposal** (`propose_decision_draft` → signed human review URL).
- Irreversible or financial side effects require deterministic policy checks, authenticated human confirmation (with CSRF protection on JSON `POST`), compare-and-swap (`expectedAssessmentId`), and `idempotency_key`.

## 6. Immutable Audit Lineage & Fail-Closed Tenant Isolation
- Append-only ledgers (no `UPDATE`/`DELETE` grants for the runtime DB role).
- Bitemporal tracking (`effective_at` vs `recorded_at`) so historical audits (`AS OF t1`) remain intact even when late facts arrive at `t2`.
- PostgreSQL `FORCE ROW LEVEL SECURITY` executed under a `NOSUPERUSER NOBYPASSRLS` role (`app_runtime`), verified against real Postgres in CI.

## 7. Cumulative Decision-to-Rule Memory
- Every human resolution on an exception captures rationale and feeds versioned, inspectable rules (`shadow → propose → enforce`) so recurring exceptions disappear safely over time.

## 8. Machine-Verifiable Invariants & Clean Architectural Boundaries
- Critical lifecycles and concurrency invariants are verified formally (`tla-ts` / XState) + property-based (`fast-check`) + executable BDD specs (`docs/BDD-SPEC.md`).
- Strict layer boundaries: pure core (`packages/core`), persistence (`packages/db`), external adapters (`packages/adapters`), agent surface (`packages/mcp`), single API origin (`apps/server`), and thin UI (`apps/web`, zero backend runtime/Effect imports).
