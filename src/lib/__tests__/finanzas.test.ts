import { describe, expect, it } from 'vitest';
import { calculateLateFeeMora } from '../../services/ledgerHelpers';
import { formatCounterCode } from '../../services/counterService';
import { sanitizeExportCell } from '../exportUtils';

describe('calculateLateFeeMora', () => {
  it('returns zero mora when reference date is within grace period', () => {
    const res = calculateLateFeeMora({
      mes: '2026-03',
      baseAmount: 100,
      diasGracia: 7,
      porcentajeMora: 5,
      referenceDateLima: '2026-04-07',
    });
    expect(res.dueDateStr).toBe('2026-04-07');
    expect(res.isOverdue).toBe(false);
    expect(res.suggestedMora).toBe(0);
  });

  it('computes overdue days and percentage mora after grace period expires', () => {
    const res = calculateLateFeeMora({
      mes: '2026-03',
      baseAmount: 120,
      diasGracia: 7,
      porcentajeMora: 5,
      referenceDateLima: '2026-04-12',
    });
    expect(res.isOverdue).toBe(true);
    expect(res.daysOverdue).toBe(5);
    expect(res.suggestedMora).toBe(6);
  });

  it('returns no mora when baseAmount or porcentajeMora is zero', () => {
    const res = calculateLateFeeMora({
      mes: '2026-01',
      baseAmount: 0,
      diasGracia: 5,
      porcentajeMora: 10,
      referenceDateLima: '2026-05-01',
    });
    expect(res.isOverdue).toBe(false);
    expect(res.suggestedMora).toBe(0);
  });
});

describe('formatCounterCode', () => {
  it('formats REC codes with YYYY-MM and padded sequence', () => {
    expect(formatCounterCode('REC', 7, { anio: 2026, month: '2026-05' })).toBe('REC-2026-05-0007');
  });

  it('formats S, VS, and TR codes with YYYY and padded sequence', () => {
    expect(formatCounterCode('S', 12, { anio: 2026 })).toBe('S-2026-0012');
    expect(formatCounterCode('VS', 3, { anio: 2026 })).toBe('VS-2026-0003');
    expect(formatCounterCode('TR', 145, { anio: 2026 })).toBe('TR-2026-0145');
  });
});

describe('sanitizeExportCell', () => {
  it('escapes formula injection prefixes =, +, -, and @', () => {
    expect(sanitizeExportCell('=CMD("calc")')).toBe('\'=CMD("calc")');
    expect(sanitizeExportCell('+1234')).toBe('\'+1234');
    expect(sanitizeExportCell('-SUM(A1:A5)')).toBe('\'-SUM(A1:A5)');
    expect(sanitizeExportCell('@HYPERLINK("http://evil")')).toBe('\'@HYPERLINK("http://evil")');
    expect(sanitizeExportCell('  =1+1')).toBe('\'  =1+1');
  });

  it('preserves benign text, numbers, booleans, and nullish values', () => {
    expect(sanitizeExportCell('Juan Perez')).toBe('Juan Perez');
    expect(sanitizeExportCell(42.5)).toBe(42.5);
    expect(sanitizeExportCell(true)).toBe(true);
    expect(sanitizeExportCell(null)).toBe('');
    expect(sanitizeExportCell(undefined)).toBe('');
  });
});
