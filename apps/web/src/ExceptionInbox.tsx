import React, { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  createColumnHelper,
  flexRender,
  getCoreRowModel,
  useReactTable,
} from '@tanstack/react-table';
import { fetchQueue, submitHumanDecision, verifyDraft, type QueueItem } from './api';

const columnHelper = createColumnHelper<QueueItem>();

const RESULT_BADGE: Record<string, { bg: string; fg: string; label: string }> = {
  exception: { bg: '#3f151b', fg: '#fda4af', label: 'EXCEPCIÓN' },
  missing_evidence: { bg: '#3b2b0d', fg: '#fcd34d', label: 'SIN EVIDENCIA' },
  clean: { bg: '#0d3324', fg: '#6ee7b7', label: 'CLEAN' },
  not_applicable: { bg: '#1f2937', fg: '#9ca3af', label: 'N/A' },
};

export interface InboxProps {
  filter: 'exceptions' | 'all';
  draftToken?: string;
  onChangeFilter: (next: 'exceptions' | 'all') => void;
}

export function ExceptionInbox({ filter, draftToken, onChangeFilter }: InboxProps) {
  const queryClient = useQueryClient();
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [rationale, setRationale] = useState('');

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
    },
  });

  const items = queueQuery.data ?? [];
  const selectedItem = items[selectedIndex] ?? null;

  // Keyboard-first triage (J / K navigation)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) {
        return;
      }
      if (e.key === 'j' || e.key === 'ArrowDown') {
        setSelectedIndex((i) => Math.min(i + 1, Math.max(0, items.length - 1)));
      } else if (e.key === 'k' || e.key === 'ArrowUp') {
        setSelectedIndex((i) => Math.max(i - 1, 0));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [items.length]);

  const columns = useMemo(
    () => [
      columnHelper.accessor('issuerRut', { header: 'RUT Emisor' }),
      columnHelper.accessor('folio', { header: 'Folio' }),
      columnHelper.accessor('documentType', { header: 'Tipo' }),
      columnHelper.accessor('amountClp', {
        header: 'Monto CLP',
        cell: (info) => `$${info.getValue().toLocaleString('es-CL')}`,
      }),
      columnHelper.accessor((row) => row.latestAssessment?.result ?? 'missing_evidence', {
        id: 'status',
        header: 'Cobertura / Estado',
        cell: (info) => {
          const val = info.getValue();
          const badge = RESULT_BADGE[val] ?? RESULT_BADGE.missing_evidence!;
          return (
            <span
              style={{
                background: badge.bg,
                color: badge.fg,
                padding: '2px 8px',
                borderRadius: 999,
                fontSize: 12,
                fontWeight: 600,
              }}
            >
              {badge.label}
            </span>
          );
        },
      }),
      columnHelper.accessor((row) => row.latestAssessment?.reasonCode ?? 'NO_ASSESSMENT', {
        id: 'reason',
        header: 'Motivo Determinístico',
      }),
      columnHelper.accessor(
        (row) =>
          row.latestDecision
            ? `${row.latestDecision.action} (${row.latestDecision.status})`
            : 'Sin decisión',
        { id: 'decision', header: 'Decisión Humana' },
      ),
    ],
    [],
  );

  const table = useReactTable({
    data: items,
    columns,
    getCoreRowModel: getCoreRowModel(),
  });

  return (
    <div style={{ maxWidth: 1180, margin: '0 auto', padding: '24px 20px' }}>
      <header
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          marginBottom: 20,
          borderBottom: '1px solid #1f2937',
          paddingBottom: 14,
        }}
      >
        <div>
          <h1 style={{ margin: 0, fontSize: 22, letterSpacing: '-0.02em' }}>
            Cotejo — Bandeja por Excepción
          </h1>
          <p style={{ margin: '4px 0 0', fontSize: 13, color: '#9ca3af' }}>
            Control financiero bitemporal · Nunca un falso clean sin evidencia vigente · Atajos: J/K
          </p>
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button
            type="button"
            onClick={() => onChangeFilter('exceptions')}
            style={{
              padding: '6px 12px',
              borderRadius: 6,
              border: '1px solid #374151',
              background: filter === 'exceptions' ? '#2563eb' : '#111827',
              color: '#fff',
              cursor: 'pointer',
            }}
          >
            Solo Excepciones y Sin Evidencia
          </button>
          <button
            type="button"
            onClick={() => onChangeFilter('all')}
            style={{
              padding: '6px 12px',
              borderRadius: 6,
              border: '1px solid #374151',
              background: filter === 'all' ? '#2563eb' : '#111827',
              color: '#fff',
              cursor: 'pointer',
            }}
          >
            Todas ({items.length})
          </button>
        </div>
      </header>

      {draftQuery.data?.valid && (
        <section
          style={{
            marginBottom: 18,
            padding: 14,
            borderRadius: 8,
            border: '1px solid #f59e0b',
            background: '#1f1910',
          }}
        >
          <strong>Borrador propuesto por agente ({draftQuery.data.draft.agentLabel}) — Requiere firma humana</strong>
          <p style={{ margin: '6px 0', fontSize: 13 }}>
            Acción sugerida: <code>{draftQuery.data.draft.proposedAction}</code> · Motivo:{' '}
            {draftQuery.data.draft.rationale}
          </p>
          <button
            type="button"
            disabled={decisionMutation.isPending}
            onClick={() =>
              decisionMutation.mutate({
                obligationId: draftQuery.data!.draft.obligationId,
                expectedAssessmentId: draftQuery.data!.draft.expectedAssessmentId,
                action: draftQuery.data!.draft.proposedAction,
                rationale: draftQuery.data!.draft.rationale,
              })
            }
            style={{
              padding: '6px 12px',
              borderRadius: 6,
              border: 'none',
              background: '#f59e0b',
              color: '#111827',
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            Confirmar decisión autenticada
          </button>
        </section>
      )}

      {queueQuery.isLoading && <p>Cargando cola bitemporal…</p>}
      {queueQuery.isError && (
        <p style={{ color: '#fda4af' }}>
          Error cargando cola: {(queueQuery.error as Error).message}
        </p>
      )}

      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 14 }}>
        <thead>
          {table.getHeaderGroups().map((hg) => (
            <tr key={hg.id} style={{ borderBottom: '1px solid #1f2937', textAlign: 'left' }}>
              {hg.headers.map((header) => (
                <th key={header.id} style={{ padding: '10px 8px', color: '#9ca3af', fontWeight: 500 }}>
                  {flexRender(header.column.columnDef.header, header.getContext())}
                </th>
              ))}
            </tr>
          ))}
        </thead>
        <tbody>
          {table.getRowModel().rows.map((row, idx) => (
            <tr
              key={row.id}
              onClick={() => setSelectedIndex(idx)}
              style={{
                borderBottom: '1px solid #111827',
                background: idx === selectedIndex ? '#172033' : 'transparent',
                cursor: 'pointer',
              }}
            >
              {row.getVisibleCells().map((cell) => (
                <td key={cell.id} style={{ padding: '10px 8px' }}>
                  {flexRender(cell.column.columnDef.cell, cell.getContext())}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>

      {selectedItem && selectedItem.latestAssessment && (
        <section
          style={{
            marginTop: 20,
            padding: 16,
            borderRadius: 8,
            border: '1px solid #1f2937',
            background: '#111827',
          }}
        >
          <h2 style={{ margin: '0 0 8px', fontSize: 16 }}>
            Folio {selectedItem.folio} ({selectedItem.issuerRut}) — Acción Humana con CAS
          </h2>
          <p style={{ margin: '0 0 12px', fontSize: 13, color: '#d1d5db' }}>
            {selectedItem.latestAssessment.summary}
          </p>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <input
              type="text"
              value={rationale}
              onChange={(e) => setRationale(e.target.value)}
              placeholder="Justificación auditable (mín. 3 caracteres)…"
              style={{
                flex: 1,
                minWidth: 260,
                padding: '8px 10px',
                borderRadius: 6,
                border: '1px solid #374151',
                background: '#0b0f17',
                color: '#fff',
              }}
            />
            {(
              [
                ['approve_for_payment', 'Aprobar pago', '#059669'],
                ['hold_payment', 'Retener pago', '#d97706'],
                ['redirect_to_cessionaire', 'Redirigir a factoring', '#dc2626'],
              ] as const
            ).map(([action, label, bg]) => (
              <button
                key={action}
                type="button"
                disabled={decisionMutation.isPending || rationale.trim().length < 3}
                onClick={() =>
                  decisionMutation.mutate({
                    obligationId: selectedItem.obligationId,
                    expectedAssessmentId: selectedItem.latestAssessment!.id,
                    action,
                    rationale: rationale.trim(),
                  })
                }
                style={{
                  padding: '8px 12px',
                  borderRadius: 6,
                  border: 'none',
                  background: bg,
                  color: '#fff',
                  fontWeight: 600,
                  cursor: 'pointer',
                }}
              >
                {label}
              </button>
            ))}
          </div>
          {decisionMutation.isError && (
            <p style={{ color: '#fda4af', marginTop: 8, fontSize: 13 }}>
              {(decisionMutation.error as Error).message}
            </p>
          )}
        </section>
      )}
    </div>
  );
}
