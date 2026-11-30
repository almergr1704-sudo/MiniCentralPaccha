import React, { useState } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { KeyRound, LogOut, RefreshCw, ShieldAlert, ShieldCheck } from 'lucide-react';
import { toast } from 'react-hot-toast';
import { useAuth } from '../../contexts/AuthContext';
import { verifyOwnMfaChallenge } from '../../services/usersService';
import { LoadingState } from '../ui/StateViews';
import { Button } from '../ui';

export function AuthGuard({ children }: { children: React.ReactNode }) {
  const {
    user,
    userRole,
    claimMissing,
    loadingAuth,
    mustChangePassword,
    twoFactorEnabled,
    twoFactorVerified,
    markTwoFactorVerified,
    authError,
    refreshSessionClaims,
    logout,
  } = useAuth();
  const location = useLocation();

  const [totpCode, setTotpCode] = useState('');
  const [verifying2FA, setVerifying2FA] = useState(false);

  if (loadingAuth) {
    return (
      <div className="min-h-screen bg-[#0B0E14] flex items-center justify-center p-6">
        <LoadingState
          title="Verificando sesión"
          description="Validando credenciales y permisos en Firebase Authentication..."
        />
      </div>
    );
  }

  if (!user) {
    return <Navigate to="/login" state={{ from: location }} replace />;
  }

  if (claimMissing || !userRole) {
    return (
      <div className="min-h-screen bg-[#0B0E14] flex items-center justify-center p-6">
        <div className="glass-card max-w-lg w-full p-8 text-center space-y-5">
          <div className="mx-auto w-14 h-14 rounded-full bg-amber-500/10 border border-amber-500/30 flex items-center justify-center">
            <ShieldAlert className="w-7 h-7 text-amber-400" />
          </div>
          <div className="space-y-2">
            <h1 className="text-xl font-bold text-slate-100">Rol de acceso pendiente</h1>
            <p className="text-sm text-slate-400 leading-relaxed">
              {authError ||
                'Tu cuenta autenticada aún no tiene asignado el custom claim "role" en Firebase Authentication. Solicita al administrador asignar tu rol para habilitar los módulos.'}
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
            <Button
              variant="outline"
              onClick={() => void refreshSessionClaims()}
              className="gap-2"
            >
              <RefreshCw className="w-4 h-4" />
              Reintentar verificación
            </Button>
            <Button variant="danger" onClick={() => void logout('manual')} className="gap-2">
              <LogOut className="w-4 h-4" />
              Cerrar sesión
            </Button>
          </div>
        </div>
      </div>
    );
  }

  if (mustChangePassword && location.pathname !== '/cambiar-contrasena') {
    return <Navigate to="/cambiar-contrasena" replace />;
  }

  // Two-factor verification gate for ADMIN & TESORERO when enrolled
  if (twoFactorEnabled && !twoFactorVerified) {
    const handleVerify2FA = async (e: React.FormEvent) => {
      e.preventDefault();
      if (!totpCode.trim()) return;
      setVerifying2FA(true);
      try {
        const ok = await verifyOwnMfaChallenge({
          uid: user.uid,
          codeOrBackup: totpCode,
        });
        if (!ok) {
          toast.error('Código 2FA o código de respaldo inválido.');
          return;
        }
        toast.success('Verificación en dos pasos confirmada.');
        markTwoFactorVerified();
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'Error al validar código 2FA.');
      } finally {
        setVerifying2FA(false);
      }
    };

    return (
      <div className="min-h-screen bg-[#0B0E14] flex items-center justify-center p-6">
        <div className="glass-card max-w-md w-full p-8 space-y-6 border-[#3B82F6]/30">
          <div className="flex items-center gap-3">
            <div className="w-12 h-12 rounded-xl bg-[#3B82F6]/15 border border-[#3B82F6]/30 flex items-center justify-center text-[#3B82F6]">
              <ShieldCheck className="w-6 h-6" />
            </div>
            <div>
              <h1 className="text-lg font-bold text-slate-100">Verificación en Dos Pasos (2FA)</h1>
              <p className="text-xs text-slate-400">
                Cuenta protegida ({userRole}) · {user.email}
              </p>
            </div>
          </div>

          <p className="text-sm text-slate-300 leading-relaxed">
            Ingresa el código TOTP de 6 dígitos generado por tu aplicación autenticadora o un código de respaldo de un solo uso.
          </p>

          <form onSubmit={(e) => void handleVerify2FA(e)} className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-slate-400 mb-1.5">
                Código TOTP (6 dígitos) o Respaldo (XXXX-XXXX)
              </label>
              <div className="relative">
                <KeyRound className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  autoFocus
                  required
                  value={totpCode}
                  onChange={(e) => setTotpCode(e.target.value.toUpperCase())}
                  placeholder="123456"
                  maxLength={12}
                  className="w-full pl-9 pr-3 py-2.5 bg-[#0B0E14] border border-slate-700 rounded-lg text-base font-mono tracking-widest text-slate-100 text-center"
                />
              </div>
            </div>

            <div className="flex items-center justify-between gap-3 pt-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => void logout('manual')}
                className="gap-1.5"
              >
                <LogOut className="w-4 h-4" />
                <span>Salir</span>
              </Button>
              <Button type="submit" disabled={verifying2FA} className="flex-1">
                {verifying2FA ? 'Validando...' : 'Verificar y Acceder'}
              </Button>
            </div>
          </form>
        </div>
      </div>
    );
  }

  return <>{children}</>;
}
