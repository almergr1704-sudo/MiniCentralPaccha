import React, { Suspense, useEffect, useMemo, useState } from 'react';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import {
  AlertTriangle,
  Download,
  FileText,
  PieChart as PieChartIcon,
  TrendingUp,
} from 'lucide-react';
import { toast } from 'react-hot-toast';
import { useAuth } from '../contexts/AuthContext';
import { db } from '../lib/firebase';
import { exportRowsToExcel, exportTableToPdf } from '../lib/exportUtils';
import { formatLimaMonthLabel, getLimaDateString, getLimaMonthString } from '../lib/timezone';
import { formatCurrency } from '../lib/utils';
import { appendAuditLog } from '../services/auditService';
import { ConsumptionRecord } from '../services/consumptionsService';
import {
  FineRecord,
  ResumenRecord,
  subscribeResumenes,
  subscribeTransactions,
  TransactionRecord,
} from '../services/finanzasService';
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
} from '../components/ui';
import type { CategorySlice, MonthlySummaryRow } from '../components/charts/ReportesCharts';

const LazyCategoryPieChart = React.lazy(() =>
  import('../components/charts/ReportesCharts').then((m) => ({
    default: m.CategoryPieChart,
  }))
);
const LazyConsolidatedComparisonChart = React.lazy(() =>
  import('../components/charts/ReportesCharts').then((m) => ({
    default: m.ConsolidatedComparisonChart,
  }))
);

function getOffsetMonth(ym: string, deltaMonths: number): string {
  const [y, m] = ym.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1 + deltaMonths, 1));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}`;
}

export default function Reportes() {
  const { user, userRole } = useAuth();
  const isVocal = userRole === 'VOCAL';
  const currentMonth = getLimaMonthString();

  const [startMonth, setStartMonth] = useState<string>(getOffsetMonth(currentMonth, -5));
  const [endMonth, setEndMonth] = useState<string>(currentMonth);
  const [resumenes, setResumenes] = useState<ResumenRecord[]>([]);
  const [transactions, setTransactions] = useState<TransactionRecord[]>([]);
  const [pendingConsumptions, setPendingConsumptions] = useState<ConsumptionRecord[]>([]);
  const [allConsumptions, setAllConsumptions] = useState<ConsumptionRecord[]>([]);
  const [pendingFines, setPendingFines] = useState<FineRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const uRes = subscribeResumenes(
      (list) => {
        setResumenes(list);
        setLoading(false);
      },
      (err) => {
        setError(err.message);
        setLoading(false);
      }
    );

    if (isVocal) {
      // VOCAL has read-only access to /resumenes per firestore.rules (no raw PII/ledgers)
      return () => uRes();
    }

    const uTx = subscribeTransactions(setTransactions, () => {});
    const uCons = onSnapshot(
      collection(db, 'consumptions'),
      (snap) => {
        const docs = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<ConsumptionRecord, 'id'>),
        }));
        setAllConsumptions(docs);
        setPendingConsumptions(
          docs.filter((c) => c.estadoPago === 'PENDIENTE' || c.estadoPago === 'PARCIAL')
        );
      },
      () => {}
    );
    const uFines = onSnapshot(
      query(collection(db, 'fines'), where('estadoPago', 'in', ['PENDIENTE', 'PARCIAL', 'APELADA'])),
      (snap) => {
        setPendingFines(
          snap.docs.map((d) => ({
            id: d.id,
            ...(d.data() as Omit<FineRecord, 'id'>),
          }))
        );
      },
      () => {}
    );

    return () => {
      uRes();
      uTx();
      uCons();
      uFines();
    };
  }, [isVocal]);

  const filteredResumenes = useMemo(() => {
    return resumenes
      .filter((r) => /^\d{4}-\d{2}$/.test(r.periodo) && r.periodo >= startMonth && r.periodo <= endMonth)
      .sort((a, b) => a.periodo.localeCompare(b.periodo));
  }, [resumenes, startMonth, endMonth]);

  const consolidatedRows: MonthlySummaryRow[] = useMemo(
    () =>
      filteredResumenes.map((r) => ({
        periodo: r.periodo,
        label: `${formatLimaMonthLabel(r.periodo).slice(0, 3)} ${r.periodo.slice(2, 4)}`,
        ingresos: Number(r.totalRecaudado ?? 0),
        egresos: Number(r.totalEgresos ?? 0),
        kwh: Number(r.totalKwh ?? 0),
      })),
    [filteredResumenes]
  );

  // Category breakdown: uses live transactions when available, or /resumenes category maps for VOCAL
  const { incomeCategories, expenseCategories } = useMemo(() => {
    const incMap = new Map<string, number>();
    const expMap = new Map<string, number>();

    if (!isVocal && transactions.length > 0) {
      for (const tx of transactions) {
        if (tx.estado !== 'VIGENTE' || tx.esReversa) continue;
        const ym = tx.mes || tx.fecha.slice(0, 7);
        if (ym < startMonth || ym > endMonth) continue;
        const target = tx.tipo === 'INGRESO' ? incMap : expMap;
        target.set(tx.categoria, Number(((target.get(tx.categoria) ?? 0) + Number(tx.monto || 0)).toFixed(2)));
      }
    } else {
      for (const r of filteredResumenes) {
        if (r.ingresosPorCategoria) {
          for (const [cat, val] of Object.entries(r.ingresosPorCategoria)) {
            incMap.set(cat, Number(((incMap.get(cat) ?? 0) + Number(val || 0)).toFixed(2)));
          }
        } else if (r.totalRecaudado > 0) {
          incMap.set(
            'RECAUDACION_CONSOLIDADA',
            Number(((incMap.get('RECAUDACION_CONSOLIDADA') ?? 0) + r.totalRecaudado).toFixed(2))
          );
        }

        if (r.egresosPorCategoria) {
          for (const [cat, val] of Object.entries(r.egresosPorCategoria)) {
            expMap.set(cat, Number(((expMap.get(cat) ?? 0) + Number(val || 0)).toFixed(2)));
          }
        } else if (r.totalEgresos > 0) {
          expMap.set(
            'EGRESOS_CONSOLIDADOS',
            Number(((expMap.get('EGRESOS_CONSOLIDADOS') ?? 0) + r.totalEgresos).toFixed(2))
          );
        }
      }
    }

    const toSlices = (m: Map<string, number>): CategorySlice[] =>
      Array.from(m.entries())
        .filter(([, val]) => val > 0)
        .map(([name, value]) => ({ name, value }))
        .sort((a, b) => b.value - a.value);

    return {
      incomeCategories: toSlices(incMap),
      expenseCategories: toSlices(expMap),
    };
  }, [isVocal, transactions, filteredResumenes, startMonth, endMonth]);

  const metrics = useMemo(() => {
    const totalIngresos = filteredResumenes.reduce((acc, r) => acc + Number(r.totalRecaudado || 0), 0);
    const totalEgresos = filteredResumenes.reduce((acc, r) => acc + Number(r.totalEgresos || 0), 0);
    const totalKwh = filteredResumenes.reduce((acc, r) => acc + Number(r.totalKwh || 0), 0);
    const saldoNeto = Number((totalIngresos - totalEgresos).toFixed(2));

    let totalFacturadoRange = 0;
    let totalPendienteRange = 0;

    if (!isVocal && allConsumptions.length > 0) {
      const inRange = allConsumptions.filter(
        (c) => c.estadoPago !== 'ANULADO' && c.mes >= startMonth && c.mes <= endMonth
      );
      totalFacturadoRange = inRange.reduce((acc, c) => acc + Number(c.montoCalculado || 0), 0);
      totalPendienteRange = inRange
        .filter((c) => c.estadoPago === 'PENDIENTE' || c.estadoPago === 'PARCIAL')
        .reduce((acc, c) => acc + Number(c.saldo || 0), 0);
    } else {
      totalFacturadoRange = filteredResumenes.reduce(
        (acc, r) => acc + Number(r.facturadoMes ?? r.totalRecaudado ?? 0),
        0
      );
      const latestWithMorosity = [...filteredResumenes]
        .reverse()
        .find((r) => r.morosidadPendiente !== undefined);
      totalPendienteRange = Number(latestWithMorosity?.morosidadPendiente ?? 0);
    }

    const morosidadIndexPct =
      totalFacturadoRange > 0
        ? Number(((totalPendienteRange / totalFacturadoRange) * 100).toFixed(1))
        : 0;

    const totalFinesPending = pendingFines.reduce(
      (acc, f) => acc + Number(f.saldo ?? f.monto ?? 0),
      0
    );

    return {
      totalIngresos: Number(totalIngresos.toFixed(2)),
      totalEgresos: Number(totalEgresos.toFixed(2)),
      saldoNeto,
      totalKwh: Number(totalKwh.toFixed(2)),
      totalFacturadoRange: Number(totalFacturadoRange.toFixed(2)),
      totalPendienteRange: Number(totalPendienteRange.toFixed(2)),
      morosidadIndexPct,
      totalFinesPending: Number(totalFinesPending.toFixed(2)),
    };
  }, [filteredResumenes, isVocal, allConsumptions, pendingFines, startMonth, endMonth]);

  const applyPreset = (monthsBack: number | 'YEAR' | 'ALL') => {
    setEndMonth(currentMonth);
    if (monthsBack === 'YEAR') {
      setStartMonth(`${currentMonth.slice(0, 4)}-01`);
    } else if (monthsBack === 'ALL') {
      const oldest = resumenes
        .map((r) => r.periodo)
        .filter((p) => /^\d{4}-\d{2}$/.test(p))
        .sort()[0];
      setStartMonth(oldest || getOffsetMonth(currentMonth, -11));
    } else {
      setStartMonth(getOffsetMonth(currentMonth, -(monthsBack - 1)));
    }
  };

  const handleExportExcel = async () => {
    const rows = filteredResumenes.map((r) => ({
      Periodo: r.periodo,
      Socios: r.totalSocios,
      Usuarios: r.totalUsuarios,
      Consumo_kWh: r.totalKwh,
      Facturado_S: r.facturadoMes ?? 0,
      Ingresos_S: r.totalRecaudado,
      Egresos_S: r.totalEgresos,
      Saldo_Neto_S: Number((r.totalRecaudado - r.totalEgresos).toFixed(2)),
      Morosidad_Pendiente_S: r.morosidadPendiente ?? 0,
    }));

    await exportRowsToExcel(
      rows,
      'Reporte_Consolidado',
      `Reporte_PACCHA_${startMonth}_a_${endMonth}.xlsx`
    );

    if (user && userRole) {
      await appendAuditLog({
        uid: user.uid,
        rol: userRole,
        usuarioEmail: user.email || undefined,
        accion: 'REPORTE',
        modulo: 'REPORTES',
        documentoAfectado: `reportes/excel_${startMonth}_${endMonth}`,
        valoresAntes: null,
        valoresDespues: { formato: 'XLSX', periodos: rows.length },
      });
    }
    toast.success('Reporte consolidado exportado a Excel.');
  };

  const handleExportPdf = async () => {
    await exportTableToPdf({
      title: `Reporte Consolidado (${startMonth} a ${endMonth})`,
      subtitle: `Índice de morosidad: ${metrics.morosidadIndexPct}% · Emitido ${getLimaDateString()}`,
      headers: ['Período', 'Socios', 'Usuarios', 'kWh', 'Ingresos', 'Egresos', 'Saldo Neto'],
      rows: filteredResumenes.map((r) => [
        r.periodo,
        r.totalSocios,
        r.totalUsuarios,
        `${Number(r.totalKwh).toFixed(2)} kWh`,
        formatCurrency(r.totalRecaudado),
        formatCurrency(r.totalEgresos),
        formatCurrency(r.totalRecaudado - r.totalEgresos),
      ]),
      filename: `Reporte_PACCHA_${startMonth}_a_${endMonth}.pdf`,
      landscape: true,
    });

    if (user && userRole) {
      await appendAuditLog({
        uid: user.uid,
        rol: userRole,
        usuarioEmail: user.email || undefined,
        accion: 'REPORTE',
        modulo: 'REPORTES',
        documentoAfectado: `reportes/pdf_${startMonth}_${endMonth}`,
        valoresAntes: null,
        valoresDespues: { formato: 'PDF', periodos: filteredResumenes.length },
      });
    }
    toast.success('Reporte consolidado exportado a PDF.');
  };

  if (loading) {
    return (
      <LoadingState
        title="Cargando Reportes"
        description="Consolidando resúmenes mensuales, categorías e índices de morosidad..."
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
            <PieChartIcon className="w-6 h-6 text-[#3B82F6]" />
            <span>Reportes Consolidados e Indicadores</span>
          </h2>
          <p className="text-sm text-slate-400 mt-1">
            Análisis por rango de fechas, índice de morosidad, distribución por categoría y exportación institucional.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void handleExportExcel()}
            className="gap-1.5"
          >
            <Download className="w-4 h-4 text-emerald-400" />
            <span>Excel</span>
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void handleExportPdf()}
            className="gap-1.5"
          >
            <FileText className="w-4 h-4 text-blue-400" />
            <span>PDF</span>
          </Button>
        </div>
      </div>

      {/* Date Range Filters */}
      <Card>
        <CardContent className="p-4 flex flex-col md:flex-row md:items-end justify-between gap-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-slate-400 mb-1">Desde período</label>
              <input
                type="month"
                value={startMonth}
                onChange={(e) => setStartMonth(e.target.value)}
                className="px-3 py-2 bg-[#0B0E14] border border-slate-700 rounded-lg text-sm font-mono text-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-400 mb-1">Hasta período</label>
              <input
                type="month"
                value={endMonth}
                onChange={(e) => setEndMonth(e.target.value)}
                className="px-3 py-2 bg-[#0B0E14] border border-slate-700 rounded-lg text-sm font-mono text-slate-100"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" size="sm" variant="outline" onClick={() => applyPreset(3)}>
              3 meses
            </Button>
            <Button type="button" size="sm" variant="outline" onClick={() => applyPreset(6)}>
              6 meses
            </Button>
            <Button type="button" size="sm" variant="outline" onClick={() => applyPreset('YEAR')}>
              Año {currentMonth.slice(0, 4)}
            </Button>
            <Button type="button" size="sm" variant="outline" onClick={() => applyPreset('ALL')}>
              Histórico completo
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Summary KPIs + Morosity Index */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-slate-400">Ingresos del Rango</p>
            <p className="text-xl font-bold font-mono text-emerald-400 mt-1 tabular-nums">
              {formatCurrency(metrics.totalIngresos)}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-slate-400">Egresos del Rango</p>
            <p className="text-xl font-bold font-mono text-red-400 mt-1 tabular-nums">
              {formatCurrency(metrics.totalEgresos)}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-slate-400">Resultado Neto</p>
            <p
              className={`text-xl font-bold font-mono mt-1 tabular-nums ${
                metrics.saldoNeto >= 0 ? 'text-emerald-400' : 'text-red-400'
              }`}
            >
              {formatCurrency(metrics.saldoNeto)}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-slate-400">Energía Consumida</p>
            <p className="text-xl font-bold font-mono text-blue-400 mt-1 tabular-nums">
              {metrics.totalKwh.toFixed(1)} kWh
            </p>
          </CardContent>
        </Card>
        <Card className="border-amber-500/30">
          <CardContent className="p-4">
            <div className="flex items-center justify-between">
              <p className="text-xs text-slate-400">Índice de Morosidad</p>
              <AlertTriangle className="w-4 h-4 text-amber-400" />
            </div>
            <p className="text-xl font-bold font-mono text-amber-400 mt-1 tabular-nums">
              {metrics.morosidadIndexPct}%
            </p>
            <p className="text-[11px] text-slate-400 font-mono mt-0.5">
              Pendiente: {formatCurrency(metrics.totalPendienteRange)}
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Category Pie Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Card>
          <CardHeader className="py-4">
            <CardTitle>Distribución de Ingresos por Categoría</CardTitle>
            <p className="text-xs text-slate-400 mt-0.5">
              Consumo eléctrico, ventas de nuevos servicios, reconexiones, multas y aportes
            </p>
          </CardHeader>
          <CardContent className="p-5">
            <Suspense
              fallback={
                <div className="h-64 flex items-center justify-center text-xs text-slate-400">
                  Cargando gráfico...
                </div>
              }
            >
              <LazyCategoryPieChart
                data={incomeCategories}
                variant="income"
                emptyLabel="Sin ingresos por categoría registrados en este rango."
              />
            </Suspense>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="py-4">
            <CardTitle>Distribución de Egresos por Categoría</CardTitle>
            <p className="text-xs text-slate-400 mt-0.5">
              Sueldos, mantenimiento, materiales, equipos y gastos administrativos
            </p>
          </CardHeader>
          <CardContent className="p-5">
            <Suspense
              fallback={
                <div className="h-64 flex items-center justify-center text-xs text-slate-400">
                  Cargando gráfico...
                </div>
              }
            >
              <LazyCategoryPieChart
                data={expenseCategories}
                variant="expense"
                emptyLabel="Sin egresos por categoría registrados en este rango."
              />
            </Suspense>
          </CardContent>
        </Card>
      </div>

      {/* Consolidated Monthly Chart */}
      {consolidatedRows.length > 0 && (
        <Card>
          <CardHeader className="py-4">
            <CardTitle className="flex items-center gap-2">
              <TrendingUp className="w-4 h-4 text-[#10B981]" />
              <span>Comparativo Consolidado Mensual</span>
            </CardTitle>
          </CardHeader>
          <CardContent className="p-5">
            <Suspense
              fallback={
                <div className="h-72 flex items-center justify-center text-xs text-slate-400">
                  Cargando gráfico...
                </div>
              }
            >
              <LazyConsolidatedComparisonChart data={consolidatedRows} />
            </Suspense>
          </CardContent>
        </Card>
      )}

      {/* Consolidated Table */}
      <Card>
        <CardHeader className="py-4 flex flex-row items-center justify-between">
          <div>
            <CardTitle>Detalle Consolidado por Período ({filteredResumenes.length})</CardTitle>
            {!isVocal && pendingConsumptions.length > 0 && (
              <p className="text-xs text-slate-400 mt-0.5">
                Recibos pendientes globales: {pendingConsumptions.length} · Multas pendientes:{' '}
                {pendingFines.length} ({formatCurrency(metrics.totalFinesPending)})
              </p>
            )}
          </div>
          {isVocal && <Badge variant="info">Acceso Consolidado Vocal</Badge>}
        </CardHeader>
        <CardContent className="p-0">
          {filteredResumenes.length === 0 ? (
            <div className="p-6">
              <EmptyState
                title="Sin resúmenes en el rango seleccionado"
                description="Amplíe el rango de fechas o registre operaciones en Finanzas y Consumo para generar resúmenes mensuales."
              />
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-800 bg-slate-900/60 text-[11px] uppercase text-slate-400">
                    <th className="py-3 px-4">Período</th>
                    <th className="py-3 px-4 text-right">Socios / Usuarios</th>
                    <th className="py-3 px-4 text-right">Consumo kWh</th>
                    <th className="py-3 px-4 text-right">Facturado</th>
                    <th className="py-3 px-4 text-right">Ingresos</th>
                    <th className="py-3 px-4 text-right">Egresos</th>
                    <th className="py-3 px-4 text-right">Saldo Neto</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70 text-xs">
                  {filteredResumenes.map((r) => {
                    const saldo = Number((r.totalRecaudado - r.totalEgresos).toFixed(2));
                    return (
                      <tr key={r.id} className="hover:bg-slate-800/30">
                        <td className="py-3 px-4 font-mono font-semibold text-slate-200">
                          {formatLimaMonthLabel(r.periodo)} ({r.periodo})
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-300">
                          {r.totalSocios} / {r.totalUsuarios}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-blue-400">
                          {Number(r.totalKwh).toFixed(2)} kWh
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-300">
                          {r.facturadoMes !== undefined ? formatCurrency(r.facturadoMes) : '—'}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-emerald-400 font-semibold">
                          {formatCurrency(r.totalRecaudado)}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-red-400">
                          {formatCurrency(r.totalEgresos)}
                        </td>
                        <td
                          className={`py-3 px-4 text-right font-mono tabular-nums font-bold ${
                            saldo >= 0 ? 'text-emerald-400' : 'text-red-400'
                          }`}
                        >
                          {formatCurrency(saldo)}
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
    </div>
  );
}
