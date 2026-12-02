import type jsPDFType from 'jspdf';
import { formatCurrency } from './utils';
import { formatLimaDateTime, formatLimaMonthLabel } from './timezone';
import { sanitizeExportCell } from './exportUtils';

function safeText(v: unknown): string {
  return String(sanitizeExportCell(v ?? '—'));
}

async function loadPdfLibs() {
  const [{ default: jsPDF }, { default: autoTable }] = await Promise.all([
    import('jspdf'),
    import('jspdf-autotable'),
  ]);
  return { jsPDF, autoTable };
}

export interface NewSaleReceiptPdfData {
  comprobante: string;
  fechaLima: string;
  clienteNombre: string;
  dniRuc: string;
  tipoPersona: 'PERSONA' | 'EMPRESA';
  tipoServicio: 'SOCIO' | 'USUARIO';
  codigoSuministro: string;
  faseSuministro: 'MONOFASICO' | 'TRIFASICO';
  medidorNumero?: string | null;
  medidorMarca?: string | null;
  direccionCompleta: string;
  montoTotal: number;
  metodoPago: string;
  observaciones?: string;
  operadorEmail?: string;
}

export async function generateNewServiceSalePDF(data: NewSaleReceiptPdfData): Promise<void> {
  const { jsPDF, autoTable } = await loadPdfLibs();
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();

  doc.setFillColor(11, 14, 20);
  doc.rect(0, 0, pageWidth, 34, 'F');

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15);
  doc.text('MINIHIDRO PACCHA', 14, 13);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.text('Mini Central Hidroeléctrica Comunal PACCHA · RUC Institucional', 14, 19);
  doc.text('COMPROBANTE DE VENTA DE NUEVO SERVICIO ELÉCTRICO', 14, 26);

  doc.setFillColor(59, 130, 246);
  doc.roundedRect(pageWidth - 72, 8, 58, 18, 2, 2, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.text('COMPROBANTE N°', pageWidth - 68, 14);
  doc.setFontSize(11);
  doc.text(safeText(data.comprobante), pageWidth - 68, 21);

  doc.setTextColor(15, 23, 42);
  doc.setFontSize(9.5);
  doc.setFont('helvetica', 'normal');
  doc.text(`Fecha de emisión (Lima): ${formatLimaDateTime(data.fechaLima)}`, 14, 43);
  doc.text(`Suministro asignado: ${safeText(data.codigoSuministro)}`, pageWidth - 72, 43);

  autoTable(doc, {
    startY: 48,
    head: [['Datos del Titular y Suministro', 'Detalle']],
    body: [
      ['Titular / Razón Social', safeText(data.clienteNombre)],
      ['Tipo de Persona', data.tipoPersona === 'EMPRESA' ? 'Persona Jurídica' : 'Persona Natural'],
      ['DNI / RUC', safeText(data.dniRuc)],
      ['Condición del Servicio', data.tipoServicio],
      ['Código de Suministro', safeText(data.codigoSuministro)],
      ['Fase Eléctrica', data.faseSuministro],
      [
        'Medidor Asignado',
        data.medidorNumero
          ? `${safeText(data.medidorNumero)}${data.medidorMarca ? ` (${safeText(data.medidorMarca)})` : ''}`
          : 'Sin medidor asignado',
      ],
      ['Dirección del Servicio', safeText(data.direccionCompleta)],
      ['Método de Pago', safeText(data.metodoPago)],
    ],
    theme: 'grid',
    headStyles: { fillColor: [30, 41, 59], textColor: [255, 255, 255] },
    styles: { fontSize: 9, cellPadding: 2.8 },
    columnStyles: { 0: { fontStyle: 'bold', cellWidth: 62 } },
  });

  const afterInfoY = (doc as jsPDFType & { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 125;

  autoTable(doc, {
    startY: afterInfoY + 6,
    head: [['Concepto de Cobro', 'Importe']],
    body: [
      ['Instalación, trámite de alta y habilitación de nuevo suministro eléctrico', formatCurrency(data.montoTotal)],
      ['TOTAL PAGADO', formatCurrency(data.montoTotal)],
    ],
    theme: 'grid',
    headStyles: { fillColor: [16, 185, 129], textColor: [15, 23, 42] },
    styles: { fontSize: 10, cellPadding: 3 },
    columnStyles: { 1: { halign: 'right', fontStyle: 'bold', cellWidth: 45 } },
  });

  const finalY = (doc as jsPDFType & { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 165;
  if (data.observaciones) {
    doc.setFontSize(8.5);
    doc.setTextColor(71, 85, 105);
    doc.text(`Observaciones: ${safeText(data.observaciones)}`, 14, finalY + 8, { maxWidth: pageWidth - 28 });
  }

  doc.setFontSize(8);
  doc.setTextColor(100, 116, 139);
  doc.text(
    `Registrado por: ${safeText(data.operadorEmail || 'Sistema')} · Documento emitido en zona horaria America/Lima.`,
    14,
    280
  );

  doc.save(`Comprobante_${data.comprobante}_${data.codigoSuministro}.pdf`);
}

export interface ConsumptionReceiptPdfData {
  reciboNo: string;
  mes: string;
  fechaLectura: string;
  clienteNombre: string;
  dniRuc: string;
  codigoSuministro: string;
  faseSuministro: 'MONOFASICO' | 'TRIFASICO';
  isSocio: boolean;
  medidorNumero?: string;
  lecturaAnterior: number;
  lecturaActual: number;
  reinicioMedidor?: boolean;
  lecturaMaximaUtilizada?: number;
  kwh: number;
  montoCalculado: number;
  saldo: number;
  estadoPago: string;
  exoneradoComite?: boolean;
  diasExonerados?: number;
  descuentoExoneracion?: number;
  observacion?: string;
}

export async function generateConsumptionReceiptPDF(data: ConsumptionReceiptPdfData): Promise<void> {
  const { jsPDF, autoTable } = await loadPdfLibs();
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();

  doc.setFillColor(11, 14, 20);
  doc.rect(0, 0, pageWidth, 34, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15);
  doc.text('MINIHIDRO PACCHA', 14, 13);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.text('Recibo Mensual de Consumo de Energía Eléctrica', 14, 20);
  doc.text(`Periodo facturado: ${formatLimaMonthLabel(data.mes)}`, 14, 26);

  doc.setFillColor(59, 130, 246);
  doc.roundedRect(pageWidth - 76, 8, 62, 18, 2, 2, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.text('RECIBO N°', pageWidth - 72, 14);
  doc.setFontSize(10.5);
  doc.text(safeText(data.reciboNo), pageWidth - 72, 21);

  autoTable(doc, {
    startY: 42,
    head: [['Titular y Suministro', 'Información']],
    body: [
      ['Titular', safeText(data.clienteNombre)],
      ['DNI / RUC', safeText(data.dniRuc)],
      ['Código de Suministro', safeText(data.codigoSuministro)],
      ['Categoría / Fase', `${data.isSocio ? 'SOCIO' : 'USUARIO'} · ${data.faseSuministro}`],
      ['Medidor', safeText(data.medidorNumero || 'Asignado')],
      ['Fecha de Lectura', formatLimaDateTime(data.fechaLectura)],
      ['Estado de Pago', safeText(data.estadoPago)],
    ],
    theme: 'grid',
    headStyles: { fillColor: [30, 41, 59], textColor: [255, 255, 255] },
    styles: { fontSize: 9, cellPadding: 2.5 },
    columnStyles: { 0: { fontStyle: 'bold', cellWidth: 60 } },
  });

  const afterInfo = (doc as jsPDFType & { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 110;

  const billingRows: (string | number)[][] = [
    ['Lectura Anterior (kWh)', data.lecturaAnterior.toFixed(2)],
    ['Lectura Actual (kWh)', data.lecturaActual.toFixed(2)],
  ];
  if (data.reinicioMedidor && data.lecturaMaximaUtilizada) {
    billingRows.push(['Reinicio de Medidor (Máx. escala)', `${data.lecturaMaximaUtilizada.toFixed(2)} kWh`]);
  }
  billingRows.push(['Consumo Facturado (kWh)', `${data.kwh.toFixed(2)} kWh`]);
  if (data.exoneradoComite && (data.descuentoExoneracion ?? 0) > 0) {
    billingRows.push([
      `Exoneración Comité Directivo (${data.diasExonerados ?? 0} días)`,
      `- ${formatCurrency(data.descuentoExoneracion ?? 0)}`,
    ]);
  }
  billingRows.push(['Monto Total Facturado', formatCurrency(data.montoCalculado)]);
  billingRows.push(['Saldo Pendiente', formatCurrency(data.saldo)]);

  autoTable(doc, {
    startY: afterInfo + 6,
    head: [['Detalle de Lectura y Facturación', 'Valor']],
    body: billingRows,
    theme: 'grid',
    headStyles: { fillColor: [16, 185, 129], textColor: [15, 23, 42] },
    styles: { fontSize: 9.5, cellPadding: 2.8 },
    columnStyles: { 1: { halign: 'right', fontStyle: 'bold', cellWidth: 50 } },
  });

  const finalY = (doc as jsPDFType & { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 175;
  if (data.observacion) {
    doc.setFontSize(8.5);
    doc.setTextColor(71, 85, 105);
    doc.text(`Observación: ${safeText(data.observacion)}`, 14, finalY + 8, { maxWidth: pageWidth - 28 });
  }

  doc.save(`${data.reciboNo}_${data.codigoSuministro}.pdf`);
}

export interface FinancialReceiptPdfData {
  comprobante: string;
  fecha: string;
  tipo: 'INGRESO' | 'EGRESO';
  categoria: string;
  destinatario: string;
  codigoSuministro?: string;
  descripcion: string;
  metodoPago: string;
  montoTotal: number;
  montoMora?: number;
}

export async function generateFinancialReceiptPDF(data: FinancialReceiptPdfData): Promise<void> {
  const { jsPDF, autoTable } = await loadPdfLibs();
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();

  doc.setFillColor(11, 14, 20);
  doc.rect(0, 0, pageWidth, 32, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15);
  doc.text('MINIHIDRO PACCHA', 14, 13);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.text(`COMPROBANTE DE ${data.tipo} — CAJA COMUNAL`, 14, 21);

  doc.setFillColor(59, 130, 246);
  doc.roundedRect(pageWidth - 74, 7, 60, 18, 2, 2, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.text('COMPROBANTE N°', pageWidth - 70, 13);
  doc.setFontSize(10.5);
  doc.text(safeText(data.comprobante), pageWidth - 70, 20);

  const mora = Number(data.montoMora ?? 0);
  const capital = Number(Math.max(0, data.montoTotal - mora).toFixed(2));

  autoTable(doc, {
    startY: 40,
    head: [['Detalle del Movimiento', 'Información']],
    body: [
      ['Fecha / Hora (Lima)', formatLimaDateTime(data.fecha)],
      ['Tipo / Categoría', `${data.tipo} · ${safeText(data.categoria)}`],
      ['Titular / Destinatario', safeText(data.destinatario || '—')],
      ['Suministro', safeText(data.codigoSuministro || 'No aplica')],
      ['Método de Pago', safeText(data.metodoPago)],
      ['Descripción', safeText(data.descripcion)],
    ],
    theme: 'grid',
    headStyles: { fillColor: [30, 41, 59], textColor: [255, 255, 255] },
    styles: { fontSize: 9, cellPadding: 2.6 },
    columnStyles: { 0: { fontStyle: 'bold', cellWidth: 55 } },
  });

  const afterInfo = (doc as jsPDFType & { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 100;
  const rows: (string | number)[][] = [['Importe Principal', formatCurrency(capital)]];
  if (mora > 0) {
    rows.push(['Mora Aplicada (desglose separado)', formatCurrency(mora)]);
  }
  rows.push(['TOTAL REGISTRADO', formatCurrency(data.montoTotal)]);

  autoTable(doc, {
    startY: afterInfo + 6,
    head: [['Concepto', 'Importe']],
    body: rows,
    theme: 'grid',
    headStyles: { fillColor: [16, 185, 129], textColor: [15, 23, 42] },
    styles: { fontSize: 10, cellPadding: 3 },
    columnStyles: { 1: { halign: 'right', fontStyle: 'bold', cellWidth: 48 } },
  });

  doc.save(`Comprobante_${data.comprobante}.pdf`);
}

export interface SalaryPayslipPdfData {
  comprobante: string;
  trabajadorNombreCompleto: string;
  trabajadorDni: string;
  trabajadorCargo: string;
  mesPagado: string;
  fechaPago: string;
  monto: number;
  metodoPago?: string;
  observaciones?: string;
}

export async function generateSalaryPayslipPDF(data: SalaryPayslipPdfData): Promise<void> {
  const { jsPDF, autoTable } = await loadPdfLibs();
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();

  doc.setFillColor(11, 14, 20);
  doc.rect(0, 0, pageWidth, 34, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15);
  doc.text('MINIHIDRO PACCHA', 14, 13);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.text('BOLETA DE PAGO DE REMUNERACIONES', 14, 20);
  doc.text(`Período remunerado: ${formatLimaMonthLabel(data.mesPagado)}`, 14, 26);

  doc.setFillColor(59, 130, 246);
  doc.roundedRect(pageWidth - 74, 8, 60, 18, 2, 2, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.text('BOLETA / COMP. N°', pageWidth - 70, 14);
  doc.setFontSize(10.5);
  doc.text(safeText(data.comprobante), pageWidth - 70, 21);

  autoTable(doc, {
    startY: 42,
    head: [['Datos del Trabajador', 'Detalle']],
    body: [
      ['Nombres y Apellidos', safeText(data.trabajadorNombreCompleto)],
      ['DNI', safeText(data.trabajadorDni)],
      ['Cargo / Puesto', safeText(data.trabajadorCargo)],
      ['Mes Pagado', formatLimaMonthLabel(data.mesPagado)],
      ['Fecha de Pago (Lima)', formatLimaDateTime(data.fechaPago)],
      ['Método de Pago', safeText(data.metodoPago || 'EFECTIVO / CAJA')],
    ],
    theme: 'grid',
    headStyles: { fillColor: [30, 41, 59], textColor: [255, 255, 255] },
    styles: { fontSize: 9.5, cellPadding: 2.8 },
    columnStyles: { 0: { fontStyle: 'bold', cellWidth: 60 } },
  });

  const afterInfo = (doc as jsPDFType & { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 105;

  autoTable(doc, {
    startY: afterInfo + 6,
    head: [['Concepto Remunerativo', 'Importe']],
    body: [
      [`Remuneración Mensual (${formatLimaMonthLabel(data.mesPagado)})`, formatCurrency(data.monto)],
      ['NETO PAGADO', formatCurrency(data.monto)],
    ],
    theme: 'grid',
    headStyles: { fillColor: [16, 185, 129], textColor: [15, 23, 42] },
    styles: { fontSize: 10, cellPadding: 3 },
    columnStyles: { 1: { halign: 'right', fontStyle: 'bold', cellWidth: 48 } },
  });

  const finalY = (doc as jsPDFType & { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 150;
  if (data.observaciones) {
    doc.setFontSize(8.5);
    doc.setTextColor(71, 85, 105);
    doc.text(`Observaciones: ${safeText(data.observaciones)}`, 14, finalY + 8, {
      maxWidth: pageWidth - 28,
    });
  }

  doc.setDrawColor(148, 163, 184);
  doc.line(25, finalY + 38, 90, finalY + 38);
  doc.line(pageWidth - 90, finalY + 38, pageWidth - 25, finalY + 38);
  doc.setFontSize(8.5);
  doc.setTextColor(51, 65, 85);
  doc.text('Firma Tesorería / Administración', 33, finalY + 43);
  doc.text('Firma Recibí Conforme (Trabajador)', pageWidth - 85, finalY + 43);

  doc.save(`Boleta_${data.comprobante}_${data.trabajadorDni}_${data.mesPagado}.pdf`);
}

export interface MeetingMinutesPdfData {
  motivo: string;
  fecha: string;
  horaTermino?: string;
  lugar: string;
  invitados: string;
  estado: string;
  temas?: string;
  acta?: string;
  attendanceRows: { nombre: string; dniRuc: string; tipo: string; asistencia: string }[];
}

export async function generateMeetingMinutesPDF(data: MeetingMinutesPdfData): Promise<void> {
  const { jsPDF, autoTable } = await loadPdfLibs();
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();

  doc.setFillColor(11, 14, 20);
  doc.rect(0, 0, pageWidth, 30, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.text('MINIHIDRO PACCHA — ACTA DE ASAMBLEA COMUNAL', 14, 13);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.text(safeText(data.motivo), 14, 21);

  autoTable(doc, {
    startY: 36,
    head: [['Información General', 'Detalle']],
    body: [
      ['Fecha de Asamblea', safeText(data.fecha)],
      ['Hora de Término', safeText(data.horaTermino || 'En curso / No registrada')],
      ['Lugar', safeText(data.lugar)],
      ['Convocatoria', data.invitados === 'SOCIO' ? 'Solo Socios' : 'Todos los Titulares'],
      ['Estado', safeText(data.estado)],
      ['Temas / Agenda', safeText(data.temas || '—')],
    ],
    theme: 'grid',
    headStyles: { fillColor: [30, 41, 59], textColor: [255, 255, 255] },
    styles: { fontSize: 8.5, cellPadding: 2.3 },
    columnStyles: { 0: { fontStyle: 'bold', cellWidth: 45 } },
  });

  let nextY =
    ((doc as jsPDFType & { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 90) + 6;

  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.text('Desarrollo y Acuerdos del Acta', 14, nextY);
  nextY += 5;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  const actaLines = doc.splitTextToSize(
    safeText(data.acta || 'Sin texto de acta registrado.'),
    pageWidth - 28
  );
  doc.text(actaLines, 14, nextY);
  nextY += actaLines.length * 4.5 + 6;

  autoTable(doc, {
    startY: nextY,
    head: [['Titular / Asistente', 'DNI/RUC', 'Condición', 'Asistencia']],
    body: data.attendanceRows.map((r) => [
      safeText(r.nombre),
      safeText(r.dniRuc),
      safeText(r.tipo),
      safeText(r.asistencia),
    ]),
    theme: 'grid',
    headStyles: { fillColor: [30, 41, 59], textColor: [255, 255, 255] },
    styles: { fontSize: 8, cellPadding: 2 },
  });

  doc.save(`Acta_Asamblea_${data.fecha.slice(0, 10)}.pdf`);
}
