import React, { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { fetchObligationAudit, type AuditPack } from './api';
import { CoveragePill, formatShortTimestamp } from './CoveragePill';

export interface AuditDrawerProps {
  obligationId: string;
  initialAsOf?: string;
  onClose: () => void;
}

function summarizePackState(pack: AuditPack) {
  const latestAssessment = pack.assessments[pack.assessments.length - 1] ?? null;
  const latestDecision = pack.decisions[pack.decisions.length - 1] ?? null;
  const latestDecisionEvent = latestDecision
    ? (latestDecision.events[latestDecision.events.length - 1] ?? null)
    : null;

  return { latestAssessment, latestDecision, latestDecisionEvent };
}

export function AuditDrawer({ obligationId, initialAsOf = '', onClose }: AuditDrawerProps) {
  const [asOfInput, setAsOfInput] = useState(initialAsOf);
  const [appliedAsOf, setAppliedAsOf] = useState(initialAsOf.trim());

  useEffect(() => {
    setAsOfInput(initialAsOf);
    setAppliedAsOf(initialAsOf.trim());
  }, [obligationId, initialAsOf]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const currentQuery = useQuery({
    queryKey: ['audit', obligationId, 'current'],
    queryFn: () => fetchObligationAudit(obligationId),
  });

  const historicalQuery = useQuery({
    queryKey: ['audit', obligationId, appliedAsOf],
    queryFn: () => fetchObligationAudit(obligationId, appliedAsOf),
    enabled: appliedAsOf.length > 0,
  });

  const activePack = appliedAsOf.length > 0 ? historicalQuery.data : currentQuery.data;
  const currentPack = currentQuery.data;
  const historicalPack = historicalQuery.data;

  const isComparing = Boolean(appliedAsOf && historicalPack && currentPack);

  const handleApplyAsOf = (e: React.FormEvent) => {
    e.preventDefault();
    setAppliedAsOf(asOfInput.trim());
  };

  return (
    <div
      className="drawer-backdrop"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <aside
        className="drawer-panel"
        role="dialog"
        aria-modal="true"
        aria-label="Paquete de Auditoría Bitemporal"
      >
        <div className="drawer-header">
          <div>
            <h2 className="drawer-title">
              Auditoría Bitemporal
              {currentPack ? ` · Folio ${currentPack.obligation.folio}` : ''}
            </h2>
            {currentPack && (
              <div className="muted-text mono">
                RUT {currentPack.obligation.issuerRut} · {currentPack.obligation.documentType} · $
                {currentPack.obligation.amountClp.toLocaleString('es-CL')} CLP
              </div>
            )}
          </div>
          <button type="button" className="btn btn-sm" onClick={onClose}>
            Cerrar <kbd>Esc</kbd>
          </button>
        </div>

        <div className="drawer-body">
          {/* AS OF selector */}
          <form className="asof-bar" onSubmit={handleApplyAsOf}>
            <span className="field-label">
              Corte Bitemporal <code className="mono">AS OF</code> (ISO 8601) — Comparar t1
              histórico vs t2 actual
            </span>
            <div className="form-row">
              <input
                type="text"
                className="input mono"
                value={asOfInput}
                onChange={(e) => setAsOfInput(e.target.value)}
                placeholder="Ej: 2026-12-26T14:00:00.000Z (vacío = estado actual t2)"
                aria-label="Timestamp ISO AS OF"
              />
              <button type="submit" className="btn btn-primary btn-sm">
                Aplicar AS OF
              </button>
              {appliedAsOf && (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => {
                    setAsOfInput('');
                    setAppliedAsOf('');
                  }}
                >
                  Ver actual (t2)
                </button>
              )}
            </div>
            {currentPack && currentPack.assessments.length > 1 && (
              <div className="form-row">
                <span className="muted-text">Saltos rápidos t1:</span>
                {currentPack.assessments.map((a, idx) => (
                  <button
                    key={a.id}
                    type="button"
                    className="btn btn-sm btn-ghost mono"
                    onClick={() => {
                      setAsOfInput(a.recordedAt);
                      setAppliedAsOf(a.recordedAt);
                    }}
                  >
                    #{idx + 1} {a.result} ({formatShortTimestamp(a.recordedAt)})
                  </button>
                ))}
              </div>
            )}
          </form>

          {currentQuery.isLoading && <p className="muted-text">Cargando paquete de auditoría…</p>}
          {currentQuery.isError && (
            <p className="error-text" role="alert">
              Error cargando auditoría: {(currentQuery.error as Error).message}
            </p>
          )}
          {historicalQuery.isError && (
            <p className="error-text" role="alert">
              Error en consulta AS OF: {(historicalQuery.error as Error).message}
            </p>
          )}

          {/* Side-by-side t1 vs t2 comparison */}
          {isComparing && historicalPack && currentPack && (() => {
            const t1 = summarizePackState(historicalPack);
            const t2 = summarizePackState(currentPack);
            return (
              <section className="drawer-section" aria-label="Comparación bitemporal t1 vs t2">
                <h3 className="drawer-section-title">Comparación Bitemporal (t1 vs t2)</h3>
                <div className="compare-grid">
                  <div className="compare-card historical">
                    <span className="field-label">Histórico AS OF (t1)</span>
                    <span className="mono muted-text">{historicalPack.asOfRecordedAt}</span>
                    {t1.latestAssessment ? (
                      <>
                        <div>
                          <CoveragePill
                            result={t1.latestAssessment.result}
                            cleanValidUntil={t1.latestAssessment.cleanValidUntil}
                          />
                        </div>
                        <span className="mono">{t1.latestAssessment.reasonCode}</span>
                      </>
                    ) : (
                      <span className="muted-text">Sin evaluación en t1</span>
                    )}
                    <span className="muted-text mono">
                      Decisión:{' '}
                      {t1.latestDecision
                        ? `${t1.latestDecision.action} (${t1.latestDecisionEvent?.status ?? 'unknown'})`
                        : 'ninguna'}
                    </span>
                  </div>

                  <div className="compare-card current">
                    <span className="field-label">Estado Actual (t2)</span>
                    <span className="mono muted-text">{currentPack.asOfRecordedAt}</span>
                    {t2.latestAssessment ? (
                      <>
                        <div>
                          <CoveragePill
                            result={t2.latestAssessment.result}
                            cleanValidUntil={t2.latestAssessment.cleanValidUntil}
                          />
                        </div>
                        <span className="mono">{t2.latestAssessment.reasonCode}</span>
                      </>
                    ) : (
                      <span className="muted-text">Sin evaluación</span>
                    )}
                    <span
                      className={`mono ${
                        t2.latestDecisionEvent?.status === 'superseded_by_recheck'
                          ? 'decision-status superseded'
                          : 'muted-text'
                      }`}
                    >
                      Decisión:{' '}
                      {t2.latestDecision
                        ? `${t2.latestDecision.action} (${t2.latestDecisionEvent?.status ?? 'unknown'})`
                        : 'ninguna'}
                    </span>
                  </div>
                </div>
              </section>
            );
          })()}

          {activePack && (
            <>
              <div className="muted-text mono">
                Mostrando corte AS OF: {activePack.asOfRecordedAt} · Registrada:{' '}
                {activePack.obligation.recordedAt}
              </div>

              {/* Assessments Timeline */}
              <section className="drawer-section">
                <h3 className="drawer-section-title">
                  Línea de Evaluaciones ({activePack.assessments.length})
                </h3>
                {activePack.assessments.length === 0 ? (
                  <p className="muted-text">Sin evaluaciones registradas hasta este corte.</p>
                ) : (
                  <div className="timeline-list">
                    {activePack.assessments.map((ass) => (
                      <div key={ass.id} className="timeline-item">
                        <div className="timeline-item-head">
                          <CoveragePill
                            result={ass.result}
                            cleanValidUntil={ass.cleanValidUntil}
                          />
                          <div className="form-row">
                            <span className="mono muted-text">{ass.recordedAt}</span>
                            <button
                              type="button"
                              className="btn btn-sm btn-ghost mono"
                              onClick={() => {
                                setAsOfInput(ass.recordedAt);
                                setAppliedAsOf(ass.recordedAt);
                              }}
                            >
                              AS OF
                            </button>
                          </div>
                        </div>
                        <div className="mono">{ass.reasonCode}</div>
                        <div>{ass.summary}</div>
                        {ass.cleanValidUntil && (
                          <div className="mono muted-text">
                            clean_valid_until: {ass.cleanValidUntil}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </section>

              {/* Evidence Payloads */}
              <section className="drawer-section">
                <h3 className="drawer-section-title">
                  Evidencia Inmutable ({activePack.evidence.length})
                </h3>
                {activePack.evidence.length === 0 ? (
                  <p className="muted-text">Sin evidencia de cesión registrada en este corte.</p>
                ) : (
                  <div className="timeline-list">
                    {activePack.evidence.map((ev) => (
                      <div key={ev.id} className="timeline-item">
                        <div className="timeline-item-head">
                          <span className="pill pill-exception mono">{ev.kind}</span>
                          <span className="mono muted-text">recorded: {ev.recordedAt}</span>
                        </div>
                        <div className="mono muted-text">
                          snapshot: {ev.sourceSnapshotId} · effective: {ev.effectiveAt}
                        </div>
                        <pre className="payload-pre">{JSON.stringify(ev.payload, null, 2)}</pre>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              {/* Decisions + Append-Only decision_events */}
              <section className="drawer-section">
                <h3 className="drawer-section-title">
                  Decisiones y Eventos Append-Only ({activePack.decisions.length})
                </h3>
                {activePack.decisions.length === 0 ? (
                  <p className="muted-text">Sin decisiones humanas registradas en este corte.</p>
                ) : (
                  <div className="timeline-list">
                    {activePack.decisions.map((dec) => (
                      <div key={dec.id} className="timeline-item">
                        <div className="timeline-item-head">
                          <strong className="mono">{dec.action}</strong>
                          <span className="mono muted-text">{dec.recordedAt}</span>
                        </div>
                        <div>
                          <span className="muted-text">Actor:</span>{' '}
                          <span className="mono">{dec.actorId}</span> ·{' '}
                          <span className="muted-text">Assessment CAS:</span>{' '}
                          <span className="mono">{dec.assessmentId.slice(0, 12)}…</span>
                        </div>
                        <div>{dec.rationale}</div>

                        <div className="decision-events-list">
                          {dec.events.map((ev) => (
                            <div key={ev.id} className="decision-event-row">
                              <div className="timeline-item-head">
                                <span
                                  className={`pill ${
                                    ev.status === 'active'
                                      ? 'pill-clean'
                                      : ev.status === 'superseded_by_recheck'
                                        ? 'pill-exception'
                                        : 'pill-na'
                                  }`}
                                >
                                  {ev.status}
                                </span>
                                <span className="mono muted-text">{ev.recordedAt}</span>
                              </div>
                              <span>{ev.reason}</span>
                              {ev.causedByAssessmentId && (
                                <span className="mono muted-text">
                                  caused_by_assessment_id: {ev.causedByAssessmentId}
                                </span>
                              )}
                            </div>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </>
          )}
        </div>
      </aside>
    </div>
  );
}
