# BDD Acceptance Specification — Paso 1 (Control Financiero Continuo por Excepción)

> Especificación ejecutable (`Given / When / Then`) redactada en lenguaje de negocio y auditoría.
> Toda regla implementada en `packages/core` y `packages/db` debe partir con estos escenarios en **ROJO** (RED) y pasar a **VERDE** (GREEN) junto con su modelo formal en `tla-ts`.

---

## Feature 1: Prueba de Ausencia y Cobertura por Control (Cero Falsos `clean`)

### Scenario 1.1: Ningún `clean` sin `source_snapshot` completo y fresco
- **Given** una obligación (Factura Electrónica DTE 33) registrada para una entidad legal (`CL`, `RUT`)
- **And** NO existe un `source_snapshot` de `rpetc_cesiones` completo y vigente (`freshness <= 24h`) para el período
- **When** el control `cl.rpetc_cession` evalúa la obligación
- **Then** el resultado DEBE ser `missing_evidence` (JAMÁS `clean`)
- **And** `missing_evidence_specs` DEBE listar explícitamente `rpetc_cesiones (freshness <= 24h, authenticity >= portal_verified)`

### Scenario 1.2: Snapshot completo y fresco produce `clean` con fecha de caducidad
- **Given** una obligación DTE 33 con `source_snapshot` completo y vigente de `rpetc_cesiones` en `t1`
- **And** no existe ningún vínculo `obligation_links(link_type='ceded_to')` con `recorded_at <= t1`
- **When** el control `cl.rpetc_cession` evalúa la obligación en `t1`
- **Then** el resultado DEBE ser `clean`
- **And** `clean_valid_until` DEBE quedar fijado en `t1 + 24h`

### Scenario 1.3: Regla no aplicable devuelve `not_applicable`
- **Given** una Nota de Crédito (DTE 61) o Factura Exenta sin plazo de reclamo afecto
- **When** el control `cl.sii_8day_claim_window` evalúa la obligación
- **Then** el resultado DEBE ser `not_applicable` (sin contaminar `missing_evidence`)

---

## Feature 2: Test Ancla Bitemporal (`effective_at < t1 < recorded_at <= t2`)

### Scenario 2.1: Cesión RPETC tardía invalida decisión vigente sin reescribir `t1`
- **Given** una obligación DTE 33 evaluada como `clean` en `t1` (con snapshot RPETC completo al `t1`)
- **And** una decisión humana `D1` registrada sobre ese `assessment` en `t1`
- **When** en `t2` (`recorded_at = t2 > t1`) ingresa un nuevo snapshot RPETC informando una cesión ocurrida en `t0` (`effective_at = t0 < t1`)
- **Then** una nueva evaluación `A2` en `t2` DEBE resultar en `exception` (sin modificar `A1`)
- **And** la decisión previa `D1` DEBE transicionar a `superseded_by_recheck`
- **And** una consulta bitemporal `AS OF t1` DEBE seguir devolviendo `clean` (historia inmutable)
- **And** una consulta vigente (`AS OF t2`) DEBE devolver `exception` con vínculo a la cesión

### Scenario 2.2: Interacción Ley 19.983 art. 3 y 9 (NC tras aceptación irrevocable y cesión)
- **Given** una factura DTE 33 con aceptación irrevocable y cesión vigente en RPETC
- **When** ingresa una Nota de Crédito (DTE 61) vinculada a esa factura
- **Then** el control DEBE levantar `exception` advirtiendo posible inoponibilidad de la NC frente al cesionario (factoring)

---

## Feature 3: Detección de Duplicados (Documental vs. Económico vs. Reingesta)

### Scenario 3.1: Reimportación idéntica es idempotente
- **Given** un export RCV que ya fue ingerido con el mismo `cipher_hmac_digest` / identidad documental `(emisor, tipo, folio)` y mismo monto
- **When** se vuelve a importar el mismo export
- **Then** se registra la ocurrencia en `obligation_ingestions`, NO se crea una obligación duplicada y el control de duplicados devuelve `clean`

### Scenario 3.2: Duplicado económico (distinto folio, mismo emisor y monto en ventana cercana)
- **Given** una factura folio `1001` del emisor `E1` por `1.500.000 CLP` el `2026-11-10`
- **When** ingresa otra factura folio `1008` del mismo emisor `E1` por `1.500.000 CLP` el `2026-11-12`
- **Then** el control `cl.duplicate_obligation` DEBE levantar `exception` (`economic_duplicate_candidate`)

---

## Feature 4: Aislamiento Multi-Tenant & Multi-RUT (`FORCE RLS` en Postgres Real)

### Scenario 4.1: Tenant B y Entidad Legal B ven exactamente 0 filas
- **Given** datos reales insertados para `(Tenant A, Entity A1)`, `(Tenant A, Entity A2)` y `(Tenant B, Entity B1)`
- **When** la aplicación consulta bajo el rol `app_runtime` (`NOSUPERUSER NOBYPASSRLS`) con `SET LOCAL app.tenant_id = 'Tenant B'` y `SET LOCAL app.legal_entity_id = 'Entity B1'`
- **Then** solo son visibles las filas de `(Tenant B, Entity B1)` y exactamente `0` filas de `Tenant A`
- **When** consulta bajo `(Tenant A, Entity A1)`
- **Then** ve `0` filas de `(Tenant A, Entity A2)` (aislamiento BPO por entidad legal)
- **When** intenta consultar sin fijar `app.tenant_id` (default-deny)
- **Then** obtiene `0` filas o error fail-closed

---

## Feature 5: Concurrencia, Decisiones y Promoción de Reglas

### Scenario 5.1: Imposible decidir sobre un `assessment` obsoleto (CAS)
- **Given** un `assessment` `A1` que ya fue reemplazado por `A2`
- **When** un usuario intenta registrar una decisión referenciando `A1`
- **Then** el sistema rechaza la operación con conflicto `STALE_ASSESSMENT` (0 mutación)

### Scenario 5.2: Regla aprendida jamás puede relajar control regulatorio protegido
- **Given** una decisión humana sobre una excepción de `cl.rpetc_cession` (`is_regulatory_protected = true`)
- **When** se intenta promover esa decisión como regla recurrente en `rule_versions`
- **Then** el motor rechaza la promoción con `PROTECTED_REGULATORY_CONTROL`
