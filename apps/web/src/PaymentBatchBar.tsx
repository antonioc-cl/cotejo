import React, { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import {
  classifyBlockedReason,
  exportPaymentBatch,
  type BlockedPaymentItem,
  type QueueItem,
} from './api';

export interface PaymentBatchBarProps {
  selectedItems: QueueItem[];
  onClearSelection: () => void;
  onInspectObligation: (obligationId: string) => void;
}

function triggerCsvDownload(csv: string, filename: string) {
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}

export function PaymentBatchBar({
  selectedItems,
  onClearSelection,
  onInspectObligation,
}: PaymentBatchBarProps) {
  const [blockedItems, setBlockedItems] = useState<BlockedPaymentItem[] | null>(null);
  const [exportedSummary, setExportedSummary] = useState<{
    count: number;
    totalClp: number;
    filename: string;
  } | null>(null);

  const selectedTotalClp = selectedItems.reduce((sum, item) => sum + item.amountClp, 0);

  const exportMutation = useMutation({
    mutationFn: (ids: string[]) => exportPaymentBatch(ids),
    onSuccess: (outcome) => {
      if (outcome.ok) {
        setBlockedItems(null);
        setExportedSummary({
          count: outcome.exportedCount,
          totalClp: outcome.totalAmountClp,
          filename: outcome.filename,
        });
        triggerCsvDownload(outcome.csv, outcome.filename);
      } else {
        setExportedSummary(null);
        setBlockedItems(outcome.blockedItems);
      }
    },
  });

  const handleExport = () => {
    if (selectedItems.length === 0) return;
    setBlockedItems(null);
    setExportedSummary(null);
    exportMutation.mutate(selectedItems.map((i) => i.obligationId));
  };

  return (
    <>
      <section
        className={`export-bar ${selectedItems.length > 0 ? 'has-selection' : ''}`}
        aria-label="Exportación Fail-Closed de Nómina Bancaria"
      >
        <div className="export-meta">
          <strong>Nómina Bancaria (Fail-Closed):</strong>
          {selectedItems.length === 0 ? (
            <span className="muted-text">
              Selecciona obligaciones en la tabla para exportar nómina CSV.
            </span>
          ) : (
            <span className="tabular">
              <strong>{selectedItems.length}</strong> seleccionada(s) · Total{' '}
              <strong className="mono">${selectedTotalClp.toLocaleString('es-CL')} CLP</strong>
            </span>
          )}
        </div>

        <div className="export-actions">
          {selectedItems.length > 0 && (
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => {
                setBlockedItems(null);
                setExportedSummary(null);
                onClearSelection();
              }}
            >
              Limpiar selección
            </button>
          )}
          <button
            type="button"
            className="btn btn-success"
            disabled={selectedItems.length === 0 || exportMutation.isPending}
            onClick={handleExport}
          >
            {exportMutation.isPending ? 'Validando nómina…' : 'Exportar nómina bancaria'}
          </button>
        </div>
      </section>

      {exportMutation.isError && (
        <div className="alert alert-danger" role="alert">
          <div className="alert-head">
            <h3 className="alert-title">Error inesperado al exportar nómina</h3>
          </div>
          <p style={{ margin: 0 }}>{(exportMutation.error as Error).message}</p>
        </div>
      )}

      {exportedSummary && (
        <div className="alert alert-success" role="status">
          <div className="alert-head">
            <h3 className="alert-title">
              Nómina descargada: <code className="mono">{exportedSummary.filename}</code>
            </h3>
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              onClick={() => setExportedSummary(null)}
            >
              Descartar
            </button>
          </div>
          <p style={{ margin: 0 }} className="tabular">
            {exportedSummary.count} obligación(es) verificada(s) CLEAN + aprobación activa · Total{' '}
            <strong className="mono">
              ${exportedSummary.totalClp.toLocaleString('es-CL')} CLP
            </strong>
            .
          </p>
        </div>
      )}

      {blockedItems && blockedItems.length > 0 && (
        <div className="alert alert-danger" role="alert">
          <div className="alert-head">
            <h3 className="alert-title">
              Nómina bloqueada (409 PAYMENT_BATCH_BLOCKED) — {blockedItems.length} folio(s)
              rechazado(s)
            </h3>
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              onClick={() => setBlockedItems(null)}
            >
              Descartar
            </button>
          </div>
          <p className="muted-text" style={{ margin: 0 }}>
            Regla fail-closed: el lote completo se bloquea si cualquier obligación no está CLEAN
            vigente con aprobación humana activa.
          </p>
          <ul className="blocked-list">
            {blockedItems.map((item) => {
              const classified = classifyBlockedReason(item.reason);
              return (
                <li key={`${item.obligationId}-${item.reason}`} className="blocked-item">
                  <div className="blocked-item-main">
                    <div className="form-row">
                      <strong className="mono">Folio {item.folio}</strong>
                      <span className="pill pill-exception mono">{classified.code}</span>
                    </div>
                    <span>{classified.label}</span>
                    <span className="blocked-reason-code">{item.reason}</span>
                  </div>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => onInspectObligation(item.obligationId)}
                  >
                    Auditar
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </>
  );
}
