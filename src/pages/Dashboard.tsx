import React, { Suspense, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  CreditCard,
  DollarSign,
  MessageCircle,
  Plus,
  TrendingDown,
  TrendingUp,
  UserCheck,
  Users,
  WifiOff,
  Zap,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { useAuth } from '../contexts/AuthContext';
import { isReadOnlyRole } from '../config/permissions';
import { Badge, Button, Card, CardContent, CardHeader, CardTitle, LoadingState } from '../components/ui';
import { NuevaVentaModal } from '../components/NuevaVentaModal';
import { formatCurrency } from '../lib/utils';
import {
  formatLimaDate,
  formatLimaMonthLabel,
  getLimaDateString,
  getLimaMonthString,
} from '../lib/timezone';
import {
  ClientRecord,
  getClientDisplayName,
  subscribeAllClients,
  subscribeSuppliesInfo,
  SupplyInfoRecord,
} from '../services/clientsService';
import { ConsumptionRecord } from '../services/consumptionsService';
import { FineRecord, ResumenRecord, subscribeResumenes } from '../services/finanzasService';
import { DEFAULT_GLOBAL_SETTINGS, subscribeGlobalSettings } from '../services/settingsService';
import {
  buildPreCorteNoticeMessage,
  buildReceiptNoticeMessage,
  buildWhatsAppUrl,
} from '../lib/whatsapp';
import { GlobalSettings } from '../schemas';
import type { MonthlyChartDatum } from '../components/charts/DashboardCharts';

const LazyRevenueGrowthLineChart = React.lazy(() =>
  import('../components/charts/DashboardCharts').then((m) => ({
    default: m.RevenueGrowthLineChart,
  }))
);
const LazyIncomeVsExpenseBarChart = React.lazy(() =>
  import('../components/charts/DashboardCharts').then((m) => ({
    default: m.IncomeVsExpenseBarChart,
  }))
);
const LazyEnergyConsumptionBarChart = React.lazy(() =>
  import('../components/charts/DashboardCharts').then((m) => ({
    default: m.EnergyConsumptionBarChart,
  }))
);

type RevenueRange = '6M' | '12M' | 'HISTORICO';

function ChartSuspenseFallback() {
  return (
    <div className="h-64 flex items-center justify-center text-xs text-slate-400">
      Cargando gráfico interactivo...
    </div>
  );
}

export default function Dashboard() {
  const { userRole, profile } = useAuth();
  const navigate = useNavigate();
  const readOnly = isReadOnlyRole(userRole);

  const [clients, setClients] = useState<ClientRecord[]>([]);
  const [supplies, setSupplies] = useState<SupplyInfoRecord[]>([]);
  const [resumenes, setResumenes] = useState<ResumenRecord[]>([]);
  const [pendingConsumptions, setPendingConsumptions] = useState<ConsumptionRecord[]>([]);
  const [pendingFines, setPendingFines] = useState<FineRecord[]>([]);
  const [settings, setSettings] = useState<GlobalSettings>(DEFAULT_GLOBAL_SETTINGS);
  const [loading, setLoading] = useState(true);
  const [nuevaVentaOpen, setNuevaVentaOpen] = useState(false);
  const [revenueRange, setRevenueRange] = useState<RevenueRange>('6M');

  useEffect(() => {
    const u1 = subscribeAllClients((list) => {
      setClients(list);
      setLoading(false);
    });
    const u2 = subscribeSuppliesInfo(setSupplies);
    const u3 = subscribeResumenes(setResumenes);
    const u4 = subscribeGlobalSettings(setSettings);

    // Targeted queries for pending debts only (never loads full historical collections)
    const pendingConsQuery = query(
      collection(db, 'consumptions'),
      where('estadoPago', 'in', ['PENDIENTE', 'PARCIAL'])
    );
    const u5 = onSnapshot(
      pendingConsQuery,
      (snap) => {
        setPendingConsumptions(
          snap.docs.map((d) => ({
            id: d.id,
            ...(d.data() as Omit<ConsumptionRecord, 'id'>),
          }))
        );
      },
      (error) => {
        try {
          handleFirestoreError(error, OperationType.LIST, 'consumptions');
        } catch {
          // Graceful fallback if restricted
        }
      }
    );

    const pendingFinesQuery = query(
      collection(db, 'fines'),
      where('estadoPago', 'in', ['PENDIENTE', 'PARCIAL', 'APELADA'])
    );
    const u6 = onSnapshot(
      pendingFinesQuery,
      (snap) => {
        setPendingFines(
          snap.docs.map((d) => ({
            id: d.id,
            ...(d.data() as Omit<FineRecord, 'id'>),
          }))
        );
      },
      (error) => {
        try {
          handleFirestoreError(error, OperationType.LIST, 'fines');
        } catch {
          // Graceful fallback
        }
      }
    );

    return () => {
      u1();
      u2();
      u3();
      u4();
      u5();
      u6();
    };
  }, []);

  const currentMonth = getLimaMonthString();
  const todayLima = getLimaDateString();

  const clientsById = useMemo(() => {
    const map = new Map<string, ClientRecord>();
    for (const c of clients) map.set(c.id, c);
    return map;
  }, [clients]);

  // All historical series derived strictly from /resumenes/{YYYY-MM}
  const sortedResumenesAsc = useMemo(() => {
    const byPeriod = new Map<string, ResumenRecord>();
    for (const r of resumenes) {
      if (/^\d{4}-\d{2}$/.test(r.periodo)) {
        byPeriod.set(r.periodo, r);
      }
    }
    if (!byPeriod.has(currentMonth)) {
      byPeriod.set(currentMonth, {
        id: currentMonth,
        periodo: currentMonth,
        totalSocios: 0,
        totalUsuarios: 0,
        totalKwh: 0,
        totalRecaudado: 0,
        totalEgresos: 0,
        generadoPorUid: 'system',
        fechaGeneracion: todayLima,
      });
    }
    return Array.from(byPeriod.values()).sort((a, b) => a.periodo.localeCompare(b.periodo));
  }, [resumenes, currentMonth, todayLima]);

  const currentResumen = useMemo(
    () => sortedResumenesAsc.find((r) => r.periodo === currentMonth) || null,
    [sortedResumenesAsc, currentMonth]
  );

  // Overdue PRE_CORTE alerts: ONLY supplies already notified in PRE_CORTE whose preCorteFechaLimite < todayLima
  const overduePreCorteAlerts = useMemo(() => {
    const debtBySupply = new Map<string, { debt: number; months: string[] }>();
    for (const c of pendingConsumptions) {
      const cur = debtBySupply.get(c.codigoSuministro) || { debt: 0, months: [] };
      cur.debt += Number(c.saldo ?? 0);
      cur.months.push(c.mes);
      debtBySupply.set(c.codigoSuministro, cur);
    }

    return supplies
      .filter(
        (s) =>
          s.estado === 'PRE_CORTE' &&
          Boolean(s.preCorteFechaLimite) &&
          String(s.preCorteFechaLimite) < todayLima
      )
      .map((s) => {
        const client = clientsById.get(s.titularActualId) ?? null;
        const limitDate = String(s.preCorteFechaLimite);
        const daysOverdue = Math.max(
          1,
          Math.round(
            (new Date(`${todayLima}T00:00:00Z`).getTime() -
              new Date(`${limitDate}T00:00:00Z`).getTime()) /
              86_400_000
          )
        );
        const debtInfo = debtBySupply.get(s.codigoSuministro);
        return {
          supply: s,
          client,
          clientName: getClientDisplayName(client),
          daysOverdue,
          deuda: Number((debtInfo?.debt ?? 0).toFixed(2)),
          unpaidMonths: debtInfo?.months.sort() ?? [],
        };
      })
      .sort((a, b) => b.daysOverdue - a.daysOverdue);
  }, [supplies, pendingConsumptions, clientsById, todayLima]);

  // Combined pending debts list
  const pendingDebtsList = useMemo(() => {
    const consItems = pendingConsumptions.map((c) => {
      const client = clientsById.get(c.clientId);
      const clientName = getClientDisplayName(client);
      return {
        key: `CONS-${c.id}`,
        tipo: 'CONSUMO' as const,
        referencia: c.reciboNo,
        periodo: c.mes,
        codigoSuministro: c.codigoSuministro,
        clientName,
        telefono: client?.telefono,
        saldo: Number(c.saldo ?? 0),
        kwh: Number(c.kwh ?? 0),
      };
    });

    const fineItems = pendingFines.map((f) => {
      const client = clientsById.get(f.clientId);
      const clientName = f.clientName || getClientDisplayName(client);
      return {
        key: `FINE-${f.id}`,
        tipo: 'MULTA' as const,
        referencia: f.motivo,
        periodo: f.fecha.slice(0, 7),
        codigoSuministro: f.codigoSuministro || '—',
        clientName,
        telefono: client?.telefono,
        saldo: Number(f.saldo ?? f.monto ?? 0),
        kwh: 0,
      };
    });

    return [...consItems, ...fineItems].sort((a, b) => b.saldo - a.saldo);
  }, [pendingConsumptions, pendingFines, clientsById]);

  const kpis = useMemo(() => {
    const totalSocios = clients.filter((c) => c.tipo === 'SOCIO' && c.estado !== 'INACTIVO').length;
    const totalUsuarios = clients.filter((c) => c.tipo === 'USUARIO' && c.estado !== 'INACTIVO').length;
    const cortadosCount = supplies.filter((s) => s.estado === 'CORTADO').length;
    const preCorteCount = supplies.filter((s) => s.estado === 'PRE_CORTE').length;

    const debtorIds = new Set<string>();
    for (const c of pendingConsumptions) debtorIds.add(c.codigoSuministro);
    for (const f of pendingFines) debtorIds.add(f.codigoSuministro || f.clientId);

    const totalPendingDebt = pendingDebtsList.reduce((acc, item) => acc + item.saldo, 0);
    const monthIncome = Number(currentResumen?.totalRecaudado ?? 0);
    const monthExpenses = Number(currentResumen?.totalEgresos ?? 0);
    const monthBalance = Number((monthIncome - monthExpenses).toFixed(2));
    const monthKwh = Number(currentResumen?.totalKwh ?? 0);

    return {
      totalClientes: clients.length,
      totalSocios,
      totalUsuarios,
      cortadosCount,
      preCorteCount,
      morososCount: debtorIds.size,
      totalPendingDebt: Number(totalPendingDebt.toFixed(2)),
      monthIncome,
      monthExpenses,
      monthBalance,
      monthKwh,
    };
  }, [clients, supplies, pendingConsumptions, pendingFines, pendingDebtsList, currentResumen]);

  const allMonthlyChartData: MonthlyChartDatum[] = useMemo(
    () =>
      sortedResumenesAsc.map((r) => ({
        mesKey: r.periodo,
        label: `${formatLimaMonthLabel(r.periodo).slice(0, 3)} ${r.periodo.slice(2, 4)}`,
        ingresos: Number(r.totalRecaudado ?? 0),
        egresos: Number(r.totalEgresos ?? 0),
        kwh: Number(r.totalKwh ?? 0),
      })),
    [sortedResumenesAsc]
  );

  const revenueSeries = useMemo(() => {
    if (revenueRange === '6M') return allMonthlyChartData.slice(-6);
    if (revenueRange === '12M') return allMonthlyChartData.slice(-12);
    return allMonthlyChartData;
  }, [allMonthlyChartData, revenueRange]);

  const sixMonthSeries = useMemo(() => allMonthlyChartData.slice(-6), [allMonthlyChartData]);

  const revenueSummaryStats = useMemo(() => {
    if (revenueSeries.length === 0) {
      return { total: 0, promedio: 0, momPct: 0, picoLabel: '—', picoMonto: 0 };
    }
    const total = revenueSeries.reduce((acc, d) => acc + d.ingresos, 0);
    const promedio = total / revenueSeries.length;
    const last = revenueSeries[revenueSeries.length - 1];
    const prev = revenueSeries.length >= 2 ? revenueSeries[revenueSeries.length - 2] : null;
    const momPct =
      prev && prev.ingresos > 0
        ? ((last.ingresos - prev.ingresos) / prev.ingresos) * 100
        : last.ingresos > 0 && prev
          ? 100
          : 0;

    let pico = revenueSeries[0];
    for (const item of revenueSeries) {
      if (item.ingresos > pico.ingresos) pico = item;
    }

    return {
      total: Number(total.toFixed(2)),
      promedio: Number(promedio.toFixed(2)),
      momPct: Number(momPct.toFixed(1)),
      picoLabel: pico.label,
      picoMonto: pico.ingresos,
    };
  }, [revenueSeries]);

  const needs2FAWarning =
    (userRole === 'ADMIN' || userRole === 'TESORERO') && !profile?.twoFactorEnabled;

  if (loading) {
    return (
      <LoadingState
        title="Cargando Dashboard"
        description="Consultando resúmenes consolidados e indicadores operativos..."
      />
    );
  }

  return (
    <div className="space-y-6">
      {/* Header & Quick Actions */}
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold text-slate-100 flex items-center gap-2.5">
            <Activity className="w-6 h-6 text-[#3B82F6]" />
            <span>Panel Principal — MiniHydro PACCHA</span>
          </h2>
          <p className="text-sm text-slate-400 mt-1">
            Lectura optimizada vía <span className="font-mono text-slate-300">/resumenes</span> · Período actual:{' '}
            {formatLimaMonthLabel(currentMonth)}
          </p>
        </div>

        {/* Quick Actions */}
        <div className="flex flex-wrap items-center gap-2">
          {!readOnly && (
            <Button
              type="button"
              variant="success"
              size="sm"
              onClick={() => setNuevaVentaOpen(true)}
              className="gap-1.5"
            >
              <Plus className="w-4 h-4" />
              <span>Nueva Venta</span>
            </Button>
          )}
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => navigate('/clientes')}
            className="gap-1.5"
          >
            <Users className="w-4 h-4 text-[#3B82F6]" />
            <span>Gestión de Clientes</span>
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => navigate('/consumo')}
            className="gap-1.5"
          >
            <Zap className="w-4 h-4 text-blue-400" />
            <span>Registrar Lecturas</span>
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => navigate('/consumo?tab=recibos')}
            className="gap-1.5"
          >
            <CreditCard className="w-4 h-4 text-emerald-400" />
            <span>Cobro de Recibos</span>
          </Button>
        </div>
      </div>

      {/* Optional 2FA Enrollment Reminder for ADMIN/TESORERO */}
      {needs2FAWarning && (
        <div className="p-4 rounded-xl bg-[#3B82F6]/10 border border-[#3B82F6]/30 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3 text-xs text-slate-200">
            <UserCheck className="w-5 h-5 text-[#3B82F6] shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold text-slate-100">
                Recomendación de Seguridad: Verificación en Dos Pasos (2FA) pendiente
              </p>
              <p className="text-slate-400 mt-0.5">
                Las cuentas de Administrador y Tesorero admiten protección TOTP con Google Authenticator o Authy.
              </p>
            </div>
          </div>
          <Button size="sm" variant="primary" onClick={() => navigate('/config')}>
            Activar 2FA en Configuración
          </Button>
        </div>
      )}

      {/* Overdue PRE-CORTE Alert Banner (ONLY supplies already notified in PRE_CORTE past preCorteFechaLimite) */}
      {overduePreCorteAlerts.length > 0 && (
        <Card className="border-[#EF4444]/50 bg-[#EF4444]/5">
          <CardHeader className="py-3.5 px-5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 bg-[#EF4444]/10 border-b border-[#EF4444]/30">
            <div className="flex items-center gap-2.5 text-red-200">
              <AlertTriangle className="w-5 h-5 text-[#EF4444] shrink-0" />
              <div>
                <h3 className="text-sm font-bold">
                  Alerta de Pre-Cortes Notificados y Vencidos ({overduePreCorteAlerts.length})
                </h3>
                <p className="text-[11px] text-red-300/80">
                  Suministros notificados en PRE-CORTE cuya fecha límite de regularización ya venció en horario de Lima.
                </p>
              </div>
            </div>
            <Button
              type="button"
              size="sm"
              variant="danger"
              onClick={() => navigate('/finanzas')}
              className="gap-1.5 shrink-0"
            >
              <span>Gestionar Cortes en Finanzas</span>
              <ArrowUpRight className="w-3.5 h-3.5" />
            </Button>
          </CardHeader>
          <CardContent className="p-4">
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
              {overduePreCorteAlerts.slice(0, 6).map((alert) => {
                const waUrl = buildWhatsAppUrl(
                  alert.client?.telefono,
                  buildPreCorteNoticeMessage({
                    clienteNombre: alert.clientName,
                    codigoSuministro: alert.supply.codigoSuministro,
                    deudaTotal: alert.deuda,
                    fechaLimite: alert.supply.preCorteFechaLimite || todayLima,
                    unpaidMonths: alert.unpaidMonths,
                  })
                );
                return (
                  <div
                    key={alert.supply.codigoSuministro}
                    className="p-3 rounded-lg bg-[#0B0E14] border border-[#EF4444]/30 flex items-center justify-between gap-3 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-mono font-bold text-blue-400">
                          {alert.supply.codigoSuministro}
                        </span>
                        <Badge variant="danger">{alert.daysOverdue}d vencido</Badge>
                      </div>
                      <p className="font-medium text-slate-100 truncate mt-1">{alert.clientName}</p>
                      <p className="text-slate-400 font-mono text-[11px]">
                        Límite: {alert.supply.preCorteFechaLimite} · Deuda: {formatCurrency(alert.deuda)}
                      </p>
                    </div>
                    <a
                      href={waUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      title="Enviar aviso WhatsApp"
                      className="p-2 rounded-lg bg-emerald-500/15 text-emerald-400 border border-emerald-500/30 hover:bg-emerald-500/25 shrink-0"
                    >
                      <MessageCircle className="w-4 h-4" />
                    </a>
                  </div>
                );
              })}
            </div>
          </CardContent>
        </Card>
      )}

      {/* KPI Grid (7 operational & financial metrics) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <Card>
          <CardContent className="p-5 flex items-center justify-between">
            <div>
              <p className="text-xs text-slate-400">Total Clientes (Socios / Usuarios)</p>
              <p className="text-2xl font-bold font-mono text-slate-100 mt-1 tabular-nums">
                {kpis.totalClientes}
              </p>
              <p className="text-[11px] text-slate-400 mt-0.5 font-mono">
                <span className="text-emerald-400">{kpis.totalSocios} Socios</span> ·{' '}
                <span className="text-blue-400">{kpis.totalUsuarios} Usuarios</span>
              </p>
            </div>
            <div className="p-3 rounded-xl bg-[#3B82F6]/15 text-[#3B82F6]">
              <Users className="w-5 h-5" />
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-5 flex items-center justify-between">
            <div>
              <p className="text-xs text-slate-400">Consumo del Mes ({currentMonth})</p>
              <p className="text-2xl font-bold font-mono text-blue-400 mt-1 tabular-nums">
                {kpis.monthKwh.toFixed(1)} kWh
              </p>
              <p className="text-[11px] text-slate-400 mt-0.5">Lecturas vigentes del período</p>
            </div>
            <div className="p-3 rounded-xl bg-blue-500/15 text-blue-400">
              <Zap className="w-5 h-5" />
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-5 flex items-center justify-between">
            <div>
              <p className="text-xs text-slate-400">Ingresos del Mes</p>
              <p className="text-2xl font-bold font-mono text-emerald-400 mt-1 tabular-nums">
                {formatCurrency(kpis.monthIncome)}
              </p>
              <p className="text-[11px] text-slate-400 mt-0.5">Recaudación neta vigente</p>
            </div>
            <div className="p-3 rounded-xl bg-[#10B981]/15 text-[#10B981]">
              <TrendingUp className="w-5 h-5" />
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-5 flex items-center justify-between">
            <div>
              <p className="text-xs text-slate-400">Egresos del Mes</p>
              <p className="text-2xl font-bold font-mono text-red-400 mt-1 tabular-nums">
                {formatCurrency(kpis.monthExpenses)}
              </p>
              <p className="text-[11px] text-slate-400 mt-0.5">Operación, sueldos y gastos</p>
            </div>
            <div className="p-3 rounded-xl bg-[#EF4444]/15 text-[#EF4444]">
              <TrendingDown className="w-5 h-5" />
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-5 flex items-center justify-between">
            <div>
              <p className="text-xs text-slate-400">Saldo Neto del Mes</p>
              <p
                className={`text-2xl font-bold font-mono mt-1 tabular-nums ${
                  kpis.monthBalance >= 0 ? 'text-emerald-400' : 'text-red-400'
                }`}
              >
                {formatCurrency(kpis.monthBalance)}
              </p>
              <p className="text-[11px] text-slate-400 mt-0.5">Ingresos - Egresos</p>
            </div>
            <div className="p-3 rounded-xl bg-emerald-500/15 text-emerald-400">
              <DollarSign className="w-5 h-5" />
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-5 flex items-center justify-between">
            <div>
              <p className="text-xs text-slate-400">Morosos y Cartera Pendiente</p>
              <p className="text-2xl font-bold font-mono text-amber-400 mt-1 tabular-nums">
                {kpis.morososCount}
              </p>
              <p className="text-[11px] text-amber-300/90 mt-0.5 font-mono">
                Por cobrar: {formatCurrency(kpis.totalPendingDebt)}
              </p>
            </div>
            <div className="p-3 rounded-xl bg-[#F59E0B]/15 text-[#F59E0B]">
              <AlertTriangle className="w-5 h-5" />
            </div>
          </CardContent>
        </Card>

        <Card className="sm:col-span-2">
          <CardContent className="p-5 flex items-center justify-between">
            <div>
              <p className="text-xs text-slate-400">Estado de Cortes de Servicio</p>
              <div className="flex flex-wrap items-baseline gap-6 mt-1">
                <div>
                  <span className="text-2xl font-bold font-mono text-red-400 tabular-nums">
                    {kpis.cortadosCount}
                  </span>
                  <span className="text-xs text-slate-400 ml-2">Servicios Cortados</span>
                </div>
                <div>
                  <span className="text-2xl font-bold font-mono text-amber-400 tabular-nums">
                    {kpis.preCorteCount}
                  </span>
                  <span className="text-xs text-slate-400 ml-2">En Pre-Corte Notificado</span>
                </div>
              </div>
              <p className="text-[11px] text-slate-500 mt-1">
                Umbral vigente para corte: {settings.mesesParaCorte} mes(es) impago(s)
              </p>
            </div>
            <div className="p-3 rounded-xl bg-[#EF4444]/15 text-[#EF4444]">
              <WifiOff className="w-5 h-5" />
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Revenue Growth Line Chart (/resumenes only) */}
      <Card>
        <CardHeader className="py-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <CardTitle>Crecimiento Mensual de Ingresos</CardTitle>
            <p className="text-xs text-slate-400 mt-0.5">
              Serie histórica alimentada exclusivamente desde documentos consolidados /resumenes
            </p>
          </div>

          <div className="inline-flex rounded-lg bg-[#0B0E14] p-1 border border-slate-800 self-start">
            {(
              [
                ['6M', '6 meses'],
                ['12M', '12 meses'],
                ['HISTORICO', 'Histórico completo'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setRevenueRange(key)}
                className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors ${
                  revenueRange === key
                    ? 'bg-[#3B82F6] text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </CardHeader>

        <CardContent className="p-6 space-y-5">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
            <div className="p-3 rounded-lg bg-[#0B0E14] border border-slate-800">
              <p className="text-slate-400">Total del período</p>
              <p className="text-lg font-bold font-mono text-emerald-400 mt-0.5 tabular-nums">
                {formatCurrency(revenueSummaryStats.total)}
              </p>
            </div>
            <div className="p-3 rounded-lg bg-[#0B0E14] border border-slate-800">
              <p className="text-slate-400">Promedio mensual</p>
              <p className="text-lg font-bold font-mono text-slate-100 mt-0.5 tabular-nums">
                {formatCurrency(revenueSummaryStats.promedio)}
              </p>
            </div>
            <div className="p-3 rounded-lg bg-[#0B0E14] border border-slate-800">
              <p className="text-slate-400">Crecimiento MoM</p>
              <p
                className={`text-lg font-bold font-mono mt-0.5 tabular-nums ${
                  revenueSummaryStats.momPct >= 0 ? 'text-emerald-400' : 'text-red-400'
                }`}
              >
                {revenueSummaryStats.momPct >= 0 ? '+' : ''}
                {revenueSummaryStats.momPct}%
              </p>
            </div>
            <div className="p-3 rounded-lg bg-[#0B0E14] border border-slate-800">
              <p className="text-slate-400">Mes pico</p>
              <p className="text-lg font-bold font-mono text-blue-400 mt-0.5 tabular-nums">
                {revenueSummaryStats.picoLabel} · {formatCurrency(revenueSummaryStats.picoMonto)}
              </p>
            </div>
          </div>

          <Suspense fallback={<ChartSuspenseFallback />}>
            <LazyRevenueGrowthLineChart data={revenueSeries} />
          </Suspense>
        </CardContent>
      </Card>

      {/* Two 6-Month Bar Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Card>
          <CardHeader className="py-4">
            <CardTitle>Ingresos vs Egresos (Últimos 6 meses)</CardTitle>
            <p className="text-xs text-slate-400 mt-0.5">
              Comparativa mensual de caja comunal desde /resumenes
            </p>
          </CardHeader>
          <CardContent className="p-5">
            <Suspense fallback={<ChartSuspenseFallback />}>
              <LazyIncomeVsExpenseBarChart data={sixMonthSeries} />
            </Suspense>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="py-4">
            <CardTitle>Consumo Energético Mensual (Últimos 6 meses)</CardTitle>
            <p className="text-xs text-slate-400 mt-0.5">
              Energía total facturada en kWh desde /resumenes
            </p>
          </CardHeader>
          <CardContent className="p-5">
            <Suspense fallback={<ChartSuspenseFallback />}>
              <LazyEnergyConsumptionBarChart data={sixMonthSeries} />
            </Suspense>
          </CardContent>
        </Card>
      </div>

      {/* Pending Debts List */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-3 py-4">
          <div>
            <CardTitle>Lista de Deudas Pendientes ({pendingDebtsList.length})</CardTitle>
            <p className="text-xs text-slate-400 mt-0.5">
              Recibos de consumo y multas pendientes de cobro ordenados por mayor saldo
            </p>
          </div>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => navigate('/finanzas')}
            className="gap-1.5"
          >
            <span>Ir a Cobranza</span>
            <ArrowUpRight className="w-3.5 h-3.5" />
          </Button>
        </CardHeader>
        <CardContent className="p-0">
          {pendingDebtsList.length === 0 ? (
            <div className="p-6 text-sm text-slate-400">
              No existen deudas pendientes registradas en este momento.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-800 bg-slate-900/60 text-[11px] uppercase text-slate-400">
                    <th className="py-3 px-4">Tipo</th>
                    <th className="py-3 px-4">Suministro</th>
                    <th className="py-3 px-4">Titular</th>
                    <th className="py-3 px-4">Concepto / Período</th>
                    <th className="py-3 px-4 text-right">Saldo Pendiente</th>
                    <th className="py-3 px-4 text-right">Acciones</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70 text-xs">
                  {pendingDebtsList.slice(0, 15).map((item) => {
                    const waUrl =
                      item.tipo === 'CONSUMO'
                        ? buildWhatsAppUrl(
                            item.telefono,
                            buildReceiptNoticeMessage({
                              clienteNombre: item.clientName,
                              codigoSuministro: item.codigoSuministro,
                              reciboNo: item.referencia,
                              mes: item.periodo,
                              kwh: item.kwh,
                              saldo: item.saldo,
                            })
                          )
                        : buildWhatsAppUrl(
                            item.telefono,
                            `Estimado(a) *${item.clientName}*, recordamos que mantiene una multa pendiente (*${item.referencia}*) por *S/ ${item.saldo.toFixed(2)}* en MiniHydro PACCHA.`
                          );
                    return (
                      <tr key={item.key} className="hover:bg-slate-800/30">
                        <td className="py-3 px-4">
                          <Badge variant={item.tipo === 'CONSUMO' ? 'info' : 'warning'}>
                            {item.tipo}
                          </Badge>
                        </td>
                        <td className="py-3 px-4 font-mono text-blue-400 font-semibold">
                          {item.codigoSuministro}
                        </td>
                        <td className="py-3 px-4 font-medium text-slate-100">{item.clientName}</td>
                        <td className="py-3 px-4 text-slate-300">
                          <span className="font-mono">{item.referencia}</span>{' '}
                          <span className="text-slate-500">({formatLimaDate(item.periodo)})</span>
                        </td>
                        <td className="py-3 px-4 text-right font-mono font-bold text-amber-400 tabular-nums">
                          {formatCurrency(item.saldo)}
                        </td>
                        <td className="py-3 px-4 text-right">
                          <div className="inline-flex items-center gap-2">
                            <a
                              href={waUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              title="Enviar recordatorio por WhatsApp"
                              className="p-1.5 rounded-lg bg-emerald-500/15 text-emerald-400 border border-emerald-500/30 hover:bg-emerald-500/25"
                            >
                              <MessageCircle className="w-3.5 h-3.5" />
                            </a>
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={() => navigate('/finanzas')}
                            >
                              Cobrar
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

      <NuevaVentaModal
        isOpen={nuevaVentaOpen}
        onClose={() => setNuevaVentaOpen(false)}
        clients={clients}
        supplies={supplies}
        settings={settings}
      />
    </div>
  );
}
