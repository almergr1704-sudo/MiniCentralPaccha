import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowRightLeft,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Gauge,
  History,
  Save,
  Upload,
  X,
} from 'lucide-react';
import { toast } from 'react-hot-toast';
import { useAuth } from '../../contexts/AuthContext';
import { Badge, Button, ImportSummaryModal, useConfirm } from '../ui';
import { formatCurrency, normalizarNombreApellido } from '../../lib/utils';
import { formatLimaDateTime } from '../../lib/timezone';
import { exportMultiSheetExcel, exportRowsToExcel } from '../../lib/exportUtils';
import {
  checkPendingDebt,
  ClientImportRowValidation,
  ClientRecord,
  commitClientsExcelImport,
  fetchSupplyTitularesHistory,
  getClientDisplayName,
  MedidorRecord,
  ParsedImportClientRow,
  replaceMeterTransaction,
  SupplyInfoRecord,
  SupplyTitularRecord,
  transferSupplyTransaction,
  updateClientAndSupply,
  validateClientImportRows,
} from '../../services/clientsService';

/**
 * 1. Edit Client & Supply Modal
 */
export function ClientEditModal({
  isOpen,
  onClose,
  client,
  supply,
}: {
  isOpen: boolean;
  onClose: () => void;
  client: ClientRecord | null;
  supply: SupplyInfoRecord | null;
}) {
  const { user, userRole } = useAuth();
  const { confirm } = useConfirm();
  const [telefono, setTelefono] = useState('');
  const [correo, setCorreo] = useState('');
  const [nombres, setNombres] = useState('');
  const [apellidoPaterno, setApellidoPaterno] = useState('');
  const [apellidoMaterno, setApellidoMaterno] = useState('');
  const [razonSocial, setRazonSocial] = useState('');
  const [estado, setEstado] = useState<'ACTIVO' | 'INACTIVO' | 'PRE_CORTE' | 'CORTADO'>('ACTIVO');
  const [faseSuministro, setFaseSuministro] = useState<'MONOFASICO' | 'TRIFASICO'>('MONOFASICO');
  const [sector, setSector] = useState('');
  const [nombreVia, setNombreVia] = useState('');
  const [numeroDireccion, setNumeroDireccion] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (client) {
      setTelefono(client.telefono || '');
      setCorreo(client.correo || '');
      setNombres(client.nombres || '');
      if (client.apellidoPaterno || client.apellidoMaterno) {
        setApellidoPaterno(client.apellidoPaterno || '');
        setApellidoMaterno(client.apellidoMaterno || '');
      } else if (client.apellidos) {
        const parts = client.apellidos.trim().split(/\s+/);
        setApellidoPaterno(parts[0] || '');
        setApellidoMaterno(parts.slice(1).join(' ') || '');
      } else {
        setApellidoPaterno('');
        setApellidoMaterno('');
      }
      setRazonSocial(client.razonSocial || '');
      setEstado(supply?.estado || client.estado);
      setFaseSuministro(supply?.faseSuministro || 'MONOFASICO');
      setSector(supply?.direccionPropia?.sector || client.direccion?.sector || '');
      setNombreVia(supply?.direccionPropia?.nombreVia || client.direccion?.nombreVia || '');
      setNumeroDireccion(
        supply?.direccionPropia?.numeroDireccion || client.direccion?.numeroDireccion || 'S/N'
      );
    }
  }, [client, supply]);

  if (!isOpen || !client) return null;

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !userRole) return;

    if (client.tipoPersona === 'PERSONA') {
      if (!nombres.trim() || !apellidoPaterno.trim() || !apellidoMaterno.trim()) {
        toast.error('Ingrese nombres, apellido paterno y apellido materno.');
        return;
      }
    } else if (!razonSocial.trim()) {
      toast.error('Ingrese la razón social.');
      return;
    }

    const ok = await confirm({
      title: 'Guardar cambios del registro',
      message: `¿Confirmas actualizar los datos de ${getClientDisplayName(client)}?`,
    });
    if (!ok) return;

    setSaving(true);
    try {
      const updatedAddr = {
        tipoVia: client.direccion.tipoVia,
        nombreVia: nombreVia.trim(),
        numeroDireccion: numeroDireccion.trim() || 'S/N',
        sector: sector.trim(),
        referenciaDireccion: client.direccion.referenciaDireccion || '',
      };

      const normPaterno = normalizarNombreApellido(apellidoPaterno);
      const normMaterno = normalizarNombreApellido(apellidoMaterno);
      const derivedApellidos = normalizarNombreApellido(`${normPaterno} ${normMaterno}`);

      await updateClientAndSupply({
        clientId: client.id,
        clientPatch: {
          ...(client.tipoPersona === 'PERSONA'
            ? {
                nombres: normalizarNombreApellido(nombres),
                apellidoPaterno: normPaterno,
                apellidoMaterno: normMaterno,
                apellidos: derivedApellidos,
              }
            : { razonSocial: razonSocial.trim().toUpperCase() }),
          telefono: telefono.trim(),
          correo: correo.trim(),
          estado,
          direccion: updatedAddr,
        },
        codigoSuministro: supply?.codigoSuministro,
        supplyPatch: supply
          ? {
              faseSuministro,
              estado,
              direccionPropia: updatedAddr,
            }
          : undefined,
        actor: { uid: user.uid, role: userRole, email: user.email || undefined },
      });
      toast.success('Datos actualizados correctamente.');
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'No se pudo actualizar.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="glass-card w-full max-w-xl border-slate-700/80 shadow-2xl">
        <div className="px-6 py-4 border-b border-slate-800 flex items-center justify-between">
          <div>
            <h3 className="text-base font-bold text-slate-100">Editar Titular / Suministro</h3>
            <p className="text-xs text-slate-400 font-mono">
              {supply ? `Suministro ${supply.codigoSuministro}` : `Cliente ${client.dniRuc}`}
            </p>
          </div>
          <button onClick={onClose} className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-800">
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={(e) => void handleSave(e)} className="p-6 space-y-4">
          {client.tipoPersona === 'PERSONA' ? (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs text-slate-400 mb-1">Nombres *</label>
                <input
                  type="text"
                  required
                  value={nombres}
                  onChange={(e) => setNombres(e.target.value)}
                  className="w-full px-3 py-2 bg-[#0B0E14] border border-slate-700 rounded-lg text-sm text-slate-100"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-400 mb-1">Apellido Paterno *</label>
                <input
                  type="text"
                  required
                  value={apellidoPaterno}
                  onChange={(e) => setApellidoPaterno(e.target.value)}
                  className="w-full px-3 py-2 bg-[#0B0E14] border border-slate-700 rounded-lg text-sm text-slate-100"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-400 mb-1">Apellido Materno *</label>
                <input
                  type="text"
                  required
                  value={apellidoMaterno}
                  onChange={(e) => setApellidoMaterno(e.target.value)}
                  className="w-full px-3 py-2 bg-[#0B0E14] border border-slate-700 rounded-lg text-sm text-slate-100"
                />
              </div>
            </div>
          ) : (
            <div>
              <label className="block text-xs text-slate-400 mb-1">Razón Social *</label>
              <input
                type="text"
                required
                value={razonSocial}
                onChange={(e) => setRazonSocial(e.target.value)}
                className="w-full px-3 py-2 bg-[#0B0E14] border border-slate-700 rounded-lg text-sm text-slate-100"
              />
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-slate-400 mb-1">Teléfono</label>
              <input
                type="text"
                required
                value={telefono}
                onChange={(e) => setTelefono(e.target.value)}
                className="w-full px-3 py-2 bg-[#0B0E14] border border-slate-700 rounded-lg text-sm text-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-400 mb-1">Correo</label>
              <input
                type="email"
                value={correo}
                onChange={(e) => setCorreo(e.target.value)}
                className="w-full px-3 py-2 bg-[#0B0E14] border border-slate-700 rounded-lg text-sm text-slate-100"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="sm:col-span-2">
              <label className="block text-xs text-slate-400 mb-1">Vía</label>
              <input
                type="text"
                required
                value={nombreVia}
                onChange={(e) => setNombreVia(e.target.value)}
                className="w-full px-3 py-2 bg-[#0B0E14] border border-slate-700 rounded-lg text-sm text-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-400 mb-1">Sector</label>
              <input
                type="text"
                required
                value={sector}
                onChange={(e) => setSector(e.target.value)}
                className="w-full px-3 py-2 bg-[#0B0E14] border border-slate-700 rounded-lg text-sm text-slate-100"
              />
            </div>
          </div>

          {supply && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-slate-400 mb-1">Fase Suministro</label>
                <select
                  value={faseSuministro}
                  onChange={(e) => setFaseSuministro(e.target.value as 'MONOFASICO' | 'TRIFASICO')}
                  className="w-full px-3 py-2 bg-[#0B0E14] border border-slate-700 rounded-lg text-sm text-slate-100"
                >
                  <option value="MONOFASICO">MONOFÁSICO</option>
                  <option value="TRIFASICO">TRIFÁSICO</option>
                </select>
              </div>
              <div>
                <label className="block text-xs text-slate-400 mb-1">Estado</label>
                <select
                  value={estado}
                  onChange={(e) =>
                    setEstado(e.target.value as 'ACTIVO' | 'INACTIVO' | 'PRE_CORTE' | 'CORTADO')
                  }
                  className="w-full px-3 py-2 bg-[#0B0E14] border border-slate-700 rounded-lg text-sm text-slate-100"
                >
                  <option value="ACTIVO">ACTIVO</option>
                  {(supply?.estado === 'PRE_CORTE' || supply?.estado === 'CORTADO') && (
                    <option value="PRE_CORTE">PRE-CORTE</option>
                  )}
                  {(supply?.estado === 'PRE_CORTE' || supply?.estado === 'CORTADO') && (
                    <option value="CORTADO">CORTADO</option>
                  )}
                  <option value="INACTIVO">INACTIVO</option>
                </select>
              </div>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-3 border-t border-slate-800">
            <Button type="button" variant="outline" onClick={onClose}>
              Cancelar
            </Button>
            <Button type="submit" disabled={saving} className="gap-1.5">
              <Save className="w-4 h-4" />
              <span>{saving ? 'Guardando...' : 'Guardar Cambios'}</span>
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}

/**
 * 2. Supply Transfer Modal
 */
export function TransferSupplyModal({
  isOpen,
  onClose,
  supply,
  currentClient,
  allClients,
}: {
  isOpen: boolean;
  onClose: () => void;
  supply: SupplyInfoRecord | null;
  currentClient: ClientRecord | null;
  allClients: ClientRecord[];
}) {
  const { user, userRole } = useAuth();
  const { confirm } = useConfirm();
  const [debtCheck, setDebtCheck] = useState<{
    loading: boolean;
    totalDebt: number;
    detail: string;
  }>({ loading: false, totalDebt: 0, detail: '' });

  const [targetMode, setTargetMode] = useState<'EXISTING' | 'NEW'>('EXISTING');
  const [existingTargetClientId, setExistingTargetClientId] = useState('');
  const [tipoPersona, setTipoPersona] = useState<'PERSONA' | 'EMPRESA'>('PERSONA');
  const [nombres, setNombres] = useState('');
  const [apellidoPaterno, setApellidoPaterno] = useState('');
  const [apellidoMaterno, setApellidoMaterno] = useState('');
  const [razonSocial, setRazonSocial] = useState('');
  const [dniRuc, setDniRuc] = useState('');
  const [telefono, setTelefono] = useState('');
  const [motivoCambio, setMotivoCambio] = useState('Transferencia de titularidad de predio');
  const [montoTransferencia, setMontoTransferencia] = useState('0');
  const [metodoPago, setMetodoPago] = useState<'EFECTIVO' | 'TRANSFERENCIA' | 'TARJETA'>('EFECTIVO');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!isOpen || !supply || !currentClient) return;
    let active = true;
    setDebtCheck({ loading: true, totalDebt: 0, detail: '' });
    void checkPendingDebt({
      codigoSuministro: supply.codigoSuministro,
      clientId: currentClient.id,
    })
      .then((res) => {
        if (!active) return;
        setDebtCheck({
          loading: false,
          totalDebt: res.totalDebt,
          detail:
            res.totalDebt > 0
              ? `${res.pendingConsumptionsCount} recibo(s) pendiente(s) (${formatCurrency(res.pendingConsumptionsDebt)}) y ${res.pendingFinesCount} multa(s) (${formatCurrency(res.pendingFinesDebt)}).`
              : '',
        });
      })
      .catch(() => {
        if (active) setDebtCheck({ loading: false, totalDebt: 0, detail: '' });
      });
    return () => {
      active = false;
    };
  }, [isOpen, supply, currentClient]);

  if (!isOpen || !supply || !currentClient) return null;

  const candidateClients = allClients.filter((c) => c.id !== currentClient.id);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !userRole) return;
    if (debtCheck.totalDebt > 0) {
      toast.error('La transferencia está bloqueada mientras exista deuda pendiente.');
      return;
    }

    const ok = await confirm({
      title: 'Confirmar Transferencia de Suministro',
      message: `¿Transferir el suministro ${supply.codigoSuministro} de ${getClientDisplayName(currentClient)}? Los recibos históricos permanecerán vinculados al titular anterior.`,
      confirmLabel: 'Ejecutar Transferencia',
    });
    if (!ok) return;

    setSubmitting(true);
    try {
      const res = await transferSupplyTransaction(
        {
          codigoSuministro: supply.codigoSuministro,
          currentClientId: currentClient.id,
          targetMode,
          existingTargetClientId,
          ...(targetMode === 'NEW'
            ? {
                newClient: {
                  tipoPersona,
                  nombres,
                  apellidoPaterno,
                  apellidoMaterno,
                  razonSocial,
                  dniRuc,
                  telefono,
                  direccion: supply.direccionPropia,
                  consentimientoDatos: true,
                },
              }
            : {}),
          motivoCambio,
          montoTransferencia: Number(montoTransferencia) || 0,
          metodoPago,
        },
        { uid: user.uid, role: userRole, email: user.email || undefined }
      );
      toast.success(
        `Titularidad transferida correctamente${res.comprobante ? ` (${res.comprobante})` : ''}.`
      );
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Error al transferir suministro.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto">
      <div className="glass-card w-full max-w-2xl border-slate-700/80 shadow-2xl my-auto">
        <div className="px-6 py-4 border-b border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <ArrowRightLeft className="w-5 h-5 text-[#3B82F6]" />
            <div>
              <h3 className="text-base font-bold text-slate-100">
                Transferir Suministro {supply.codigoSuministro}
              </h3>
              <p className="text-xs text-slate-400">
                Titular actual: {getClientDisplayName(currentClient)} ({currentClient.dniRuc})
              </p>
            </div>
          </div>
          <button onClick={onClose} className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-800">
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="p-6 space-y-4">
          {debtCheck.loading ? (
            <div className="p-3 rounded-lg bg-slate-900 border border-slate-800 text-xs text-slate-400">
              Verificando deudas pendientes del suministro...
            </div>
          ) : debtCheck.totalDebt > 0 ? (
            <div className="p-4 rounded-xl bg-[#EF4444]/10 border border-[#EF4444]/40 flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 text-[#EF4444] shrink-0 mt-0.5" />
              <div className="text-xs text-red-200 space-y-1">
                <p className="font-bold text-red-300">
                  Transferencia bloqueada — Deuda pendiente: {formatCurrency(debtCheck.totalDebt)}
                </p>
                <p>{debtCheck.detail}</p>
              </div>
            </div>
          ) : (
            <div className="p-3 rounded-lg bg-[#10B981]/10 border border-[#10B981]/30 text-xs text-emerald-300 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>Sin deudas pendientes. Suministro habilitado para transferencia.</span>
            </div>
          )}

          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setTargetMode('EXISTING')}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium border ${
                targetMode === 'EXISTING'
                  ? 'bg-[#3B82F6]/15 border-[#3B82F6] text-[#3B82F6]'
                  : 'bg-[#0B0E14] border-slate-800 text-slate-400'
              }`}
            >
              A Cliente Existente
            </button>
            <button
              type="button"
              onClick={() => setTargetMode('NEW')}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium border ${
                targetMode === 'NEW'
                  ? 'bg-[#3B82F6]/15 border-[#3B82F6] text-[#3B82F6]'
                  : 'bg-[#0B0E14] border-slate-800 text-slate-400'
              }`}
            >
              A Nuevo Titular
            </button>
          </div>

          {targetMode === 'EXISTING' ? (
            <div>
              <label className="block text-xs text-slate-400 mb-1">Nuevo Titular *</label>
              <select
                required
                value={existingTargetClientId}
                onChange={(e) => setExistingTargetClientId(e.target.value)}
                className="w-full px-3 py-2 bg-[#0B0E14] border border-slate-700 rounded-lg text-sm text-slate-100"
              >
                <option value="">Seleccione un cliente...</option>
                {candidateClients.map((c) => (
                  <option key={c.id} value={c.id}>
                    {getClientDisplayName(c)} — {c.dniRuc}
                  </option>
                ))}
              </select>
            </div>
          ) : (
            <div className="space-y-3 p-3.5 rounded-xl bg-[#0B0E14] border border-slate-800">
              <div className="grid grid-cols-2 gap-3">
                <select
                  value={tipoPersona}
                  onChange={(e) => setTipoPersona(e.target.value as 'PERSONA' | 'EMPRESA')}
                  className="px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-sm text-slate-100"
                >
                  <option value="PERSONA">Persona Natural</option>
                  <option value="EMPRESA">Persona Jurídica</option>
                </select>
                <input
                  type="text"
                  required
                  value={dniRuc}
                  onChange={(e) => setDniRuc(e.target.value.replace(/\D/g, ''))}
                  placeholder={tipoPersona === 'PERSONA' ? 'DNI (8 dígitos)' : 'RUC (11 dígitos)'}
                  className="px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-sm font-mono text-slate-100"
                />
              </div>
              {tipoPersona === 'PERSONA' ? (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <input
                    type="text"
                    required
                    value={nombres}
                    onChange={(e) => setNombres(e.target.value)}
                    placeholder="Nombres"
                    className="px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-sm text-slate-100"
                  />
                  <input
                    type="text"
                    required
                    value={apellidoPaterno}
                    onChange={(e) => setApellidoPaterno(e.target.value)}
                    placeholder="Apellido Paterno"
                    className="px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-sm text-slate-100"
                  />
                  <input
                    type="text"
                    required
                    value={apellidoMaterno}
                    onChange={(e) => setApellidoMaterno(e.target.value)}
                    placeholder="Apellido Materno"
                    className="px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-sm text-slate-100"
                  />
                </div>
              ) : (
                <input
                  type="text"
                  required
                  value={razonSocial}
                  onChange={(e) => setRazonSocial(e.target.value)}
                  placeholder="Razón Social"
                  className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-sm text-slate-100"
                />
              )}
              <input
                type="text"
                required
                value={telefono}
                onChange={(e) => setTelefono(e.target.value)}
                placeholder="Teléfono de contacto"
                className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-sm text-slate-100"
              />
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="sm:col-span-2">
              <label className="block text-xs text-slate-400 mb-1">Motivo de Transferencia *</label>
              <input
                type="text"
                required
                minLength={3}
                value={motivoCambio}
                onChange={(e) => setMotivoCambio(e.target.value)}
                className="w-full px-3 py-2 bg-[#0B0E14] border border-slate-700 rounded-lg text-sm text-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-400 mb-1">Derecho Trámite (S/)</label>
              <input
                type="number"
                step="0.01"
                min="0"
                value={montoTransferencia}
                onChange={(e) => setMontoTransferencia(e.target.value)}
                className="w-full px-3 py-2 bg-[#0B0E14] border border-slate-700 rounded-lg text-sm font-mono text-slate-100"
              />
            </div>
          </div>

          {Number(montoTransferencia) > 0 && (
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
                <option value="TARJETA">Tarjeta</option>
              </select>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-3 border-t border-slate-800">
            <Button type="button" variant="outline" onClick={onClose}>
              Cancelar
            </Button>
            <Button
              type="submit"
              disabled={submitting || debtCheck.loading || debtCheck.totalDebt > 0}
            >
              {submitting ? 'Transfiriendo...' : 'Confirmar Transferencia'}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}

/**
 * 3. Meter Replacement Modal
 */
export function MeterReplaceModal({
  isOpen,
  onClose,
  supply,
  currentMeter,
}: {
  isOpen: boolean;
  onClose: () => void;
  supply: SupplyInfoRecord | null;
  currentMeter: MedidorRecord | null;
}) {
  const { user, userRole } = useAuth();
  const { confirm } = useConfirm();
  const [lecturaCierre, setLecturaCierre] = useState('0');
  const [motivo, setMotivo] = useState('Cambio de medidor por mantenimiento / avería');
  const [nuevoNumero, setNuevoNumero] = useState('');
  const [nuevaMarca, setNuevaMarca] = useState('HEXING');
  const [nuevaFase, setNuevaFase] = useState<'MONOFASICO' | 'TRIFASICO'>('MONOFASICO');
  const [lecturaInicialNuevo, setLecturaInicialNuevo] = useState('0');
  const [lecturaMaximaNuevo, setLecturaMaximaNuevo] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const isInitialAssignment = !currentMeter && !supply?.medidorActualId;

  useEffect(() => {
    if (supply) {
      setNuevaFase(supply.faseSuministro);
    }
    if (currentMeter) {
      setLecturaCierre(String(currentMeter.lecturaInicial));
      setMotivo('Cambio de medidor por mantenimiento / avería');
    } else {
      setLecturaCierre('0');
      setMotivo('Asignación inicial de medidor');
    }
    setNuevoNumero('');
    setLecturaInicialNuevo('0');
    setLecturaMaximaNuevo('');
  }, [supply, currentMeter, isOpen]);

  if (!isOpen || !supply) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !userRole) return;

    const rawMax = lecturaMaximaNuevo.trim();
    const parsedMax = rawMax === '' ? null : Number(rawMax);
    if (parsedMax !== null && (Number.isNaN(parsedMax) || parsedMax <= 0)) {
      toast.error('La lectura máxima debe ser mayor a 0 o dejarse vacía.');
      return;
    }

    const ok = await confirm({
      title: isInitialAssignment ? 'Confirmar Asignación de Medidor' : 'Confirmar Cambio de Medidor',
      message: isInitialAssignment
        ? `Se asignará el medidor ${nuevoNumero.toUpperCase()} al suministro ${supply.codigoSuministro} con lectura inicial ${lecturaInicialNuevo} kWh.`
        : `El medidor anterior quedará RETIRADO con lectura de cierre ${lecturaCierre} kWh y se instalará el medidor ${nuevoNumero.toUpperCase()} con lectura inicial ${lecturaInicialNuevo} kWh.`,
    });
    if (!ok) return;

    setSubmitting(true);
    try {
      await replaceMeterTransaction({
        codigoSuministro: supply.codigoSuministro,
        oldMedidorId: currentMeter?.id ?? supply.medidorActualId,
        lecturaCierreAnterior: isInitialAssignment ? undefined : Number(lecturaCierre),
        motivoCambio: motivo,
        nuevoNumero,
        nuevaMarca,
        nuevaFase,
        lecturaInicialNuevo: Number(lecturaInicialNuevo),
        lecturaMaximaNuevo: parsedMax,
        actor: { uid: user.uid, role: userRole, email: user.email || undefined },
      });
      toast.success(
        isInitialAssignment
          ? `Medidor ${nuevoNumero.toUpperCase()} asignado a ${supply.codigoSuministro}.`
          : `Medidor ${nuevoNumero.toUpperCase()} instalado en ${supply.codigoSuministro}.`
      );
      setNuevoNumero('');
      setLecturaMaximaNuevo('');
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Error al guardar medidor.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto">
      <div className="glass-card w-full max-w-xl border-slate-700/80 shadow-2xl my-auto">
        <div className="px-6 py-4 border-b border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <Gauge className="w-5 h-5 text-[#F59E0B]" />
            <div>
              <h3 className="text-base font-bold text-slate-100">
                {isInitialAssignment ? 'Asignar Medidor' : 'Cambio de Medidor'} — {supply.codigoSuministro}
              </h3>
              <p className="text-xs text-slate-400">
                Medidor actual:{' '}
                {currentMeter ? `${currentMeter.numero} (${currentMeter.marca})` : 'Sin medidor asignado'}
              </p>
            </div>
          </div>
          <button onClick={onClose} className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-800">
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="p-6 space-y-4">
          {isInitialAssignment ? (
            <div>
              <label className="block text-xs text-slate-400 mb-1">Motivo de Asignación *</label>
              <input
                type="text"
                required
                minLength={3}
                value={motivo}
                onChange={(e) => setMotivo(e.target.value)}
                className="w-full px-3 py-2 bg-[#0B0E14] border border-slate-700 rounded-lg text-sm text-slate-100"
              />
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-slate-400 mb-1">Lectura Final Medidor Anterior *</label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  required
                  value={lecturaCierre}
                  onChange={(e) => setLecturaCierre(e.target.value)}
                  className="w-full px-3 py-2 bg-[#0B0E14] border border-slate-700 rounded-lg text-sm font-mono text-slate-100"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-400 mb-1">Motivo del Cambio *</label>
                <input
                  type="text"
                  required
                  minLength={3}
                  value={motivo}
                  onChange={(e) => setMotivo(e.target.value)}
                  className="w-full px-3 py-2 bg-[#0B0E14] border border-slate-700 rounded-lg text-sm text-slate-100"
                />
              </div>
            </div>
          )}

          <div className="p-4 rounded-xl bg-[#0B0E14] border border-slate-800 space-y-3">
            <p className="text-xs font-semibold text-slate-300">Datos del Nuevo Medidor</p>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs text-slate-400 mb-1">Número *</label>
                <input
                  type="text"
                  required
                  value={nuevoNumero}
                  onChange={(e) => setNuevoNumero(e.target.value.toUpperCase())}
                  placeholder="MED-20010"
                  className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-sm font-mono text-slate-100"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-400 mb-1">Marca *</label>
                <input
                  type="text"
                  required
                  value={nuevaMarca}
                  onChange={(e) => setNuevaMarca(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-sm text-slate-100"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-400 mb-1">Fase</label>
                <select
                  value={nuevaFase}
                  onChange={(e) => setNuevaFase(e.target.value as 'MONOFASICO' | 'TRIFASICO')}
                  className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-sm text-slate-100"
                >
                  <option value="MONOFASICO">MONOFÁSICO</option>
                  <option value="TRIFASICO">TRIFÁSICO</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-slate-400 mb-1">Lectura Inicial *</label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  required
                  value={lecturaInicialNuevo}
                  onChange={(e) => setLecturaInicialNuevo(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-sm font-mono text-slate-100"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-400 mb-1">Lectura Máxima (Reinicio)</label>
                <input
                  type="number"
                  step="1"
                  min="1"
                  value={lecturaMaximaNuevo}
                  onChange={(e) => setLecturaMaximaNuevo(e.target.value)}
                  placeholder="Vacío = sin límite"
                  className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-sm font-mono text-slate-100"
                />
                <p className="text-[11px] text-slate-500 mt-1">
                  Opcional. Solo si el medidor reinicia a cero
                </p>
              </div>
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-slate-800">
            <Button type="button" variant="outline" onClick={onClose}>
              Cancelar
            </Button>
            <Button type="submit" disabled={submitting}>
              {submitting
                ? 'Guardando...'
                : isInitialAssignment
                  ? 'Asignar Medidor'
                  : 'Guardar Cambio de Medidor'}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}

/**
 * 4. Supply Titulares & Meter History Modal
 */
export function SupplyHistoryModal({
  isOpen,
  onClose,
  supply,
  currentMeter,
}: {
  isOpen: boolean;
  onClose: () => void;
  supply: SupplyInfoRecord | null;
  currentMeter: MedidorRecord | null;
}) {
  const [titulares, setTitulares] = useState<SupplyTitularRecord[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!isOpen || !supply) return;
    let active = true;
    setLoading(true);
    void fetchSupplyTitularesHistory(supply.codigoSuministro)
      .then((list) => {
        if (active) setTitulares(list);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [isOpen, supply]);

  if (!isOpen || !supply) return null;

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto">
      <div className="glass-card w-full max-w-2xl border-slate-700/80 shadow-2xl my-auto">
        <div className="px-6 py-4 border-b border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <History className="w-5 h-5 text-[#3B82F6]" />
            <div>
              <h3 className="text-base font-bold text-slate-100">
                Historial del Suministro {supply.codigoSuministro}
              </h3>
              <p className="text-xs text-slate-400">
                Trazabilidad de titulares (/titulares) y medidor actual
              </p>
            </div>
          </div>
          <button onClick={onClose} className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-800">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 space-y-5 max-h-[75vh] overflow-y-auto">
          <div>
            <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-400 mb-2">
              Historial de Titulares
            </h4>
            {loading ? (
              <p className="text-xs text-slate-400">Cargando historial...</p>
            ) : titulares.length === 0 ? (
              <p className="text-xs text-slate-500">Sin registros en /titulares.</p>
            ) : (
              <div className="space-y-2">
                {titulares.map((t) => (
                  <div
                    key={t.id}
                    className="p-3 rounded-lg bg-[#0B0E14] border border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs"
                  >
                    <div>
                      <p className="font-semibold text-slate-200">{t.nombreTitular}</p>
                      <p className="text-slate-400 mt-0.5">{t.motivoCambio}</p>
                    </div>
                    <div className="text-right font-mono">
                      <Badge variant={t.fechaFin ? 'default' : 'success'}>
                        {t.fechaFin ? 'Anterior' : 'Titular Actual'}
                      </Badge>
                      <p className="text-slate-400 mt-1">
                        Desde: {formatLimaDateTime(t.fechaInicio)}
                      </p>
                      {t.fechaFin && (
                        <p className="text-slate-500">Hasta: {formatLimaDateTime(t.fechaFin)}</p>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {currentMeter && (
            <div>
              <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-400 mb-2">
                Medidor Actual y Capacidad de Reinicio
              </h4>
              <div className="p-3 rounded-lg bg-[#0B0E14] border border-slate-800 text-xs grid grid-cols-2 sm:grid-cols-4 gap-2">
                <div>
                  <span className="text-slate-500">Número</span>
                  <p className="font-mono font-semibold text-slate-200">{currentMeter.numero}</p>
                </div>
                <div>
                  <span className="text-slate-500">Marca</span>
                  <p className="text-slate-200">{currentMeter.marca}</p>
                </div>
                <div>
                  <span className="text-slate-500">Lectura Inicial</span>
                  <p className="font-mono text-slate-200">{currentMeter.lecturaInicial}</p>
                </div>
                <div>
                  <span className="text-slate-500">Lectura Máxima</span>
                  <p className="font-mono text-slate-200">
                    {currentMeter.lecturaMaxima != null
                      ? currentMeter.lecturaMaxima
                      : 'No registrada (sin reinicio)'}
                  </p>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/** Columnas de la plantilla de importación, en el mismo orden del formulario de Nueva Venta. */
const IMPORT_TEMPLATE_COLUMNS: ReadonlyArray<{
  name: string;
  requirement: 'Obligatorio' | 'Condicional' | 'Opcional';
  note: string;
}> = [
  { name: 'Tipo Persona (NATURAL/JURIDICA)', requirement: 'Opcional', note: 'NATURAL o JURIDICA. Vacío = NATURAL' },
  { name: 'Nombres', requirement: 'Condicional', note: 'Obligatorio si es NATURAL' },
  { name: 'Apellido Paterno', requirement: 'Condicional', note: 'Obligatorio si es NATURAL' },
  { name: 'Apellido Materno', requirement: 'Condicional', note: 'Obligatorio si es NATURAL' },
  { name: 'Razón Social', requirement: 'Condicional', note: 'Obligatoria si es JURIDICA' },
  { name: 'DNI/RUC', requirement: 'Obligatorio', note: 'DNI de 8 dígitos (NATURAL) o RUC de 11 (JURIDICA)' },
  { name: 'Teléfono', requirement: 'Obligatorio', note: 'Mínimo 6 dígitos' },
  { name: 'Correo', requirement: 'Opcional', note: 'Correo electrónico válido' },
  { name: 'Tipo Vía', requirement: 'Opcional', note: 'Vacío = Jr.' },
  { name: 'Nombre de Vía', requirement: 'Obligatorio', note: 'Calle, avenida o jirón' },
  { name: 'Número/Mz', requirement: 'Opcional', note: 'Vacío = S/N' },
  { name: 'Sector', requirement: 'Obligatorio', note: 'Sector o zona' },
  { name: 'Referencia', requirement: 'Opcional', note: 'Referencia de la dirección' },
  { name: 'Consentimiento Datos (SI/NO)', requirement: 'Opcional', note: 'Ley N° 29733. Vacío = NO' },
  { name: 'Código de Suministro', requirement: 'Opcional', note: 'Vacío = correlativo automático' },
  { name: 'Condición (SOCIO/USUARIO)', requirement: 'Opcional', note: 'Vacío = USUARIO' },
  { name: 'Fase (MONOFASICO/TRIFASICO)', requirement: 'Opcional', note: 'Vacío = MONOFASICO' },
  { name: 'Usar Dirección del Titular (SI/NO)', requirement: 'Opcional', note: 'Vacío = SI' },
  { name: 'Tipo Vía Suministro', requirement: 'Condicional', note: 'Solo si Usar Dirección del Titular = NO' },
  { name: 'Nombre de Vía Suministro', requirement: 'Condicional', note: 'Obligatorio si Usar Dirección del Titular = NO' },
  { name: 'Número/Mz Suministro', requirement: 'Condicional', note: 'Solo si Usar Dirección del Titular = NO' },
  { name: 'Sector Suministro', requirement: 'Condicional', note: 'Obligatorio si Usar Dirección del Titular = NO' },
  { name: 'Número de Medidor', requirement: 'Opcional', note: 'Vacío = suministro sin medidor asignado' },
  { name: 'Marca', requirement: 'Opcional', note: 'Solo con medidor. Vacío = HEXING' },
  { name: 'Lectura Inicial', requirement: 'Opcional', note: 'Solo con medidor. Vacío = 0' },
  { name: 'Lectura Máxima', requirement: 'Opcional', note: 'Solo si el medidor reinicia a cero. Vacío = sin límite' },
];

/**
 * 5. Excel Import Modal (<= 5 MB, <= 2000 rows, preview before save, downloadable report)
 */
const MAX_IMPORT_BYTES = 5 * 1024 * 1024;
const MAX_IMPORT_ROWS = 2000;

function findBestSheetName(sheetNames: string[]): string {
  if (!sheetNames || sheetNames.length === 0) return '';
  // 1. Look for sheets named specifically like client/supply data
  const dataMatch = sheetNames.find((s) =>
    /cliente|padr[oó]n|padron|socio|usuario|titular|dato|suministro/i.test(s)
  );
  if (dataMatch) return dataMatch;

  // 2. Look for sheets that do not sound like instructions/help
  const nonHelp = sheetNames.find(
    (s) => !/instrucc|gu[ií]a|guia|help|readme|leeme|manual|info/i.test(s)
  );
  if (nonHelp) return nonHelp;

  return sheetNames[0];
}

function findHeaderRowRange(rawGrid: unknown[][]): number {
  if (!rawGrid || rawGrid.length === 0) return 0;
  const headerTokens = [
    'dni',
    'ruc',
    'documento',
    'nombre',
    'paterno',
    'materno',
    'suministro',
    'medidor',
    'via',
    'sector',
    'persona',
    'telefono',
    'celular',
    'socio',
    'usuario',
    'fase',
    'razon',
  ];
  let bestIdx = 0;
  let maxMatches = 0;

  const maxScan = Math.min(rawGrid.length, 12);
  for (let i = 0; i < maxScan; i++) {
    const row = rawGrid[i];
    if (!Array.isArray(row)) continue;
    let matches = 0;
    for (const cell of row) {
      if (cell === null || cell === undefined) continue;
      const norm = String(cell)
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9]/g, '');
      if (headerTokens.some((tok) => norm.includes(tok))) {
        matches++;
      }
    }
    if (matches > maxMatches) {
      maxMatches = matches;
      bestIdx = i;
    }
  }

  return maxMatches >= 2 ? bestIdx : 0;
}

export function ClientsExcelImportModal({
  isOpen,
  onClose,
  existingClients,
  existingSupplies,
  existingMeters,
}: {
  isOpen: boolean;
  onClose: () => void;
  existingClients: ClientRecord[];
  existingSupplies: SupplyInfoRecord[];
  existingMeters: MedidorRecord[];
}) {
  const { user, userRole } = useAuth();
  const { confirm } = useConfirm();

  const [fileName, setFileName] = useState('');
  const [validations, setValidations] = useState<ClientImportRowValidation[]>([]);
  const [importing, setImporting] = useState(false);
  const [availableSheets, setAvailableSheets] = useState<string[]>([]);
  const [selectedSheet, setSelectedSheet] = useState<string>('');
  const [workbookRef, setWorkbookRef] = useState<any>(null);
  const [summaryData, setSummaryData] = useState<{
    open: boolean;
    total: number;
    success: number;
    errors: { row?: number; identifier?: string; supply?: string; message: string; type?: 'error' }[];
  }>({ open: false, total: 0, success: 0, errors: [] });

  if (!isOpen) return null;

  const validRows: ParsedImportClientRow[] = validations
    .filter((v) => v.valid && v.parsed)
    .map((v) => v.parsed as ParsedImportClientRow);
  const invalidRows = validations.filter((v) => !v.valid);

  const runValidationForSheet = async (wb: any, sheetName: string) => {
    const XLSX = await import('xlsx');
    const sheet = wb.Sheets[sheetName];
    if (!sheet) {
      toast.error(`La hoja "${sheetName}" no existe en el archivo.`);
      return;
    }

    const rawGrid = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: '' });
    if (!rawGrid || rawGrid.length === 0) {
      toast.error(`La hoja "${sheetName}" está vacía.`);
      setValidations([]);
      return;
    }

    const headerRowIdx = findHeaderRowRange(rawGrid);
    const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, {
      defval: '',
      range: headerRowIdx,
    });

    if (rows.length === 0) {
      toast.error(`La hoja "${sheetName}" no contiene filas con datos.`);
      setValidations([]);
      return;
    }
    if (rows.length > MAX_IMPORT_ROWS) {
      toast.error(`Máximo ${MAX_IMPORT_ROWS} filas por importación (el archivo tiene ${rows.length}).`);
      return;
    }

    const existingDnis = new Set(existingClients.map((c) => c.dniRuc.trim()));
    const existingSupplyCodes = new Set(
      existingSupplies.map((s) => s.codigoSuministro.trim().toUpperCase())
    );
    const existingMeterNums = new Set(
      existingMeters.map((m) => m.numero.trim().toUpperCase())
    );

    const results = validateClientImportRows({
      rawRows: rows,
      existingDnis,
      existingSupplies: existingSupplyCodes,
      existingMeters: existingMeterNums,
    });

    setValidations(results);
    setSelectedSheet(sheetName);
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (file.size > MAX_IMPORT_BYTES) {
      toast.error('El archivo supera el máximo permitido de 5 MB.');
      return;
    }

    try {
      const XLSX = await import('xlsx');
      const buffer = await file.arrayBuffer();
      const wb = XLSX.read(buffer, { type: 'array' });
      if (!wb.SheetNames || wb.SheetNames.length === 0) {
        toast.error('El archivo Excel no contiene hojas.');
        return;
      }

      setFileName(file.name);
      setWorkbookRef(wb);
      setAvailableSheets(wb.SheetNames);

      const targetSheet = findBestSheetName(wb.SheetNames);
      await runValidationForSheet(wb, targetSheet);
    } catch {
      toast.error('No se pudo leer el archivo Excel. Verifique el formato (.xlsx / .xls).');
    }
  };

  const handleSheetSelect = async (sheetName: string) => {
    if (!workbookRef) return;
    await runValidationForSheet(workbookRef, sheetName);
  };

  const handleDownloadTemplate = () => {
    exportMultiSheetExcel(
      [
        {
          name: 'Clientes',
          rows: [
            {
              'Tipo Persona (NATURAL/JURIDICA)': 'NATURAL',
              'Nombres': 'Juan Carlos',
              'Apellido Paterno': 'Pérez',
              'Apellido Materno': 'Quispe',
              'Razón Social': '',
              'DNI/RUC': '08765432',
              'Teléfono': '987654321',
              'Correo': 'juan.perez@ejemplo.com',
              'Tipo Vía': 'Jr.',
              'Nombre de Vía': 'Progreso',
              'Número/Mz': '120',
              'Sector': 'Paccha Centro',
              'Referencia': 'Frente a la plaza principal',
              'Consentimiento Datos (SI/NO)': 'SI',
              'Código de Suministro': '',
              'Condición (SOCIO/USUARIO)': 'SOCIO',
              'Fase (MONOFASICO/TRIFASICO)': 'MONOFASICO',
              'Usar Dirección del Titular (SI/NO)': 'SI',
              'Tipo Vía Suministro': '',
              'Nombre de Vía Suministro': '',
              'Número/Mz Suministro': '',
              'Sector Suministro': '',
              'Número de Medidor': 'MED-10101',
              'Marca': 'HEXING',
              'Lectura Inicial': 0,
              'Lectura Máxima': '',
            },
            {
              'Tipo Persona (NATURAL/JURIDICA)': 'JURIDICA',
              'Nombres': '',
              'Apellido Paterno': '',
              'Apellido Materno': '',
              'Razón Social': 'AGROPECUARIA PACCHA S.A.C.',
              'DNI/RUC': '20123456789',
              'Teléfono': '987654322',
              'Correo': 'contacto@agropaccha.pe',
              'Tipo Vía': 'Av.',
              'Nombre de Vía': 'Los Libertadores',
              'Número/Mz': 'Mz. B Lote 4',
              'Sector': 'Paccha Alta',
              'Referencia': 'Km 2 carretera',
              'Consentimiento Datos (SI/NO)': 'SI',
              'Código de Suministro': 'SUM-0205',
              'Condición (SOCIO/USUARIO)': 'USUARIO',
              'Fase (MONOFASICO/TRIFASICO)': 'TRIFASICO',
              'Usar Dirección del Titular (SI/NO)': 'NO',
              'Tipo Vía Suministro': 'Jr.',
              'Nombre de Vía Suministro': 'Industrial',
              'Número/Mz Suministro': 'S/N',
              'Sector Suministro': 'Paccha Molino',
              'Número de Medidor': '',
              'Marca': '',
              'Lectura Inicial': '',
              'Lectura Máxima': '',
            },
          ],
        },
        {
          name: 'Instrucciones',
          rows: [
            {
              Columna: 'Tipo Persona (NATURAL/JURIDICA)',
              'Obligatoria / Opcional': 'Obligatoria',
              'Valores Permitidos': 'NATURAL, JURIDICA (o PERSONA/EMPRESA)',
              'Valor por Defecto / Reglas': 'Por defecto NATURAL. Define si se validan nombres/apellidos o razón social.',
            },
            {
              Columna: 'Nombres',
              'Obligatoria / Opcional': 'Obligatoria para NATURAL',
              'Valores Permitidos': 'Texto (2 a 100 caracteres)',
              'Valor por Defecto / Reglas': 'Nombres del titular. Dejar vacío si es JURIDICA.',
            },
            {
              Columna: 'Apellido Paterno',
              'Obligatoria / Opcional': 'Obligatoria para NATURAL',
              'Valores Permitidos': 'Texto (2 a 60 caracteres)',
              'Valor por Defecto / Reglas': 'Primer apellido del titular. Dejar vacío si es JURIDICA.',
            },
            {
              Columna: 'Apellido Materno',
              'Obligatoria / Opcional': 'Obligatoria para NATURAL',
              'Valores Permitidos': 'Texto (2 a 60 caracteres)',
              'Valor por Defecto / Reglas': 'Segundo apellido del titular. Dejar vacío si es JURIDICA.',
            },
            {
              Columna: 'Razón Social',
              'Obligatoria / Opcional': 'Obligatoria para JURIDICA',
              'Valores Permitidos': 'Texto (2 a 180 caracteres)',
              'Valor por Defecto / Reglas': 'Razón social registrada. Dejar vacío si es NATURAL.',
            },
            {
              Columna: 'DNI/RUC',
              'Obligatoria / Opcional': 'Obligatoria',
              'Valores Permitidos': 'DNI (8 dígitos) para NATURAL, RUC (11 dígitos) para JURIDICA',
              'Valor por Defecto / Reglas': 'Formato texto. Si DNI trae menos de 8 dígitos se completa con ceros a la izquierda. Sin duplicados.',
            },
            {
              Columna: 'Teléfono',
              'Obligatoria / Opcional': 'Obligatoria',
              'Valores Permitidos': 'Mínimo 6 dígitos',
              'Valor por Defecto / Reglas': 'Formato texto para preservar ceros.',
            },
            {
              Columna: 'Correo',
              'Obligatoria / Opcional': 'Opcional',
              'Valores Permitidos': 'Correo electrónico válido',
              'Valor por Defecto / Reglas': 'Vacío si no dispone de correo.',
            },
            {
              Columna: 'Tipo Vía',
              'Obligatoria / Opcional': 'Opcional',
              'Valores Permitidos': 'Jr., Av., Calle, Pasaje, etc.',
              'Valor por Defecto / Reglas': 'Por defecto "Jr." si se deja vacío.',
            },
            {
              Columna: 'Nombre de Vía',
              'Obligatoria / Opcional': 'Obligatoria',
              'Valores Permitidos': 'Texto',
              'Valor por Defecto / Reglas': 'Requerido para la dirección legal del titular.',
            },
            {
              Columna: 'Número/Mz',
              'Obligatoria / Opcional': 'Opcional',
              'Valores Permitidos': 'Texto (ej: 120, Mz. A Lote 3, S/N)',
              'Valor por Defecto / Reglas': 'Por defecto "S/N" si se deja vacío.',
            },
            {
              Columna: 'Sector',
              'Obligatoria / Opcional': 'Obligatoria',
              'Valores Permitidos': 'Paccha Centro, Paccha Alta, etc.',
              'Valor por Defecto / Reglas': 'Requerido para ubicación y cobranza.',
            },
            {
              Columna: 'Referencia',
              'Obligatoria / Opcional': 'Opcional',
              'Valores Permitidos': 'Texto libre',
              'Valor por Defecto / Reglas': 'Vacío si no se especifica.',
            },
            {
              Columna: 'Consentimiento Datos (SI/NO)',
              'Obligatoria / Opcional': 'Opcional',
              'Valores Permitidos': 'SI, NO',
              'Valor por Defecto / Reglas': 'Por defecto NO (Ley N° 29733).',
            },
            {
              Columna: 'Código de Suministro',
              'Obligatoria / Opcional': 'Opcional',
              'Valores Permitidos': 'Vacío o código único (3-32 letras/números/guiones)',
              'Valor por Defecto / Reglas': 'Vacío = autogenerado correlativo automático por el sistema (ej. S-2026-0001).',
            },
            {
              Columna: 'Condición (SOCIO/USUARIO)',
              'Obligatoria / Opcional': 'Opcional',
              'Valores Permitidos': 'SOCIO, USUARIO',
              'Valor por Defecto / Reglas': 'Por defecto USUARIO.',
            },
            {
              Columna: 'Fase (MONOFASICO/TRIFASICO)',
              'Obligatoria / Opcional': 'Opcional',
              'Valores Permitidos': 'MONOFASICO, TRIFASICO',
              'Valor por Defecto / Reglas': 'Por defecto MONOFASICO.',
            },
            {
              Columna: 'Usar Dirección del Titular (SI/NO)',
              'Obligatoria / Opcional': 'Opcional',
              'Valores Permitidos': 'SI, NO',
              'Valor por Defecto / Reglas': 'Por defecto SI. Si es NO, debe llenar Nombre de Vía Suministro y Sector Suministro.',
            },
            {
              Columna: 'Tipo Vía Suministro',
              'Obligatoria / Opcional': 'Opcional',
              'Valores Permitidos': 'Jr., Av., Calle, etc.',
              'Valor por Defecto / Reglas': 'Por defecto "Jr." (solo si Usar Dirección Titular = NO).',
            },
            {
              Columna: 'Nombre de Vía Suministro',
              'Obligatoria / Opcional': 'Condicional',
              'Valores Permitidos': 'Texto',
              'Valor por Defecto / Reglas': 'Obligatorio solo si Usar Dirección Titular = NO.',
            },
            {
              Columna: 'Número/Mz Suministro',
              'Obligatoria / Opcional': 'Opcional',
              'Valores Permitidos': 'Texto',
              'Valor por Defecto / Reglas': 'Por defecto "S/N" (solo si Usar Dirección Titular = NO).',
            },
            {
              Columna: 'Sector Suministro',
              'Obligatoria / Opcional': 'Condicional',
              'Valores Permitidos': 'Texto',
              'Valor por Defecto / Reglas': 'Obligatorio solo si Usar Dirección Titular = NO.',
            },
            {
              Columna: 'Número de Medidor',
              'Obligatoria / Opcional': 'Opcional',
              'Valores Permitidos': 'Vacío o código de medidor (min 3 caracteres)',
              'Valor por Defecto / Reglas': 'Vacío = suministro sin medidor asignado.',
            },
            {
              Columna: 'Marca',
              'Obligatoria / Opcional': 'Condicional',
              'Valores Permitidos': 'HEXING, ACTARIS, etc.',
              'Valor por Defecto / Reglas': 'Requerido solo si se ingresa Número de Medidor (por defecto HEXING).',
            },
            {
              Columna: 'Lectura Inicial',
              'Obligatoria / Opcional': 'Condicional',
              'Valores Permitidos': 'Número >= 0',
              'Valor por Defecto / Reglas': 'Por defecto 0 si hay medidor. Vacío si no hay medidor.',
            },
            {
              Columna: 'Lectura Máxima',
              'Obligatoria / Opcional': 'Opcional',
              'Valores Permitidos': 'Número entero mayor a lectura inicial o vacío',
              'Valor por Defecto / Reglas': 'Vacío = sin reinicio (medidor continuo). Solo si reinicia a cero.',
            },
          ],
        },
      ],
      'Plantilla_Importacion_Clientes_PACCHA.xlsx'
    );
  };

  const handleDownloadValidationErrors = () => {
    exportRowsToExcel(
      invalidRows.map((r) => ({
        Fila: r.rowNumber,
        Columna: r.column || 'General',
        Motivo: r.error || 'Error de validación',
        Titular: r.identifier || '—',
        Suministro: r.supply || '—',
      })),
      'Errores_Importacion',
      'Reporte_Errores_Importacion_Clientes.xlsx'
    );
  };

  const handleConfirmImport = async () => {
    if (!user || !userRole || validRows.length === 0) return;

    const ok = await confirm({
      title: 'Confirmar Importación Masiva',
      message: `Se importarán ${validRows.length} registro(s) válido(s) en lotes atómicos.${invalidRows.length > 0 ? ` Se omitirán ${invalidRows.length} fila(s) con errores.` : ''}`,
      confirmLabel: 'Importar Registros Válidos',
    });
    if (!ok) return;

    setImporting(true);
    try {
      const res = await commitClientsExcelImport(validRows, {
        uid: user.uid,
        role: userRole,
        email: user.email || undefined,
      });
      const allErrors = [
        ...invalidRows.map((r) => ({
          row: r.rowNumber,
          identifier: r.identifier,
          supply: r.supply,
          message: r.error || 'Error de validación',
          type: 'error' as const,
        })),
        ...res.failedRows.map((f) => ({
          row: f.row,
          identifier: f.identifier,
          supply: f.supply,
          message: f.message,
          type: 'error' as const,
        })),
      ];
      setSummaryData({
        open: true,
        total: validations.length,
        success: res.successCount,
        errors: allErrors,
      });
      toast.success(`Importación completada: ${res.successCount} registros guardados.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Error durante la importación.');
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
                  Importación Masiva desde Excel
                </h3>
                <p className="text-xs text-slate-400">
                  Máximo 2000 filas y 5 MB · Validación previa fila por fila antes de confirmar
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
                <span>{fileName ? `Archivo: ${fileName}` : 'Seleccionar Archivo Excel (.xlsx)'}</span>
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

            {availableSheets.length > 1 && (
              <div className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-lg bg-blue-500/10 border border-blue-500/20 text-xs text-blue-200">
                <div className="flex items-center gap-2">
                  <span className="font-semibold text-slate-100">Hoja a importar:</span>
                  <select
                    value={selectedSheet}
                    onChange={(e) => void handleSheetSelect(e.target.value)}
                    className="bg-slate-900 border border-slate-700 text-slate-100 rounded px-2.5 py-1 text-xs font-medium focus:ring-1 focus:ring-blue-500"
                  >
                    {availableSheets.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                </div>
                <span className="text-[11px] text-slate-400">
                  {availableSheets.length} hojas detectadas en el libro Excel
                </span>
              </div>
            )}

            {selectedSheet.toLowerCase().includes('instrucc') && (
              <div className="p-3 rounded-lg bg-amber-500/10 border border-amber-500/30 text-xs text-amber-300">
                ⚠️ Ha seleccionado la hoja de <strong>Instrucciones</strong>. Cambie la hoja activa a <strong>Clientes</strong> (o su hoja de datos) para validar e importar a sus socios.
              </div>
            )}

            <div className="p-3 rounded-lg bg-slate-900/70 border border-slate-800 text-xs text-slate-300 space-y-2">
              <p>
                <strong className="text-slate-100">Formato del archivo:</strong> use la plantilla. Las columnas siguen el mismo
                orden del formulario de Nueva Venta y los apellidos van en columnas separadas.
              </p>
              <details>
                <summary className="cursor-pointer select-none text-blue-300 hover:text-blue-200">
                  Ver las {IMPORT_TEMPLATE_COLUMNS.length} columnas de la plantilla
                </summary>
                <div className="mt-2 max-h-60 overflow-y-auto rounded border border-slate-800">
                  <table className="w-full text-left">
                    <thead className="sticky top-0 bg-slate-900 text-slate-400">
                      <tr>
                        <th className="px-2 py-1 font-medium">#</th>
                        <th className="px-2 py-1 font-medium">Columna</th>
                        <th className="px-2 py-1 font-medium">Requisito</th>
                        <th className="px-2 py-1 font-medium">Valores / por defecto</th>
                      </tr>
                    </thead>
                    <tbody>
                      {IMPORT_TEMPLATE_COLUMNS.map((col, idx) => (
                        <tr key={col.name} className="border-t border-slate-800">
                          <td className="px-2 py-1 text-slate-500">{idx + 1}</td>
                          <td className="px-2 py-1 font-mono text-slate-100">{col.name}</td>
                          <td className="px-2 py-1">
                            <span
                              className={
                                col.requirement === 'Obligatorio'
                                  ? 'text-amber-300'
                                  : col.requirement === 'Condicional'
                                    ? 'text-blue-300'
                                    : 'text-slate-400'
                              }
                            >
                              {col.requirement}
                            </span>
                          </td>
                          <td className="px-2 py-1 text-slate-400">{col.note}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </details>
              <p className="text-slate-400">
                Los archivos con el formato antiguo (una sola columna &quot;apellidos&quot;) se rechazan. Descargue la plantilla
                nueva y copie sus datos en ella.
              </p>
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
                      <span className="text-xs font-semibold text-red-300">
                        Vista Previa de Errores ({invalidRows.length})
                      </span>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={handleDownloadValidationErrors}
                        className="gap-1.5"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>Descargar Reporte de Errores</span>
                      </Button>
                    </div>
                    <div className="max-h-48 overflow-y-auto divide-y divide-slate-800 text-xs">
                      {invalidRows.slice(0, 50).map((err, errIdx) => (
                        <div key={`${err.rowNumber}-${err.column || 'gen'}-${errIdx}`} className="px-4 py-2 flex items-start gap-2.5">
                          <span className="font-mono text-slate-400 shrink-0">
                            Fila {err.rowNumber}
                          </span>
                          {err.column && (
                            <span className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-amber-500/10 text-amber-300 border border-amber-500/20 shrink-0">
                              {err.column}
                            </span>
                          )}
                          <span className="font-mono text-blue-400 shrink-0">
                            {err.supply || '—'}
                          </span>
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
                onClick={() => void handleConfirmImport()}
              >
                {importing
                  ? 'Importando lotes...'
                  : `Confirmar Importación (${validRows.length} válidos)`}
              </Button>
            </div>
          </div>
        </div>
      </div>

      <ImportSummaryModal
        isOpen={summaryData.open}
        onClose={() => {
          setSummaryData((p) => ({ ...p, open: false }));
          onClose();
        }}
        title="Resumen de Importación de Clientes"
        totalRecords={summaryData.total}
        successCount={summaryData.success}
        errorCount={summaryData.errors.length}
        errors={summaryData.errors}
      />
    </>
  );
}
