import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import {
  EmailAuthProvider,
  getIdTokenResult,
  onAuthStateChanged,
  reauthenticateWithCredential,
  signInWithEmailAndPassword,
  signOut,
  updatePassword,
  User,
} from 'firebase/auth';
import { doc, getDoc, updateDoc } from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../lib/firebase';
import { getLimaIsoTimestamp } from '../lib/timezone';
import { AdminProfile, AdminProfileSchema, PasswordPolicySchema, RoleEnum, UserRole } from '../schemas';
import { appendAuditLog } from '../services/auditService';

const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_DURATION_MS = 15 * 60 * 1000; // 15 minutos
const INACTIVITY_TIMEOUT_MS = 30 * 60 * 1000; // 30 minutos
const WARNING_BEFORE_MS = 2 * 60 * 1000; // Aviso 2 minutos antes (a los 28 min)
const ATTEMPTS_STORAGE_KEY = 'minihydro_login_attempts_v1';
const TWO_FA_SESSION_PREFIX = 'minihydro_2fa_verified_';

interface AttemptRecord {
  count: number;
  lockedUntil: number | null;
}

interface AuthContextValue {
  user: User | null;
  profile: AdminProfile | null;
  userRole: UserRole | null;
  mustChangePassword: boolean;
  twoFactorEnabled: boolean;
  twoFactorVerified: boolean;
  claimMissing: boolean;
  loadingAuth: boolean;
  authError: string | null;
  inactivityWarningSeconds: number | null;
  loginWithEmail: (email: string, password: string) => Promise<void>;
  logout: (reason?: 'manual' | 'inactivity') => Promise<void>;
  changeOwnPassword: (currentPassword: string, newPassword: string) => Promise<void>;
  getLockoutStatus: (email: string) => { isLocked: boolean; remainingMinutes: number };
  staySignedIn: () => void;
  refreshSessionClaims: () => Promise<void>;
  markTwoFactorVerified: () => void;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

function readAttemptsMap(): Record<string, AttemptRecord> {
  try {
    const raw = localStorage.getItem(ATTEMPTS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return typeof parsed === 'object' && parsed !== null ? parsed : {};
  } catch {
    return {};
  }
}

function writeAttemptsMap(map: Record<string, AttemptRecord>): void {
  try {
    localStorage.setItem(ATTEMPTS_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota errors
  }
}

function read2FAVerified(uid: string): boolean {
  try {
    return sessionStorage.getItem(`${TWO_FA_SESSION_PREFIX}${uid}`) === 'true';
  } catch {
    return false;
  }
}

function write2FAVerified(uid: string, verified: boolean): void {
  try {
    if (verified) {
      sessionStorage.setItem(`${TWO_FA_SESSION_PREFIX}${uid}`, 'true');
    } else {
      sessionStorage.removeItem(`${TWO_FA_SESSION_PREFIX}${uid}`);
    }
  } catch {
    // Ignore sessionStorage errors
  }
}

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<AdminProfile | null>(null);
  const [userRole, setUserRole] = useState<UserRole | null>(null);
  const [mustChangePassword, setMustChangePassword] = useState(false);
  const [twoFactorEnabled, setTwoFactorEnabled] = useState(false);
  const [twoFactorVerified, setTwoFactorVerified] = useState(false);
  const [claimMissing, setClaimMissing] = useState(false);
  const [loadingAuth, setLoadingAuth] = useState(true);
  const [authError, setAuthError] = useState<string | null>(null);
  const [inactivityWarningSeconds, setInactivityWarningSeconds] = useState<number | null>(null);

  const lastActivityRef = useRef<number>(Date.now());
  const warningActiveRef = useRef<boolean>(false);

  const loadUserIdentity = useCallback(async (firebaseUser: User, forceRefresh = false) => {
    setAuthError(null);
    const tokenResult = await getIdTokenResult(firebaseUser, forceRefresh);
    const rawClaimRole = tokenResult.claims?.role;
    const parsedClaimRole = RoleEnum.safeParse(rawClaimRole);

    if (!parsedClaimRole.success) {
      setClaimMissing(true);
      setUserRole(null);
      setProfile(null);
      setMustChangePassword(false);
      setTwoFactorEnabled(false);
      setTwoFactorVerified(false);
      return;
    }

    const claimRole = parsedClaimRole.data;
    setClaimMissing(false);
    setUserRole(claimRole);

    const adminPath = `admins/${firebaseUser.uid}`;
    try {
      const snap = await getDoc(doc(db, 'admins', firebaseUser.uid));
      if (snap.exists()) {
        const data = snap.data();
        const parsedProfile = AdminProfileSchema.safeParse({
          ...data,
          uid: firebaseUser.uid,
          role: claimRole,
        });

        if (parsedProfile.success) {
          if (parsedProfile.data.estado === 'INACTIVO') {
            await signOut(auth);
            setAuthError('Acceso no habilitado. Consulte con el administrador.');
            setUser(null);
            setProfile(null);
            setUserRole(null);
            setTwoFactorEnabled(false);
            setTwoFactorVerified(false);
            return;
          }
          const is2FA =
            (claimRole === 'ADMIN' || claimRole === 'TESORERO') &&
            Boolean(parsedProfile.data.twoFactorEnabled);
          setProfile(parsedProfile.data);
          setMustChangePassword(Boolean(parsedProfile.data.mustChangePassword));
          setTwoFactorEnabled(is2FA);
          setTwoFactorVerified(!is2FA || read2FAVerified(firebaseUser.uid));
          return;
        }

        const is2FA =
          (claimRole === 'ADMIN' || claimRole === 'TESORERO') && Boolean(data?.twoFactorEnabled);
        setMustChangePassword(Boolean(data?.mustChangePassword));
        setTwoFactorEnabled(is2FA);
        setTwoFactorVerified(!is2FA || read2FAVerified(firebaseUser.uid));
      } else {
        setProfile({
          uid: firebaseUser.uid,
          email: firebaseUser.email || '',
          role: claimRole,
          nombres: firebaseUser.displayName || 'Usuario',
          apellidos: '',
          mustChangePassword: false,
          estado: 'ACTIVO',
        });
        setMustChangePassword(false);
        setTwoFactorEnabled(false);
        setTwoFactorVerified(true);
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.GET, adminPath);
    }
  }, []);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (firebaseUser) => {
      if (!firebaseUser) {
        setUser(null);
        setProfile(null);
        setUserRole(null);
        setMustChangePassword(false);
        setTwoFactorEnabled(false);
        setTwoFactorVerified(false);
        setClaimMissing(false);
        setInactivityWarningSeconds(null);
        setLoadingAuth(false);
        return;
      }

      setLoadingAuth(true);
      setUser(firebaseUser);
      try {
        await loadUserIdentity(firebaseUser, false);
      } catch (err) {
        console.error('Error loading user identity:', err);
        setAuthError('No se pudo verificar el perfil de acceso del usuario.');
      } finally {
        lastActivityRef.current = Date.now();
        setLoadingAuth(false);
      }
    });

    return () => unsubscribe();
  }, [loadUserIdentity]);

  const logout = useCallback(
    async (reason: 'manual' | 'inactivity' = 'manual') => {
      const currentUser = auth.currentUser;
      const currentRole = userRole;
      if (currentUser) {
        write2FAVerified(currentUser.uid, false);
      }
      if (currentUser && currentRole) {
        await appendAuditLog({
          uid: currentUser.uid,
          rol: currentRole,
          usuarioEmail: currentUser.email || undefined,
          accion: 'LOGOUT',
          modulo: 'AUTH',
          documentoAfectado: `admins/${currentUser.uid}`,
          valoresAntes: { sesionActiva: true },
          valoresDespues: { sesionActiva: false, motivo: reason },
        });
      }
      setInactivityWarningSeconds(null);
      setTwoFactorVerified(false);
      warningActiveRef.current = false;
      await signOut(auth);
    },
    [userRole]
  );

  const staySignedIn = useCallback(() => {
    lastActivityRef.current = Date.now();
    warningActiveRef.current = false;
    setInactivityWarningSeconds(null);
  }, []);

  const markTwoFactorVerified = useCallback(() => {
    if (auth.currentUser) {
      write2FAVerified(auth.currentUser.uid, true);
    }
    setTwoFactorVerified(true);
  }, []);

  // Inactivity detection: 30 min timeout, warning 2 min before
  useEffect(() => {
    if (!user) return;

    const resetActivity = () => {
      if (!warningActiveRef.current) {
        lastActivityRef.current = Date.now();
      }
    };

    const events = ['mousedown', 'keydown', 'scroll', 'touchstart'];
    events.forEach((evt) => document.addEventListener(evt, resetActivity, { passive: true }));

    const interval = window.setInterval(() => {
      const elapsed = Date.now() - lastActivityRef.current;
      const remaining = INACTIVITY_TIMEOUT_MS - elapsed;

      if (remaining <= 0) {
        window.clearInterval(interval);
        void logout('inactivity');
      } else if (remaining <= WARNING_BEFORE_MS) {
        warningActiveRef.current = true;
        setInactivityWarningSeconds(Math.ceil(remaining / 1000));
      } else if (warningActiveRef.current) {
        warningActiveRef.current = false;
        setInactivityWarningSeconds(null);
      }
    }, 1000);

    return () => {
      events.forEach((evt) => document.removeEventListener(evt, resetActivity));
      window.clearInterval(interval);
    };
  }, [user, logout]);

  const getLockoutStatus = useCallback((email: string) => {
    const key = email.trim().toLowerCase();
    if (!key) return { isLocked: false, remainingMinutes: 0 };
    const map = readAttemptsMap();
    const record = map[key];
    if (record?.lockedUntil && Date.now() < record.lockedUntil) {
      return {
        isLocked: true,
        remainingMinutes: Math.max(1, Math.ceil((record.lockedUntil - Date.now()) / 60000)),
      };
    }
    return { isLocked: false, remainingMinutes: 0 };
  }, []);

  const loginWithEmail = useCallback(async (email: string, password: string) => {
    const normalizedEmail = email.trim().toLowerCase();
    const map = readAttemptsMap();
    const record = map[normalizedEmail] || { count: 0, lockedUntil: null };

    if (record.lockedUntil && Date.now() < record.lockedUntil) {
      const mins = Math.max(1, Math.ceil((record.lockedUntil - Date.now()) / 60000));
      throw new Error(
        `Acceso bloqueado temporalmente por seguridad. Intente nuevamente en ${mins} minuto(s).`
      );
    }

    try {
      const credential = await signInWithEmailAndPassword(auth, normalizedEmail, password);
      write2FAVerified(credential.user.uid, false);
      delete map[normalizedEmail];
      writeAttemptsMap(map);

      const tokenResult = await getIdTokenResult(credential.user, true);
      const parsedRole = RoleEnum.safeParse(tokenResult.claims?.role);
      if (parsedRole.success) {
        await appendAuditLog({
          uid: credential.user.uid,
          rol: parsedRole.data,
          usuarioEmail: credential.user.email || normalizedEmail,
          accion: 'LOGIN',
          modulo: 'AUTH',
          documentoAfectado: `admins/${credential.user.uid}`,
          valoresAntes: null,
          valoresDespues: { metodo: 'firebase_email_password' },
        });
      }
    } catch (error: unknown) {
      const nextCount = (record.lockedUntil && Date.now() >= record.lockedUntil ? 0 : record.count) + 1;
      const shouldLock = nextCount >= MAX_FAILED_ATTEMPTS;
      map[normalizedEmail] = {
        count: nextCount,
        lockedUntil: shouldLock ? Date.now() + LOCKOUT_DURATION_MS : null,
      };
      writeAttemptsMap(map);

      if (shouldLock) {
        throw new Error(
          'Demasiados intentos fallidos. Acceso bloqueado temporalmente por 15 minutos.'
        );
      }

      if (error instanceof Error && error.message.includes('Acceso bloqueado')) {
        throw error;
      }
      throw new Error('Credenciales inválidas. Verifique su correo y contraseña.');
    }
  }, []);

  const changeOwnPassword = useCallback(
    async (currentPassword: string, newPassword: string) => {
      const currentUser = auth.currentUser;
      if (!currentUser || !currentUser.email) {
        throw new Error('No hay una sesión autenticada válida.');
      }

      const validation = PasswordPolicySchema.safeParse(newPassword);
      if (!validation.success) {
        throw new Error(validation.error.issues[0]?.message || 'La contraseña no cumple la política.');
      }

      if (currentPassword === newPassword) {
        throw new Error('La nueva contraseña debe ser diferente a la contraseña actual.');
      }

      const credential = EmailAuthProvider.credential(currentUser.email, currentPassword);
      await reauthenticateWithCredential(currentUser, credential);
      await updatePassword(currentUser, newPassword);

      const adminRef = doc(db, 'admins', currentUser.uid);
      const nowLima = getLimaIsoTimestamp();

      try {
        await updateDoc(adminRef, {
          mustChangePassword: false,
          actualizadoEn: nowLima,
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `admins/${currentUser.uid}`);
      }

      setMustChangePassword(false);
      setProfile((prev) => (prev ? { ...prev, mustChangePassword: false, actualizadoEn: nowLima } : prev));

      if (userRole && userRole !== 'FISCALIZADOR') {
        await appendAuditLog({
          uid: currentUser.uid,
          rol: userRole,
          usuarioEmail: currentUser.email,
          accion: 'ACTUALIZAR',
          modulo: 'AUTH',
          documentoAfectado: `admins/${currentUser.uid}`,
          valoresAntes: { mustChangePassword: mustChangePassword },
          valoresDespues: { mustChangePassword: false, passwordActualizado: true },
        });
      }
    },
    [mustChangePassword, userRole]
  );

  const refreshSessionClaims = useCallback(async () => {
    if (auth.currentUser) {
      await loadUserIdentity(auth.currentUser, true);
    }
  }, [loadUserIdentity]);

  return (
    <AuthContext.Provider
      value={{
        user,
        profile,
        userRole,
        mustChangePassword,
        twoFactorEnabled,
        twoFactorVerified,
        claimMissing,
        loadingAuth,
        authError,
        inactivityWarningSeconds,
        loginWithEmail,
        logout,
        changeOwnPassword,
        getLockoutStatus,
        staySignedIn,
        refreshSessionClaims,
        markTwoFactorVerified,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth debe usarse dentro de un AuthProvider.');
  }
  return ctx;
}
