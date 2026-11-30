import {
  collection,
  doc,
  getDoc,
  getDocs,
  runTransaction,
  Transaction as FirestoreTransaction,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { getLimaIsoTimestamp, getLimaMonthString, getLimaYear } from '../lib/timezone';
import { CounterSchema, CounterType } from '../schemas';
import {
  getLatestAuditHash,
  prepareAuditLogPayload,
  writePreparedAuditInTransaction,
} from './auditService';
import type { ActorInfo } from './clientsService';

export interface CounterAllocationResult {
  counterId: string;
  tipo: CounterType;
  anio: number;
  sequence: number;
  formattedCode: string;
}

export interface CounterRecord {
  id: string;
  tipo: CounterType;
  anio: number;
  currentCount: number;
  actualizadoEn: string;
}

export function getCounterDocId(tipo: CounterType, anio: number = getLimaYear()): string {
  return `${tipo}-${anio}`;
}

export function formatCounterCode(
  tipo: CounterType,
  sequence: number,
  options?: { anio?: number; month?: string }
): string {
  const anio = options?.anio ?? getLimaYear();
  const padded = String(sequence).padStart(4, '0');

  if (tipo === 'REC') {
    const ym = options?.month ?? getLimaMonthString();
    return `REC-${ym}-${padded}`;
  }

  return `${tipo}-${anio}-${padded}`;
}

/**
 * Atomically reads and increments a yearly counter document inside an active Firestore runTransaction.
 * Must always be executed inside the same runTransaction as the business write.
 */
export async function allocateCounterInTransaction(
  tx: FirestoreTransaction,
  tipo: CounterType,
  options?: { anio?: number; month?: string }
): Promise<CounterAllocationResult> {
  const anio = options?.anio ?? getLimaYear();
  const counterId = getCounterDocId(tipo, anio);
  const counterRef = doc(db, 'counters', counterId);
  const nowLima = getLimaIsoTimestamp();

  const snap = await tx.get(counterRef);
  const currentCount = snap.exists() ? Number(snap.data()?.currentCount ?? 0) : 0;
  const nextSequence = currentCount + 1;

  const payload = CounterSchema.parse({
    tipo,
    anio,
    currentCount: nextSequence,
    actualizadoEn: nowLima,
  });

  if (snap.exists()) {
    tx.update(counterRef, {
      currentCount: payload.currentCount,
      actualizadoEn: payload.actualizadoEn,
    });
  } else {
    tx.set(counterRef, payload);
  }

  return {
    counterId,
    tipo,
    anio,
    sequence: nextSequence,
    formattedCode: formatCounterCode(tipo, nextSequence, {
      anio,
      month: options?.month,
    }),
  };
}

/**
 * Executes an atomic transaction combining a counter allocation with a caller-defined write callback.
 */
export async function runWithCounterTransaction<T>(
  tipo: CounterType,
  work: (tx: FirestoreTransaction, allocation: CounterAllocationResult) => Promise<T> | T,
  options?: { anio?: number; month?: string }
): Promise<{ result: T; allocation: CounterAllocationResult }> {
  const anio = options?.anio ?? getLimaYear();
  const counterId = getCounterDocId(tipo, anio);
  try {
    return await runTransaction(db, async (tx) => {
      const allocation = await allocateCounterInTransaction(tx, tipo, options);
      const result = await work(tx, allocation);
      return { result, allocation };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `counters/${counterId}`);
  }
}

/**
 * Reads the current value of a yearly counter without mutating it.
 */
export async function getCounterStatus(
  tipo: CounterType,
  anio: number = getLimaYear()
): Promise<{ counterId: string; currentCount: number; actualizadoEn: string | null }> {
  const counterId = getCounterDocId(tipo, anio);
  const path = `counters/${counterId}`;
  try {
    const snap = await getDoc(doc(db, 'counters', counterId));
    if (!snap.exists()) {
      return { counterId, currentCount: 0, actualizadoEn: null };
    }
    const data = snap.data();
    return {
      counterId,
      currentCount: Number(data?.currentCount ?? 0),
      actualizadoEn: typeof data?.actualizadoEn === 'string' ? data.actualizadoEn : null,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function listCounters(): Promise<CounterRecord[]> {
  try {
    const snap = await getDocs(collection(db, 'counters'));
    return snap.docs
      .map((d) => ({
        id: d.id,
        ...(d.data() as Omit<CounterRecord, 'id'>),
      }))
      .sort((a, b) => a.id.localeCompare(b.id));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'counters');
  }
}

/**
 * ADMIN-only atomic counter initialization or forward adjustment (cannot decrease currentCount).
 */
export async function initializeCounterAsAdmin(params: {
  tipo: CounterType;
  anio: number;
  initialCount: number;
  actor: ActorInfo;
}): Promise<CounterRecord> {
  if (params.actor.role !== 'ADMIN') {
    throw new Error('Solo el Administrador puede inicializar contadores del sistema.');
  }
  const cleanCount = Math.max(0, Math.floor(params.initialCount));
  const counterId = getCounterDocId(params.tipo, params.anio);
  const nowLima = getLimaIsoTimestamp();

  const prevHash = await getLatestAuditHash();
  try {
    return await runTransaction(db, async (tx) => {
      const ref = doc(db, 'counters', counterId);
      const snap = await tx.get(ref);
      let beforeCount: number | null = null;
      if (snap.exists()) {
        const existingCount = Number(snap.data()?.currentCount ?? 0);
        beforeCount = existingCount;
        if (cleanCount < existingCount) {
          throw new Error(
            `No se puede reducir el contador ${counterId} por debajo de su valor actual (${existingCount}) para evitar duplicados.`
          );
        }
      }

      const payload = CounterSchema.parse({
        tipo: params.tipo,
        anio: params.anio,
        currentCount: cleanCount,
        actualizadoEn: nowLima,
      });

      const auditPayload = await prepareAuditLogPayload(
        {
          uid: params.actor.uid,
          rol: params.actor.role,
          usuarioEmail: params.actor.email,
          accion: beforeCount === null ? 'CREAR' : 'ACTUALIZAR',
          modulo: 'CONFIGURACION',
          documentoAfectado: `counters/${counterId}`,
          valoresAntes: beforeCount === null ? null : { currentCount: beforeCount },
          valoresDespues: { currentCount: cleanCount },
        },
        prevHash
      );

      tx.set(ref, payload);
      writePreparedAuditInTransaction(tx, auditPayload);
      return { id: counterId, ...payload };
    });
  } catch (error) {
    if (error instanceof Error && error.message.includes('No se puede reducir')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, `counters/${counterId}`);
  }
}
