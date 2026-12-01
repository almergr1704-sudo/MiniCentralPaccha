import { EmailAuthProvider, reauthenticateWithCredential } from 'firebase/auth';
import { collection, doc, getDoc, getDocs } from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../lib/firebase';
import { exportMultiSheetExcel } from '../lib/exportUtils';
import { getLimaDateString, getLimaIsoTimestamp } from '../lib/timezone';
import { appendAuditLog } from './auditService';
import type { ActorInfo } from './clientsService';

const BACKUP_COLLECTIONS = [
  'clients',
  'suppliesInfo',
  'medidores',
  'consumptions',
  'transactions',
  'meetings',
  'fines',
  'trabajadores',
  'pagosSueldos',
  'comites',
  'cierres',
  'resumenes',
  'kwhResumenes',
  'observaciones',
  'counters',
  'admins',
  'auditLogs',
] as const;

export interface FullBackupPayload {
  metadata: {
    app: string;
    exportedAtLima: string;
    exportedByUid: string;
    exportedByEmail?: string;
    collectionsCount: number;
    totalDocuments: number;
  };
  settingsGlobal: Record<string, unknown> | null;
  collections: Record<string, Record<string, unknown>[]>;
}

export async function collectFullSystemBackup(actor: ActorInfo): Promise<FullBackupPayload> {
  if (actor.role !== 'ADMIN') {
    throw new Error('Solo el Administrador puede generar respaldos completos del sistema.');
  }

  const collectionsData: Record<string, Record<string, unknown>[]> = {};
  let totalDocuments = 0;

  try {
    const globalSnap = await getDoc(doc(db, 'settings', 'global'));
    const settingsGlobal = globalSnap.exists() ? (globalSnap.data() as Record<string, unknown>) : null;
    if (settingsGlobal) totalDocuments += 1;

    await Promise.all(
      BACKUP_COLLECTIONS.map(async (colName) => {
        const snap = await getDocs(collection(db, colName));
        const rows = snap.docs.map((d) => ({
          _id: d.id,
          ...(d.data() as Record<string, unknown>),
        }));
        collectionsData[colName] = rows;
        totalDocuments += rows.length;
      })
    );

    const payload: FullBackupPayload = {
      metadata: {
        app: 'MiniHydro PACCHA',
        exportedAtLima: getLimaIsoTimestamp(),
        exportedByUid: actor.uid,
        exportedByEmail: actor.email,
        collectionsCount: BACKUP_COLLECTIONS.length + 1,
        totalDocuments,
      },
      settingsGlobal,
      collections: collectionsData,
    };

    await appendAuditLog({
      uid: actor.uid,
      rol: actor.role,
      usuarioEmail: actor.email,
      accion: 'REPORTE',
      modulo: 'SISTEMA',
      documentoAfectado: 'backup/completo',
      valoresAntes: null,
      valoresDespues: {
        totalDocuments,
        collectionsCount: payload.metadata.collectionsCount,
      },
    });

    return payload;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'backup');
  }
}

export async function downloadBackupAsJson(actor: ActorInfo): Promise<FullBackupPayload> {
  const payload = await collectFullSystemBackup(actor);
  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: 'application/json;charset=utf-8',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `Respaldo_MiniHydro_PACCHA_${getLimaDateString()}.json`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
  return payload;
}

export async function downloadBackupAsExcel(actor: ActorInfo): Promise<FullBackupPayload> {
  const payload = await collectFullSystemBackup(actor);
  const sheets = [
    {
      name: 'settings_global',
      rows: payload.settingsGlobal ? [payload.settingsGlobal] : [],
    },
    ...Object.entries(payload.collections).map(([name, rows]) => ({
      name,
      rows: rows.map((row) => {
        const flat: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(row)) {
          flat[k] = typeof v === 'object' && v !== null ? JSON.stringify(v) : v;
        }
        return flat;
      }),
    })),
  ];

  await exportMultiSheetExcel(sheets, `Respaldo_MiniHydro_PACCHA_${getLimaDateString()}.xlsx`);
  return payload;
}

export async function executeVerifiedAdminDatabaseReset(params: {
  backupDownloadedInSession: boolean;
  confirmationText: string;
  password: string;
  actor: ActorInfo;
}): Promise<{ command: string; message: string }> {
  if (params.actor.role !== 'ADMIN') {
    throw new Error('Operación restringida exclusivamente al Administrador.');
  }
  if (!params.backupDownloadedInSession) {
    throw new Error('Debe descargar un respaldo completo antes de habilitar el reinicio.');
  }
  if (params.confirmationText.trim() !== 'REINICIAR') {
    throw new Error('Debe escribir exactamente la palabra REINICIAR para confirmar.');
  }
  const currentUser = auth.currentUser;
  if (!currentUser || !currentUser.email) {
    throw new Error('Sesión de administrador inválida.');
  }
  if (!params.password) {
    throw new Error('Ingrese su contraseña actual para reautenticarse.');
  }

  const credential = EmailAuthProvider.credential(currentUser.email, params.password);
  await reauthenticateWithCredential(currentUser, credential);

  await appendAuditLog({
    uid: params.actor.uid,
    rol: params.actor.role,
    usuarioEmail: params.actor.email,
    accion: 'ANULAR',
    modulo: 'SISTEMA',
    documentoAfectado: `admins/${params.actor.uid}`,
    valoresAntes: null,
    valoresDespues: {
      solicitudReinicio: true,
      confirmacion: 'REINICIAR',
      backupPrevioVerificado: true,
      reautenticado: true,
      metodo: 'LOCAL_ADMIN_SDK_SCRIPT',
    },
  });

  const command = 'node scripts/reset-db.mjs --confirm=REINICIAR';
  return {
    command,
    message:
      'Autorización y reautenticación registradas en auditoría. Ejecuta localmente el script con tu cuenta de servicio para reiniciar la base de datos.',
  };
}
