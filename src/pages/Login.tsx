import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Eye, EyeOff, Lock, Mail, ShieldAlert, Zap } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { getDefaultRouteForRole } from '../config/permissions';
import { Button } from '../components/ui';

export default function Login() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const { user, userRole, loadingAuth, mustChangePassword, loginWithEmail, getLockoutStatus } =
    useAuth();
  const navigate = useNavigate();

  const lockout = getLockoutStatus(email);

  useEffect(() => {
    if (!loadingAuth && user && userRole) {
      if (mustChangePassword) {
        navigate('/cambiar-contrasena', { replace: true });
      } else {
        navigate(getDefaultRouteForRole(userRole), { replace: true });
      }
    }
  }, [user, userRole, loadingAuth, mustChangePassword, navigate]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.trim() || !password) return;

    const currentLockout = getLockoutStatus(email);
    if (currentLockout.isLocked) {
      setError(
        `Acceso bloqueado temporalmente por seguridad. Intente nuevamente en ${currentLockout.remainingMinutes} minuto(s).`
      );
      return;
    }

    try {
      setSubmitting(true);
      setError('');
      await loginWithEmail(email, password);
    } catch (err: unknown) {
      setError(
        err instanceof Error
          ? err.message
          : 'Credenciales inválidas. Verifique su correo y contraseña.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#0B0E14] flex flex-col justify-center px-4 py-12 sm:px-6 lg:px-8">
      <div className="sm:mx-auto sm:w-full sm:max-w-md text-center space-y-3">
        <div className="mx-auto w-12 h-12 rounded-xl bg-[#3B82F6] flex items-center justify-center shadow-lg shadow-blue-950/50">
          <Zap className="h-6 w-6 text-white" />
        </div>
        <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-100">
          MiniHydro PACCHA
        </h1>
        <p className="text-sm text-slate-400">
          Sistema ERP Comunal · Autenticación con Firebase
        </p>
      </div>

      <div className="mt-8 sm:mx-auto sm:w-full sm:max-w-md">
        <div className="glass-card p-6 sm:p-8 shadow-2xl space-y-6">
          {lockout.isLocked && (
            <div className="rounded-lg bg-[#EF4444]/10 border border-[#EF4444]/30 p-3.5 flex items-start gap-3 text-sm text-red-300">
              <ShieldAlert className="w-5 h-5 text-[#EF4444] shrink-0 mt-0.5" />
              <div>
                <p className="font-semibold text-red-200">Cuenta bloqueada temporalmente</p>
                <p className="text-xs text-red-300/90 mt-0.5">
                  Demasiados intentos fallidos. Podrá reintentar en {lockout.remainingMinutes}{' '}
                  minuto(s).
                </p>
              </div>
            </div>
          )}

          <form className="space-y-5" onSubmit={handleSubmit} noValidate>
            <div className="space-y-1.5">
              <label htmlFor="login-email" className="block text-sm font-medium text-slate-300">
                Correo electrónico
              </label>
              <div className="relative">
                <Mail className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="login-email"
                  type="email"
                  autoComplete="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="usuario@paccha.org"
                  className="w-full rounded-lg border border-slate-700 bg-[#0B0E14] pl-10 pr-3 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-[#3B82F6] focus:border-transparent"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="login-password" className="block text-sm font-medium text-slate-300">
                Contraseña
              </label>
              <div className="relative">
                <Lock className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="login-password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="current-password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••••"
                  className="w-full rounded-lg border border-slate-700 bg-[#0B0E14] pl-10 pr-10 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-[#3B82F6] focus:border-transparent"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-200"
                  aria-label={showPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {error && (
              <div
                className="rounded-lg bg-[#EF4444]/10 border border-[#EF4444]/30 px-3.5 py-2.5 text-sm text-red-300"
                role="alert"
              >
                {error}
              </div>
            )}

            <Button
              type="submit"
              disabled={submitting || !email.trim() || !password || lockout.isLocked}
              className="w-full py-2.5"
            >
              {submitting ? 'Verificando acceso...' : 'Iniciar sesión'}
            </Button>
          </form>

          <div className="pt-4 border-t border-slate-800 text-xs text-slate-500 text-center">
            Sesión protegida · Cierre automático tras 30 minutos de inactividad
          </div>
        </div>
      </div>
    </div>
  );
}
