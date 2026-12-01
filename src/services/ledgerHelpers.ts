import { DocumentSnapshot, doc, Transaction } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { getLimaDateString, getLimaIsoTimestamp } from '../lib/timezone';
import { KwhResumenSchema, ResumenSchema } from '../schemas';

/**
 * Checks whether a YYYY-MM month is closed inside a Firestore runTransaction.
 * Call BEFORE performing writes inside the transaction.
 */
export async function assertMonthOpenInTransaction(
  tx: Transaction,
  mes: string
): Promise<void> {
  const cierreSnap = await tx.get(doc(db, 'cierres', mes));
  if (cierreSnap.exists() && cierreSnap.data().estado === 'CERRADO') {
    throw new Error(
      `El mes ${mes} se encuentra CERRADO. No se pueden registrar, modificar ni anular movimientos en un período cerrado (solo el Administrador puede reabrirlo con motivo).`
    );
  }
}

export async function readResumenSnapInTransaction(
  tx: Transaction,
  mes: string
): Promise<DocumentSnapshot> {
  return tx.get(doc(db, 'resumenes', mes));
}

export async function readKwhResumenSnapInTransaction(
  tx: Transaction,
  mes: string
): Promise<DocumentSnapshot> {
  return tx.get(doc(db, 'kwhResumenes', mes));
}

export function writeKwhResumenDeltaInTransaction(
  tx: Transaction,
  params: {
    mes: string;
    existingSnap: DocumentSnapshot;
    kwhDelta: number;
    ultimaLecturaId: string;
    actorUid: string;
  }
): void {
  const ref = doc(db, 'kwhResumenes', params.mes);
  const existing = params.existingSnap.exists() ? params.existingSnap.data() : null;
  const nowLima = getLimaIsoTimestamp();
  const currentKwh = Number(existing?.totalKwh ?? 0);
  const nextKwh = Math.max(0, Number((currentKwh + params.kwhDelta).toFixed(2)));

  if (existing) {
    tx.update(ref, {
      totalKwh: nextKwh,
      ultimaLecturaId: params.ultimaLecturaId,
      generadoPorUid: params.actorUid,
      fechaGeneracion: nowLima,
    });
    return;
  }

  const parsed = KwhResumenSchema.parse({
    periodo: params.mes,
    totalKwh: nextKwh,
    ultimaLecturaId: params.ultimaLecturaId,
    generadoPorUid: params.actorUid,
    fechaGeneracion: nowLima,
  });
  tx.set(ref, parsed);
}

export function writeResumenDeltaInTransaction(
  tx: Transaction,
  params: {
    mes: string;
    existingSnap: DocumentSnapshot;
    ingresoDelta?: number;
    egresoDelta?: number;
    kwhDelta?: number;
    facturadoDelta?: number;
    categoria?: string;
    totalSocios?: number;
    totalUsuarios?: number;
    morosidadPendiente?: number;
    ultimaLecturaId?: string;
    omitFacturadoMes?: boolean;
    actorUid: string;
  }
): void {
  const ref = doc(db, 'resumenes', params.mes);
  const existing = params.existingSnap.exists() ? params.existingSnap.data() : null;
  const nowLima = getLimaIsoTimestamp();

  // OPERATOR isolation: only update totalKwh + ultimaLecturaId + audit stamps when existing doc exists;
  // never read-modify-write or touch facturadoMes or monetary fields.
  if (params.omitFacturadoMes && existing) {
    const currentKwh = Number(existing.totalKwh ?? 0);
    const nextKwh = Math.max(0, Number((currentKwh + (params.kwhDelta ?? 0)).toFixed(2)));
    tx.update(ref, {
      totalKwh: nextKwh,
      ...(params.ultimaLecturaId ? { ultimaLecturaId: params.ultimaLecturaId } : {}),
      generadoPorUid: params.actorUid,
      fechaGeneracion: nowLima,
    });
    return;
  }

  const currentIngresos = Number(existing?.totalRecaudado ?? 0);
  const currentEgresos = Number(existing?.totalEgresos ?? 0);
  const currentKwh = Number(existing?.totalKwh ?? 0);
  const currentSocios = Number(existing?.totalSocios ?? 0);
  const currentUsuarios = Number(existing?.totalUsuarios ?? 0);
  const currentFacturado = Number(existing?.facturadoMes ?? 0);

  const ingresosPorCategoria: Record<string, number> = {
    ...((existing?.ingresosPorCategoria as Record<string, number> | undefined) || {}),
  };
  const egresosPorCategoria: Record<string, number> = {
    ...((existing?.egresosPorCategoria as Record<string, number> | undefined) || {}),
  };

  if (params.categoria && params.ingresoDelta) {
    const prev = Number(ingresosPorCategoria[params.categoria] ?? 0);
    ingresosPorCategoria[params.categoria] = Math.max(
      0,
      Number((prev + params.ingresoDelta).toFixed(2))
    );
  }

  if (params.categoria && params.egresoDelta) {
    const prev = Number(egresosPorCategoria[params.categoria] ?? 0);
    egresosPorCategoria[params.categoria] = Math.max(
      0,
      Number((prev + params.egresoDelta).toFixed(2))
    );
  }

  const nextResumen = ResumenSchema.parse({
    periodo: params.mes,
    totalSocios:
      params.totalSocios !== undefined ? Math.max(0, Math.round(params.totalSocios)) : currentSocios,
    totalUsuarios:
      params.totalUsuarios !== undefined
        ? Math.max(0, Math.round(params.totalUsuarios))
        : currentUsuarios,
    totalKwh: Math.max(0, Number((currentKwh + (params.kwhDelta ?? 0)).toFixed(2))),
    totalRecaudado: Math.max(0, Number((currentIngresos + (params.ingresoDelta ?? 0)).toFixed(2))),
    totalEgresos: Math.max(0, Number((currentEgresos + (params.egresoDelta ?? 0)).toFixed(2))),
    ...(!params.omitFacturadoMes
      ? {
          facturadoMes: Math.max(
            0,
            Number((currentFacturado + (params.facturadoDelta ?? 0)).toFixed(2))
          ),
        }
      : {}),
    ...(params.morosidadPendiente !== undefined
      ? { morosidadPendiente: Math.max(0, Number(params.morosidadPendiente.toFixed(2))) }
      : existing?.morosidadPendiente !== undefined
        ? { morosidadPendiente: Number(existing.morosidadPendiente) }
        : {}),
    ...(params.ultimaLecturaId ? { ultimaLecturaId: params.ultimaLecturaId } : {}),
    ingresosPorCategoria,
    egresosPorCategoria,
    generadoPorUid: params.actorUid,
    fechaGeneracion: nowLima,
  });

  tx.set(ref, nextResumen);
}

/**
 * Computes optional late fee (mora) in America/Lima based on billing month + diasGracia.
 */
export function calculateLateFeeMora(params: {
  mes: string;
  baseAmount: number;
  diasGracia: number;
  porcentajeMora: number;
  referenceDateLima?: string;
}): {
  isOverdue: boolean;
  daysOverdue: number;
  dueDateStr: string;
  suggestedMora: number;
} {
  const [yStr, mStr] = params.mes.split('-');
  const year = Number(yStr);
  const month = Number(mStr);
  if (!year || !month || params.baseAmount <= 0 || params.porcentajeMora <= 0) {
    return { isOverdue: false, daysOverdue: 0, dueDateStr: params.mes, suggestedMora: 0 };
  }

  // Last day of billing month in UTC calendar (safe date-only math)
  const monthEndUtc = new Date(Date.UTC(year, month, 0));
  const dueUtc = new Date(monthEndUtc.getTime() + params.diasGracia * 86_400_000);
  const dueDateStr = `${dueUtc.getUTCFullYear()}-${String(dueUtc.getUTCMonth() + 1).padStart(2, '0')}-${String(dueUtc.getUTCDate()).padStart(2, '0')}`;

  const refDate = params.referenceDateLima || getLimaDateString();
  if (refDate <= dueDateStr) {
    return { isOverdue: false, daysOverdue: 0, dueDateStr, suggestedMora: 0 };
  }

  const refUtc = new Date(`${refDate}T00:00:00Z`);
  const daysOverdue = Math.max(1, Math.round((refUtc.getTime() - dueUtc.getTime()) / 86_400_000));
  const suggestedMora = Number(((params.baseAmount * params.porcentajeMora) / 100).toFixed(2));

  return { isOverdue: true, daysOverdue, dueDateStr, suggestedMora };
}
