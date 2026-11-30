import {
  collection,
  doc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  where,
  writeBatch,
  Unsubscribe,
} from 'firebase/firestore';
import { z } from 'zod';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { getLimaIsoTimestamp, getLimaMonthString } from '../lib/timezone';
import { normalizarNombreApellido } from '../lib/utils';
import {
  PagoSueldoSchema,
  TrabajadorSchema,
  TransactionSchema,
} from '../schemas';
import {
  getLatestAuditHash,
  prepareAuditLogPayload,
  writePreparedAuditInBatch,
  writePreparedAuditInTransaction,
} from './auditService';
import { allocateCounterInTransaction } from './counterService';
import { ActorInfo } from './clientsService';
import {
  assertMonthOpenInTransaction,
  readResumenSnapInTransaction,
  writeResumenDeltaInTransaction,
} from './ledgerHelpers';

export type TrabajadorRecord = z.infer<typeof TrabajadorSchema> & { id: string };
export type PagoSueldoRecord = z.infer<typeof PagoSueldoSchema> & { id: string };

export function subscribeTrabajadores(
  onData: (items: TrabajadorRecord[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const q = query(collection(db, 'trabajadores'), orderBy('fechaRegistro', 'desc'));
  return onSnapshot(
    q,
    (snap) => {
      onData(
        snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<TrabajadorRecord, 'id'>),
        }))
      );
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, 'trabajadores');
      } catch (wrapped) {
        onError?.(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    }
  );
}

export function subscribePagosSueldos(
  onData: (items: PagoSueldoRecord[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const q = query(collection(db, 'pagosSueldos'), orderBy('fechaPago', 'desc'));
  return onSnapshot(
    q,
    (snap) => {
      onData(
        snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<PagoSueldoRecord, 'id'>),
        }))
      );
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, 'pagosSueldos');
      } catch (wrapped) {
        onError?.(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    }
  );
}

export async function createTrabajador(
  input: {
    nombres: string;
    apellidos: string;
    dni: string;
    cargo: string;
    sueldoMensual: number;
    telefono?: string;
    correo?: string;
    direccion?: string;
  },
  actor: ActorInfo
): Promise<string> {
  const cleanDni = input.dni.trim();
  const existing = await getDocs(
    query(collection(db, 'trabajadores'), where('dni', '==', cleanDni), limit(1))
  );
  if (!existing.empty) {
    throw new Error(`Ya existe un trabajador registrado con el DNI ${cleanDni}.`);
  }

  const nowLima = getLimaIsoTimestamp();
  const payload = TrabajadorSchema.parse({
    nombres: normalizarNombreApellido(input.nombres),
    apellidos: normalizarNombreApellido(input.apellidos),
    dni: cleanDni,
    cargo: input.cargo.trim(),
    sueldoMensual: Number(Number(input.sueldoMensual).toFixed(2)),
    telefono: input.telefono?.trim() || '',
    correo: input.correo?.trim() || '',
    direccion: input.direccion?.trim() || '',
    estado: 'ACTIVO',
    fechaRegistro: nowLima,
    createdByUid: actor.uid,
  });

  const refDoc = doc(collection(db, 'trabajadores'));
  const prevHash = await getLatestAuditHash();
  const auditPayload = await prepareAuditLogPayload(
    {
      uid: actor.uid,
      rol: actor.role,
      usuarioEmail: actor.email,
      accion: 'CREAR',
      modulo: 'TRABAJADORES',
      documentoAfectado: `trabajadores/${refDoc.id}`,
      valoresAntes: null,
      valoresDespues: {
        nombre: `${payload.nombres} ${payload.apellidos}`,
        dni: payload.dni,
        cargo: payload.cargo,
        sueldoMensual: payload.sueldoMensual,
      },
    },
    prevHash
  );

  try {
    const batch = writeBatch(db);
    batch.set(refDoc, payload);
    writePreparedAuditInBatch(batch, auditPayload);
    await batch.commit();
    return refDoc.id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, 'trabajadores');
  }
}

export async function updateTrabajador(
  trabajador: TrabajadorRecord,
  patch: {
    nombres: string;
    apellidos: string;
    dni: string;
    cargo: string;
    sueldoMensual: number;
    telefono?: string;
    correo?: string;
    direccion?: string;
    estado: 'ACTIVO' | 'INACTIVO';
  },
  actor: ActorInfo
): Promise<void> {
  const payload = TrabajadorSchema.parse({
    ...trabajador,
    nombres: normalizarNombreApellido(patch.nombres),
    apellidos: normalizarNombreApellido(patch.apellidos),
    dni: patch.dni.trim(),
    cargo: patch.cargo.trim(),
    sueldoMensual: Number(Number(patch.sueldoMensual).toFixed(2)),
    telefono: patch.telefono?.trim() || '',
    correo: patch.correo?.trim() || '',
    direccion: patch.direccion?.trim() || '',
    estado: patch.estado,
  });

  const { id: _ignored, ...docBody } = payload;
  void _ignored;

  const prevHash = await getLatestAuditHash();
  const auditPayload = await prepareAuditLogPayload(
    {
      uid: actor.uid,
      rol: actor.role,
      usuarioEmail: actor.email,
      accion: 'ACTUALIZAR',
      modulo: 'TRABAJADORES',
      documentoAfectado: `trabajadores/${trabajador.id}`,
      valoresAntes: {
        cargo: trabajador.cargo,
        sueldoMensual: trabajador.sueldoMensual,
        estado: trabajador.estado,
      },
      valoresDespues: {
        cargo: docBody.cargo,
        sueldoMensual: docBody.sueldoMensual,
        estado: docBody.estado,
      },
    },
    prevHash
  );

  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'trabajadores', trabajador.id), docBody);
    writePreparedAuditInBatch(batch, auditPayload);
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `trabajadores/${trabajador.id}`);
  }
}

export async function payWorkerSalaryTransaction(params: {
  trabajador: TrabajadorRecord;
  mesPagado: string;
  monto: number;
  metodoPago: 'EFECTIVO' | 'TRANSFERENCIA' | 'TARJETA';
  observaciones?: string;
  actor: ActorInfo;
}): Promise<{ pagoSueldoId: string; comprobante: string; pagoRecord: PagoSueldoRecord }> {
  if (params.trabajador.estado !== 'ACTIVO') {
    throw new Error('Solo se puede pagar sueldo a trabajadores en estado ACTIVO.');
  }
  const amount = Number(params.monto.toFixed(2));
  if (amount <= 0) {
    throw new Error('El monto del sueldo a pagar debe ser mayor a cero.');
  }

  // Prevent duplicate active payment for same worker & mesPagado
  const existingSnap = await getDocs(
    query(
      collection(db, 'pagosSueldos'),
      where('trabajadorId', '==', params.trabajador.id),
      where('mesPagado', '==', params.mesPagado)
    )
  );
  const activeDup = existingSnap.docs.find((d) => d.data().estado === 'VIGENTE');
  if (activeDup) {
    throw new Error(
      `Ya existe un pago de sueldo VIGENTE para ${params.trabajador.nombres} ${params.trabajador.apellidos} en ${params.mesPagado} (${activeDup.data().comprobante}).`
    );
  }

  const nowLima = getLimaIsoTimestamp();
  const cashMonth = getLimaMonthString();
  const pagoRef = doc(collection(db, 'pagosSueldos'));
  const txRef = doc(collection(db, 'transactions'));
  const nombreCompleto = `${params.trabajador.nombres} ${params.trabajador.apellidos}`.trim();

  const prevHash = await getLatestAuditHash();
  const auditPayload = await prepareAuditLogPayload(
    {
      uid: params.actor.uid,
      rol: params.actor.role,
      usuarioEmail: params.actor.email,
      accion: 'CREAR',
      modulo: 'TRABAJADORES',
      documentoAfectado: `pagosSueldos/${pagoRef.id}`,
      valoresAntes: null,
      valoresDespues: {
        trabajadorId: params.trabajador.id,
        trabajadorNombreCompleto: nombreCompleto,
        mesPagado: params.mesPagado,
        monto: amount,
        metodoPago: params.metodoPago,
      },
    },
    prevHash
  );

  try {
    return await runTransaction(db, async (tx) => {
      await assertMonthOpenInTransaction(tx, cashMonth);
      const resumenSnap = await readResumenSnapInTransaction(tx, cashMonth);
      const counter = await allocateCounterInTransaction(tx, 'TR');

      const parsedPago = PagoSueldoSchema.parse({
        trabajadorId: params.trabajador.id,
        trabajadorNombreCompleto: nombreCompleto,
        trabajadorDni: params.trabajador.dni,
        trabajadorCargo: params.trabajador.cargo,
        monto: amount,
        mesPagado: params.mesPagado,
        fechaPago: nowLima,
        comprobante: counter.formattedCode,
        estado: 'VIGENTE',
        ...(params.observaciones?.trim() ? { observaciones: params.observaciones.trim() } : {}),
        createdByUid: params.actor.uid,
      });
      tx.set(pagoRef, parsedPago);

      const parsedTx = TransactionSchema.parse({
        tipo: 'EGRESO',
        categoria: 'SUELDOS',
        monto: amount,
        fecha: nowLima,
        mes: cashMonth,
        descripcion: `Pago de sueldo ${params.mesPagado} — ${nombreCompleto} (${params.trabajador.cargo})`.slice(
          0,
          300
        ),
        destinatario: nombreCompleto,
        pagoSueldoId: pagoRef.id,
        comprobante: counter.formattedCode,
        metodoPago: params.metodoPago,
        conciliado: false,
        estado: 'VIGENTE',
        createdByUid: params.actor.uid,
      });
      tx.set(txRef, parsedTx);

      writeResumenDeltaInTransaction(tx, {
        mes: cashMonth,
        existingSnap: resumenSnap,
        egresoDelta: amount,
        categoria: 'SUELDOS',
        actorUid: params.actor.uid,
      });

      writePreparedAuditInTransaction(tx, {
        ...auditPayload,
        documentoAfectado: `pagosSueldos/${pagoRef.id} (${counter.formattedCode})`,
        valoresDespues: {
          ...auditPayload.valoresDespues,
          comprobante: counter.formattedCode,
        },
      });

      return {
        pagoSueldoId: pagoRef.id,
        comprobante: counter.formattedCode,
        pagoRecord: { id: pagoRef.id, ...parsedPago },
      };
    });
  } catch (error) {
    if (error instanceof Error && error.message.includes('CERRADO')) throw error;
    handleFirestoreError(error, OperationType.WRITE, 'pagosSueldos');
  }
}
