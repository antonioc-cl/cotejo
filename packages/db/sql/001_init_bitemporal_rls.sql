-- 001_init_bitemporal_rls.sql
-- PostgreSQL 17 Bitemporal Financial Control Ledger with FORCE ROW LEVEL SECURITY
-- Zero superuser runtime usage: app_runtime is NOSUPERUSER NOBYPASSRLS.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_runtime') THEN
    CREATE ROLE app_runtime LOGIN PASSWORD 'app_runtime_dev_only'
      NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'dispatcher_role') THEN
    CREATE ROLE dispatcher_role LOGIN PASSWORD 'dispatcher_dev_only'
      NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;
  END IF;
END
$$;

CREATE OR REPLACE FUNCTION app_current_tenant_id() RETURNS uuid
LANGUAGE sql STABLE AS $$
  SELECT NULLIF(current_setting('app.tenant_id', true), '')::uuid;
$$;

CREATE OR REPLACE FUNCTION app_current_legal_entity_id() RETURNS uuid
LANGUAGE sql STABLE AS $$
  SELECT NULLIF(current_setting('app.legal_entity_id', true), '')::uuid;
$$;

CREATE TABLE tenants (
  id uuid PRIMARY KEY,
  name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE legal_entities (
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  id uuid NOT NULL,
  legal_name text NOT NULL,
  country_code text NOT NULL DEFAULT 'CL',
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (tenant_id, id)
);

CREATE TABLE tax_identifiers (
  tenant_id uuid NOT NULL,
  legal_entity_id uuid NOT NULL,
  id uuid NOT NULL,
  scheme text NOT NULL,
  value text NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (tenant_id, legal_entity_id, id),
  UNIQUE (tenant_id, scheme, value),
  FOREIGN KEY (tenant_id, legal_entity_id) REFERENCES legal_entities(tenant_id, id)
);

CREATE TABLE source_snapshots (
  tenant_id uuid NOT NULL,
  legal_entity_id uuid NOT NULL,
  id uuid NOT NULL,
  source text NOT NULL CHECK (source IN ('sii_rpetc', 'sii_rcv', 'bank_feed', 'erp_po')),
  status text NOT NULL CHECK (status IN ('complete', 'partial', 'failed')),
  effective_at timestamptz NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  valid_until timestamptz NOT NULL,
  payload_sha256 text NOT NULL,
  PRIMARY KEY (tenant_id, legal_entity_id, id),
  FOREIGN KEY (tenant_id, legal_entity_id) REFERENCES legal_entities(tenant_id, id)
);

CREATE TABLE obligations (
  tenant_id uuid NOT NULL,
  legal_entity_id uuid NOT NULL,
  id uuid NOT NULL,
  issuer_rut text NOT NULL,
  folio text NOT NULL,
  document_type text NOT NULL CHECK (document_type IN ('dte_33', 'dte_34', 'dte_61', 'dte_56', 'dte_39', 'other')),
  amount_clp bigint NOT NULL CHECK (amount_clp >= 0),
  issued_at timestamptz NOT NULL,
  effective_at timestamptz NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (tenant_id, legal_entity_id, id),
  UNIQUE (tenant_id, legal_entity_id, issuer_rut, document_type, folio),
  FOREIGN KEY (tenant_id, legal_entity_id) REFERENCES legal_entities(tenant_id, id)
);

CREATE TABLE obligation_ingestions (
  tenant_id uuid NOT NULL,
  legal_entity_id uuid NOT NULL,
  id uuid NOT NULL,
  obligation_id uuid NOT NULL,
  source text NOT NULL,
  raw_hash text NOT NULL,
  is_duplicate boolean NOT NULL DEFAULT false,
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (tenant_id, legal_entity_id, id),
  FOREIGN KEY (tenant_id, legal_entity_id, obligation_id)
    REFERENCES obligations(tenant_id, legal_entity_id, id)
);

CREATE TABLE obligation_links (
  tenant_id uuid NOT NULL,
  legal_entity_id uuid NOT NULL,
  id uuid NOT NULL,
  from_obligation_id uuid NOT NULL,
  to_obligation_id uuid NOT NULL,
  link_type text NOT NULL CHECK (link_type IN ('credit_note', 'debit_note', 'duplicate_of', 'payment_batch')),
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (tenant_id, legal_entity_id, id),
  FOREIGN KEY (tenant_id, legal_entity_id, from_obligation_id)
    REFERENCES obligations(tenant_id, legal_entity_id, id),
  FOREIGN KEY (tenant_id, legal_entity_id, to_obligation_id)
    REFERENCES obligations(tenant_id, legal_entity_id, id)
);

CREATE TABLE evidence (
  tenant_id uuid NOT NULL,
  legal_entity_id uuid NOT NULL,
  id uuid NOT NULL,
  obligation_id uuid NOT NULL,
  source_snapshot_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('sii_rpetc_cession', 'sii_dte_xml', 'bank_tx', 'erp_po', 'email_attachment')),
  payload jsonb NOT NULL,
  effective_at timestamptz NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (tenant_id, legal_entity_id, id),
  FOREIGN KEY (tenant_id, legal_entity_id, obligation_id)
    REFERENCES obligations(tenant_id, legal_entity_id, id),
  FOREIGN KEY (tenant_id, legal_entity_id, source_snapshot_id)
    REFERENCES source_snapshots(tenant_id, legal_entity_id, id)
);

CREATE TABLE rule_versions (
  tenant_id uuid NOT NULL,
  legal_entity_id uuid NOT NULL,
  id uuid NOT NULL,
  rule_key text NOT NULL,
  version int NOT NULL CHECK (version >= 1),
  mode text NOT NULL CHECK (mode IN ('shadow', 'propose', 'enforce')),
  definition jsonb NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (tenant_id, legal_entity_id, id),
  UNIQUE (tenant_id, legal_entity_id, rule_key, version),
  FOREIGN KEY (tenant_id, legal_entity_id) REFERENCES legal_entities(tenant_id, id)
);

CREATE TABLE rule_events (
  tenant_id uuid NOT NULL,
  legal_entity_id uuid NOT NULL,
  id uuid NOT NULL,
  rule_version_id uuid NOT NULL,
  event_type text NOT NULL CHECK (event_type IN ('created', 'promoted', 'demoted', 'archived')),
  actor_id text NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (tenant_id, legal_entity_id, id),
  FOREIGN KEY (tenant_id, legal_entity_id, rule_version_id)
    REFERENCES rule_versions(tenant_id, legal_entity_id, id)
);

CREATE TABLE assessments (
  tenant_id uuid NOT NULL,
  legal_entity_id uuid NOT NULL,
  id uuid NOT NULL,
  obligation_id uuid NOT NULL,
  control_key text NOT NULL,
  result text NOT NULL CHECK (result IN ('clean', 'exception', 'missing_evidence', 'not_applicable')),
  reason_code text NOT NULL,
  summary text NOT NULL,
  clean_valid_until timestamptz,
  effective_at timestamptz NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (tenant_id, legal_entity_id, id),
  CHECK (result <> 'clean' OR clean_valid_until IS NOT NULL),
  FOREIGN KEY (tenant_id, legal_entity_id, obligation_id)
    REFERENCES obligations(tenant_id, legal_entity_id, id)
);

CREATE TABLE assessment_evidence (
  tenant_id uuid NOT NULL,
  legal_entity_id uuid NOT NULL,
  assessment_id uuid NOT NULL,
  source_snapshot_id uuid,
  evidence_id uuid,
  CHECK (source_snapshot_id IS NOT NULL OR evidence_id IS NOT NULL),
  FOREIGN KEY (tenant_id, legal_entity_id, assessment_id)
    REFERENCES assessments(tenant_id, legal_entity_id, id),
  FOREIGN KEY (tenant_id, legal_entity_id, source_snapshot_id)
    REFERENCES source_snapshots(tenant_id, legal_entity_id, id),
  FOREIGN KEY (tenant_id, legal_entity_id, evidence_id)
    REFERENCES evidence(tenant_id, legal_entity_id, id)
);

CREATE TABLE decisions (
  tenant_id uuid NOT NULL,
  legal_entity_id uuid NOT NULL,
  id uuid NOT NULL,
  obligation_id uuid NOT NULL,
  assessment_id uuid NOT NULL,
  actor_id text NOT NULL,
  action text NOT NULL CHECK (action IN ('approve_for_payment', 'hold_payment', 'redirect_to_cessionaire', 'mark_duplicate', 'escalate')),
  idempotency_key text NOT NULL,
  rationale text NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (tenant_id, legal_entity_id, id),
  UNIQUE (tenant_id, legal_entity_id, idempotency_key),
  FOREIGN KEY (tenant_id, legal_entity_id, obligation_id)
    REFERENCES obligations(tenant_id, legal_entity_id, id),
  FOREIGN KEY (tenant_id, legal_entity_id, assessment_id)
    REFERENCES assessments(tenant_id, legal_entity_id, id)
);

CREATE TABLE decision_events (
  tenant_id uuid NOT NULL,
  legal_entity_id uuid NOT NULL,
  id uuid NOT NULL,
  decision_id uuid NOT NULL,
  status text NOT NULL CHECK (status IN ('active', 'superseded_by_recheck', 'revoked')),
  caused_by_assessment_id uuid,
  reason text NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (tenant_id, legal_entity_id, id),
  FOREIGN KEY (tenant_id, legal_entity_id, decision_id)
    REFERENCES decisions(tenant_id, legal_entity_id, id),
  FOREIGN KEY (tenant_id, legal_entity_id, caused_by_assessment_id)
    REFERENCES assessments(tenant_id, legal_entity_id, id)
);

-- Indexes for bitemporal queries (recorded_at ordering)
CREATE INDEX idx_snapshots_bitemporal ON source_snapshots (tenant_id, legal_entity_id, source, recorded_at DESC);
CREATE INDEX idx_evidence_bitemporal ON evidence (tenant_id, legal_entity_id, obligation_id, recorded_at DESC);
CREATE INDEX idx_assessments_bitemporal ON assessments (tenant_id, legal_entity_id, obligation_id, control_key, recorded_at DESC);
CREATE INDEX idx_decision_events_bitemporal ON decision_events (tenant_id, legal_entity_id, decision_id, recorded_at DESC);

-- Enable and FORCE Row Level Security on every table
ALTER TABLE tenants ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenants FORCE ROW LEVEL SECURITY;
CREATE POLICY tenants_isolation ON tenants
  USING (id = app_current_tenant_id())
  WITH CHECK (id = app_current_tenant_id());

ALTER TABLE legal_entities ENABLE ROW LEVEL SECURITY;
ALTER TABLE legal_entities FORCE ROW LEVEL SECURITY;
CREATE POLICY legal_entities_isolation ON legal_entities
  USING (tenant_id = app_current_tenant_id() AND id = app_current_legal_entity_id())
  WITH CHECK (tenant_id = app_current_tenant_id() AND id = app_current_legal_entity_id());

DO $$
DECLARE
  tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'tax_identifiers',
    'source_snapshots',
    'obligations',
    'obligation_ingestions',
    'obligation_links',
    'evidence',
    'rule_versions',
    'rule_events',
    'assessments',
    'assessment_evidence',
    'decisions',
    'decision_events'
  ]
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', tbl);
    EXECUTE format(
      'CREATE POLICY %I ON %I FOR ALL TO app_runtime USING (tenant_id = app_current_tenant_id() AND legal_entity_id = app_current_legal_entity_id()) WITH CHECK (tenant_id = app_current_tenant_id() AND legal_entity_id = app_current_legal_entity_id())',
      tbl || '_rls_app_runtime',
      tbl
    );
  END LOOP;
END
$$;

-- Scoped read-only dispatcher policy on source_snapshots ONLY (no financial payloads)
CREATE POLICY source_snapshots_dispatcher_read ON source_snapshots
  FOR SELECT TO dispatcher_role
  USING (true);

-- Least-privilege grants: append-only ledger (NO UPDATE, NO DELETE for app_runtime)
GRANT USAGE ON SCHEMA public TO app_runtime, dispatcher_role;
GRANT EXECUTE ON FUNCTION app_current_tenant_id(), app_current_legal_entity_id() TO app_runtime, dispatcher_role;

GRANT SELECT ON tenants, legal_entities TO app_runtime;
GRANT SELECT, INSERT ON
  tax_identifiers,
  source_snapshots,
  obligations,
  obligation_ingestions,
  obligation_links,
  evidence,
  rule_versions,
  rule_events,
  assessments,
  assessment_evidence,
  decisions,
  decision_events
TO app_runtime;

GRANT SELECT (tenant_id, legal_entity_id, id, source, status, valid_until)
  ON source_snapshots TO dispatcher_role;
