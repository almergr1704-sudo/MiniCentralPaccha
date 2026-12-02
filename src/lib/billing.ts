import { GlobalSettings } from '../schemas';
import { z } from 'zod';
import { CommitteeSchema } from '../schemas';

export type CommitteeEntity = z.infer<typeof CommitteeSchema> & { id?: string };

export interface KwhCalculationResult {
  kwh: number;
  usedRollover: boolean;
  error?: string;
}

export const ROLLOVER_MISSING_MAX_ERROR =
  'La lectura es menor a la anterior. Registre la lectura máxima del medidor o use Cambio de medidor.';

export function calculateKwhConsumption(params: {
  lecturaAnterior: number;
  lecturaActual: number;
  reinicioMedidor?: boolean;
  lecturaMaxima?: number | null;
}): KwhCalculationResult {
  const { lecturaAnterior, lecturaActual, reinicioMedidor, lecturaMaxima } = params;

  if (lecturaActual >= lecturaAnterior) {
    return {
      kwh: Number((lecturaActual - lecturaAnterior).toFixed(2)),
      usedRollover: false,
    };
  }

  if (lecturaMaxima == null) {
    return {
      kwh: 0,
      usedRollover: false,
      error: ROLLOVER_MISSING_MAX_ERROR,
    };
  }

  if (reinicioMedidor && lecturaMaxima >= lecturaAnterior) {
    const kwh = lecturaMaxima - lecturaAnterior + lecturaActual;
    return {
      kwh: Number(Math.max(0, kwh).toFixed(2)),
      usedRollover: true,
    };
  }

  if (reinicioMedidor && lecturaMaxima < lecturaAnterior) {
    return {
      kwh: 0,
      usedRollover: false,
      error: 'La lectura máxima debe ser mayor o igual a la lectura anterior para calcular el reinicio.',
    };
  }

  return {
    kwh: 0,
    usedRollover: false,
  };
}

export function getDaysInMonth(ym: string): number {
  const [yStr, mStr] = ym.split('-');
  const year = Number(yStr);
  const month = Number(mStr);
  if (!year || !month || month < 1 || month > 12) return 30;
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export interface CommitteeExonerationProration {
  totalDaysInMonth: number;
  exoneratedDays: number;
  isExonerated: boolean;
  isProrated: boolean;
  committeePeriods: string[];
}

/**
 * Computes day-level committee exoneration for a supply code in YYYY-MM (America/Lima calendar dates).
 * Supports committee transitions mid-month by counting exact calendar days covered by any matching committee.
 */
export function calculateCommitteeExonerationDays(
  comites: CommitteeEntity[],
  codigoSuministro: string,
  mes: string
): CommitteeExonerationProration {
  const totalDaysInMonth = getDaysInMonth(mes);
  if (!comites.length || !codigoSuministro || !/^\d{4}-\d{2}$/.test(mes)) {
    return {
      totalDaysInMonth,
      exoneratedDays: 0,
      isExonerated: false,
      isProrated: false,
      committeePeriods: [],
    };
  }

  const normalizedSupply = codigoSuministro.trim().toUpperCase();
  const matchingComites = comites.filter((c) => {
    const members = [
      c.presidente,
      c.secretario,
      c.tesorero,
      c.fiscalizador,
      c.vocal,
    ].filter(Boolean);
    return members.some(
      (m) => m?.supplyCodeExonerado?.trim().toUpperCase() === normalizedSupply
    );
  });

  if (matchingComites.length === 0) {
    return {
      totalDaysInMonth,
      exoneratedDays: 0,
      isExonerated: false,
      isProrated: false,
      committeePeriods: [],
    };
  }

  let exoneratedDays = 0;
  const matchedPeriods = new Set<string>();

  for (let day = 1; day <= totalDaysInMonth; day++) {
    const dateStr = `${mes}-${String(day).padStart(2, '0')}`;
    const covering = matchingComites.find(
      (c) => dateStr >= c.fechaInicio && dateStr <= c.fechaFin
    );
    if (covering) {
      exoneratedDays += 1;
      matchedPeriods.add(covering.nombrePeriodo);
    }
  }

  return {
    totalDaysInMonth,
    exoneratedDays,
    isExonerated: exoneratedDays > 0,
    isProrated: exoneratedDays > 0 && exoneratedDays < totalDaysInMonth,
    committeePeriods: Array.from(matchedPeriods),
  };
}

export interface BillingCalculationResult {
  kwh: number;
  tarifaUnitaria: number;
  cargoEnergia: number;
  cargoMinimoAplicado: boolean;
  recargoTrifasico: number;
  subtotalBruto: number;
  exoneradoComite: boolean;
  diasExonerados: number;
  totalDiasMes: number;
  isProratedExoneration: boolean;
  descuentoExoneracion: number;
  montoFinal: number;
  committeePeriods: string[];
}

export function calculateMonthlyConsumptionBilling(params: {
  kwh: number;
  isSocio: boolean;
  faseSuministro: 'MONOFASICO' | 'TRIFASICO';
  codigoSuministro: string;
  mes: string;
  settings: GlobalSettings;
  comites: CommitteeEntity[];
}): BillingCalculationResult {
  const { kwh, isSocio, faseSuministro, codigoSuministro, mes, settings, comites } = params;

  const tarifaUnitaria = isSocio ? settings.costoSocio : settings.costoUsuario;
  const rawEnergyCharge = Number((kwh * tarifaUnitaria).toFixed(2));
  const cargoMinimoAplicado = rawEnergyCharge < settings.consumoMinimo;
  const cargoEnergia = cargoMinimoAplicado ? settings.consumoMinimo : rawEnergyCharge;
  const recargoTrifasico = faseSuministro === 'TRIFASICO' ? settings.costoTrifasico : 0;
  const subtotalBruto = Number((cargoEnergia + recargoTrifasico).toFixed(2));

  const proration = calculateCommitteeExonerationDays(comites, codigoSuministro, mes);

  let descuentoExoneracion = 0;
  if (proration.exoneratedDays > 0) {
    if (proration.exoneratedDays >= proration.totalDaysInMonth) {
      descuentoExoneracion = subtotalBruto;
    } else {
      descuentoExoneracion = Number(
        ((subtotalBruto * proration.exoneratedDays) / proration.totalDaysInMonth).toFixed(2)
      );
    }
  }

  const montoFinal = Number(Math.max(0, subtotalBruto - descuentoExoneracion).toFixed(2));

  return {
    kwh,
    tarifaUnitaria,
    cargoEnergia,
    cargoMinimoAplicado,
    recargoTrifasico,
    subtotalBruto,
    exoneradoComite: proration.isExonerated,
    diasExonerados: proration.exoneratedDays,
    totalDiasMes: proration.totalDaysInMonth,
    isProratedExoneration: proration.isProrated,
    descuentoExoneracion,
    montoFinal,
    committeePeriods: proration.committeePeriods,
  };
}

export interface UnjustifiedAbsenceFineSpec {
  fineDocId: string;
  clientId: string;
  clientName: string;
  codigoSuministro?: string;
  meetingId: string;
  monto: number;
  saldo: number;
  motivo: string;
  estadoPago: 'PENDIENTE' | 'PAGADA';
  estadoApelacion: 'NINGUNA';
}

export function buildUnjustifiedAbsenceFines(params: {
  meetingId: string;
  meetingMotivo: string;
  asistencia: Record<string, string>;
  multaReunion: number;
  existingFineClientIds?: Set<string>;
  getClientMeta: (clientId: string) => { name: string; codigoSuministro?: string } | undefined;
}): UnjustifiedAbsenceFineSpec[] {
  const existing = params.existingFineClientIds ?? new Set<string>();
  const fineAmount = Number(Math.max(0, params.multaReunion).toFixed(2));
  const motivo = `Falta injustificada — Asamblea: ${params.meetingMotivo}`.slice(0, 250);

  return Object.entries(params.asistencia)
    .filter(([clientId, status]) => status === 'FALTA_INJUSTIFICADA' && !existing.has(clientId))
    .map(([clientId]) => {
      const meta = params.getClientMeta(clientId);
      return {
        fineDocId: `${params.meetingId}_${clientId}`,
        clientId,
        clientName: meta?.name || 'Socio',
        ...(meta?.codigoSuministro ? { codigoSuministro: meta.codigoSuministro } : {}),
        meetingId: params.meetingId,
        monto: fineAmount,
        saldo: fineAmount,
        motivo,
        estadoPago: fineAmount === 0 ? 'PAGADA' : 'PENDIENTE',
        estadoApelacion: 'NINGUNA',
      };
    });
}

