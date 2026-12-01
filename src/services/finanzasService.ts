import {
  collection,
  doc,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  writeBatch,
  Unsubscribe,
} from 'firebase/firestore';
import { z } from 'zod';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  getLimaDateString,
  getLimaIsoTimestamp,
  getLimaMonthString,
} from '../lib/timezone';
import {
  CierreSchema,
  ConsumptionInput,
  FineSchema,
  ObservacionSchema,
  ResumenSchema,
  TransactionInput,
  TransactionSchema,
} from '../schemas';
import {
  getLatestAuditHash,
  prepareAuditLogPayload,
  writePreparedAuditInBatch,
  writePreparedAuditInTransaction,
} from './auditService';
import { allocateCounterInTransaction } from './counterService';
import { ActorInfo, ClientRecord, SupplyInfoRecord } from './clientsService';
import { ConsumptionRecord } from './consumptionsService';
import {
  assertMonthOpenInTransaction,
  readResumenSnapInTransaction,
  writeResumenDeltaInTransaction,
} from './ledgerHelpers';

export type TransactionRecord = TransactionInput & { id: string };
export type CierreRecord = z.infer<typeof CierreSchema> & { id: string };
export type ResumenRecord = z.infer<typeof ResumenSchema> & { id: string };
export type ObservacionRecord = z.infer<typeof ObservacionSchema> & { id: string };
export type FineRecord = z.infer<typeof FineSchema> & { id: string };

export function subscribeTransactions(
  onData: (items: TransactionRecord[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const q = query(collection(db, 'transactions'), orderBy('fecha', 'desc'));
  return onSnapshot(
    q,
    (snap) => {
      onData(
        snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<TransactionRecord, 'id'>),
        }))
      );
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, 'transactions');
      } catch (wrapped) {
        onError?.(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    }
  );
}

export function subscribeCierres(
  onData: (items: CierreRecord[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const q = query(collection(db, 'cierres'), orderBy('mes', 'desc'));
  return onSnapshot(
    q,
    (snap) => {
      onData(
        snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<CierreRecord, 'id'>),
        }))
      );
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, 'cierres');
      } catch (wrapped) {
        onError?.(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    }
  );
}

export function subscribeResumenes(
  onData: (items: ResumenRecord[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const q = query(collection(db, 'resumenes'), orderBy('periodo', 'desc'));
  return onSnapshot(
    q,
    (snap) => {
      onData(
        snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<ResumenRecord, 'id'>),
        }))
      );
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, 'resumenes');
      } catch (wrapped) {
        onError?.(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    }
  );
}

export function subscribeObservaciones(
  onData: (items: ObservacionRecord[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const q = query(collection(db, 'observaciones'), orderBy('fechaRegistro', 'desc'));
  return onSnapshot(
    q,
    (snap) => {
      onData(
        snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<ObservacionRecord, 'id'>),
        }))
      );
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, 'observaciones');
      } catch (wrapped) {
        onError?.(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    }
  );
}

/**
 * Collect partial/full payment for consumption receipt with optional separate mora.
 */
export async function collectConsumptionInFinanzas(params: {
  consumption: ConsumptionRecord;
  clienteNombre: string;
  montoAbono: number;
  montoMora: number;
  metodoPago: 'EFECTIVO' | 'TRANSFERENCIA' | 'TARJETA';
  observacion?: string;
  actor: ActorInfo;
}): Promise<{
  comprobantePago: string;
  nuevoSaldo: number;
  nuevoEstado: 'PARCIAL' | 'PAGADO';
  totalCobrado: number;
}> {
  const abono = Number(params.montoAbono.toFixed(2));
  const mora = Number(Math.max(0, params.montoMora).toFixed(2));
  if (abono <= 0) {
    throw new Error('El abono al capital del recibo debe ser mayor a cero.');
  }

  const nowLima = getLimaIsoTimestamp();
  const cashMonth = getLimaMonthString();
  const prevHash = await getLatestAuditHash();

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
      const totalCobrado = Number((abono + mora).toFixed(2));
      const accumulatedMora = Number((Number(current.moraPagada ?? 0) + mora).toFixed(2));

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
            abonoCapital: abono,
            montoMora: mora,
            metodoPago: params.metodoPago,
            comprobantePago,
            nuevoSaldo,
            nuevoEstado,
            totalCobrado,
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
        ...(mora > 0 ? { montoMora: mora, moraPagada: accumulatedMora } : {}),
        ...(params.observacion?.trim() ? { observacion: params.observacion.trim() } : {}),
      });

      const txRef = doc(collection(db, 'transactions'));
      const moraNote = mora > 0 ? ` + Mora S/ ${mora.toFixed(2)}` : '';
      const parsedTx = TransactionSchema.parse({
        tipo: 'INGRESO',
        categoria: 'CONSUMO',
        monto: totalCobrado,
        ...(mora > 0 ? { montoMora: mora } : {}),
        fecha: nowLima,
        mes: cashMonth,
        descripcion: `Cobro ${nuevoEstado === 'PAGADO' ? 'total' : 'parcial'} recibo ${current.reciboNo} (${current.codigoSuministro} · ${current.mes})${moraNote}`.slice(
          0,
          300
        ),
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
        ingresoDelta: totalCobrado,
        categoria: 'CONSUMO',
        actorUid: params.actor.uid,
      });

      writePreparedAuditInTransaction(tx, auditPayload);

      return { comprobantePago, nuevoSaldo, nuevoEstado, totalCobrado };
    });
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message.includes('excede') ||
        error.message.includes('ya está') ||
        error.message.includes('CERRADO'))
    ) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, `consumptions/${params.consumption.id}`);
  }
}

/**
 * Collect partial/full payment for a fine (fines) atomically with optional mora.
 */
export async function collectFinePayment(params: {
  fine: FineRecord;
  clienteNombre: string;
  codigoSuministro?: string;
  montoAbono: number;
  montoMora: number;
  metodoPago: 'EFECTIVO' | 'TRANSFERENCIA' | 'TARJETA';
  observacion?: string;
  actor: ActorInfo;
}): Promise<{
  comprobantePago: string;
  nuevoSaldo: number;
  nuevoEstado: 'PARCIAL' | 'PAGADA';
  totalCobrado: number;
}> {
  const abono = Number(params.montoAbono.toFixed(2));
  const mora = Number(Math.max(0, params.montoMora).toFixed(2));
  if (abono <= 0) {
    throw new Error('El abono a la multa debe ser mayor a cero.');
  }

  const nowLima = getLimaIsoTimestamp();
  const cashMonth = getLimaMonthString();
  const prevHash = await getLatestAuditHash();

  try {
    return await runTransaction(db, async (tx) => {
      const fineRef = doc(db, 'fines', params.fine.id);
      await assertMonthOpenInTransaction(tx, cashMonth);
      const [fineSnap, resumenSnap] = await Promise.all([
        tx.get(fineRef),
        readResumenSnapInTransaction(tx, cashMonth),
      ]);

      if (!fineSnap.exists()) throw new Error('Multa no encontrada.');
      const current = fineSnap.data() as FineRecord;
      if (['PAGADA', 'PAGADO', 'CONDONADA', 'EXONERADO', 'ANULADO'].includes(current.estadoPago)) {
        throw new Error(`La multa ya se encuentra en estado ${current.estadoPago}.`);
      }

      const currentSaldo = Number(current.saldo ?? current.monto);
      if (abono > currentSaldo + 0.001) {
        throw new Error(
          `El abono (S/ ${abono.toFixed(2)}) excede el saldo pendiente de la multa (S/ ${currentSaldo.toFixed(2)}).`
        );
      }

      const nuevoSaldo = Number(Math.max(0, currentSaldo - abono).toFixed(2));
      const nuevoEstado: 'PARCIAL' | 'PAGADA' = nuevoSaldo === 0 ? 'PAGADA' : 'PARCIAL';
      const totalCobrado = Number((abono + mora).toFixed(2));

      const counter = await allocateCounterInTransaction(tx, 'TR');
      const comprobantePago = counter.formattedCode;

      const auditPayload = await prepareAuditLogPayload(
        {
          uid: params.actor.uid,
          rol: params.actor.role,
          usuarioEmail: params.actor.email,
          accion: 'ACTUALIZAR',
          modulo: 'MULTAS',
          documentoAfectado: `fines/${params.fine.id}`,
          valoresAntes: {
            estadoPago: current.estadoPago,
            saldo: currentSaldo,
          },
          valoresDespues: {
            abonoCapital: abono,
            montoMora: mora,
            metodoPago: params.metodoPago,
            comprobantePago,
            nuevoSaldo,
            nuevoEstado,
            totalCobrado,
          },
        },
        prevHash
      );

      tx.update(fineRef, {
        saldo: nuevoSaldo,
        estadoPago: nuevoEstado,
        fechaPago: nowLima,
        comprobantePago,
        ...(mora > 0 ? { montoMora: Number(((current.montoMora ?? 0) + mora).toFixed(2)) } : {}),
      });

      const txRef = doc(collection(db, 'transactions'));
      const moraNote = mora > 0 ? ` + Mora S/ ${mora.toFixed(2)}` : '';
      const obsNote = params.observacion?.trim() ? ` (${params.observacion.trim()})` : '';
      const parsedTx = TransactionSchema.parse({
        tipo: 'INGRESO',
        categoria: 'MULTA',
        monto: totalCobrado,
        ...(mora > 0 ? { montoMora: mora } : {}),
        fecha: nowLima,
        mes: cashMonth,
        descripcion: `Cobro ${nuevoEstado === 'PAGADA' ? 'total' : 'parcial'} multa: ${current.motivo}${moraNote}${obsNote}`.slice(
          0,
          300
        ),
        destinatario: params.clienteNombre,
        clientId: current.clientId,
        ...(params.codigoSuministro || current.codigoSuministro
          ? { codigoSuministro: params.codigoSuministro || current.codigoSuministro }
          : {}),
        fineId: params.fine.id,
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
        ingresoDelta: totalCobrado,
        categoria: 'MULTA',
        actorUid: params.actor.uid,
      });

      writePreparedAuditInTransaction(tx, auditPayload);

      return { comprobantePago, nuevoSaldo, nuevoEstado, totalCobrado };
    });
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message.includes('excede') ||
        error.message.includes('estado') ||
        error.message.includes('CERRADO'))
    ) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, `fines/${params.fine.id}`);
  }
}

/**
 * Record advance payment (Pago Adelantado), extraordinary income, or operational expense atomically.
 */
export async function recordManualTransaction(params: {
  tipo: 'INGRESO' | 'EGRESO';
  categoria:
    | 'APORTE'
    | 'PAGO_EXTRAORDINARIO'
    | 'OTROS'
    | 'MANTENIMIENTO'
    | 'MATERIALES'
    | 'EQUIPOS'
    | 'ADMINISTRATIVOS';
  monto: number;
  descripcion: string;
  destinatario?: string;
  clientId?: string;
  codigoSuministro?: string;
  metodoPago: 'EFECTIVO' | 'TRANSFERENCIA' | 'TARJETA';
  esAdelanto?: boolean;
  actor: ActorInfo;
}): Promise<{ transactionId: string; comprobante: string }> {
  const amount = Number(params.monto.toFixed(2));
  if (amount <= 0) {
    throw new Error('El monto de la transacción debe ser mayor a cero.');
  }
  if (params.descripcion.trim().length < 3) {
    throw new Error('La descripción debe tener al menos 3 caracteres.');
  }

  const nowLima = getLimaIsoTimestamp();
  const cashMonth = getLimaMonthString();
  const txRef = doc(collection(db, 'transactions'));
  const prevHash = await getLatestAuditHash();

  try {
    return await runTransaction(db, async (tx) => {
      await assertMonthOpenInTransaction(tx, cashMonth);
      const resumenSnap = await readResumenSnapInTransaction(tx, cashMonth);
      const counter = await allocateCounterInTransaction(tx, 'TR');

      const auditPayload = await prepareAuditLogPayload(
        {
          uid: params.actor.uid,
          rol: params.actor.role,
          usuarioEmail: params.actor.email,
          accion: 'CREAR',
          modulo: 'FINANZAS',
          documentoAfectado: `transactions/${txRef.id}`,
          valoresAntes: null,
          valoresDespues: {
            tipo: params.tipo,
            categoria: params.categoria,
            monto: amount,
            esAdelanto: Boolean(params.esAdelanto),
            codigoSuministro: params.codigoSuministro || null,
            comprobante: counter.formattedCode,
          },
        },
        prevHash
      );

      const parsedTx = TransactionSchema.parse({
        tipo: params.tipo,
        categoria: params.categoria,
        monto: amount,
        fecha: nowLima,
        mes: cashMonth,
        descripcion: params.descripcion.trim().slice(0, 300),
        ...(params.destinatario?.trim() ? { destinatario: params.destinatario.trim() } : {}),
        ...(params.clientId ? { clientId: params.clientId } : {}),
        ...(params.codigoSuministro ? { codigoSuministro: params.codigoSuministro } : {}),
        comprobante: counter.formattedCode,
        metodoPago: params.metodoPago,
        conciliado: false,
        estado: 'VIGENTE',
        ...(params.esAdelanto ? { esAdelanto: true } : {}),
        createdByUid: params.actor.uid,
      });

      tx.set(txRef, parsedTx);
      writeResumenDeltaInTransaction(tx, {
        mes: cashMonth,
        existingSnap: resumenSnap,
        ingresoDelta: params.tipo === 'INGRESO' ? amount : 0,
        egresoDelta: params.tipo === 'EGRESO' ? amount : 0,
        categoria: params.categoria,
        actorUid: params.actor.uid,
      });

      writePreparedAuditInTransaction(tx, auditPayload);

      return { transactionId: txRef.id, comprobante: counter.formattedCode };
    });
  } catch (error) {
    if (error instanceof Error && error.message.includes('CERRADO')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, 'transactions');
  }
}

/**
 * Annul a transaction without deleting: sets estado='ANULADO' with mandatory reason,
 * creates a linked reversal entry (transaccionOrigenId, esReversa: true), updates resumenes & auditLogs.
 */
export async function annulTransactionWithReversal(params: {
  transaction: TransactionRecord;
  motivoAnulacion: string;
  actor: ActorInfo;
}): Promise<{ reversalId: string; reversalComprobante: string }> {
  if (params.motivoAnulacion.trim().length < 5) {
    throw new Error('Debe indicar un motivo de anulación obligatorio (mínimo 5 caracteres).');
  }
  if (params.transaction.estado === 'ANULADO') {
    throw new Error('Esta transacción ya se encuentra anulada.');
  }
  if (params.transaction.esReversa) {
    throw new Error('No se puede anular una transacción de reversa.');
  }

  const origMonth =
    params.transaction.mes || params.transaction.fecha.slice(0, 7);
  const nowLima = getLimaIsoTimestamp();
  const reversalId = `REV_${params.transaction.id}`;
  const reversalRef = doc(db, 'transactions', reversalId);
  const prevHash = await getLatestAuditHash();

  try {
    return await runTransaction(db, async (tx) => {
      const origRef = doc(db, 'transactions', params.transaction.id);
      await assertMonthOpenInTransaction(tx, origMonth);
      const [origSnap, resumenSnap] = await Promise.all([
        tx.get(origRef),
        readResumenSnapInTransaction(tx, origMonth),
      ]);

      if (!origSnap.exists()) throw new Error('Transacción original no encontrada.');
      const current = origSnap.data() as TransactionInput;
      if (current.estado === 'ANULADO') {
        throw new Error('Esta transacción ya fue anulada.');
      }

      // Read linked origin documents BEFORE any writes (counters or updates)
      const consRef = current.consumptionId ? doc(db, 'consumptions', current.consumptionId) : null;
      const fineRef = current.fineId ? doc(db, 'fines', current.fineId) : null;
      const pagoRef = current.pagoSueldoId ? doc(db, 'pagosSueldos', current.pagoSueldoId) : null;

      const [consSnap, fineSnap, pagoSnap] = await Promise.all([
        consRef ? tx.get(consRef) : Promise.resolve(null),
        fineRef ? tx.get(fineRef) : Promise.resolve(null),
        pagoRef ? tx.get(pagoRef) : Promise.resolve(null),
      ]);

      const counter = await allocateCounterInTransaction(tx, 'TR');

      const auditPayload = await prepareAuditLogPayload(
        {
          uid: params.actor.uid,
          rol: params.actor.role,
          usuarioEmail: params.actor.email,
          accion: 'ANULAR',
          modulo: 'FINANZAS',
          documentoAfectado: `transactions/${params.transaction.id}`,
          valoresAntes: {
            estado: current.estado,
            tipo: current.tipo,
            monto: current.monto,
            comprobante: current.comprobante,
          },
          valoresDespues: {
            estado: 'ANULADO',
            motivoAnulacion: params.motivoAnulacion.trim(),
            reversalTransactionId: reversalRef.id,
            reversalComprobante: counter.formattedCode,
          },
        },
        prevHash
      );

      tx.update(origRef, {
        estado: 'ANULADO',
        motivoAnulacion: params.motivoAnulacion.trim(),
      });

      const reversalTx = TransactionSchema.parse({
        tipo: current.tipo === 'INGRESO' ? 'EGRESO' : 'INGRESO',
        categoria: current.categoria,
        monto: Number(current.monto),
        ...(current.montoMora ? { montoMora: Number(current.montoMora) } : {}),
        fecha: nowLima,
        mes: origMonth,
        descripcion: `REVERSA por anulación de ${current.comprobante}: ${params.motivoAnulacion.trim()}`.slice(
          0,
          300
        ),
        ...(current.destinatario ? { destinatario: current.destinatario } : {}),
        ...(current.clientId ? { clientId: current.clientId } : {}),
        ...(current.codigoSuministro ? { codigoSuministro: current.codigoSuministro } : {}),
        ...(current.consumptionId ? { consumptionId: current.consumptionId } : {}),
        ...(current.fineId ? { fineId: current.fineId } : {}),
        ...(current.pagoSueldoId ? { pagoSueldoId: current.pagoSueldoId } : {}),
        comprobante: counter.formattedCode,
        metodoPago: current.metodoPago,
        conciliado: true,
        estado: 'VIGENTE',
        esReversa: true,
        transaccionOrigenId: params.transaction.id,
        motivoAnulacion: params.motivoAnulacion.trim(),
        createdByUid: params.actor.uid,
      });
      tx.set(reversalRef, reversalTx);

      // Restore linked consumption balance & state when reverting a payment
      if (consRef && consSnap?.exists()) {
        const consData = consSnap.data() as ConsumptionInput;
        if (consData.estadoPago !== 'ANULADO') {
          const principalReverted = Math.max(
            0,
            Number((Number(current.monto) - Number(current.montoMora ?? 0)).toFixed(2))
          );
          const restoredSaldo = Math.min(
            Number(consData.montoCalculado),
            Number((Number(consData.saldo ?? 0) + principalReverted).toFixed(2))
          );
          const restoredEstado: 'PENDIENTE' | 'PARCIAL' =
            restoredSaldo >= Number(consData.montoCalculado) - 0.001 ? 'PENDIENTE' : 'PARCIAL';
          const restoredMoraPagada = Math.max(
            0,
            Number((Number(consData.moraPagada ?? 0) - Number(current.montoMora ?? 0)).toFixed(2))
          );
          tx.update(consRef, {
            saldo: restoredSaldo,
            estadoPago: restoredEstado,
            ultimaReversaTxId: reversalId,
            ...(current.montoMora || consData.moraPagada !== undefined
              ? { moraPagada: restoredMoraPagada }
              : {}),
          });
        }
      }

      // Restore linked fine balance & state when reverting a fine payment (enforced with ultimaReversaTxId)
      if (fineRef && fineSnap?.exists()) {
        const fineData = fineSnap.data() as FineRecord;
        if (!['CONDONADA', 'EXONERADO', 'ANULADO'].includes(fineData.estadoPago)) {
          const principalReverted = Math.max(
            0,
            Number((Number(current.monto) - Number(current.montoMora ?? 0)).toFixed(2))
          );
          const restoredSaldo = Math.min(
            Number(fineData.monto),
            Number((Number(fineData.saldo ?? 0) + principalReverted).toFixed(2))
          );
          const restoredEstado: 'PENDIENTE' | 'PARCIAL' =
            restoredSaldo >= Number(fineData.monto) - 0.001 ? 'PENDIENTE' : 'PARCIAL';
          const restoredMora = Math.max(
            0,
            Number((Number(fineData.montoMora ?? 0) - Number(current.montoMora ?? 0)).toFixed(2))
          );
          tx.update(fineRef, {
            saldo: restoredSaldo,
            estadoPago: restoredEstado,
            ultimaReversaTxId: reversalId,
            ...(current.montoMora || fineData.montoMora !== undefined
              ? { montoMora: restoredMora }
              : {}),
          });
        }
      }

      // Mark linked salary slip as ANULADO when reverting a salary expense (enforced with ultimaReversaTxId)
      if (pagoRef && pagoSnap?.exists()) {
        const pagoData = pagoSnap.data() as { estado?: string };
        if (pagoData.estado !== 'ANULADO') {
          tx.update(pagoRef, {
            estado: 'ANULADO',
            motivoAnulacion: params.motivoAnulacion.trim(),
            ultimaReversaTxId: reversalId,
          });
        }
      }

      // Subtract the annulled transaction from monthly summary
      writeResumenDeltaInTransaction(tx, {
        mes: origMonth,
        existingSnap: resumenSnap,
        ingresoDelta: current.tipo === 'INGRESO' ? -Number(current.monto) : 0,
        egresoDelta: current.tipo === 'EGRESO' ? -Number(current.monto) : 0,
        categoria: current.categoria,
        actorUid: params.actor.uid,
      });

      writePreparedAuditInTransaction(tx, auditPayload);

      return { reversalId: reversalRef.id, reversalComprobante: counter.formattedCode };
    });
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message.includes('CERRADO') || error.message.includes('anulada'))
    ) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, `transactions/${params.transaction.id}`);
  }
}

export async function toggleTransactionConciliated(
  txItem: TransactionRecord,
  conciliado: boolean,
  actor: ActorInfo
): Promise<void> {
  const txMonth = txItem.mes || txItem.fecha.slice(0, 7);
  const prevHash = await getLatestAuditHash();
  const auditPayload = await prepareAuditLogPayload(
    {
      uid: actor.uid,
      rol: actor.role,
      usuarioEmail: actor.email,
      accion: 'ACTUALIZAR',
      modulo: 'FINANZAS',
      documentoAfectado: `transactions/${txItem.id} (${txItem.comprobante})`,
      valoresAntes: { conciliado: txItem.conciliado },
      valoresDespues: { conciliado },
    },
    prevHash
  );

  try {
    await runTransaction(db, async (tx) => {
      await assertMonthOpenInTransaction(tx, txMonth);
      const refDoc = doc(db, 'transactions', txItem.id);
      const snap = await tx.get(refDoc);
      if (!snap.exists()) throw new Error('Transacción no encontrada.');
      tx.update(refDoc, { conciliado });
      writePreparedAuditInTransaction(tx, auditPayload);
    });
  } catch (error) {
    if (error instanceof Error && error.message.includes('CERRADO')) throw error;
    handleFirestoreError(error, OperationType.UPDATE, `transactions/${txItem.id}`);
  }
}

/**
 * Observations (FISCALIZADOR / ADMIN)
 */
export async function createObservation(
  input: {
    titulo: string;
    moduloAfectado: z.infer<typeof ObservacionSchema>['moduloAfectado'];
    referenciaId?: string;
    detalle: string;
    severidad: 'BAJA' | 'MEDIA' | 'ALTA' | 'CRITICA';
  },
  actor: ActorInfo
): Promise<string> {
  const nowLima = getLimaIsoTimestamp();
  const payload = ObservacionSchema.parse({
    titulo: input.titulo.trim(),
    moduloAfectado: input.moduloAfectado,
    ...(input.referenciaId?.trim() ? { referenciaId: input.referenciaId.trim() } : {}),
    detalle: input.detalle.trim(),
    severidad: input.severidad,
    estado: 'ABIERTA',
    creadoPorUid: actor.uid,
    creadoPorEmail: actor.email || 'usuario@paccha.local',
    fechaRegistro: nowLima,
  });

  const refDoc = doc(collection(db, 'observaciones'));
  const canAuditWrite = actor.role !== 'FISCALIZADOR';
  const auditPayload = canAuditWrite
    ? await prepareAuditLogPayload(
        {
          uid: actor.uid,
          rol: actor.role,
          usuarioEmail: actor.email,
          accion: 'CREAR',
          modulo: 'OBSERVACIONES',
          documentoAfectado: `observaciones/${refDoc.id}`,
          valoresAntes: null,
          valoresDespues: {
            titulo: payload.titulo,
            moduloAfectado: payload.moduloAfectado,
            referenciaId: payload.referenciaId || null,
            severidad: payload.severidad,
          },
        },
        await getLatestAuditHash()
      )
    : null;

  try {
    const batch = writeBatch(db);
    batch.set(refDoc, payload);
    if (auditPayload) {
      writePreparedAuditInBatch(batch, auditPayload);
    }
    await batch.commit();
    return refDoc.id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, 'observaciones');
  }
}

export async function updateObservationResponse(params: {
  observacion: ObservacionRecord;
  estado: 'ABIERTA' | 'EN_SEGUIMIENTO' | 'SUBSANADA';
  respuestaAdmin: string;
  actor: ActorInfo;
}): Promise<void> {
  const canAuditWrite = params.actor.role !== 'FISCALIZADOR';
  const auditPayload = canAuditWrite
    ? await prepareAuditLogPayload(
        {
          uid: params.actor.uid,
          rol: params.actor.role,
          usuarioEmail: params.actor.email,
          accion: 'ACTUALIZAR',
          modulo: 'OBSERVACIONES',
          documentoAfectado: `observaciones/${params.observacion.id}`,
          valoresAntes: { estado: params.observacion.estado },
          valoresDespues: {
            estado: params.estado,
            respuestaAdmin: params.respuestaAdmin.trim(),
          },
        },
        await getLatestAuditHash()
      )
    : null;

  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'observaciones', params.observacion.id), {
      estado: params.estado,
      respuestaAdmin: params.respuestaAdmin.trim(),
    });
    if (auditPayload) {
      writePreparedAuditInBatch(batch, auditPayload);
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `observaciones/${params.observacion.id}`);
  }
}

/**
 * Service Cut 3-step Flow: ACTIVO -> PRE_CORTE -> CORTADO
 */
export interface MorosityCandidate {
  supply: SupplyInfoRecord;
  client: ClientRecord | null;
  unpaidMonthsCount: number;
  unpaidMonths: string[];
  totalPendingDebt: number;
  eligibleForPreCorte: boolean;
}

export function buildMorosityCandidates(params: {
  supplies: SupplyInfoRecord[];
  clientsById: Map<string, ClientRecord>;
  consumptions: ConsumptionRecord[];
  mesesParaCorte: number;
}): MorosityCandidate[] {
  const unpaidBySupply = new Map<string, { months: Set<string>; debt: number }>();

  for (const c of params.consumptions) {
    if ((c.estadoPago === 'PENDIENTE' || c.estadoPago === 'PARCIAL') && Number(c.saldo ?? 0) > 0) {
      const cur = unpaidBySupply.get(c.codigoSuministro) || { months: new Set<string>(), debt: 0 };
      cur.months.add(c.mes);
      cur.debt += Number(c.saldo ?? 0);
      unpaidBySupply.set(c.codigoSuministro, cur);
    }
  }

  return params.supplies
    .map((supply) => {
      const info = unpaidBySupply.get(supply.codigoSuministro);
      const months = info ? Array.from(info.months).sort() : [];
      const debt = info ? Number(info.debt.toFixed(2)) : 0;
      const eligibleForPreCorte =
        supply.estado === 'ACTIVO' && months.length >= params.mesesParaCorte;
      return {
        supply,
        client: params.clientsById.get(supply.titularActualId) ?? null,
        unpaidMonthsCount: months.length,
        unpaidMonths: months,
        totalPendingDebt: debt,
        eligibleForPreCorte,
      };
    })
    .filter(
      (item) =>
        item.unpaidMonthsCount > 0 ||
        item.supply.estado === 'PRE_CORTE' ||
        item.supply.estado === 'CORTADO'
    )
    .sort((a, b) => {
      const priority = (estado: string) =>
        estado === 'PRE_CORTE' ? 0 : estado === 'ACTIVO' ? 1 : estado === 'CORTADO' ? 2 : 3;
      const diff = priority(a.supply.estado) - priority(b.supply.estado);
      return diff !== 0 ? diff : b.unpaidMonthsCount - a.unpaidMonthsCount;
    });
}

export async function markSupplyPreCorte(params: {
  supply: SupplyInfoRecord;
  fechaLimite: string;
  observacion: string;
  actor: ActorInfo;
}): Promise<void> {
  if (params.supply.estado !== 'ACTIVO') {
    throw new Error('Solo se puede notificar PRE-CORTE a un suministro en estado ACTIVO.');
  }
  if (!params.fechaLimite) {
    throw new Error('Debe indicar la fecha límite de regularización.');
  }
  if (params.observacion.trim().length < 5) {
    throw new Error('Registre el detalle de la notificación de pre-corte (mínimo 5 caracteres).');
  }

  const nowLima = getLimaIsoTimestamp();
  const prevHash = await getLatestAuditHash();
  const auditPayload = await prepareAuditLogPayload(
    {
      uid: params.actor.uid,
      rol: params.actor.role,
      usuarioEmail: params.actor.email,
      accion: 'ACTUALIZAR',
      modulo: 'SUMINISTROS',
      documentoAfectado: `suppliesInfo/${params.supply.codigoSuministro}`,
      valoresAntes: { estado: params.supply.estado },
      valoresDespues: {
        estado: 'PRE_CORTE',
        preCorteFechaNotificacion: nowLima,
        preCorteFechaLimite: params.fechaLimite,
        preCorteObservacion: params.observacion.trim(),
      },
    },
    prevHash
  );

  try {
    await runTransaction(db, async (tx) => {
      const supplyRef = doc(db, 'suppliesInfo', params.supply.codigoSuministro);
      const clientRef = doc(db, 'clients', params.supply.titularActualId);
      const [supplySnap, clientSnap] = await Promise.all([
        tx.get(supplyRef),
        tx.get(clientRef),
      ]);
      if (!supplySnap.exists()) throw new Error('Suministro no encontrado.');
      const curSupply = supplySnap.data() as SupplyInfoRecord;
      if (curSupply.estado !== 'ACTIVO') {
        throw new Error(`El suministro ya se encuentra en estado ${curSupply.estado}.`);
      }

      const patch = {
        estado: 'PRE_CORTE',
        preCorteFechaNotificacion: nowLima,
        preCorteFechaLimite: params.fechaLimite,
        preCorteObservacion: params.observacion.trim(),
        preCorteNotificadoPorUid: params.actor.uid,
      };

      tx.update(supplyRef, { ...patch, actualizadoEn: nowLima });
      if (clientSnap.exists()) {
        tx.update(clientRef, patch);
      }

      writePreparedAuditInTransaction(tx, auditPayload);
    });
  } catch (error) {
    if (error instanceof Error && error.message.includes('estado')) throw error;
    handleFirestoreError(
      error,
      OperationType.UPDATE,
      `suppliesInfo/${params.supply.codigoSuministro}`
    );
  }
}

export async function executeSupplyCut(params: {
  supply: SupplyInfoRecord;
  motivoCorte: string;
  actor: ActorInfo;
}): Promise<void> {
  if (params.supply.estado !== 'PRE_CORTE') {
    throw new Error(
      'Flujo inválido: no se puede cortar el suministro sin haber sido notificado previamente en estado PRE-CORTE.'
    );
  }
  if (params.motivoCorte.trim().length < 5) {
    throw new Error('Ingrese el motivo u orden de corte (mínimo 5 caracteres).');
  }

  const nowLima = getLimaIsoTimestamp();
  const prevHash = await getLatestAuditHash();
  const auditPayload = await prepareAuditLogPayload(
    {
      uid: params.actor.uid,
      rol: params.actor.role,
      usuarioEmail: params.actor.email,
      accion: 'ACTUALIZAR',
      modulo: 'SUMINISTROS',
      documentoAfectado: `suppliesInfo/${params.supply.codigoSuministro}`,
      valoresAntes: { estado: 'PRE_CORTE' },
      valoresDespues: {
        estado: 'CORTADO',
        motivoCorte: params.motivoCorte.trim(),
      },
    },
    prevHash
  );

  try {
    await runTransaction(db, async (tx) => {
      const supplyRef = doc(db, 'suppliesInfo', params.supply.codigoSuministro);
      const clientRef = doc(db, 'clients', params.supply.titularActualId);
      const [supplySnap, clientSnap] = await Promise.all([
        tx.get(supplyRef),
        tx.get(clientRef),
      ]);
      if (!supplySnap.exists()) throw new Error('Suministro no encontrado.');
      const curSupply = supplySnap.data() as SupplyInfoRecord;
      if (curSupply.estado !== 'PRE_CORTE') {
        throw new Error(
          'El suministro debe estar en estado PRE_CORTE antes de ejecutar el corte definitivo.'
        );
      }

      tx.update(supplyRef, {
        estado: 'CORTADO',
        preCorteObservacion: `${curSupply.preCorteObservacion || ''} | Corte: ${params.motivoCorte.trim()}`
          .trim()
          .slice(0, 300),
        actualizadoEn: nowLima,
      });
      if (clientSnap.exists()) {
        tx.update(clientRef, {
          estado: 'CORTADO',
        });
      }

      writePreparedAuditInTransaction(tx, auditPayload);
    });
  } catch (error) {
    if (error instanceof Error && error.message.includes('PRE_CORTE')) throw error;
    handleFirestoreError(
      error,
      OperationType.UPDATE,
      `suppliesInfo/${params.supply.codigoSuministro}`
    );
  }
}

/**
 * Monthly Close & Reopen (/cierres/{YYYY-MM})
 */
export async function closeMonthTransaction(params: {
  mes: string;
  transactions: TransactionRecord[];
  consumptions: ConsumptionRecord[];
  supplies: SupplyInfoRecord[];
  observaciones?: string;
  actor: ActorInfo;
}): Promise<CierreRecord> {
  const validTxs = params.transactions.filter((t) => {
    const tMes = t.mes || t.fecha.slice(0, 7);
    return tMes === params.mes && t.estado === 'VIGENTE' && !t.esReversa;
  });

  const totalIngresos = Number(
    validTxs
      .filter((t) => t.tipo === 'INGRESO')
      .reduce((acc, t) => acc + Number(t.monto || 0), 0)
      .toFixed(2)
  );
  const totalEgresos = Number(
    validTxs
      .filter((t) => t.tipo === 'EGRESO')
      .reduce((acc, t) => acc + Number(t.monto || 0), 0)
      .toFixed(2)
  );
  const saldoFinal = Number((totalIngresos - totalEgresos).toFixed(2));

  const morosidad = Number(
    params.consumptions
      .filter((c) => c.estadoPago === 'PENDIENTE' || c.estadoPago === 'PARCIAL')
      .reduce((acc, c) => acc + Number(c.saldo || 0), 0)
      .toFixed(2)
  );

  const monthKwh = Number(
    params.consumptions
      .filter((c) => c.mes === params.mes && c.estadoPago !== 'ANULADO')
      .reduce((acc, c) => acc + Number(c.kwh || 0), 0)
      .toFixed(2)
  );
  const totalSocios = params.supplies.filter((s) => s.isSocio && s.estado !== 'INACTIVO').length;
  const totalUsuarios = params.supplies.filter((s) => !s.isSocio && s.estado !== 'INACTIVO').length;

  const nowLima = getLimaIsoTimestamp();
  const prevHash = await getLatestAuditHash();
  const auditPayload = await prepareAuditLogPayload(
    {
      uid: params.actor.uid,
      rol: params.actor.role,
      usuarioEmail: params.actor.email,
      accion: 'CREAR',
      modulo: 'FINANZAS',
      documentoAfectado: `cierres/${params.mes}`,
      valoresAntes: null,
      valoresDespues: {
        mes: params.mes,
        totalIngresos,
        totalEgresos,
        saldoFinal,
        morosidad,
        estado: 'CERRADO',
      },
    },
    prevHash
  );

  const monthFacturado = Number(
    params.consumptions
      .filter((c) => c.mes === params.mes && c.estadoPago !== 'ANULADO')
      .reduce((acc, c) => acc + Number(c.montoCalculado || 0), 0)
      .toFixed(2)
  );
  const ingresosPorCategoria: Record<string, number> = {};
  const egresosPorCategoria: Record<string, number> = {};
  for (const t of validTxs) {
    if (t.tipo === 'INGRESO') {
      ingresosPorCategoria[t.categoria] = Number(
        ((ingresosPorCategoria[t.categoria] ?? 0) + Number(t.monto || 0)).toFixed(2)
      );
    } else {
      egresosPorCategoria[t.categoria] = Number(
        ((egresosPorCategoria[t.categoria] ?? 0) + Number(t.monto || 0)).toFixed(2)
      );
    }
  }

  try {
    return await runTransaction(db, async (tx) => {
      const cierreRef = doc(db, 'cierres', params.mes);
      const cierreSnap = await tx.get(cierreRef);
      if (cierreSnap.exists() && cierreSnap.data().estado === 'CERRADO') {
        throw new Error(`El mes ${params.mes} ya se encuentra cerrado.`);
      }

      const cierrePayload = CierreSchema.parse({
        mes: params.mes,
        totalIngresos,
        totalEgresos,
        saldoFinal,
        morosidad,
        cerradoPorUid: params.actor.uid,
        fechaCierre: nowLima,
        estado: 'CERRADO',
        ...(params.observaciones?.trim() ? { observaciones: params.observaciones.trim() } : {}),
      });

      const resumenPayload = ResumenSchema.parse({
        periodo: params.mes,
        totalSocios,
        totalUsuarios,
        totalKwh: monthKwh,
        totalRecaudado: totalIngresos,
        totalEgresos,
        facturadoMes: monthFacturado,
        morosidadPendiente: morosidad,
        ingresosPorCategoria,
        egresosPorCategoria,
        generadoPorUid: params.actor.uid,
        fechaGeneracion: nowLima,
      });

      tx.set(cierreRef, cierrePayload);
      tx.set(doc(db, 'resumenes', params.mes), resumenPayload);
      writePreparedAuditInTransaction(tx, auditPayload);

      return { id: params.mes, ...cierrePayload };
    });
  } catch (error) {
    if (error instanceof Error && error.message.includes('ya se encuentra cerrado')) throw error;
    handleFirestoreError(error, OperationType.WRITE, `cierres/${params.mes}`);
  }
}

export async function reopenMonthTransaction(params: {
  mes: string;
  motivoReapertura: string;
  actor: ActorInfo;
}): Promise<void> {
  if (params.actor.role !== 'ADMIN') {
    throw new Error('Solo el Administrador puede reabrir un mes cerrado.');
  }
  if (params.motivoReapertura.trim().length < 5) {
    throw new Error('Debe indicar un motivo auditado de reapertura (mínimo 5 caracteres).');
  }

  const nowLima = getLimaIsoTimestamp();
  const prevHash = await getLatestAuditHash();
  const auditPayload = await prepareAuditLogPayload(
    {
      uid: params.actor.uid,
      rol: params.actor.role,
      usuarioEmail: params.actor.email,
      accion: 'ACTUALIZAR',
      modulo: 'FINANZAS',
      documentoAfectado: `cierres/${params.mes}`,
      valoresAntes: { estado: 'CERRADO' },
      valoresDespues: {
        estado: 'ABIERTO',
        motivoReapertura: params.motivoReapertura.trim(),
      },
    },
    prevHash
  );

  try {
    await runTransaction(db, async (tx) => {
      const cierreRef = doc(db, 'cierres', params.mes);
      const cierreSnap = await tx.get(cierreRef);
      if (!cierreSnap.exists() || cierreSnap.data().estado !== 'CERRADO') {
        throw new Error(`El mes ${params.mes} no se encuentra cerrado.`);
      }

      tx.update(cierreRef, {
        estado: 'ABIERTO',
        reabiertoPorUid: params.actor.uid,
        fechaReapertura: nowLima,
        motivoReapertura: params.motivoReapertura.trim(),
      });
      writePreparedAuditInTransaction(tx, auditPayload);
    });
  } catch (error) {
    if (error instanceof Error && error.message.includes('no se encuentra cerrado')) throw error;
    handleFirestoreError(error, OperationType.UPDATE, `cierres/${params.mes}`);
  }
}

export function suggestPreCorteDeadlineLima(daysAhead = 5): string {
  const today = getLimaDateString();
  const [y, m, d] = today.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d) + daysAhead * 86_400_000);
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
}
