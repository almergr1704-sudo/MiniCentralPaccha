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
import { z } from 'zod';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { getLimaDateParts, getLimaIsoTimestamp, getLimaMonthString } from '../lib/timezone';
import { buildUnjustifiedAbsenceFines } from '../lib/billing';
import { AttendanceStatusEnum, FineSchema, MeetingSchema } from '../schemas';
import {
  getLatestAuditHash,
  prepareAuditLogPayload,
  writePreparedAuditInBatch,
  writePreparedAuditInTransaction,
} from './auditService';
import {
  ActorInfo,
  ClientRecord,
  getClientDisplayName,
  SupplyInfoRecord,
} from './clientsService';
import { FineRecord } from './finanzasService';
import { assertMonthOpenInTransaction } from './ledgerHelpers';

export type MeetingRecord = z.infer<typeof MeetingSchema> & { id: string };
export type AttendanceStatus = z.infer<typeof AttendanceStatusEnum>;

export function subscribeMeetings(
  onData: (items: MeetingRecord[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const q = query(collection(db, 'meetings'), orderBy('fecha', 'desc'));
  return onSnapshot(
    q,
    (snap) => {
      onData(
        snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<MeetingRecord, 'id'>),
        }))
      );
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, 'meetings');
      } catch (wrapped) {
        onError?.(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    }
  );
}

export function subscribeFines(
  onData: (items: FineRecord[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const q = query(collection(db, 'fines'), orderBy('fecha', 'desc'));
  return onSnapshot(
    q,
    (snap) => {
      onData(
        snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<FineRecord, 'id'>),
        }))
      );
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, 'fines');
      } catch (wrapped) {
        onError?.(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    }
  );
}

export async function createMeeting(
  input: {
    fecha: string;
    motivo: string;
    lugar: string;
    temas?: string;
    invitados: 'SOCIO' | 'TODOS';
  },
  actor: ActorInfo
): Promise<string> {
  const payload = MeetingSchema.parse({
    fecha: input.fecha,
    motivo: input.motivo.trim(),
    lugar: input.lugar.trim(),
    temas: input.temas?.trim() || '',
    acta: '',
    invitados: input.invitados,
    estado: 'PROGRAMADA',
    asistencia: {},
    createdByUid: actor.uid,
  });

  const refDoc = doc(collection(db, 'meetings'));
  const prevHash = await getLatestAuditHash();
  const auditPayload = await prepareAuditLogPayload(
    {
      uid: actor.uid,
      rol: actor.role,
      usuarioEmail: actor.email,
      accion: 'CREAR',
      modulo: 'REUNIONES',
      documentoAfectado: `meetings/${refDoc.id}`,
      valoresAntes: null,
      valoresDespues: {
        fecha: payload.fecha,
        motivo: payload.motivo,
        invitados: payload.invitados,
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
    handleFirestoreError(error, OperationType.CREATE, 'meetings');
  }
}

export async function saveMeetingProgress(params: {
  meeting: MeetingRecord;
  asistencia: Record<string, AttendanceStatus>;
  acta: string;
  estado?: 'PROGRAMADA' | 'EN_CURSO' | 'CANCELADA';
  actor: ActorInfo;
}): Promise<void> {
  if (params.meeting.estado === 'FINALIZADA') {
    throw new Error('Esta asamblea ya fue finalizada.');
  }

  const prevHash = await getLatestAuditHash();
  const auditPayload = await prepareAuditLogPayload(
    {
      uid: params.actor.uid,
      rol: params.actor.role,
      usuarioEmail: params.actor.email,
      accion: 'ACTUALIZAR',
      modulo: 'REUNIONES',
      documentoAfectado: `meetings/${params.meeting.id}`,
      valoresAntes: { estado: params.meeting.estado },
      valoresDespues: {
        estado: params.estado || params.meeting.estado,
        totalMarcados: Object.keys(params.asistencia).length,
      },
    },
    prevHash
  );

  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'meetings', params.meeting.id), {
      asistencia: params.asistencia,
      acta: params.acta,
      ...(params.estado ? { estado: params.estado } : {}),
    });
    writePreparedAuditInBatch(batch, auditPayload);
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `meetings/${params.meeting.id}`);
  }
}

/**
 * Finalizes assembly, persists attendance + acta + horaTermino, and atomically generates
 * PENDIENTE fines for every client marked FALTA_INJUSTIFICADA (preventing duplicates).
 */
export async function finalizeMeetingTransaction(params: {
  meeting: MeetingRecord;
  asistencia: Record<string, AttendanceStatus>;
  acta: string;
  multaReunion: number;
  clientsById: Map<string, ClientRecord>;
  suppliesByClientId: Map<string, SupplyInfoRecord[]>;
  actor: ActorInfo;
}): Promise<{ generatedFinesCount: number }> {
  if (params.meeting.estado === 'FINALIZADA') {
    throw new Error('Esta asamblea ya fue finalizada previamente.');
  }
  if (params.meeting.estado === 'CANCELADA') {
    throw new Error('No se puede finalizar una asamblea cancelada.');
  }

  const nowLima = getLimaIsoTimestamp();
  const limaParts = getLimaDateParts();
  const horaTermino = `${String(limaParts.hour).padStart(2, '0')}:${String(limaParts.minute).padStart(2, '0')}`;

  // Check any existing fines for this meeting to avoid duplicates
  const existingFinesSnap = await getDocs(
    query(collection(db, 'fines'), where('meetingId', '==', params.meeting.id))
  );
  const existingFineClientIds = new Set(
    existingFinesSnap.docs.map((d) => String(d.data().clientId))
  );

  const fineSpecs = buildUnjustifiedAbsenceFines({
    meetingId: params.meeting.id,
    meetingMotivo: params.meeting.motivo,
    asistencia: params.asistencia,
    multaReunion: params.multaReunion,
    existingFineClientIds,
    getClientMeta: (clientId) => {
      const client = params.clientsById.get(clientId);
      const supplies = params.suppliesByClientId.get(clientId) || [];
      return {
        name: client ? getClientDisplayName(client) : 'Socio',
        codigoSuministro: supplies[0]?.codigoSuministro,
      };
    },
  });

  const prevHash = await getLatestAuditHash();
  const auditPayload = await prepareAuditLogPayload(
    {
      uid: params.actor.uid,
      rol: params.actor.role,
      usuarioEmail: params.actor.email,
      accion: 'ACTUALIZAR',
      modulo: 'REUNIONES',
      documentoAfectado: `meetings/${params.meeting.id}`,
      valoresAntes: { estado: params.meeting.estado },
      valoresDespues: {
        estado: 'FINALIZADA',
        horaTermino,
        multasGeneradas: fineSpecs.length,
        montoMultaUnitaria: params.multaReunion,
      },
    },
    prevHash
  );

  try {
    const meetingMonth = params.meeting.fecha.slice(0, 7);
    const fineMonth = getLimaMonthString();
    return await runTransaction(db, async (tx) => {
      const meetingRef = doc(db, 'meetings', params.meeting.id);
      if (params.actor.role === 'ADMIN' || params.actor.role === 'TESORERO') {
        await assertMonthOpenInTransaction(tx, meetingMonth);
        if (fineSpecs.length > 0 && fineMonth !== meetingMonth) {
          await assertMonthOpenInTransaction(tx, fineMonth);
        }
      }
      const snap = await tx.get(meetingRef);
      if (!snap.exists()) throw new Error('Asamblea no encontrada.');
      if (snap.data().estado === 'FINALIZADA') {
        throw new Error('La asamblea ya fue finalizada por otro usuario.');
      }

      tx.update(meetingRef, {
        estado: 'FINALIZADA',
        horaTermino,
        asistencia: params.asistencia,
        acta: params.acta,
      });

      for (const spec of fineSpecs) {
        const fineRef = doc(db, 'fines', spec.fineDocId);
        const parsedFine = FineSchema.parse({
          clientId: spec.clientId,
          clientName: spec.clientName,
          ...(spec.codigoSuministro ? { codigoSuministro: spec.codigoSuministro } : {}),
          meetingId: spec.meetingId,
          monto: spec.monto,
          saldo: spec.saldo,
          motivo: spec.motivo,
          estadoPago: spec.estadoPago,
          estadoApelacion: spec.estadoApelacion,
          fecha: nowLima,
          createdByUid: params.actor.uid,
        });
        tx.set(fineRef, parsedFine);
      }

      writePreparedAuditInTransaction(tx, auditPayload);
      return { generatedFinesCount: fineSpecs.length };
    });
  } catch (error) {
    if (error instanceof Error && (error.message.includes('finalizada') || error.message.includes('CERRADO'))) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, `meetings/${params.meeting.id}`);
  }
}

/**
 * Appeal fine (registered by SECRETARIO or ADMIN)
 */
export async function appealFine(params: {
  fine: FineRecord;
  detalleApelacion: string;
  actor: ActorInfo;
}): Promise<void> {
  if (params.actor.role !== 'SECRETARIO' && params.actor.role !== 'ADMIN') {
    throw new Error('Solo el Secretario o el Administrador pueden registrar apelaciones.');
  }
  if (params.fine.estadoPago !== 'PENDIENTE') {
    throw new Error('Solo se pueden apelar multas en estado PENDIENTE.');
  }
  if (params.detalleApelacion.trim().length < 8) {
    throw new Error('Describa el sustento de la apelación (mínimo 8 caracteres).');
  }

  const prevHash = await getLatestAuditHash();
  const auditPayload = await prepareAuditLogPayload(
    {
      uid: params.actor.uid,
      rol: params.actor.role,
      usuarioEmail: params.actor.email,
      accion: 'ACTUALIZAR',
      modulo: 'MULTAS',
      documentoAfectado: `fines/${params.fine.id}`,
      valoresAntes: {
        estadoPago: params.fine.estadoPago,
        estadoApelacion: params.fine.estadoApelacion,
      },
      valoresDespues: {
        estadoPago: 'APELADA',
        estadoApelacion: 'EN_REVISION',
        detalleApelacion: params.detalleApelacion.trim(),
      },
    },
    prevHash
  );

  try {
    await runTransaction(db, async (tx) => {
      const fineRef = doc(db, 'fines', params.fine.id);
      const snap = await tx.get(fineRef);
      if (!snap.exists()) throw new Error('Multa no encontrada.');
      if (snap.data().estadoPago !== 'PENDIENTE') {
        throw new Error('Solo se pueden apelar multas en estado PENDIENTE.');
      }

      tx.update(fineRef, {
        estadoPago: 'APELADA',
        estadoApelacion: 'EN_REVISION',
        detalleApelacion: params.detalleApelacion.trim(),
      });
      writePreparedAuditInTransaction(tx, auditPayload);
    });
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message.includes('PENDIENTE') || error.message.includes('no encontrada'))
    ) {
      throw error;
    }
    handleFirestoreError(error, OperationType.UPDATE, `fines/${params.fine.id}`);
  }
}

/**
 * Condone fine (ADMIN ONLY with mandatory reason)
 */
export async function condoneFine(params: {
  fine: FineRecord;
  motivoCondonacion: string;
  actor: ActorInfo;
}): Promise<void> {
  if (params.actor.role !== 'ADMIN') {
    throw new Error('La condonación de multas requiere aprobación exclusiva del Administrador.');
  }
  if (['PAGADA', 'PAGADO', 'CONDONADA', 'ANULADO'].includes(params.fine.estadoPago)) {
    throw new Error(`No se puede condonar una multa en estado ${params.fine.estadoPago}.`);
  }
  if (params.motivoCondonacion.trim().length < 5) {
    throw new Error('Debe ingresar un motivo de condonación (mínimo 5 caracteres).');
  }

  const prevHash = await getLatestAuditHash();
  const auditPayload = await prepareAuditLogPayload(
    {
      uid: params.actor.uid,
      rol: params.actor.role,
      usuarioEmail: params.actor.email,
      accion: 'ACTUALIZAR',
      modulo: 'MULTAS',
      documentoAfectado: `fines/${params.fine.id}`,
      valoresAntes: {
        estadoPago: params.fine.estadoPago,
        saldo: params.fine.saldo ?? params.fine.monto,
      },
      valoresDespues: {
        estadoPago: 'CONDONADA',
        saldo: 0,
        motivoCondonacion: params.motivoCondonacion.trim(),
      },
    },
    prevHash
  );

  try {
    await runTransaction(db, async (tx) => {
      const fineRef = doc(db, 'fines', params.fine.id);
      const snap = await tx.get(fineRef);
      if (!snap.exists()) throw new Error('Multa no encontrada.');
      const fineMonth = String(snap.data().fecha || '').slice(0, 7);
      if (fineMonth) {
        await assertMonthOpenInTransaction(tx, fineMonth);
      }
      const curState = String(snap.data().estadoPago || '');
      if (['PAGADA', 'PAGADO', 'CONDONADA', 'ANULADO'].includes(curState)) {
        throw new Error(`No se puede condonar una multa en estado ${curState}.`);
      }

      tx.update(fineRef, {
        estadoPago: 'CONDONADA',
        saldo: 0,
        estadoApelacion: 'ACEPTADA',
        motivoCondonacion: params.motivoCondonacion.trim(),
        condonadoPorUid: params.actor.uid,
      });
      writePreparedAuditInTransaction(tx, auditPayload);
    });
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message.includes('No se puede') ||
        error.message.includes('no encontrada') ||
        error.message.includes('CERRADO'))
    ) {
      throw error;
    }
    handleFirestoreError(error, OperationType.UPDATE, `fines/${params.fine.id}`);
  }
}

/**
 * Reject fine appeal (ADMIN ONLY — returns fine to PENDIENTE so Treasurer can collect)
 */
export async function rejectFineAppeal(params: {
  fine: FineRecord;
  motivoRechazo: string;
  actor: ActorInfo;
}): Promise<void> {
  if (params.actor.role !== 'ADMIN') {
    throw new Error('Solo el Administrador puede rechazar una apelación.');
  }
  if (params.motivoRechazo.trim().length < 5) {
    throw new Error('Ingrese el motivo del rechazo de apelación.');
  }

  const prevHash = await getLatestAuditHash();
  const auditPayload = await prepareAuditLogPayload(
    {
      uid: params.actor.uid,
      rol: params.actor.role,
      usuarioEmail: params.actor.email,
      accion: 'ACTUALIZAR',
      modulo: 'MULTAS',
      documentoAfectado: `fines/${params.fine.id}`,
      valoresAntes: { estadoPago: params.fine.estadoPago },
      valoresDespues: {
        estadoPago: 'PENDIENTE',
        estadoApelacion: 'RECHAZADA',
        motivoRechazo: params.motivoRechazo.trim(),
      },
    },
    prevHash
  );

  try {
    await runTransaction(db, async (tx) => {
      const fineRef = doc(db, 'fines', params.fine.id);
      const snap = await tx.get(fineRef);
      if (!snap.exists()) throw new Error('Multa no encontrada.');
      if (snap.data().estadoPago !== 'APELADA') {
        throw new Error('Solo se pueden rechazar multas en estado APELADA.');
      }

      tx.update(fineRef, {
        estadoPago: 'PENDIENTE',
        estadoApelacion: 'RECHAZADA',
        motivoCondonacion: `Apelación rechazada: ${params.motivoRechazo.trim()}`.slice(0, 500),
      });
      writePreparedAuditInTransaction(tx, auditPayload);
    });
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message.includes('APELADA') || error.message.includes('no encontrada'))
    ) {
      throw error;
    }
    handleFirestoreError(error, OperationType.UPDATE, `fines/${params.fine.id}`);
  }
}
