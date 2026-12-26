import React, { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  createColumnHelper,
  flexRender,
  getCoreRowModel,
  useReactTable,
} from '@tanstack/react-table';
import { fetchQueue, submitHumanDecision, verifyDraft, type QueueItem } from './api';
import { AuditDrawer } from './AuditDrawer';
import { CoveragePill } from './CoveragePill';
import { PaymentBatchBar } from './PaymentBatchBar';
import { SiiIngestPanel } from './SiiIngestPanel';

const columnHelper = createColumnHelper<QueueItem>();

export interface InboxProps {
  filter: 'exceptions' | 'all';
  draftToken?: string;
  initialAuditId?: string;
  initialAsOf?: string;
  onChangeFilter: (next: 'exceptions' | 'all') => void;
}

export function ExceptionInbox({
  filter,
  draftToken,
  initialAuditId,
  initialAsOf,
  onChangeFilter,
}: InboxProps) {
  const queryClient = useQueryClient();
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [rationale, setRationale] = useState('');
  const [ingestOpen, setIngestOpen] = useState(false);
  const [auditObligationId, setAuditObligationId] = useState<string | null>(
    initialAuditId ?? null,
  );
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());

  const queueQuery = useQuery({
    queryKey: ['queue', filter],
    queryFn: () => fetchQueue(filter),
  });

  const draftQuery = useQuery({
    queryKey: ['draft', draftToken],
    queryFn: () => verifyDraft(draftToken!),
    enabled: Boolean(draftToken),
  });

  const decisionMutation = useMutation({
    mutationFn: submitHumanDecision,
    onSuccess: () => {
      setRationale('');
      void queryClient.invalidateQueries({ queryKey: ['queue'] });
      void queryClient.invalidateQueries({ queryKey: ['audit'] });
    },
  });

  const items = queueQuery.data ?? [];

  useEffect(() => {
    if (selectedIndex >= items.length && items.length > 0) {
      setSelectedIndex(items.length - 1);
    }
  }, [items.length, selectedIndex]);

  const selectedItem = items[selectedIndex] ?? null;

  const selectedForBatch = useMemo(
    () => items.filter((item) => selectedIds.has(item.obligationId)),
    [items, selectedIds],
  );

  const allVisibleSelected =
    items.length > 0 && items.every((item) => selectedIds.has(item.obligationId));

  const toggleRowSelection = (obligationId: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(obligationId)) {
        next.delete(obligationId);
      } else {
        next.add(obligationId);
      }
      return next;
    });
  };

  const toggleAllVisible = () => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allVisibleSelected) {
        for (const item of items) {
          next.delete(item.obligationId);
        }
      } else {
        for (const item of items) {
          next.add(item.obligationId);
        }
      }
      return next;
    });
  };

  // Keyboard-first triage: J/K navigation, Enter opens Audit Pack Drawer
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (auditObligationId) return;
      const target = e.target;
      if (
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement ||
        target instanceof HTMLButtonElement
      ) {
        return;
      }
      if (e.key === 'j' || e.key === 'ArrowDown') {
        e.preventDefault();
        setSelectedIndex((i) => Math.min(i + 1, Math.max(0, items.length - 1)));
      } else if (e.key === 'k' || e.key === 'ArrowUp') {
        e.preventDefault();
        setSelectedIndex((i) => Math.max(i - 1, 0));
      } else if (e.key === 'Enter' && selectedItem) {
        e.preventDefault();
        setAuditObligationId(selectedItem.obligationId);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [items.length, selectedItem, auditObligationId]);

  const metrics = useMemo(() => {
    let exceptions = 0;
    let missing = 0;
    let clean = 0;
    for (const item of items) {
      const r = item.latestAssessment?.result ?? 'missing_evidence';
      if (r === 'exception') exceptions += 1;
      else if (r === 'clean') clean += 1;
      else if (r === 'missing_evidence') missing += 1;
    }
    return { exceptions, missing, clean };
  }, [items]);

  const columns = useMemo(
    () => [
      columnHelper.display({
        id: 'select',
        header: () => (
          <input
            type="checkbox"
            className="checkbox"
            checked={allVisibleSelected}
            onChange={toggleAllVisible}
            aria-label="Seleccionar todas las obligaciones visibles"
          />
        ),
        cell: (info) => {
          const id = info.row.original.obligationId;
          return (
            <input
              type="checkbox"
              className="checkbox"
              checked={selectedIds.has(id)}
              onClick={(e) => e.stopPropagation()}
              onChange={() => toggleRowSelection(id)}
              aria-label={`Seleccionar folio ${info.row.original.folio}`}
            />
          );
        },
      }),
      columnHelper.accessor('issuerRut', {
        header: 'RUT Emisor',
        cell: (info) => <span className="mono">{info.getValue()}</span>,
      }),
      columnHelper.accessor('folio', {
        header: 'Folio',
        cell: (info) => (
          <div className="folio-cell">
            <span className="mono">{info.getValue()}</span>
            {info.row.original.hasDuplicateIngestion && (
              <span
                className="pill-dup"
                title={`Ingestado ${info.row.original.ingestionCount} veces`}
              >
                ×{info.row.original.ingestionCount}
              </span>
            )}
          </div>
        ),
      }),
      columnHelper.accessor('documentType', {
        header: 'Tipo',
        cell: (info) => <span className="mono">{info.getValue().toUpperCase()}</span>,
      }),
      columnHelper.accessor('amountClp', {
        header: 'Monto CLP',
        cell: (info) => (
          <span className="mono">${info.getValue().toLocaleString('es-CL')}</span>
        ),
      }),
      columnHelper.accessor((row) => row.latestAssessment?.result ?? 'missing_evidence', {
        id: 'status',
        header: 'Cobertura / Estado',
        cell: (info) => (
          <CoveragePill
            result={info.getValue()}
            cleanValidUntil={info.row.original.latestAssessment?.cleanValidUntil ?? null}
          />
        ),
      }),
      columnHelper.accessor((row) => row.latestAssessment?.reasonCode ?? 'NO_ASSESSMENT', {
        id: 'reason',
        header: 'Motivo Determinístico',
        cell: (info) => <span className="mono">{info.getValue()}</span>,
      }),
      columnHelper.accessor('latestDecision', {
        id: 'decision',
        header: 'Decisión Humana',
        cell: (info) => {
          const dec = info.getValue();
          if (!dec) {
            return <span className="muted-text">Sin decisión</span>;
          }
          const isSuperseded = dec.status === 'superseded_by_recheck';
          return (
            <div className="decision-cell">
              <span className="mono">{dec.action}</span>
              <span
                className={`decision-status ${
                  dec.status === 'active' ? 'active' : isSuperseded ? 'superseded' : ''
                }`}
              >
                {dec.status}
              </span>
            </div>
          );
        },
      }),
      columnHelper.display({
        id: 'audit',
        header: 'Auditoría',
        cell: (info) => (
          <button
            type="button"
            className="btn btn-sm"
            onClick={(e) => {
              e.stopPropagation();
              setAuditObligationId(info.row.original.obligationId);
            }}
          >
            Auditar
          </button>
        ),
      }),
    ],
    [allVisibleSelected, selectedIds, items],
  );

  const table = useReactTable({
    data: items,
    columns,
    getCoreRowModel: getCoreRowModel(),
  });

  return (
    <div className="cotejo-shell">
      <header className="cotejo-header">
        <div className="cotejo-brand">
          <div className="cotejo-title-row">
            <h1 className="cotejo-title">Cotejo — Bandeja por Excepción</h1>
            <span className="cotejo-env-pill">Bitemporal · Fail-Closed</span>
          </div>
          <p className="cotejo-subtitle">
            Control financiero continuo sobre DTE y RPETC · Nunca un falso clean sin evidencia
            vigente
          </p>
          <div className="kbd-hints" aria-label="Atajos de teclado">
            <span className="kbd-hint-item">
              <kbd>J</kbd>/<kbd>K</kbd> navegar cola
            </span>
            <span className="kbd-hint-item">
              <kbd>Enter</kbd> abrir auditoría bitemporal
            </span>
            <span className="kbd-hint-item">
              <kbd>Esc</kbd> cerrar panel
            </span>
          </div>
        </div>

        <div className="header-controls">
          <button
            type="button"
            className="btn"
            onClick={() => setIngestOpen((prev) => !prev)}
            aria-expanded={ingestOpen}
          >
            {ingestOpen ? 'Ocultar Ingesta SII' : 'Ingestar SII (RCV / RPETC)'}
          </button>

          <div className="segmented" role="group" aria-label="Filtro de bandeja">
            <button
              type="button"
              className={`btn btn-seg ${filter === 'exceptions' ? 'active' : ''}`}
              onClick={() => onChangeFilter('exceptions')}
            >
              Solo Excepciones y Sin Evidencia
            </button>
            <button
              type="button"
              className={`btn btn-seg ${filter === 'all' ? 'active' : ''}`}
              onClick={() => onChangeFilter('all')}
            >
              Todas ({items.length})
            </button>
          </div>
        </div>
      </header>

      <section className="kpi-strip" aria-label="Resumen de cobertura">
        <div className="kpi-card">
          <span className="kpi-label">Excepciones</span>
          <span className="kpi-value danger">{metrics.exceptions}</span>
        </div>
        <div className="kpi-card">
          <span className="kpi-label">Sin Evidencia</span>
          <span className="kpi-value warning">{metrics.missing}</span>
        </div>
        <div className="kpi-card">
          <span className="kpi-label">Clean + TTL</span>
          <span className="kpi-value success">{metrics.clean}</span>
        </div>
        <div className="kpi-card">
          <span className="kpi-label">En Lote de Pago</span>
          <span className="kpi-value">{selectedForBatch.length}</span>
        </div>
      </section>

      {draftQuery.data?.valid && (
        <section className="alert alert-draft" aria-label="Borrador propuesto por agente">
          <div className="alert-head">
            <h3 className="alert-title">
              Borrador propuesto por agente ({draftQuery.data.draft.agentLabel}) — Requiere firma
              humana
            </h3>
          </div>
          <p style={{ margin: '0 0 10px' }}>
            Acción sugerida: <code className="mono">{draftQuery.data.draft.proposedAction}</code> ·
            Motivo: {draftQuery.data.draft.rationale}
          </p>
          <button
            type="button"
            className="btn btn-warning"
            disabled={decisionMutation.isPending}
            onClick={() =>
              decisionMutation.mutate({
                obligationId: draftQuery.data!.draft.obligationId,
                expectedAssessmentId: draftQuery.data!.draft.expectedAssessmentId,
                action: draftQuery.data!.draft.proposedAction,
                rationale: draftQuery.data!.draft.rationale,
              })
            }
          >
            Confirmar decisión autenticada
          </button>
        </section>
      )}

      <SiiIngestPanel open={ingestOpen} onToggle={() => setIngestOpen((prev) => !prev)} />

      <PaymentBatchBar
        selectedItems={selectedForBatch}
        onClearSelection={() => setSelectedIds(new Set())}
        onInspectObligation={(id) => setAuditObligationId(id)}
      />

      {queueQuery.isLoading && <p className="muted-text">Cargando cola bitemporal…</p>}
      {queueQuery.isError && (
        <p className="error-text" role="alert">
          Error cargando cola: {(queueQuery.error as Error).message}
        </p>
      )}

      <div className="table-wrap">
        <table className="cotejo-table">
          <thead>
            {table.getHeaderGroups().map((hg) => (
              <tr key={hg.id}>
                {hg.headers.map((header) => (
                  <th key={header.id}>
                    {flexRender(header.column.columnDef.header, header.getContext())}
                  </th>
                ))}
              </tr>
            ))}
          </thead>
          <tbody>
            {table.getRowModel().rows.length === 0 && !queueQuery.isLoading ? (
              <tr>
                <td colSpan={columns.length} className="empty-state">
                  No hay obligaciones en esta vista. Puedes ingestar un archivo RCV/RPETC o cambiar
                  el filtro a <strong>Todas</strong>.
                </td>
              </tr>
            ) : (
              table.getRowModel().rows.map((row, idx) => (
                <tr
                  key={row.id}
                  className={idx === selectedIndex ? 'row-focused' : undefined}
                  onClick={() => setSelectedIndex(idx)}
                >
                  {row.getVisibleCells().map((cell) => (
                    <td key={cell.id}>
                      {flexRender(cell.column.columnDef.cell, cell.getContext())}
                    </td>
                  ))}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {selectedItem && selectedItem.latestAssessment && (
        <section className="action-card" aria-label="Acción humana autenticada con CAS">
          <div className="action-card-head">
            <div>
              <h2 className="action-card-title">
                Folio <span className="mono">{selectedItem.folio}</span> (
                <span className="mono">{selectedItem.issuerRut}</span>) — Acción Humana con CAS
              </h2>
              <p className="action-card-summary">{selectedItem.latestAssessment.summary}</p>
            </div>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => setAuditObligationId(selectedItem.obligationId)}
            >
              Auditar historial <kbd>Enter</kbd>
            </button>
          </div>

          <div className="action-controls">
            <input
              type="text"
              className="input"
              value={rationale}
              onChange={(e) => setRationale(e.target.value)}
              placeholder="Justificación auditable (mín. 3 caracteres)…"
            />
            {(
              [
                ['approve_for_payment', 'Aprobar pago', 'btn-success'],
                ['hold_payment', 'Retener pago', 'btn-warning'],
                ['redirect_to_cessionaire', 'Redirigir a factoring', 'btn-danger'],
              ] as const
            ).map(([action, label, variant]) => (
              <button
                key={action}
                type="button"
                className={`btn ${variant}`}
                disabled={decisionMutation.isPending || rationale.trim().length < 3}
                onClick={() =>
                  decisionMutation.mutate({
                    obligationId: selectedItem.obligationId,
                    expectedAssessmentId: selectedItem.latestAssessment!.id,
                    action,
                    rationale: rationale.trim(),
                  })
                }
              >
                {label}
              </button>
            ))}
          </div>

          {decisionMutation.isError && (
            <p className="error-text" role="alert">
              {(decisionMutation.error as Error).message}
            </p>
          )}
        </section>
      )}

      {auditObligationId && (
        <AuditDrawer
          obligationId={auditObligationId}
          {...(initialAsOf && auditObligationId === initialAuditId
            ? { initialAsOf }
            : {})}
          onClose={() => setAuditObligationId(null)}
        />
      )}
    </div>
  );
}
