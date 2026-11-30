import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Edit3,
  Info,
  KeyRound,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  UserCheck,
  UserX,
  X,
} from 'lucide-react';
import { toast } from 'react-hot-toast';
import { useAuth } from '../contexts/AuthContext';
import { ROLE_LABELS } from '../config/permissions';
import { PasswordPolicySchema, RoleEnum, UserRole } from '../schemas';
import {
  AdminUserRecord,
  createSystemUser,
  resetUserAccess,
  roleRequires2FA,
  subscribeAdminUsers,
  updateSystemUserRoleAndStatus,
} from '../services/usersService';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  EmptyState,
  ErrorState,
  LoadingState,
  useConfirm,
} from '../components/ui';
import { formatLimaDateTime } from '../lib/timezone';

const ALL_ROLES = RoleEnum.options;

function evaluatePasswordStrength(pwd: string): { score: number; label: string; color: string } {
  let score = 0;
  if (pwd.length >= 10) score += 1;
  if (/[A-Z]/.test(pwd)) score += 1;
  if (/[0-9]/.test(pwd)) score += 1;
  if (/[^A-Za-z0-9]/.test(pwd)) score += 1;
  if (pwd.length >= 14) score += 1;

  if (score <= 2) return { score, label: 'Débil', color: 'bg-red-500' };
  if (score === 3) return { score, label: 'Media', color: 'bg-amber-500' };
  if (score === 4) return { score, label: 'Fuerte', color: 'bg-blue-500' };
  return { score, label: 'Excelente', color: 'bg-emerald-500' };
}

export default function Usuarios() {
  const { user, userRole } = useAuth();
  const { confirm } = useConfirm();

  const [users, setUsers] = useState<AdminUserRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState<string>('ALL');

  // Create modal state
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [newEmail, setNewEmail] = useState('');
  const [newNombres, setNewNombres] = useState('');
  const [newApellidos, setNewApellidos] = useState('');
  const [newRole, setNewRole] = useState<UserRole>('OPERATOR');
  const [newPassword, setNewPassword] = useState('');
  const [creating, setCreating] = useState(false);

  // Edit role/status modal
  const [editTarget, setEditTarget] = useState<AdminUserRecord | null>(null);
  const [editNombres, setEditNombres] = useState('');
  const [editApellidos, setEditApellidos] = useState('');
  const [editRole, setEditRole] = useState<UserRole>('OPERATOR');
  const [editEstado, setEditEstado] = useState<'ACTIVO' | 'INACTIVO'>('ACTIVO');
  const [savingEdit, setSavingEdit] = useState(false);

  // Reset access modal
  const [resetTarget, setResetTarget] = useState<AdminUserRecord | null>(null);
  const [sendResetEmail, setSendResetEmail] = useState(true);
  const [forcePasswordChange, setForcePasswordChange] = useState(true);
  const [resetTwoFactor, setResetTwoFactor] = useState(false);
  const [savingReset, setSavingReset] = useState(false);

  const [pendingClaimCommand, setPendingClaimCommand] = useState<{
    email: string;
    role: UserRole;
  } | null>(null);

  useEffect(() => {
    const unsub = subscribeAdminUsers(
      (list) => {
        setUsers(list);
        setLoading(false);
      },
      (err) => {
        setError(err.message);
        setLoading(false);
      }
    );
    return () => unsub();
  }, []);

  const filteredUsers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return users.filter((u) => {
      if (roleFilter !== 'ALL' && u.role !== roleFilter) return false;
      if (!q) return true;
      return (
        u.email.toLowerCase().includes(q) ||
        `${u.nombres} ${u.apellidos}`.toLowerCase().includes(q) ||
        u.uid.toLowerCase().includes(q)
      );
    });
  }, [users, search, roleFilter]);

  const stats = useMemo(() => {
    const active = users.filter((u) => u.estado === 'ACTIVO').length;
    const mustChange = users.filter((u) => u.mustChangePassword).length;
    const privileged2FA = users.filter((u) => roleRequires2FA(u.role));
    const enabled2FA = privileged2FA.filter((u) => u.twoFactorEnabled).length;
    return {
      total: users.length,
      active,
      mustChange,
      privilegedCount: privileged2FA.length,
      enabled2FA,
    };
  }, [users]);

  const passwordStrength = evaluatePasswordStrength(newPassword);

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !userRole) return;

    const pwdCheck = PasswordPolicySchema.safeParse(newPassword);
    if (!pwdCheck.success) {
      toast.error(pwdCheck.error.issues[0]?.message || 'Contraseña inválida.');
      return;
    }

    setCreating(true);
    try {
      const res = await createSystemUser(
        {
          email: newEmail,
          password: newPassword,
          nombres: newNombres,
          apellidos: newApellidos,
          role: newRole,
        },
        { uid: user.uid, role: userRole, email: user.email || undefined }
      );
      setPendingClaimCommand({ email: res.email, role: newRole });
      toast.success('Cuenta creada en Auth y /admins. Ejecuta el script local para asignar el custom claim.');
      setShowCreateModal(false);
      setNewEmail('');
      setNewNombres('');
      setNewApellidos('');
      setNewPassword('');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Error al crear cuenta.');
    } finally {
      setCreating(false);
    }
  };

  const openEditModal = (u: AdminUserRecord) => {
    setEditTarget(u);
    setEditNombres(u.nombres);
    setEditApellidos(u.apellidos);
    setEditRole(u.role);
    setEditEstado(u.estado);
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !userRole || !editTarget) return;

    setSavingEdit(true);
    try {
      await updateSystemUserRoleAndStatus({
        target: editTarget,
        role: editRole,
        estado: editEstado,
        nombres: editNombres,
        apellidos: editApellidos,
        actor: { uid: user.uid, role: userRole, email: user.email || undefined },
      });
      if (editRole !== editTarget.role) {
        setPendingClaimCommand({ email: editTarget.email, role: editRole });
      }
      toast.success('Perfil y rol actualizados correctamente.');
      setEditTarget(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Error al actualizar usuario.');
    } finally {
      setSavingEdit(false);
    }
  };

  const handleQuickToggleActive = async (u: AdminUserRecord) => {
    if (!user || !userRole) return;
    const nextEstado = u.estado === 'ACTIVO' ? 'INACTIVO' : 'ACTIVO';
    const ok = await confirm({
      title: nextEstado === 'INACTIVO' ? 'Desactivar Cuenta' : 'Reactivar Cuenta',
      message: `¿Confirmas cambiar el estado de ${u.email} a ${nextEstado}?`,
      variant: nextEstado === 'INACTIVO' ? 'danger' : 'default',
    });
    if (!ok) return;

    try {
      await updateSystemUserRoleAndStatus({
        target: u,
        role: u.role,
        estado: nextEstado,
        nombres: u.nombres,
        apellidos: u.apellidos,
        actor: { uid: user.uid, role: userRole, email: user.email || undefined },
      });
      toast.success(`Cuenta marcada como ${nextEstado}.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Error al cambiar estado.');
    }
  };

  const openResetModal = (u: AdminUserRecord) => {
    setResetTarget(u);
    setSendResetEmail(true);
    setForcePasswordChange(true);
    setResetTwoFactor(false);
  };

  const handleConfirmReset = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !userRole || !resetTarget) return;
    if (!sendResetEmail && !forcePasswordChange && !resetTwoFactor) {
      toast.error('Seleccione al menos una acción de restablecimiento.');
      return;
    }

    setSavingReset(true);
    try {
      await resetUserAccess({
        target: resetTarget,
        sendResetEmail,
        forcePasswordChange,
        resetTwoFactor,
        actor: { uid: user.uid, role: userRole, email: user.email || undefined },
      });
      toast.success('Acceso restablecido y registrado en auditoría.');
      setResetTarget(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Error al restablecer acceso.');
    } finally {
      setSavingReset(false);
    }
  };

  if (loading) {
    return (
      <LoadingState
        title="Cargando Usuarios"
        description="Consultando perfiles operativos y permisos RBAC..."
      />
    );
  }

  if (error) {
    return <ErrorState description={error} onRetry={() => window.location.reload()} />;
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold text-slate-100 flex items-center gap-2.5">
            <ShieldCheck className="w-6 h-6 text-[#3B82F6]" />
            <span>Gestión de Usuarios y Roles (RBAC)</span>
          </h2>
          <p className="text-sm text-slate-400 mt-1">
            Creación de cuentas en Firebase Authentication, asignación de roles, control 2FA (ADMIN / TESORERO) y restablecimiento de acceso.
          </p>
        </div>

        <Button type="button" onClick={() => setShowCreateModal(true)} className="gap-2">
          <Plus className="w-4 h-4" />
          <span>Nuevo Usuario</span>
        </Button>
      </div>

      {/* Local Admin SDK Script Guide for Custom Claim Assignment */}
      {pendingClaimCommand && (
        <div className="p-4 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs space-y-2">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-2.5 text-amber-200">
              <Info className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
              <div>
                <p className="font-semibold">
                  Asignar Custom Claim localmente con Firebase Admin SDK
                </p>
                <p className="text-amber-300/80 mt-0.5">
                  Ejecuta en tu terminal local (con <span className="font-mono">GOOGLE_APPLICATION_CREDENTIALS</span> apuntando a tu cuenta de servicio) para aplicar el rol en Firebase Authentication:
                </p>
                <pre className="mt-2 p-2.5 rounded-lg bg-[#0B0E14] border border-slate-800 font-mono text-[11px] text-emerald-300 overflow-x-auto select-all">
                  {`node scripts/set-claims.mjs --email=${pendingClaimCommand.email} --role=${pendingClaimCommand.role}`}
                </pre>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setPendingClaimCommand(null)}
              className="text-slate-400 hover:text-slate-100"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-slate-400">Total Cuentas</p>
            <p className="text-2xl font-bold font-mono text-slate-100 mt-1 tabular-nums">
              {stats.total}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-slate-400">Cuentas Activas</p>
            <p className="text-2xl font-bold font-mono text-emerald-400 mt-1 tabular-nums">
              {stats.active}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-slate-400">2FA Activo (Admin/Tesorero)</p>
            <p className="text-2xl font-bold font-mono text-blue-400 mt-1 tabular-nums">
              {stats.enabled2FA} / {stats.privilegedCount}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-slate-400">Primer Cambio Pendiente</p>
            <p className="text-2xl font-bold font-mono text-amber-400 mt-1 tabular-nums">
              {stats.mustChange}
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Filters */}
      <Card>
        <CardContent className="p-4 flex flex-col sm:flex-row gap-3">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar por nombre, correo o UID..."
              className="w-full pl-9 pr-3 py-2 bg-[#0B0E14] border border-slate-700 rounded-lg text-sm text-slate-100"
            />
          </div>
          <select
            value={roleFilter}
            onChange={(e) => setRoleFilter(e.target.value)}
            className="px-3 py-2 bg-[#0B0E14] border border-slate-700 rounded-lg text-sm text-slate-100"
          >
            <option value="ALL">Todos los roles</option>
            {ALL_ROLES.map((r) => (
              <option key={r} value={r}>
                {ROLE_LABELS[r]}
              </option>
            ))}
          </select>
        </CardContent>
      </Card>

      {/* Users Table */}
      <Card>
        <CardHeader className="py-4">
          <CardTitle>Operadores y Miembros Autorizados ({filteredUsers.length})</CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          {filteredUsers.length === 0 ? (
            <div className="p-6">
              <EmptyState
                title="Sin usuarios que coincidan"
                description="Ajusta el filtro de búsqueda o crea una nueva cuenta."
              />
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-800 bg-slate-900/60 text-[11px] uppercase text-slate-400">
                    <th className="py-3 px-4">Usuario / Correo</th>
                    <th className="py-3 px-4">Rol</th>
                    <th className="py-3 px-4">Estado</th>
                    <th className="py-3 px-4">2FA (TOTP)</th>
                    <th className="py-3 px-4">Clave</th>
                    <th className="py-3 px-4">Actualizado</th>
                    <th className="py-3 px-4 text-right">Acciones</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70 text-xs">
                  {filteredUsers.map((u) => {
                    const requires2FA = roleRequires2FA(u.role);
                    return (
                      <tr key={u.uid} className="hover:bg-slate-800/30">
                        <td className="py-3 px-4">
                          <p className="font-semibold text-slate-100">
                            {u.nombres} {u.apellidos}
                          </p>
                          <p className="text-slate-400">{u.email}</p>
                          <p className="font-mono text-[10px] text-slate-500 mt-0.5">{u.uid}</p>
                        </td>
                        <td className="py-3 px-4">
                          <Badge variant="info">{ROLE_LABELS[u.role]}</Badge>
                        </td>
                        <td className="py-3 px-4">
                          <Badge variant={u.estado === 'ACTIVO' ? 'success' : 'danger'}>
                            {u.estado}
                          </Badge>
                        </td>
                        <td className="py-3 px-4">
                          {requires2FA ? (
                            u.twoFactorEnabled ? (
                              <Badge variant="success">Activo</Badge>
                            ) : (
                              <Badge variant="warning">Recomendado / Sin activar</Badge>
                            )
                          ) : (
                            <span className="text-slate-500">No requerido</span>
                          )}
                        </td>
                        <td className="py-3 px-4">
                          {u.mustChangePassword ? (
                            <Badge variant="warning">Debe cambiar</Badge>
                          ) : (
                            <Badge variant="default">Vigente</Badge>
                          )}
                        </td>
                        <td className="py-3 px-4 text-slate-400 font-mono">
                          {u.actualizadoEn ? formatLimaDateTime(u.actualizadoEn) : '—'}
                        </td>
                        <td className="py-3 px-4 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={() => openEditModal(u)}
                              title="Editar rol y datos"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={() => openResetModal(u)}
                              title="Restablecer acceso / 2FA"
                            >
                              <KeyRound className="w-3.5 h-3.5 text-amber-400" />
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant={u.estado === 'ACTIVO' ? 'danger' : 'success'}
                              disabled={u.uid === user?.uid}
                              onClick={() => void handleQuickToggleActive(u)}
                              title={u.estado === 'ACTIVO' ? 'Desactivar cuenta' : 'Activar cuenta'}
                            >
                              {u.estado === 'ACTIVO' ? (
                                <UserX className="w-3.5 h-3.5" />
                              ) : (
                                <UserCheck className="w-3.5 h-3.5" />
                              )}
                            </Button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Create User Modal */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="glass-card max-w-lg w-full p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <h3 className="text-base font-bold text-slate-100">Crear Nueva Cuenta de Acceso</h3>
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                className="text-slate-400 hover:text-slate-100"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={(e) => void handleCreateUser(e)} className="space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-400 mb-1">Nombres *</label>
                  <input
                    type="text"
                    required
                    value={newNombres}
                    onChange={(e) => setNewNombres(e.target.value)}
                    className="w-full px-3 py-2 bg-[#0B0E14] border border-slate-700 rounded-lg text-sm text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-slate-400 mb-1">Apellidos *</label>
                  <input
                    type="text"
                    required
                    value={newApellidos}
                    onChange={(e) => setNewApellidos(e.target.value)}
                    className="w-full px-3 py-2 bg-[#0B0E14] border border-slate-700 rounded-lg text-sm text-slate-100"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-400 mb-1">Correo Electrónico *</label>
                  <input
                    type="email"
                    required
                    value={newEmail}
                    onChange={(e) => setNewEmail(e.target.value)}
                    placeholder="usuario@paccha.pe"
                    className="w-full px-3 py-2 bg-[#0B0E14] border border-slate-700 rounded-lg text-sm text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-slate-400 mb-1">Rol Asignado *</label>
                  <select
                    value={newRole}
                    onChange={(e) => setNewRole(e.target.value as UserRole)}
                    className="w-full px-3 py-2 bg-[#0B0E14] border border-slate-700 rounded-lg text-sm text-slate-100"
                  >
                    {ALL_ROLES.map((r) => (
                      <option key={r} value={r}>
                        {ROLE_LABELS[r]}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-slate-400 mb-1">
                  Contraseña Temporal * (obligará cambio en primer ingreso)
                </label>
                <input
                  type="password"
                  required
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="Mín. 10 chars, mayúscula, número y símbolo"
                  className="w-full px-3 py-2 bg-[#0B0E14] border border-slate-700 rounded-lg text-sm text-slate-100"
                />
                {newPassword && (
                  <div className="mt-2 space-y-1">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-slate-400">Fortaleza de contraseña</span>
                      <span className="font-semibold text-slate-200">{passwordStrength.label}</span>
                    </div>
                    <div className="h-1.5 w-full rounded-full bg-slate-800 overflow-hidden">
                      <div
                        className={`h-full transition-all ${passwordStrength.color}`}
                        style={{ width: `${(passwordStrength.score / 5) * 100}%` }}
                      />
                    </div>
                  </div>
                )}
              </div>

              {roleRequires2FA(newRole) && (
                <div className="p-3 rounded-lg bg-[#3B82F6]/10 border border-[#3B82F6]/30 text-blue-200 flex items-start gap-2">
                  <ShieldCheck className="w-4 h-4 text-[#3B82F6] shrink-0 mt-0.5" />
                  <span>
                    El rol <strong>{ROLE_LABELS[newRole]}</strong> habilita verificación en dos pasos (TOTP 2FA) desde Configuración → Seguridad.
                  </span>
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-800">
                <Button type="button" variant="outline" onClick={() => setShowCreateModal(false)}>
                  Cancelar
                </Button>
                <Button type="submit" disabled={creating}>
                  {creating ? 'Creando...' : 'Crear Cuenta'}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit Role / Profile Modal */}
      {editTarget && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="glass-card max-w-md w-full p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <h3 className="text-base font-bold text-slate-100">Editar Rol y Perfil</h3>
              <button
                type="button"
                onClick={() => setEditTarget(null)}
                className="text-slate-400 hover:text-slate-100"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={(e) => void handleSaveEdit(e)} className="space-y-4 text-xs">
              <p className="text-slate-400 font-mono">{editTarget.email}</p>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-400 mb-1">Nombres</label>
                  <input
                    type="text"
                    required
                    value={editNombres}
                    onChange={(e) => setEditNombres(e.target.value)}
                    className="w-full px-3 py-2 bg-[#0B0E14] border border-slate-700 rounded-lg text-sm text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-slate-400 mb-1">Apellidos</label>
                  <input
                    type="text"
                    required
                    value={editApellidos}
                    onChange={(e) => setEditApellidos(e.target.value)}
                    className="w-full px-3 py-2 bg-[#0B0E14] border border-slate-700 rounded-lg text-sm text-slate-100"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-400 mb-1">Rol</label>
                  <select
                    value={editRole}
                    onChange={(e) => setEditRole(e.target.value as UserRole)}
                    className="w-full px-3 py-2 bg-[#0B0E14] border border-slate-700 rounded-lg text-sm text-slate-100"
                  >
                    {ALL_ROLES.map((r) => (
                      <option key={r} value={r}>
                        {ROLE_LABELS[r]}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-slate-400 mb-1">Estado</label>
                  <select
                    value={editEstado}
                    onChange={(e) => setEditEstado(e.target.value as 'ACTIVO' | 'INACTIVO')}
                    className="w-full px-3 py-2 bg-[#0B0E14] border border-slate-700 rounded-lg text-sm text-slate-100"
                  >
                    <option value="ACTIVO">ACTIVO</option>
                    <option value="INACTIVO">INACTIVO</option>
                  </select>
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-800">
                <Button type="button" variant="outline" onClick={() => setEditTarget(null)}>
                  Cancelar
                </Button>
                <Button type="submit" disabled={savingEdit}>
                  {savingEdit ? 'Guardando...' : 'Guardar Cambios'}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Reset Access Modal */}
      {resetTarget && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="glass-card max-w-md w-full p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div className="flex items-center gap-2">
                <RefreshCw className="w-4 h-4 text-amber-400" />
                <h3 className="text-base font-bold text-slate-100">Restablecer Acceso</h3>
              </div>
              <button
                type="button"
                onClick={() => setResetTarget(null)}
                className="text-slate-400 hover:text-slate-100"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={(e) => void handleConfirmReset(e)} className="space-y-3 text-xs">
              <p className="text-slate-300">
                Cuenta seleccionada: <strong className="text-slate-100">{resetTarget.email}</strong>
              </p>

              <label className="flex items-center gap-2.5 p-2.5 rounded-lg bg-[#0B0E14] border border-slate-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={sendResetEmail}
                  onChange={(e) => setSendResetEmail(e.target.checked)}
                />
                <span>Enviar correo de restablecimiento de contraseña (Firebase Auth)</span>
              </label>

              <label className="flex items-center gap-2.5 p-2.5 rounded-lg bg-[#0B0E14] border border-slate-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={forcePasswordChange}
                  onChange={(e) => setForcePasswordChange(e.target.checked)}
                />
                <span>Exigir cambio de contraseña en el próximo ingreso (mustChangePassword)</span>
              </label>

              {roleRequires2FA(resetTarget.role) && (
                <label className="flex items-center gap-2.5 p-2.5 rounded-lg bg-[#0B0E14] border border-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={resetTwoFactor}
                    onChange={(e) => setResetTwoFactor(e.target.checked)}
                  />
                  <span className="text-amber-300">
                    Desactivar temporalmente 2FA (permite al usuario re-vincular su autenticador)
                  </span>
                </label>
              )}

              <div className="p-2.5 rounded-lg bg-slate-900 border border-slate-800 text-slate-400 flex items-start gap-2">
                <ShieldAlert className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
                <span>Todas las acciones quedan registradas en auditLogs.</span>
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-800">
                <Button type="button" variant="outline" onClick={() => setResetTarget(null)}>
                  Cancelar
                </Button>
                <Button type="submit" disabled={savingReset} className="gap-1.5">
                  <CheckCircle2 className="w-4 h-4" />
                  <span>{savingReset ? 'Aplicando...' : 'Aplicar Restablecimiento'}</span>
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
