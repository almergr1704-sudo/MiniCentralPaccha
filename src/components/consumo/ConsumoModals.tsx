import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Ban,
  CreditCard,
  Download,
  Edit3,
  FileSpreadsheet,
  Image as ImageIcon,
  Upload,
  X,
} from 'lucide-react';
import { toast } from 'react-hot-toast';
import { useAuth } from '../../contexts/AuthContext';
import { Button, ImportSummaryModal, useConfirm } from '../ui';
import { calculateKwhConsumption, calculateMonthlyConsumptionBilling, CommitteeEntity } from '../../lib/billing';
import { exportRowsToExcel } from '../../lib/exportUtils';
import { formatCurrency } from '../../lib/utils';
import {
  annulConsumptionReading,
  collectConsumptionPayment,
  commitConsumptionsExcelImport,
  ConsumptionImportValidation,
  ConsumptionRecord,
  editConsumptionReading,
  ParsedConsumptionImportRow,
  validateConsumptionImportRows,
} from '../../services/consumptionsService';
import {
  ClientRecord,
  getClientDisplayName,
  MedidorRecord,
  SupplyInfoRecord,
} from '../../services/clientsService';
import { GlobalSettings } from '../../schemas';

/**
 * 1. Edit Pending Reading Modal (only if no subsequent reading exists)
 */
export function EditConsumptionModal({
  isOpen,
  onClose,
  consumption,
  allConsumptions,
  supply,
  meter,
  settings,
  comites,
}: {
  isOpen: boolean;
  onClose: () => void;
  consumption: ConsumptionRecord | null;
  allConsumptions: ConsumptionRecord[];
  supply: SupplyInfoRecord | null;
  meter: MedidorRecord | null;
  settings: GlobalSettings;
  comites: CommitteeEntity[];
}) {
  const { user, userRole } = useAuth();
  const { confirm } = useConfirm();
  const [lecturaActual, setLecturaActual] = useState('0');
  const [reinicioMedidor, setReinicioMedidor] = useState(false);
  const [lecturaMaxima, setLecturaMaxima] = useState('');
  const [motivoEdicion, setMotivoEdicion] = useState('');
  const [observacion, setObservacion] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (consumption) {
      setLecturaActual(String(consumption.lecturaActual));
      setReinicioMedidor(Boolean(consumption.reinicioMedidor));
      setLecturaMaxima(
        consumption.lecturaMaximaUtilizada != null
          ? String(consumption.lecturaMaximaUtilizada)
          : meter?.lecturaMaxima != null
            ? String(meter.lecturaMaxima)
            : ''
      );
      setMotivoEdicion('');
      setObservacion(consumption.observacion || '');
    }
  }, [consumption, meter]);

  if (!isOpen || !consumption || !supply) return null;

  const numActual = Number(lecturaActual) || 0;
  const rawMax = lecturaMaxima.trim();
  const numMax = rawMax === '' ? null : Number(rawMax);
  const kwhCalc = calculateKwhConsumption({
    lecturaAnterior: consumption.lecturaAnterior,
    lecturaActual: numActual,
    reinicioMedidor,
    lecturaMaxima: numMax !== null && !Number.isNaN(numMax) ? numMax : null,
  });
  const billingPreview = calculateMonthlyConsumptionBilling({
    kwh: kwhCalc.kwh,
    isSocio: supply.isSocio,
    faseSuministro: supply.faseSuministro,
    codigoSuministro: supply.codigoSuministro,
    mes: consumption.mes,
    settings,
    comites,
  });

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !userRole) return;
    if (kwhCalc.error) {
      toast.error(kwhCalc.error);
      return;
    }
    if (numActual < consumption.lecturaAnterior && !reinicioMedidor) {
      toast.error('La lectura actual no puede ser menor a la anterior sin reinicio de medidor.');
      return;
    }

    const ok = await confirm({
      title: 'Confirmar Edición de Lectura',
      message: `Se actualizará la lectura de ${consumption.codigoSuministro} (${consumption.mes}) a ${numActual} kWh. Nuevo monto: ${formatCurrency(billingPreview.montoFinal)}.`,
    });
    if (!ok) return;

    setSaving(true);
    try {
      await editConsumptionReading({
        consumption,
        allConsumptions,
        supply,
        newLecturaActual: numActual,
        reinicioMedidor,
        lecturaMaxima: numMax,
        motivoEdicion,
        observacion,
        settings,
        comites,
        actor: { uid: user.uid, role: userRole, email: user.email || undefined },
      });
      toast.success('Lectura actualizada y auditada.');
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Error al editar lectura.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="glass-card w-full max-w-lg border-slate-700/80 shadow-2xl">
        <div className="px-6 py-4 border-b border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Edit3 className="w-5 h-5 text-[#3B82F6]" />
            <div>
              <h3 className="text-base font-bold text-slate-100">
                Editar Lectura {consumption.reciboNo}
              </h3>
              <p className="text-xs text-slate-400 font-mono">
                {consumption.codigoSuministro} · {consumption.mes}
              </p>
            </div>
          </div>
          <button onClick={onClose} className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-800">
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={(e) => void handleSave(e)} className="p-6 space-y-4">
          <div className="grid grid-cols-2 gap-3 text-xs">
            <div className="p-3 rounded-lg bg-[#0B0E14] border border-slate-800">
              <span className="text-slate-400">Lectura Anterior</span>
              <p className="font-mono font-bold text-slate-200 text-base mt-0.5">
                {consumption.lecturaAnterior}
              </p>
            </div>
            <div>
              <label className="block text-xs text-slate-400 mb-1">Nueva Lectura Actual *</label>
              <input
                type="number"
                step="0.01"
                min="0"
                required
                value={lecturaActual}
                onChange={(e) => setLecturaActual(e.target.value)}
                className="w-full px-3 py-2 bg-[#0B0E14] border border-slate-700 rounded-lg text-sm font-mono text-slate-100"
              />
            </div>
          </div>

          <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={reinicioMedidor}
              onChange={(e) => setReinicioMedidor(e.target.checked)}
              className="rounded border-slate-600 bg-slate-900 text-[#3B82F6]"
            />
            <span>Reinicio de medidor a cero (usar lectura máxima)</span>
          </label>

          {reinicioMedidor && (
            <div>
              <label className="block text-xs text-slate-400 mb-1">Lectura Máxima del Medidor</label>
              <input
                type="number"
                step="1"
                min="1"
                value={lecturaMaxima}
                onChange={(e) => setLecturaMaxima(e.target.value)}
                placeholder="Vacío = sin límite"
                className="w-full px-3 py-2 bg-[#0B0E14] border border-slate-700 rounded-lg text-sm font-mono text-slate-100"
              />
              <p className="text-[11px] text-slate-500 mt-1">
                Opcional. Solo si el medidor reinicia a cero
              </p>
            </div>
          )}

          {kwhCalc.error ? (
            <div className="p-3 rounded-lg bg-[#EF4444]/10 border border-[#EF4444]/40 text-xs text-red-200 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-[#EF4444] shrink-0" />
              <span>{kwhCalc.error}</span>
            </div>
          ) : (
            <div className="p-3 rounded-lg bg-[#0B0E14] border border-slate-800 flex items-center justify-between text-xs">
              <span className="text-slate-400">
                Nuevo Consumo: <strong className="text-slate-100">{billingPreview.kwh} kWh</strong>
              </span>
              <span className="text-emerald-400 font-mono font-bold">
                {formatCurrency(billingPreview.montoFinal)}
              </span>
            </div>
          )}

          <div>
            <label className="block text-xs text-slate-400 mb-1">Motivo de Edición (Auditado) *</label>
            <input
              type="text"
              required
              minLength={5}
              value={motivoEdicion}
              onChange={(e) => setMotivoEdicion(e.target.value)}
              placeholder="Ej. Corrección de dígito verificado con fotografía"
              className="w-full px-3 py-2 bg-[#0B0E14] border border-slate-700 rounded-lg text-sm text-slate-100"
            />
          </div>

          <div>
            <label className="block text-xs text-slate-400 mb-1">Observación</label>
            <input
              type="text"
              value={observacion}
              onChange={(e) => setObservacion(e.target.value)}
              className="w-full px-3 py-2 bg-[#0B0E14] border border-slate-700 rounded-lg text-sm text-slate-100"
            />
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-slate-800">
            <Button type="button" variant="outline" onClick={onClose}>
              Cancelar
            </Button>
            <Button type="submit" disabled={saving || Boolean(kwhCalc.error)}>
              {saving ? 'Guardando...' : 'Guardar Corrección'}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}

/**
 * 2. Annul Receipt Modal (never deletes)
 */
export function AnnulConsumptionModal({
  isOpen,
  onClose,
  consumption,
}: {
  isOpen: boolean;
  onClose: () => void;
  consumption: ConsumptionRecord | null;
}) {
  const { user, userRole } = useAuth();
  const { confirm } = useConfirm();
  const [motivo, setMotivo] = useState('');
  const [submitting, setSubmitting] = useState(false);

  if (!isOpen || !consumption) return null;

  const handleAnnul = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !userRole) return;

    const ok = await confirm({
      title: 'Anular Recibo de Consumo',
      type: 'danger',
      confirmLabel: 'Anular Definitivamente',
      message: `¿Confirmas anular el recibo ${consumption.reciboNo} (${consumption.codigoSuministro} · ${consumption.mes})? El registro permanecerá en el historial con estado ANULADO.`,
    });
    if (!ok) return;

    setSubmitting(true);
    try {
      await annulConsumptionReading({
        consumption,
        motivoAnulacion: motivo,
        actor: { uid: user.uid, role: userRole, email: user.email || undefined },
      });
      toast.success(`Recibo ${consumption.reciboNo} anulado.`);
      setMotivo('');
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'No se pudo anular el recibo.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="glass-card w-full max-w-md border-red-500/30 shadow-2xl">
        <div className="px-6 py-4 border-b border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2 text-red-400">
            <Ban className="w-5 h-5" />
            <h3 className="text-base font-bold text-slate-100">
              Anular Recibo {consumption.reciboNo}
            </h3>
          </div>
          <button onClick={onClose} className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-800">
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={(e) => void handleAnnul(e)} className="p-6 space-y-4">
          <p className="text-xs text-slate-300">
            Los recibos nunca se eliminan físicamente. Al anularlo, el saldo pendiente pasará a S/ 0.00
            y quedará registrado en la bitácora de auditoría.
          </p>
          <div>
            <label className="block text-xs text-slate-400 mb-1">Motivo de Anulación (Obligatorio) *</label>
            <textarea
              required
              minLength={5}
              rows={3}
              value={motivo}
              onChange={(e) => setMotivo(e.target.value)}
              placeholder="Ej. Lectura duplicada o error en código de suministro..."
              className="w-full px-3 py-2 bg-[#0B0E14] border border-slate-700 rounded-lg text-sm text-slate-100"
            />
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={onClose}>
              Cancelar
            </Button>
            <Button type="submit" variant="danger" disabled={submitting}>
              {submitting ? 'Anulando...' : 'Confirmar Anulación'}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}

/**
 * 3. Collect Payment Modal (Cobranza)
 */
export function CollectPaymentModal({
  isOpen,
  onClose,
  consumption,
  client,
}: {
  isOpen: boolean;
  onClose: () => void;
  consumption: ConsumptionRecord | null;
  client: ClientRecord | null;
}) {
  const { user, userRole } = useAuth();
  const { confirm } = useConfirm();
  const [montoAbono, setMontoAbono] = useState('0');
  const [metodoPago, setMetodoPago] = useState<'EFECTIVO' | 'TRANSFERENCIA' | 'TARJETA'>('EFECTIVO');
  const [observacion, setObservacion] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (consumption) {
      setMontoAbono(String(consumption.saldo));
      setObservacion('');
    }
  }, [consumption]);

  if (!isOpen || !consumption) return null;

  const clienteNombre = getClientDisplayName(client);

  const handleCollect = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !userRole) return;

    const abono = Number(montoAbono);
    if (Number.isNaN(abono) || abono <= 0 || abono > consumption.saldo + 0.001) {
      toast.error(`Ingrese un monto válido hasta ${formatCurrency(consumption.saldo)}.`);
      return;
    }

    const ok = await confirm({
      title: 'Confirmar Cobro de Recibo',
      type: 'confirm',
      confirmLabel: 'Registrar Pago',
      message: `Se registrará un ingreso de ${formatCurrency(abono)} (${metodoPago}) para el recibo ${consumption.reciboNo} de ${clienteNombre}.`,
    });
    if (!ok) return;

    setSubmitting(true);
    try {
      const res = await collectConsumptionPayment({
        consumption,
        clienteNombre,
        montoAbono: abono,
        metodoPago,
        observacion,
        actor: { uid: user.uid, role: userRole, email: user.email || undefined },
      });
      toast.success(
        `Cobro registrado (${res.comprobantePago}) · Estado: ${res.nuevoEstado} · Saldo: ${formatCurrency(res.nuevoSaldo)}`
      );
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Error al registrar el cobro.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="glass-card w-full max-w-md border-slate-700/80 shadow-2xl">
        <div className="px-6 py-4 border-b border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2 text-emerald-400">
            <CreditCard className="w-5 h-5" />
            <div>
              <h3 className="text-base font-bold text-slate-100">Cobranza — {consumption.reciboNo}</h3>
              <p className="text-xs text-slate-400">
                {consumption.codigoSuministro} · {clienteNombre}
              </p>
            </div>
          </div>
          <button onClick={onClose} className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-800">
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={(e) => void handleCollect(e)} className="p-6 space-y-4">
          <div className="p-3.5 rounded-xl bg-[#0B0E14] border border-slate-800 grid grid-cols-2 gap-3 text-xs">
            <div>
              <span className="text-slate-400">Total Recibo</span>
              <p className="font-mono font-bold text-slate-200 text-sm">
                {formatCurrency(consumption.montoCalculado)}
              </p>
            </div>
            <div>
              <span className="text-slate-400">Saldo Pendiente</span>
              <p className="font-mono font-bold text-amber-400 text-sm">
                {formatCurrency(consumption.saldo)}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-slate-400 mb-1">Monto a Cobrar (S/) *</label>
              <input
                type="number"
                step="0.01"
                min="0.01"
                max={consumption.saldo}
                required
                value={montoAbono}
                onChange={(e) => setMontoAbono(e.target.value)}
                className="w-full px-3 py-2 bg-[#0B0E14] border border-slate-700 rounded-lg text-sm font-mono text-emerald-400 font-bold"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-400 mb-1">Método de Pago</label>
              <select
                value={metodoPago}
                onChange={(e) =>
                  setMetodoPago(e.target.value as 'EFECTIVO' | 'TRANSFERENCIA' | 'TARJETA')
                }
                className="w-full px-3 py-2 bg-[#0B0E14] border border-slate-700 rounded-lg text-sm text-slate-100"
              >
                <option value="EFECTIVO">Efectivo</option>
                <option value="TRANSFERENCIA">Transferencia</option>
                <option value="TARJETA">Tarjeta / POS</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs text-slate-400 mb-1">Observación (Opcional)</label>
            <input
              type="text"
              value={observacion}
              onChange={(e) => setObservacion(e.target.value)}
              placeholder="Ej. Pago en ventanilla comunal"
              className="w-full px-3 py-2 bg-[#0B0E14] border border-slate-700 rounded-lg text-sm text-slate-100"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t border-slate-800">
            <Button type="button" variant="outline" onClick={onClose}>
              Cancelar
            </Button>
            <Button type="submit" variant="success" disabled={submitting}>
              {submitting ? 'Registrando...' : 'Confirmar Pago'}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}

/**
 * 4. Evidence Preview Lightbox Modal
 */
export function EvidencePreviewModal({
  url,
  title,
  onClose,
}: {
  url: string | null;
  title: string;
  onClose: () => void;
}) {
  if (!url) return null;
  return (
    <div
      className="fixed inset-0 z-50 bg-black/85 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="glass-card max-w-2xl w-full p-4 border-slate-700 space-y-3"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-100">
            <ImageIcon className="w-4 h-4 text-[#3B82F6]" />
            <span>{title}</span>
          </div>
          <button onClick={onClose} className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-800">
            <X className="w-5 h-5" />
          </button>
        </div>
        <img
          src={url}
          alt={title}
          className="w-full max-h-[70vh] object-contain rounded-lg bg-slate-950"
        />
      </div>
    </div>
  );
}

/**
 * 5. Consumptions Excel Import Modal (<= 2000 rows, <= 5 MB, error preview)
 */
const MAX_IMPORT_BYTES = 5 * 1024 * 1024;
const MAX_IMPORT_ROWS = 2000;

export function ConsumptionsExcelImportModal({
  isOpen,
  onClose,
  suppliesByCode,
  existingConsumptions,
  settings,
  comites,
}: {
  isOpen: boolean;
  onClose: () => void;
  suppliesByCode: Map<string, SupplyInfoRecord>;
  existingConsumptions: ConsumptionRecord[];
  settings: GlobalSettings;
  comites: CommitteeEntity[];
}) {
  const { user, userRole } = useAuth();
  const { confirm } = useConfirm();
  const [fileName, setFileName] = useState('');
  const [validations, setValidations] = useState<ConsumptionImportValidation[]>([]);
  const [importing, setImporting] = useState(false);
  const [summary, setSummary] = useState<{
    open: boolean;
    total: number;
    success: number;
    errors: { row?: number; supply?: string; identifier?: string; message: string; type?: 'error' }[];
  }>({ open: false, total: 0, success: 0, errors: [] });

  if (!isOpen) return null;

  const validRows: ParsedConsumptionImportRow[] = validations
    .filter((v) => v.valid && v.parsed)
    .map((v) => v.parsed as ParsedConsumptionImportRow);
  const invalidRows = validations.filter((v) => !v.valid);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !userRole) return;

    if (file.size > MAX_IMPORT_BYTES) {
      toast.error('El archivo supera el máximo permitido de 5 MB.');
      return;
    }

    try {
      const XLSX = await import('xlsx');
      const buffer = await file.arrayBuffer();
      const wb = XLSX.read(buffer, { type: 'array' });
      const sheetName = wb.SheetNames[0];
      if (!sheetName) {
        toast.error('Archivo sin hojas.');
        return;
      }
      const rawRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets[sheetName], {
        defval: '',
      });
      if (rawRows.length === 0) {
        toast.error('La hoja está vacía.');
        return;
      }
      if (rawRows.length > MAX_IMPORT_ROWS) {
        toast.error(`Máximo ${MAX_IMPORT_ROWS} filas permitidas (tiene ${rawRows.length}).`);
        return;
      }

      const results = validateConsumptionImportRows({
        rawRows,
        suppliesByCode,
        existingConsumptions,
        actorRole: userRole,
      });

      setFileName(file.name);
      setValidations(results);
    } catch {
      toast.error('No se pudo procesar el archivo Excel.');
    }
  };

  const handleDownloadTemplate = () => {
    exportRowsToExcel(
      [
        {
          codigoSuministro: 'SUM-0001',
          mes: '2026-11',
          lecturaAnterior: 100,
          lecturaActual: 145,
          reinicioMedidor: 'NO',
          lecturaMaxima: '',
          observacion: 'Lectura normal',
        },
      ],
      'Plantilla_Lecturas',
      'Plantilla_Importacion_Lecturas_PACCHA.xlsx'
    );
  };

  const handleDownloadErrors = () => {
    exportRowsToExcel(
      invalidRows.map((r) => ({
        Fila: r.rowNumber,
        Suministro: r.supply,
        Mes: r.mes,
        Error: r.error || 'Error',
      })),
      'Errores_Lecturas',
      'Reporte_Errores_Lecturas.xlsx'
    );
  };

  const handleConfirm = async () => {
    if (!user || !userRole || validRows.length === 0) return;

    const ok = await confirm({
      title: 'Confirmar Importación Masiva de Lecturas',
      message: `Se registrarán ${validRows.length} lectura(s) válida(s) calculando tarifas y exoneraciones automáticamente.`,
      confirmLabel: 'Importar Lecturas',
    });
    if (!ok) return;

    setImporting(true);
    try {
      const res = await commitConsumptionsExcelImport({
        validRows,
        suppliesByCode,
        settings,
        comites,
        actor: { uid: user.uid, role: userRole, email: user.email || undefined },
      });

      const combinedErrors = [
        ...invalidRows.map((r) => ({
          row: r.rowNumber,
          supply: r.supply,
          identifier: r.mes,
          message: r.error || 'Error',
          type: 'error' as const,
        })),
        ...res.failedRows.map((f) => ({
          row: f.row,
          supply: f.supply,
          identifier: f.identifier,
          message: f.message,
          type: 'error' as const,
        })),
      ];

      setSummary({
        open: true,
        total: validations.length,
        success: res.successCount,
        errors: combinedErrors,
      });
      toast.success(`Importación completada: ${res.successCount} lectura(s) registrada(s).`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Error en importación.');
    } finally {
      setImporting(false);
    }
  };

  return (
    <>
      <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto">
        <div className="glass-card w-full max-w-3xl border-slate-700/80 shadow-2xl my-auto">
          <div className="px-6 py-4 border-b border-slate-800 flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <FileSpreadsheet className="w-5 h-5 text-[#10B981]" />
              <div>
                <h3 className="text-base font-bold text-slate-100">
                  Importación Masiva de Lecturas (Excel)
                </h3>
                <p className="text-xs text-slate-400">
                  Máximo 2000 filas y 5 MB · Validación previa antes de confirmar
                </p>
              </div>
            </div>
            <button onClick={onClose} className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-800">
              <X className="w-5 h-5" />
            </button>
          </div>

          <div className="p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 p-4 rounded-xl bg-[#0B0E14] border border-slate-800">
              <label className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#3B82F6] hover:bg-blue-500 text-white text-xs font-medium cursor-pointer">
                <Upload className="w-4 h-4" />
                <span>{fileName ? `Archivo: ${fileName}` : 'Seleccionar Archivo Excel'}</span>
                <input
                  type="file"
                  accept=".xlsx,.xls,.csv"
                  onChange={(e) => void handleFileChange(e)}
                  className="hidden"
                />
              </label>

              <Button type="button" variant="outline" size="sm" onClick={handleDownloadTemplate} className="gap-1.5">
                <Download className="w-3.5 h-3.5" />
                <span>Descargar Plantilla</span>
              </Button>
            </div>

            {validations.length > 0 && (
              <div className="space-y-3">
                <div className="grid grid-cols-3 gap-3 text-center">
                  <div className="p-3 rounded-lg bg-slate-900 border border-slate-800">
                    <div className="text-lg font-bold text-slate-100">{validations.length}</div>
                    <div className="text-[11px] text-slate-400">Total Leídas</div>
                  </div>
                  <div className="p-3 rounded-lg bg-emerald-500/10 border border-emerald-500/20">
                    <div className="text-lg font-bold text-emerald-400">{validRows.length}</div>
                    <div className="text-[11px] text-emerald-300">Válidas</div>
                  </div>
                  <div className="p-3 rounded-lg bg-red-500/10 border border-red-500/20">
                    <div className="text-lg font-bold text-red-400">{invalidRows.length}</div>
                    <div className="text-[11px] text-red-300">Con Errores</div>
                  </div>
                </div>

                {invalidRows.length > 0 && (
                  <div className="border border-red-500/30 rounded-xl overflow-hidden bg-slate-950/50">
                    <div className="px-4 py-2.5 bg-red-500/10 flex items-center justify-between">
                      <span className="text-xs font-semibold text-red-300 flex items-center gap-1.5">
                        <AlertTriangle className="w-4 h-4" />
                        <span>Errores detectados ({invalidRows.length})</span>
                      </span>
                      <Button type="button" variant="outline" size="sm" onClick={handleDownloadErrors} className="gap-1.5">
                        <Download className="w-3.5 h-3.5" />
                        <span>Descargar Reporte</span>
                      </Button>
                    </div>
                    <div className="max-h-48 overflow-y-auto divide-y divide-slate-800 text-xs">
                      {invalidRows.slice(0, 50).map((err) => (
                        <div key={err.rowNumber} className="px-4 py-2 flex items-start gap-3">
                          <span className="font-mono text-slate-400">Fila {err.rowNumber}</span>
                          <span className="font-mono text-blue-400">{err.supply || '—'}</span>
                          <span className="text-red-300">{err.error}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            <div className="flex justify-end gap-2 pt-3 border-t border-slate-800">
              <Button type="button" variant="outline" onClick={onClose}>
                Cerrar
              </Button>
              <Button
                type="button"
                variant="success"
                disabled={importing || validRows.length === 0}
                onClick={() => void handleConfirm()}
              >
                {importing
                  ? 'Importando...'
                  : `Confirmar Importación (${validRows.length} válidas)`}
              </Button>
            </div>
          </div>
        </div>
      </div>

      <ImportSummaryModal
        isOpen={summary.open}
        onClose={() => {
          setSummary((p) => ({ ...p, open: false }));
          onClose();
        }}
        title="Resumen de Importación de Lecturas"
        totalRecords={summary.total}
        successCount={summary.success}
        errorCount={summary.errors.length}
        errors={summary.errors}
      />
    </>
  );
}
