# `@cotejo/adapters`

External source ingestion & optional AI/infrastructure ports (Clean-Room Apache-2.0).

## Planned Step 1–2 Ports
- **Step 1:** Chilean SII RCV / RPETC parser (XML/CSV upload + automated fetch), Bank cartola CSV/OFX parser, Payment batch CSV exporter (BCI, Santander, Banco de Chile).
- **Step 1.5 (Optional):** `ExtractionPort` (deterministic XML/regex first; optional Cloudflare Clairic / LLM fallback with strict Zod validation) & `DecisionPort` (optional Cloudflare Clef-flash triage — advisory only, never authorizes side effects).
- **Step 2:** `AuditAnchorPort` (local Postgres default; optional Cloudflare R2 Object Lock with per-entity shreddable DEK for Ley 21.719).
