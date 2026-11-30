import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  Database,
  Download,
  FileJson,
  FileSpreadsheet,
  Hash,
  KeyRound,
  Lock,
  MessageCircle,
  Plus,
  QrCode,
  RefreshCw,
  Save,
  Settings,
  Shield,
  ShieldCheck,
  Trash2,
  UserCheck,
  Users,
} from 'lucide-react';
import { toast } from 'react-hot-toast';
import { useAuth } from '../contexts/AuthContext';
import { ROLE_LABELS } from '../config/permissions';
import { Badge, Button, Card, CardContent, CardHeader, CardTitle, useConfirm } from '../components/ui';
import {
  CommitteeRecord,
  createCommittee,
  DEFAULT_GLOBAL_SETTINGS,
  saveGlobalSettings,
  subscribeCommittees,
  subscribeGlobalSettings,
  toggleCommitteeActive,
} from '../services/settingsService';
import {
  ClientRecord,
  getClientDisplayName,
  subscribeAllClients,
  subscribeSuppliesInfo,
  SupplyInfoRecord,
} from '../services/clientsService';
import {
  CounterRecord,
  initializeCounterAsAdmin,
  listCounters,
} from '../services/counterService';
import { disableOwnMfa, enableOwnMfa, roleRequires2FA } from '../services/usersService';
import {
  downloadBackupAsExcel,
  downloadBackupAsJson,
  executeVerifiedAdminDatabaseReset,
} from '../services/backupService';
import { generateUserManualPDF } from '../lib/manualPdf';
import {
  buildOtpAuthUri,
  generateBackupCodes,
  generateBase32Secret,
  generateTotpQrDataUrl,
} from '../lib/totp';
import { CounterType, GlobalSettings } from '../schemas';
import { formatLimaDateTime, getLimaDateString, getLimaYear } from '../lib/timezone';

interface CommitteeRoleSelection {
  clientId: string;
  supplyCodeExonerado: string;
}

const EMPTY_ROLE: CommitteeRoleSelection = { clientId: '', supplyCodeExonerado: '' };

const COUNTER_TYPES: { tipo: CounterType; label: string }[] = [
  { tipo: 'REC', label: 'Recibos de Consumo (REC)' },
  { tipo: 'S', label: 'Suministros (S)' },
  { tipo: 'VS', label: 'Venta de Servicios (VS)' },
  { tipo: 'TR', label: 'Transacciones de Caja (TR)' },
];

export default function Configuracion() {
  const { user, profile, userRole, mustChangePassword } = useAuth();
  const { confirm } = useConfirm();
  const navigate = useNavigate();
  const isAdmin = userRole === 'ADMIN';
  const supports2FA = userRole ? roleRequires2FA(userRole) : false;
  const canReadDirectory =
    userRole === 'ADMIN' ||
    userRole === 'TESORERO' ||
    userRole === 'FISCALIZADOR' ||
    userRole === 'OPERATOR' ||
    userRole === 'SECRETARIO';

  const [settings, setSettings] = useState<GlobalSettings>(DEFAULT_GLOBAL_SETTINGS);
  const [savingSettings, setSavingSettings] = useState(false);
  const [comites, setComites] = useState<CommitteeRecord[]>([]);
  const [clients, setClients] = useState<ClientRecord[]>([]);
  const [supplies, setSupplies] = useState<SupplyInfoRecord[]>([]);

  // New committee period form (ADMIN)
  const [showCommitteeForm, setShowCommitteeForm] = useState(false);
  const [nombrePeriodo, setNombrePeriodo] = useState('');
  const [fechaInicio, setFechaInicio] = useState(getLimaDateString());
  const [fechaFin, setFechaFin] = useState(getLimaDateString());
  const [presidente, setPresidente] = useState<CommitteeRoleSelection>(EMPTY_ROLE);
  const [secretario, setSecretario] = useState<CommitteeRoleSelection>(EMPTY_ROLE);
  const [tesorero, setTesorero] = useState<CommitteeRoleSelection>(EMPTY_ROLE);
  const [fiscalizador, setFiscalizador] = useState<CommitteeRoleSelection>(EMPTY_ROLE);
  const [vocal, setVocal] = useState<CommitteeRoleSelection>(EMPTY_ROLE);
  const [savingComite, setSavingComite] = useState(false);

  // 2FA TOTP Enrollment State (ADMIN & TESORERO)
  const [mfaSetupOpen, setMfaSetupOpen] = useState(false);
  const [mfaSecret, setMfaSecret] = useState('');
  const [mfaQrDataUrl, setMfaQrDataUrl] = useState('');
  const [mfaBackupCodes, setMfaBackupCodes] = useState<string[]>([]);
  const [mfaVerifyCode, setMfaVerifyCode] = useState('');
  const [mfaSubmitting, setMfaSubmitting] = useState(false);

  // Counters Initialization State
  const [counters, setCounters] = useState<CounterRecord[]>([]);
  const [loadingCounters, setLoadingCounters] = useState(false);
  const [counterTipo, setCounterTipo] = useState<CounterType>('REC');
  const [counterAnio, setCounterAnio] = useState<number>(getLimaYear());
  const [counterInitial, setCounterInitial] = useState<string>('0');
  const [savingCounter, setSavingCounter] = useState(false);

  // Manual PDF State
  const [generatingManual, setGeneratingManual] = useState(false);

  // Backup & 3-Gate Database Reset State (ADMIN)
  const [downloadingBackup, setDownloadingBackup] = useState<'JSON' | 'EXCEL' | null>(null);
  const [backupDownloadedInSession, setBackupDownloadedInSession] = useState(false);
  const [backupInfoText, setBackupInfoText] = useState<string | null>(null);
  const [resetConfirmText, setResetConfirmText] = useState('');
  const [resetPassword, setResetPassword] = useState('');
  const [resettingDb, setResettingDb] = useState(false);
  const [resetInstruction, setResetInstruction] = useState<{
    message: string;
    command: string;
  } | null>(null);

  const loadCounters = useCallback(async () => {
    if (!canReadDirectory) return;
    setLoadingCounters(true);
    try {
      const list = await listCounters();
      setCounters(list);
    } catch {
      // Ignore silent read restrictions for restricted roles
    } finally {
      setLoadingCounters(false);
    }
  }, [canReadDirectory]);

  useEffect(() => {
    const u1 = subscribeGlobalSettings(setSettings);
    const u2 = subscribeCommittees(setComites);
    const u3 = canReadDirectory ? subscribeAllClients(setClients) : () => {};
    const u4 = canReadDirectory ? subscribeSuppliesInfo(setSupplies) : () => {};
    void loadCounters();
    return () => {
      u1();
      u2();
      u3();
      u4();
    };
  }, [canReadDirectory, loadCounters]);

  const activeClients = useMemo(
    () =>
      clients
        .filter((c) => c.estado !== 'INACTIVO')
        .sort((a, b) => getClientDisplayName(a).localeCompare(getClientDisplayName(b))),
    [clients]
  );

  const clientsById = useMemo(() => {
    const map = new Map<string, ClientRecord>();
    for (const c of clients) map.set(c.id, c);
    return map;
  }, [clients]);

  const suppliesByClientId = useMemo(() => {
    const map = new Map<string, SupplyInfoRecord[]>();
    for (const s of supplies) {
      if (s.estado === 'INACTIVO') continue;
      const list = map.get(s.titularActualId) || [];
      list.push(s);
      map.set(s.titularActualId, list);
    }
    return map;
  }, [supplies]);

  const handleRoleClientChange = (
    setter: React.Dispatch<React.SetStateAction<CommitteeRoleSelection>>,
    clientId: string
  ) => {
    const owned = suppliesByClientId.get(clientId) || [];
    setter({
      clientId,
      supplyCodeExonerado: owned[0]?.codigoSuministro || '',
    });
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !userRole || !isAdmin) return;
    const ok = await confirm({
      title: 'Guardar Parámetros Tarifarios',
      message: '¿Confirmas actualizar las tarifas y parámetros globales en settings/global?',
    });
    if (!ok) return;

    setSavingSettings(true);
    try {
      await saveGlobalSettings(settings, {
        uid: user.uid,
        role: userRole,
        email: user.email || undefined,
      });
      toast.success('Parámetros globales actualizados.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Error al guardar configuración.');
    } finally {
      setSavingSettings(false);
    }
  };

  const buildMemberPayload = (sel: CommitteeRoleSelection, fallbackLabel: string) => {
    const c = clientsById.get(sel.clientId);
    const nombreCompleto = c ? getClientDisplayName(c) : fallbackLabel;
    return {
      clientId: sel.clientId,
      nombreCompleto,
      ...(sel.supplyCodeExonerado ? { supplyCodeExonerado: sel.supplyCodeExonerado } : {}),
    };
  };

  const handleCreateCommittee = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !userRole || !isAdmin) return;

    if (fechaFin < fechaInicio) {
      toast.error('La fecha de fin del período no puede ser anterior a la fecha de inicio.');
      return;
    }

    if (
      !presidente.clientId ||
      !secretario.clientId ||
      !tesorero.clientId ||
      !fiscalizador.clientId
    ) {
      toast.error(
        'Debe seleccionar a los titulares reales para Presidente, Secretario, Tesorero y Fiscalizador.'
      );
      return;
    }

    const selectedIds = [
      presidente.clientId,
      secretario.clientId,
      tesorero.clientId,
      fiscalizador.clientId,
      ...(vocal.clientId ? [vocal.clientId] : []),
    ];
    if (new Set(selectedIds).size !== selectedIds.length) {
      toast.error('Un mismo titular no puede ocupar dos cargos directivos en el mismo período.');
      return;
    }

    setSavingComite(true);
    try {
      await createCommittee(
        {
          nombrePeriodo: nombrePeriodo.trim(),
          fechaInicio,
          fechaFin,
          activo: true,
          presidente: buildMemberPayload(presidente, 'Presidente'),
          secretario: buildMemberPayload(secretario, 'Secretario'),
          tesorero: buildMemberPayload(tesorero, 'Tesorero'),
          fiscalizador: buildMemberPayload(fiscalizador, 'Fiscalizador'),
          ...(vocal.clientId ? { vocal: buildMemberPayload(vocal, 'Vocal') } : {}),
        },
        { uid: user.uid, role: userRole, email: user.email || undefined }
      );
      toast.success('Período de Comité Directivo registrado sin sobrescribir historial.');
      setShowCommitteeForm(false);
      setNombrePeriodo('');
      setPresidente(EMPTY_ROLE);
      setSecretario(EMPTY_ROLE);
      setTesorero(EMPTY_ROLE);
      setFiscalizador(EMPTY_ROLE);
      setVocal(EMPTY_ROLE);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Error al registrar comité.');
    } finally {
      setSavingComite(false);
    }
  };

  // 2FA Handlers
  const handleStart2FASetup = async () => {
    if (!user?.email) return;
    const secret = generateBase32Secret(20);
    const codes = generateBackupCodes(6);
    const uri = buildOtpAuthUri({
      email: user.email,
      secret,
      issuer: 'MiniHydro PACCHA',
    });
    const qrUrl = await generateTotpQrDataUrl(uri);
    setMfaSecret(secret);
    setMfaBackupCodes(codes);
    setMfaQrDataUrl(qrUrl);
    setMfaVerifyCode('');
    setMfaSetupOpen(true);
  };

  const handleConfirm2FA = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !userRole) return;
    setMfaSubmitting(true);
    try {
      await enableOwnMfa({
        uid: user.uid,
        role: userRole,
        email: user.email || undefined,
        secret: mfaSecret,
        verificationCode: mfaVerifyCode,
        backupCodes: mfaBackupCodes,
      });
      toast.success('Verificación en dos pasos (2FA TOTP) activada.');
      setMfaSetupOpen(false);
      setMfaSecret('');
      setMfaQrDataUrl('');
      setMfaBackupCodes([]);
      setMfaVerifyCode('');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Código de verificación inválido.');
    } finally {
      setMfaSubmitting(false);
    }
  };

  const handleDisable2FA = async () => {
    if (!user || !userRole) return;
    const ok = await confirm({
      title: 'Desactivar Verificación en Dos Pasos (2FA)',
      message:
        '¿Confirmas desactivar el código TOTP para tu cuenta? Recomendamos mantenerlo activo para proteger operaciones financieras.',
      confirmLabel: 'Desactivar 2FA',
      type: 'danger',
    });
    if (!ok) return;

    setMfaSubmitting(true);
    try {
      await disableOwnMfa({
        uid: user.uid,
        role: userRole,
        email: user.email || undefined,
      });
      toast.success('Verificación en dos pasos desactivada.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Error al desactivar 2FA.');
    } finally {
      setMfaSubmitting(false);
    }
  };

  // Counter Init Handler
  const handleInitCounter = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !userRole || !isAdmin) return;
    const numeric = Number(counterInitial);
    if (Number.isNaN(numeric) || numeric < 0) {
      toast.error('Ingrese un número inicial entero >= 0.');
      return;
    }

    const ok = await confirm({
      title: 'Inicializar / Ajustar Contador',
      message: `¿Confirmas establecer el contador ${counterTipo}-${counterAnio} en ${Math.floor(numeric)}? Nunca puede reducirse por debajo del correlativo actual.`,
    });
    if (!ok) return;

    setSavingCounter(true);
    try {
      await initializeCounterAsAdmin({
        tipo: counterTipo,
        anio: counterAnio,
        initialCount: numeric,
        actor: { uid: user.uid, role: userRole, email: user.email || undefined },
      });
      toast.success(`Contador ${counterTipo}-${counterAnio} actualizado.`);
      await loadCounters();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Error al inicializar contador.');
    } finally {
      setSavingCounter(false);
    }
  };

  // Manual PDF Handler
  const handleDownloadManual = async () => {
    setGeneratingManual(true);
    try {
      await generateUserManualPDF();
      toast.success('Manual de Usuario PDF descargado.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'No se pudo generar el manual PDF.');
    } finally {
      setGeneratingManual(false);
    }
  };

  // Backup Handlers
  const handleDownloadBackup = async (format: 'JSON' | 'EXCEL') => {
    if (!user || !userRole || !isAdmin) return;
    setDownloadingBackup(format);
    try {
      const payload =
        format === 'JSON'
          ? await downloadBackupAsJson({
              uid: user.uid,
              role: userRole,
              email: user.email || undefined,
            })
          : await downloadBackupAsExcel({
              uid: user.uid,
              role: userRole,
              email: user.email || undefined,
            });
      setBackupDownloadedInSession(true);
      setBackupInfoText(
        `${format} generado (${payload.metadata.totalDocuments} documentos · ${formatLimaDateTime(payload.metadata.exportedAtLima)})`
      );
      toast.success(`Respaldo completo ${format} descargado.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Error al generar respaldo.');
    } finally {
      setDownloadingBackup(null);
    }
  };

  // 3-Gate DB Reset Authorization + Local CLI Instruction Handler
  const handleResetDatabase = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !userRole || !isAdmin) return;
    const ok = await confirm({
      title: 'Autorizar Reinicio de Base de Datos',
      message:
        'Se verificará el respaldo previo, la palabra REINICIAR y tu contraseña actual para registrar la autorización en auditoría y mostrar el comando de ejecución local.',
      confirmLabel: 'Autorizar y Generar Comando',
      type: 'danger',
    });
    if (!ok) return;

    setResettingDb(true);
    setResetInstruction(null);
    try {
      const res = await executeVerifiedAdminDatabaseReset({
        backupDownloadedInSession,
        confirmationText: resetConfirmText,
        password: resetPassword,
        actor: { uid: user.uid, role: userRole, email: user.email || undefined },
      });
      setResetInstruction(res);
      setResetConfirmText('');
      setResetPassword('');
      toast.success('Autorización registrada. Ejecuta el script local mostrado abajo.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'No se pudo validar el reinicio.');
    } finally {
      setResettingDb(false);
    }
  };

  const roleConfigs: {
    label: string;
    required: boolean;
    state: CommitteeRoleSelection;
    setter: React.Dispatch<React.SetStateAction<CommitteeRoleSelection>>;
  }[] = [
    { label: 'Presidente', required: true, state: presidente, setter: setPresidente },
    { label: 'Secretario', required: true, state: secretario, setter: setSecretario },
    { label: 'Tesorero', required: true, state: tesorero, setter: setTesorero },
    { label: 'Fiscalizador', required: true, state: fiscalizador, setter: setFiscalizador },
    { label: 'Vocal', required: false, state: vocal, setter: setVocal },
  ];

  return (
    <div className="space-y-6 max-w-5xl">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold text-slate-100 flex items-center gap-2.5">
            <Settings className="w-6 h-6 text-[#3B82F6]" />
            <span>Configuración y Mi Cuenta</span>
          </h2>
          <p className="text-sm text-slate-400 mt-1">
            Credenciales personales, seguridad 2FA, tarifas, contadores, comité directivo y respaldos.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => navigate('/privacidad')}
            className="gap-1.5"
          >
            <MessageCircle className="w-4 h-4 text-emerald-400" />
            <span>Privacidad (Ley 29733) y WhatsApp</span>
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={generatingManual}
            onClick={() => void handleDownloadManual()}
            className="gap-1.5"
          >
            <BookOpen className="w-4 h-4 text-blue-400" />
            <span>{generatingManual ? 'Generando...' : 'Manual de Usuario PDF'}</span>
          </Button>
        </div>
      </div>

      {/* Perfil Autenticado */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="p-2 rounded-lg bg-[#3B82F6]/15 border border-[#3B82F6]/30 text-[#3B82F6]">
              <UserCheck className="w-5 h-5" />
            </div>
            <div>
              <CardTitle>Perfil Autenticado</CardTitle>
              <p className="text-xs text-slate-400 mt-0.5">
                Identidad verificada por Firebase Authentication y Custom Claims
              </p>
            </div>
          </div>
          {userRole && <Badge variant="info">{ROLE_LABELS[userRole]}</Badge>}
        </CardHeader>

        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
            <div className="p-3.5 rounded-lg bg-[#0B0E14] border border-slate-800">
              <p className="text-xs text-slate-400">Correo electrónico</p>
              <p className="font-medium text-slate-100 mt-0.5">{user?.email || '—'}</p>
            </div>

            <div className="p-3.5 rounded-lg bg-[#0B0E14] border border-slate-800">
              <p className="text-xs text-slate-400">UID Firebase</p>
              <p className="font-mono text-xs text-slate-200 mt-1 truncate">{user?.uid || '—'}</p>
            </div>

            <div className="p-3.5 rounded-lg bg-[#0B0E14] border border-slate-800">
              <p className="text-xs text-slate-400">Nombre registrado</p>
              <p className="font-medium text-slate-100 mt-0.5">
                {profile ? `${profile.nombres} ${profile.apellidos}`.trim() : '—'}
              </p>
            </div>

            <div className="p-3.5 rounded-lg bg-[#0B0E14] border border-slate-800">
              <p className="text-xs text-slate-400">Estado de contraseña</p>
              <div className="mt-1">
                {mustChangePassword ? (
                  <Badge variant="warning">Requiere actualización</Badge>
                ) : (
                  <Badge variant="success">Vigente</Badge>
                )}
              </div>
            </div>
          </div>

          <div className="pt-2 flex flex-wrap items-center justify-between gap-3 border-t border-slate-800">
            <p className="text-xs text-slate-400">
              Política vigente: mínimo 10 caracteres, mayúscula, número y símbolo.
            </p>
            <Button onClick={() => navigate('/cambiar-contrasena')} className="gap-2">
              <KeyRound className="w-4 h-4" />
              <span>Cambiar contraseña</span>
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* 2FA TOTP for ADMIN & TESORERO */}
      {supports2FA && (
        <Card className="border-slate-800">
          <CardHeader className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="p-2 rounded-lg bg-[#10B981]/10 border border-[#10B981]/30 text-[#10B981]">
                <ShieldCheck className="w-5 h-5" />
              </div>
              <div>
                <CardTitle>Verificación en Dos Pasos (2FA TOTP)</CardTitle>
                <p className="text-xs text-slate-400 mt-0.5">
                  Protección adicional mediante código temporal de 6 dígitos (Google Authenticator / Authy) para Administrador y Tesorero.
                </p>
              </div>
            </div>
            <Badge variant={profile?.twoFactorEnabled ? 'success' : 'warning'}>
              {profile?.twoFactorEnabled ? '2FA Activado' : '2FA Desactivado'}
            </Badge>
          </CardHeader>

          <CardContent className="space-y-4">
            {!mfaSetupOpen ? (
              <div className="flex flex-wrap items-center justify-between gap-3 p-4 rounded-xl bg-[#0B0E14] border border-slate-800">
                <div className="text-xs text-slate-300 space-y-1 max-w-xl">
                  <p className="font-semibold text-slate-100">
                    {profile?.twoFactorEnabled
                      ? 'Tu cuenta solicita verificación TOTP en cada inicio de sesión.'
                      : 'Activa 2FA para proteger transacciones financieras y administración del sistema.'}
                  </p>
                  {profile?.twoFactorUpdatedAt && (
                    <p className="text-slate-500">
                      Última actualización: {formatLimaDateTime(profile.twoFactorUpdatedAt)}
                    </p>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  {profile?.twoFactorEnabled ? (
                    <Button
                      type="button"
                      variant="danger"
                      size="sm"
                      disabled={mfaSubmitting}
                      onClick={() => void handleDisable2FA()}
                    >
                      Desactivar 2FA
                    </Button>
                  ) : (
                    <Button
                      type="button"
                      variant="success"
                      size="sm"
                      onClick={() => void handleStart2FASetup()}
                      className="gap-1.5"
                    >
                      <QrCode className="w-4 h-4" />
                      <span>Configurar 2FA (TOTP)</span>
                    </Button>
                  )}
                </div>
              </div>
            ) : (
              <form
                onSubmit={(e) => void handleConfirm2FA(e)}
                className="p-5 rounded-xl bg-[#0B0E14] border border-slate-800 space-y-4"
              >
                <div className="grid grid-cols-1 md:grid-cols-12 gap-5 items-start">
                  <div className="md:col-span-4 flex flex-col items-center p-4 rounded-xl bg-white text-slate-900">
                    {mfaQrDataUrl ? (
                      <img src={mfaQrDataUrl} alt="Código QR TOTP 2FA" className="w-44 h-44" />
                    ) : (
                      <div className="w-44 h-44 flex items-center justify-center text-xs">
                        Generando QR...
                      </div>
                    )}
                    <p className="text-[11px] font-semibold mt-2 text-center">
                      Escanea con Google Authenticator o Authy
                    </p>
                  </div>

                  <div className="md:col-span-8 space-y-3 text-xs">
                    <div>
                      <p className="text-slate-400 mb-1">Clave secreta manual (Base32):</p>
                      <code className="block px-3 py-2 rounded-lg bg-slate-900 border border-slate-700 font-mono text-emerald-400 select-all">
                        {mfaSecret}
                      </code>
                    </div>

                    <div>
                      <p className="text-slate-400 mb-1">
                        Códigos de respaldo de un solo uso (guárdalos en lugar seguro):
                      </p>
                      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                        {mfaBackupCodes.map((code) => (
                          <code
                            key={code}
                            className="px-2.5 py-1.5 rounded bg-slate-900 border border-slate-800 font-mono text-slate-200 text-center select-all"
                          >
                            {code}
                          </code>
                        ))}
                      </div>
                    </div>

                    <div className="pt-2">
                      <label className="block text-slate-300 font-medium mb-1">
                        Ingresa el código de 6 dígitos generado por tu app para confirmar *
                      </label>
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          type="text"
                          inputMode="numeric"
                          pattern="\d{6}"
                          maxLength={6}
                          required
                          value={mfaVerifyCode}
                          onChange={(e) => setMfaVerifyCode(e.target.value.replace(/\D/g, ''))}
                          placeholder="000000"
                          className="w-36 px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-sm font-mono text-center tracking-widest text-slate-100"
                        />
                        <Button type="submit" variant="success" size="sm" disabled={mfaSubmitting}>
                          {mfaSubmitting ? 'Verificando...' : 'Verificar y Activar 2FA'}
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => setMfaSetupOpen(false)}
                        >
                          Cancelar
                        </Button>
                      </div>
                    </div>
                  </div>
                </div>
              </form>
            )}
          </CardContent>
        </Card>
      )}

      {/* Global Settings */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="p-2 rounded-lg bg-slate-800 border border-slate-700 text-slate-300">
              <Shield className="w-5 h-5" />
            </div>
            <div>
              <CardTitle>Parámetros Tarifarios y Operativos (settings/global)</CardTitle>
              <p className="text-xs text-slate-400 mt-0.5">
                {isAdmin
                  ? 'Valores editables por el Administrador'
                  : 'Vista de solo lectura de tarifas vigentes'}
              </p>
            </div>
          </div>
        </CardHeader>
        <CardContent>
          <form onSubmit={(e) => void handleSaveSettings(e)} className="space-y-4">
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3 text-xs">
              {(
                [
                  ['costoSocio', 'Tarifa Socio (S//kWh)', 0.01],
                  ['costoUsuario', 'Tarifa Usuario (S//kWh)', 0.01],
                  ['costoTrifasico', 'Recargo Trifásico (S/)', 0.5],
                  ['consumoMinimo', 'Consumo Mínimo (S/)', 0.5],
                  ['ventaNuevoServicio', 'Venta Nuevo Servicio (S/)', 1],
                  ['costoReconexion', 'Costo Reconexión (S/)', 1],
                  ['multaReunion', 'Multa Reunión (S/)', 1],
                  ['diasGracia', 'Días de Gracia', 1],
                  ['mesesParaCorte', 'Meses para Corte', 1],
                  ['porcentajeMora', 'Mora (%)', 0.5],
                ] as const
              ).map(([field, label, step]) => (
                <div key={field}>
                  <label className="block text-slate-400 mb-1">{label}</label>
                  <input
                    type="number"
                    step={step}
                    min="0"
                    disabled={!isAdmin}
                    value={settings[field]}
                    onChange={(e) =>
                      setSettings((prev) => ({
                        ...prev,
                        [field]: Number(e.target.value),
                      }))
                    }
                    className="w-full px-3 py-2 bg-[#0B0E14] border border-slate-700 rounded-lg text-sm font-mono text-slate-100 disabled:opacity-60"
                  />
                </div>
              ))}
            </div>

            {isAdmin && (
              <div className="flex justify-end pt-2 border-t border-slate-800">
                <Button type="submit" disabled={savingSettings} className="gap-1.5">
                  <Save className="w-4 h-4" />
                  <span>{savingSettings ? 'Guardando...' : 'Guardar Parámetros'}</span>
                </Button>
              </div>
            )}
          </form>
        </CardContent>
      </Card>

      {/* Inicialización y Estado de Contadores */}
      {canReadDirectory && (
        <Card>
          <CardHeader className="flex flex-row items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="p-2 rounded-lg bg-[#3B82F6]/10 border border-[#3B82F6]/30 text-[#3B82F6]">
                <Hash className="w-5 h-5" />
              </div>
              <div>
                <CardTitle>Inicialización y Estado de Contadores (/counters)</CardTitle>
                <p className="text-xs text-slate-400 mt-0.5">
                  Correlativos atómicos anuales para Recibos (REC), Suministros (S), Ventas (VS) y Transacciones (TR).
                </p>
              </div>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={loadingCounters}
              onClick={() => void loadCounters()}
              className="gap-1.5"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingCounters ? 'animate-spin' : ''}`} />
              <span>Actualizar</span>
            </Button>
          </CardHeader>

          <CardContent className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {counters.length === 0 ? (
                <p className="text-xs text-slate-400 col-span-full">
                  Aún no hay contadores inicializados; se crearán automáticamente en la primera transacción o desde el formulario inferior.
                </p>
              ) : (
                counters.map((c) => (
                  <div
                    key={c.id}
                    className="p-3.5 rounded-lg bg-[#0B0E14] border border-slate-800 text-xs"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-mono font-bold text-blue-400">{c.id}</span>
                      <Badge variant="info">{c.tipo}</Badge>
                    </div>
                    <p className="text-xl font-bold font-mono text-slate-100 mt-1 tabular-nums">
                      #{String(c.currentCount).padStart(4, '0')}
                    </p>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      Actualizado: {formatLimaDateTime(c.actualizadoEn)}
                    </p>
                  </div>
                ))
              )}
            </div>

            {isAdmin && (
              <form
                onSubmit={(e) => void handleInitCounter(e)}
                className="p-4 rounded-xl bg-[#0B0E14] border border-slate-800 grid grid-cols-1 sm:grid-cols-4 gap-3 items-end text-xs"
              >
                <div>
                  <label className="block text-slate-400 mb-1">Serie / Tipo</label>
                  <select
                    value={counterTipo}
                    onChange={(e) => setCounterTipo(e.target.value as CounterType)}
                    className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-sm text-slate-100"
                  >
                    {COUNTER_TYPES.map((ct) => (
                      <option key={ct.tipo} value={ct.tipo}>
                        {ct.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-slate-400 mb-1">Año</label>
                  <input
                    type="number"
                    min={2020}
                    max={2099}
                    required
                    value={counterAnio}
                    onChange={(e) => setCounterAnio(Number(e.target.value))}
                    className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-sm font-mono text-slate-100"
                  />
                </div>

                <div>
                  <label className="block text-slate-400 mb-1">Correlativo Actual / Inicial</label>
                  <input
                    type="number"
                    min={0}
                    step={1}
                    required
                    value={counterInitial}
                    onChange={(e) => setCounterInitial(e.target.value)}
                    className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-sm font-mono text-slate-100"
                  />
                </div>

                <Button type="submit" disabled={savingCounter} className="gap-1.5">
                  <Save className="w-4 h-4" />
                  <span>{savingCounter ? 'Guardando...' : 'Inicializar / Ajustar'}</span>
                </Button>
              </form>
            )}
          </CardContent>
        </Card>
      )}

      {/* Comité Directivo & Exoneraciones */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="p-2 rounded-lg bg-[#10B981]/10 border border-[#10B981]/30 text-[#10B981]">
              <Users className="w-5 h-5" />
            </div>
            <div>
              <CardTitle>Comités Directivos y Exoneraciones por Período</CardTitle>
              <p className="text-xs text-slate-400 mt-0.5">
                Designa Presidente, Secretario, Tesorero, Fiscalizador y Vocal con su suministro exonerado sin sobrescribir períodos históricos.
              </p>
            </div>
          </div>
          {isAdmin && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setShowCommitteeForm((v) => !v)}
              className="gap-1.5"
            >
              <Plus className="w-4 h-4" />
              <span>Nuevo Período</span>
            </Button>
          )}
        </CardHeader>

        <CardContent className="space-y-4">
          {showCommitteeForm && isAdmin && (
            <form
              onSubmit={(e) => void handleCreateCommittee(e)}
              className="p-5 rounded-xl bg-[#0B0E14] border border-slate-800 space-y-4 text-xs"
            >
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-slate-400 mb-1">Nombre del Período *</label>
                  <input
                    type="text"
                    required
                    minLength={3}
                    maxLength={120}
                    value={nombrePeriodo}
                    onChange={(e) => setNombrePeriodo(e.target.value)}
                    placeholder="Comité Directivo 2026-2027"
                    className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-sm text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-slate-400 mb-1">Fecha Inicio *</label>
                  <input
                    type="date"
                    required
                    value={fechaInicio}
                    onChange={(e) => setFechaInicio(e.target.value)}
                    className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-sm font-mono text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-slate-400 mb-1">Fecha Fin *</label>
                  <input
                    type="date"
                    required
                    value={fechaFin}
                    onChange={(e) => setFechaFin(e.target.value)}
                    className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-sm font-mono text-slate-100"
                  />
                </div>
              </div>

              <div className="space-y-2.5 pt-2 border-t border-slate-800">
                <p className="text-[11px] text-slate-400 font-medium">
                  Miembros del Comité y Suministro Exonerado Asociado:
                </p>

                {roleConfigs.map((rc) => {
                  const clientSupplies = rc.state.clientId
                    ? suppliesByClientId.get(rc.state.clientId) || []
                    : [];
                  const selectableSupplies =
                    clientSupplies.length > 0
                      ? clientSupplies
                      : supplies.filter((s) => s.estado !== 'INACTIVO');

                  return (
                    <div
                      key={rc.label}
                      className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-center p-2.5 rounded-lg bg-slate-900/70 border border-slate-800"
                    >
                      <div className="sm:col-span-3 font-semibold text-slate-200">
                        {rc.label} {rc.required ? '*' : '(Opcional)'}
                      </div>

                      <div className="sm:col-span-5">
                        <select
                          required={rc.required}
                          value={rc.state.clientId}
                          onChange={(e) => handleRoleClientChange(rc.setter, e.target.value)}
                          className="w-full px-2.5 py-1.5 bg-[#0B0E14] border border-slate-700 rounded-lg text-xs text-slate-100"
                        >
                          <option value="">
                            {rc.required ? '-- Seleccionar titular --' : '-- Sin Vocal asignado --'}
                          </option>
                          {activeClients.map((c) => (
                            <option key={c.id} value={c.id}>
                              {getClientDisplayName(c)} ({c.dniRuc})
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className="sm:col-span-4">
                        <select
                          value={rc.state.supplyCodeExonerado}
                          disabled={!rc.state.clientId}
                          onChange={(e) =>
                            rc.setter((prev) => ({
                              ...prev,
                              supplyCodeExonerado: e.target.value,
                            }))
                          }
                          className="w-full px-2.5 py-1.5 bg-[#0B0E14] border border-slate-700 rounded-lg text-xs font-mono text-slate-100 disabled:opacity-50"
                        >
                          <option value="">-- Sin suministro exonerado --</option>
                          {selectableSupplies.map((s) => (
                            <option key={s.codigoSuministro} value={s.codigoSuministro}>
                              {s.codigoSuministro} ({s.faseSuministro})
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-800">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setShowCommitteeForm(false)}
                >
                  Cancelar
                </Button>
                <Button type="submit" size="sm" disabled={savingComite}>
                  {savingComite ? 'Guardando...' : 'Registrar Período'}
                </Button>
              </div>
            </form>
          )}

          {comites.length === 0 ? (
            <p className="text-sm text-slate-400">No hay períodos de comité registrados aún.</p>
          ) : (
            <div className="space-y-3">
              {comites.map((c) => {
                const members = [
                  { cargo: 'Presidente', data: c.presidente },
                  { cargo: 'Secretario', data: c.secretario },
                  { cargo: 'Tesorero', data: c.tesorero },
                  { cargo: 'Fiscalizador', data: c.fiscalizador },
                  ...(c.vocal ? [{ cargo: 'Vocal', data: c.vocal }] : []),
                ];

                return (
                  <div
                    key={c.id}
                    className="p-4 rounded-xl bg-[#0B0E14] border border-slate-800 space-y-3 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <p className="text-sm font-semibold text-slate-100">{c.nombrePeriodo}</p>
                        <p className="text-slate-400 font-mono mt-0.5">
                          Vigencia: {c.fechaInicio} → {c.fechaFin}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <Badge variant={c.activo ? 'success' : 'default'}>
                          {c.activo ? 'Activo' : 'Histórico / Inactivo'}
                        </Badge>
                        {isAdmin && user && userRole && (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() =>
                              void toggleCommitteeActive(c.id, !c.activo, {
                                uid: user.uid,
                                role: userRole,
                                email: user.email || undefined,
                              })
                            }
                          >
                            {c.activo ? 'Desactivar' : 'Activar'}
                          </Button>
                        )}
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2 pt-2 border-t border-slate-800/80">
                      {members.map((m) => (
                        <div
                          key={m.cargo}
                          className="p-2.5 rounded-lg bg-slate-900/70 border border-slate-800"
                        >
                          <p className="text-[10px] uppercase tracking-wider text-slate-500 font-semibold">
                            {m.cargo}
                          </p>
                          <p className="text-slate-100 font-medium mt-0.5 truncate">
                            {m.data.nombreCompleto}
                          </p>
                          <p className="text-[11px] font-mono text-emerald-400 mt-0.5">
                            {m.data.supplyCodeExonerado
                              ? `Exonerado: ${m.data.supplyCodeExonerado}`
                              : 'Sin exoneración'}
                          </p>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Respaldo y Reinicio de Base de Datos (ADMIN ONLY) */}
      {isAdmin && (
        <Card className="border-red-500/20">
          <CardHeader className="flex flex-row items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="p-2 rounded-lg bg-amber-500/10 border border-amber-500/30 text-amber-400">
                <Database className="w-5 h-5" />
              </div>
              <div>
                <CardTitle>Respaldo Completo y Reinicio de Base de Datos (Solo ADMIN)</CardTitle>
                <p className="text-xs text-slate-400 mt-0.5">
                  Exporta toda la base Firestore en JSON o Excel multi-hoja. Para programar exportaciones automáticas en la nube, revisa el README.md.
                </p>
              </div>
            </div>
          </CardHeader>

          <CardContent className="space-y-5">
            <div className="p-4 rounded-xl bg-[#0B0E14] border border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="text-xs space-y-1">
                <p className="font-semibold text-slate-100">
                  1. Descargar Respaldo Completo del Sistema
                </p>
                <p className="text-slate-400">
                  Incluye clientes, suministros, medidores, consumos, transacciones, reuniones, multas, trabajadores, sueldos, comités, cierres, resúmenes, contadores y auditoría.
                </p>
                {backupInfoText && (
                  <p className="text-emerald-400 font-medium flex items-center gap-1.5 pt-1">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>{backupInfoText}</span>
                  </p>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={downloadingBackup !== null}
                  onClick={() => void handleDownloadBackup('JSON')}
                  className="gap-1.5"
                >
                  <FileJson className="w-4 h-4 text-blue-400" />
                  <span>{downloadingBackup === 'JSON' ? 'Generando...' : 'Respaldo JSON'}</span>
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={downloadingBackup !== null}
                  onClick={() => void handleDownloadBackup('EXCEL')}
                  className="gap-1.5"
                >
                  <FileSpreadsheet className="w-4 h-4 text-emerald-400" />
                  <span>{downloadingBackup === 'EXCEL' ? 'Generando...' : 'Respaldo Excel'}</span>
                </Button>
              </div>
            </div>

            {/* 3-Gate Database Reset */}
            <form
              onSubmit={(e) => void handleResetDatabase(e)}
              className="p-5 rounded-xl bg-red-950/20 border border-red-500/30 space-y-4 text-xs"
            >
              <div className="flex items-start gap-2.5 text-red-200">
                <AlertTriangle className="w-5 h-5 text-red-400 shrink-0 mt-0.5" />
                <div>
                  <p className="font-bold text-sm text-red-300">
                    2. Zona Crítica: Reinicio de Base de Datos vía Script Local (3 Compuertas)
                  </p>
                  <p className="text-red-200/80 mt-0.5">
                    Por seguridad, el navegador nunca borra colecciones directamente. Completa las 3 compuertas (respaldo descargado, escribir{' '}
                    <code className="font-mono font-bold text-white">REINICIAR</code> y tu contraseña ADMIN) para auditar la solicitud y habilitar las instrucciones de ejecución del script Node Admin SDK:
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-3 items-end">
                <div className="p-3 rounded-lg bg-[#0B0E14] border border-slate-800 flex items-center gap-2">
                  {backupDownloadedInSession ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                  ) : (
                    <Download className="w-4 h-4 text-amber-400 shrink-0" />
                  )}
                  <span
                    className={
                      backupDownloadedInSession ? 'text-emerald-300 font-medium' : 'text-amber-300'
                    }
                  >
                    {backupDownloadedInSession
                      ? 'Compuerta 1 OK: Respaldo descargado'
                      : 'Compuerta 1: Descarga un respaldo arriba'}
                  </span>
                </div>

                <div>
                  <label className="block text-slate-300 mb-1">
                    Compuerta 2: Escribe REINICIAR *
                  </label>
                  <input
                    type="text"
                    required
                    value={resetConfirmText}
                    onChange={(e) => setResetConfirmText(e.target.value)}
                    placeholder="REINICIAR"
                    className="w-full px-3 py-2 bg-[#0B0E14] border border-red-500/40 rounded-lg text-sm font-mono text-slate-100"
                  />
                </div>

                <div>
                  <label className="block text-slate-300 mb-1 flex items-center gap-1">
                    <Lock className="w-3 h-3" />
                    <span>Compuerta 3: Contraseña ADMIN *</span>
                  </label>
                  <input
                    type="password"
                    required
                    value={resetPassword}
                    onChange={(e) => setResetPassword(e.target.value)}
                    placeholder="Contraseña actual"
                    className="w-full px-3 py-2 bg-[#0B0E14] border border-red-500/40 rounded-lg text-sm text-slate-100"
                  />
                </div>
              </div>

              {resetInstruction && (
                <div className="p-4 rounded-lg bg-[#0B0E14] border border-emerald-500/40 space-y-2">
                  <p className="text-emerald-300 font-semibold">{resetInstruction.message}</p>
                  <p className="text-slate-400">
                    Ejecuta estos comandos localmente en tu terminal con tu archivo JSON de cuenta de servicio:
                  </p>
                  <pre className="p-3 rounded-lg bg-slate-900 border border-slate-700 text-emerald-300 font-mono text-[11px] overflow-x-auto select-all">
{`export GOOGLE_APPLICATION_CREDENTIALS=/ruta/tu-service-account.json
${resetInstruction.command}`}
                  </pre>
                </div>
              )}

              <div className="flex justify-end">
                <Button
                  type="submit"
                  variant="danger"
                  size="sm"
                  disabled={
                    resettingDb ||
                    !backupDownloadedInSession ||
                    resetConfirmText.trim() !== 'REINICIAR' ||
                    !resetPassword
                  }
                  className="gap-1.5"
                >
                  <Trash2 className="w-4 h-4" />
                  <span>
                    {resettingDb ? 'Verificando...' : 'Instrucciones para Reiniciar Base de Datos'}
                  </span>
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
