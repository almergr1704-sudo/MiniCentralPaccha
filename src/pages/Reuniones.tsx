import React, { useEffect, useMemo, useState } from 'react';
import {
  Calendar,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  DollarSign,
  Download,
  FileSpreadsheet,
  FileText,
  Gavel,
  MapPin,
  MessageCircle,
  Plus,
  Save,
  Search,
  ShieldAlert,
  Users,
  X,
} from 'lucide-react';
import { toast } from 'react-hot-toast';
import { useAuth } from '../contexts/AuthContext';
import { isReadOnlyRole } from '../config/permissions';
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
  Pagination,
  useConfirm,
} from '../components/ui';
import { CollectDebtWithMoraModal } from '../components/finanzas/FinanzasModals';
import { formatCurrency } from '../lib/utils';
import { formatLimaDate, getLimaDateString } from '../lib/timezone';
import { exportRowsToExcel, exportTableToPdf, maskDocumentNumber } from '../lib/exportUtils';
import { generateMeetingMinutesPDF } from '../lib/receipts';
import { buildAssemblyNoticeMessage, buildWhatsAppUrl } from '../lib/whatsapp';
import {
  ClientRecord,
  getClientDisplayName,
  subscribeAllClients,
  subscribeSuppliesInfo,
  SupplyInfoRecord,
} from '../services/clientsService';
import { FineRecord } from '../services/finanzasService';
import {
  appealFine,
  AttendanceStatus,
  condoneFine,
  createMeeting,
  finalizeMeetingTransaction,
  MeetingRecord,
  rejectFineAppeal,
  saveMeetingProgress,
  subscribeFines,
  subscribeMeetings,
} from '../services/reunionesService';
import { DEFAULT_GLOBAL_SETTINGS, subscribeGlobalSettings } from '../services/settingsService';
import { GlobalSettings } from '../schemas';

const PAGE_SIZE = 25;

type ReunionesTab = 'ASAMBLEAS' | 'MULTAS';

export default function Reuniones() {
  const { user, userRole } = useAuth();
  const { confirm } = useConfirm();

  const readOnly = isReadOnlyRole(userRole);
  const isAdmin = userRole === 'ADMIN';
  const canManageMeetings = userRole === 'SECRETARIO' || userRole === 'ADMIN';
  const canCollectFines = userRole === 'TESORERO' || userRole === 'ADMIN';

  const [tab, setTab] = useState<ReunionesTab>('ASAMBLEAS');
  const [meetings, setMeetings] = useState<MeetingRecord[]>([]);
  const [fines, setFines] = useState<FineRecord[]>([]);
  const [clients, setClients] = useState<ClientRecord[]>([]);
  const [supplies, setSupplies] = useState<SupplyInfoRecord[]>([]);
  const [settings, setSettings] = useState<GlobalSettings>(DEFAULT_GLOBAL_SETTINGS);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Selected meeting state & local attendance/acta buffer
  const [selectedMeetingId, setSelectedMeetingId] = useState<string | null>(null);
  const [draftAttendance, setDraftAttendance] = useState<Record<string, AttendanceStatus>>({});
  const [draftActa, setDraftActa] = useState('');
  const [attendanceSearch, setAttendanceSearch] = useState('');
  const [savingDraft, setSavingDraft] = useState(false);
  const [finalizing, setFinalizing] = useState(false);

  // New Meeting modal
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [newFecha, setNewFecha] = useState(getLimaDateString());
  const [newMotivo, setNewMotivo] = useState('');
  const [newLugar, setNewLugar] = useState('Local Comunal Paccha');
  const [newInvitados, setNewInvitados] = useState<'SOCIO' | 'TODOS'>('SOCIO');
  const [newTemas, setNewTemas] = useState('');
  const [creatingMeeting, setCreatingMeeting] = useState(false);

  // Fines filters & modals
  const [fineSearch, setFineSearch] = useState('');
  const [fineStatusFilter, setFineStatusFilter] = useState<string>('TODOS');
  const [finePage, setFinePage] = useState(1);

  const [collectFineTarget, setCollectFineTarget] = useState<{
    fine: FineRecord;
    clienteNombre: string;
    codigoSuministro?: string;
  } | null>(null);
  const [appealTarget, setAppealTarget] = useState<FineRecord | null>(null);
  const [appealDetail, setAppealDetail] = useState('');
  const [submittingAppeal, setSubmittingAppeal] = useState(false);

  const [condoneTarget, setCondoneTarget] = useState<{
    fine: FineRecord;
    action: 'CONDONE' | 'REJECT';
  } | null>(null);
  const [condoneReason, setCondoneReason] = useState('');
  const [submittingCondone, setSubmittingCondone] = useState(false);

  useEffect(() => {
    setLoading(true);
    let rMeetings = false;
    let rFines = false;
    let rClients = false;
    const checkDone = () => {
      if (rMeetings && rFines && rClients) setLoading(false);
    };

    const u1 = subscribeMeetings(
      (data) => {
        setMeetings(data);
        rMeetings = true;
        checkDone();
      },
      (err) => {
        setError(err.message);
        setLoading(false);
      }
    );
    const u2 = subscribeFines(
      (data) => {
        setFines(data);
        rFines = true;
        checkDone();
      },
      (err) => {
        setError(err.message);
        setLoading(false);
      }
    );
    const u3 = subscribeAllClients(
      (data) => {
        setClients(data);
        rClients = true;
        checkDone();
      },
      (err) => {
        setError(err.message);
        setLoading(false);
      }
    );
    const u4 = subscribeSuppliesInfo(setSupplies);
    const u5 = subscribeGlobalSettings(setSettings);

    return () => {
      u1();
      u2();
      u3();
      u4();
      u5();
    };
  }, []);

  // Auto-select latest meeting when available
  useEffect(() => {
    if (!selectedMeetingId && meetings.length > 0) {
      setSelectedMeetingId(meetings[0].id);
    }
  }, [meetings, selectedMeetingId]);

  const selectedMeeting = useMemo(
    () => meetings.find((m) => m.id === selectedMeetingId) || null,
    [meetings, selectedMeetingId]
  );

  // Sync draft attendance/acta when switching meeting
  useEffect(() => {
    if (selectedMeeting) {
      setDraftAttendance(selectedMeeting.asistencia || {});
      setDraftActa(selectedMeeting.acta || '');
    }
  }, [selectedMeeting?.id, selectedMeeting?.estado, selectedMeeting?.asistencia, selectedMeeting?.acta]);

  const clientsById = useMemo(() => {
    const map = new Map<string, ClientRecord>();
    for (const c of clients) map.set(c.id, c);
    return map;
  }, [clients]);

  const suppliesByClientId = useMemo(() => {
    const map = new Map<string, SupplyInfoRecord[]>();
    for (const s of supplies) {
      const list = map.get(s.titularActualId) || [];
      list.push(s);
      map.set(s.titularActualId, list);
    }
    return map;
  }, [supplies]);

  // Eligible attendees for the selected meeting
  const eligibleInvitees = useMemo(() => {
    if (!selectedMeeting) return [];
    const q = attendanceSearch.trim().toLowerCase();
    return clients
      .filter((c) => {
        const clientSupplies = suppliesByClientId.get(c.id) || [];
        const hasExistingMark = Boolean(draftAttendance[c.id]);
        if (selectedMeeting.invitados === 'SOCIO') {
          const isSocio =
            c.tipo === 'SOCIO' ||
            clientSupplies.some((s) => s.isSocio && s.estado !== 'INACTIVO');
          if (!isSocio && !hasExistingMark) return false;
        } else {
          const hasActiveOrSuspended = clientSupplies.some((s) => s.estado !== 'INACTIVO');
          if (!hasActiveOrSuspended && c.estado === 'INACTIVO' && !hasExistingMark) return false;
        }

        if (!q) return true;
        const name = getClientDisplayName(c).toLowerCase();
        const supplyMatch = clientSupplies.some((s) =>
          s.codigoSuministro.toLowerCase().includes(q)
        );
        return (
          name.includes(q) ||
          c.dniRuc.toLowerCase().includes(q) ||
          supplyMatch
        );
      })
      .sort((a, b) => getClientDisplayName(a).localeCompare(getClientDisplayName(b)));
  }, [selectedMeeting, clients, suppliesByClientId, draftAttendance, attendanceSearch]);

  const attendanceCounts = useMemo(() => {
    const vals = Object.values(draftAttendance);
    return {
      asistio: vals.filter((v) => v === 'ASISTIO').length,
      justificada: vals.filter((v) => v === 'FALTA_JUSTIFICADA').length,
      injustificada: vals.filter((v) => v === 'FALTA_INJUSTIFICADA').length,
    };
  }, [draftAttendance]);

  const filteredFines = useMemo(() => {
    const q = fineSearch.trim().toLowerCase();
    return fines.filter((f) => {
      if (fineStatusFilter !== 'TODOS' && f.estadoPago !== fineStatusFilter) return false;
      if (!q) return true;
      const c = clientsById.get(f.clientId);
      const clientName = (f.clientName || (c ? getClientDisplayName(c) : '')).toLowerCase();
      return (
        clientName.includes(q) ||
        (f.codigoSuministro || '').toLowerCase().includes(q) ||
        f.motivo.toLowerCase().includes(q) ||
        (c?.dniRuc || '').toLowerCase().includes(q)
      );
    });
  }, [fines, fineSearch, fineStatusFilter, clientsById]);

  useEffect(() => {
    setFinePage(1);
  }, [fineSearch, fineStatusFilter]);

  const totalFinePages = Math.max(1, Math.ceil(filteredFines.length / PAGE_SIZE));
  const paginatedFines = useMemo(
    () => filteredFines.slice((finePage - 1) * PAGE_SIZE, finePage * PAGE_SIZE),
    [filteredFines, finePage]
  );

  const handleCreateMeeting = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !userRole || !canManageMeetings) return;
    setCreatingMeeting(true);
    try {
      const id = await createMeeting(
        {
          fecha: newFecha,
          motivo: newMotivo,
          lugar: newLugar,
          invitados: newInvitados,
          temas: newTemas,
        },
        { uid: user.uid, role: userRole, email: user.email || undefined }
      );
      toast.success('Asamblea programada correctamente.');
      setSelectedMeetingId(id);
      setShowCreateModal(false);
      setNewMotivo('');
      setNewTemas('');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Error al programar asamblea.');
    } finally {
      setCreatingMeeting(false);
    }
  };

  const handleMarkAllRemainingPresent = () => {
    if (!selectedMeeting || selectedMeeting.estado === 'FINALIZADA' || !canManageMeetings) return;
    setDraftAttendance((prev) => {
      const next = { ...prev };
      for (const c of eligibleInvitees) {
        if (!next[c.id]) {
          next[c.id] = 'ASISTIO';
        }
      }
      return next;
    });
  };

  const handleSaveProgress = async () => {
    if (!selectedMeeting || !user || !userRole || !canManageMeetings) return;
    setSavingDraft(true);
    try {
      await saveMeetingProgress({
        meeting: selectedMeeting,
        asistencia: draftAttendance,
        acta: draftActa,
        estado: selectedMeeting.estado === 'PROGRAMADA' ? 'EN_CURSO' : undefined,
        actor: { uid: user.uid, role: userRole, email: user.email || undefined },
      });
      toast.success('Asistencia y borrador de acta guardados.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Error al guardar avance.');
    } finally {
      setSavingDraft(false);
    }
  };

  const handleFinalizeMeeting = async () => {
    if (!selectedMeeting || !user || !userRole || !canManageMeetings) return;
    const injustCount = Object.values(draftAttendance).filter(
      (v) => v === 'FALTA_INJUSTIFICADA'
    ).length;

    const ok = await confirm({
      title: 'Finalizar Asamblea y Generar Multas',
      message: `¿Confirmas cerrar definitivamente la asamblea "${selectedMeeting.motivo}"? Se generarán automáticamente ${injustCount} multa(s) por ${formatCurrency(settings.multaReunion)} c/u para las faltas injustificadas.`,
    });
    if (!ok) return;

    setFinalizing(true);
    try {
      const res = await finalizeMeetingTransaction({
        meeting: selectedMeeting,
        asistencia: draftAttendance,
        acta: draftActa,
        multaReunion: settings.multaReunion,
        clientsById,
        suppliesByClientId,
        actor: { uid: user.uid, role: userRole, email: user.email || undefined },
      });
      toast.success(
        `Asamblea finalizada. Se emitieron ${res.generatedFinesCount} multa(s) automática(s).`
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Error al finalizar asamblea.');
    } finally {
      setFinalizing(false);
    }
  };

  const handleExportMeetingPdf = (meeting: MeetingRecord) => {
    const attendanceMap = meeting.id === selectedMeeting?.id ? draftAttendance : meeting.asistencia || {};
    const actaText = meeting.id === selectedMeeting?.id ? draftActa : meeting.acta || '';

    const rows = Object.entries(attendanceMap).map(([cid, status]) => {
      const c = clientsById.get(cid);
      const clientSupplies = suppliesByClientId.get(cid) || [];
      return {
        nombre: c ? getClientDisplayName(c) : cid,
        dniRuc: c ? maskDocumentNumber(c.dniRuc) : '—',
        tipo: clientSupplies.some((s) => s.isSocio) || c?.tipo === 'SOCIO' ? 'SOCIO' : 'USUARIO',
        asistencia: String(status).replace('_', ' '),
      };
    });

    void generateMeetingMinutesPDF({
      motivo: meeting.motivo,
      fecha: meeting.fecha,
      horaTermino: meeting.horaTermino,
      lugar: meeting.lugar,
      invitados: meeting.invitados,
      estado: meeting.estado,
      temas: meeting.temas,
      acta: actaText,
      attendanceRows: rows,
    });
  };

  const handleSubmitAppeal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!appealTarget || !user || !userRole) return;
    setSubmittingAppeal(true);
    try {
      await appealFine({
        fine: appealTarget,
        detalleApelacion: appealDetail,
        actor: { uid: user.uid, role: userRole, email: user.email || undefined },
      });
      toast.success('Apelación registrada en estado EN REVISIÓN.');
      setAppealTarget(null);
      setAppealDetail('');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Error al registrar apelación.');
    } finally {
      setSubmittingAppeal(false);
    }
  };

  const handleSubmitCondoneOrReject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!condoneTarget || !user || !userRole || !isAdmin) return;
    setSubmittingCondone(true);
    try {
      if (condoneTarget.action === 'CONDONE') {
        await condoneFine({
          fine: condoneTarget.fine,
          motivoCondonacion: condoneReason,
          actor: { uid: user.uid, role: userRole, email: user.email || undefined },
        });
        toast.success('Multa condonada por Administración.');
      } else {
        await rejectFineAppeal({
          fine: condoneTarget.fine,
          motivoRechazo: condoneReason,
          actor: { uid: user.uid, role: userRole, email: user.email || undefined },
        });
        toast.success('Apelación rechazada; multa devuelta a PENDIENTE para cobro.');
      }
      setCondoneTarget(null);
      setCondoneReason('');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Error al resolver multa.');
    } finally {
      setSubmittingCondone(false);
    }
  };

  const handleExportFinesExcel = () => {
    void exportRowsToExcel(
      filteredFines.map((f) => {
        const c = clientsById.get(f.clientId);
        return {
          Fecha: formatLimaDate(f.fecha),
          Titular: f.clientName || (c ? getClientDisplayName(c) : f.clientId),
          Suministro: f.codigoSuministro || '—',
          Motivo: f.motivo,
          MontoOriginal: f.monto,
          SaldoPendiente: f.saldo ?? f.monto,
          EstadoPago: f.estadoPago,
          EstadoApelacion: f.estadoApelacion,
          DetalleApelacion: f.detalleApelacion || '',
          MotivoCondonacion: f.motivoCondonacion || '',
        };
      }),
      'MultasPaccha',
      `Multas_Asambleas_${getLimaDateString()}.xlsx`
    );
  };

  const handleExportFinesPdf = () => {
    void exportTableToPdf({
      title: 'Registro de Multas y Apelaciones — MiniHydro PACCHA',
      subtitle: `Filtro: ${fineStatusFilter} · Total registros: ${filteredFines.length}`,
      headers: ['Fecha', 'Titular', 'Suministro', 'Motivo', 'Monto', 'Saldo', 'Estado', 'Apelación'],
      rows: filteredFines.map((f) => {
        const c = clientsById.get(f.clientId);
        return [
          formatLimaDate(f.fecha),
          f.clientName || (c ? getClientDisplayName(c) : f.clientId),
          f.codigoSuministro || '—',
          f.motivo,
          formatCurrency(f.monto),
          formatCurrency(f.saldo ?? f.monto),
          f.estadoPago,
          f.estadoApelacion,
        ];
      }),
      filename: `Multas_Asambleas_${getLimaDateString()}.pdf`,
      landscape: true,
    });
  };

  if (loading) {
    return (
      <LoadingState
        title="Cargando asambleas y multas"
        description="Consultando sesiones comunales, asistencias y multas..."
      />
    );
  }

  if (error) {
    return <ErrorState description={error} onRetry={() => window.location.reload()} />;
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold text-slate-100 flex items-center gap-2.5">
            <Calendar className="w-6 h-6 text-[#3B82F6]" />
            <span>Reuniones, Asistencia y Multas</span>
          </h2>
          <p className="text-sm text-slate-400 mt-1">
            Convocatorias comunales, control en tiempo real, actas PDF y gestión de multas y apelaciones.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setTab('ASAMBLEAS')}
            className={`px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors ${
              tab === 'ASAMBLEAS'
                ? 'bg-[#3B82F6] text-white'
                : 'bg-slate-800/80 text-slate-400 hover:text-slate-100'
            }`}
          >
            Asambleas ({meetings.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('MULTAS')}
            className={`px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors ${
              tab === 'MULTAS'
                ? 'bg-[#3B82F6] text-white'
                : 'bg-slate-800/80 text-slate-400 hover:text-slate-100'
            }`}
          >
            Multas y Apelaciones ({fines.length})
          </button>

          {canManageMeetings && !readOnly && (
            <Button size="sm" onClick={() => setShowCreateModal(true)} className="gap-1.5">
              <Plus className="w-4 h-4" />
              <span>Nueva Asamblea</span>
            </Button>
          )}
        </div>
      </div>

      {tab === 'ASAMBLEAS' ? (
        meetings.length === 0 ? (
          <EmptyState
            title="No hay asambleas registradas"
            description="Programa la primera reunión comunal para controlar asistencia y actas."
            actionLabel={canManageMeetings && !readOnly ? 'Programar Asamblea' : undefined}
            onAction={canManageMeetings && !readOnly ? () => setShowCreateModal(true) : undefined}
          />
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* Left Sidebar: Meetings List */}
            <div className="lg:col-span-4 space-y-3">
              {meetings.map((m) => {
                const isSelected = m.id === selectedMeeting?.id;
                const badgeVariant =
                  m.estado === 'FINALIZADA'
                    ? 'success'
                    : m.estado === 'EN_CURSO'
                      ? 'warning'
                      : m.estado === 'CANCELADA'
                        ? 'danger'
                        : 'info';
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setSelectedMeetingId(m.id)}
                    className={`w-full text-left p-4 rounded-xl border transition-all ${
                      isSelected
                        ? 'bg-[#3B82F6]/10 border-[#3B82F6]/60 shadow-lg'
                        : 'bg-[#111622] border-slate-800 hover:border-slate-700'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <p className="font-semibold text-sm text-slate-100 line-clamp-2">
                        {m.motivo}
                      </p>
                      <Badge variant={badgeVariant}>{m.estado.replace('_', ' ')}</Badge>
                    </div>
                    <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-400">
                      <span className="font-mono flex items-center gap-1">
                        <Clock className="w-3 h-3" />
                        {m.fecha.slice(0, 10)}
                      </span>
                      <span className="flex items-center gap-1">
                        <MapPin className="w-3 h-3" />
                        {m.lugar}
                      </span>
                      <span className="text-slate-300">
                        {m.invitados === 'SOCIO' ? 'Solo Socios' : 'Todos'}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Right Detail: Attendance & Acta */}
            <div className="lg:col-span-8">
              {selectedMeeting && (
                <Card>
                  <CardHeader className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <CardTitle>{selectedMeeting.motivo}</CardTitle>
                        <Badge
                          variant={
                            selectedMeeting.estado === 'FINALIZADA'
                              ? 'success'
                              : selectedMeeting.estado === 'EN_CURSO'
                                ? 'warning'
                                : 'info'
                          }
                        >
                          {selectedMeeting.estado.replace('_', ' ')}
                        </Badge>
                      </div>
                      <p className="text-xs text-slate-400 mt-1">
                        Fecha: <span className="font-mono">{selectedMeeting.fecha}</span> · Lugar:{' '}
                        {selectedMeeting.lugar} · Convocados:{' '}
                        {selectedMeeting.invitados === 'SOCIO'
                          ? 'Solo Socios'
                          : 'Todos los Titulares'}
                        {selectedMeeting.horaTermino
                          ? ` · Término: ${selectedMeeting.horaTermino}`
                          : ''}
                      </p>
                      {selectedMeeting.temas && (
                        <p className="text-xs text-slate-300 mt-2 bg-[#0B0E14] px-3 py-2 rounded-lg border border-slate-800">
                          <span className="text-slate-500 font-semibold">Agenda:</span>{' '}
                          {selectedMeeting.temas}
                        </p>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <a
                        href={buildWhatsAppUrl(
                          null,
                          buildAssemblyNoticeMessage({
                            motivo: selectedMeeting.motivo,
                            fecha: selectedMeeting.fecha,
                            lugar: selectedMeeting.lugar,
                            invitados: selectedMeeting.invitados,
                            temas: selectedMeeting.temas,
                            multaReunion: settings.multaReunion,
                          })
                        )}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20 text-xs font-medium transition-colors"
                      >
                        <MessageCircle className="w-4 h-4" />
                        <span>Convocar WhatsApp</span>
                      </a>

                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => handleExportMeetingPdf(selectedMeeting)}
                        className="gap-1.5 shrink-0"
                      >
                        <Download className="w-4 h-4 text-blue-400" />
                        <span>Acta PDF</span>
                      </Button>
                    </div>
                  </CardHeader>

                  <CardContent className="space-y-5">
                    {/* Attendance Stats & Toolbar */}
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="flex flex-wrap items-center gap-4 text-xs font-mono tabular-nums">
                        <span className="text-emerald-400">
                          Asistieron: <strong>{attendanceCounts.asistio}</strong>
                        </span>
                        <span className="text-amber-400">
                          Justificadas: <strong>{attendanceCounts.justificada}</strong>
                        </span>
                        <span className="text-red-400">
                          Injustificadas: <strong>{attendanceCounts.injustificada}</strong>
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <div className="relative">
                          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                          <input
                            type="text"
                            value={attendanceSearch}
                            onChange={(e) => setAttendanceSearch(e.target.value)}
                            placeholder="Filtrar asistente..."
                            className="pl-8 pr-3 py-1.5 bg-[#0B0E14] border border-slate-700 rounded-lg text-xs text-slate-100 w-44"
                          />
                        </div>
                        {canManageMeetings &&
                          !readOnly &&
                          selectedMeeting.estado !== 'FINALIZADA' && (
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={handleMarkAllRemainingPresent}
                            >
                              Marcar pendientes Asistió
                            </Button>
                          )}
                      </div>
                    </div>

                    {/* Attendance Checklist */}
                    <div className="border border-slate-800 rounded-xl overflow-hidden max-h-[360px] overflow-y-auto divide-y divide-slate-800/80">
                      {eligibleInvitees.length === 0 ? (
                        <div className="p-6 text-center text-xs text-slate-400">
                          No hay convocados que coincidan con el filtro.
                        </div>
                      ) : (
                        eligibleInvitees.map((c) => {
                          const currentStatus = draftAttendance[c.id];
                          const clientSupplies = suppliesByClientId.get(c.id) || [];
                          const locked =
                            !canManageMeetings ||
                            readOnly ||
                            selectedMeeting.estado === 'FINALIZADA' ||
                            selectedMeeting.estado === 'CANCELADA';
                          return (
                            <div
                              key={c.id}
                              className="px-4 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 bg-[#0B0E14]/50 hover:bg-slate-800/30"
                            >
                              <div className="min-w-0">
                                <p className="text-xs font-semibold text-slate-100 truncate">
                                  {getClientDisplayName(c)}
                                </p>
                                <p className="text-[11px] font-mono text-slate-500">
                                  {maskDocumentNumber(c.dniRuc)} ·{' '}
                                  {clientSupplies.map((s) => s.codigoSuministro).join(', ') ||
                                    'Sin suministro'}
                                </p>
                              </div>

                              <div className="flex items-center gap-1.5 shrink-0">
                                <a
                                  href={buildWhatsAppUrl(
                                    c.telefono,
                                    buildAssemblyNoticeMessage({
                                      clienteNombre: getClientDisplayName(c),
                                      motivo: selectedMeeting.motivo,
                                      fecha: selectedMeeting.fecha,
                                      lugar: selectedMeeting.lugar,
                                      invitados: selectedMeeting.invitados,
                                      temas: selectedMeeting.temas,
                                      multaReunion: settings.multaReunion,
                                    })
                                  )}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  title="Enviar convocatoria por WhatsApp"
                                  className="p-1.5 rounded-md text-emerald-400 hover:bg-emerald-500/10 transition-colors"
                                >
                                  <MessageCircle className="w-3.5 h-3.5" />
                                </a>
                                {(
                                  [
                                    ['ASISTIO', 'Asistió', 'bg-emerald-500/20 text-emerald-300 border-emerald-500/50'],
                                    [
                                      'FALTA_JUSTIFICADA',
                                      'F. Justif.',
                                      'bg-amber-500/20 text-amber-300 border-amber-500/50',
                                    ],
                                    [
                                      'FALTA_INJUSTIFICADA',
                                      'F. Injust.',
                                      'bg-red-500/20 text-red-300 border-red-500/50',
                                    ],
                                  ] as const
                                ).map(([val, label, activeCls]) => {
                                  const active = currentStatus === val;
                                  return (
                                    <button
                                      key={val}
                                      type="button"
                                      disabled={locked}
                                      onClick={() =>
                                        setDraftAttendance((prev) => ({ ...prev, [c.id]: val }))
                                      }
                                      className={`px-2.5 py-1 rounded-md text-[11px] font-medium border transition-colors ${
                                        active
                                          ? activeCls
                                          : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-slate-200'
                                      } disabled:opacity-60`}
                                    >
                                      {label}
                                    </button>
                                  );
                                })}
                              </div>
                            </div>
                          );
                        })
                      )}
                    </div>

                    {/* Acta Editor */}
                    <div>
                      <label className="block text-xs font-semibold text-slate-300 mb-1.5 flex items-center gap-1.5">
                        <FileText className="w-3.5 h-3.5 text-slate-400" />
                        <span>Acta y Acuerdos de Asamblea</span>
                      </label>
                      <textarea
                        rows={5}
                        maxLength={10000}
                        disabled={
                          !canManageMeetings ||
                          readOnly ||
                          selectedMeeting.estado === 'FINALIZADA' ||
                          selectedMeeting.estado === 'CANCELADA'
                        }
                        value={draftActa}
                        onChange={(e) => setDraftActa(e.target.value)}
                        placeholder="Redacte los acuerdos principales, votación y observaciones de la asamblea..."
                        className="w-full px-3.5 py-2.5 bg-[#0B0E14] border border-slate-700 rounded-xl text-xs text-slate-100 disabled:opacity-70"
                      />
                    </div>

                    {/* Action Footer */}
                    {canManageMeetings &&
                      !readOnly &&
                      selectedMeeting.estado !== 'FINALIZADA' &&
                      selectedMeeting.estado !== 'CANCELADA' && (
                        <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-slate-800">
                          <p className="text-[11px] text-slate-400">
                            Multa configurada por falta injustificada:{' '}
                            <span className="font-mono text-amber-400 font-semibold">
                              {formatCurrency(settings.multaReunion)}
                            </span>
                          </p>
                          <div className="flex flex-wrap items-center gap-2">
                            <Button
                              type="button"
                              variant="outline"
                              disabled={savingDraft || finalizing}
                              onClick={() => void handleSaveProgress()}
                              className="gap-1.5"
                            >
                              <Save className="w-4 h-4" />
                              <span>{savingDraft ? 'Guardando...' : 'Guardar Avance'}</span>
                            </Button>
                            <Button
                              type="button"
                              variant="success"
                              disabled={savingDraft || finalizing}
                              onClick={() => void handleFinalizeMeeting()}
                              className="gap-1.5"
                            >
                              <ClipboardCheck className="w-4 h-4" />
                              <span>
                                {finalizing
                                  ? 'Finalizando...'
                                  : 'Finalizar Asamblea y Generar Multas'}
                              </span>
                            </Button>
                          </div>
                        </div>
                      )}
                  </CardContent>
                </Card>
              )}
            </div>
          </div>
        )
      ) : (
        /* TAB: MULTAS Y APELACIONES */
        <Card>
          <CardHeader className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div>
              <CardTitle>Gestión de Multas, Apelaciones y Condonaciones</CardTitle>
              <p className="text-xs text-slate-400 mt-0.5">
                Secretario apela multas · Administrador condona o rechaza · Tesorero cobra con pagos parciales.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={fineSearch}
                  onChange={(e) => setFineSearch(e.target.value)}
                  placeholder="Buscar titular, suministro o motivo..."
                  className="pl-8 pr-3 py-1.5 bg-[#0B0E14] border border-slate-700 rounded-lg text-xs text-slate-100 w-56"
                />
              </div>

              <select
                value={fineStatusFilter}
                onChange={(e) => setFineStatusFilter(e.target.value)}
                className="px-2.5 py-1.5 bg-[#0B0E14] border border-slate-700 rounded-lg text-xs text-slate-100"
              >
                <option value="TODOS">Todos los estados</option>
                <option value="PENDIENTE">Pendientes</option>
                <option value="PARCIAL">Pago Parcial</option>
                <option value="APELADA">Apeladas</option>
                <option value="PAGADA">Pagadas</option>
                <option value="CONDONADA">Condonadas</option>
              </select>

              <Button
                variant="outline"
                size="sm"
                onClick={handleExportFinesExcel}
                className="gap-1.5"
              >
                <FileSpreadsheet className="w-4 h-4 text-emerald-400" />
                <span>Excel</span>
              </Button>
              <Button variant="outline" size="sm" onClick={handleExportFinesPdf} className="gap-1.5">
                <Download className="w-4 h-4 text-blue-400" />
                <span>PDF</span>
              </Button>
            </div>
          </CardHeader>

          <CardContent className="p-0">
            {paginatedFines.length === 0 ? (
              <div className="p-6">
                <EmptyState
                  title="Sin multas registradas"
                  description="No se encontraron multas para los criterios actuales."
                />
              </div>
            ) : (
              <>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-[#0B0E14] text-slate-400 border-b border-slate-800">
                      <tr>
                        <th className="px-4 py-3 font-semibold">Fecha</th>
                        <th className="px-4 py-3 font-semibold">Titular / Suministro</th>
                        <th className="px-4 py-3 font-semibold">Motivo</th>
                        <th className="px-4 py-3 font-semibold text-right">Monto / Saldo</th>
                        <th className="px-4 py-3 font-semibold">Apelación / Resolución</th>
                        <th className="px-4 py-3 font-semibold">Estado</th>
                        <th className="px-4 py-3 font-semibold text-right">Acciones</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/80">
                      {paginatedFines.map((f) => {
                        const c = clientsById.get(f.clientId);
                        const clientName = f.clientName || (c ? getClientDisplayName(c) : f.clientId);
                        const saldoActual = Number(f.saldo ?? f.monto ?? 0);
                        const payable =
                          f.estadoPago === 'PENDIENTE' ||
                          f.estadoPago === 'PARCIAL' ||
                          f.estadoPago === 'APELADA';

                        const statusVariant =
                          f.estadoPago === 'PAGADA' || f.estadoPago === 'PAGADO'
                            ? 'success'
                            : f.estadoPago === 'CONDONADA' || f.estadoPago === 'EXONERADO'
                              ? 'info'
                              : f.estadoPago === 'APELADA'
                                ? 'warning'
                                : 'danger';

                        return (
                          <tr key={f.id} className="hover:bg-slate-800/35 transition-colors">
                            <td className="px-4 py-3 font-mono text-slate-300">
                              {formatLimaDate(f.fecha)}
                            </td>
                            <td className="px-4 py-3">
                              <p className="font-semibold text-slate-100">{clientName}</p>
                              <p className="text-[11px] font-mono text-slate-500">
                                {f.codigoSuministro || 'Sin suministro'}
                              </p>
                            </td>
                            <td className="px-4 py-3 text-slate-300 max-w-xs">{f.motivo}</td>
                            <td className="px-4 py-3 text-right font-mono tabular-nums">
                              <p className="text-slate-200 font-semibold">
                                {formatCurrency(saldoActual)}
                              </p>
                              {saldoActual !== f.monto && (
                                <p className="text-[11px] text-slate-500">
                                  de {formatCurrency(f.monto)}
                                </p>
                              )}
                            </td>
                            <td className="px-4 py-3 max-w-xs">
                              <p className="text-slate-300 text-[11px]">
                                {f.estadoApelacion !== 'NINGUNA'
                                  ? `Apelación: ${f.estadoApelacion}`
                                  : '—'}
                              </p>
                              {f.detalleApelacion && (
                                <p className="text-[11px] text-amber-300 truncate">
                                  {f.detalleApelacion}
                                </p>
                              )}
                              {f.motivoCondonacion && (
                                <p className="text-[11px] text-blue-300 truncate">
                                  {f.motivoCondonacion}
                                </p>
                              )}
                            </td>
                            <td className="px-4 py-3">
                              <Badge variant={statusVariant}>{f.estadoPago}</Badge>
                            </td>
                            <td className="px-4 py-3">
                              <div className="flex items-center justify-end gap-1.5 flex-wrap">
                                {canCollectFines && !readOnly && payable && saldoActual > 0 && (
                                  <Button
                                    size="sm"
                                    variant="success"
                                    onClick={() =>
                                      setCollectFineTarget({
                                        fine: f,
                                        clienteNombre: clientName,
                                        codigoSuministro: f.codigoSuministro,
                                      })
                                    }
                                    className="gap-1"
                                  >
                                    <DollarSign className="w-3.5 h-3.5" />
                                    <span>Cobrar</span>
                                  </Button>
                                )}

                                {canManageMeetings &&
                                  !readOnly &&
                                  f.estadoPago === 'PENDIENTE' && (
                                    <Button
                                      size="sm"
                                      variant="outline"
                                      onClick={() => {
                                        setAppealTarget(f);
                                        setAppealDetail('');
                                      }}
                                      className="gap-1"
                                    >
                                      <Gavel className="w-3.5 h-3.5 text-amber-400" />
                                      <span>Apelar</span>
                                    </Button>
                                  )}

                                {isAdmin && payable && (
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    onClick={() => {
                                      setCondoneTarget({ fine: f, action: 'CONDONE' });
                                      setCondoneReason('');
                                    }}
                                    className="gap-1"
                                  >
                                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                                    <span>Condonar</span>
                                  </Button>
                                )}

                                {isAdmin && f.estadoPago === 'APELADA' && (
                                  <Button
                                    size="sm"
                                    variant="danger"
                                    onClick={() => {
                                      setCondoneTarget({ fine: f, action: 'REJECT' });
                                      setCondoneReason('');
                                    }}
                                    className="gap-1"
                                  >
                                    <ShieldAlert className="w-3.5 h-3.5" />
                                    <span>Rechazar</span>
                                  </Button>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                <Pagination
                  currentPage={finePage}
                  totalPages={totalFinePages}
                  totalItems={filteredFines.length}
                  itemsPerPage={PAGE_SIZE}
                  onPageChange={setFinePage}
                />
              </>
            )}
          </CardContent>
        </Card>
      )}

      {/* New Meeting Modal */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4">
          <div className="w-full max-w-lg rounded-2xl bg-[#111622] border border-slate-800 shadow-2xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-800 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Users className="w-5 h-5 text-[#3B82F6]" />
                <h3 className="text-base font-bold text-slate-100">Programar Asamblea Comunal</h3>
              </div>
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={(e) => void handleCreateMeeting(e)} className="p-6 space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-400 mb-1">Fecha *</label>
                  <input
                    type="date"
                    required
                    value={newFecha}
                    onChange={(e) => setNewFecha(e.target.value)}
                    className="w-full px-3 py-2 bg-[#0B0E14] border border-slate-700 rounded-lg text-sm font-mono text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-slate-400 mb-1">Convocatoria *</label>
                  <select
                    value={newInvitados}
                    onChange={(e) => setNewInvitados(e.target.value as 'SOCIO' | 'TODOS')}
                    className="w-full px-3 py-2 bg-[#0B0E14] border border-slate-700 rounded-lg text-sm text-slate-100"
                  >
                    <option value="SOCIO">Solo Socios</option>
                    <option value="TODOS">Todos (Socios y Usuarios)</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-slate-400 mb-1">Motivo / Título de Asamblea *</label>
                <input
                  type="text"
                  required
                  minLength={3}
                  maxLength={200}
                  value={newMotivo}
                  onChange={(e) => setNewMotivo(e.target.value)}
                  placeholder="Ej. Asamblea General Ordinaria de Noviembre"
                  className="w-full px-3 py-2 bg-[#0B0E14] border border-slate-700 rounded-lg text-sm text-slate-100"
                />
              </div>

              <div>
                <label className="block text-slate-400 mb-1">Lugar *</label>
                <input
                  type="text"
                  required
                  minLength={2}
                  maxLength={150}
                  value={newLugar}
                  onChange={(e) => setNewLugar(e.target.value)}
                  className="w-full px-3 py-2 bg-[#0B0E14] border border-slate-700 rounded-lg text-sm text-slate-100"
                />
              </div>

              <div>
                <label className="block text-slate-400 mb-1">Temas / Agenda</label>
                <textarea
                  rows={3}
                  maxLength={1500}
                  value={newTemas}
                  onChange={(e) => setNewTemas(e.target.value)}
                  placeholder="Puntos de agenda a tratar..."
                  className="w-full px-3 py-2 bg-[#0B0E14] border border-slate-700 rounded-lg text-sm text-slate-100"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-800">
                <Button type="button" variant="outline" onClick={() => setShowCreateModal(false)}>
                  Cancelar
                </Button>
                <Button type="submit" disabled={creatingMeeting}>
                  {creatingMeeting ? 'Creando...' : 'Programar Asamblea'}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Appeal Fine Modal (SECRETARIO / ADMIN) */}
      {appealTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4">
          <div className="w-full max-w-md rounded-2xl bg-[#111622] border border-slate-800 shadow-2xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-800 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Gavel className="w-5 h-5 text-amber-400" />
                <h3 className="text-base font-bold text-slate-100">Registrar Apelación de Multa</h3>
              </div>
              <button
                type="button"
                onClick={() => setAppealTarget(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={(e) => void handleSubmitAppeal(e)} className="p-6 space-y-4 text-xs">
              <div className="p-3 rounded-lg bg-[#0B0E14] border border-slate-800 space-y-1">
                <p className="font-semibold text-slate-100">
                  {appealTarget.clientName || appealTarget.clientId}
                </p>
                <p className="text-slate-400">
                  Multa: <span className="font-mono">{formatCurrency(appealTarget.monto)}</span> ·{' '}
                  {appealTarget.motivo}
                </p>
              </div>

              <div>
                <label className="block text-slate-400 mb-1">
                  Sustento / Justificación de Apelación *
                </label>
                <textarea
                  rows={3}
                  required
                  minLength={8}
                  maxLength={500}
                  value={appealDetail}
                  onChange={(e) => setAppealDetail(e.target.value)}
                  placeholder="Ej. Presentó certificado médico / justificación aprobada por junta..."
                  className="w-full px-3 py-2 bg-[#0B0E14] border border-slate-700 rounded-lg text-sm text-slate-100"
                />
              </div>

              <div className="flex justify-end gap-2">
                <Button type="button" variant="outline" onClick={() => setAppealTarget(null)}>
                  Cancelar
                </Button>
                <Button type="submit" disabled={submittingAppeal}>
                  {submittingAppeal ? 'Enviando...' : 'Enviar Apelación a Revisión'}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Condone / Reject Appeal Modal (ADMIN ONLY) */}
      {condoneTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4">
          <div className="w-full max-w-md rounded-2xl bg-[#111622] border border-slate-800 shadow-2xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-800 flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-100">
                {condoneTarget.action === 'CONDONE'
                  ? 'Aprobar Condonación de Multa'
                  : 'Rechazar Apelación de Multa'}
              </h3>
              <button
                type="button"
                onClick={() => setCondoneTarget(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form
              onSubmit={(e) => void handleSubmitCondoneOrReject(e)}
              className="p-6 space-y-4 text-xs"
            >
              <div className="p-3 rounded-lg bg-[#0B0E14] border border-slate-800 space-y-1">
                <p className="font-semibold text-slate-100">
                  {condoneTarget.fine.clientName || condoneTarget.fine.clientId}
                </p>
                <p className="text-slate-400">
                  Saldo actual:{' '}
                  <span className="font-mono text-amber-300">
                    {formatCurrency(condoneTarget.fine.saldo ?? condoneTarget.fine.monto)}
                  </span>
                </p>
                {condoneTarget.fine.detalleApelacion && (
                  <p className="text-slate-300 mt-1">
                    Apelación: {condoneTarget.fine.detalleApelacion}
                  </p>
                )}
              </div>

              <div>
                <label className="block text-slate-400 mb-1">
                  {condoneTarget.action === 'CONDONE'
                    ? 'Motivo obligatorio de condonación (ADMIN) *'
                    : 'Motivo de rechazo *'}
                </label>
                <textarea
                  rows={3}
                  required
                  minLength={5}
                  maxLength={450}
                  value={condoneReason}
                  onChange={(e) => setCondoneReason(e.target.value)}
                  placeholder="Describa la resolución administrativa..."
                  className="w-full px-3 py-2 bg-[#0B0E14] border border-slate-700 rounded-lg text-sm text-slate-100"
                />
              </div>

              <div className="flex justify-end gap-2">
                <Button type="button" variant="outline" onClick={() => setCondoneTarget(null)}>
                  Cancelar
                </Button>
                <Button
                  type="submit"
                  variant={condoneTarget.action === 'CONDONE' ? 'success' : 'danger'}
                  disabled={submittingCondone}
                >
                  {submittingCondone
                    ? 'Procesando...'
                    : condoneTarget.action === 'CONDONE'
                      ? 'Confirmar Condonación'
                      : 'Rechazar y Mantener Cobro'}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Collect Fine Payment Modal (TESORERO / ADMIN) */}
      <CollectDebtWithMoraModal
        isOpen={Boolean(collectFineTarget)}
        onClose={() => setCollectFineTarget(null)}
        targetType="MULTA"
        consumption={null}
        fine={collectFineTarget?.fine || null}
        clienteNombre={collectFineTarget?.clienteNombre || ''}
        codigoSuministro={collectFineTarget?.codigoSuministro}
        settings={settings}
      />
    </div>
  );
}
