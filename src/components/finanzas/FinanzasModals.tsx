import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Ban,
  DollarSign,
  Eye,
  Lock,
  Plus,
  Scissors,
  Unlock,
  X,
} from 'lucide-react';
import { toast } from 'react-hot-toast';
import { Button, useConfirm } from '../ui';
import { useAuth } from '../../contexts/AuthContext';
import { formatCurrency } from '../../lib/utils';
import { formatLimaMonthLabel, getLimaMonthString } from '../../lib/timezone';
import { generateFinancialReceiptPDF } from '../../lib/receipts';
import {
  ClientRecord,
  getClientDisplayName,
  SupplyInfoRecord,
} from '../../services/clientsService';
import { ConsumptionRecord } from '../../services/consumptionsService';
import {
  annulTransactionWithReversal,
  closeMonthTransaction,
  collectConsumptionInFinanzas,
  collectFinePayment,
  createObservation,
  executeSupplyCut,
  FineRecord,
  markSupplyPreCorte,
  recordManualTransaction,
  reopenMonthTransaction,
  suggestPreCorteDeadlineLima,
  TransactionRecord,
} from '../../services/finanzasService';
import { calculateLateFeeMora } from '../../services/ledgerHelpers';
import { GlobalSettings } from '../../schemas';

export function ManualTransactionModal({
  isOpen,
  onClose,
  clients,
  supplies,
  defaultMode = 'INGRESO',
}: {
  isOpen: boolean;
  onClose: () => void;
  clients: ClientRecord[];
  supplies: SupplyInfoRecord[];
  defaultMode?: 'INGRESO' | 'EGRESO' | 'ADELANTO';
}) {
  const { user, userRole } = useAuth();
  const { confirm } = useConfirm();

  const [mode, setMode] = useState<'INGRESO' | 'EGRESO' | 'ADELANTO'>(defaultMode);
  const [categoria, setCategoria] = useState<
    | 'APORTE'
    | 'PAGO_EXTRAORDINARIO'
    | 'OTROS'
    | 'MANTENIMIENTO'
    | 'MATERIALES'
    | 'EQUIPOS'
    | 'ADMINISTRATIVOS'
  >('PAGO_EXTRAORDINARIO');
  const [monto, setMonto] = useState('');
  const [descripcion, setDescripcion] = useState('');
  const [destinatario, setDestinatario] = useState('');
  const [selectedSupplyCode, setSelectedSupplyCode] = useState('');
  const [metodoPago, setMetodoPago] = useState<'EFECTIVO' | 'TRANSFERENCIA' | 'TARJETA'>('EFECTIVO');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setMode(defaultMode);
      if (defaultMode === 'EGRESO') {
        setCategoria('MANTENIMIENTO');
      } else if (defaultMode === 'ADELANTO') {
        setCategoria('PAGO_EXTRAORDINARIO');
      } else {
        setCategoria('APORTE');
      }
      setMonto('');
      setDescripcion('');
      setDestinatario('');
      setSelectedSupplyCode('');
    }
  }, [isOpen, defaultMode]);

  if (!isOpen) return null;

  const selectedSupply = supplies.find((s) => s.codigoSuministro === selectedSupplyCode);
  const selectedClient = selectedSupply
    ? clients.find((c) => c.id === selectedSupply.titularActualId)
    : undefined;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !userRole) return;
    const numericAmount = Number(monto);
    if (Number.isNaN(numericAmount) || numericAmount <= 0) {
      toast.error('Ingrese un monto válido mayor a cero.');
      return;
    }
    if (mode === 'ADELANTO' && !selectedSupply) {
      toast.error('Seleccione el suministro para registrar el pago adelantado.');
      return;
    }

    const finalDesc =
      mode === 'ADELANTO' && selectedSupply
        ? `Pago adelantado suministro ${selectedSupply.codigoSuministro}${descripcion.trim() ? `: ${descripcion.trim()}` : ''}`
        : descripcion.trim();

    if (finalDesc.length < 3) {
      toast.error('Ingrese una descripción de al menos 3 caracteres.');
      return;
    }

    const ok = await confirm({
      title:
        mode === 'EGRESO'
          ? 'Confirmar Egreso Operativo'
          : mode === 'ADELANTO'
            ? 'Confirmar Pago Adelantado'
            : 'Confirmar Ingreso Extraordinario',
      message: `¿Confirmas registrar ${mode === 'EGRESO' ? 'un egreso' : 'un ingreso'} de ${formatCurrency(numericAmount)} (${categoria})?`,
    });
    if (!ok) return;

    setSaving(true);
    try {
      const resolvedDestinatario =
        destinatario.trim() || (selectedClient ? getClientDisplayName(selectedClient) : undefined);

      const res = await recordManualTransaction({
        tipo: mode === 'EGRESO' ? 'EGRESO' : 'INGRESO',
        categoria,
        monto: numericAmount,
        descripcion: finalDesc,
        destinatario: resolvedDestinatario,
        clientId: selectedClient?.id,
        codigoSuministro: selectedSupply?.codigoSuministro,
        metodoPago,
        esAdelanto: mode === 'ADELANTO',
        actor: { uid: user.uid, role: userRole, email: user.email || undefined },
      });

      toast.success(`Movimiento ${res.comprobante} registrado correctamente.`);
      generateFinancialReceiptPDF({
        comprobante: res.comprobante,
        fecha: new Date().toISOString(),
        tipo: mode === 'EGRESO' ? 'EGRESO' : 'INGRESO',
        categoria,
        destinatario: resolvedDestinatario || 'Caja Comunal Paccha',
        codigoSuministro: selectedSupply?.codigoSuministro,
        descripcion: finalDesc,
        metodoPago,
        montoTotal: numericAmount,
      });
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Error al registrar movimiento.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4 overflow-y-auto">
      <div className="w-full max-w-lg rounded-2xl bg-[#111622] border border-slate-800 shadow-2xl overflow-hidden my-auto">
        <div className="px-6 py-4 border-b border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <Plus className="w-5 h-5 text-[#3B82F6]" />
            <h3 className="text-base font-bold text-slate-100">
              {mode === 'EGRESO'
                ? 'Registrar Egreso Operativo'
                : mode === 'ADELANTO'
                  ? 'Registrar Pago Adelantado'
                  : 'Registrar Ingreso Extraordinario'}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="p-6 space-y-4">
          <div className="grid grid-cols-3 gap-2 p-1 rounded-lg bg-[#0B0E14] border border-slate-800">
            {(
              [
                ['INGRESO', 'Ingreso Extra'],
                ['ADELANTO', 'Adelanto'],
                ['EGRESO', 'Egreso'],
              ] as const
            ).map(([val, label]) => (
              <button
                key={val}
                type="button"
                onClick={() => {
                  setMode(val);
                  if (val === 'EGRESO') setCategoria('MANTENIMIENTO');
                  else if (val === 'ADELANTO') setCategoria('PAGO_EXTRAORDINARIO');
                  else setCategoria('APORTE');
                }}
                className={`py-2 px-3 rounded-md text-xs font-semibold transition-colors ${
                  mode === val
                    ? val === 'EGRESO'
                      ? 'bg-[#EF4444]/20 text-[#EF4444]'
                      : 'bg-[#10B981]/20 text-[#10B981]'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-slate-400 mb-1">Categoría *</label>
              <select
                value={categoria}
                onChange={(e) => setCategoria(e.target.value as typeof categoria)}
                className="w-full px-3 py-2 bg-[#0B0E14] border border-slate-700 rounded-lg text-sm text-slate-100"
              >
                {mode === 'EGRESO' ? (
                  <>
                    <option value="MANTENIMIENTO">Mantenimiento</option>
                    <option value="MATERIALES">Materiales / Repuestos</option>
                    <option value="EQUIPOS">Equipos</option>
                    <option value="ADMINISTRATIVOS">Gastos Administrativos</option>
                    <option value="OTROS">Otros Egresos</option>
                  </>
                ) : mode === 'ADELANTO' ? (
                  <>
                    <option value="PAGO_EXTRAORDINARIO">Pago Adelantado</option>
                    <option value="APORTE">Aporte Adelantado</option>
                  </>
                ) : (
                  <>
                    <option value="APORTE">Aporte Comunal</option>
                    <option value="PAGO_EXTRAORDINARIO">Ingreso Extraordinario</option>
                    <option value="OTROS">Otros Ingresos</option>
                  </>
                )}
              </select>
            </div>

            <div>
              <label className="block text-xs text-slate-400 mb-1">Método de Pago *</label>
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
          </div>

          {(mode === 'ADELANTO' || mode === 'INGRESO') && (
            <div>
              <label className="block text-xs text-slate-400 mb-1">
                Suministro asociado {mode === 'ADELANTO' ? '*' : '(opcional)'}
              </label>
              <select
                value={selectedSupplyCode}
                required={mode === 'ADELANTO'}
                onChange={(e) => setSelectedSupplyCode(e.target.value)}
                className="w-full px-3 py-2 bg-[#0B0E14] border border-slate-700 rounded-lg text-sm text-slate-100"
              >
                <option value="">-- Sin suministro vinculado --</option>
                {supplies.map((s) => {
                  const c = clients.find((cl) => cl.id === s.titularActualId);
                  return (
                    <option key={s.codigoSuministro} value={s.codigoSuministro}>
                      {s.codigoSuministro} — {c ? getClientDisplayName(c) : 'Sin titular'}
                    </option>
                  );
                })}
              </select>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-slate-400 mb-1">Importe (S/) *</label>
              <input
                type="number"
                step="0.01"
                min="0.1"
                required
                value={monto}
                onChange={(e) => setMonto(e.target.value)}
                placeholder="0.00"
                className="w-full px-3 py-2 bg-[#0B0E14] border border-slate-700 rounded-lg text-sm font-mono text-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-400 mb-1">
                {mode === 'EGRESO' ? 'Proveedor / Beneficiario' : 'Pagador / Remitente'}
              </label>
              <input
                type="text"
                maxLength={150}
                value={destinatario}
                onChange={(e) => setDestinatario(e.target.value)}
                placeholder={selectedClient ? getClientDisplayName(selectedClient) : 'Nombre o entidad'}
                className="w-full px-3 py-2 bg-[#0B0E14] border border-slate-700 rounded-lg text-sm text-slate-100"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs text-slate-400 mb-1">
              Descripción / Concepto {mode === 'ADELANTO' ? '(opcional)' : '*'}
            </label>
            <textarea
              rows={2}
              maxLength={280}
              required={mode !== 'ADELANTO'}
              value={descripcion}
              onChange={(e) => setDescripcion(e.target.value)}
              placeholder={
                mode === 'ADELANTO'
                  ? 'Ej. Adelanto a cuenta de futuros consumos'
                  : 'Detalle del ingreso o gasto operativo...'
              }
              className="w-full px-3 py-2 bg-[#0B0E14] border border-slate-700 rounded-lg text-sm text-slate-100"
            />
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-slate-800">
            <Button type="button" variant="outline" onClick={onClose}>
              Cancelar
            </Button>
            <Button type="submit" variant={mode === 'EGRESO' ? 'danger' : 'success'} disabled={saving}>
              {saving ? 'Registrando...' : 'Confirmar y Emitir Comprobante'}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}

export function CollectDebtWithMoraModal({
  isOpen,
  onClose,
  targetType,
  consumption,
  fine,
  clienteNombre,
  codigoSuministro,
  settings,
}: {
  isOpen: boolean;
  onClose: () => void;
  targetType: 'CONSUMO' | 'MULTA';
  consumption: ConsumptionRecord | null;
  fine: FineRecord | null;
  clienteNombre: string;
  codigoSuministro?: string;
  settings: GlobalSettings;
}) {
  const { user, userRole } = useAuth();
  const { confirm } = useConfirm();

  const [abonoCapital, setAbonoCapital] = useState('');
  const [applyMora, setApplyMora] = useState(false);
  const [montoMora, setMontoMora] = useState('0.00');
  const [metodoPago, setMetodoPago] = useState<'EFECTIVO' | 'TRANSFERENCIA' | 'TARJETA'>('EFECTIVO');
  const [observacion, setObservacion] = useState('');
  const [saving, setSaving] = useState(false);

  const pendingCapital =
    targetType === 'CONSUMO' && consumption
      ? Number(consumption.saldo ?? 0)
      : targetType === 'MULTA' && fine
        ? Number(fine.saldo ?? fine.monto ?? 0)
        : 0;

  const billingMonth =
    targetType === 'CONSUMO' && consumption
      ? consumption.mes
      : fine?.fecha.slice(0, 7) || getLimaMonthString();

  const moraEstimate = calculateLateFeeMora({
    mes: billingMonth,
    baseAmount: pendingCapital,
    diasGracia: settings.diasGracia,
    porcentajeMora: settings.porcentajeMora,
  });

  useEffect(() => {
    if (isOpen) {
      setAbonoCapital(pendingCapital.toFixed(2));
      setApplyMora(moraEstimate.isOverdue && moraEstimate.suggestedMora > 0);
      setMontoMora(moraEstimate.isOverdue ? moraEstimate.suggestedMora.toFixed(2) : '0.00');
      setMetodoPago('EFECTIVO');
      setObservacion('');
    }
  }, [isOpen, pendingCapital, moraEstimate.isOverdue, moraEstimate.suggestedMora]);

  if (!isOpen || (targetType === 'CONSUMO' && !consumption) || (targetType === 'MULTA' && !fine)) {
    return null;
  }

  const capitalNum = Math.max(0, Number(abonoCapital || 0));
  const moraNum = applyMora ? Math.max(0, Number(montoMora || 0)) : 0;
  const totalPagar = Number((capitalNum + moraNum).toFixed(2));
  const remainingAfter = Number(Math.max(0, pendingCapital - capitalNum).toFixed(2));

  const handleCollect = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !userRole) return;
    if (capitalNum <= 0 || capitalNum > pendingCapital + 0.001) {
      toast.error(`El abono debe ser mayor a 0 y no exceder ${formatCurrency(pendingCapital)}.`);
      return;
    }

    const ok = await confirm({
      title: targetType === 'CONSUMO' ? 'Confirmar Cobro de Consumo' : 'Confirmar Cobro de Multa',
      message: `¿Registrar pago de ${formatCurrency(capitalNum)} (capital)${moraNum > 0 ? ` + ${formatCurrency(moraNum)} (mora)` : ''} = ${formatCurrency(totalPagar)}? Saldo restante: ${formatCurrency(remainingAfter)}.`,
    });
    if (!ok) return;

    setSaving(true);
    try {
      if (targetType === 'CONSUMO' && consumption) {
        const res = await collectConsumptionInFinanzas({
          consumption,
          clienteNombre,
          montoAbono: capitalNum,
          montoMora: moraNum,
          metodoPago,
          observacion,
          actor: { uid: user.uid, role: userRole, email: user.email || undefined },
        });
        toast.success(`Cobro ${res.comprobantePago} registrado (${res.nuevoEstado}).`);
        generateFinancialReceiptPDF({
          comprobante: res.comprobantePago,
          fecha: new Date().toISOString(),
          tipo: 'INGRESO',
          categoria: 'CONSUMO',
          destinatario: clienteNombre,
          codigoSuministro: consumption.codigoSuministro,
          descripcion: `Cobro ${res.nuevoEstado === 'PAGADO' ? 'total' : 'parcial'} recibo ${consumption.reciboNo} (${consumption.mes})`,
          metodoPago,
          montoTotal: res.totalCobrado,
          montoMora: moraNum,
        });
      } else if (targetType === 'MULTA' && fine) {
        const res = await collectFinePayment({
          fine,
          clienteNombre,
          codigoSuministro,
          montoAbono: capitalNum,
          montoMora: moraNum,
          metodoPago,
          observacion,
          actor: { uid: user.uid, role: userRole, email: user.email || undefined },
        });
        toast.success(`Multa cobrada (${res.comprobantePago} · ${res.nuevoEstado}).`);
        generateFinancialReceiptPDF({
          comprobante: res.comprobantePago,
          fecha: new Date().toISOString(),
          tipo: 'INGRESO',
          categoria: 'MULTA',
          destinatario: clienteNombre,
          codigoSuministro,
          descripcion: `Cobro de multa: ${fine.motivo}`,
          metodoPago,
          montoTotal: res.totalCobrado,
          montoMora: moraNum,
        });
      }
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Error al procesar cobro.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4">
      <div className="w-full max-w-lg rounded-2xl bg-[#111622] border border-slate-800 shadow-2xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <DollarSign className="w-5 h-5 text-[#10B981]" />
            <h3 className="text-base font-bold text-slate-100">
              {targetType === 'CONSUMO'
                ? `Cobrar Recibo ${consumption?.reciboNo}`
                : 'Cobrar Multa (Pago Parcial o Total)'}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={(e) => void handleCollect(e)} className="p-6 space-y-4">
          <div className="p-3.5 rounded-xl bg-[#0B0E14] border border-slate-800 text-xs space-y-1">
            <p className="font-semibold text-slate-100">{clienteNombre}</p>
            <p className="text-slate-400">
              {codigoSuministro ? `Suministro ${codigoSuministro} · ` : ''}
              Saldo pendiente actual:{' '}
              <span className="font-mono font-bold text-amber-400">
                {formatCurrency(pendingCapital)}
              </span>
            </p>
            {moraEstimate.isOverdue && (
              <p className="text-amber-300">
                Venció el {moraEstimate.dueDateStr} ({moraEstimate.daysOverdue} días de atraso · Mora{' '}
                {settings.porcentajeMora}% sugerida: {formatCurrency(moraEstimate.suggestedMora)})
              </p>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-slate-400 mb-1">
                Abono al Capital (S/) — Parcial o Total *
              </label>
              <input
                type="number"
                step="0.01"
                min="0.1"
                max={pendingCapital}
                required
                value={abonoCapital}
                onChange={(e) => setAbonoCapital(e.target.value)}
                className="w-full px-3 py-2 bg-[#0B0E14] border border-slate-700 rounded-lg text-sm font-mono text-slate-100"
              />
            </div>

            <div>
              <label className="block text-xs text-slate-400 mb-1">Método de Pago *</label>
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
          </div>

          {/* Separate Mora Section */}
          <div className="p-3.5 rounded-xl bg-[#0B0E14] border border-slate-800 space-y-2.5">
            <label className="flex items-center justify-between gap-3 cursor-pointer text-xs">
              <span className="text-slate-200 font-medium">
                Aplicar mora por atraso ({settings.porcentajeMora}% · {settings.diasGracia} días de gracia)
              </span>
              <input
                type="checkbox"
                checked={applyMora}
                onChange={(e) => {
                  const checked = e.target.checked;
                  setApplyMora(checked);
                  if (checked && Number(montoMora) === 0) {
                    setMontoMora(moraEstimate.suggestedMora.toFixed(2));
                  }
                }}
                className="w-4 h-4 rounded border-slate-600 text-amber-500"
              />
            </label>

            {applyMora && (
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">
                  Monto de Mora separado (S/)
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={montoMora}
                  onChange={(e) => setMontoMora(e.target.value)}
                  className="w-full px-3 py-1.5 bg-slate-900 border border-amber-500/40 rounded-lg text-sm font-mono text-amber-300"
                />
              </div>
            )}
          </div>

          {/* Breakdown Summary */}
          <div className="p-3.5 rounded-xl bg-slate-900/70 border border-slate-800 text-xs space-y-1.5 font-mono tabular-nums">
            <div className="flex justify-between text-slate-300">
              <span>Capital abonado:</span>
              <span>{formatCurrency(capitalNum)}</span>
            </div>
            <div className="flex justify-between text-amber-300">
              <span>Mora (separada):</span>
              <span>{formatCurrency(moraNum)}</span>
            </div>
            <div className="flex justify-between text-emerald-400 font-bold text-sm pt-1 border-t border-slate-800">
              <span>Total a cobrar en caja:</span>
              <span>{formatCurrency(totalPagar)}</span>
            </div>
            <div className="flex justify-between text-slate-400">
              <span>Saldo pendiente tras cobro:</span>
              <span>{formatCurrency(remainingAfter)}</span>
            </div>
          </div>

          <div>
            <label className="block text-xs text-slate-400 mb-1">Observación (opcional)</label>
            <input
              type="text"
              maxLength={250}
              value={observacion}
              onChange={(e) => setObservacion(e.target.value)}
              placeholder="Ej. Pago parcial cuota 1"
              className="w-full px-3 py-2 bg-[#0B0E14] border border-slate-700 rounded-lg text-sm text-slate-100"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t border-slate-800">
            <Button type="button" variant="outline" onClick={onClose}>
              Cancelar
            </Button>
            <Button type="submit" variant="success" disabled={saving}>
              {saving ? 'Procesando...' : 'Registrar Cobro'}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}

export function AnnulTransactionModal({
  txItem,
  onClose,
}: {
  txItem: TransactionRecord | null;
  onClose: () => void;
}) {
  const { user, userRole } = useAuth();
  const { confirm } = useConfirm();
  const [motivo, setMotivo] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setMotivo('');
  }, [txItem]);

  if (!txItem) return null;

  const handleAnnul = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !userRole) return;
    if (motivo.trim().length < 5) {
      toast.error('El motivo de anulación debe tener al menos 5 caracteres.');
      return;
    }

    const ok = await confirm({
      title: 'Confirmar Anulación con Reversa',
      message: `Se marcará ${txItem.comprobante} como ANULADO y se generará automáticamente una transacción de reversa vinculada por ${formatCurrency(txItem.monto)}.`,
      type: 'danger',
    });
    if (!ok) return;

    setSaving(true);
    try {
      const res = await annulTransactionWithReversal({
        transaction: txItem,
        motivoAnulacion: motivo,
        actor: { uid: user.uid, role: userRole, email: user.email || undefined },
      });
      toast.success(`Transacción anulada. Reversa emitida: ${res.reversalComprobante}.`);
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Error al anular transacción.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4">
      <div className="w-full max-w-md rounded-2xl bg-[#111622] border border-slate-800 shadow-2xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2 text-[#EF4444]">
            <Ban className="w-5 h-5" />
            <h3 className="text-base font-bold text-slate-100">Anular Movimiento {txItem.comprobante}</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={(e) => void handleAnnul(e)} className="p-6 space-y-4">
          <div className="p-3 rounded-lg bg-[#EF4444]/10 border border-[#EF4444]/30 text-xs text-red-200 space-y-1">
            <p>
              <strong>Nunca se eliminan movimientos.</strong> El registro original quedará tachado como
              ANULADO y se creará una transacción de reversa por{' '}
              <span className="font-mono font-bold">{formatCurrency(txItem.monto)}</span>.
            </p>
          </div>

          <div>
            <label className="block text-xs text-slate-400 mb-1">Motivo de anulación obligatorio *</label>
            <textarea
              rows={3}
              required
              minLength={5}
              maxLength={300}
              value={motivo}
              onChange={(e) => setMotivo(e.target.value)}
              placeholder="Describa el motivo exacto de la anulación..."
              className="w-full px-3 py-2 bg-[#0B0E14] border border-slate-700 rounded-lg text-sm text-slate-100"
            />
          </div>

          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={onClose}>
              Cancelar
            </Button>
            <Button type="submit" variant="danger" disabled={saving}>
              {saving ? 'Anulando...' : 'Anular y Generar Reversa'}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}

export function ObservationQuickModal({
  txItem,
  onClose,
}: {
  txItem: TransactionRecord | null;
  onClose: () => void;
}) {
  const { user, userRole } = useAuth();
  const [titulo, setTitulo] = useState('');
  const [severidad, setSeveridad] = useState<'BAJA' | 'MEDIA' | 'ALTA' | 'CRITICA'>('MEDIA');
  const [detalle, setDetalle] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (txItem) {
      setTitulo(`Observación en movimiento ${txItem.comprobante}`);
      setSeveridad('MEDIA');
      setDetalle('');
    }
  }, [txItem]);

  if (!txItem) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !userRole) return;
    setSaving(true);
    try {
      await createObservation(
        {
          titulo,
          moduloAfectado: 'FINANZAS',
          referenciaId: txItem.comprobante,
          detalle,
          severidad,
        },
        { uid: user.uid, role: userRole, email: user.email || undefined }
      );
      toast.success('Observación de fiscalización registrada en /observaciones.');
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Error al registrar observación.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4">
      <div className="w-full max-w-md rounded-2xl bg-[#111622] border border-slate-800 shadow-2xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2 text-amber-400">
            <Eye className="w-5 h-5" />
            <h3 className="text-base font-bold text-slate-100">Observar Movimiento</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="p-6 space-y-4">
          <div className="text-xs text-slate-400">
            Referencia: <span className="font-mono text-slate-200">{txItem.comprobante}</span> ·{' '}
            {formatCurrency(txItem.monto)}
          </div>

          <div>
            <label className="block text-xs text-slate-400 mb-1">Título *</label>
            <input
              type="text"
              required
              minLength={4}
              maxLength={160}
              value={titulo}
              onChange={(e) => setTitulo(e.target.value)}
              className="w-full px-3 py-2 bg-[#0B0E14] border border-slate-700 rounded-lg text-sm text-slate-100"
            />
          </div>

          <div>
            <label className="block text-xs text-slate-400 mb-1">Severidad *</label>
            <select
              value={severidad}
              onChange={(e) => setSeveridad(e.target.value as typeof severidad)}
              className="w-full px-3 py-2 bg-[#0B0E14] border border-slate-700 rounded-lg text-sm text-slate-100"
            >
              <option value="BAJA">BAJA</option>
              <option value="MEDIA">MEDIA</option>
              <option value="ALTA">ALTA</option>
              <option value="CRITICA">CRÍTICA</option>
            </select>
          </div>

          <div>
            <label className="block text-xs text-slate-400 mb-1">Detalle de la discrepancia *</label>
            <textarea
              rows={3}
              required
              minLength={10}
              maxLength={2000}
              value={detalle}
              onChange={(e) => setDetalle(e.target.value)}
              placeholder="Describe la diferencia detectada en conciliación o respaldo..."
              className="w-full px-3 py-2 bg-[#0B0E14] border border-slate-700 rounded-lg text-sm text-slate-100"
            />
          </div>

          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={onClose}>
              Cancelar
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? 'Guardando...' : 'Registrar Observación'}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}

export function ServiceCutModal({
  supply,
  clientName,
  step,
  onClose,
}: {
  supply: SupplyInfoRecord | null;
  clientName: string;
  step: 'PRE_CORTE' | 'CORTADO' | null;
  onClose: () => void;
}) {
  const { user, userRole } = useAuth();
  const { confirm } = useConfirm();
  const [fechaLimite, setFechaLimite] = useState(suggestPreCorteDeadlineLima(5));
  const [observacion, setObservacion] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setFechaLimite(suggestPreCorteDeadlineLima(5));
    setObservacion('');
  }, [supply, step]);

  if (!supply || !step) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !userRole) return;
    const ok = await confirm({
      title: step === 'PRE_CORTE' ? 'Notificar Pre-Corte' : 'Ejecutar Corte de Servicio',
      message:
        step === 'PRE_CORTE'
          ? `¿Pasar suministro ${supply.codigoSuministro} (${clientName}) a PRE-CORTE con fecha límite ${fechaLimite}?`
          : `¿Ejecutar el corte definitivo del suministro ${supply.codigoSuministro} (${clientName})?`,
      type: step === 'CORTADO' ? 'danger' : 'warning',
    });
    if (!ok) return;

    setSaving(true);
    try {
      if (step === 'PRE_CORTE') {
        await markSupplyPreCorte({
          supply,
          fechaLimite,
          observacion,
          actor: { uid: user.uid, role: userRole, email: user.email || undefined },
        });
        toast.success(`Suministro ${supply.codigoSuministro} notificado en PRE-CORTE.`);
      } else {
        await executeSupplyCut({
          supply,
          motivoCorte: observacion,
          actor: { uid: user.uid, role: userRole, email: user.email || undefined },
        });
        toast.success(`Suministro ${supply.codigoSuministro} pasado a estado CORTADO.`);
      }
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Error al actualizar estado de corte.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4">
      <div className="w-full max-w-md rounded-2xl bg-[#111622] border border-slate-800 shadow-2xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2">
            {step === 'PRE_CORTE' ? (
              <AlertTriangle className="w-5 h-5 text-amber-400" />
            ) : (
              <Scissors className="w-5 h-5 text-[#EF4444]" />
            )}
            <h3 className="text-base font-bold text-slate-100">
              {step === 'PRE_CORTE' ? 'Notificar Pre-Corte' : 'Ejecutar Corte Definitivo'}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="p-6 space-y-4">
          <div className="p-3 rounded-lg bg-[#0B0E14] border border-slate-800 text-xs space-y-1">
            <p className="font-semibold text-slate-100">{clientName}</p>
            <p className="font-mono text-slate-400">Suministro: {supply.codigoSuministro}</p>
          </div>

          {step === 'PRE_CORTE' && (
            <div>
              <label className="block text-xs text-slate-400 mb-1">Fecha Límite de Pago *</label>
              <input
                type="date"
                required
                value={fechaLimite}
                onChange={(e) => setFechaLimite(e.target.value)}
                className="w-full px-3 py-2 bg-[#0B0E14] border border-slate-700 rounded-lg text-sm font-mono text-slate-100"
              />
            </div>
          )}

          <div>
            <label className="block text-xs text-slate-400 mb-1">
              {step === 'PRE_CORTE'
                ? 'Registro de notificación entregada *'
                : 'Motivo / Acta de corte ejecutado *'}
            </label>
            <textarea
              rows={3}
              required
              minLength={5}
              maxLength={280}
              value={observacion}
              onChange={(e) => setObservacion(e.target.value)}
              placeholder={
                step === 'PRE_CORTE'
                  ? 'Ej. Aviso escrito entregado en domicilio bajo puerta...'
                  : 'Ej. Corte efectuado en acometida tras vencer fecha límite sin pago...'
              }
              className="w-full px-3 py-2 bg-[#0B0E14] border border-slate-700 rounded-lg text-sm text-slate-100"
            />
          </div>

          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={onClose}>
              Cancelar
            </Button>
            <Button
              type="submit"
              variant={step === 'CORTADO' ? 'danger' : 'primary'}
              disabled={saving}
            >
              {saving
                ? 'Guardando...'
                : step === 'PRE_CORTE'
                  ? 'Registrar Pre-Corte'
                  : 'Confirmar Corte'}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}

export function CierreMonthActionModal({
  mode,
  mes,
  transactions,
  consumptions,
  supplies,
  onClose,
}: {
  mode: 'CLOSE' | 'REOPEN' | null;
  mes: string;
  transactions: TransactionRecord[];
  consumptions: ConsumptionRecord[];
  supplies: SupplyInfoRecord[];
  onClose: () => void;
}) {
  const { user, userRole } = useAuth();
  const { confirm } = useConfirm();
  const [text, setText] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setText('');
  }, [mode, mes]);

  if (!mode) return null;

  const validTxs = transactions.filter((t) => {
    const tMes = t.mes || t.fecha.slice(0, 7);
    return tMes === mes && t.estado === 'VIGENTE' && !t.esReversa;
  });
  const totalIngresos = validTxs
    .filter((t) => t.tipo === 'INGRESO')
    .reduce((acc, t) => acc + Number(t.monto || 0), 0);
  const totalEgresos = validTxs
    .filter((t) => t.tipo === 'EGRESO')
    .reduce((acc, t) => acc + Number(t.monto || 0), 0);
  const saldoFinal = totalIngresos - totalEgresos;
  const morosidad = consumptions
    .filter((c) => c.estadoPago === 'PENDIENTE' || c.estadoPago === 'PARCIAL')
    .reduce((acc, c) => acc + Number(c.saldo || 0), 0);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !userRole) return;
    if (mode === 'REOPEN' && text.trim().length < 5) {
      toast.error('El motivo de reapertura es obligatorio (mínimo 5 caracteres).');
      return;
    }

    const ok = await confirm({
      title:
        mode === 'CLOSE'
          ? `Cerrar Mes ${formatLimaMonthLabel(mes)}`
          : `Reabrir Mes ${formatLimaMonthLabel(mes)}`,
      message:
        mode === 'CLOSE'
          ? `Un mes cerrado bloqueará crear, editar y anular movimientos del período ${mes}. ¿Confirmas el cierre?`
          : `¿Confirmas reabrir el mes ${mes}? Esta acción quedará auditada.`,
      type: mode === 'CLOSE' ? 'danger' : 'warning',
    });
    if (!ok) return;

    setSaving(true);
    try {
      if (mode === 'CLOSE') {
        await closeMonthTransaction({
          mes,
          transactions,
          consumptions,
          supplies,
          observaciones: text,
          actor: { uid: user.uid, role: userRole, email: user.email || undefined },
        });
        toast.success(`Cierre mensual de ${mes} registrado correctamente.`);
      } else {
        await reopenMonthTransaction({
          mes,
          motivoReapertura: text,
          actor: { uid: user.uid, role: userRole, email: user.email || undefined },
        });
        toast.success(`Mes ${mes} reabierto por Administración.`);
      }
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Error al procesar cierre mensual.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4">
      <div className="w-full max-w-md rounded-2xl bg-[#111622] border border-slate-800 shadow-2xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2">
            {mode === 'CLOSE' ? (
              <Lock className="w-5 h-5 text-amber-400" />
            ) : (
              <Unlock className="w-5 h-5 text-[#3B82F6]" />
            )}
            <h3 className="text-base font-bold text-slate-100">
              {mode === 'CLOSE' ? `Cerrar Mes (${mes})` : `Reabrir Mes (${mes})`}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="p-6 space-y-4">
          {mode === 'CLOSE' && (
            <div className="p-3.5 rounded-xl bg-[#0B0E14] border border-slate-800 text-xs font-mono space-y-1.5 tabular-nums">
              <div className="flex justify-between text-emerald-400">
                <span>Ingresos del mes:</span>
                <span>{formatCurrency(totalIngresos)}</span>
              </div>
              <div className="flex justify-between text-red-400">
                <span>Egresos del mes:</span>
                <span>{formatCurrency(totalEgresos)}</span>
              </div>
              <div className="flex justify-between text-slate-100 font-bold border-t border-slate-800 pt-1">
                <span>Saldo final:</span>
                <span>{formatCurrency(saldoFinal)}</span>
              </div>
              <div className="flex justify-between text-amber-400">
                <span>Morosidad acumulada:</span>
                <span>{formatCurrency(morosidad)}</span>
              </div>
            </div>
          )}

          <div>
            <label className="block text-xs text-slate-400 mb-1">
              {mode === 'CLOSE'
                ? 'Observaciones del cierre (opcional)'
                : 'Motivo de reapertura auditado (obligatorio) *'}
            </label>
            <textarea
              rows={3}
              required={mode === 'REOPEN'}
              minLength={mode === 'REOPEN' ? 5 : 0}
              maxLength={450}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder={
                mode === 'CLOSE'
                  ? 'Notas de arqueo o conciliación...'
                  : 'Explique la razón por la que se reabre este período cerrado...'
              }
              className="w-full px-3 py-2 bg-[#0B0E14] border border-slate-700 rounded-lg text-sm text-slate-100"
            />
          </div>

          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={onClose}>
              Cancelar
            </Button>
            <Button type="submit" variant={mode === 'CLOSE' ? 'primary' : 'success'} disabled={saving}>
              {saving
                ? 'Procesando...'
                : mode === 'CLOSE'
                  ? 'Cerrar Mes Definitivamente'
                  : 'Reabrir Período'}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}
