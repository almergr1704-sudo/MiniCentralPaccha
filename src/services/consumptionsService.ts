import {
  collection,
  doc,
  getDocs,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  where,
  writeBatch,
  Unsubscribe,
} from 'firebase/firestore';
import { getDownloadURL, ref, uploadBytes } from 'firebase/storage';
import { db, handleFirestoreError, OperationType, storage } from '../lib/firebase';
import {
  calculateKwhConsumption,
  calculateMonthlyConsumptionBilling,
  CommitteeEntity,
  ROLLOVER_MISSING_MAX_ERROR,
} from '../lib/billing';
import {
  PendingOfflineReading,
  removePendingReading,
  savePendingReading,
} from '../lib/offlineQueue';
import { getLimaIsoTimestamp, getLimaMonthString } from '../lib/timezone';
import {
  ConsumptionInput,
  ConsumptionSchema,
  GlobalSettings,
  TransactionSchema,
  YYYY_MM_REGEX,
} from '../schemas';
import {
  getLatestAuditHash,
  prepareAuditLogPayload,
  writePreparedAuditInBatch,
  writePreparedAuditInTransaction,
} from './auditService';
import { allocateCounterInTransaction } from './counterService';
import { ActorInfo, SupplyInfoRecord } from './clientsService';
import {
  assertMonthOpenInTransaction,
  readKwhResumenSnapInTransaction,
  readResumenSnapInTransaction,
  writeKwhResumenDeltaInTransaction,
  writeResumenDeltaInTransaction,
} from './ledgerHelpers';

export type ConsumptionRecord = ConsumptionInput & {
  id: string;
  hasPendingWrites?: boolean;
};

export function subscribeConsumptions(
  onData: (items: ConsumptionRecord[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const q = query(collection(db, 'consumptions'), orderBy('mes', 'desc'));
  return onSnapshot(
    q,
    { includeMetadataChanges: true },
    (snap) => {
      const items: ConsumptionRecord[] = snap.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<ConsumptionRecord, 'id'>),
        hasPendingWrites: d.metadata.hasPendingWrites,
      }));
      onData(items);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, 'consumptions');
      } catch (wrapped) {
        onError?.(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    }
  );
}

export function getLatestSupplyReading(
  consumptions: ConsumptionRecord[],
  codigoSuministro: string,
  beforeMes?: string
): ConsumptionRecord | null {
  const filtered = consumptions.filter(
    (c) =>
      c.codigoSuministro === codigoSuministro &&
      c.estadoPago !== 'ANULADO' &&
      (!beforeMes || c.mes < beforeMes)
  );
  if (filtered.length === 0) return null;
  filtered.sort((a, b) => b.mes.localeCompare(a.mes));
  return filtered[0];
}

export function hasSubsequentReading(
  consumptions: ConsumptionRecord[],
  codigoSuministro: string,
  mes: string
): boolean {
  return consumptions.some(
    (c) =>
      c.codigoSuministro === codigoSuministro &&
      c.estadoPago !== 'ANULADO' &&
      c.mes > mes
  );
}

export interface RegisterReadingInput {
  clientId: string;
  clientName: string;
  codigoSuministro: string;
  medidorId?: string | null;
  mes: string;
  lecturaAnterior: number;
  lecturaActual: number;
  reinicioMedidor: boolean;
  lecturaMaxima?: number | null;
  isSocio: boolean;
  faseSuministro: 'MONOFASICO' | 'TRIFASICO';
  settings: GlobalSettings;
  comites: CommitteeEntity[];
  observacion?: string;
  esRetroactiva?: boolean;
  motivoRetroactiva?: string;
  photoBlob?: Blob | null;
  photoName?: string;
}

export async function uploadEvidencePhoto(
  mes: string,
  codigoSuministro: string,
  blob: Blob
): Promise<{ evidenciaUrl: string; evidenciaPath: string }> {
  if (blob.size > 1024 * 1024) {
    throw new Error('La fotografía comprimida supera el límite de 1 MB permitido por Storage.');
  }
  const evidenciaPath = `evidencias/${mes}/${codigoSuministro}.jpg`;
  const storageRef = ref(storage, evidenciaPath);
  await uploadBytes(storageRef, blob, { contentType: 'image/jpeg' });
  const evidenciaUrl = await getDownloadURL(storageRef);
  return { evidenciaUrl, evidenciaPath };
}

export async function registerConsumptionOnline(
  input: RegisterReadingInput,
  actor: ActorInfo
): Promise<{ consumptionId: string; reciboNo: string; montoCalculado: number }> {
  if (!input.medidorId) {
    throw new Error('Este suministro no tiene medidor asignado. Asigne un medidor antes de registrar lecturas.');
  }
  const nowLima = getLimaIsoTimestamp();
  const kwhCalc = calculateKwhConsumption({
    lecturaAnterior: input.lecturaAnterior,
    lecturaActual: input.lecturaActual,
    reinicioMedidor: input.reinicioMedidor,
    lecturaMaxima: input.lecturaMaxima,
  });

  if (kwhCalc.error) {
    throw new Error(kwhCalc.error);
  }

  if (input.lecturaActual < input.lecturaAnterior && !input.reinicioMedidor) {
    throw new Error(
      'La lectura actual es menor a la anterior. Active "Reinicio de medidor a cero" si dio la vuelta completa.'
    );
  }

  if (input.esRetroactiva && actor.role !== 'ADMIN') {
    throw new Error('Solo el Administrador puede registrar lecturas retroactivas.');
  }
  if (input.esRetroactiva && (!input.motivoRetroactiva || input.motivoRetroactiva.trim().length < 5)) {
    throw new Error('Debe indicar un motivo auditado para la lectura retroactiva.');
  }

  const billing = calculateMonthlyConsumptionBilling({
    kwh: kwhCalc.kwh,
    isSocio: input.isSocio,
    faseSuministro: input.faseSuministro,
    codigoSuministro: input.codigoSuministro,
    mes: input.mes,
    settings: input.settings,
    comites: input.comites,
  });

  // Check if any non-ANULADO reading exists for (codigoSuministro, mes) or if base doc was ANULADO
  const existingMonthSnap = await getDocs(
    query(
      collection(db, 'consumptions'),
      where('codigoSuministro', '==', input.codigoSuministro),
      where('mes', '==', input.mes)
    )
  );
  const activeExisting = existingMonthSnap.docs.find(
    (d) => d.data().estadoPago !== 'ANULADO'
  );
  if (activeExisting) {
    throw new Error(
      `CONFLICTO: Ya existe una lectura activa (${activeExisting.data().reciboNo}) para el suministro ${input.codigoSuministro} en ${input.mes}.`
    );
  }

  const targetDocId = existingMonthSnap.empty
    ? `${input.codigoSuministro}_${input.mes}`
    : `${input.codigoSuministro}_${input.mes}_v${existingMonthSnap.size + 1}`;

  let evidence: { evidenciaUrl?: string; evidenciaPath?: string } = {};
  if (input.photoBlob) {
    evidence = await uploadEvidencePhoto(input.mes, input.codigoSuministro, input.photoBlob);
  }

  const prevHash = await getLatestAuditHash();
  const [mesYear] = input.mes.split('-');
  const counterAnio = Number(mesYear) || undefined;

  try {
    return await runTransaction(db, async (tx) => {
      const targetRef = doc(db, 'consumptions', targetDocId);
      const canReadCierres = actor.role === 'ADMIN' || actor.role === 'TESORERO';
      const canWriteResumen = actor.role !== 'OPERATOR';
      const [concurrentSnap, kwhResumenSnap, resumenSnap] = await Promise.all([
        tx.get(targetRef),
        readKwhResumenSnapInTransaction(tx, input.mes),
        canWriteResumen ? readResumenSnapInTransaction(tx, input.mes) : Promise.resolve(null),
        canReadCierres ? assertMonthOpenInTransaction(tx, input.mes) : Promise.resolve(),
      ]);
      if (concurrentSnap.exists() && concurrentSnap.data().estadoPago !== 'ANULADO') {
        throw new Error(
          `CONFLICTO: Otro usuario acaba de registrar la lectura de ${input.codigoSuministro} para ${input.mes} (${concurrentSnap.data().reciboNo}).`
        );
      }

      const recCounter = await allocateCounterInTransaction(tx, 'REC', {
        anio: counterAnio,
        month: input.mes,
      });

      const auditPayload = await prepareAuditLogPayload(
        {
          uid: actor.uid,
          rol: actor.role,
          usuarioEmail: actor.email,
          accion: 'CREAR',
          modulo: 'CONSUMOS',
          documentoAfectado: `consumptions/${targetDocId}`,
          valoresAntes: null,
          valoresDespues: {
            codigoSuministro: input.codigoSuministro,
            mes: input.mes,
            kwh: billing.kwh,
            montoCalculado: billing.montoFinal,
            esRetroactiva: Boolean(input.esRetroactiva),
            motivoRetroactiva: input.motivoRetroactiva || null,
            reciboNo: recCounter.formattedCode,
          },
        },
        prevHash
      );

      const parsed = ConsumptionSchema.parse({
        clientId: input.clientId,
        codigoSuministro: input.codigoSuministro,
        ...(input.medidorId ? { medidorId: input.medidorId } : {}),
        mes: input.mes,
        fechaLectura: nowLima,
        lecturaAnterior: Number(input.lecturaAnterior),
        lecturaActual: Number(input.lecturaActual),
        ...(input.reinicioMedidor && input.lecturaMaxima != null
          ? {
              reinicioMedidor: true,
              lecturaMaximaUtilizada: Number(input.lecturaMaxima),
            }
          : {}),
        kwh: billing.kwh,
        montoCalculado: billing.montoFinal,
        saldo: billing.montoFinal,
        estadoPago: billing.montoFinal === 0 ? 'PAGADO' : 'PENDIENTE',
        reciboNo: recCounter.formattedCode,
        ...(evidence.evidenciaUrl ? { evidenciaUrl: evidence.evidenciaUrl } : {}),
        ...(evidence.evidenciaPath ? { evidenciaPath: evidence.evidenciaPath } : {}),
        ...(input.observacion?.trim() ? { observacion: input.observacion.trim() } : {}),
        ...(input.esRetroactiva
          ? {
              esRetroactiva: true,
              motivoRetroactiva: input.motivoRetroactiva?.trim(),
            }
          : {}),
        ...(billing.exoneradoComite
          ? {
              exoneradoComite: true,
              diasExonerados: billing.diasExonerados,
              descuentoExoneracion: billing.descuentoExoneracion,
            }
          : {}),
        createdByUid: actor.uid,
      });

      tx.set(targetRef, parsed);
      writeKwhResumenDeltaInTransaction(tx, {
        mes: input.mes,
        existingSnap: kwhResumenSnap,
        kwhDelta: billing.kwh,
        ultimaLecturaId: targetDocId,
        actorUid: actor.uid,
      });
      if (canWriteResumen && resumenSnap) {
        writeResumenDeltaInTransaction(tx, {
          mes: input.mes,
          existingSnap: resumenSnap,
          kwhDelta: billing.kwh,
          facturadoDelta: billing.montoFinal,
          ultimaLecturaId: targetDocId,
          actorUid: actor.uid,
        });
      }
      writePreparedAuditInTransaction(tx, auditPayload);

      return {
        consumptionId: targetDocId,
        reciboNo: recCounter.formattedCode,
        montoCalculado: billing.montoFinal,
      };
    });
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message.includes('CONFLICTO:') || error.message.includes('CERRADO'))
    ) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, `consumptions/${targetDocId}`);
  }
}

export async function registerReadingSmart(
  input: RegisterReadingInput,
  actor: ActorInfo
): Promise<{
  mode: 'ONLINE' | 'OFFLINE_QUEUED';
  reciboNo?: string;
  montoCalculado: number;
}> {
  if (!input.medidorId) {
    throw new Error('Este suministro no tiene medidor asignado. Asigne un medidor antes de registrar lecturas.');
  }
  const kwhCalc = calculateKwhConsumption({
    lecturaAnterior: input.lecturaAnterior,
    lecturaActual: input.lecturaActual,
    reinicioMedidor: input.reinicioMedidor,
    lecturaMaxima: input.lecturaMaxima,
  });

  if (kwhCalc.error) {
    throw new Error(kwhCalc.error);
  }
  if (input.lecturaActual < input.lecturaAnterior && !input.reinicioMedidor) {
    throw new Error(
      'La lectura actual es menor a la anterior. Active "Reinicio de medidor a cero" si dio la vuelta completa.'
    );
  }

  const billing = calculateMonthlyConsumptionBilling({
    kwh: kwhCalc.kwh,
    isSocio: input.isSocio,
    faseSuministro: input.faseSuministro,
    codigoSuministro: input.codigoSuministro,
    mes: input.mes,
    settings: input.settings,
    comites: input.comites,
  });

  if (!navigator.onLine) {
    const queueId = `${input.codigoSuministro}_${input.mes}`;
    await savePendingReading({
      id: queueId,
      codigoSuministro: input.codigoSuministro,
      clientId: input.clientId,
      clientName: input.clientName,
      medidorId: input.medidorId ?? undefined,
      mes: input.mes,
      fechaLectura: getLimaIsoTimestamp(),
      lecturaAnterior: input.lecturaAnterior,
      lecturaActual: input.lecturaActual,
      reinicioMedidor: input.reinicioMedidor,
      lecturaMaximaUtilizada: input.lecturaMaxima ?? undefined,
      kwh: billing.kwh,
      montoCalculado: billing.montoFinal,
      exoneradoComite: billing.exoneradoComite,
      diasExonerados: billing.diasExonerados,
      descuentoExoneracion: billing.descuentoExoneracion,
      observacion: input.observacion,
      esRetroactiva: input.esRetroactiva,
      motivoRetroactiva: input.motivoRetroactiva,
      createdByUid: actor.uid,
      createdAtLima: getLimaIsoTimestamp(),
      photoBlob: input.photoBlob || null,
      photoName: input.photoName,
      status: 'PENDING',
    });

    return {
      mode: 'OFFLINE_QUEUED',
      montoCalculado: billing.montoFinal,
    };
  }

  const res = await registerConsumptionOnline(input, actor);
  return {
    mode: 'ONLINE',
    reciboNo: res.reciboNo,
    montoCalculado: res.montoCalculado,
  };
}

export async function syncPendingOfflineReadings(
  items: PendingOfflineReading[],
  suppliesByCode: Map<string, SupplyInfoRecord>,
  settings: GlobalSettings,
  comites: CommitteeEntity[],
  actor: ActorInfo
): Promise<{ synced: number; conflicts: number; errors: number }> {
  let synced = 0;
  let conflicts = 0;
  let errors = 0;

  for (const item of items) {
    if (item.status === 'CONFLICT') continue;
    const supply = suppliesByCode.get(item.codigoSuministro);
    if (!supply) {
      await savePendingReading({
        ...item,
        status: 'ERROR',
        errorMessage: `Suministro ${item.codigoSuministro} no encontrado.`,
      });
      errors += 1;
      continue;
    }

    await savePendingReading({ ...item, status: 'SYNCING', errorMessage: undefined });

    try {
      await registerConsumptionOnline(
        {
          clientId: supply.titularActualId || item.clientId,
          clientName: item.clientName,
          codigoSuministro: item.codigoSuministro,
          medidorId: supply.medidorActualId || item.medidorId,
          mes: item.mes,
          lecturaAnterior: item.lecturaAnterior,
          lecturaActual: item.lecturaActual,
          reinicioMedidor: item.reinicioMedidor,
          lecturaMaxima: item.lecturaMaximaUtilizada,
          isSocio: supply.isSocio,
          faseSuministro: supply.faseSuministro,
          settings,
          comites,
          observacion: item.observacion,
          esRetroactiva: item.esRetroactiva,
          motivoRetroactiva: item.motivoRetroactiva,
          photoBlob: item.photoBlob,
          photoName: item.photoName,
        },
        actor
      );
      await removePendingReading(item.id);
      synced += 1;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Error al sincronizar lectura.';
      const isConflict = msg.includes('CONFLICTO:');
      await savePendingReading({
        ...item,
        status: isConflict ? 'CONFLICT' : 'ERROR',
        errorMessage: msg,
      });
      if (isConflict) conflicts += 1;
      else errors += 1;
    }
  }

  return { synced, conflicts, errors };
}

/**
 * Edit reading (allowed ONLY when no subsequent month reading exists and estadoPago === 'PENDIENTE')
 */
export async function editConsumptionReading(params: {
  consumption: ConsumptionRecord;
  allConsumptions: ConsumptionRecord[];
  supply: SupplyInfoRecord;
  newLecturaActual: number;
  reinicioMedidor: boolean;
  lecturaMaxima?: number | null;
  motivoEdicion: string;
  observacion?: string;
  settings: GlobalSettings;
  comites: CommitteeEntity[];
  actor: ActorInfo;
}): Promise<void> {
  if (hasSubsequentReading(params.allConsumptions, params.consumption.codigoSuministro, params.consumption.mes)) {
    throw new Error(
      `No se puede editar la lectura de ${params.consumption.mes} porque ya existe una lectura registrada en un mes posterior.`
    );
  }
  if (params.consumption.estadoPago !== 'PENDIENTE') {
    throw new Error('Solo se pueden editar lecturas con estado PENDIENTE de pago.');
  }
  if (params.motivoEdicion.trim().length < 5) {
    throw new Error('Debe ingresar un motivo de edición de al menos 5 caracteres.');
  }

  const kwhCalc = calculateKwhConsumption({
    lecturaAnterior: params.consumption.lecturaAnterior,
    lecturaActual: params.newLecturaActual,
    reinicioMedidor: params.reinicioMedidor,
    lecturaMaxima: params.lecturaMaxima,
  });
  if (kwhCalc.error) {
    throw new Error(kwhCalc.error);
  }
  if (params.newLecturaActual < params.consumption.lecturaAnterior && !params.reinicioMedidor) {
    throw new Error('La lectura actual no puede ser menor a la anterior sin reinicio de medidor.');
  }

  const billing = calculateMonthlyConsumptionBilling({
    kwh: kwhCalc.kwh,
    isSocio: params.supply.isSocio,
    faseSuministro: params.supply.faseSuministro,
    codigoSuministro: params.consumption.codigoSuministro,
    mes: params.consumption.mes,
    settings: params.settings,
    comites: params.comites,
  });

  const nowLima = getLimaIsoTimestamp();
  const prevHash = await getLatestAuditHash();
  const auditPayload = await prepareAuditLogPayload(
    {
      uid: params.actor.uid,
      rol: params.actor.role,
      usuarioEmail: params.actor.email,
      accion: 'ACTUALIZAR',
      modulo: 'CONSUMOS',
      documentoAfectado: `consumptions/${params.consumption.id}`,
      valoresAntes: {
        lecturaActual: params.consumption.lecturaActual,
        kwh: params.consumption.kwh,
        montoCalculado: params.consumption.montoCalculado,
      },
      valoresDespues: {
        lecturaActual: params.newLecturaActual,
        kwh: billing.kwh,
        montoCalculado: billing.montoFinal,
        motivoEdicion: params.motivoEdicion.trim(),
      },
    },
    prevHash
  );

  try {
    await runTransaction(db, async (tx) => {
      const refDoc = doc(db, 'consumptions', params.consumption.id);
      const canReadCierres = params.actor.role === 'ADMIN' || params.actor.role === 'TESORERO';
      const canWriteResumen = params.actor.role !== 'OPERATOR';
      const [snap, kwhResumenSnap, resumenSnap] = await Promise.all([
        tx.get(refDoc),
        readKwhResumenSnapInTransaction(tx, params.consumption.mes),
        canWriteResumen
          ? readResumenSnapInTransaction(tx, params.consumption.mes)
          : Promise.resolve(null),
        canReadCierres ? assertMonthOpenInTransaction(tx, params.consumption.mes) : Promise.resolve(),
      ]);
      if (!snap.exists()) throw new Error('Lectura no encontrada.');
      const current = snap.data() as ConsumptionInput;
      if (current.estadoPago !== 'PENDIENTE') {
        throw new Error('La lectura dejó de estar PENDIENTE y no puede modificarse.');
      }

      const kwhDelta = Number((billing.kwh - Number(current.kwh ?? 0)).toFixed(2));
      const facturadoDelta = Number((billing.montoFinal - Number(current.montoCalculado ?? 0)).toFixed(2));

      tx.update(refDoc, {
        lecturaActual: Number(params.newLecturaActual),
        reinicioMedidor: Boolean(params.reinicioMedidor),
        ...(params.reinicioMedidor && params.lecturaMaxima != null
          ? { lecturaMaximaUtilizada: Number(params.lecturaMaxima) }
          : { lecturaMaximaUtilizada: null }),
        kwh: billing.kwh,
        montoCalculado: billing.montoFinal,
        saldo: billing.montoFinal,
        observacion: params.observacion?.trim() ?? current.observacion ?? '',
        motivoEdicion: params.motivoEdicion.trim(),
        editedByUid: params.actor.uid,
        editedAt: nowLima,
        exoneradoComite: billing.exoneradoComite,
        diasExonerados: billing.diasExonerados,
        descuentoExoneracion: billing.descuentoExoneracion,
      });

      writeKwhResumenDeltaInTransaction(tx, {
        mes: params.consumption.mes,
        existingSnap: kwhResumenSnap,
        kwhDelta,
        ultimaLecturaId: params.consumption.id,
        actorUid: params.actor.uid,
      });

      if (canWriteResumen && resumenSnap) {
        writeResumenDeltaInTransaction(tx, {
          mes: params.consumption.mes,
          existingSnap: resumenSnap,
          kwhDelta,
          facturadoDelta,
          ultimaLecturaId: params.consumption.id,
          actorUid: params.actor.uid,
        });
      }

      writePreparedAuditInTransaction(tx, auditPayload);
    });
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message.includes('No se puede') ||
        error.message.includes('PENDIENTE') ||
        error.message.includes('no encontrada') ||
        error.message.includes('CERRADO'))
    ) {
      throw error;
    }
    handleFirestoreError(error, OperationType.UPDATE, `consumptions/${params.consumption.id}`);
  }
}

/**
 * Annul reading (never deleted; sets estadoPago = 'ANULADO' and logs reason)
 */
export async function annulConsumptionReading(params: {
  consumption: ConsumptionRecord;
  motivoAnulacion: string;
  actor: ActorInfo;
}): Promise<void> {
  if (params.motivoAnulacion.trim().length < 5) {
    throw new Error('Debe ingresar un motivo de anulación obligatorio (mínimo 5 caracteres).');
  }
  if (params.consumption.estadoPago === 'ANULADO') {
    throw new Error('Este recibo ya se encuentra anulado.');
  }
  if (params.consumption.estadoPago !== 'PENDIENTE') {
    throw new Error(
      `Solo se pueden anular recibos en estado PENDIENTE. Si tiene pagos (${params.consumption.estadoPago}), anule primero el cobro en Finanzas para revertir la caja.`
    );
  }

  const prevHash = await getLatestAuditHash();
  const auditPayload = await prepareAuditLogPayload(
    {
      uid: params.actor.uid,
      rol: params.actor.role,
      usuarioEmail: params.actor.email,
      accion: 'ANULAR',
      modulo: 'CONSUMOS',
      documentoAfectado: `consumptions/${params.consumption.id}`,
      valoresAntes: {
        estadoPago: params.consumption.estadoPago,
        saldo: params.consumption.saldo,
        reciboNo: params.consumption.reciboNo,
      },
      valoresDespues: {
        estadoPago: 'ANULADO',
        saldo: 0,
        motivoAnulacion: params.motivoAnulacion.trim(),
      },
    },
    prevHash
  );

  try {
    await runTransaction(db, async (tx) => {
      const refDoc = doc(db, 'consumptions', params.consumption.id);
      const [snap, kwhResumenSnap, resumenSnap] = await Promise.all([
        tx.get(refDoc),
        readKwhResumenSnapInTransaction(tx, params.consumption.mes),
        readResumenSnapInTransaction(tx, params.consumption.mes),
        assertMonthOpenInTransaction(tx, params.consumption.mes),
      ]);
      if (!snap.exists()) throw new Error('Registro no encontrado.');
      const current = snap.data() as ConsumptionInput;
      if (current.estadoPago === 'ANULADO') {
        throw new Error('Este recibo ya se encuentra anulado.');
      }
      if (current.estadoPago !== 'PENDIENTE') {
        throw new Error(
          `Solo se pueden anular recibos en estado PENDIENTE. Si tiene pagos (${current.estadoPago}), anule primero el cobro en Finanzas para revertir la caja.`
        );
      }
      tx.update(refDoc, {
        estadoPago: 'ANULADO',
        saldo: 0,
        motivoAnulacion: params.motivoAnulacion.trim(),
      });
      if (kwhResumenSnap.exists()) {
        writeKwhResumenDeltaInTransaction(tx, {
          mes: current.mes,
          existingSnap: kwhResumenSnap,
          kwhDelta: -Number(current.kwh ?? 0),
          ultimaLecturaId: params.consumption.id,
          actorUid: params.actor.uid,
        });
      }
      writeResumenDeltaInTransaction(tx, {
        mes: current.mes,
        existingSnap: resumenSnap,
        kwhDelta: -Number(current.kwh ?? 0),
        facturadoDelta: -Number(current.montoCalculado ?? 0),
        actorUid: params.actor.uid,
      });
      writePreparedAuditInTransaction(tx, auditPayload);
    });
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message.includes('CERRADO') ||
        error.message.includes('no encontrado') ||
        error.message.includes('anulado') ||
        error.message.includes('Solo se pueden'))
    ) {
      throw error;
    }
    handleFirestoreError(error, OperationType.UPDATE, `consumptions/${params.consumption.id}`);
  }
}

/**
 * Cobranza: Collect partial or full payment for a consumption receipt atomically
 */
export async function collectConsumptionPayment(params: {
  consumption: ConsumptionRecord;
  clienteNombre: string;
  montoAbono: number;
  metodoPago: 'EFECTIVO' | 'TRANSFERENCIA' | 'TARJETA';
  observacion?: string;
  actor: ActorInfo;
}): Promise<{ comprobantePago: string; nuevoSaldo: number; nuevoEstado: 'PARCIAL' | 'PAGADO' }> {
  const abono = Number(params.montoAbono.toFixed(2));
  if (abono <= 0) {
    throw new Error('El monto a cobrar debe ser mayor a cero.');
  }

  const nowLima = getLimaIsoTimestamp();
  const prevHash = await getLatestAuditHash();
  const cashMonth = getLimaMonthString();
  try {
    return await runTransaction(db, async (tx) => {
      const refDoc = doc(db, 'consumptions', params.consumption.id);
      await assertMonthOpenInTransaction(tx, cashMonth);
      const [snap, resumenSnap] = await Promise.all([
        tx.get(refDoc),
        readResumenSnapInTransaction(tx, cashMonth),
      ]);
      if (!snap.exists()) throw new Error('Recibo no encontrado.');
      const current = snap.data() as ConsumptionInput;

      if (current.estadoPago === 'ANULADO' || current.estadoPago === 'PAGADO') {
        throw new Error(`El recibo ${current.reciboNo} ya está ${current.estadoPago}.`);
      }
      if (abono > Number(current.saldo) + 0.001) {
        throw new Error(
          `El monto (S/ ${abono.toFixed(2)}) excede el saldo pendiente (S/ ${Number(current.saldo).toFixed(2)}).`
        );
      }

      const nuevoSaldo = Number(Math.max(0, Number(current.saldo) - abono).toFixed(2));
      const nuevoEstado: 'PARCIAL' | 'PAGADO' = nuevoSaldo === 0 ? 'PAGADO' : 'PARCIAL';

      const trCounter = await allocateCounterInTransaction(tx, 'TR');
      const comprobantePago = trCounter.formattedCode;

      const auditPayload = await prepareAuditLogPayload(
        {
          uid: params.actor.uid,
          rol: params.actor.role,
          usuarioEmail: params.actor.email,
          accion: 'ACTUALIZAR',
          modulo: 'FINANZAS',
          documentoAfectado: `consumptions/${params.consumption.id}`,
          valoresAntes: {
            estadoPago: current.estadoPago,
            saldo: current.saldo,
            reciboNo: current.reciboNo,
          },
          valoresDespues: {
            abono,
            metodoPago: params.metodoPago,
            comprobantePago,
            nuevoSaldo,
            nuevoEstado,
          },
        },
        prevHash
      );

      tx.update(refDoc, {
        saldo: nuevoSaldo,
        estadoPago: nuevoEstado,
        fechaPago: nowLima,
        comprobantePago,
        metodoPago: params.metodoPago,
        ...(params.observacion?.trim() ? { observacion: params.observacion.trim() } : {}),
      });

      const txRef = doc(collection(db, 'transactions'));
      const parsedTx = TransactionSchema.parse({
        tipo: 'INGRESO',
        categoria: 'CONSUMO',
        monto: abono,
        fecha: nowLima,
        mes: cashMonth,
        descripcion: `Cobro ${nuevoEstado === 'PAGADO' ? 'total' : 'parcial'} recibo ${current.reciboNo} (${current.codigoSuministro} · ${current.mes})`,
        destinatario: params.clienteNombre,
        clientId: current.clientId,
        codigoSuministro: current.codigoSuministro,
        consumptionId: params.consumption.id,
        comprobante: comprobantePago,
        metodoPago: params.metodoPago,
        conciliado: false,
        estado: 'VIGENTE',
        createdByUid: params.actor.uid,
      });
      tx.set(txRef, parsedTx);

      writeResumenDeltaInTransaction(tx, {
        mes: cashMonth,
        existingSnap: resumenSnap,
        ingresoDelta: abono,
        categoria: 'CONSUMO',
        actorUid: params.actor.uid,
      });

      writePreparedAuditInTransaction(tx, auditPayload);

      return { comprobantePago, nuevoSaldo, nuevoEstado };
    });
  } catch (error) {
    if (error instanceof Error && (error.message.includes('excede') || error.message.includes('ya está') || error.message.includes('CERRADO'))) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, `consumptions/${params.consumption.id}`);
  }
}

/**
 * Bulk Excel Import Validation & Batch Commit for Consumptions
 */
export interface ParsedConsumptionImportRow {
  rowNumber: number;
  codigoSuministro: string;
  mes: string;
  lecturaAnterior: number;
  lecturaActual: number;
  reinicioMedidor: boolean;
  lecturaMaxima?: number | null;
  observacion?: string;
}

export interface ConsumptionImportValidation {
  rowNumber: number;
  supply: string;
  mes: string;
  valid: boolean;
  error?: string;
  parsed?: ParsedConsumptionImportRow;
}

function normalizeConsumptionHeader(header: string): string {
  return header
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

export function validateConsumptionImportRows(params: {
  rawRows: Record<string, unknown>[];
  suppliesByCode: Map<string, SupplyInfoRecord>;
  existingConsumptions: ConsumptionRecord[];
  actorRole: ActorInfo['role'];
}): ConsumptionImportValidation[] {
  const activeKeySet = new Set(
    params.existingConsumptions
      .filter((c) => c.estadoPago !== 'ANULADO')
      .map((c) => `${c.codigoSuministro}_${c.mes}`)
  );
  const seenKeys = new Set<string>();
  const currentMonth = getLimaMonthString();

  return params.rawRows.map((raw, idx) => {
    const rowNumber = idx + 2;
    const normalizedEntries = Object.entries(raw).map(([k, v]) => [
      normalizeConsumptionHeader(k),
      v,
    ] as const);
    const getCol = (...names: string[]): string => {
      for (const n of names) {
        const target = normalizeConsumptionHeader(n);
        const found = normalizedEntries.find(([k]) => k === target);
        if (found && found[1] !== undefined && found[1] !== null) {
          return String(found[1]).trim();
        }
      }
      return '';
    };

    const codigoSuministro = getCol('codigoSuministro', 'suministro', 'codigo').toUpperCase();
    const mes = getCol('mes', 'periodo');
    const lecturaAnteriorRaw = getCol('lecturaAnterior', 'lectura_anterior');
    const lecturaActualRaw = getCol('lecturaActual', 'lectura_actual');
    const reinicioRaw = getCol('reinicioMedidor', 'reinicio').toUpperCase();
    const reinicioMedidor = ['SI', 'SÍ', 'TRUE', '1'].includes(reinicioRaw);
    const lecturaMaximaRaw = getCol('lecturaMaxima', 'lectura_maxima', 'Lectura Máxima');
    const observacion = getCol('observacion', 'observaciones');

    const supplyRecord = codigoSuministro ? params.suppliesByCode.get(codigoSuministro) : undefined;
    if (!supplyRecord) {
      return {
        rowNumber,
        supply: codigoSuministro,
        mes,
        valid: false,
        error: `Suministro "${codigoSuministro || 'vacío'}" no existe en suppliesInfo.`,
      };
    }

    if (!supplyRecord.medidorActualId) {
      return {
        rowNumber,
        supply: codigoSuministro,
        mes,
        valid: false,
        error: `Suministro ${codigoSuministro} sin medidor asignado. Asigne un medidor primero.`,
      };
    }

    if (!YYYY_MM_REGEX.test(mes)) {
      return {
        rowNumber,
        supply: codigoSuministro,
        mes,
        valid: false,
        error: `Mes inválido "${mes}" (formato requerido YYYY-MM).`,
      };
    }

    if (mes < currentMonth && params.actorRole !== 'ADMIN') {
      return {
        rowNumber,
        supply: codigoSuministro,
        mes,
        valid: false,
        error: `Lectura retroactiva (${mes}): solo el Administrador puede importar meses anteriores.`,
      };
    }

    const key = `${codigoSuministro}_${mes}`;
    if (activeKeySet.has(key) || seenKeys.has(key)) {
      return {
        rowNumber,
        supply: codigoSuministro,
        mes,
        valid: false,
        error: `Ya existe lectura activa o duplicada para ${codigoSuministro} en ${mes}.`,
      };
    }

    const lecturaAnterior = Number(lecturaAnteriorRaw);
    const lecturaActual = Number(lecturaActualRaw);
    const lecturaMaxima = lecturaMaximaRaw ? Number(lecturaMaximaRaw) : null;

    if (Number.isNaN(lecturaAnterior) || lecturaAnterior < 0 || Number.isNaN(lecturaActual) || lecturaActual < 0) {
      return {
        rowNumber,
        supply: codigoSuministro,
        mes,
        valid: false,
        error: 'Lecturas deben ser números >= 0.',
      };
    }

    if (lecturaActual < lecturaAnterior && (lecturaMaxima === null || Number.isNaN(lecturaMaxima))) {
      return {
        rowNumber,
        supply: codigoSuministro,
        mes,
        valid: false,
        error: ROLLOVER_MISSING_MAX_ERROR,
      };
    }

    if (lecturaActual < lecturaAnterior && !reinicioMedidor) {
      return {
        rowNumber,
        supply: codigoSuministro,
        mes,
        valid: false,
        error: 'Lectura actual menor a la anterior sin indicador de reinicio.',
      };
    }

    if (reinicioMedidor && (lecturaMaxima === null || Number.isNaN(lecturaMaxima) || lecturaMaxima < lecturaAnterior)) {
      return {
        rowNumber,
        supply: codigoSuministro,
        mes,
        valid: false,
        error: 'Reinicio de medidor requiere lecturaMaxima >= lecturaAnterior.',
      };
    }

    seenKeys.add(key);
    return {
      rowNumber,
      supply: codigoSuministro,
      mes,
      valid: true,
      parsed: {
        rowNumber,
        codigoSuministro,
        mes,
        lecturaAnterior,
        lecturaActual,
        reinicioMedidor,
        lecturaMaxima,
        observacion,
      },
    };
  });
}

export async function commitConsumptionsExcelImport(params: {
  validRows: ParsedConsumptionImportRow[];
  suppliesByCode: Map<string, SupplyInfoRecord>;
  settings: GlobalSettings;
  comites: CommitteeEntity[];
  actor: ActorInfo;
}): Promise<{
  successCount: number;
  failedRows: { row: number; supply: string; identifier: string; message: string }[];
}> {
  const nowLima = getLimaIsoTimestamp();
  const prevHash = await getLatestAuditHash();
  const failedRows: { row: number; supply: string; identifier: string; message: string }[] = [];
  let successCount = 0;

  // Group rows by year for clean REC counter allocation per year inside a transaction, then write in writeBatch chunks
  const years = Array.from(new Set(params.validRows.map((r) => Number(r.mes.split('-')[0]))));
  const yearSequences = new Map<number, number>();

  for (const yr of years) {
    const countNeeded = params.validRows.filter((r) => Number(r.mes.split('-')[0]) === yr).length;
    await runTransaction(db, async (tx) => {
      const counterId = `REC-${yr}`;
      const cRef = doc(db, 'counters', counterId);
      const snap = await tx.get(cRef);
      const current = snap.exists() ? Number(snap.data().currentCount ?? 0) : 0;
      yearSequences.set(yr, current);
      // Note: counter rules enforce +1 per update, so if importing multiple rows we commit counter +1 per row OR loop cleanly.
      // Wait: firestore.rules enforces currentCount == existing().currentCount + 1!
      // So let's allocate via runTransaction per row chunk or sequentially for exact rule compliance!
      void countNeeded;
    });
  }

  // Because firestore.rules validates `incoming().currentCount == existing().currentCount + 1` on /counters,
  // allocate each REC counter cleanly and batch writes in chunks of 100 or commit safely per batch!
  // Let's group into chunks of 50 rows and allocate counters sequentially inside a helper or register each row atomically!
  // Actually: committing each row via runTransaction in parallel batches of 10 or sequential with progress is fast and guarantees counter rule compliance!
  // Even better: 2000 rows would take too long sequentially one-by-one if we do 2000 network roundtrips; wait: how can we batch?
  // Note: for Excel import, if there are <= 2000 rows, batching 250 in writeBatch requires updating counter only ONCE per batch if rule allowed += N, OR we only allow batching when counter rule permits, OR since rule strictly enforces `currentCount == existing().currentCount + 1`, let's increment counter inside `runTransaction` per chunk? No, `runTransaction` allows multiple ops on DIFFERENT docs, not updating the SAME counter doc 50 times in 1 batch!
  // So for small/medium imports (< 50 rows) `runTransaction` per row takes < 1s; for larger imports, we can run `runTransaction` in controlled concurrency (1 transaction at a time per year so counter doesn't contend) OR batch writes of `consumptions` + a final audit log! Wait: if `runTransaction` runs sequentially per year, 50 rows takes ~2-3s. Let's run sequential `runTransaction` per row (grouped cleanly) so every single `REC-YYYY-MM-NNNN` strictly obeys `firestore.rules` without contention, and if a chunk/row fails, capture the exact row in `failedRows`!
  const currentMonth = getLimaMonthString();
  let lastCreatedConsumptionId: string | null = null;

  for (let idx = 0; idx < params.validRows.length; idx++) {
    const row = params.validRows[idx];
    const supply = params.suppliesByCode.get(row.codigoSuministro);
    if (!supply) {
      failedRows.push({
        row: row.rowNumber,
        supply: row.codigoSuministro,
        identifier: row.mes,
        message: 'Suministro no encontrado.',
      });
      continue;
    }

    try {
      const created = await registerConsumptionOnline(
        {
          clientId: supply.titularActualId,
          clientName: row.codigoSuministro,
          codigoSuministro: row.codigoSuministro,
          medidorId: supply.medidorActualId ?? undefined,
          mes: row.mes,
          lecturaAnterior: row.lecturaAnterior,
          lecturaActual: row.lecturaActual,
          reinicioMedidor: row.reinicioMedidor,
          lecturaMaxima: row.lecturaMaxima,
          isSocio: supply.isSocio,
          faseSuministro: supply.faseSuministro,
          settings: params.settings,
          comites: params.comites,
          observacion: row.observacion,
          esRetroactiva: row.mes < currentMonth,
          motivoRetroactiva: row.mes < currentMonth ? 'Importación Masiva Excel' : undefined,
        },
        params.actor
      );
      lastCreatedConsumptionId = created.consumptionId;
      successCount += 1;
    } catch (err) {
      failedRows.push({
        row: row.rowNumber,
        supply: row.codigoSuministro,
        identifier: row.mes,
        message: err instanceof Error ? err.message : 'Error al guardar lectura.',
      });
    }
  }

  // Record summary audit entry referencing an existing affected document
  if (lastCreatedConsumptionId) {
    const summaryBatch = writeBatch(db);
    const summaryAudit = await prepareAuditLogPayload(
      {
        uid: params.actor.uid,
        rol: params.actor.role,
        usuarioEmail: params.actor.email,
        accion: 'CREAR',
        modulo: 'CONSUMOS',
        documentoAfectado: `consumptions/${lastCreatedConsumptionId}`,
        valoresAntes: null,
        valoresDespues: {
          importacionMasivaFecha: nowLima,
          totalIntentados: params.validRows.length,
          exitosos: successCount,
          errores: failedRows.length,
        },
      },
      prevHash
    );
    writePreparedAuditInBatch(summaryBatch, summaryAudit);
    await summaryBatch.commit().catch(() => undefined);
  }

  return { successCount, failedRows };
}
