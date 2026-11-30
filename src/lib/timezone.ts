export const LIMA_TIMEZONE = 'America/Lima';

interface LimaParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

/**
 * Extracts calendar and clock components in the fixed America/Lima timezone (UTC-5).
 */
export function getLimaDateParts(date: Date = new Date()): LimaParts {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: LIMA_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });

  const parts = formatter.formatToParts(date);
  const map: Record<string, string> = {};
  for (const part of parts) {
    if (part.type !== 'literal') {
      map[part.type] = part.value;
    }
  }

  return {
    year: Number(map.year),
    month: Number(map.month),
    day: Number(map.day),
    hour: Number(map.hour === '24' ? '0' : map.hour),
    minute: Number(map.minute),
    second: Number(map.second),
  };
}

const pad2 = (n: number): string => String(n).padStart(2, '0');

/**
 * Returns current year in America/Lima (e.g. 2026).
 */
export function getLimaYear(date: Date = new Date()): number {
  return getLimaDateParts(date).year;
}

/**
 * Returns YYYY-MM in America/Lima.
 */
export function getLimaMonthString(date: Date = new Date()): string {
  const p = getLimaDateParts(date);
  return `${p.year}-${pad2(p.month)}`;
}

/**
 * Returns YYYY-MM-DD in America/Lima.
 */
export function getLimaDateString(date: Date = new Date()): string {
  const p = getLimaDateParts(date);
  return `${p.year}-${pad2(p.month)}-${pad2(p.day)}`;
}

/**
 * Returns an ISO-8601 timestamp anchored to America/Lima (-05:00).
 */
export function getLimaIsoTimestamp(date: Date = new Date()): string {
  const p = getLimaDateParts(date);
  return `${p.year}-${pad2(p.month)}-${pad2(p.day)}T${pad2(p.hour)}:${pad2(p.minute)}:${pad2(p.second)}-05:00`;
}

/**
 * Returns the next YYYY-MM relative to a YYYY-MM string using Lima calendar arithmetic.
 */
export function getNextLimaMonth(ym: string): string {
  const [yStr, mStr] = ym.split('-');
  const y = Number(yStr);
  const m = Number(mStr);
  if (!y || !m) return getLimaMonthString();
  const nextMonth = m === 12 ? 1 : m + 1;
  const nextYear = m === 12 ? y + 1 : y;
  return `${nextYear}-${pad2(nextMonth)}`;
}

/**
 * Formats a Date, ISO string, or Firestore Timestamp-like object as dd/MM/yyyy HH:mm:ss in America/Lima.
 */
export function formatLimaDateTime(input: unknown): string {
  const date = coerceToDate(input);
  if (!date) return '—';
  return new Intl.DateTimeFormat('es-PE', {
    timeZone: LIMA_TIMEZONE,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).format(date);
}

/**
 * Formats a Date, ISO string, or Timestamp-like object as dd/MM/yyyy in America/Lima.
 */
export function formatLimaDate(input: unknown): string {
  const date = coerceToDate(input);
  if (!date) return '—';
  return new Intl.DateTimeFormat('es-PE', {
    timeZone: LIMA_TIMEZONE,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(date);
}

/**
 * Formats YYYY-MM as a localized Spanish month label (e.g. "Noviembre 2026").
 */
export function formatLimaMonthLabel(ym: string): string {
  const [yStr, mStr] = ym.split('-');
  const y = Number(yStr);
  const m = Number(mStr);
  if (!y || !m) return ym;
  const utcMid = new Date(Date.UTC(y, m - 1, 15, 17, 0, 0));
  const formatted = new Intl.DateTimeFormat('es-PE', {
    timeZone: LIMA_TIMEZONE,
    month: 'long',
    year: 'numeric',
  }).format(utcMid);
  return formatted.charAt(0).toUpperCase() + formatted.slice(1);
}

export function coerceToDate(input: unknown): Date | null {
  if (!input) return null;
  if (input instanceof Date) {
    return isNaN(input.getTime()) ? null : input;
  }
  if (typeof input === 'object' && input !== null && 'toDate' in input && typeof (input as { toDate: () => Date }).toDate === 'function') {
    const d = (input as { toDate: () => Date }).toDate();
    return isNaN(d.getTime()) ? null : d;
  }
  if (typeof input === 'string' || typeof input === 'number') {
    const d = new Date(input);
    return isNaN(d.getTime()) ? null : d;
  }
  return null;
}
