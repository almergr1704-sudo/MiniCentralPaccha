import { deleteApp, initializeApp } from 'firebase/app';
import {
  createUserWithEmailAndPassword,
  getAuth,
  sendPasswordResetEmail,
  signOut as signOutSecondary,
} from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  onSnapshot,
  orderBy,
  query,
  updateDoc,
  writeBatch,
  Unsubscribe,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import { auth, db, handleFirestoreError, OperationType } from '../lib/firebase';
import { getLimaIsoTimestamp } from '../lib/timezone';
import { sha256Text, verifyTotpCode } from '../lib/totp';
import { normalizarNombreApellido } from '../lib/utils';
import {
  AdminProfile,
  AdminProfileSchema,
  MfaPrivate,
  MfaPrivateSchema,
  PasswordPolicySchema,
  UserRole,
} from '../schemas';
import {
  getLatestAuditHash,
  prepareAuditLogPayload,
  writePreparedAuditInBatch,
} from './auditService';
import type { ActorInfo } from './clientsService';

export type AdminUserRecord = AdminProfile;

export function roleRequires2FA(role: UserRole): boolean {
  return role === 'ADMIN' || role === 'TESORERO';
}

export function subscribeAdminUsers(
  onData: (users: AdminUserRecord[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const q = query(collection(db, 'admins'), orderBy('email', 'asc'));
  return onSnapshot(
    q,
    (snap) => {
      onData(
        snap.docs.map((d) => ({
          ...(d.data() as AdminProfile),
          uid: d.id,
        }))
      );
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, 'admins');
      } catch (wrapped) {
        onError?.(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    }
  );
}

/**
 * Creates a Firebase Auth user using an isolated secondary App so the current ADMIN stays signed in,
 * then writes /admins/{uid}. Custom claims are assigned locally via scripts/set-claims.mjs.
 */
export async function createSystemUser(
  input: {
    email: string;
    password: string;
    nombres: string;
    apellidos: string;
    role: UserRole;
  },
  actor: ActorInfo
): Promise<{ uid: string; email: string }> {
  if (actor.role !== 'ADMIN') {
    throw new Error('Solo el Administrador puede crear cuentas del sistema.');
  }

  const pwdCheck = PasswordPolicySchema.safeParse(input.password);
  if (!pwdCheck.success) {
    throw new Error(pwdCheck.error.issues[0]?.message || 'Contraseña inválida.');
  }

  const normalizedEmail = input.email.trim().toLowerCase();
  const secondaryApp = initializeApp(firebaseConfig, `paccha-user-create-${Date.now()}`);
  const secondaryAuth = getAuth(secondaryApp);

  let createdUid = '';
  try {
    const cred = await createUserWithEmailAndPassword(secondaryAuth, normalizedEmail, input.password);
    createdUid = cred.user.uid;
  } finally {
    await signOutSecondary(secondaryAuth).catch(() => {});
    await deleteApp(secondaryApp).catch(() => {});
  }

  const nowLima = getLimaIsoTimestamp();
  const profile = AdminProfileSchema.parse({
    uid: createdUid,
    email: normalizedEmail,
    role: input.role,
    nombres: normalizarNombreApellido(input.nombres),
    apellidos: normalizarNombreApellido(input.apellidos),
    mustChangePassword: true,
    estado: 'ACTIVO',
    twoFactorRequired: roleRequires2FA(input.role),
    twoFactorEnabled: false,
    actualizadoEn: nowLima,
  });

  const prevHash = await getLatestAuditHash();
  const auditPayload = await prepareAuditLogPayload(
    {
      uid: actor.uid,
      rol: actor.role,
      usuarioEmail: actor.email,
      accion: 'CREAR',
      modulo: 'USUARIOS',
      documentoAfectado: `admins/${createdUid}`,
      valoresAntes: null,
      valoresDespues: {
        email: normalizedEmail,
        role: input.role,
        mustChangePassword: true,
      },
    },
    prevHash
  );

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'admins', createdUid), profile);
    writePreparedAuditInBatch(batch, auditPayload);
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `admins/${createdUid}`);
  }

  return { uid: createdUid, email: normalizedEmail };
}

export async function updateSystemUserRoleAndStatus(params: {
  target: AdminUserRecord;
  role: UserRole;
  estado: 'ACTIVO' | 'INACTIVO';
  nombres: string;
  apellidos: string;
  actor: ActorInfo;
}): Promise<void> {
  if (params.actor.role !== 'ADMIN') {
    throw new Error('Solo el Administrador puede modificar roles y estados de usuario.');
  }
  if (params.target.uid === params.actor.uid && params.estado === 'INACTIVO') {
    throw new Error('No puedes desactivar tu propia cuenta de Administrador.');
  }

  const nowLima = getLimaIsoTimestamp();
  const updated = AdminProfileSchema.parse({
    ...params.target,
    role: params.role,
    estado: params.estado,
    nombres: normalizarNombreApellido(params.nombres),
    apellidos: normalizarNombreApellido(params.apellidos),
    twoFactorRequired: roleRequires2FA(params.role),
    actualizadoEn: nowLima,
  });

  const prevHash = await getLatestAuditHash();
  const auditPayload = await prepareAuditLogPayload(
    {
      uid: params.actor.uid,
      rol: params.actor.role,
      usuarioEmail: params.actor.email,
      accion: 'ACTUALIZAR',
      modulo: 'USUARIOS',
      documentoAfectado: `admins/${params.target.uid}`,
      valoresAntes: {
        role: params.target.role,
        estado: params.target.estado,
      },
      valoresDespues: {
        role: updated.role,
        estado: updated.estado,
      },
    },
    prevHash
  );

  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'admins', params.target.uid), {
      role: updated.role,
      estado: updated.estado,
      nombres: updated.nombres,
      apellidos: updated.apellidos,
      twoFactorRequired: updated.twoFactorRequired,
      actualizadoEn: nowLima,
    });
    writePreparedAuditInBatch(batch, auditPayload);
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `admins/${params.target.uid}`);
  }
}

export async function resetUserAccess(params: {
  target: AdminUserRecord;
  sendResetEmail: boolean;
  forcePasswordChange: boolean;
  resetTwoFactor: boolean;
  actor: ActorInfo;
}): Promise<void> {
  if (params.actor.role !== 'ADMIN') {
    throw new Error('Solo el Administrador puede restablecer accesos.');
  }

  const nowLima = getLimaIsoTimestamp();
  const patch: Record<string, unknown> = {
    actualizadoEn: nowLima,
  };
  if (params.forcePasswordChange) {
    patch.mustChangePassword = true;
  }
  if (params.resetTwoFactor) {
    patch.twoFactorEnabled = false;
    patch.twoFactorUpdatedAt = nowLima;
  }

  const prevHash = await getLatestAuditHash();
  const auditPayload = await prepareAuditLogPayload(
    {
      uid: params.actor.uid,
      rol: params.actor.role,
      usuarioEmail: params.actor.email,
      accion: 'ACTUALIZAR',
      modulo: 'USUARIOS',
      documentoAfectado: `admins/${params.target.uid}`,
      valoresAntes: {
        mustChangePassword: params.target.mustChangePassword,
        twoFactorEnabled: Boolean(params.target.twoFactorEnabled),
      },
      valoresDespues: {
        sendResetEmail: params.sendResetEmail,
        forcePasswordChange: params.forcePasswordChange,
        resetTwoFactor: params.resetTwoFactor,
      },
    },
    prevHash
  );

  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'admins', params.target.uid), patch);
    writePreparedAuditInBatch(batch, auditPayload);
    await batch.commit();
    if (params.sendResetEmail) {
      await sendPasswordResetEmail(auth, params.target.email);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `admins/${params.target.uid}`);
  }
}

// ---------------------------------------------------------------------------
// Personal TOTP 2FA (ADMIN / TESORERO)
// ---------------------------------------------------------------------------

export async function getOwnMfaPrivate(uid: string): Promise<MfaPrivate | null> {
  try {
    const snap = await getDoc(doc(db, 'admins', uid, 'private', 'mfa'));
    if (!snap.exists()) return null;
    const parsed = MfaPrivateSchema.safeParse(snap.data());
    return parsed.success ? parsed.data : null;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `admins/${uid}/private/mfa`);
  }
}

export async function enableOwnMfa(params: {
  uid: string;
  role: UserRole;
  email?: string;
  secret: string;
  verificationCode: string;
  backupCodes: string[];
}): Promise<void> {
  const valid = await verifyTotpCode(params.secret, params.verificationCode);
  if (!valid) {
    throw new Error('El código de 6 dígitos no coincide con la aplicación autenticadora.');
  }

  const nowLima = getLimaIsoTimestamp();
  const backupHashes = await Promise.all(params.backupCodes.map((c) => sha256Text(c)));
  const privatePayload = MfaPrivateSchema.parse({
    secret: params.secret,
    enabled: true,
    enrolledAt: nowLima,
    backupHashes,
  });

  const prevHash = await getLatestAuditHash();
  const auditPayload = await prepareAuditLogPayload(
    {
      uid: params.uid,
      rol: params.role,
      usuarioEmail: params.email,
      accion: 'ACTUALIZAR',
      modulo: 'AUTH',
      documentoAfectado: `admins/${params.uid}`,
      valoresAntes: { twoFactorEnabled: false },
      valoresDespues: { twoFactorEnabled: true, metodo: 'TOTP_RFC6238' },
    },
    prevHash
  );

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'admins', params.uid, 'private', 'mfa'), privatePayload);
    batch.update(doc(db, 'admins', params.uid), {
      twoFactorEnabled: true,
      twoFactorUpdatedAt: nowLima,
      actualizadoEn: nowLima,
    });
    writePreparedAuditInBatch(batch, auditPayload);
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `admins/${params.uid}/private/mfa`);
  }
}

export async function disableOwnMfa(params: {
  uid: string;
  role: UserRole;
  email?: string;
}): Promise<void> {
  const nowLima = getLimaIsoTimestamp();
  const prevHash = await getLatestAuditHash();
  const auditPayload = await prepareAuditLogPayload(
    {
      uid: params.uid,
      rol: params.role,
      usuarioEmail: params.email,
      accion: 'ACTUALIZAR',
      modulo: 'AUTH',
      documentoAfectado: `admins/${params.uid}`,
      valoresAntes: { twoFactorEnabled: true },
      valoresDespues: { twoFactorEnabled: false },
    },
    prevHash
  );

  try {
    const batch = writeBatch(db);
    batch.delete(doc(db, 'admins', params.uid, 'private', 'mfa'));
    batch.update(doc(db, 'admins', params.uid), {
      twoFactorEnabled: false,
      twoFactorUpdatedAt: nowLima,
      actualizadoEn: nowLima,
    });
    writePreparedAuditInBatch(batch, auditPayload);
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `admins/${params.uid}`);
  }
}

export async function verifyOwnMfaChallenge(params: {
  uid: string;
  codeOrBackup: string;
}): Promise<boolean> {
  const mfa = await getOwnMfaPrivate(params.uid);
  if (!mfa || !mfa.enabled) return true;

  const clean = params.codeOrBackup.trim();
  if (/^\d{6}$/.test(clean.replace(/\s+/g, ''))) {
    return verifyTotpCode(mfa.secret, clean);
  }

  // Backup code verification (consumes single-use hash)
  const candidateHash = await sha256Text(clean);
  const idx = mfa.backupHashes.indexOf(candidateHash);
  if (idx === -1) return false;

  const remainingHashes = mfa.backupHashes.filter((_, i) => i !== idx);
  await updateDoc(doc(db, 'admins', params.uid, 'private', 'mfa'), {
    backupHashes: remainingHashes,
  });
  return true;
}
