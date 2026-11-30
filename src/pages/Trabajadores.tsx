import React, { useEffect, useMemo, useState } from 'react';
import {
  Briefcase,
  DollarSign,
  Download,
  Edit3,
  Eye,
  EyeOff,
  FileSpreadsheet,
  Lock,
  Plus,
  Search,
  UserCheck,
  Users,
  Wallet,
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
import { formatCurrency } from '../lib/utils';
import {
  formatLimaDate,
  formatLimaDateTime,
  formatLimaMonthLabel,
  getLimaMonthString,
} from '../lib/timezone';
import { exportRowsToExcel, exportTableToPdf, maskDocumentNumber } from '../lib/exportUtils';
import { generateSalaryPayslipPDF } from '../lib/receipts';
import { appendAuditLog } from '../services/auditService';
import { CierreRecord, subscribeCierres } from '../services/finanzasService';
import {
  createTrabajador,
  PagoSueldoRecord,
  payWorkerSalaryTransaction,
  subscribePagosSueldos,
  subscribeTrabajadores,
  TrabajadorRecord,
  updateTrabajador,
} from '../services/trabajadoresService';

const PAGE_SIZE = 25;

type WorkersTab = 'PADRON' | 'PAGOS';

export default function Trabajadores() {
  const { user, userRole } = useAuth();
  const { confirm } = useConfirm();
  const readOnly = isReadOnlyRole(userRole);
  const canManage = userRole === 'ADMIN' || userRole === 'TESORERO';

  const [tab, setTab] = useState<WorkersTab>('PADRON');
  const [trabajadores, setTrabajadores] = useState<TrabajadorRecord[]>([]);
  const [pagos, setPagos] = useState<PagoSueldoRecord[]>([]);
  const [cierres, setCierres] = useState<CierreRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Filters
  const [searchTerm, setSearchTerm] = useState('');
  const [estadoFilter, setEstadoFilter] = useState<'TODOS' | 'ACTIVO' | 'INACTIVO'>('TODOS');
  const [mesFilter, setMesFilter] = useState<string>('TODOS');
  const [pagePadron, setPagePadron] = useState(1);
  const [pagePagos, setPagePagos] = useState(1);

  // Sensitive salary masking state (workerId -> revealed)
  const [revealedSalaries, setRevealedSalaries] = useState<Record<string, boolean>>({});
  const [revealedDnis, setRevealedDnis] = useState<Record<string, boolean>>({});

  // Create / Edit Worker Modal
  const [workerModalOpen, setWorkerModalOpen] = useState(false);
  const [editingWorker, setEditingWorker] = useState<TrabajadorRecord | null>(null);
  const [nombres, setNombres] = useState('');
  const [apellidos, setApellidos] = useState('');
  const [dni, setDni] = useState('');
  const [cargo, setCargo] = useState('');
  const [sueldoMensual, setSueldoMensual] = useState('');
  const [telefono, setTelefono] = useState('');
  const [correo, setCorreo] = useState('');
  const [direccion, setDireccion] = useState('');
  const [estadoWorker, setEstadoWorker] = useState<'ACTIVO' | 'INACTIVO'>('ACTIVO');
  const [savingWorker, setSavingWorker] = useState(false);

  // Pay Salary Modal
  const [payTarget, setPayTarget] = useState<TrabajadorRecord | null>(null);
  const [mesPagado, setMesPagado] = useState(getLimaMonthString());
  const [montoPagar, setMontoPagar] = useState('');
  const [metodoPago, setMetodoPago] = useState<'EFECTIVO' | 'TRANSFERENCIA' | 'TARJETA'>('EFECTIVO');
  const [observacionesPago, setObservacionesPago] = useState('');
  const [paying, setPaying] = useState(false);

  useEffect(() => {
    setLoading(true);
    let readyWorkers = false;
    let readyPagos = false;
    const done = () => {
      if (readyWorkers && readyPagos) setLoading(false);
    };

    const u1 = subscribeTrabajadores(
      (data) => {
        setTrabajadores(data);
        readyWorkers = true;
        done();
      },
      (err) => {
        setError(err.message);
        setLoading(false);
      }
    );

    const u2 = subscribePagosSueldos(
      (data) => {
        setPagos(data);
        readyPagos = true;
        done();
      },
      (err) => {
        setError(err.message);
        setLoading(false);
      }
    );

    const u3 = subscribeCierres(setCierres);

    return () => {
      u1();
      u2();
      u3();
    };
  }, []);

  const currentLimaMonth = getLimaMonthString();
  const isCurrentCashMonthClosed = useMemo(
    () => cierres.some((c) => c.mes === currentLimaMonth && c.estado === 'CERRADO'),
    [cierres, currentLimaMonth]
  );

  const filteredWorkers = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return trabajadores.filter((t) => {
      if (estadoFilter !== 'TODOS' && t.estado !== estadoFilter) return false;
      if (!q) return true;
      const full = `${t.nombres} ${t.apellidos}`.toLowerCase();
      return (
        full.includes(q) ||
        t.dni.toLowerCase().includes(q) ||
        t.cargo.toLowerCase().includes(q)
      );
    });
  }, [trabajadores, estadoFilter, searchTerm]);

  const filteredPagos = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return pagos.filter((p) => {
      if (mesFilter !== 'TODOS' && p.mesPagado !== mesFilter) return false;
      if (!q) return true;
      return (
        p.trabajadorNombreCompleto.toLowerCase().includes(q) ||
        p.trabajadorDni.toLowerCase().includes(q) ||
        p.trabajadorCargo.toLowerCase().includes(q) ||
        p.comprobante.toLowerCase().includes(q)
      );
    });
  }, [pagos, mesFilter, searchTerm]);

  useEffect(() => {
    setPagePadron(1);
    setPagePagos(1);
  }, [searchTerm, estadoFilter, mesFilter, tab]);

  const totalPadronPages = Math.max(1, Math.ceil(filteredWorkers.length / PAGE_SIZE));
  const paginatedWorkers = useMemo(
    () => filteredWorkers.slice((pagePadron - 1) * PAGE_SIZE, pagePadron * PAGE_SIZE),
    [filteredWorkers, pagePadron]
  );

  const totalPagosPages = Math.max(1, Math.ceil(filteredPagos.length / PAGE_SIZE));
  const paginatedPagos = useMemo(
    () => filteredPagos.slice((pagePagos - 1) * PAGE_SIZE, pagePagos * PAGE_SIZE),
    [filteredPagos, pagePagos]
  );

  const kpis = useMemo(() => {
    const activeWorkers = trabajadores.filter((t) => t.estado === 'ACTIVO');
    const monthPagos = pagos.filter(
      (p) => p.mesPagado === currentLimaMonth && p.estado === 'VIGENTE'
    );
    const totalPagadoMes = monthPagos.reduce((acc, p) => acc + Number(p.monto || 0), 0);
    const totalHistoricoPagos = pagos
      .filter((p) => p.estado === 'VIGENTE')
      .reduce((acc, p) => acc + Number(p.monto || 0), 0);

    return {
      activos: activeWorkers.length,
      total: trabajadores.length,
      pagosMesCount: monthPagos.length,
      totalPagadoMes: Number(totalPagadoMes.toFixed(2)),
      totalHistoricoPagos: Number(totalHistoricoPagos.toFixed(2)),
    };
  }, [trabajadores, pagos, currentLimaMonth]);

  const paidInSelectedPayMonth = useMemo(() => {
    const set = new Set<string>();
    for (const p of pagos) {
      if (p.mesPagado === mesPagado && p.estado === 'VIGENTE') {
        set.add(p.trabajadorId);
      }
    }
    return set;
  }, [pagos, mesPagado]);

  const handleToggleRevealSalary = async (worker: TrabajadorRecord) => {
    const next = !revealedSalaries[worker.id];
    setRevealedSalaries((prev) => ({ ...prev, [worker.id]: next }));
    if (next && user && userRole) {
      try {
        await appendAuditLog({
          uid: user.uid,
          rol: userRole,
          usuarioEmail: user.email || undefined,
          accion: 'VER_DATO_SENSIBLE',
          modulo: 'TRABAJADORES',
          documentoAfectado: `trabajadores/${worker.id}`,
          valoresAntes: null,
          valoresDespues: {
            campo: 'sueldoMensual',
            trabajador: `${worker.nombres} ${worker.apellidos}`,
          },
        });
      } catch {
        // Non-blocking audit log fallback
      }
    }
  };

  const handleToggleRevealDni = async (worker: TrabajadorRecord) => {
    const next = !revealedDnis[worker.id];
    setRevealedDnis((prev) => ({ ...prev, [worker.id]: next }));
    if (next && user && userRole) {
      try {
        await appendAuditLog({
          uid: user.uid,
          rol: userRole,
          usuarioEmail: user.email || undefined,
          accion: 'VER_DATO_SENSIBLE',
          modulo: 'TRABAJADORES',
          documentoAfectado: `trabajadores/${worker.id}`,
          valoresAntes: null,
          valoresDespues: {
            campo: 'dni',
            trabajador: `${worker.nombres} ${worker.apellidos}`,
          },
        });
      } catch {
        // Non-blocking
      }
    }
  };

  const openCreateModal = () => {
    setEditingWorker(null);
    setNombres('');
    setApellidos('');
    setDni('');
    setCargo('');
    setSueldoMensual('');
    setTelefono('');
    setCorreo('');
    setDireccion('');
    setEstadoWorker('ACTIVO');
    setWorkerModalOpen(true);
  };

  const openEditModal = (worker: TrabajadorRecord) => {
    setEditingWorker(worker);
    setNombres(worker.nombres);
    setApellidos(worker.apellidos);
    setDni(worker.dni);
    setCargo(worker.cargo);
    setSueldoMensual(String(worker.sueldoMensual));
    setTelefono(worker.telefono || '');
    setCorreo(worker.correo || '');
    setDireccion(worker.direccion || '');
    setEstadoWorker(worker.estado);
    setWorkerModalOpen(true);
  };

  const handleSaveWorker = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !userRole || !canManage) return;

    if (!/^\d{8}$/.test(dni.trim())) {
      toast.error('El DNI debe contener exactamente 8 dígitos numéricos.');
      return;
    }
    const salaryNum = Number(sueldoMensual);
    if (Number.isNaN(salaryNum) || salaryNum < 0) {
      toast.error('Ingrese un sueldo mensual válido (>= 0).');
      return;
    }

    setSavingWorker(true);
    try {
      if (editingWorker) {
        await updateTrabajador(
          editingWorker,
          {
            nombres,
            apellidos,
            dni,
            cargo,
            sueldoMensual: salaryNum,
            telefono,
            correo,
            direccion,
            estado: estadoWorker,
          },
          { uid: user.uid, role: userRole, email: user.email || undefined }
        );
        toast.success('Datos del trabajador actualizados.');
      } else {
        await createTrabajador(
          {
            nombres,
            apellidos,
            dni,
            cargo,
            sueldoMensual: salaryNum,
            telefono,
            correo,
            direccion,
          },
          { uid: user.uid, role: userRole, email: user.email || undefined }
        );
        toast.success('Trabajador registrado en el padrón.');
      }
      setWorkerModalOpen(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Error al guardar trabajador.');
    } finally {
      setSavingWorker(false);
    }
  };

  const openPayModal = (worker: TrabajadorRecord) => {
    setPayTarget(worker);
    setMesPagado(currentLimaMonth);
    setMontoPagar(worker.sueldoMensual.toFixed(2));
    setMetodoPago('EFECTIVO');
    setObservacionesPago('');
  };

  const handlePaySalary = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payTarget || !user || !userRole || !canManage) return;
    if (isCurrentCashMonthClosed) {
      toast.error(
        `El mes de caja actual (${currentLimaMonth}) está CERRADO. No se pueden emitir pagos de sueldo.`
      );
      return;
    }
    const amountNum = Number(montoPagar);
    if (Number.isNaN(amountNum) || amountNum <= 0) {
      toast.error('El monto a pagar debe ser mayor a cero.');
      return;
    }

    const nombreCompleto = `${payTarget.nombres} ${payTarget.apellidos}`.trim();
    const ok = await confirm({
      title: 'Confirmar Pago de Sueldo',
      message: `¿Confirmas pagar ${formatCurrency(amountNum)} a ${nombreCompleto} correspondiente a ${formatLimaMonthLabel(mesPagado)} (${metodoPago})? Se registrará el egreso en caja y se descargará la boleta PDF.`,
    });
    if (!ok) return;

    setPaying(true);
    try {
      const res = await payWorkerSalaryTransaction({
        trabajador: payTarget,
        mesPagado,
        monto: amountNum,
        metodoPago,
        observaciones: observacionesPago,
        actor: { uid: user.uid, role: userRole, email: user.email || undefined },
      });
      toast.success(`Sueldo pagado con comprobante ${res.comprobante}.`);
      generateSalaryPayslipPDF({
        comprobante: res.comprobante,
        trabajadorNombreCompleto: nombreCompleto,
        trabajadorDni: payTarget.dni,
        trabajadorCargo: payTarget.cargo,
        mesPagado,
        fechaPago: res.pagoRecord.fechaPago,
        monto: amountNum,
        metodoPago,
        observaciones: observacionesPago.trim() || undefined,
      });
      setPayTarget(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Error al registrar pago de sueldo.');
    } finally {
      setPaying(false);
    }
  };

  const handleExportExcel = () => {
    if (tab === 'PADRON') {
      exportRowsToExcel(
        filteredWorkers.map((t) => ({
          Nombres: t.nombres,
          Apellidos: t.apellidos,
          DNI: maskDocumentNumber(t.dni),
          Cargo: t.cargo,
          Estado: t.estado,
          Telefono: t.telefono || '—',
          Correo: t.correo || '—',
          FechaRegistro: formatLimaDate(t.fechaRegistro),
        })),
        'Trabajadores',
        `Trabajadores_Paccha_${currentLimaMonth}.xlsx`
      );
    } else {
      exportRowsToExcel(
        filteredPagos.map((p) => ({
          Comprobante: p.comprobante,
          Trabajador: p.trabajadorNombreCompleto,
          DNI: maskDocumentNumber(p.trabajadorDni),
          Cargo: p.trabajadorCargo,
          MesPagado: p.mesPagado,
          FechaPago: formatLimaDateTime(p.fechaPago),
          Monto: p.monto,
          Estado: p.estado,
          Observaciones: p.observaciones || '',
        })),
        'PagosSueldos',
        `Pagos_Sueldos_Paccha_${mesFilter === 'TODOS' ? currentLimaMonth : mesFilter}.xlsx`
      );
    }
  };

  const handleExportPdf = () => {
    if (tab === 'PADRON') {
      exportTableToPdf({
        title: 'Padrón de Trabajadores — MiniHydro PACCHA',
        subtitle: `Registros: ${filteredWorkers.length}`,
        headers: ['Trabajador', 'DNI', 'Cargo', 'Estado', 'Teléfono', 'Registro'],
        rows: filteredWorkers.map((t) => [
          `${t.nombres} ${t.apellidos}`,
          maskDocumentNumber(t.dni),
          t.cargo,
          t.estado,
          t.telefono || '—',
          formatLimaDate(t.fechaRegistro),
        ]),
        filename: `Padron_Trabajadores_${currentLimaMonth}.pdf`,
      });
    } else {
      exportTableToPdf({
        title: 'Historial de Pagos de Sueldos — MiniHydro PACCHA',
        subtitle: `Filtro mes: ${mesFilter}`,
        headers: ['Comp.', 'Fecha Pago', 'Trabajador', 'Cargo', 'Mes', 'Monto', 'Estado'],
        rows: filteredPagos.map((p) => [
          p.comprobante,
          formatLimaDateTime(p.fechaPago),
          p.trabajadorNombreCompleto,
          p.trabajadorCargo,
          p.mesPagado,
          formatCurrency(p.monto),
          p.estado,
        ]),
        filename: `Historial_Sueldos_${mesFilter}.pdf`,
        landscape: true,
      });
    }
  };

  if (loading) {
    return (
      <LoadingState
        title="Cargando personal y planilla"
        description="Consultando padrón de trabajadores e historial de sueldos..."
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
            <Briefcase className="w-6 h-6 text-[#3B82F6]" />
            <span>Trabajadores y Planilla</span>
          </h2>
          <p className="text-sm text-slate-400 mt-1">
            Padrón de personal de planta, control de sueldos enmascarados y emisión de boletas PDF.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" onClick={handleExportExcel} className="gap-1.5">
            <FileSpreadsheet className="w-4 h-4 text-emerald-400" />
            <span>Excel</span>
          </Button>
          <Button variant="outline" size="sm" onClick={handleExportPdf} className="gap-1.5">
            <Download className="w-4 h-4 text-blue-400" />
            <span>PDF</span>
          </Button>
          {canManage && !readOnly && (
            <Button onClick={openCreateModal} size="sm" className="gap-1.5">
              <Plus className="w-4 h-4" />
              <span>Nuevo Trabajador</span>
            </Button>
          )}
        </div>
      </div>

      {/* Closed month alert */}
      {isCurrentCashMonthClosed && (
        <div className="p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/30 flex items-center gap-3 text-xs text-amber-200">
          <Lock className="w-4 h-4 text-amber-400 shrink-0" />
          <span>
            El mes de caja <strong>{formatLimaMonthLabel(currentLimaMonth)}</strong> se encuentra{' '}
            <strong>CERRADO</strong>. Los nuevos pagos de sueldos están bloqueados hasta reapertura
            o cambio de período.
          </span>
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <Card>
          <CardContent className="p-4 flex items-center justify-between">
            <div>
              <p className="text-xs text-slate-400">Personal Activo</p>
              <p className="text-xl font-bold text-slate-100 font-mono tabular-nums mt-1">
                {kpis.activos}{' '}
                <span className="text-xs font-normal text-slate-400">/ {kpis.total} total</span>
              </p>
            </div>
            <div className="p-2.5 rounded-lg bg-[#3B82F6]/15 border border-[#3B82F6]/30 text-[#3B82F6]">
              <Users className="w-5 h-5" />
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4 flex items-center justify-between">
            <div>
              <p className="text-xs text-slate-400">
                Pagado en {formatLimaMonthLabel(currentLimaMonth)}
              </p>
              <p className="text-xl font-bold text-[#10B981] font-mono tabular-nums mt-1">
                {formatCurrency(kpis.totalPagadoMes)}
              </p>
              <p className="text-[11px] text-slate-500 mt-0.5">
                {kpis.pagosMesCount} boleta(s) emitida(s)
              </p>
            </div>
            <div className="p-2.5 rounded-lg bg-[#10B981]/15 border border-[#10B981]/30 text-[#10B981]">
              <Wallet className="w-5 h-5" />
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4 flex items-center justify-between">
            <div>
              <p className="text-xs text-slate-400">Desembolso Histórico Planilla</p>
              <p className="text-xl font-bold text-slate-100 font-mono tabular-nums mt-1">
                {formatCurrency(kpis.totalHistoricoPagos)}
              </p>
              <p className="text-[11px] text-slate-500 mt-0.5">
                Sueldos protegidos con auditoría al revelar
              </p>
            </div>
            <div className="p-2.5 rounded-lg bg-slate-800 border border-slate-700 text-slate-300">
              <UserCheck className="w-5 h-5" />
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Tabs + Filters */}
      <Card>
        <CardHeader className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setTab('PADRON')}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                tab === 'PADRON'
                  ? 'bg-[#3B82F6] text-white'
                  : 'bg-slate-800/80 text-slate-400 hover:text-slate-100'
              }`}
            >
              Padrón de Trabajadores ({trabajadores.length})
            </button>
            <button
              type="button"
              onClick={() => setTab('PAGOS')}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                tab === 'PAGOS'
                  ? 'bg-[#3B82F6] text-white'
                  : 'bg-slate-800/80 text-slate-400 hover:text-slate-100'
              }`}
            >
              Historial de Pagos ({pagos.length})
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Buscar nombre, DNI o cargo..."
                className="pl-8 pr-3 py-1.5 bg-[#0B0E14] border border-slate-700 rounded-lg text-xs text-slate-100 w-56"
              />
            </div>

            {tab === 'PADRON' ? (
              <select
                value={estadoFilter}
                onChange={(e) =>
                  setEstadoFilter(e.target.value as 'TODOS' | 'ACTIVO' | 'INACTIVO')
                }
                className="px-2.5 py-1.5 bg-[#0B0E14] border border-slate-700 rounded-lg text-xs text-slate-100"
              >
                <option value="TODOS">Todos los estados</option>
                <option value="ACTIVO">Activos</option>
                <option value="INACTIVO">Inactivos</option>
              </select>
            ) : (
              <div className="flex items-center gap-1.5">
                <input
                  type="month"
                  value={mesFilter === 'TODOS' ? '' : mesFilter}
                  onChange={(e) => setMesFilter(e.target.value || 'TODOS')}
                  className="px-2.5 py-1.5 bg-[#0B0E14] border border-slate-700 rounded-lg text-xs font-mono text-slate-100"
                />
                {mesFilter !== 'TODOS' && (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => setMesFilter('TODOS')}
                  >
                    Todos
                  </Button>
                )}
              </div>
            )}
          </div>
        </CardHeader>

        <CardContent className="p-0">
          {tab === 'PADRON' ? (
            paginatedWorkers.length === 0 ? (
              <div className="p-6">
                <EmptyState
                  title="Sin trabajadores registrados"
                  description="No hay personal que coincida con los filtros aplicados."
                  actionLabel={canManage && !readOnly ? 'Registrar Trabajador' : undefined}
                  onAction={canManage && !readOnly ? openCreateModal : undefined}
                />
              </div>
            ) : (
              <>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-[#0B0E14] text-slate-400 border-b border-slate-800">
                      <tr>
                        <th className="px-4 py-3 font-semibold">Trabajador</th>
                        <th className="px-4 py-3 font-semibold">DNI</th>
                        <th className="px-4 py-3 font-semibold">Cargo</th>
                        <th className="px-4 py-3 font-semibold">Sueldo Mensual</th>
                        <th className="px-4 py-3 font-semibold">Contacto</th>
                        <th className="px-4 py-3 font-semibold">Estado</th>
                        <th className="px-4 py-3 font-semibold text-right">Acciones</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/80">
                      {paginatedWorkers.map((w) => {
                        const salaryVisible = Boolean(revealedSalaries[w.id]);
                        const dniVisible = Boolean(revealedDnis[w.id]);
                        return (
                          <tr key={w.id} className="hover:bg-slate-800/35 transition-colors">
                            <td className="px-4 py-3">
                              <p className="font-semibold text-slate-100">
                                {w.nombres} {w.apellidos}
                              </p>
                              <p className="text-[11px] text-slate-500">
                                Alta: {formatLimaDate(w.fechaRegistro)}
                              </p>
                            </td>
                            <td className="px-4 py-3 font-mono text-slate-300">
                              <div className="flex items-center gap-1.5">
                                <span>{dniVisible ? w.dni : maskDocumentNumber(w.dni)}</span>
                                <button
                                  type="button"
                                  onClick={() => void handleToggleRevealDni(w)}
                                  title={dniVisible ? 'Ocultar DNI' : 'Revelar DNI (auditado)'}
                                  className="text-slate-500 hover:text-slate-200 p-0.5"
                                >
                                  {dniVisible ? (
                                    <EyeOff className="w-3.5 h-3.5" />
                                  ) : (
                                    <Eye className="w-3.5 h-3.5" />
                                  )}
                                </button>
                              </div>
                            </td>
                            <td className="px-4 py-3 text-slate-200">{w.cargo}</td>
                            <td className="px-4 py-3 font-mono tabular-nums">
                              <div className="flex items-center gap-2">
                                <span
                                  className={
                                    salaryVisible
                                      ? 'font-semibold text-[#10B981]'
                                      : 'text-slate-400 tracking-wider'
                                  }
                                >
                                  {salaryVisible ? formatCurrency(w.sueldoMensual) : 'S/ ****.**'}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => void handleToggleRevealSalary(w)}
                                  title={
                                    salaryVisible ? 'Ocultar sueldo' : 'Mostrar sueldo (auditado)'
                                  }
                                  className="p-1 rounded hover:bg-slate-800 text-slate-400 hover:text-slate-100"
                                >
                                  {salaryVisible ? (
                                    <EyeOff className="w-3.5 h-3.5" />
                                  ) : (
                                    <Eye className="w-3.5 h-3.5" />
                                  )}
                                </button>
                              </div>
                            </td>
                            <td className="px-4 py-3 text-slate-400">
                              <p>{w.telefono || '—'}</p>
                              <p className="text-[11px] truncate max-w-[180px]">{w.correo || ''}</p>
                            </td>
                            <td className="px-4 py-3">
                              <Badge variant={w.estado === 'ACTIVO' ? 'success' : 'default'}>
                                {w.estado}
                              </Badge>
                            </td>
                            <td className="px-4 py-3">
                              <div className="flex items-center justify-end gap-1.5">
                                {canManage && !readOnly && w.estado === 'ACTIVO' && (
                                  <Button
                                    size="sm"
                                    variant="success"
                                    disabled={isCurrentCashMonthClosed}
                                    onClick={() => openPayModal(w)}
                                    className="gap-1"
                                  >
                                    <DollarSign className="w-3.5 h-3.5" />
                                    <span>Pagar Sueldo</span>
                                  </Button>
                                )}
                                {canManage && !readOnly && (
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    onClick={() => openEditModal(w)}
                                    className="gap-1"
                                  >
                                    <Edit3 className="w-3.5 h-3.5" />
                                    <span>Editar</span>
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
                  currentPage={pagePadron}
                  totalPages={totalPadronPages}
                  totalItems={filteredWorkers.length}
                  itemsPerPage={PAGE_SIZE}
                  onPageChange={setPagePadron}
                />
              </>
            )
          ) : paginatedPagos.length === 0 ? (
            <div className="p-6">
              <EmptyState
                title="Sin pagos de sueldos"
                description="No hay boletas registradas para el filtro seleccionado."
              />
            </div>
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-[#0B0E14] text-slate-400 border-b border-slate-800">
                    <tr>
                      <th className="px-4 py-3 font-semibold">Comprobante</th>
                      <th className="px-4 py-3 font-semibold">Fecha de Pago</th>
                      <th className="px-4 py-3 font-semibold">Trabajador</th>
                      <th className="px-4 py-3 font-semibold">Cargo</th>
                      <th className="px-4 py-3 font-semibold">Mes Remunerado</th>
                      <th className="px-4 py-3 font-semibold text-right">Importe</th>
                      <th className="px-4 py-3 font-semibold">Estado</th>
                      <th className="px-4 py-3 font-semibold text-right">Boleta</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/80">
                    {paginatedPagos.map((p) => (
                      <tr key={p.id} className="hover:bg-slate-800/35 transition-colors">
                        <td className="px-4 py-3 font-mono font-semibold text-blue-400">
                          {p.comprobante}
                        </td>
                        <td className="px-4 py-3 font-mono text-slate-300">
                          {formatLimaDateTime(p.fechaPago)}
                        </td>
                        <td className="px-4 py-3">
                          <p className="font-medium text-slate-100">
                            {p.trabajadorNombreCompleto}
                          </p>
                          <p className="text-[11px] font-mono text-slate-500">
                            DNI: {maskDocumentNumber(p.trabajadorDni)}
                          </p>
                        </td>
                        <td className="px-4 py-3 text-slate-300">{p.trabajadorCargo}</td>
                        <td className="px-4 py-3 font-mono text-slate-200">
                          {formatLimaMonthLabel(p.mesPagado)}
                        </td>
                        <td className="px-4 py-3 text-right font-mono font-semibold tabular-nums text-emerald-400">
                          {formatCurrency(p.monto)}
                        </td>
                        <td className="px-4 py-3">
                          <Badge variant={p.estado === 'VIGENTE' ? 'success' : 'danger'}>
                            {p.estado}
                          </Badge>
                        </td>
                        <td className="px-4 py-3 text-right">
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() =>
                              generateSalaryPayslipPDF({
                                comprobante: p.comprobante,
                                trabajadorNombreCompleto: p.trabajadorNombreCompleto,
                                trabajadorDni: p.trabajadorDni,
                                trabajadorCargo: p.trabajadorCargo,
                                mesPagado: p.mesPagado,
                                fechaPago: p.fechaPago,
                                monto: p.monto,
                                observaciones: p.observaciones,
                              })
                            }
                            className="gap-1"
                          >
                            <Download className="w-3.5 h-3.5" />
                            <span>Boleta PDF</span>
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <Pagination
                currentPage={pagePagos}
                totalPages={totalPagosPages}
                totalItems={filteredPagos.length}
                itemsPerPage={PAGE_SIZE}
                onPageChange={setPagePagos}
              />
            </>
          )}
        </CardContent>
      </Card>

      {/* Create / Edit Worker Modal */}
      {workerModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4 overflow-y-auto">
          <div className="w-full max-w-lg rounded-2xl bg-[#111622] border border-slate-800 shadow-2xl overflow-hidden my-auto">
            <div className="px-6 py-4 border-b border-slate-800 flex items-center justify-between">
              <CardTitle>
                {editingWorker ? 'Editar Datos del Trabajador' : 'Registrar Nuevo Trabajador'}
              </CardTitle>
              <button
                type="button"
                onClick={() => setWorkerModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={(e) => void handleSaveWorker(e)} className="p-6 space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-400 mb-1">Nombres *</label>
                  <input
                    type="text"
                    required
                    minLength={2}
                    maxLength={100}
                    value={nombres}
                    onChange={(e) => setNombres(e.target.value)}
                    className="w-full px-3 py-2 bg-[#0B0E14] border border-slate-700 rounded-lg text-sm text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-slate-400 mb-1">Apellidos *</label>
                  <input
                    type="text"
                    required
                    minLength={2}
                    maxLength={120}
                    value={apellidos}
                    onChange={(e) => setApellidos(e.target.value)}
                    className="w-full px-3 py-2 bg-[#0B0E14] border border-slate-700 rounded-lg text-sm text-slate-100"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-slate-400 mb-1">DNI (8 dígitos) *</label>
                  <input
                    type="text"
                    required
                    maxLength={8}
                    pattern="\d{8}"
                    value={dni}
                    onChange={(e) => setDni(e.target.value.replace(/\D/g, ''))}
                    className="w-full px-3 py-2 bg-[#0B0E14] border border-slate-700 rounded-lg text-sm font-mono text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-slate-400 mb-1">Cargo *</label>
                  <input
                    type="text"
                    required
                    minLength={2}
                    maxLength={100}
                    value={cargo}
                    onChange={(e) => setCargo(e.target.value)}
                    placeholder="Ej. Operador de Turbina"
                    className="w-full px-3 py-2 bg-[#0B0E14] border border-slate-700 rounded-lg text-sm text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-slate-400 mb-1">Sueldo Mensual (S/) *</label>
                  <input
                    type="number"
                    required
                    min="0"
                    step="0.01"
                    value={sueldoMensual}
                    onChange={(e) => setSueldoMensual(e.target.value)}
                    className="w-full px-3 py-2 bg-[#0B0E14] border border-slate-700 rounded-lg text-sm font-mono text-slate-100"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-400 mb-1">Teléfono</label>
                  <input
                    type="text"
                    maxLength={20}
                    value={telefono}
                    onChange={(e) => setTelefono(e.target.value)}
                    className="w-full px-3 py-2 bg-[#0B0E14] border border-slate-700 rounded-lg text-sm text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-slate-400 mb-1">Correo electrónico</label>
                  <input
                    type="email"
                    maxLength={120}
                    value={correo}
                    onChange={(e) => setCorreo(e.target.value)}
                    className="w-full px-3 py-2 bg-[#0B0E14] border border-slate-700 rounded-lg text-sm text-slate-100"
                  />
                </div>
              </div>

              <div>
                <label className="block text-slate-400 mb-1">Dirección domiciliaria</label>
                <input
                  type="text"
                  maxLength={200}
                  value={direccion}
                  onChange={(e) => setDireccion(e.target.value)}
                  className="w-full px-3 py-2 bg-[#0B0E14] border border-slate-700 rounded-lg text-sm text-slate-100"
                />
              </div>

              {editingWorker && (
                <div>
                  <label className="block text-slate-400 mb-1">Estado laboral</label>
                  <select
                    value={estadoWorker}
                    onChange={(e) => setEstadoWorker(e.target.value as 'ACTIVO' | 'INACTIVO')}
                    className="w-full px-3 py-2 bg-[#0B0E14] border border-slate-700 rounded-lg text-sm text-slate-100"
                  >
                    <option value="ACTIVO">ACTIVO</option>
                    <option value="INACTIVO">INACTIVO</option>
                  </select>
                </div>
              )}

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-800">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setWorkerModalOpen(false)}
                >
                  Cancelar
                </Button>
                <Button type="submit" disabled={savingWorker}>
                  {savingWorker
                    ? 'Guardando...'
                    : editingWorker
                      ? 'Actualizar Trabajador'
                      : 'Registrar Trabajador'}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Pay Salary Modal */}
      {payTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4">
          <div className="w-full max-w-md rounded-2xl bg-[#111622] border border-slate-800 shadow-2xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-800 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <DollarSign className="w-5 h-5 text-[#10B981]" />
                <h3 className="text-base font-bold text-slate-100">Pagar Sueldo Mensual</h3>
              </div>
              <button
                type="button"
                onClick={() => setPayTarget(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={(e) => void handlePaySalary(e)} className="p-6 space-y-4 text-xs">
              <div className="p-3.5 rounded-xl bg-[#0B0E14] border border-slate-800 space-y-1">
                <p className="font-semibold text-slate-100">
                  {payTarget.nombres} {payTarget.apellidos}
                </p>
                <p className="text-slate-400">
                  Cargo: {payTarget.cargo} · Sueldo base:{' '}
                  <span className="font-mono text-emerald-400">
                    {formatCurrency(payTarget.sueldoMensual)}
                  </span>
                </p>
                {paidInSelectedPayMonth.has(payTarget.id) && (
                  <p className="text-amber-400 font-medium">
                    Ya existe un pago VIGENTE registrado para el mes {mesPagado}.
                  </p>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-400 mb-1">Mes Remunerado *</label>
                  <input
                    type="month"
                    required
                    value={mesPagado}
                    onChange={(e) => setMesPagado(e.target.value)}
                    className="w-full px-3 py-2 bg-[#0B0E14] border border-slate-700 rounded-lg text-sm font-mono text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-slate-400 mb-1">Monto a Pagar (S/) *</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0.1"
                    required
                    value={montoPagar}
                    onChange={(e) => setMontoPagar(e.target.value)}
                    className="w-full px-3 py-2 bg-[#0B0E14] border border-slate-700 rounded-lg text-sm font-mono text-slate-100"
                  />
                </div>
              </div>

              <div>
                <label className="block text-slate-400 mb-1">Método de Pago *</label>
                <select
                  value={metodoPago}
                  onChange={(e) => setMetodoPago(e.target.value as typeof metodoPago)}
                  className="w-full px-3 py-2 bg-[#0B0E14] border border-slate-700 rounded-lg text-sm text-slate-100"
                >
                  <option value="EFECTIVO">EFECTIVO</option>
                  <option value="TRANSFERENCIA">TRANSFERENCIA</option>
                  <option value="TARJETA">TARJETA</option>
                </select>
              </div>

              <div>
                <label className="block text-slate-400 mb-1">Observaciones (opcional)</label>
                <input
                  type="text"
                  maxLength={280}
                  value={observacionesPago}
                  onChange={(e) => setObservacionesPago(e.target.value)}
                  placeholder="Ej. Pago completo quincena + cierre de mes"
                  className="w-full px-3 py-2 bg-[#0B0E14] border border-slate-700 rounded-lg text-sm text-slate-100"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-800">
                <Button type="button" variant="outline" onClick={() => setPayTarget(null)}>
                  Cancelar
                </Button>
                <Button
                  type="submit"
                  variant="success"
                  disabled={paying || paidInSelectedPayMonth.has(payTarget.id)}
                >
                  {paying ? 'Procesando...' : 'Pagar y Emitir Boleta PDF'}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
