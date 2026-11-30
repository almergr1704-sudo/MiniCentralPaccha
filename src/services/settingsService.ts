import {
  collection,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  orderBy,
  query,
  writeBatch,
  Unsubscribe,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { getLimaIsoTimestamp } from '../lib/timezone';
import { CommitteeSchema, GlobalSettings, GlobalSettingsSchema, UserRole } from '../schemas';
import {
  getLatestAuditHash,
  prepareAuditLogPayload,
  writePreparedAuditInBatch,
} from './auditService';
import { z } from 'zod';

export type CommitteeRecord = z.infer<typeof CommitteeSchema> & { id: string };

export const DEFAULT_GLOBAL_SETTINGS: GlobalSettings = {
  costoSocio: 0.5,
  costoUsuario: 0.8,
  costoTrifasico: 15,
  multaReunion: 20,
  costoReconexion: 30,
  consumoMinimo: 10,
  ventaNuevoServicio: 150,
  diasGracia: 15,
  mesesParaCorte: 3,
  porcentajeMora: 5,
};

export async function fetchGlobalSettings(): Promise<GlobalSettings> {
  try {
    const snap = await getDoc(doc(db, 'settings', 'global'));
    if (!snap.exists()) {
      return DEFAULT_GLOBAL_SETTINGS;
    }
    const parsed = GlobalSettingsSchema.safeParse(snap.data());
    return parsed.success ? parsed.data : { ...DEFAULT_GLOBAL_SETTINGS, ...snap.data() };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, 'settings/global');
  }
}

export function subscribeGlobalSettings(
  onData: (settings: GlobalSettings) => void,
  onError?: (error: Error) => void
): Unsubscribe {
  return onSnapshot(
    doc(db, 'settings', 'global'),
    (snap) => {
      if (!snap.exists()) {
        onData(DEFAULT_GLOBAL_SETTINGS);
        return;
      }
      const parsed = GlobalSettingsSchema.safeParse(snap.data());
      onData(parsed.success ? parsed.data : { ...DEFAULT_GLOBAL_SETTINGS, ...snap.data() });
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.GET, 'settings/global');
      } catch (wrapped) {
        onError?.(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    }
  );
}

export async function saveGlobalSettings(
  settings: GlobalSettings,
  actor: { uid: string; role: UserRole; email?: string }
): Promise<void> {
  const validated = GlobalSettingsSchema.parse(settings);
  const previous = await fetchGlobalSettings();
  const prevHash = await getLatestAuditHash();
  const auditPayload = await prepareAuditLogPayload(
    {
      uid: actor.uid,
      rol: actor.role,
      usuarioEmail: actor.email,
      accion: 'ACTUALIZAR',
      modulo: 'CONFIGURACION',
      documentoAfectado: 'settings/global',
      valoresAntes: previous as unknown as Record<string, unknown>,
      valoresDespues: validated as unknown as Record<string, unknown>,
    },
    prevHash
  );

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'settings', 'global'), validated);
    writePreparedAuditInBatch(batch, auditPayload);
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'settings/global');
  }
}

export function subscribeCommittees(
  onData: (committees: CommitteeRecord[]) => void,
  onError?: (error: Error) => void
): Unsubscribe {
  const q = query(collection(db, 'comites'), orderBy('fechaInicio', 'desc'));
  return onSnapshot(
    q,
    (snap) => {
      const items: CommitteeRecord[] = snap.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<CommitteeRecord, 'id'>),
      }));
      onData(items);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, 'comites');
      } catch (wrapped) {
        onError?.(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    }
  );
}

export async function fetchCommittees(): Promise<CommitteeRecord[]> {
  try {
    const q = query(collection(db, 'comites'), orderBy('fechaInicio', 'desc'));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<CommitteeRecord, 'id'>),
    }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'comites');
  }
}

export async function createCommittee(
  input: Omit<z.infer<typeof CommitteeSchema>, 'createdByUid' | 'createdAt' | 'id'>,
  actor: { uid: string; role: UserRole; email?: string }
): Promise<string> {
  const payload = CommitteeSchema.parse({
    ...input,
    createdByUid: actor.uid,
    createdAt: getLimaIsoTimestamp(),
  });
  const ref = doc(collection(db, 'comites'));
  const prevHash = await getLatestAuditHash();
  const auditPayload = await prepareAuditLogPayload(
    {
      uid: actor.uid,
      rol: actor.role,
      usuarioEmail: actor.email,
      accion: 'CREAR',
      modulo: 'CONFIGURACION',
      documentoAfectado: `comites/${ref.id}`,
      valoresAntes: null,
      valoresDespues: {
        nombrePeriodo: payload.nombrePeriodo,
        fechaInicio: payload.fechaInicio,
        fechaFin: payload.fechaFin,
        activo: payload.activo,
      },
    },
    prevHash
  );

  try {
    const batch = writeBatch(db);
    batch.set(ref, payload);
    writePreparedAuditInBatch(batch, auditPayload);
    await batch.commit();
    return ref.id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, 'comites');
  }
}

export async function toggleCommitteeActive(
  committeeId: string,
  activo: boolean,
  actor: { uid: string; role: UserRole; email?: string }
): Promise<void> {
  const prevHash = await getLatestAuditHash();
  const auditPayload = await prepareAuditLogPayload(
    {
      uid: actor.uid,
      rol: actor.role,
      usuarioEmail: actor.email,
      accion: 'ACTUALIZAR',
      modulo: 'CONFIGURACION',
      documentoAfectado: `comites/${committeeId}`,
      valoresAntes: { activo: !activo },
      valoresDespues: { activo },
    },
    prevHash
  );

  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'comites', committeeId), { activo });
    writePreparedAuditInBatch(batch, auditPayload);
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `comites/${committeeId}`);
  }
}
