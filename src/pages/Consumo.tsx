import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  Ban,
  Camera,
  CheckCircle2,
  CreditCard,
  Download,
  Edit3,
  FileSpreadsheet,
  FileText,
  Gauge,
  Image as ImageIcon,
  MessageCircle,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Trash2,
  UploadCloud,
  WifiOff,
  Zap,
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
import {
  AnnulConsumptionModal,
  CollectPaymentModal,
  ConsumptionsExcelImportModal,
  EditConsumptionModal,
  EvidencePreviewModal,
} from '../components/consumo/ConsumoModals';
import { useFirestoreSyncStatus } from '../hooks/useFirestoreSyncStatus';
import {
  calculateKwhConsumption,
  calculateMonthlyConsumptionBilling,
  ROLLOVER_MISSING_MAX_ERROR,
} from '../lib/billing';
import { exportRowsToExcel, exportTableToPdf } from '../lib/exportUtils';
import { compressEvidenceImage } from '../lib/imageCompression';
import { removePendingReading } from '../lib/offlineQueue';
import { generateConsumptionReceiptPDF } from '../lib/receipts';
import { buildReceiptNoticeMessage, buildWhatsAppUrl } from '../lib/whatsapp';
import { formatLimaMonthLabel, getLimaMonthString } from '../lib/timezone';
import { formatCurrency, normalizeSearchText } from '../lib/utils';
import {
  ClientRecord,
  getClientDisplayName,
  MedidorRecord,
  subscribeAllClients,
  subscribeMedidores,
  subscribeSuppliesInfo,
  SupplyInfoRecord,
} from '../services/clientsService';
import {
  ConsumptionRecord,
  getLatestSupplyReading,
  hasSubsequentReading,
  registerReadingSmart,
  subscribeConsumptions,
  syncPendingOfflineReadings,
} from '../services/consumptionsService';
import {
  CommitteeRecord,
  DEFAULT_GLOBAL_SETTINGS,
  subscribeCommittees,
  subscribeGlobalSettings,
} from '../services/settingsService';
import { GlobalSettings } from '../schemas';

const PAGE_SIZE = 25;

export default function Consumo() {
  const { user, userRole } = useAuth();
  const { confirm } = useConfirm();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const readOnly = isReadOnlyRole(userRole);
  const canCreateOrEditReading = userRole === 'ADMIN' || userRole === 'OPERATOR';
  const canCollectOrAnnul = userRole === 'ADMIN' || userRole === 'TESORERO';

  const initialTabParam = searchParams.get('tab');
  const [activeTab, setActiveTab] = useState<'lecturas' | 'cobranza'>(
    initialTabParam === 'cobranza' || initialTabParam === 'recibos' ? 'cobranza' : 'lecturas'
  );

  useEffect(() => {
    const tab = searchParams.get('tab');
    if (tab === 'cobranza' || tab === 'recibos') {
      setActiveTab('cobranza');
    } else if (tab === 'lecturas') {
      setActiveTab('lecturas');
    }
  }, [searchParams]);

  const handleTabSwitch = (tab: 'lecturas' | 'cobranza') => {
    setActiveTab(tab);
    const next = new URLSearchParams(searchParams);
    next.set('tab', tab);
    setSearchParams(next, { replace: true });
  };

  // Data state
  const [consumptions, setConsumptions] = useState<ConsumptionRecord[]>([]);
  const [supplies, setSupplies] = useState<SupplyInfoRecord[]>([]);
  const [clients, setClients] = useState<ClientRecord[]>([]);
  const [medidores, setMedidores] = useState<MedidorRecord[]>([]);
  const [settings, setSettings] = useState<GlobalSettings>(DEFAULT_GLOBAL_SETTINGS);
  const [comites, setComites] = useState<CommitteeRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Offline / Sync state
  const { isOnline, status: syncStatus, pendingReadings, refreshQueue } = useFirestoreSyncStatus();
  const [syncingQueue, setSyncingQueue] = useState(false);

  // Form state for new monthly reading
  const currentLimaMonth = getLimaMonthString();
  const [selectedSupplyCode, setSelectedSupplyCode] = useState('');
  const [supplyQuery, setSupplyQuery] = useState('');
  const [mes, setMes] = useState(currentLimaMonth);
  const [lecturaAnterior, setLecturaAnterior] = useState('0');
  const [lecturaActual, setLecturaActual] = useState('');
  const [reinicioMedidor, setReinicioMedidor] = useState(false);
  const [lecturaMaximaOverride, setLecturaMaximaOverride] = useState('');
  const [observacion, setObservacion] = useState('');
  const [motivoRetroactiva, setMotivoRetroactiva] = useState('');
  const [photoBlob, setPhotoBlob] = useState<Blob | null>(null);
  const [photoPreviewUrl, setPhotoPreviewUrl] = useState<string | null>(null);
  const [photoInfoText, setPhotoInfoText] = useState('');
  const [photoName, setPhotoName] = useState('');
  const [submittingReading, setSubmittingReading] = useState(false);

  // Table Filters
  const [filterSearch, setFilterSearch] = useState('');
  const [filterMes, setFilterMes] = useState('TODOS');
  const [filterEstadoPago, setFilterEstadoPago] = useState<
    'TODOS' | 'PENDIENTE' | 'PARCIAL' | 'PAGADO' | 'ANULADO'
  >('TODOS');
  const [page, setPage] = useState(1);

  // Modals
  const [editingConsumption, setEditingConsumption] = useState<ConsumptionRecord | null>(null);
  const [annullingConsumption, setAnnullingConsumption] = useState<ConsumptionRecord | null>(null);
  const [collectingConsumption, setCollectingConsumption] = useState<ConsumptionRecord | null>(null);
  const [previewEvidence, setPreviewEvidence] = useState<{ url: string; title: string } | null>(
    null
  );
  const [importModalOpen, setImportModalOpen] = useState(false);

  useEffect(() => {
    setLoading(true);
    setError(null);

    const u1 = subscribeConsumptions(
      (list) => {
        setConsumptions(list);
        setLoading(false);
      },
      (err) => {
        setError(err.message);
        setLoading(false);
      }
    );
    const u2 = subscribeSuppliesInfo(setSupplies, (e) => setError(e.message));
    const u3 = subscribeAllClients(setClients, (e) => setError(e.message));
    const u4 = subscribeMedidores(setMedidores, (e) => setError(e.message));
    const u5 = subscribeGlobalSettings(setSettings);
    const u6 = subscribeCommittees(setComites);

    return () => {
      u1();
      u2();
      u3();
      u4();
      u5();
      u6();
    };
  }, []);

  const clientsById = useMemo(() => {
    const map = new Map<string, ClientRecord>();
    for (const c of clients) map.set(c.id, c);
    return map;
  }, [clients]);

  const suppliesByCode = useMemo(() => {
    const map = new Map<string, SupplyInfoRecord>();
    for (const s of supplies) map.set(s.codigoSuministro, s);
    return map;
  }, [supplies]);

  const metersById = useMemo(() => {
    const map = new Map<string, MedidorRecord>();
    for (const m of medidores) map.set(m.id, m);
    return map;
  }, [medidores]);

  const selectedSupply = useMemo(
    () => (selectedSupplyCode ? suppliesByCode.get(selectedSupplyCode) ?? null : null),
    [suppliesByCode, selectedSupplyCode]
  );

  const selectedClient = useMemo(
    () => (selectedSupply ? clientsById.get(selectedSupply.titularActualId) ?? null : null),
    [selectedSupply, clientsById]
  );

  const selectedMeter = useMemo(
    () =>
      selectedSupply?.medidorActualId
        ? metersById.get(selectedSupply.medidorActualId) ?? null
        : null,
    [selectedSupply, metersById]
  );

  // Sync previous reading & meter maxima when supply or mes changes
  useEffect(() => {
    if (!selectedSupply) return;
    const prevReading = getLatestSupplyReading(
      consumptions,
      selectedSupply.codigoSuministro,
      mes
    );
    if (prevReading) {
      setLecturaAnterior(String(prevReading.lecturaActual));
    } else if (selectedMeter) {
      setLecturaAnterior(String(selectedMeter.lecturaInicial));
    } else {
      setLecturaAnterior('0');
    }

    if (selectedMeter) {
      setLecturaMaximaOverride(
        selectedMeter.lecturaMaxima != null ? String(selectedMeter.lecturaMaxima) : ''
      );
    } else {
      setLecturaMaximaOverride('');
    }
  }, [selectedSupply, selectedMeter, consumptions, mes]);

  // Automatic sync when connection comes back online
  const handleSyncQueue = useCallback(async () => {
    if (!user || !userRole || !isOnline || pendingReadings.length === 0 || syncingQueue) return;
    const actionable = pendingReadings.filter((p) => p.status !== 'CONFLICT');
    if (actionable.length === 0) return;

    setSyncingQueue(true);
    try {
      const res = await syncPendingOfflineReadings(
        actionable,
        suppliesByCode,
        settings,
        comites,
        { uid: user.uid, role: userRole, email: user.email || undefined }
      );
      await refreshQueue();
      if (res.synced > 0) {
        toast.success(`${res.synced} lectura(s) offline sincronizada(s) con Firestore.`);
      }
      if (res.conflicts > 0) {
        toast.error(
          `Se detectaron ${res.conflicts} conflicto(s): otro usuario registró la misma lectura.`
        );
      }
    } finally {
      setSyncingQueue(false);
    }
  }, [user, userRole, isOnline, pendingReadings, syncingQueue, suppliesByCode, settings, comites, refreshQueue]);

  useEffect(() => {
    if (isOnline && pendingReadings.some((p) => p.status === 'PENDING')) {
      void handleSyncQueue();
    }
  }, [isOnline, pendingReadings, handleSyncQueue]);

  const filteredSupplyOptions = useMemo(() => {
    const q = normalizeSearchText(supplyQuery);
    return supplies
      .filter((s) => s.estado !== 'INACTIVO')
      .filter((s) => {
        if (!q) return true;
        const c = clientsById.get(s.titularActualId);
        const m = s.medidorActualId ? metersById.get(s.medidorActualId) : null;
        const haystack = normalizeSearchText(
          `${s.codigoSuministro} ${getClientDisplayName(c)} ${c?.dniRuc || ''} ${m?.numero || ''}`
        );
        return haystack.includes(q);
      })
      .slice(0, 30);
  }, [supplies, supplyQuery, clientsById, metersById]);

  const latestReadingForSelected = useMemo(() => {
    if (!selectedSupply) return null;
    return getLatestSupplyReading(consumptions, selectedSupply.codigoSuministro);
  }, [selectedSupply, consumptions]);

  const isRetroactive = Boolean(
    mes < currentLimaMonth || (latestReadingForSelected && mes < latestReadingForSelected.mes)
  );

  const duplicateReadingInMonth = useMemo(() => {
    if (!selectedSupply) return null;
    return (
      consumptions.find(
        (c) =>
          c.codigoSuministro === selectedSupply.codigoSuministro &&
          c.mes === mes &&
          c.estadoPago !== 'ANULADO'
      ) ?? null
    );
  }, [consumptions, selectedSupply, mes]);

  const supplyHasMeter = Boolean(selectedSupply?.medidorActualId);

  const kwhPreview = useMemo(() => {
    const ant = Number(lecturaAnterior) || 0;
    const hasActual = lecturaActual.trim() !== '';
    const act = hasActual ? Number(lecturaActual) || 0 : ant;
    const maxTrim = lecturaMaximaOverride.trim();
    const max = maxTrim === '' ? null : Number(maxTrim);
    return calculateKwhConsumption({
      lecturaAnterior: ant,
      lecturaActual: act,
      reinicioMedidor,
      lecturaMaxima: max !== null && !Number.isNaN(max) ? max : null,
    });
  }, [lecturaAnterior, lecturaActual, reinicioMedidor, lecturaMaximaOverride]);

  const billingPreview = useMemo(() => {
    if (!selectedSupply) return null;
    return calculateMonthlyConsumptionBilling({
      kwh: kwhPreview.kwh,
      isSocio: selectedSupply.isSocio,
      faseSuministro: selectedSupply.faseSuministro,
      codigoSuministro: selectedSupply.codigoSuministro,
      mes,
      settings,
      comites,
    });
  }, [selectedSupply, kwhPreview.kwh, mes, settings, comites]);

  const handlePhotoChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const compressed = await compressEvidenceImage(file, 1280, 200 * 1024);
      if (photoPreviewUrl) URL.revokeObjectURL(photoPreviewUrl);
      setPhotoBlob(compressed.blob);
      setPhotoPreviewUrl(compressed.previewUrl);
      setPhotoName(file.name);
      setPhotoInfoText(
        `${compressed.width}×${compressed.height}px · ${(compressed.sizeBytes / 1024).toFixed(0)} KB`
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'No se pudo comprimir la fotografía.');
    }
  };

  const handleClearPhoto = () => {
    if (photoPreviewUrl) URL.revokeObjectURL(photoPreviewUrl);
    setPhotoBlob(null);
    setPhotoPreviewUrl(null);
    setPhotoInfoText('');
    setPhotoName('');
  };

  const handleSubmitReading = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !userRole || !selectedSupply) {
      toast.error('Seleccione un suministro válido.');
      return;
    }

    if (!selectedSupply.medidorActualId) {
      toast.error('Este suministro no tiene medidor asignado. Asigne un medidor antes de registrar lecturas.');
      return;
    }

    const ant = Number(lecturaAnterior);
    const act = Number(lecturaActual);
    const maxTrim = lecturaMaximaOverride.trim();
    const max = maxTrim === '' ? null : Number(maxTrim);

    if (Number.isNaN(ant) || ant < 0 || Number.isNaN(act) || act < 0) {
      toast.error('Ingrese lecturas numéricas válidas (>= 0).');
      return;
    }

    if (act < ant) {
      if (max === null || Number.isNaN(max)) {
        toast.error(ROLLOVER_MISSING_MAX_ERROR);
        return;
      }
      if (!reinicioMedidor) {
        toast.error(
          'La lectura actual es menor que la anterior. Active "Reinicio de medidor a cero" si corresponde.'
        );
        return;
      }
      if (max < ant) {
        toast.error('La lectura máxima debe ser >= lectura anterior para calcular el reinicio.');
        return;
      }
    }

    if (duplicateReadingInMonth) {
      toast.error(
        `Conflicto: Ya existe la lectura ${duplicateReadingInMonth.reciboNo} para ${selectedSupply.codigoSuministro} en ${mes}.`
      );
      return;
    }

    if (isRetroactive && userRole !== 'ADMIN') {
      toast.error('Las lecturas retroactivas solo pueden ser registradas por el Administrador.');
      return;
    }

    if (isRetroactive && motivoRetroactiva.trim().length < 5) {
      toast.error('Ingrese un motivo auditado (mínimo 5 caracteres) para la lectura retroactiva.');
      return;
    }

    const clientName = getClientDisplayName(selectedClient);
    const ok = await confirm({
      title: isOnline ? 'Registrar Lectura Mensual' : 'Guardar Lectura en Cola Offline',
      message: `Suministro ${selectedSupply.codigoSuministro} (${clientName}) · Mes ${mes} · Consumo ${billingPreview?.kwh ?? 0} kWh · Monto ${formatCurrency(billingPreview?.montoFinal ?? 0)}.`,
      confirmLabel: isOnline ? 'Guardar y Emitir Recibo' : 'Encolar Offline',
    });
    if (!ok) return;

    setSubmittingReading(true);
    try {
      const res = await registerReadingSmart(
        {
          clientId: selectedSupply.titularActualId,
          clientName,
          codigoSuministro: selectedSupply.codigoSuministro,
          medidorId: selectedSupply.medidorActualId,
          mes,
          lecturaAnterior: ant,
          lecturaActual: act,
          reinicioMedidor,
          lecturaMaxima: max,
          isSocio: selectedSupply.isSocio,
          faseSuministro: selectedSupply.faseSuministro,
          settings,
          comites,
          observacion,
          esRetroactiva: isRetroactive,
          motivoRetroactiva: isRetroactive ? motivoRetroactiva : undefined,
          photoBlob,
          photoName,
        },
        { uid: user.uid, role: userRole, email: user.email || undefined }
      );

      if (res.mode === 'OFFLINE_QUEUED') {
        toast.success(
          `Lectura de ${selectedSupply.codigoSuministro} guardada en cola offline. Se sincronizará al recuperar conexión.`
        );
      } else {
        toast.success(
          `Lectura registrada (${res.reciboNo}) · Importe ${formatCurrency(res.montoCalculado)}`
        );
      }

      setLecturaActual('');
      setObservacion('');
      setMotivoRetroactiva('');
      setReinicioMedidor(false);
      handleClearPhoto();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Error al registrar lectura.');
    } finally {
      setSubmittingReading(false);
    }
  };

  // Filtered list of consumptions
  const availableMonths = useMemo(() => {
    const set = new Set<string>([currentLimaMonth]);
    for (const c of consumptions) set.add(c.mes);
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [consumptions, currentLimaMonth]);

  const filteredConsumptions = useMemo(() => {
    const q = normalizeSearchText(filterSearch);
    return consumptions.filter((c) => {
      if (filterMes !== 'TODOS' && c.mes !== filterMes) return false;
      if (filterEstadoPago !== 'TODOS' && c.estadoPago !== filterEstadoPago) return false;
      if (
        activeTab === 'cobranza' &&
        filterEstadoPago === 'TODOS' &&
        c.estadoPago === 'ANULADO'
      ) {
        // Keep visible when explicitly filtered, otherwise show all active/paid/pending
      }
      if (q) {
        const client = clientsById.get(c.clientId);
        const haystack = normalizeSearchText(
          `${c.codigoSuministro} ${c.reciboNo} ${getClientDisplayName(client)} ${client?.dniRuc || ''}`
        );
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }, [consumptions, filterMes, filterEstadoPago, filterSearch, clientsById, activeTab]);

  useEffect(() => {
    setPage(1);
  }, [filterMes, filterEstadoPago, filterSearch, activeTab]);

  const totalPages = Math.max(1, Math.ceil(filteredConsumptions.length / PAGE_SIZE));
  const paginatedConsumptions = useMemo(() => {
    const start = (page - 1) * PAGE_SIZE;
    return filteredConsumptions.slice(start, start + PAGE_SIZE);
  }, [filteredConsumptions, page]);

  // Summary KPIs
  const summaryStats = useMemo(() => {
    let totalKwh = 0;
    let totalFacturado = 0;
    let totalPendiente = 0;
    let pendingCount = 0;
    for (const c of filteredConsumptions) {
      if (c.estadoPago === 'ANULADO') continue;
      totalKwh += Number(c.kwh || 0);
      totalFacturado += Number(c.montoCalculado || 0);
      totalPendiente += Number(c.saldo || 0);
      if (c.estadoPago === 'PENDIENTE' || c.estadoPago === 'PARCIAL') pendingCount += 1;
    }
    return { totalKwh, totalFacturado, totalPendiente, pendingCount };
  }, [filteredConsumptions]);

  const handleExportExcel = async () => {
    await exportRowsToExcel(
      filteredConsumptions.map((c) => {
        const client = clientsById.get(c.clientId);
        return {
          Recibo: c.reciboNo,
          Mes: c.mes,
          Suministro: c.codigoSuministro,
          Titular: getClientDisplayName(client),
          LecturaAnterior: c.lecturaAnterior,
          LecturaActual: c.lecturaActual,
          ReinicioMedidor: c.reinicioMedidor ? 'SI' : 'NO',
          ConsumoKwh: c.kwh,
          MontoFacturado: c.montoCalculado,
          SaldoPendiente: c.saldo,
          EstadoPago: c.estadoPago,
          DescuentoComite: c.descuentoExoneracion ?? 0,
        };
      }),
      'Consumo_Facturacion',
      `Consumos_PACCHA_${filterMes}.xlsx`
    );
    toast.success('Excel de consumos exportado con protección contra fórmulas.');
  };

  const handleExportPdf = async () => {
    await exportTableToPdf({
      title: 'Reporte de Consumo y Facturación',
      subtitle: `Periodo: ${filterMes === 'TODOS' ? 'Todos' : formatLimaMonthLabel(filterMes)} · ${filteredConsumptions.length} recibos`,
      headers: ['Recibo', 'Mes', 'Suministro', 'Titular', 'kWh', 'Monto', 'Saldo', 'Estado'],
      rows: filteredConsumptions.map((c) => [
        c.reciboNo,
        c.mes,
        c.codigoSuministro,
        getClientDisplayName(clientsById.get(c.clientId)),
        c.kwh.toFixed(2),
        formatCurrency(c.montoCalculado),
        formatCurrency(c.saldo),
        c.estadoPago,
      ]),
      filename: `Consumos_PACCHA_${filterMes}.pdf`,
      landscape: true,
    });
    toast.success('PDF de consumos descargado.');
  };

  const handleDownloadReceiptPdf = (c: ConsumptionRecord) => {
    const client = clientsById.get(c.clientId);
    const supply = suppliesByCode.get(c.codigoSuministro);
    const meter = c.medidorId ? metersById.get(c.medidorId) : undefined;
    void generateConsumptionReceiptPDF({
      reciboNo: c.reciboNo,
      mes: c.mes,
      fechaLectura: c.fechaLectura,
      clienteNombre: getClientDisplayName(client),
      dniRuc: client?.dniRuc || '—',
      codigoSuministro: c.codigoSuministro,
      faseSuministro: supply?.faseSuministro || 'MONOFASICO',
      isSocio: supply?.isSocio ?? client?.tipo === 'SOCIO',
      medidorNumero: meter?.numero,
      lecturaAnterior: c.lecturaAnterior,
      lecturaActual: c.lecturaActual,
      reinicioMedidor: c.reinicioMedidor,
      lecturaMaximaUtilizada: c.lecturaMaximaUtilizada,
      kwh: c.kwh,
      montoCalculado: c.montoCalculado,
      saldo: c.saldo,
      estadoPago: c.estadoPago,
      exoneradoComite: c.exoneradoComite,
      diasExonerados: c.diasExonerados,
      descuentoExoneracion: c.descuentoExoneracion,
      observacion: c.observacion,
    });
  };

  if (loading) {
    return (
      <LoadingState
        title="Cargando Consumo y Facturación"
        description="Sincronizando lecturas, suministros, tarifas y comités..."
      />
    );
  }

  if (error) {
    return <ErrorState title="Error al cargar consumo" description={error} onRetry={() => window.location.reload()} />;
  }

  return (
    <div className="space-y-6">
      {/* Header & Tabs */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold text-slate-100 flex items-center gap-2.5">
            <Zap className="w-6 h-6 text-[#3B82F6]" />
            <span>Consumo, Lecturas y Facturación</span>
          </h2>
          <p className="text-sm text-slate-400 mt-1">
            Registro mensual de kWh, evidencias fotográficas, exoneración prorrateada y cobranza
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg bg-[#0B0E14] p-1 border border-slate-800">
            <button
              type="button"
              onClick={() => handleTabSwitch('lecturas')}
              className={`px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors ${
                activeTab === 'lecturas'
                  ? 'bg-[#3B82F6] text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Lecturas
            </button>
            <button
              type="button"
              onClick={() => handleTabSwitch('cobranza')}
              className={`px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors ${
                activeTab === 'cobranza'
                  ? 'bg-[#10B981] text-slate-950'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Cobranza y Recibos
            </button>
          </div>

          <Button type="button" variant="outline" size="sm" onClick={() => void handleExportExcel()} className="gap-1.5">
            <Download className="w-4 h-4 text-emerald-400" />
            <span>Excel</span>
          </Button>
          <Button type="button" variant="outline" size="sm" onClick={() => void handleExportPdf()} className="gap-1.5">
            <FileText className="w-4 h-4 text-blue-400" />
            <span>PDF</span>
          </Button>
          {canCreateOrEditReading && !readOnly && (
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
          )}
        </div>
      </div>

      {/* Visible Offline Queue & Conflict Panel */}
      {(pendingReadings.length > 0 || !isOnline) && (
        <Card className="border-[#F59E0B]/40">
          <CardHeader className="py-3 px-5 flex flex-row items-center justify-between gap-3 bg-[#F59E0B]/10">
            <div className="flex items-center gap-2.5 text-sm font-semibold text-amber-200">
              <WifiOff className="w-4 h-4 text-[#F59E0B]" />
              <span>
                Cola de Lecturas Offline ({pendingReadings.length}) · Estado:{' '}
                {syncStatus === 'offline'
                  ? 'Sin conexión'
                  : syncStatus === 'conflict'
                    ? 'Conflicto detectado'
                    : syncStatus === 'syncing'
                      ? 'Sincronizando'
                      : 'Sincronizado'}
              </span>
            </div>
            {isOnline && pendingReadings.some((p) => p.status !== 'CONFLICT') && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={syncingQueue}
                onClick={() => void handleSyncQueue()}
                className="gap-1.5"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${syncingQueue ? 'animate-spin' : ''}`} />
                <span>Sincronizar ahora</span>
              </Button>
            )}
          </CardHeader>
          {pendingReadings.length > 0 && (
            <CardContent className="p-4 space-y-2">
              {pendingReadings.map((item) => (
                <div
                  key={item.id}
                  className={`p-3 rounded-lg border text-xs flex flex-wrap items-center justify-between gap-2 ${
                    item.status === 'CONFLICT'
                      ? 'bg-[#EF4444]/10 border-[#EF4444]/40 text-red-200'
                      : 'bg-[#0B0E14] border-slate-800 text-slate-300'
                  }`}
                >
                  <div>
                    <span className="font-mono font-bold text-blue-400 mr-2">
                      {item.codigoSuministro}
                    </span>
                    <span className="font-mono mr-2">{item.mes}</span>
                    <span>
                      {item.lecturaAnterior} → {item.lecturaActual} ({item.kwh} kWh ·{' '}
                      {formatCurrency(item.montoCalculado)})
                    </span>
                    {item.errorMessage && (
                      <p className="text-red-300 mt-1 font-medium">{item.errorMessage}</p>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge
                      variant={
                        item.status === 'CONFLICT'
                          ? 'danger'
                          : item.status === 'ERROR'
                            ? 'warning'
                            : 'info'
                      }
                    >
                      {item.status === 'CONFLICT'
                        ? 'Conflicto'
                        : item.status === 'SYNCING'
                          ? 'Sincronizando'
                          : item.status === 'ERROR'
                            ? 'Reintentar'
                            : 'Pendiente'}
                    </Badge>
                    <button
                      type="button"
                      onClick={() => void removePendingReading(item.id)}
                      className="p-1 text-slate-400 hover:text-red-400"
                      title="Descartar lectura de la cola"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))}
            </CardContent>
          )}
        </Card>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-slate-400">Recibos en vista</p>
            <p className="text-2xl font-bold font-mono text-slate-100 mt-1 tabular-nums">
              {filteredConsumptions.length}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-slate-400">Energía Facturada</p>
            <p className="text-2xl font-bold font-mono text-blue-400 mt-1 tabular-nums">
              {summaryStats.totalKwh.toFixed(1)} kWh
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-slate-400">Total Facturado</p>
            <p className="text-2xl font-bold font-mono text-emerald-400 mt-1 tabular-nums">
              {formatCurrency(summaryStats.totalFacturado)}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-slate-400">
              Saldo por Cobrar ({summaryStats.pendingCount})
            </p>
            <p className="text-2xl font-bold font-mono text-amber-400 mt-1 tabular-nums">
              {formatCurrency(summaryStats.totalPendiente)}
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Tab 1: Monthly Reading Registration Form */}
      {activeTab === 'lecturas' && canCreateOrEditReading && !readOnly && (
        <Card>
          <CardHeader className="py-4">
            <CardTitle className="flex items-center gap-2 text-base">
              <Plus className="w-4 h-4 text-[#3B82F6]" />
              <span>Registrar Nueva Lectura Mensual</span>
            </CardTitle>
          </CardHeader>
          <CardContent className="p-6">
            <form onSubmit={(e) => void handleSubmitReading(e)} className="space-y-4">
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-400 mb-1">
                    Buscar Suministro / Titular
                  </label>
                  <input
                    type="text"
                    value={supplyQuery}
                    onChange={(e) => setSupplyQuery(e.target.value)}
                    placeholder="Filtrar por código, DNI o nombre..."
                    className="w-full px-3 py-2 bg-[#0B0E14] border border-slate-700 rounded-lg text-sm text-slate-100 mb-2"
                  />
                  <select
                    required
                    value={selectedSupplyCode}
                    onChange={(e) => setSelectedSupplyCode(e.target.value)}
                    className="w-full px-3 py-2 bg-[#0B0E14] border border-slate-700 rounded-lg text-sm text-slate-100"
                  >
                    <option value="">Seleccione un suministro...</option>
                    {filteredSupplyOptions.map((s) => {
                      const c = clientsById.get(s.titularActualId);
                      return (
                        <option key={s.codigoSuministro} value={s.codigoSuministro}>
                          {s.codigoSuministro} — {getClientDisplayName(c)} ({s.isSocio ? 'SOCIO' : 'USUARIO'}
                          {s.medidorActualId ? '' : ' · Sin medidor asignado'})
                        </option>
                      );
                    })}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-400 mb-1">
                    Mes de Facturación (America/Lima) *
                  </label>
                  <input
                    type="month"
                    required
                    value={mes}
                    onChange={(e) => setMes(e.target.value)}
                    className="w-full px-3 py-2 bg-[#0B0E14] border border-slate-700 rounded-lg text-sm font-mono text-slate-100"
                  />
                  {selectedSupply && (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      <Badge variant={selectedSupply.isSocio ? 'success' : 'info'}>
                        {selectedSupply.isSocio ? 'SOCIO' : 'USUARIO'}
                      </Badge>
                      <Badge
                        variant={
                          selectedSupply.faseSuministro === 'TRIFASICO' ? 'warning' : 'default'
                        }
                      >
                        {selectedSupply.faseSuministro}
                      </Badge>
                      {selectedMeter ? (
                        <Badge variant="default">Medidor {selectedMeter.numero}</Badge>
                      ) : (
                        <Badge variant="warning">Sin medidor asignado</Badge>
                      )}
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-400 mb-1">
                      Lectura Anterior
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      required
                      disabled={Boolean(selectedSupply && !supplyHasMeter)}
                      value={lecturaAnterior}
                      onChange={(e) => setLecturaAnterior(e.target.value)}
                      className="w-full px-3 py-2 bg-[#0B0E14] border border-slate-700 rounded-lg text-sm font-mono text-slate-300 disabled:opacity-50"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-400 mb-1">
                      Lectura Actual *
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      required
                      disabled={Boolean(selectedSupply && !supplyHasMeter)}
                      value={lecturaActual}
                      onChange={(e) => setLecturaActual(e.target.value)}
                      placeholder="0.00"
                      className="w-full px-3 py-2 bg-[#0B0E14] border border-slate-700 rounded-lg text-sm font-mono text-slate-100 disabled:opacity-50"
                    />
                  </div>
                </div>
              </div>

              {selectedSupply && !supplyHasMeter && (
                <div className="p-4 rounded-xl bg-[#F59E0B]/10 border border-[#F59E0B]/40 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-start gap-2.5 text-xs text-amber-200">
                    <AlertTriangle className="w-4 h-4 text-[#F59E0B] shrink-0 mt-0.5" />
                    <div>
                      <p className="font-semibold text-amber-100">Sin medidor asignado</p>
                      <p className="text-amber-200/90 mt-0.5">
                        Este suministro no tiene un medidor asignado. Asigne un medidor para habilitar el registro de lecturas.
                      </p>
                    </div>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="gap-1.5 border-[#F59E0B]/50 text-amber-200 hover:bg-[#F59E0B]/20"
                    onClick={() => {
                      if (userRole === 'ADMIN') {
                        navigate(
                          `/clientes?asignarMedidor=${encodeURIComponent(selectedSupply.codigoSuministro)}`
                        );
                      } else {
                        toast.error(
                          'Solicite a un Administrador o Tesorero asignar el medidor desde el módulo Clientes.'
                        );
                      }
                    }}
                  >
                    <Gauge className="w-4 h-4" />
                    <span>Asignar medidor</span>
                  </Button>
                </div>
              )}

              {/* Rollover & Evidence Photo */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
                <div className="p-4 rounded-xl bg-[#0B0E14] border border-slate-800 space-y-3">
                  <label className="flex items-center gap-2 text-xs text-slate-200 cursor-pointer">
                    <input
                      type="checkbox"
                      disabled={Boolean(selectedSupply && !supplyHasMeter)}
                      checked={reinicioMedidor}
                      onChange={(e) => setReinicioMedidor(e.target.checked)}
                      className="rounded border-slate-600 bg-slate-900 text-[#3B82F6]"
                    />
                    <RotateCcw className="w-3.5 h-3.5 text-[#F59E0B]" />
                    <span>Reinicio de medidor a cero (contemplar lecturaMaxima)</span>
                  </label>

                  {reinicioMedidor && (
                    <div>
                      <label className="block text-xs text-slate-400 mb-1">
                        Lectura Máxima del Medidor (antes de volver a 0)
                      </label>
                      <input
                        type="number"
                        step="1"
                        min="1"
                        value={lecturaMaximaOverride}
                        onChange={(e) => setLecturaMaximaOverride(e.target.value)}
                        placeholder="Vacío = sin límite"
                        className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-sm font-mono text-slate-100"
                      />
                      <p className="text-[11px] text-slate-500 mt-1">
                        Opcional. Solo si el medidor reinicia a cero
                      </p>
                    </div>
                  )}

                  <div>
                    <label className="block text-xs text-slate-400 mb-1">Observación</label>
                    <input
                      type="text"
                      disabled={Boolean(selectedSupply && !supplyHasMeter)}
                      value={observacion}
                      onChange={(e) => setObservacion(e.target.value)}
                      placeholder="Notas de lectura en campo..."
                      className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-sm text-slate-100 disabled:opacity-50"
                    />
                  </div>
                </div>

                {/* Evidence Photo Upload */}
                <div className="p-4 rounded-xl bg-[#0B0E14] border border-slate-800 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <label className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-medium text-slate-100 cursor-pointer">
                      <Camera className="w-4 h-4 text-[#3B82F6]" />
                      <span>Adjuntar Foto Evidencia (máx 1280px / ~200 KB)</span>
                      <input
                        type="file"
                        accept="image/*"
                        capture="environment"
                        disabled={Boolean(selectedSupply && !supplyHasMeter)}
                        onChange={(e) => void handlePhotoChange(e)}
                        className="hidden"
                      />
                    </label>
                    {photoPreviewUrl && (
                      <Button type="button" variant="ghost" size="sm" onClick={handleClearPhoto}>
                        Quitar
                      </Button>
                    )}
                  </div>
                  {photoPreviewUrl ? (
                    <div className="flex items-center gap-3">
                      <img
                        src={photoPreviewUrl}
                        alt="Vista previa comprimida"
                        className="w-16 h-16 rounded-lg object-cover border border-slate-700"
                      />
                      <div className="text-xs text-slate-300">
                        <p className="font-medium truncate max-w-[220px]">{photoName}</p>
                        <p className="text-emerald-400 font-mono">{photoInfoText}</p>
                        <p className="text-[11px] text-slate-500">
                          Ruta: evidencias/{mes}/{selectedSupplyCode || '...'}.jpg
                        </p>
                      </div>
                    </div>
                  ) : (
                    <p className="text-xs text-slate-500">
                      La imagen se comprime automáticamente en su navegador antes de subirla a Storage.
                    </p>
                  )}
                </div>
              </div>

              {/* Rollover / Missing Max Error */}
              {lecturaActual.trim() !== '' && kwhPreview.error && (
                <div className="p-3.5 rounded-xl bg-[#EF4444]/10 border border-[#EF4444]/40 text-xs text-red-200 flex items-center gap-2.5">
                  <AlertTriangle className="w-4 h-4 text-[#EF4444] shrink-0" />
                  <span>{kwhPreview.error}</span>
                </div>
              )}

              {/* Duplicate / Conflict Warning */}
              {duplicateReadingInMonth && (
                <div className="p-3.5 rounded-xl bg-[#EF4444]/10 border border-[#EF4444]/40 text-xs text-red-200 flex items-center gap-2.5">
                  <AlertTriangle className="w-4 h-4 text-[#EF4444] shrink-0" />
                  <span>
                    Conflicto: Ya existe la lectura activa{' '}
                    <strong className="font-mono">{duplicateReadingInMonth.reciboNo}</strong> para{' '}
                    {selectedSupply?.codigoSuministro} en {mes}.
                  </span>
                </div>
              )}

              {/* Retroactive Reading Warning */}
              {isRetroactive && (
                <div className="p-4 rounded-xl bg-[#F59E0B]/10 border border-[#F59E0B]/40 space-y-2.5">
                  <div className="flex items-center gap-2 text-xs font-semibold text-amber-200">
                    <AlertTriangle className="w-4 h-4 text-[#F59E0B] shrink-0" />
                    <span>
                      Lectura Retroactiva detectada ({mes}): solo el Administrador puede registrarla con
                      motivo auditado.
                    </span>
                  </div>
                  {userRole === 'ADMIN' && (
                    <input
                      type="text"
                      required
                      minLength={5}
                      value={motivoRetroactiva}
                      onChange={(e) => setMotivoRetroactiva(e.target.value)}
                      placeholder="Motivo obligatorio para lectura retroactiva (auditado)..."
                      className="w-full px-3 py-2 bg-[#0B0E14] border border-amber-500/40 rounded-lg text-sm text-slate-100"
                    />
                  )}
                </div>
              )}

              {/* Live Billing Calculation Summary */}
              {selectedSupply && supplyHasMeter && !(lecturaActual.trim() !== '' && kwhPreview.error) && billingPreview && (
                <div className="p-4 rounded-xl bg-slate-900/90 border border-slate-800 flex flex-wrap items-center justify-between gap-4 text-xs">
                  <div className="flex flex-wrap items-center gap-4">
                    <div>
                      <span className="text-slate-400">Consumo Calculado</span>
                      <p className="font-mono font-bold text-slate-100 text-base">
                        {billingPreview.kwh.toFixed(2)} kWh
                      </p>
                    </div>
                    <div>
                      <span className="text-slate-400">
                        Tarifa ({selectedSupply.isSocio ? 'SOCIO' : 'USUARIO'})
                      </span>
                      <p className="font-mono text-slate-200">
                        {formatCurrency(billingPreview.tarifaUnitaria)}/kWh
                        {billingPreview.cargoMinimoAplicado ? ' (Mínimo aplicado)' : ''}
                      </p>
                    </div>
                    {billingPreview.recargoTrifasico > 0 && (
                      <div>
                        <span className="text-slate-400">Recargo Trifásico</span>
                        <p className="font-mono text-amber-400">
                          + {formatCurrency(billingPreview.recargoTrifasico)}
                        </p>
                      </div>
                    )}
                    {billingPreview.exoneradoComite && (
                      <div>
                        <span className="text-emerald-400 font-semibold">
                          Exoneración Comité ({billingPreview.diasExonerados}/
                          {billingPreview.totalDiasMes} días)
                        </span>
                        <p className="font-mono text-emerald-400">
                          - {formatCurrency(billingPreview.descuentoExoneracion)}
                        </p>
                      </div>
                    )}
                  </div>

                  <div className="text-right">
                    <span className="text-slate-400">Total a Facturar</span>
                    <p className="text-xl font-bold font-mono text-emerald-400 tabular-nums">
                      {formatCurrency(billingPreview.montoFinal)}
                    </p>
                  </div>
                </div>
              )}

              <div className="flex justify-end">
                <Button
                  type="submit"
                  variant="success"
                  disabled={
                    submittingReading ||
                    !selectedSupply ||
                    !supplyHasMeter ||
                    Boolean(duplicateReadingInMonth) ||
                    Boolean(lecturaActual.trim() !== '' && kwhPreview.error) ||
                    (isRetroactive && userRole !== 'ADMIN')
                  }
                  className="gap-2"
                >
                  {isOnline ? <CheckCircle2 className="w-4 h-4" /> : <UploadCloud className="w-4 h-4" />}
                  <span>
                    {submittingReading
                      ? 'Procesando...'
                      : isOnline
                        ? 'Registrar Lectura y Generar Recibo'
                        : 'Guardar Lectura en Cola Offline'}
                  </span>
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      )}

      {/* Filter Bar for Table */}
      <Card>
        <CardContent className="p-4 grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={filterSearch}
              onChange={(e) => setFilterSearch(e.target.value)}
              placeholder="Buscar recibo, suministro, titular o DNI..."
              className="w-full pl-9 pr-3 py-2 bg-[#0B0E14] border border-slate-700 rounded-lg text-sm text-slate-100"
            />
          </div>

          <select
            value={filterMes}
            onChange={(e) => setFilterMes(e.target.value)}
            className="px-3 py-2 bg-[#0B0E14] border border-slate-700 rounded-lg text-sm text-slate-100"
          >
            <option value="TODOS">Mes: Todos</option>
            {availableMonths.map((m) => (
              <option key={m} value={m}>
                {formatLimaMonthLabel(m)} ({m})
              </option>
            ))}
          </select>

          <select
            value={filterEstadoPago}
            onChange={(e) =>
              setFilterEstadoPago(
                e.target.value as 'TODOS' | 'PENDIENTE' | 'PARCIAL' | 'PAGADO' | 'ANULADO'
              )
            }
            className="px-3 py-2 bg-[#0B0E14] border border-slate-700 rounded-lg text-sm text-slate-100"
          >
            <option value="TODOS">Estado: Todos</option>
            <option value="PENDIENTE">Pendiente</option>
            <option value="PARCIAL">Pago Parcial</option>
            <option value="PAGADO">Pagado</option>
            <option value="ANULADO">Anulado</option>
          </select>
        </CardContent>
      </Card>

      {/* Readings / Cobranza Table */}
      <Card>
        {paginatedConsumptions.length === 0 ? (
          <CardContent className="p-8">
            <EmptyState
              title="No hay lecturas o recibos registrados"
              description="Registre una lectura mensual o ajuste los filtros de búsqueda."
            />
          </CardContent>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="border-b border-slate-800 bg-slate-900/60 text-xs uppercase text-slate-400">
                    <th className="py-3 px-4 font-semibold">Recibo / Mes</th>
                    <th className="py-3 px-4 font-semibold">Suministro y Titular</th>
                    <th className="py-3 px-4 font-semibold">Lecturas (kWh)</th>
                    <th className="py-3 px-4 font-semibold">Importe / Saldo</th>
                    <th className="py-3 px-4 font-semibold">Estado</th>
                    <th className="py-3 px-4 font-semibold text-right">Acciones</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {paginatedConsumptions.map((c) => {
                    const client = clientsById.get(c.clientId);
                    const hasNext = hasSubsequentReading(consumptions, c.codigoSuministro, c.mes);
                    const canEditThis =
                      !readOnly &&
                      canCreateOrEditReading &&
                      c.estadoPago === 'PENDIENTE' &&
                      !hasNext;

                    return (
                      <tr key={c.id} className="hover:bg-slate-800/30 transition-colors">
                        <td className="py-3 px-4 align-top">
                          <div className="font-mono font-semibold text-blue-400">{c.reciboNo}</div>
                          <div className="text-xs text-slate-400 mt-0.5">{c.mes}</div>
                          {c.hasPendingWrites && (
                            <Badge variant="warning" className="mt-1">
                              Pendiente sincronización
                            </Badge>
                          )}
                          {c.esRetroactiva && (
                            <Badge variant="info" className="mt-1">
                              Retroactiva
                            </Badge>
                          )}
                        </td>

                        <td className="py-3 px-4 align-top">
                          <div className="font-mono font-semibold text-slate-200">
                            {c.codigoSuministro}
                          </div>
                          <div className="text-xs text-slate-300 mt-0.5">
                            {getClientDisplayName(client)}
                          </div>
                          {c.exoneradoComite && (
                            <div className="text-[11px] text-emerald-400 mt-0.5">
                              Exoneración Comité ({c.diasExonerados ?? 0}d: -
                              {formatCurrency(c.descuentoExoneracion ?? 0)})
                            </div>
                          )}
                        </td>

                        <td className="py-3 px-4 align-top font-mono text-xs">
                          <div className="text-slate-300">
                            {c.lecturaAnterior} → {c.lecturaActual}
                          </div>
                          <div className="font-bold text-slate-100 mt-0.5">
                            {c.kwh.toFixed(2)} kWh
                          </div>
                          {c.reinicioMedidor && (
                            <span className="text-[11px] text-amber-400">Reinicio a cero</span>
                          )}
                        </td>

                        <td className="py-3 px-4 align-top font-mono text-xs">
                          <div className="text-slate-100 font-semibold">
                            {formatCurrency(c.montoCalculado)}
                          </div>
                          <div
                            className={`mt-0.5 ${
                              c.saldo > 0 ? 'text-amber-400 font-bold' : 'text-slate-500'
                            }`}
                          >
                            Saldo: {formatCurrency(c.saldo)}
                          </div>
                        </td>

                        <td className="py-3 px-4 align-top">
                          <Badge
                            variant={
                              c.estadoPago === 'PAGADO'
                                ? 'success'
                                : c.estadoPago === 'PARCIAL'
                                  ? 'info'
                                  : c.estadoPago === 'ANULADO'
                                    ? 'danger'
                                    : 'warning'
                            }
                          >
                            {c.estadoPago}
                          </Badge>
                          {c.motivoAnulacion && (
                            <p className="text-[11px] text-red-300 mt-1 max-w-[160px] truncate">
                              {c.motivoAnulacion}
                            </p>
                          )}
                        </td>

                        <td className="py-3 px-4 align-top text-right">
                          <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                            {c.evidenciaUrl && (
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                title="Ver foto evidencia"
                                onClick={() =>
                                  setPreviewEvidence({
                                    url: c.evidenciaUrl!,
                                    title: `Evidencia ${c.codigoSuministro} (${c.mes})`,
                                  })
                                }
                              >
                                <ImageIcon className="w-4 h-4 text-blue-400" />
                              </Button>
                            )}

                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              title="Descargar Recibo PDF"
                              onClick={() => handleDownloadReceiptPdf(c)}
                            >
                              <FileText className="w-4 h-4 text-slate-300" />
                            </Button>

                            {c.estadoPago !== 'ANULADO' && (
                              <a
                                href={buildWhatsAppUrl(
                                  client?.telefono,
                                  buildReceiptNoticeMessage({
                                    clienteNombre: getClientDisplayName(client),
                                    codigoSuministro: c.codigoSuministro,
                                    reciboNo: c.reciboNo,
                                    mes: c.mes,
                                    kwh: c.kwh,
                                    saldo: c.saldo,
                                  })
                                )}
                                target="_blank"
                                rel="noopener noreferrer"
                                title="Enviar aviso de recibo por WhatsApp"
                                className="inline-flex items-center justify-center p-1.5 rounded-lg text-emerald-400 hover:bg-emerald-500/10 transition-colors"
                              >
                                <MessageCircle className="w-4 h-4" />
                              </a>
                            )}

                            {canEditThis && (
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                title="Editar lectura (sin lectura posterior)"
                                onClick={() => setEditingConsumption(c)}
                              >
                                <Edit3 className="w-4 h-4 text-blue-400" />
                              </Button>
                            )}

                            {!readOnly &&
                              canCollectOrAnnul &&
                              (c.estadoPago === 'PENDIENTE' || c.estadoPago === 'PARCIAL') && (
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="sm"
                                  title="Registrar Pago / Cobranza"
                                  onClick={() => setCollectingConsumption(c)}
                                >
                                  <CreditCard className="w-4 h-4 text-emerald-400" />
                                </Button>
                              )}

                            {!readOnly && canCollectOrAnnul && c.estadoPago === 'PENDIENTE' && (
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                title="Anular Recibo (solo pendientes sin cobros)"
                                onClick={() => setAnnullingConsumption(c)}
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
              totalItems={filteredConsumptions.length}
              itemsPerPage={PAGE_SIZE}
              onPageChange={setPage}
            />
          </>
        )}
      </Card>

      {/* Modals */}
      <EditConsumptionModal
        isOpen={Boolean(editingConsumption)}
        onClose={() => setEditingConsumption(null)}
        consumption={editingConsumption}
        allConsumptions={consumptions}
        supply={
          editingConsumption
            ? suppliesByCode.get(editingConsumption.codigoSuministro) ?? null
            : null
        }
        meter={
          editingConsumption?.medidorId
            ? metersById.get(editingConsumption.medidorId) ?? null
            : null
        }
        settings={settings}
        comites={comites}
      />

      <AnnulConsumptionModal
        isOpen={Boolean(annullingConsumption)}
        onClose={() => setAnnullingConsumption(null)}
        consumption={annullingConsumption}
      />

      <CollectPaymentModal
        isOpen={Boolean(collectingConsumption)}
        onClose={() => setCollectingConsumption(null)}
        consumption={collectingConsumption}
        client={
          collectingConsumption ? clientsById.get(collectingConsumption.clientId) ?? null : null
        }
      />

      <EvidencePreviewModal
        url={previewEvidence?.url ?? null}
        title={previewEvidence?.title ?? ''}
        onClose={() => setPreviewEvidence(null)}
      />

      <ConsumptionsExcelImportModal
        isOpen={importModalOpen}
        onClose={() => setImportModalOpen(false)}
        suppliesByCode={suppliesByCode}
        existingConsumptions={consumptions}
        settings={settings}
        comites={comites}
      />
    </div>
  );
}
