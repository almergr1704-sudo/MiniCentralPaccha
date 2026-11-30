import { formatLimaDateTime, formatLimaMonthLabel } from './timezone';

/**
 * Formats a Peruvian phone number for wa.me links.
 * Strips non-digits and prepends country code 51 if 9 digits starting with 9.
 */
export function formatPeruPhoneForWa(rawPhone?: string | null): string | null {
  if (!rawPhone) return null;
  const digits = rawPhone.replace(/\D/g, '');
  if (digits.length < 7) return null;
  if (digits.length === 9 && digits.startsWith('9')) {
    return `51${digits}`;
  }
  if (digits.startsWith('51') && digits.length >= 11) {
    return digits;
  }
  return digits;
}

export function buildWhatsAppUrl(phone: string | null | undefined, message: string): string {
  const formatted = formatPeruPhoneForWa(phone);
  const encoded = encodeURIComponent(message);
  return formatted ? `https://wa.me/${formatted}?text=${encoded}` : `https://wa.me/?text=${encoded}`;
}

export function buildReceiptNoticeMessage(params: {
  clienteNombre: string;
  codigoSuministro: string;
  reciboNo: string;
  mes: string;
  kwh: number;
  saldo: number;
}): string {
  return [
    `*MINIHIDRO PACCHA — AVISO DE RECIBO*`,
    `Estimado(a) *${params.clienteNombre}*,`,
    `Le informamos el detalle de su recibo eléctrico correspondiente a *${formatLimaMonthLabel(params.mes)}*:`,
    `• Suministro: *${params.codigoSuministro}*`,
    `• Recibo N°: *${params.reciboNo}*`,
    `• Consumo registrado: *${params.kwh.toFixed(2)} kWh*`,
    `• Saldo pendiente: *S/ ${params.saldo.toFixed(2)}*`,
    `Agradecemos realizar su pago puntualmente en oficina o tesorería comunal.`,
  ].join('\n');
}

export function buildPreCorteNoticeMessage(params: {
  clienteNombre: string;
  codigoSuministro: string;
  deudaTotal: number;
  fechaLimite: string;
  unpaidMonths?: string[];
}): string {
  const monthsLine =
    params.unpaidMonths && params.unpaidMonths.length > 0
      ? `• Períodos pendientes: *${params.unpaidMonths.join(', ')}*`
      : null;

  return [
    `*MINIHIDRO PACCHA — NOTIFICACIÓN DE PRE-CORTE*`,
    `Estimado(a) *${params.clienteNombre}*,`,
    `Su suministro *${params.codigoSuministro}* registra recibos vencidos en estado de *PRE-CORTE*:`,
    ...(monthsLine ? [monthsLine] : []),
    `• Deuda acumulada: *S/ ${params.deudaTotal.toFixed(2)}*`,
    `• Fecha límite de regularización: *${params.fechaLimite}*`,
    `De no regularizar antes de la fecha indicada, se procederá con el corte del servicio y se aplicará el costo de reconexión vigente.`,
  ].join('\n');
}

export function buildAssemblyNoticeMessage(params: {
  clienteNombre?: string;
  motivo: string;
  fecha: string;
  lugar: string;
  invitados: 'SOCIO' | 'TODOS';
  temas?: string;
  multaReunion?: number;
}): string {
  const greeting = params.clienteNombre ? `Estimado(a) *${params.clienteNombre}*,` : 'Estimados titulares,';
  return [
    `*MINIHIDRO PACCHA — CONVOCATORIA A ASAMBLEA COMUNAL*`,
    greeting,
    `Se convoca a *${params.invitados === 'SOCIO' ? 'Todos los Socios' : 'Todos los Socios y Usuarios'}* a la asamblea:`,
    `• Motivo: *${params.motivo}*`,
    `• Fecha y hora (Lima): *${formatLimaDateTime(params.fecha)}*`,
    `• Lugar: *${params.lugar}*`,
    ...(params.temas ? [`• Agenda: ${params.temas}`] : []),
    ...(params.multaReunion !== undefined
      ? [`Nota: La inasistencia injustificada genera una multa de S/ ${params.multaReunion.toFixed(2)}.`]
      : []),
    `Su puntual asistencia es muy importante para la comunidad.`,
  ].join('\n');
}
