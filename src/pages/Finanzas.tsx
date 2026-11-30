import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Ban,
  CalendarCheck,
  CheckSquare,
  DollarSign,
  Download,
  Eye,
  FileSpreadsheet,
  Lock,
  MessageCircle,
  Plus,
  Printer,
  Scissors,
  Search,
  Square,
  Unlock,
  Wallet,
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
} from '../components/ui';
import {
  AnnulTransactionModal,
  CierreMonthActionModal,
  CollectDebtWithMoraModal,
  ManualTransactionModal,
  ObservationQuickModal,
  ServiceCutModal,
} from '../components/finanzas/FinanzasModals';
import { formatCurrency } from '../lib/utils';
import {
  formatLimaDate,
  formatLimaDateTime,
  formatLimaMonthLabel,
  getLimaDateString,
  getLimaMonthString,
} from '../lib/timezone';
import { exportRowsToExcel, exportTableToPdf } from '../lib/exportUtils';
import { generateFinancialReceiptPDF } from '../lib/receipts';
import {
  buildPreCorteNoticeMessage,
  buildReceiptNoticeMessage,
  buildWhatsAppUrl,
} from '../lib/whatsapp';
import {
  ClientRecord,
  getClientDisplayName,
  subscribeAllClients,
  subscribeSuppliesInfo,
  SupplyInfoRecord,
} from '../services/clientsService';
import { ConsumptionRecord, subscribeConsumptions } from '../services/consumptionsService';
import { DEFAULT_GLOBAL_SETTINGS, subscribeGlobalSettings } from '../services/settingsService';
import {
  buildMorosityCandidates,
  CierreRecord,
  FineRecord,
  ResumenRecord,
  subscribeCierres,
  subscribeResumenes,
  subscribeTransactions,
  toggleTransactionConciliated,
  TransactionRecord,
} from '../services/finanzasService';
import { subscribeFines } from '../services/reunionesService';
import { calculateLateFeeMora } from '../services/ledgerHelpers';
import { GlobalSettings } from '../schemas';

const PAGE_SIZE = 25;

type FinanzasTab = 'LIBRO' | 'COBROS' | 'CORTES' | 'CIERRES';

export default function Finanzas() {
  const { user, userRole } = useAuth();
  const readOnly = isReadOnlyRole(userRole);
  const isAdmin = userRole === 'ADMIN';
  const canOperateFinance = userRole === 'ADMIN' || userRole === 'TESORERO';
  const canObserve = userRole === 'FISCALIZADOR' || userRole === 'ADMIN';

  const [tab, setTab] = useState<FinanzasTab>('LIBRO');
  const [transactions, setTransactions] = useState<TransactionRecord[]>([]);
  const [consumptions, setConsumptions] = useState<ConsumptionRecord[]>([]);
  const [fines, setFines] = useState<FineRecord[]>([]);
  const [clients, setClients] = useState<ClientRecord[]>([]);
  const [supplies, setSupplies] = useState<SupplyInfoRecord[]>([]);
  const [cierres, setCierres] = useState<CierreRecord[]>([]);
  const [resumenes, setResumenes] = useState<ResumenRecord[]>([]);
  const [settings, setSettings] = useState<GlobalSettings>(DEFAULT_GLOBAL_SETTINGS);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Filters for Libro de Caja
  const [filterTipo, setFilterTipo] = useState<'TODOS' | 'INGRESO' | 'EGRESO'>('TODOS');
  const [filterMes, setFilterMes] = useState<string>(getLimaMonthString());
  const [filterSupply, setFilterSupply] = useState('');
  const [filterDni, setFilterDni] = useState('');
  const [filterNombre, setFilterNombre] = useState('');
  const [filterEstado, setFilterEstado] = useState<'TODOS' | 'VIGENTE' | 'ANULADO'>('TODOS');
  const [page, setPage] = useState(1);

  // Filters for Cobros
  const [cobroSearch, setCobroSearch] = useState('');

  // Modals
  const [manualModalMode, setManualModalMode] = useState<'INGRESO' | 'EGRESO' | 'ADELANTO' | null>(
    null
  );
  const [collectTarget, setCollectTarget] = useState<{
    type: 'CONSUMO' | 'MULTA';
    consumption: ConsumptionRecord | null;
    fine: FineRecord | null;
    clienteNombre: string;
    codigoSuministro?: string;
  } | null>(null);
  const [annulTarget, setAnnulTarget] = useState<TransactionRecord | null>(null);
  const [observeTarget, setObserveTarget] = useState<TransactionRecord | null>(null);
  const [cutTarget, setCutTarget] = useState<{
    supply: SupplyInfoRecord;
    clientName: string;
    step: 'PRE_CORTE' | 'CORTADO';
  } | null>(null);
  const [cierreAction, setCierreAction] = useState<{
    mode: 'CLOSE' | 'REOPEN';
    mes: string;
  } | null>(null);
  const [selectedCloseMes, setSelectedCloseMes] = useState(getLimaMonthString());

  useEffect(() => {
    setLoading(true);
    const u1 = subscribeTransactions(
      (list) => {
        setTransactions(list);
        setLoading(false);
        setError(null);
      },
      (err) => {
        setError(err.message);
        setLoading(false);
      }
    );
    const u2 = subscribeConsumptions(setConsumptions);
    const u3 = subscribeFines(setFines);
    const u4 = subscribeAllClients(setClients);
    const u5 = subscribeSuppliesInfo(setSupplies);
    const u6 = subscribeCierres(setCierres);
    const u7 = subscribeResumenes(setResumenes);
    const u8 = subscribeGlobalSettings(setSettings);

    return () => {
      u1();
      u2();
      u3();
      u4();
      u5();
      u6();
      u7();
      u8();
    };
  }, []);

  const clientsById = useMemo(() => new Map(clients.map((c) => [c.id, c])), [clients]);
  const cierresByMes = useMemo(() => new Map(cierres.map((c) => [c.mes, c])), [cierres]);

  const currentMonth = getLimaMonthString();
  const isCurrentMonthClosed = cierresByMes.get(currentMonth)?.estado === 'CERRADO';
  const isFilterMesClosed = filterMes !== 'TODOS' && cierresByMes.get(filterMes)?.estado === 'CERRADO';

  const availableMonths = useMemo(() => {
    const set = new Set<string>([currentMonth]);
    for (const t of transactions) {
      const m = t.mes || t.fecha.slice(0, 7);
      if (/^\d{4}-\d{2}$/.test(m)) set.add(m);
    }
    for (const c of cierres) set.add(c.mes);
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [transactions, cierres, currentMonth]);

  const filteredTransactions = useMemo(() => {
    const sTerm = filterSupply.trim().toUpperCase();
    const dTerm = filterDni.trim();
    const nTerm = filterNombre.trim().toLowerCase();

    return transactions.filter((t) => {
      if (filterTipo !== 'TODOS' && t.tipo !== filterTipo) return false;
      const tMes = t.mes || t.fecha.slice(0, 7);
      if (filterMes !== 'TODOS' && tMes !== filterMes) return false;
      if (filterEstado !== 'TODOS' && t.estado !== filterEstado) return false;

      if (sTerm && !(t.codigoSuministro || '').toUpperCase().includes(sTerm)) return false;

      const client = t.clientId ? clientsById.get(t.clientId) : undefined;
      if (dTerm) {
        const clientDni = client?.dniRuc || '';
        if (!clientDni.includes(dTerm)) return false;
      }

      if (nTerm) {
        const cName = client ? getClientDisplayName(client).toLowerCase() : '';
        const dest = (t.destinatario || '').toLowerCase();
        const desc = t.descripcion.toLowerCase();
        if (!cName.includes(nTerm) && !dest.includes(nTerm) && !desc.includes(nTerm)) {
          return false;
        }
      }

      return true;
    });
  }, [
    transactions,
    filterTipo,
    filterMes,
    filterEstado,
    filterSupply,
    filterDni,
    filterNombre,
    clientsById,
  ]);

  useEffect(() => {
    setPage(1);
  }, [filterTipo, filterMes, filterEstado, filterSupply, filterDni, filterNombre]);

  const totalPages = Math.max(1, Math.ceil(filteredTransactions.length / PAGE_SIZE));
  const pagedTransactions = useMemo(
    () => filteredTransactions.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE),
    [filteredTransactions, page]
  );

  // Totals ALWAYS exclude ANULADO and esReversa entries
  const ledgerTotals = useMemo(() => {
    let ingresos = 0;
    let egresos = 0;
    let moraRecaudada = 0;
    for (const t of filteredTransactions) {
      if (t.estado === 'ANULADO' || t.esReversa) continue;
      if (t.tipo === 'INGRESO') ingresos += Number(t.monto || 0);
      else egresos += Number(t.monto || 0);
      if (t.montoMora) moraRecaudada += Number(t.montoMora);
    }
    const morosidad = consumptions
      .filter((c) => c.estadoPago === 'PENDIENTE' || c.estadoPago === 'PARCIAL')
      .reduce((acc, c) => acc + Number(c.saldo || 0), 0);

    return {
      ingresos: Number(ingresos.toFixed(2)),
      egresos: Number(egresos.toFixed(2)),
      saldo: Number((ingresos - egresos).toFixed(2)),
      moraRecaudada: Number(moraRecaudada.toFixed(2)),
      morosidad: Number(morosidad.toFixed(2)),
    };
  }, [filteredTransactions, consumptions]);

  // Pending consumptions & fines for Tab COBROS
  const pendingConsumptions = useMemo(() => {
    const q = cobroSearch.trim().toLowerCase();
    return consumptions
      .filter((c) => (c.estadoPago === 'PENDIENTE' || c.estadoPago === 'PARCIAL') && c.saldo > 0)
      .filter((c) => {
        if (!q) return true;
        const client = clientsById.get(c.clientId);
        const name = client ? getClientDisplayName(client).toLowerCase() : '';
        return (
          c.codigoSuministro.toLowerCase().includes(q) ||
          c.reciboNo.toLowerCase().includes(q) ||
          name.includes(q) ||
          (client?.dniRuc || '').includes(q)
        );
      });
  }, [consumptions, cobroSearch, clientsById]);

  const pendingFines = useMemo(() => {
    const q = cobroSearch.trim().toLowerCase();
    return fines
      .filter((f) => ['PENDIENTE', 'PARCIAL', 'APELADA'].includes(f.estadoPago))
      .filter((f) => {
        if (!q) return true;
        const client = clientsById.get(f.clientId);
        const name = (f.clientName || (client ? getClientDisplayName(client) : '')).toLowerCase();
        return (
          name.includes(q) ||
          f.motivo.toLowerCase().includes(q) ||
          (f.codigoSuministro || '').toLowerCase().includes(q)
        );
      });
  }, [fines, cobroSearch, clientsById]);

  const advanceTransactions = useMemo(
    () =>
      transactions.filter(
        (t) => t.esAdelanto && t.estado === 'VIGENTE' && !t.esReversa
      ),
    [transactions]
  );

  // Service Cut candidates
  const morosityCandidates = useMemo(
    () =>
      buildMorosityCandidates({
        supplies,
        clientsById,
        consumptions,
        mesesParaCorte: settings.mesesParaCorte,
      }),
    [supplies, clientsById, consumptions, settings.mesesParaCorte]
  );

  const handleToggleConciliated = async (txItem: TransactionRecord) => {
    if (!user || !userRole || !canOperateFinance) return;
    try {
      await toggleTransactionConciliated(txItem, !txItem.conciliado, {
        uid: user.uid,
        role: userRole,
        email: user.email || undefined,
      });
      toast.success(
        !txItem.conciliado ? 'Movimiento marcado como conciliado.' : 'Conciliación retirada.'
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'No se pudo actualizar conciliación.');
    }
  };

  const handleExportExcel = async () => {
    if (filteredTransactions.length === 0) {
      toast.error('No hay movimientos filtrados para exportar.');
      return;
    }
    const rows = filteredTransactions.map((t) => ({
      Fecha: formatLimaDateTime(t.fecha),
      Comprobante: t.comprobante,
      Tipo: t.tipo,
      Categoria: t.categoria,
      Suministro: t.codigoSuministro || '',
      Titular_Destinatario: t.destinatario || '',
      Descripcion: t.descripcion,
      MetodoPago: t.metodoPago,
      Capital: Number((t.monto - Number(t.montoMora ?? 0)).toFixed(2)),
      Mora: Number(t.montoMora ?? 0),
      Total: t.monto,
      Conciliado: t.conciliado ? 'SI' : 'NO',
      Estado: t.esReversa ? 'REVERSA' : t.estado,
      MotivoAnulacion: t.motivoAnulacion || '',
    }));
    await exportRowsToExcel(rows, 'LibroFinanzas', `Libro_Finanzas_${filterMes}`);
    toast.success('Reporte Excel financiero descargado.');
  };

  const handleExportPdf = async () => {
    if (filteredTransactions.length === 0) {
      toast.error('No hay movimientos filtrados para exportar.');
      return;
    }
    await exportTableToPdf({
      title: 'Libro de Ingresos y Egresos',
      subtitle: `Período: ${filterMes === 'TODOS' ? 'Histórico' : formatLimaMonthLabel(filterMes)} · Ingresos: ${formatCurrency(ledgerTotals.ingresos)} · Egresos: ${formatCurrency(ledgerTotals.egresos)} · Saldo: ${formatCurrency(ledgerTotals.saldo)}`,
      headers: ['Fecha', 'Comprob.', 'Tipo/Cat.', 'Titular / Descripción', 'Mora', 'Total', 'Estado'],
      rows: filteredTransactions.map((t) => [
        formatLimaDate(t.fecha),
        t.comprobante,
        `${t.tipo} (${t.categoria})`,
        `${t.destinatario ? `${t.destinatario} — ` : ''}${t.descripcion}`,
        t.montoMora ? formatCurrency(t.montoMora) : '—',
        formatCurrency(t.monto),
        t.esReversa ? 'REVERSA' : t.estado,
      ]),
      filename: `Finanzas_${filterMes}.pdf`,
      landscape: true,
    });
    toast.success('Reporte PDF financiero descargado.');
  };

  if (loading) {
    return (
      <LoadingState
        title="Cargando Módulo Financiero"
        description="Sincronizando libro de caja, cobranzas, cortes y cierres mensuales..."
      />
    );
  }

  if (error) {
    return (
      <ErrorState
        title="Error al cargar Finanzas"
        description={error}
        onRetry={() => window.location.reload()}
      />
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold text-slate-100 flex items-center gap-2.5">
            <Wallet className="w-6 h-6 text-[#10B981]" />
            <span>Finanzas, Cobranzas, Cortes y Cierres</span>
          </h2>
          <p className="text-sm text-slate-400 mt-1">
            Libro de caja atómico con pagos parciales, adelantos, mora desglosada, reversas y cierre mensual.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" variant="outline" size="sm" onClick={() => void handleExportExcel()} className="gap-1.5">
            <FileSpreadsheet className="w-4 h-4 text-emerald-400" />
            <span>Excel</span>
          </Button>
          <Button type="button" variant="outline" size="sm" onClick={() => void handleExportPdf()} className="gap-1.5">
            <Download className="w-4 h-4 text-blue-400" />
            <span>PDF</span>
          </Button>

          {!readOnly && canOperateFinance && (
            <>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={isCurrentMonthClosed}
                onClick={() => setManualModalMode('ADELANTO')}
                className="gap-1.5"
              >
                <Plus className="w-4 h-4 text-blue-400" />
                <span>Pago Adelantado</span>
              </Button>
              <Button
                type="button"
                variant="success"
                size="sm"
                disabled={isCurrentMonthClosed}
                onClick={() => setManualModalMode('INGRESO')}
                className="gap-1.5"
              >
                <Plus className="w-4 h-4" />
                <span>Ingreso / Egreso</span>
              </Button>
            </>
          )}
        </div>
      </div>

      {/* Closed Month Lock Banner */}
      {(isCurrentMonthClosed || isFilterMesClosed) && (
        <div className="p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/30 flex flex-wrap items-center justify-between gap-3 text-xs text-amber-200">
          <div className="flex items-center gap-2">
            <Lock className="w-4 h-4 text-amber-400 shrink-0" />
            <span>
              {isCurrentMonthClosed
                ? `El período actual (${formatLimaMonthLabel(currentMonth)}) está CERRADO. No se permiten nuevos movimientos, conciliaciones ni anulaciones en este mes.`
                : `El período filtrado (${formatLimaMonthLabel(filterMes)}) está CERRADO. Los movimientos de ese mes son inmutables.`}
            </span>
          </div>
          {isAdmin && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() =>
                setCierreAction({
                  mode: 'REOPEN',
                  mes: isCurrentMonthClosed ? currentMonth : filterMes,
                })
              }
              className="gap-1.5"
            >
              <Unlock className="w-3.5 h-3.5" />
              <span>Reabrir Período</span>
            </Button>
          )}
        </div>
      )}

      {/* KPI Strip (Excludes Annulled & Reversal entries) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <Card>
          <CardContent className="p-5">
            <p className="text-xs text-slate-400">Ingresos Vigentes (Filtro)</p>
            <p className="text-2xl font-bold font-mono text-emerald-400 mt-1 tabular-nums">
              {formatCurrency(ledgerTotals.ingresos)}
            </p>
            {ledgerTotals.moraRecaudada > 0 && (
              <p className="text-[11px] text-amber-300 font-mono mt-1 tabular-nums">
                Incluye mora: {formatCurrency(ledgerTotals.moraRecaudada)}
              </p>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-5">
            <p className="text-xs text-slate-400">Egresos Vigentes (Filtro)</p>
            <p className="text-2xl font-bold font-mono text-red-400 mt-1 tabular-nums">
              {formatCurrency(ledgerTotals.egresos)}
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-5">
            <p className="text-xs text-slate-400">Saldo Neto en Caja</p>
            <p
              className={`text-2xl font-bold font-mono mt-1 tabular-nums ${
                ledgerTotals.saldo >= 0 ? 'text-blue-400' : 'text-red-400'
              }`}
            >
              {formatCurrency(ledgerTotals.saldo)}
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-5">
            <p className="text-xs text-slate-400">Morosidad Global Pendiente</p>
            <p className="text-2xl font-bold font-mono text-amber-400 mt-1 tabular-nums">
              {formatCurrency(ledgerTotals.morosidad)}
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Navigation Tabs */}
      <div className="flex flex-wrap items-center gap-1 p-1 rounded-xl bg-slate-900/90 border border-slate-800 w-fit">
        {(
          [
            ['LIBRO', 'Libro de Caja'],
            ['COBROS', `Cobros y Mora (${pendingConsumptions.length + pendingFines.length})`],
            ['CORTES', `Cortes de Servicio (${morosityCandidates.filter((m) => m.eligibleForPreCorte || m.supply.estado === 'PRE_CORTE').length})`],
            ['CIERRES', 'Cierres Mensuales'],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setTab(key)}
            className={`px-4 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 ${
              tab === key
                ? 'bg-[#3B82F6] text-white'
                : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* TAB 1: LIBRO DE CAJA */}
      {tab === 'LIBRO' && (
        <div className="space-y-4">
          <Card>
            <CardContent className="p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
              <select
                value={filterTipo}
                onChange={(e) => setFilterTipo(e.target.value as typeof filterTipo)}
                className="px-3 py-2 bg-[#0B0E14] border border-slate-700 rounded-lg text-sm text-slate-100"
              >
                <option value="TODOS">Tipo: Todos</option>
                <option value="INGRESO">Ingresos</option>
                <option value="EGRESO">Egresos</option>
              </select>

              <select
                value={filterMes}
                onChange={(e) => setFilterMes(e.target.value)}
                className="px-3 py-2 bg-[#0B0E14] border border-slate-700 rounded-lg text-sm text-slate-100"
              >
                <option value="TODOS">Mes: Todos</option>
                {availableMonths.map((m) => (
                  <option key={m} value={m}>
                    {formatLimaMonthLabel(m)} {cierresByMes.get(m)?.estado === 'CERRADO' ? '(Cerrado)' : ''}
                  </option>
                ))}
              </select>

              <input
                type="text"
                value={filterSupply}
                onChange={(e) => setFilterSupply(e.target.value)}
                placeholder="Suministro (ej. S-2026)"
                className="px-3 py-2 bg-[#0B0E14] border border-slate-700 rounded-lg text-sm text-slate-100"
              />

              <input
                type="text"
                value={filterDni}
                onChange={(e) => setFilterDni(e.target.value)}
                placeholder="DNI / RUC"
                className="px-3 py-2 bg-[#0B0E14] border border-slate-700 rounded-lg text-sm text-slate-100"
              />

              <input
                type="text"
                value={filterNombre}
                onChange={(e) => setFilterNombre(e.target.value)}
                placeholder="Nombre / Descripción"
                className="px-3 py-2 bg-[#0B0E14] border border-slate-700 rounded-lg text-sm text-slate-100"
              />

              <select
                value={filterEstado}
                onChange={(e) => setFilterEstado(e.target.value as typeof filterEstado)}
                className="px-3 py-2 bg-[#0B0E14] border border-slate-700 rounded-lg text-sm text-slate-100"
              >
                <option value="TODOS">Estado: Todos</option>
                <option value="VIGENTE">Vigentes</option>
                <option value="ANULADO">Anulados</option>
              </select>
            </CardContent>
          </Card>

          <Card>
            {pagedTransactions.length === 0 ? (
              <CardContent className="p-8">
                <EmptyState
                  title="Sin movimientos registrados"
                  description="No se encontraron transacciones para los filtros seleccionados."
                />
              </CardContent>
            ) : (
              <>
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-800 bg-slate-900/60 text-[11px] uppercase tracking-wider text-slate-400">
                        <th className="py-3 px-4">Fecha / Comp.</th>
                        <th className="py-3 px-4">Tipo / Categoría</th>
                        <th className="py-3 px-4">Detalle y Titular</th>
                        <th className="py-3 px-4 text-right">Importe (Capital / Mora)</th>
                        <th className="py-3 px-4 text-center">Conciliado</th>
                        <th className="py-3 px-4">Estado</th>
                        <th className="py-3 px-4 text-right">Acciones</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/70 text-xs">
                      {pagedTransactions.map((txItem) => {
                        const isAnnulled = txItem.estado === 'ANULADO';
                        const isRev = Boolean(txItem.esReversa);
                        const txMes = txItem.mes || txItem.fecha.slice(0, 7);
                        const monthClosed = cierresByMes.get(txMes)?.estado === 'CERRADO';
                        const moraVal = Number(txItem.montoMora ?? 0);
                        const capitalVal = Number(Math.max(0, txItem.monto - moraVal).toFixed(2));

                        return (
                          <tr
                            key={txItem.id}
                            className={`hover:bg-slate-800/30 transition-colors ${
                              isAnnulled ? 'opacity-60 line-through' : isRev ? 'opacity-75 bg-slate-900/40' : ''
                            }`}
                          >
                            <td className="py-3 px-4 align-top whitespace-nowrap">
                              <p className="font-mono font-semibold text-slate-200">{txItem.comprobante}</p>
                              <p className="text-[11px] text-slate-400">{formatLimaDateTime(txItem.fecha)}</p>
                            </td>

                            <td className="py-3 px-4 align-top">
                              <span
                                className={`font-semibold ${
                                  txItem.tipo === 'INGRESO' ? 'text-emerald-400' : 'text-red-400'
                                }`}
                              >
                                {txItem.tipo}
                              </span>
                              <p className="text-[11px] text-slate-400">
                                {txItem.categoria} · {txItem.metodoPago}
                              </p>
                              {txItem.esAdelanto && (
                                <p className="text-[11px] text-blue-400">Pago adelantado</p>
                              )}
                            </td>

                            <td className="py-3 px-4 align-top max-w-sm">
                              <p className="font-medium text-slate-100">
                                {txItem.destinatario || 'Caja Comunal'}{' '}
                                {txItem.codigoSuministro && (
                                  <span className="font-mono text-blue-400">· {txItem.codigoSuministro}</span>
                                )}
                              </p>
                              <p className="text-slate-400 mt-0.5">{txItem.descripcion}</p>
                              {isAnnulled && txItem.motivoAnulacion && (
                                <p className="text-[11px] text-red-400 mt-0.5 no-underline inline-block">
                                  Motivo anulación: {txItem.motivoAnulacion}
                                </p>
                              )}
                            </td>

                            <td className="py-3 px-4 align-top text-right font-mono tabular-nums whitespace-nowrap">
                              <p
                                className={`text-sm font-bold ${
                                  isAnnulled || isRev
                                    ? 'text-slate-400'
                                    : txItem.tipo === 'INGRESO'
                                      ? 'text-emerald-400'
                                      : 'text-red-400'
                                }`}
                              >
                                {txItem.tipo === 'INGRESO' ? '+' : '-'} {formatCurrency(txItem.monto)}
                              </p>
                              {moraVal > 0 && (
                                <p className="text-[11px] text-amber-300">
                                  Cap: {formatCurrency(capitalVal)} · Mora: {formatCurrency(moraVal)}
                                </p>
                              )}
                            </td>

                            <td className="py-3 px-4 align-top text-center">
                              <button
                                type="button"
                                disabled={!canOperateFinance || isAnnulled || monthClosed}
                                onClick={() => void handleToggleConciliated(txItem)}
                                title={
                                  monthClosed
                                    ? 'Mes cerrado'
                                    : canOperateFinance
                                      ? 'Marcar/Desmarcar conciliado'
                                      : 'Solo Tesorería/Admin'
                                }
                                className="inline-flex items-center justify-center p-1 rounded hover:bg-slate-800 disabled:opacity-50"
                              >
                                {txItem.conciliado ? (
                                  <CheckSquare className="w-4 h-4 text-emerald-400" />
                                ) : (
                                  <Square className="w-4 h-4 text-slate-500" />
                                )}
                              </button>
                            </td>

                            <td className="py-3 px-4 align-top">
                              <Badge
                                variant={
                                  isAnnulled ? 'danger' : isRev ? 'warning' : 'success'
                                }
                              >
                                {isAnnulled ? 'ANULADO' : isRev ? 'REVERSA' : 'VIGENTE'}
                              </Badge>
                            </td>

                            <td className="py-3 px-4 align-top text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-1">
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="sm"
                                  title="Imprimir comprobante PDF"
                                  onClick={() =>
                                    void generateFinancialReceiptPDF({
                                      comprobante: txItem.comprobante,
                                      fecha: txItem.fecha,
                                      tipo: txItem.tipo,
                                      categoria: txItem.categoria,
                                      destinatario: txItem.destinatario || 'Caja Comunal',
                                      codigoSuministro: txItem.codigoSuministro,
                                      descripcion: txItem.descripcion,
                                      metodoPago: txItem.metodoPago,
                                      montoTotal: txItem.monto,
                                      montoMora: txItem.montoMora,
                                    })
                                  }
                                >
                                  <Printer className="w-4 h-4 text-slate-300" />
                                </Button>

                                {canObserve && (
                                  <Button
                                    type="button"
                                    variant="ghost"
                                    size="sm"
                                    title="Registrar observación de fiscalización"
                                    onClick={() => setObserveTarget(txItem)}
                                  >
                                    <Eye className="w-4 h-4 text-amber-400" />
                                  </Button>
                                )}

                                {canOperateFinance && !isAnnulled && !isRev && !monthClosed && (
                                  <Button
                                    type="button"
                                    variant="ghost"
                                    size="sm"
                                    title="Anular movimiento con reversa"
                                    onClick={() => setAnnulTarget(txItem)}
                                  >
                                    <Ban className="w-4 h-4 text-red-400" />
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
                  currentPage={page}
                  totalPages={totalPages}
                  onPageChange={setPage}
                  totalItems={filteredTransactions.length}
                  itemsPerPage={PAGE_SIZE}
                />
              </>
            )}
          </Card>
        </div>
      )}

      {/* TAB 2: COBROS, PAGOS PARCIALES, ADELANTOS Y MORA */}
      {tab === 'COBROS' && (
        <div className="space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="relative flex-1 max-w-md">
              <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={cobroSearch}
                onChange={(e) => setCobroSearch(e.target.value)}
                placeholder="Buscar recibo, multa, suministro, DNI o titular..."
                className="w-full pl-9 pr-3 py-2 bg-[#0B0E14] border border-slate-700 rounded-lg text-sm text-slate-100"
              />
            </div>
            {canOperateFinance && !isCurrentMonthClosed && (
              <Button
                type="button"
                variant="primary"
                size="sm"
                onClick={() => setManualModalMode('ADELANTO')}
                className="gap-1.5"
              >
                <Plus className="w-4 h-4" />
                <span>Registrar Pago Adelantado</span>
              </Button>
            )}
          </div>

          {/* Pending Consumptions */}
          <Card>
            <CardHeader>
              <CardTitle>Recibos de Consumo por Cobrar (Parcial o Total + Mora)</CardTitle>
            </CardHeader>
            <CardContent className="p-0">
              {pendingConsumptions.length === 0 ? (
                <div className="p-6 text-sm text-slate-400">
                  No hay recibos de consumo pendientes de cobro.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-800 bg-slate-900/60 text-[11px] uppercase text-slate-400">
                        <th className="py-3 px-4">Recibo / Mes</th>
                        <th className="py-3 px-4">Titular y Suministro</th>
                        <th className="py-3 px-4 text-right">Facturado</th>
                        <th className="py-3 px-4 text-right">Saldo Pendiente</th>
                        <th className="py-3 px-4 text-right">Mora Sugerida</th>
                        <th className="py-3 px-4">Estado</th>
                        <th className="py-3 px-4 text-right">Cobro</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/70 text-xs">
                      {pendingConsumptions.slice(0, 50).map((c) => {
                        const client = clientsById.get(c.clientId);
                        const name = client ? getClientDisplayName(client) : 'Titular';
                        const moraInfo = calculateLateFeeMora({
                          mes: c.mes,
                          baseAmount: Number(c.saldo ?? 0),
                          diasGracia: settings.diasGracia,
                          porcentajeMora: settings.porcentajeMora,
                        });
                        return (
                          <tr key={c.id} className="hover:bg-slate-800/30">
                            <td className="py-3 px-4">
                              <p className="font-mono font-semibold text-slate-200">{c.reciboNo}</p>
                              <p className="text-[11px] text-slate-400">{formatLimaMonthLabel(c.mes)}</p>
                            </td>
                            <td className="py-3 px-4">
                              <p className="font-medium text-slate-100">{name}</p>
                              <p className="font-mono text-[11px] text-blue-400">{c.codigoSuministro}</p>
                            </td>
                            <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-300">
                              {formatCurrency(c.montoCalculado)}
                            </td>
                            <td className="py-3 px-4 text-right font-mono tabular-nums font-bold text-amber-400">
                              {formatCurrency(c.saldo)}
                            </td>
                            <td className="py-3 px-4 text-right font-mono tabular-nums">
                              {moraInfo.isOverdue ? (
                                <span className="text-red-400">
                                  +{formatCurrency(moraInfo.suggestedMora)} ({moraInfo.daysOverdue}d)
                                </span>
                              ) : (
                                <span className="text-slate-500">En plazo</span>
                              )}
                            </td>
                            <td className="py-3 px-4">
                              <Badge variant={c.estadoPago === 'PARCIAL' ? 'info' : 'warning'}>
                                {c.estadoPago}
                              </Badge>
                            </td>
                            <td className="py-3 px-4 text-right">
                              <div className="inline-flex items-center justify-end gap-1.5">
                                <a
                                  href={buildWhatsAppUrl(
                                    client?.telefono,
                                    buildReceiptNoticeMessage({
                                      clienteNombre: name,
                                      codigoSuministro: c.codigoSuministro,
                                      reciboNo: c.reciboNo,
                                      mes: c.mes,
                                      kwh: c.kwh,
                                      saldo: c.saldo,
                                    })
                                  )}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  title="Enviar aviso de cobro por WhatsApp"
                                  className="inline-flex items-center justify-center p-1.5 rounded-lg text-emerald-400 hover:bg-emerald-500/10 transition-colors"
                                >
                                  <MessageCircle className="w-4 h-4" />
                                </a>
                                {canOperateFinance && (
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="success"
                                    disabled={isCurrentMonthClosed}
                                    onClick={() =>
                                      setCollectTarget({
                                        type: 'CONSUMO',
                                        consumption: c,
                                        fine: null,
                                        clienteNombre: name,
                                        codigoSuministro: c.codigoSuministro,
                                      })
                                    }
                                    className="gap-1"
                                  >
                                    <DollarSign className="w-3.5 h-3.5" />
                                    <span>Cobrar</span>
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
              )}
            </CardContent>
          </Card>

          {/* Pending Fines */}
          <Card>
            <CardHeader>
              <CardTitle>Multas de Asamblea Pendientes / Parciales</CardTitle>
            </CardHeader>
            <CardContent className="p-0">
              {pendingFines.length === 0 ? (
                <div className="p-6 text-sm text-slate-400">No hay multas pendientes de cobro.</div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-800 bg-slate-900/60 text-[11px] uppercase text-slate-400">
                        <th className="py-3 px-4">Fecha</th>
                        <th className="py-3 px-4">Titular</th>
                        <th className="py-3 px-4">Motivo</th>
                        <th className="py-3 px-4 text-right">Monto Orig.</th>
                        <th className="py-3 px-4 text-right">Saldo</th>
                        <th className="py-3 px-4">Estado</th>
                        <th className="py-3 px-4 text-right">Cobro</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/70 text-xs">
                      {pendingFines.map((f) => {
                        const client = clientsById.get(f.clientId);
                        const name = f.clientName || (client ? getClientDisplayName(client) : 'Socio');
                        const saldo = Number(f.saldo ?? f.monto);
                        return (
                          <tr key={f.id} className="hover:bg-slate-800/30">
                            <td className="py-3 px-4 font-mono text-slate-400">{formatLimaDate(f.fecha)}</td>
                            <td className="py-3 px-4">
                              <p className="font-medium text-slate-100">{name}</p>
                              {f.codigoSuministro && (
                                <p className="font-mono text-[11px] text-blue-400">{f.codigoSuministro}</p>
                              )}
                            </td>
                            <td className="py-3 px-4 text-slate-300 max-w-xs">{f.motivo}</td>
                            <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-400">
                              {formatCurrency(f.monto)}
                            </td>
                            <td className="py-3 px-4 text-right font-mono tabular-nums font-bold text-amber-400">
                              {formatCurrency(saldo)}
                            </td>
                            <td className="py-3 px-4">
                              <Badge variant={f.estadoPago === 'APELADA' ? 'info' : 'warning'}>
                                {f.estadoPago}
                              </Badge>
                            </td>
                            <td className="py-3 px-4 text-right">
                              {canOperateFinance && (
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="success"
                                  disabled={isCurrentMonthClosed}
                                  onClick={() =>
                                    setCollectTarget({
                                      type: 'MULTA',
                                      consumption: null,
                                      fine: f,
                                      clienteNombre: name,
                                      codigoSuministro: f.codigoSuministro,
                                    })
                                  }
                                >
                                  Cobrar
                                </Button>
                              )}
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

          {/* Registered Advance Payments */}
          {advanceTransactions.length > 0 && (
            <Card>
              <CardHeader>
                <CardTitle>Pagos Adelantados Registrados</CardTitle>
              </CardHeader>
              <CardContent className="p-0">
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-slate-800 bg-slate-900/60 text-[11px] uppercase text-slate-400">
                        <th className="py-2.5 px-4">Comprobante</th>
                        <th className="py-2.5 px-4">Fecha</th>
                        <th className="py-2.5 px-4">Suministro / Titular</th>
                        <th className="py-2.5 px-4">Descripción</th>
                        <th className="py-2.5 px-4 text-right">Importe</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/70">
                      {advanceTransactions.slice(0, 20).map((t) => (
                        <tr key={t.id}>
                          <td className="py-2.5 px-4 font-mono text-slate-200">{t.comprobante}</td>
                          <td className="py-2.5 px-4 text-slate-400">{formatLimaDate(t.fecha)}</td>
                          <td className="py-2.5 px-4">
                            <span className="font-mono text-blue-400">{t.codigoSuministro || '—'}</span> ·{' '}
                            {t.destinatario || '—'}
                          </td>
                          <td className="py-2.5 px-4 text-slate-300">{t.descripcion}</td>
                          <td className="py-2.5 px-4 text-right font-mono font-bold text-emerald-400 tabular-nums">
                            {formatCurrency(t.monto)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </CardContent>
            </Card>
          )}
        </div>
      )}

      {/* TAB 3: CORTES DE SERVICIO (ACTIVO -> PRE_CORTE -> CORTADO) */}
      {tab === 'CORTES' && (
        <Card>
          <CardHeader className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <CardTitle>Gestión de Cortes de Servicio (Umbral: {settings.mesesParaCorte} mes(es))</CardTitle>
              <p className="text-xs text-slate-400 mt-0.5">
                Flujo obligatorio: ACTIVO → PRE-CORTE (notificado con fecha límite) → CORTADO. No se permite corte directo.
              </p>
            </div>
          </CardHeader>
          <CardContent className="p-0">
            {morosityCandidates.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-400">
                No hay suministros con deuda pendiente ni procesos de corte activos.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-800 bg-slate-900/60 text-[11px] uppercase text-slate-400">
                      <th className="py-3 px-4">Suministro</th>
                      <th className="py-3 px-4">Titular</th>
                      <th className="py-3 px-4">Meses Adeudados</th>
                      <th className="py-3 px-4 text-right">Deuda Total</th>
                      <th className="py-3 px-4">Estado & Notificación</th>
                      <th className="py-3 px-4 text-right">Acción Flujo</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70">
                    {morosityCandidates.map((m) => {
                      const name = m.client ? getClientDisplayName(m.client) : 'Titular';
                      return (
                        <tr key={m.supply.codigoSuministro} className="hover:bg-slate-800/30">
                          <td className="py-3 px-4 font-mono font-semibold text-blue-400">
                            {m.supply.codigoSuministro}
                          </td>
                          <td className="py-3 px-4 text-slate-100">{name}</td>
                          <td className="py-3 px-4 font-mono text-slate-300">
                            {m.unpaidMonthsCount} mes(es)
                            {m.unpaidMonths.length > 0 && (
                              <span className="block text-[11px] text-slate-500">
                                {m.unpaidMonths.join(', ')}
                              </span>
                            )}
                          </td>
                          <td className="py-3 px-4 text-right font-mono font-bold text-amber-400 tabular-nums">
                            {formatCurrency(m.totalPendingDebt)}
                          </td>
                          <td className="py-3 px-4">
                            <Badge
                              variant={
                                m.supply.estado === 'CORTADO'
                                  ? 'danger'
                                  : m.supply.estado === 'PRE_CORTE'
                                    ? 'warning'
                                    : 'success'
                              }
                            >
                              {m.supply.estado === 'PRE_CORTE' ? 'PRE-CORTE' : m.supply.estado}
                            </Badge>
                            {m.supply.preCorteFechaLimite && (
                              <p className="text-[11px] text-amber-300 mt-1">
                                Límite: {m.supply.preCorteFechaLimite} · {m.supply.preCorteObservacion}
                              </p>
                            )}
                          </td>
                          <td className="py-3 px-4 text-right">
                            <div className="inline-flex items-center justify-end gap-2">
                              <a
                                href={buildWhatsAppUrl(
                                  m.client?.telefono,
                                  buildPreCorteNoticeMessage({
                                    clienteNombre: name,
                                    codigoSuministro: m.supply.codigoSuministro,
                                    deudaTotal: m.totalPendingDebt,
                                    fechaLimite: m.supply.preCorteFechaLimite || getLimaDateString(),
                                    unpaidMonths: m.unpaidMonths,
                                  })
                                )}
                                target="_blank"
                                rel="noopener noreferrer"
                                title="Enviar aviso de Pre-Corte por WhatsApp"
                                className="inline-flex items-center justify-center p-1.5 rounded-lg text-emerald-400 hover:bg-emerald-500/10 transition-colors"
                              >
                                <MessageCircle className="w-4 h-4" />
                              </a>

                              {canOperateFinance && (
                                <>
                                  {m.supply.estado === 'ACTIVO' && m.eligibleForPreCorte && (
                                    <Button
                                      type="button"
                                      size="sm"
                                      variant="outline"
                                      onClick={() =>
                                        setCutTarget({
                                          supply: m.supply,
                                          clientName: name,
                                          step: 'PRE_CORTE',
                                        })
                                      }
                                      className="gap-1 border-amber-500/40 text-amber-300 hover:bg-amber-500/10"
                                    >
                                      <AlertTriangle className="w-3.5 h-3.5" />
                                      <span>Notificar Pre-Corte</span>
                                    </Button>
                                  )}

                                  {m.supply.estado === 'PRE_CORTE' && (
                                    <Button
                                      type="button"
                                      size="sm"
                                      variant="danger"
                                      onClick={() =>
                                        setCutTarget({
                                          supply: m.supply,
                                          clientName: name,
                                          step: 'CORTADO',
                                        })
                                      }
                                      className="gap-1"
                                    >
                                      <Scissors className="w-3.5 h-3.5" />
                                      <span>Ejecutar Corte</span>
                                    </Button>
                                  )}

                                  {m.supply.estado === 'ACTIVO' && !m.eligibleForPreCorte && (
                                    <span className="text-[11px] text-slate-500">
                                      Bajo umbral (&lt; {settings.mesesParaCorte}m)
                                    </span>
                                  )}
                                </>
                              )}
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
      )}

      {/* TAB 4: CIERRES MENSUALES Y RESÚMENES */}
      {tab === 'CIERRES' && (
        <div className="space-y-6">
          <Card>
            <CardHeader className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <CardTitle className="flex items-center gap-2">
                  <CalendarCheck className="w-5 h-5 text-[#3B82F6]" />
                  <span>Cierre Mensual de Caja</span>
                </CardTitle>
                <p className="text-xs text-slate-400 mt-0.5">
                  Congela ingresos, egresos, saldo y morosidad del mes. Un mes cerrado bloquea escritura y anulaciones; solo ADMIN reabre.
                </p>
              </div>
              {canOperateFinance && (
                <div className="flex items-center gap-2">
                  <input
                    type="month"
                    value={selectedCloseMes}
                    onChange={(e) => setSelectedCloseMes(e.target.value)}
                    className="px-3 py-1.5 bg-[#0B0E14] border border-slate-700 rounded-lg text-sm font-mono text-slate-100"
                  />
                  {cierresByMes.get(selectedCloseMes)?.estado === 'CERRADO' ? (
                    isAdmin ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => setCierreAction({ mode: 'REOPEN', mes: selectedCloseMes })}
                        className="gap-1.5"
                      >
                        <Unlock className="w-4 h-4" />
                        <span>Reabrir Mes</span>
                      </Button>
                    ) : (
                      <Badge variant="warning">Mes Cerrado (Solo Admin reabre)</Badge>
                    )
                  ) : (
                    <Button
                      type="button"
                      size="sm"
                      variant="primary"
                      onClick={() => setCierreAction({ mode: 'CLOSE', mes: selectedCloseMes })}
                      className="gap-1.5"
                    >
                      <Lock className="w-4 h-4" />
                      <span>Cerrar Mes</span>
                    </Button>
                  )}
                </div>
              )}
            </CardHeader>
            <CardContent className="p-0">
              {cierres.length === 0 ? (
                <div className="p-6 text-sm text-slate-400">
                  Aún no existen cierres mensuales registrados.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-slate-800 bg-slate-900/60 text-[11px] uppercase text-slate-400">
                        <th className="py-3 px-4">Mes</th>
                        <th className="py-3 px-4 text-right">Ingresos</th>
                        <th className="py-3 px-4 text-right">Egresos</th>
                        <th className="py-3 px-4 text-right">Saldo Final</th>
                        <th className="py-3 px-4 text-right">Morosidad</th>
                        <th className="py-3 px-4">Fecha Cierre</th>
                        <th className="py-3 px-4">Estado</th>
                        <th className="py-3 px-4 text-right">Acciones</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/70 font-mono tabular-nums">
                      {cierres.map((c) => (
                        <tr key={c.id} className="hover:bg-slate-800/30">
                          <td className="py-3 px-4 font-sans font-semibold text-slate-100">
                            {formatLimaMonthLabel(c.mes)}
                          </td>
                          <td className="py-3 px-4 text-right text-emerald-400">
                            {formatCurrency(c.totalIngresos)}
                          </td>
                          <td className="py-3 px-4 text-right text-red-400">
                            {formatCurrency(c.totalEgresos)}
                          </td>
                          <td className="py-3 px-4 text-right font-bold text-blue-400">
                            {formatCurrency(c.saldoFinal)}
                          </td>
                          <td className="py-3 px-4 text-right text-amber-400">
                            {formatCurrency(c.morosidad ?? 0)}
                          </td>
                          <td className="py-3 px-4 font-sans text-slate-400">
                            {formatLimaDateTime(c.fechaCierre)}
                          </td>
                          <td className="py-3 px-4 font-sans">
                            <Badge variant={c.estado === 'CERRADO' ? 'warning' : 'success'}>
                              {c.estado}
                            </Badge>
                          </td>
                          <td className="py-3 px-4 text-right font-sans">
                            {c.estado === 'CERRADO' && isAdmin && (
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                onClick={() => setCierreAction({ mode: 'REOPEN', mes: c.mes })}
                                className="gap-1"
                              >
                                <Unlock className="w-3.5 h-3.5" />
                                <span>Reabrir</span>
                              </Button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Resúmenes Mensuales Consolidados (/resumenes)</CardTitle>
            </CardHeader>
            <CardContent className="p-0">
              {resumenes.length === 0 ? (
                <div className="p-6 text-sm text-slate-400">Sin resúmenes generados todavía.</div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-slate-800 bg-slate-900/60 text-[11px] uppercase text-slate-400">
                        <th className="py-3 px-4">Período</th>
                        <th className="py-3 px-4 text-right">Recaudado</th>
                        <th className="py-3 px-4 text-right">Egresos</th>
                        <th className="py-3 px-4 text-right">Energía (kWh)</th>
                        <th className="py-3 px-4">Actualizado</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/70 font-mono tabular-nums">
                      {resumenes.map((r) => (
                        <tr key={r.id}>
                          <td className="py-3 px-4 font-sans font-semibold text-slate-100">
                            {formatLimaMonthLabel(r.periodo)}
                          </td>
                          <td className="py-3 px-4 text-right text-emerald-400">
                            {formatCurrency(r.totalRecaudado)}
                          </td>
                          <td className="py-3 px-4 text-right text-red-400">
                            {formatCurrency(r.totalEgresos)}
                          </td>
                          <td className="py-3 px-4 text-right text-blue-400">
                            {Number(r.totalKwh).toFixed(2)} kWh
                          </td>
                          <td className="py-3 px-4 font-sans text-slate-400">
                            {formatLimaDateTime(r.fechaGeneracion)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      )}

      {/* Modals */}
      <ManualTransactionModal
        isOpen={manualModalMode !== null}
        onClose={() => setManualModalMode(null)}
        clients={clients}
        supplies={supplies}
        defaultMode={manualModalMode || 'INGRESO'}
      />

      <CollectDebtWithMoraModal
        isOpen={collectTarget !== null}
        onClose={() => setCollectTarget(null)}
        targetType={collectTarget?.type || 'CONSUMO'}
        consumption={collectTarget?.consumption || null}
        fine={collectTarget?.fine || null}
        clienteNombre={collectTarget?.clienteNombre || ''}
        codigoSuministro={collectTarget?.codigoSuministro}
        settings={settings}
      />

      <AnnulTransactionModal txItem={annulTarget} onClose={() => setAnnulTarget(null)} />

      <ObservationQuickModal txItem={observeTarget} onClose={() => setObserveTarget(null)} />

      <ServiceCutModal
        supply={cutTarget?.supply || null}
        clientName={cutTarget?.clientName || ''}
        step={cutTarget?.step || null}
        onClose={() => setCutTarget(null)}
      />

      <CierreMonthActionModal
        mode={cierreAction?.mode || null}
        mes={cierreAction?.mes || currentMonth}
        transactions={transactions}
        consumptions={consumptions}
        supplies={supplies}
        onClose={() => setCierreAction(null)}
      />
    </div>
  );
}
