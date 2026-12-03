import { formatLimaDateTime } from './timezone';

const FORMULA_PREFIX_REGEX = /^[=+\-@]/;

/**
 * Escapes cells starting with =, +, - or @ to prevent CSV/Excel formula injection.
 */
export function sanitizeExportCell(value: unknown): string | number | boolean {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  const str = String(value);
  if (FORMULA_PREFIX_REGEX.test(str.trimStart())) {
    return `'${str}`;
  }
  return str;
}

/**
 * Masks a DNI or RUC by default, showing only the last 4 digits.
 */
export function maskDocumentNumber(docNumber?: string | null): string {
  if (!docNumber) return '—';
  const clean = docNumber.trim();
  if (clean.length <= 4) return '****';
  return `${'*'.repeat(clean.length - 4)}${clean.slice(-4)}`;
}

export async function exportRowsToExcel(
  rows: Record<string, unknown>[],
  sheetName: string,
  filename: string
): Promise<void> {
  const XLSX = await import('xlsx');
  const sanitizedRows = rows.map((row) => {
    const out: Record<string, string | number | boolean> = {};
    for (const [k, v] of Object.entries(row)) {
      out[k] = sanitizeExportCell(v);
    }
    return out;
  });

  const worksheet = XLSX.utils.json_to_sheet(sanitizedRows);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, sheetName.slice(0, 31));
  XLSX.writeFile(workbook, filename.endsWith('.xlsx') ? filename : `${filename}.xlsx`);
}

export async function exportMultiSheetExcel(
  sheets: { name: string; rows: Record<string, unknown>[] }[],
  filename: string
): Promise<void> {
  const XLSX = await import('xlsx');
  const workbook = XLSX.utils.book_new();
  for (const sheet of sheets) {
    const sanitizedRows = sheet.rows.map((row) => {
      const out: Record<string, string | number | boolean> = {};
      for (const [k, v] of Object.entries(row)) {
        out[k] = sanitizeExportCell(v);
      }
      return out;
    });
    const worksheet = XLSX.utils.json_to_sheet(sanitizedRows.length > 0 ? sanitizedRows : [{}]);
    if (worksheet['!ref']) {
      const range = XLSX.utils.decode_range(worksheet['!ref']);
      const headers: string[] = [];
      for (let c = range.s.c; c <= range.e.c; ++c) {
        const cell = worksheet[XLSX.utils.encode_cell({ r: range.s.r, c })];
        headers[c] = cell ? String(cell.v).toUpperCase() : '';
      }
      for (let r = range.s.r + 1; r <= range.e.r; ++r) {
        for (let c = range.s.c; c <= range.e.c; ++c) {
          const h = headers[c];
          if (h && (h.includes('DNI') || h.includes('RUC') || h.includes('TELEF') || h.includes('CELULAR'))) {
            const cellAddr = XLSX.utils.encode_cell({ r, c });
            const cell = worksheet[cellAddr];
            if (cell && cell.v !== undefined && cell.v !== null) {
              cell.t = 's';
              cell.z = '@';
              cell.v = String(cell.v);
            }
          }
        }
      }
    }
    XLSX.utils.book_append_sheet(workbook, worksheet, sheet.name.slice(0, 31));
  }
  XLSX.writeFile(workbook, filename.endsWith('.xlsx') ? filename : `${filename}.xlsx`);
}

export async function exportTableToPdf(params: {
  title: string;
  subtitle?: string;
  headers: string[];
  rows: unknown[][];
  filename: string;
  landscape?: boolean;
}): Promise<void> {
  const [{ default: jsPDF }, { default: autoTable }] = await Promise.all([
    import('jspdf'),
    import('jspdf-autotable'),
  ]);

  const doc = new jsPDF({
    orientation: params.landscape ? 'landscape' : 'portrait',
    unit: 'mm',
    format: 'a4',
  });

  doc.setFillColor(11, 14, 20);
  doc.rect(0, 0, doc.internal.pageSize.getWidth(), 24, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(13);
  doc.setFont('helvetica', 'bold');
  doc.text('MINIHIDRO PACCHA — SISTEMA ERP COMUNAL', 14, 10);

  doc.setFontSize(10);
  doc.setFont('helvetica', 'normal');
  doc.text(String(sanitizeExportCell(params.title)), 14, 17);

  doc.setTextColor(80, 90, 105);
  doc.setFontSize(8.5);
  const metaLine = `${params.subtitle ? `${String(sanitizeExportCell(params.subtitle))} · ` : ''}Emitido: ${formatLimaDateTime(new Date())} (America/Lima)`;
  doc.text(metaLine, 14, 30);

  const safeBody = params.rows.map((r) => r.map((cell) => String(sanitizeExportCell(cell))));

  autoTable(doc, {
    startY: 34,
    head: [params.headers.map((h) => String(sanitizeExportCell(h)))],
    body: safeBody,
    theme: 'grid',
    styles: {
      fontSize: 8,
      cellPadding: 2.2,
    },
    headStyles: {
      fillColor: [30, 41, 59],
      textColor: [248, 250, 252],
      fontStyle: 'bold',
    },
    alternateRowStyles: {
      fillColor: [248, 250, 252],
    },
  });

  doc.save(params.filename.endsWith('.pdf') ? params.filename : `${params.filename}.pdf`);
}
