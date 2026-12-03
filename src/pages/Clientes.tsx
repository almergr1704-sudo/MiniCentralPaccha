import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { QueryDocumentSnapshot, DocumentData } from 'firebase/firestore';
import {
  AlertTriangle,
  ArrowRightLeft,
  Award,
  ChevronLeft,
  ChevronRight,
  Download,
  Edit3,
  Eye,
  EyeOff,
  FileSpreadsheet,
  FileText,
  Gauge,
  History,
  Plus,
  Power,
  Search,
  Users,
} from 'lucide-react';
import { toast } from 'react-hot-toast';
import { useAuth } from '../contexts/AuthContext';
import { isReadOnlyRole } from '../config/permissions';
import {
  Badge,
  Button,
  Card,
  CardContent,
  EmptyState,
  ErrorState,
  LoadingState,
  useConfirm,
} from '../components/ui';
import { NuevaVentaModal } from '../components/NuevaVentaModal';
import {
  ClientEditModal,
  ClientsExcelImportModal,
  MeterReplaceModal,
  SupplyHistoryModal,
  TransferSupplyModal,
} from '../components/clients/ClientModals';
import {
  ClientRecord,
  convertSupplyToSocio,
  fetchClientsCursorPage,
  formatStructuredAddress,
  getClientDisplayName,
  MedidorRecord,
  reactivateCutSupply,
  subscribeAllClients,
  subscribeMedidores,
  subscribeSuppliesInfo,
  SupplyInfoRecord,
} from '../services/clientsService';
import { appendAuditLog } from '../services/auditService';
import { DEFAULT_GLOBAL_SETTINGS, subscribeGlobalSettings } from '../services/settingsService';
import { exportRowsToExcel, exportTableToPdf, maskDocumentNumber } from '../lib/exportUtils';
import { formatCurrency, normalizeSearchText } from '../lib/utils';
import { GlobalSettings } from '../schemas';

const PAGE_SIZE = 25;

interface DirectoryRow {
  key: string;
  client: ClientRecord;
  supply: SupplyInfoRecord | null;
  meter: MedidorRecord | null;
  duplicateReasons: string[];
}

export default function Clientes() {
  const { user, userRole } = useAuth();
  const { confirm } = useConfirm();
  const [searchParams, setSearchParams] = useSearchParams();
  const readOnly = isReadOnlyRole(userRole);

  // Real-time reference collections + cursor page
  const [allClients, setAllClients] = useState<ClientRecord[]>([]);
  const [cursorPageClients, setCursorPageClients] = useState<ClientRecord[]>([]);
  const [cursorStack, setCursorStack] = useState<(QueryDocumentSnapshot<DocumentData> | null)[]>([null]);
  const [pageIndex, setPageIndex] = useState(0);
  const [lastDoc, setLastDoc] = useState<QueryDocumentSnapshot<DocumentData> | null>(null);
  const [hasMoreCursor, setHasMoreCursor] = useState(false);

  const [supplies, setSupplies] = useState<SupplyInfoRecord[]>([]);
  const [medidores, setMedidores] = useState<MedidorRecord[]>([]);
  const [settings, setSettings] = useState<GlobalSettings>(DEFAULT_GLOBAL_SETTINGS);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Filters
  const [searchTerm, setSearchTerm] = useState('');
  const [filterTipoPersona, setFilterTipoPersona] = useState<'TODOS' | 'PERSONA' | 'EMPRESA'>('TODOS');
  const [filterTipoServicio, setFilterTipoServicio] = useState<'TODOS' | 'SOCIO' | 'USUARIO'>('TODOS');
  const [filterFase, setFilterFase] = useState<'TODOS' | 'MONOFASICO' | 'TRIFASICO'>('TODOS');
  const [filterEstado, setFilterEstado] = useState<'TODOS' | 'ACTIVO' | 'PRE_CORTE' | 'CORTADO' | 'INACTIVO'>('TODOS');
  const [onlyDuplicates, setOnlyDuplicates] = useState(false);

  // Masked DNI reveal map
  const [revealedClientIds, setRevealedClientIds] = useState<Record<string, boolean>>({});

  // Modals
  const [nuevaVentaOpen, setNuevaVentaOpen] = useState(false);
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [editingRow, setEditingRow] = useState<DirectoryRow | null>(null);
  const [transferRow, setTransferRow] = useState<DirectoryRow | null>(null);
  const [meterRow, setMeterRow] = useState<DirectoryRow | null>(null);
  const [historyRow, setHistoryRow] = useState<DirectoryRow | null>(null);

  // Filtered pagination index when combined filters are active
  const [filteredPage, setFilteredPage] = useState(1);

  useEffect(() => {
    if (searchParams.get('nuevaVenta') === 'true' && !readOnly) {
      setNuevaVentaOpen(true);
    }
  }, [searchParams, readOnly]);

  const loadCursorPage = useCallback(
    async (cursor: QueryDocumentSnapshot<DocumentData> | null, targetPageIndex: number) => {
      try {
        const res = await fetchClientsCursorPage({ pageSize: PAGE_SIZE, cursor });
        setCursorPageClients(res.items);
        setLastDoc(res.lastDoc);
        setHasMoreCursor(res.hasMore);
        setPageIndex(targetPageIndex);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Error al paginar clientes.');
      }
    },
    []
  );

  useEffect(() => {
    setLoading(true);
    setError(null);

    const unsubClients = subscribeAllClients(
      (list) => {
        setAllClients(list);
        setLoading(false);
      },
      (err) => {
        setError(err.message);
        setLoading(false);
      }
    );

    const unsubSupplies = subscribeSuppliesInfo(
      (list) => setSupplies(list),
      (err) => setError(err.message)
    );

    const unsubMedidores = subscribeMedidores(
      (list) => setMedidores(list),
      (err) => setError(err.message)
    );

    const unsubSettings = subscribeGlobalSettings((s) => setSettings(s));

    void loadCursorPage(null, 0);

    return () => {
      unsubClients();
      unsubSupplies();
      unsubMedidores();
      unsubSettings();
    };
  }, [loadCursorPage]);

  const hasActiveFilters = Boolean(
    searchTerm.trim() ||
      filterTipoPersona !== 'TODOS' ||
      filterTipoServicio !== 'TODOS' ||
      filterFase !== 'TODOS' ||
      filterEstado !== 'TODOS' ||
      onlyDuplicates
  );

  useEffect(() => {
    setFilteredPage(1);
  }, [
    searchTerm,
    filterTipoPersona,
    filterTipoServicio,
    filterFase,
    filterEstado,
    onlyDuplicates,
  ]);

  // Duplicate detection maps across entire dataset
  const duplicateAnalysis = useMemo(() => {
    const dniCounts = new Map<string, number>();
    for (const c of allClients) {
      const key = c.dniRuc.trim();
      dniCounts.set(key, (dniCounts.get(key) ?? 0) + 1);
    }

    const meterIdCounts = new Map<string, number>();
    for (const s of supplies) {
      if (s.medidorActualId) {
        meterIdCounts.set(s.medidorActualId, (meterIdCounts.get(s.medidorActualId) ?? 0) + 1);
      }
    }

    const meterNumCounts = new Map<string, number>();
    for (const m of medidores) {
      const key = m.numero.trim().toUpperCase();
      meterNumCounts.set(key, (meterNumCounts.get(key) ?? 0) + 1);
    }

    return { dniCounts, meterIdCounts, meterNumCounts };
  }, [allClients, supplies, medidores]);

  const meterById = useMemo(() => {
    const map = new Map<string, MedidorRecord>();
    for (const m of medidores) {
      map.set(m.id, m);
    }
    return map;
  }, [medidores]);

  const suppliesByClientId = useMemo(() => {
    const map = new Map<string, SupplyInfoRecord[]>();
    for (const s of supplies) {
      const list = map.get(s.titularActualId) ?? [];
      list.push(s);
      map.set(s.titularActualId, list);
    }
    return map;
  }, [supplies]);

  const buildDirectoryRows = useCallback(
    (sourceClients: ClientRecord[]): DirectoryRow[] => {
      const rows: DirectoryRow[] = [];
      for (const client of sourceClients) {
        const clientSupplies = suppliesByClientId.get(client.id) ?? [];
        const dniDup = (duplicateAnalysis.dniCounts.get(client.dniRuc.trim()) ?? 0) > 1;

        if (clientSupplies.length === 0) {
          const duplicateReasons: string[] = [];
          if (dniDup) duplicateReasons.push(`DNI/RUC duplicado (${client.dniRuc})`);
          rows.push({
            key: client.id,
            client,
            supply: null,
            meter: null,
            duplicateReasons,
          });
        } else {
          for (const supply of clientSupplies) {
            const meter = supply.medidorActualId
              ? meterById.get(supply.medidorActualId) ?? null
              : null;
            const duplicateReasons: string[] = [];
            if (dniDup) duplicateReasons.push(`DNI/RUC duplicado (${client.dniRuc})`);
            if (
              supply.medidorActualId &&
              (duplicateAnalysis.meterIdCounts.get(supply.medidorActualId) ?? 0) > 1
            ) {
              duplicateReasons.push('Medidor asignado a múltiples suministros');
            }
            if (meter && (duplicateAnalysis.meterNumCounts.get(meter.numero.trim().toUpperCase()) ?? 0) > 1) {
              duplicateReasons.push(`N° Medidor duplicado (${meter.numero})`);
            }
            rows.push({
              key: `${client.id}_${supply.codigoSuministro}`,
              client,
              supply,
              meter,
              duplicateReasons,
            });
          }
        }
      }
      return rows;
    },
    [suppliesByClientId, duplicateAnalysis, meterById]
  );

  // Full rows for filter/duplicate count & export
  const allRows = useMemo(() => buildDirectoryRows(allClients), [buildDirectoryRows, allClients]);
  const totalDuplicatesCount = useMemo(
    () => allRows.filter((r) => r.duplicateReasons.length > 0).length,
    [allRows]
  );

  useEffect(() => {
    const asignarCode = searchParams.get('asignarMedidor');
    if (!asignarCode || readOnly || loading) return;
    const match = allRows.find(
      (r) => r.supply?.codigoSuministro.toUpperCase() === asignarCode.trim().toUpperCase()
    );
    if (match) {
      setMeterRow(match);
      const next = new URLSearchParams(searchParams);
      next.delete('asignarMedidor');
      setSearchParams(next, { replace: true });
    }
  }, [searchParams, readOnly, loading, allRows, setSearchParams]);

  const filteredRows = useMemo(() => {
    const q = normalizeSearchText(searchTerm);
    return allRows.filter((row) => {
      if (filterTipoPersona !== 'TODOS' && row.client.tipoPersona !== filterTipoPersona) return false;
      const effectiveTipo = row.supply ? (row.supply.isSocio ? 'SOCIO' : 'USUARIO') : row.client.tipo;
      if (filterTipoServicio !== 'TODOS' && effectiveTipo !== filterTipoServicio) return false;
      if (filterFase !== 'TODOS' && row.supply?.faseSuministro !== filterFase) return false;
      const effectiveEstado = row.supply?.estado || row.client.estado;
      if (filterEstado !== 'TODOS' && effectiveEstado !== filterEstado) return false;
      if (onlyDuplicates && row.duplicateReasons.length === 0) return false;

      if (q) {
        const haystack = normalizeSearchText(
          [
            getClientDisplayName(row.client),
            row.client.dniRuc,
            row.supply?.codigoSuministro || '',
            row.meter?.numero || '',
            row.supply?.direccionPropia?.sector || row.client.direccion?.sector || '',
          ].join(' ')
        );
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }, [
    allRows,
    searchTerm,
    filterTipoPersona,
    filterTipoServicio,
    filterFase,
    filterEstado,
    onlyDuplicates,
  ]);

  // Displayed rows: true Firestore cursor page when unfiltered; 25-row pages when filters active
  const cursorRows = useMemo(
    () => buildDirectoryRows(cursorPageClients),
    [buildDirectoryRows, cursorPageClients]
  );

  const displayedRows = useMemo(() => {
    if (!hasActiveFilters) return cursorRows;
    const start = (filteredPage - 1) * PAGE_SIZE;
    return filteredRows.slice(start, start + PAGE_SIZE);
  }, [hasActiveFilters, cursorRows, filteredRows, filteredPage]);

  const totalFilteredPages = Math.max(1, Math.ceil(filteredRows.length / PAGE_SIZE));

  const handleNextCursorPage = () => {
    if (!hasMoreCursor || !lastDoc) return;
    const nextStack = [...cursorStack.slice(0, pageIndex + 1), lastDoc];
    setCursorStack(nextStack);
    void loadCursorPage(lastDoc, pageIndex + 1);
  };

  const handlePrevCursorPage = () => {
    if (pageIndex === 0) return;
    const prevIdx = pageIndex - 1;
    void loadCursorPage(cursorStack[prevIdx] ?? null, prevIdx);
  };

  const handleRevealDni = async (client: ClientRecord) => {
    const currentlyRevealed = Boolean(revealedClientIds[client.id]);
    setRevealedClientIds((prev) => ({ ...prev, [client.id]: !currentlyRevealed }));

    if (!currentlyRevealed && user && userRole) {
      await appendAuditLog({
        uid: user.uid,
        rol: userRole,
        usuarioEmail: user.email || undefined,
        accion: 'VER_DATO_SENSIBLE',
        modulo: 'CLIENTES',
        documentoAfectado: `clients/${client.id}`,
        valoresAntes: null,
        valoresDespues: {
          campo: 'dniRuc',
          titular: getClientDisplayName(client),
        },
      });
    }
  };

  const handleReactivate = async (row: DirectoryRow) => {
    if (!user || !userRole || !row.supply) return;
    const ok = await confirm({
      title: 'Reactivar Servicio Cortado',
      type: 'warning',
      confirmLabel: 'Verificar Deuda y Reactivar',
      message: `Se verificará que el suministro ${row.supply.codigoSuministro} tenga deuda cero (consumos y multas) y se cobrará ${formatCurrency(settings.costoReconexion)} por reconexión en efectivo.`,
    });
    if (!ok) return;

    try {
      const res = await reactivateCutSupply({
        codigoSuministro: row.supply.codigoSuministro,
        clientId: row.client.id,
        costoReconexion: settings.costoReconexion,
        metodoPago: 'EFECTIVO',
        actor: { uid: user.uid, role: userRole, email: user.email || undefined },
      });
      toast.success(
        `Suministro ${row.supply.codigoSuministro} reactivado${res.comprobante ? ` (${res.comprobante})` : ''}.`
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'No se pudo reactivar el suministro.');
    }
  };

  const handleConvertToSocio = async (row: DirectoryRow) => {
    if (!user || !userRole || !row.supply) return;
    const ok = await confirm({
      title: 'Convertir Suministro a Socio',
      message: `¿Confirmas convertir el suministro ${row.supply.codigoSuministro} (${getClientDisplayName(row.client)}) a categoría SOCIO?`,
      confirmLabel: 'Convertir a Socio',
    });
    if (!ok) return;

    try {
      await convertSupplyToSocio({
        codigoSuministro: row.supply.codigoSuministro,
        clientId: row.client.id,
        actor: { uid: user.uid, role: userRole, email: user.email || undefined },
      });
      toast.success(`Suministro ${row.supply.codigoSuministro} actualizado a SOCIO.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'No se pudo convertir a Socio.');
    }
  };

  const getClientNamesParts = (client: ClientRecord) => {
    if (client.tipoPersona === 'EMPRESA') {
      return {
        nombres: '',
        apellidoPaterno: '',
        apellidoMaterno: '',
        razonSocial: client.razonSocial || '',
      };
    }
    const nombres = client.nombres || '';
    let paterno = client.apellidoPaterno || '';
    let materno = client.apellidoMaterno || '';
    if (!paterno && !materno && client.apellidos) {
      const parts = client.apellidos.trim().split(/\s+/);
      paterno = parts[0] || '';
      materno = parts.slice(1).join(' ') || '';
    }
    return {
      nombres,
      apellidoPaterno: paterno,
      apellidoMaterno: materno,
      razonSocial: '',
    };
  };

  const handleExportExcel = () => {
    const rowsToExport = (hasActiveFilters ? filteredRows : allRows).map((r) => {
      const parts = getClientNamesParts(r.client);
      return {
        CodigoSuministro: r.supply?.codigoSuministro || 'Sin suministro',
        TipoPersona: r.client.tipoPersona,
        Nombres: parts.nombres,
        ApellidoPaterno: parts.apellidoPaterno,
        ApellidoMaterno: parts.apellidoMaterno,
        RazonSocial: parts.razonSocial,
        TitularCompleto: getClientDisplayName(r.client),
        DNI_RUC: r.client.dniRuc,
        Telefono: r.client.telefono,
        Categoria: r.supply ? (r.supply.isSocio ? 'SOCIO' : 'USUARIO') : r.client.tipo,
        Fase: r.supply?.faseSuministro || '—',
        Medidor: r.meter?.numero || '—',
        Estado: r.supply?.estado || r.client.estado,
        Direccion: formatStructuredAddress(r.supply?.direccionPropia || r.client.direccion),
      };
    });
    exportRowsToExcel(rowsToExport, 'Clientes_Suministros', 'Padron_Clientes_PACCHA.xlsx');
    toast.success('Excel exportado con protección contra inyección de fórmulas.');
  };

  const handleExportPdf = () => {
    const source = hasActiveFilters ? filteredRows : allRows;
    exportTableToPdf({
      title: 'Padrón de Clientes y Suministros',
      subtitle: `${source.length} registros`,
      headers: [
        'Suministro',
        'Nombres / Razón Social',
        'Ap. Paterno',
        'Ap. Materno',
        'DNI/RUC',
        'Categoría',
        'Fase',
        'Medidor',
        'Estado',
      ],
      rows: source.map((r) => {
        const parts = getClientNamesParts(r.client);
        return [
          r.supply?.codigoSuministro || '—',
          r.client.tipoPersona === 'EMPRESA' ? parts.razonSocial : parts.nombres,
          parts.apellidoPaterno || '—',
          parts.apellidoMaterno || '—',
          maskDocumentNumber(r.client.dniRuc),
          r.supply ? (r.supply.isSocio ? 'SOCIO' : 'USUARIO') : r.client.tipo,
          r.supply?.faseSuministro || '—',
          r.meter?.numero || '—',
          r.supply?.estado || r.client.estado,
        ];
      }),
      filename: 'Padron_Clientes_PACCHA.pdf',
      landscape: true,
    });
    toast.success('Reporte PDF descargado.');
  };

  const handleCloseNuevaVenta = () => {
    setNuevaVentaOpen(false);
    if (searchParams.get('nuevaVenta')) {
      const next = new URLSearchParams(searchParams);
      next.delete('nuevaVenta');
      setSearchParams(next, { replace: true });
    }
  };

  if (loading) {
    return (
      <LoadingState
        title="Cargando padrón de clientes y suministros"
        description="Consultando clientes, suppliesInfo y medidores..."
      />
    );
  }

  if (error) {
    return <ErrorState title="Error al cargar clientes" description={error} onRetry={() => window.location.reload()} />;
  }

  return (
    <div className="space-y-6">
      {/* Header & Primary Action */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold text-slate-100 flex items-center gap-2.5">
            <Users className="w-6 h-6 text-[#3B82F6]" />
            <span>Gestión de Clientes y Suministros</span>
          </h2>
          <p className="text-sm text-slate-400 mt-1">
            Padrón de socios y usuarios ({allClients.length} clientes · {supplies.length} suministros)
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <Button type="button" variant="outline" size="sm" onClick={handleExportExcel} className="gap-1.5">
            <Download className="w-4 h-4 text-emerald-400" />
            <span>Exportar Excel</span>
          </Button>
          <Button type="button" variant="outline" size="sm" onClick={handleExportPdf} className="gap-1.5">
            <FileText className="w-4 h-4 text-blue-400" />
            <span>Exportar PDF</span>
          </Button>
          {!readOnly && (
            <>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setImportModalOpen(true)}
                className="gap-1.5"
              >
                <FileSpreadsheet className="w-4 h-4 text-amber-400" />
                <span>Importar Excel</span>
              </Button>
              <Button
                type="button"
                variant="success"
                onClick={() => setNuevaVentaOpen(true)}
                className="gap-2"
              >
                <Plus className="w-4 h-4" />
                <span>Nueva Venta</span>
              </Button>
            </>
          )}
        </div>
      </div>

      {/* Duplicate Visual Alert */}
      {totalDuplicatesCount > 0 && (
        <div className="p-4 rounded-xl bg-[#F59E0B]/10 border border-[#F59E0B]/30 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 text-sm text-amber-200">
            <AlertTriangle className="w-5 h-5 text-[#F59E0B] shrink-0" />
            <span>
              Se detectaron <strong>{totalDuplicatesCount}</strong> registro(s) con posibles duplicados
              (DNI/RUC o medidor compartido).
            </span>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setOnlyDuplicates((prev) => !prev)}
          >
            {onlyDuplicates ? 'Ver todos los registros' : 'Filtrar duplicados'}
          </Button>
        </div>
      )}

      {/* Combined Filters */}
      <Card>
        <CardContent className="p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
          <div className="lg:col-span-2 relative">
            <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Buscar por suministro, DNI/RUC, nombre o medidor..."
              className="w-full pl-9 pr-3 py-2 bg-[#0B0E14] border border-slate-700 rounded-lg text-sm text-slate-100 placeholder:text-slate-500"
            />
          </div>

          <select
            value={filterTipoPersona}
            onChange={(e) => setFilterTipoPersona(e.target.value as 'TODOS' | 'PERSONA' | 'EMPRESA')}
            className="px-3 py-2 bg-[#0B0E14] border border-slate-700 rounded-lg text-sm text-slate-100"
          >
            <option value="TODOS">Persona: Todas</option>
            <option value="PERSONA">Persona Natural</option>
            <option value="EMPRESA">Persona Jurídica</option>
          </select>

          <select
            value={filterTipoServicio}
            onChange={(e) => setFilterTipoServicio(e.target.value as 'TODOS' | 'SOCIO' | 'USUARIO')}
            className="px-3 py-2 bg-[#0B0E14] border border-slate-700 rounded-lg text-sm text-slate-100"
          >
            <option value="TODOS">Tipo: Todos</option>
            <option value="SOCIO">Solo Socios</option>
            <option value="USUARIO">Solo Usuarios</option>
          </select>

          <select
            value={filterFase}
            onChange={(e) => setFilterFase(e.target.value as 'TODOS' | 'MONOFASICO' | 'TRIFASICO')}
            className="px-3 py-2 bg-[#0B0E14] border border-slate-700 rounded-lg text-sm text-slate-100"
          >
            <option value="TODOS">Fase: Todas</option>
            <option value="MONOFASICO">Monofásico</option>
            <option value="TRIFASICO">Trifásico</option>
          </select>

          <select
            value={filterEstado}
            onChange={(e) =>
              setFilterEstado(e.target.value as 'TODOS' | 'ACTIVO' | 'PRE_CORTE' | 'CORTADO' | 'INACTIVO')
            }
            className="px-3 py-2 bg-[#0B0E14] border border-slate-700 rounded-lg text-sm text-slate-100"
          >
            <option value="TODOS">Estado: Todos</option>
            <option value="ACTIVO">Activo</option>
            <option value="PRE_CORTE">Pre-Corte</option>
            <option value="CORTADO">Cortado</option>
            <option value="INACTIVO">Inactivo</option>
          </select>
        </CardContent>
      </Card>

      {/* Directory Table */}
      <Card>
        {displayedRows.length === 0 ? (
          <CardContent className="p-8">
            <EmptyState
              title="Sin clientes o suministros coincidentes"
              description={
                hasActiveFilters
                  ? 'Pruebe ajustando los filtros de búsqueda.'
                  : 'Registre la primera venta de servicio usando el botón "Nueva Venta".'
              }
            />
          </CardContent>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="border-b border-slate-800 bg-slate-900/60 text-xs uppercase text-slate-400">
                    <th className="py-3 px-4 font-semibold">Suministro</th>
                    <th className="py-3 px-4 font-semibold">Titular / Razón Social</th>
                    <th className="py-3 px-4 font-semibold">DNI / RUC</th>
                    <th className="py-3 px-4 font-semibold">Tipo / Fase</th>
                    <th className="py-3 px-4 font-semibold">Medidor</th>
                    <th className="py-3 px-4 font-semibold">Estado</th>
                    <th className="py-3 px-4 font-semibold text-right">Acciones</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {displayedRows.map((row) => {
                    const effectiveEstado = row.supply?.estado || row.client.estado;
                    const isSocio = row.supply ? row.supply.isSocio : row.client.tipo === 'SOCIO';
                    const isRevealed = Boolean(revealedClientIds[row.client.id]);

                    return (
                      <tr
                        key={row.key}
                        className={`hover:bg-slate-800/30 transition-colors ${
                          row.duplicateReasons.length > 0 ? 'bg-[#F59E0B]/5' : ''
                        }`}
                      >
                        <td className="py-3 px-4 align-top">
                          <div className="font-mono font-semibold text-blue-400">
                            {row.supply?.codigoSuministro || 'Sin suministro'}
                          </div>
                          <div className="text-[11px] text-slate-500 mt-0.5 max-w-[200px] truncate">
                            {formatStructuredAddress(
                              row.supply?.direccionPropia || row.client.direccion
                            )}
                          </div>
                        </td>

                        <td className="py-3 px-4 align-top">
                          <div className="font-medium text-slate-100">
                            {getClientDisplayName(row.client)}
                          </div>
                          <div className="text-xs text-slate-400 mt-0.5">
                            {row.client.tipoPersona === 'EMPRESA' ? 'Persona Jurídica' : 'Persona Natural'} ·{' '}
                            <span className="font-mono">{row.client.telefono}</span>
                          </div>
                          {row.duplicateReasons.length > 0 && (
                            <div className="mt-1 inline-flex items-center gap-1 text-[11px] text-[#F59E0B] font-medium">
                              <AlertTriangle className="w-3 h-3 shrink-0" />
                              <span>{row.duplicateReasons[0]}</span>
                            </div>
                          )}
                        </td>

                        <td className="py-3 px-4 align-top">
                          <button
                            type="button"
                            onClick={() => void handleRevealDni(row.client)}
                            className="inline-flex items-center gap-1.5 px-2 py-1 rounded bg-slate-900 border border-slate-700 hover:border-slate-500 font-mono text-xs text-slate-200"
                            title={
                              isRevealed
                                ? 'Ocultar documento'
                                : 'Mostrar documento (se registra en auditoría)'
                            }
                          >
                            <span>
                              {isRevealed
                                ? row.client.dniRuc
                                : maskDocumentNumber(row.client.dniRuc)}
                            </span>
                            {isRevealed ? (
                              <EyeOff className="w-3.5 h-3.5 text-slate-400" />
                            ) : (
                              <Eye className="w-3.5 h-3.5 text-blue-400" />
                            )}
                          </button>
                        </td>

                        <td className="py-3 px-4 align-top">
                          <div className="flex flex-wrap gap-1.5">
                            <Badge variant={isSocio ? 'success' : 'info'}>
                              {isSocio ? 'SOCIO' : 'USUARIO'}
                            </Badge>
                            {row.supply && (
                              <Badge
                                variant={
                                  row.supply.faseSuministro === 'TRIFASICO' ? 'warning' : 'default'
                                }
                              >
                                {row.supply.faseSuministro}
                              </Badge>
                            )}
                          </div>
                        </td>

                        <td className="py-3 px-4 align-top font-mono text-xs text-slate-300">
                          {row.meter ? (
                            <div>
                              <p className="font-semibold text-slate-200">{row.meter.numero}</p>
                              <p className="text-[11px] text-slate-500">{row.meter.marca}</p>
                            </div>
                          ) : (
                            <span className="text-amber-400">Sin medidor asignado</span>
                          )}
                        </td>

                        <td className="py-3 px-4 align-top">
                          <Badge
                            variant={
                              effectiveEstado === 'ACTIVO'
                                ? 'success'
                                : effectiveEstado === 'PRE_CORTE'
                                  ? 'warning'
                                  : effectiveEstado === 'CORTADO'
                                    ? 'danger'
                                    : 'default'
                            }
                          >
                            {effectiveEstado === 'PRE_CORTE' ? 'PRE-CORTE' : effectiveEstado}
                          </Badge>
                        </td>

                        <td className="py-3 px-4 align-top text-right">
                          <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                            {row.supply && (
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                title="Historial de titulares y medidor"
                                onClick={() => setHistoryRow(row)}
                              >
                                <History className="w-4 h-4" />
                              </Button>
                            )}

                            {!readOnly && (
                              <>
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="sm"
                                  title="Editar cliente / suministro"
                                  onClick={() => setEditingRow(row)}
                                >
                                  <Edit3 className="w-4 h-4 text-blue-400" />
                                </Button>

                                {row.supply && effectiveEstado === 'CORTADO' && (
                                  <Button
                                    type="button"
                                    variant="ghost"
                                    size="sm"
                                    title="Reactivar servicio cortado (requiere deuda cero)"
                                    onClick={() => void handleReactivate(row)}
                                  >
                                    <Power className="w-4 h-4 text-emerald-400" />
                                  </Button>
                                )}

                                {row.supply && !isSocio && (
                                  <Button
                                    type="button"
                                    variant="ghost"
                                    size="sm"
                                    title="Convertir a Socio"
                                    onClick={() => void handleConvertToSocio(row)}
                                  >
                                    <Award className="w-4 h-4 text-emerald-400" />
                                  </Button>
                                )}

                                {row.supply && (
                                  <>
                                    <Button
                                      type="button"
                                      variant="ghost"
                                      size="sm"
                                      title={
                                        row.meter || row.supply.medidorActualId
                                          ? 'Cambiar Medidor'
                                          : 'Asignar medidor'
                                      }
                                      onClick={() => setMeterRow(row)}
                                    >
                                      <Gauge className="w-4 h-4 text-amber-400" />
                                    </Button>

                                    <Button
                                      type="button"
                                      variant="ghost"
                                      size="sm"
                                      title="Transferir titularidad del suministro"
                                      onClick={() => setTransferRow(row)}
                                    >
                                      <ArrowRightLeft className="w-4 h-4 text-purple-400" />
                                    </Button>
                                  </>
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

            {/* Cursor / Filtered Pagination Footer (25 per page) */}
            <div className="px-4 py-3 border-t border-slate-800 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-400">
              {hasActiveFilters ? (
                <>
                  <span>
                    Mostrando{' '}
                    <strong className="text-slate-200">
                      {(filteredPage - 1) * PAGE_SIZE + 1}
                    </strong>{' '}
                    a{' '}
                    <strong className="text-slate-200">
                      {Math.min(filteredPage * PAGE_SIZE, filteredRows.length)}
                    </strong>{' '}
                    de <strong className="text-slate-200">{filteredRows.length}</strong> resultados
                    (25 por página)
                  </span>
                  <div className="flex items-center gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={filteredPage <= 1}
                      onClick={() => setFilteredPage((p) => Math.max(1, p - 1))}
                    >
                      <ChevronLeft className="w-4 h-4" />
                      <span>Anterior</span>
                    </Button>
                    <span className="px-2 font-mono text-slate-200">
                      Página {filteredPage} de {totalFilteredPages}
                    </span>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={filteredPage >= totalFilteredPages}
                      onClick={() => setFilteredPage((p) => Math.min(totalFilteredPages, p + 1))}
                    >
                      <span>Siguiente</span>
                      <ChevronRight className="w-4 h-4" />
                    </Button>
                  </div>
                </>
              ) : (
                <>
                  <span>
                    Paginación por cursores Firestore · Página{' '}
                    <strong className="text-slate-200">{pageIndex + 1}</strong> · {PAGE_SIZE}{' '}
                    clientes por página
                  </span>
                  <div className="flex items-center gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={pageIndex === 0}
                      onClick={handlePrevCursorPage}
                    >
                      <ChevronLeft className="w-4 h-4" />
                      <span>Anterior</span>
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={!hasMoreCursor}
                      onClick={handleNextCursorPage}
                    >
                      <span>Siguiente</span>
                      <ChevronRight className="w-4 h-4" />
                    </Button>
                  </div>
                </>
              )}
            </div>
          </>
        )}
      </Card>

      {/* Modals */}
      <NuevaVentaModal
        isOpen={nuevaVentaOpen}
        onClose={handleCloseNuevaVenta}
        clients={allClients}
        supplies={supplies}
        settings={settings}
        onSuccess={() => void loadCursorPage(null, 0)}
      />

      <ClientEditModal
        isOpen={Boolean(editingRow)}
        onClose={() => setEditingRow(null)}
        client={editingRow?.client ?? null}
        supply={editingRow?.supply ?? null}
      />

      <TransferSupplyModal
        isOpen={Boolean(transferRow)}
        onClose={() => setTransferRow(null)}
        supply={transferRow?.supply ?? null}
        currentClient={transferRow?.client ?? null}
        allClients={allClients}
      />

      <MeterReplaceModal
        isOpen={Boolean(meterRow)}
        onClose={() => setMeterRow(null)}
        supply={meterRow?.supply ?? null}
        currentMeter={meterRow?.meter ?? null}
      />

      <SupplyHistoryModal
        isOpen={Boolean(historyRow)}
        onClose={() => setHistoryRow(null)}
        supply={historyRow?.supply ?? null}
        currentMeter={historyRow?.meter ?? null}
      />

      <ClientsExcelImportModal
        isOpen={importModalOpen}
        onClose={() => setImportModalOpen(false)}
        existingClients={allClients}
        existingSupplies={supplies}
        existingMeters={medidores}
      />
    </div>
  );
}
