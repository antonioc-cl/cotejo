# Cotejo

> **Control Financiero Continuo por Excepción** — Open-core (Apache-2.0) bitemporal truth & decision infrastructure for Chile → LATAM.

Cotejo inverts back-office financial verification: deterministic controls evaluate every Chilean DTE obligation into **`clean` (with explicit `clean_valid_until` TTL) | `exception` | `missing_evidence` | `not_applicable`** — **never** a false `clean` when official evidence (e.g., SII RPETC) is missing, partial, or stale.

Built **AX-First** ([docs/AX-FIRST-PRINCIPLES.md](docs/AX-FIRST-PRINCIPLES.md)): external AI agents (Claude, Gemini, Copilot) consume a strictly read-only + draft-proposal **Streamable HTTP MCP** surface, while every binding decision requires authenticated human confirmation, compare-and-swap (`expectedAssessmentId`), and an immutable append-only audit trail.

## Monorepo Architecture (4 + 2)

| Package | Responsibility |
|---|---|
| `packages/core` (`@cotejo/core`) | Pure deterministic domain logic + `tla-ts` formal TLA+ models + BDD/`fast-check` tests (zero I/O) |
| `packages/db` (`@cotejo/db`) | PostgreSQL 17 bitemporal append-only ledger + `FORCE ROW LEVEL SECURITY` (`app_runtime`, `NOSUPERUSER NOBYPASSRLS`) |
| `packages/adapters` (`@cotejo/adapters`) | Chilean RUT Modulo 11, SII RCV CSV parser, SII RPETC CSV/XML parsers, fail-closed payment batch CSV exporter |
| `packages/mcp` (`@cotejo/mcp`) | Strictly read-only + signed draft-proposal MCP server (`check_cession`, `get_exception_queue`, `get_audit_pack`, `propose_decision_draft`) |
| `apps/server` (`@cotejo/server`) | Single-origin Hono API + explicit JSON CSRF guard + Streamable HTTP `/mcp` mount |
| `apps/web` (`@cotejo/web`) | Exception-First Inbox UI (React 19, TanStack Router w/ Zod `validateSearch`, TanStack Query, TanStack Table) |

## Quickstart (100% Local Docker + Postgres 17 — Zero Cloud Dependencies)

```bash
pnpm install
pnpm test:tla      # Formal verification via tla-ts (3,658 states / 0 violations)
pnpm typecheck     # Strict TypeScript across all 6 workspaces
pnpm test          # BDD + fast-check + SII parser + MCP invariant unit tests
pnpm build:web     # Production Vite bundle for @cotejo/web

pnpm db:up         # Boot PostgreSQL 17 (port 5439) with FORCE RLS & app_runtime role
pnpm test:db       # Bitemporal Anchor Test + cross-tenant / multi-RUT FORCE RLS suite
pnpm test:e2e      # Full Hono API + CSRF + CSV/XML + Payment Batch Gate + MCP E2E suite
```

## License

Apache License 2.0 — see [LICENSE](LICENSE).
