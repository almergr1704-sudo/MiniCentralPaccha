import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AlertTriangle, Eye, EyeOff, KeyRound, ShieldCheck } from 'lucide-react';
import { toast } from 'react-hot-toast';
import { useAuth } from '../contexts/AuthContext';
import { getDefaultRouteForRole } from '../config/permissions';
import { PasswordPolicySchema } from '../schemas';
import {
  evaluatePasswordStrength,
  PasswordStrengthIndicator,
} from '../components/PasswordStrengthIndicator';
import { Button, Card, CardContent, CardHeader, CardTitle } from '../components/ui';

export default function ChangePassword() {
  const { user, userRole, mustChangePassword, changeOwnPassword, logout } = useAuth();
  const navigate = useNavigate();

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPasswords, setShowPasswords] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const strength = evaluatePasswordStrength(newPassword);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    const parsed = PasswordPolicySchema.safeParse(newPassword);
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message || 'La contraseña no cumple los requisitos.');
      return;
    }

    if (newPassword !== confirmPassword) {
      setError('La confirmación no coincide con la nueva contraseña.');
      return;
    }

    try {
      setSubmitting(true);
      await changeOwnPassword(currentPassword, newPassword);
      toast.success('Contraseña actualizada correctamente.');
      navigate(getDefaultRouteForRole(userRole), { replace: true });
    } catch (err: unknown) {
      const msg =
        err instanceof Error && err.message.includes('auth/wrong-password')
          ? 'La contraseña actual ingresada es incorrecta.'
          : err instanceof Error && err.message.includes('auth/invalid-credential')
          ? 'La contraseña actual ingresada es incorrecta.'
          : err instanceof Error
          ? err.message
          : 'No se pudo actualizar la contraseña.';
      setError(msg);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="max-w-xl mx-auto py-4 space-y-6">
      {mustChangePassword && (
        <div className="glass-card p-4 border-[#F59E0B]/40 bg-[#F59E0B]/10 flex items-start gap-3">
          <AlertTriangle className="w-5 h-5 text-[#F59E0B] shrink-0 mt-0.5" />
          <div className="space-y-1">
            <h2 className="text-sm font-semibold text-amber-200">
              Cambio obligatorio de contraseña
            </h2>
            <p className="text-xs text-amber-200/80 leading-relaxed">
              Por seguridad de primer ingreso, debes definir una nueva contraseña personal antes de
              acceder a los módulos del sistema.
            </p>
          </div>
        </div>
      )}

      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="p-2 rounded-lg bg-[#3B82F6]/15 border border-[#3B82F6]/30 text-[#3B82F6]">
              <KeyRound className="w-5 h-5" />
            </div>
            <div>
              <CardTitle>Actualizar contraseña</CardTitle>
              <p className="text-xs text-slate-400 mt-0.5">{user?.email}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setShowPasswords((v) => !v)}
            className="inline-flex items-center gap-1.5 text-xs text-slate-400 hover:text-slate-200"
          >
            {showPasswords ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
            <span>{showPasswords ? 'Ocultar' : 'Mostrar'}</span>
          </button>
        </CardHeader>

        <CardContent>
          <form onSubmit={handleSubmit} className="space-y-5">
            <div className="space-y-1.5">
              <label htmlFor="current-password" className="block text-sm font-medium text-slate-300">
                Contraseña actual
              </label>
              <input
                id="current-password"
                type={showPasswords ? 'text' : 'password'}
                required
                autoComplete="current-password"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-[#0B0E14] px-3.5 py-2.5 text-sm text-slate-100 focus:outline-none focus:ring-2 focus:ring-[#3B82F6]"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="new-password" className="block text-sm font-medium text-slate-300">
                Nueva contraseña
              </label>
              <input
                id="new-password"
                type={showPasswords ? 'text' : 'password'}
                required
                autoComplete="new-password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-[#0B0E14] px-3.5 py-2.5 text-sm text-slate-100 focus:outline-none focus:ring-2 focus:ring-[#3B82F6]"
              />
              <PasswordStrengthIndicator passwordStr={newPassword} className="pt-1" />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="confirm-password" className="block text-sm font-medium text-slate-300">
                Confirmar nueva contraseña
              </label>
              <input
                id="confirm-password"
                type={showPasswords ? 'text' : 'password'}
                required
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-[#0B0E14] px-3.5 py-2.5 text-sm text-slate-100 focus:outline-none focus:ring-2 focus:ring-[#3B82F6]"
              />
            </div>

            {error && (
              <div
                className="rounded-lg bg-[#EF4444]/10 border border-[#EF4444]/30 px-3.5 py-2.5 text-sm text-red-300"
                role="alert"
              >
                {error}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
              {mustChangePassword ? (
                <Button type="button" variant="outline" onClick={() => void logout('manual')}>
                  Cerrar sesión
                </Button>
              ) : (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => navigate(getDefaultRouteForRole(userRole))}
                >
                  Volver
                </Button>
              )}

              <Button
                type="submit"
                variant="success"
                disabled={submitting || !currentPassword || !strength.isValid || !confirmPassword}
                className="gap-2"
              >
                <ShieldCheck className="w-4 h-4" />
                {submitting ? 'Guardando...' : 'Guardar nueva contraseña'}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
