import React from 'react';
import type { ControlResult } from './api';

export function formatShortTimestamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString('es-CL', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatTtlBadge(cleanValidUntil: string | null): {
  label: string;
  expired: boolean;
} {
  if (!cleanValidUntil) {
    return { label: 'SIN TTL', expired: true };
  }
  const expiresMs = Date.parse(cleanValidUntil);
  if (Number.isNaN(expiresMs)) {
    return { label: cleanValidUntil, expired: false };
  }
  const diffMs = expiresMs - Date.now();
  if (diffMs <= 0) {
    return { label: 'TTL EXPIRADO', expired: true };
  }
  const hours = Math.floor(diffMs / (60 * 60 * 1000));
  const mins = Math.floor((diffMs % (60 * 60 * 1000)) / (60 * 1000));
  if (hours >= 1) {
    return { label: `TTL ${hours}h ${mins}m`, expired: false };
  }
  return { label: `TTL ${Math.max(1, mins)}m`, expired: false };
}

export interface CoveragePillProps {
  result: ControlResult | string;
  cleanValidUntil?: string | null;
}

export function CoveragePill({ result, cleanValidUntil = null }: CoveragePillProps) {
  if (result === 'exception') {
    return <span className="pill pill-exception">EXCEPCIÓN</span>;
  }

  if (result === 'missing_evidence') {
    return <span className="pill pill-missing">SIN EVIDENCIA</span>;
  }

  if (result === 'not_applicable') {
    return <span className="pill pill-na">N/A</span>;
  }

  if (result === 'clean') {
    const ttl = formatTtlBadge(cleanValidUntil);
    return (
      <span
        className={`pill ${ttl.expired ? 'pill-ttl-expired' : 'pill-clean'}`}
        title={cleanValidUntil ? `Clean válido hasta: ${cleanValidUntil}` : 'Sin clean_valid_until'}
      >
        CLEAN
        <span className="pill-ttl">{ttl.label}</span>
      </span>
    );
  }

  return <span className="pill pill-missing">SIN EVIDENCIA</span>;
}
