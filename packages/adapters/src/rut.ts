/**
 * Chilean RUT normalization and Modulo 11 verification.
 * Canonical format stored across Cotejo: `NNNNNNNN-DV` (no dots, uppercase DV).
 */
export function normalizeRut(raw: string): string {
  const cleaned = raw.replace(/[^0-9kK]/g, '').toUpperCase();
  if (cleaned.length < 2) {
    throw new Error(`Invalid Chilean RUT: "${raw}"`);
  }
  const body = cleaned.slice(0, -1).replace(/^0+/, '') || '0';
  const dv = cleaned.slice(-1);
  return `${body}-${dv}`;
}

export function computeRutDv(bodyDigits: string): string {
  let sum = 0;
  let multiplier = 2;
  for (let i = bodyDigits.length - 1; i >= 0; i -= 1) {
    sum += Number(bodyDigits[i]) * multiplier;
    multiplier = multiplier === 7 ? 2 : multiplier + 1;
  }
  const remainder = 11 - (sum % 11);
  if (remainder === 11) return '0';
  if (remainder === 10) return 'K';
  return String(remainder);
}

export function isValidRut(raw: string): boolean {
  try {
    const normalized = normalizeRut(raw);
    const [body, dv] = normalized.split('-');
    if (!body || !dv || !/^\d{1,9}$/.test(body)) return false;
    return computeRutDv(body) === dv;
  } catch {
    return false;
  }
}

export function formatRut(raw: string): string {
  const normalized = normalizeRut(raw);
  const [body, dv] = normalized.split('-');
  if (!body || !dv) return normalized;
  const dotted = body.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${dotted}-${dv}`;
}
