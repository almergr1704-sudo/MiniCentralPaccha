import React, { useEffect, useMemo, useState } from 'react';
import {
  Building2,
  CheckCircle2,
  CreditCard,
  Gauge,
  MapPin,
  Search,
  User,
  UserPlus,
  X,
  Zap,
} from 'lucide-react';
import { toast } from 'react-hot-toast';
import { useAuth } from '../contexts/AuthContext';
import { useConfirm, Button, Badge } from './ui';
import { formatCurrency, normalizeSearchText } from '../lib/utils';
import { generateNewServiceSalePDF } from '../lib/receipts';
import {
  ClientRecord,
  executeNewSaleTransaction,
  formatStructuredAddress,
  getClientDisplayName,
  SupplyInfoRecord,
} from '../services/clientsService';
import { GlobalSettings, SUPPLY_CODE_REGEX } from '../schemas';

interface NuevaVentaModalProps {
  isOpen: boolean;
  onClose: () => void;
  clients: ClientRecord[];
  supplies: SupplyInfoRecord[];
  settings: GlobalSettings;
  onSuccess?: () => void;
}

const DEFAULT_ADDRESS = {
  tipoVia: 'Jr.',
  nombreVia: '',
  numeroDireccion: 'S/N',
  sector: 'Paccha Centro',
  referenciaDireccion: '',
};

export function NuevaVentaModal({
  isOpen,
  onClose,
  clients,
  supplies,
  settings,
  onSuccess,
}: NuevaVentaModalProps) {
  const { user, userRole } = useAuth();
  const { confirm } = useConfirm();

  const [clientMode, setClientMode] = useState<'NEW' | 'EXISTING'>('NEW');
  const [clientSearch, setClientSearch] = useState('');
  const [existingClientId, setExistingClientId] = useState('');

  const [tipoPersona, setTipoPersona] = useState<'PERSONA' | 'EMPRESA'>('PERSONA');
  const [nombres, setNombres] = useState('');
  const [apellidoPaterno, setApellidoPaterno] = useState('');
  const [apellidoMaterno, setApellidoMaterno] = useState('');
  const [razonSocial, setRazonSocial] = useState('');
  const [dniRuc, setDniRuc] = useState('');
  const [telefono, setTelefono] = useState('');
  const [correo, setCorreo] = useState('');
  const [consentimientoDatos, setConsentimientoDatos] = useState(true);
  const [direccionCliente, setDireccionCliente] = useState({ ...DEFAULT_ADDRESS });

  const [supplyCodeMode, setSupplyCodeMode] = useState<'AUTO' | 'MANUAL'>('AUTO');
  const [manualSupplyCode, setManualSupplyCode] = useState('');
  const [useClientAddressForSupply, setUseClientAddressForSupply] = useState(true);
  const [direccionSuministro, setDireccionSuministro] = useState({ ...DEFAULT_ADDRESS });
  const [tipoServicio, setTipoServicio] = useState<'SOCIO' | 'USUARIO'>('USUARIO');
  const [faseSuministro, setFaseSuministro] = useState<'MONOFASICO' | 'TRIFASICO'>('MONOFASICO');

  const [medidorNumero, setMedidorNumero] = useState('');
  const [medidorMarca, setMedidorMarca] = useState('HEXING');
  const [medidorLecturaInicial, setMedidorLecturaInicial] = useState('0');
  const [medidorLecturaMaxima, setMedidorLecturaMaxima] = useState('');

  const [montoInstalacion, setMontoInstalacion] = useState<string>(
    String(settings.ventaNuevoServicio ?? 150)
  );
  const [metodoPago, setMetodoPago] = useState<'EFECTIVO' | 'TRANSFERENCIA' | 'TARJETA'>('EFECTIVO');
  const [observaciones, setObservaciones] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setMontoInstalacion(String(settings.ventaNuevoServicio ?? 150));
    }
  }, [isOpen, settings.ventaNuevoServicio]);

  const suppliesByClientId = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const s of supplies) {
      const list = map.get(s.titularActualId) ?? [];
      list.push(s.codigoSuministro);
      map.set(s.titularActualId, list);
    }
    return map;
  }, [supplies]);

  const filteredExistingClients = useMemo(() => {
    const q = normalizeSearchText(clientSearch);
    if (!q) return clients.slice(0, 8);
    return clients
      .filter((c) => {
        const name = normalizeSearchText(getClientDisplayName(c));
        const dni = c.dniRuc.toLowerCase();
        const clientSupplies = (suppliesByClientId.get(c.id) || []).join(' ').toLowerCase();
        return name.includes(q) || dni.includes(q) || clientSupplies.includes(q);
      })
      .slice(0, 10);
  }, [clients, clientSearch, suppliesByClientId]);

  const selectedExistingClient = useMemo(
    () => clients.find((c) => c.id === existingClientId) ?? null,
    [clients, existingClientId]
  );

  if (!isOpen) return null;

  const resetForm = () => {
    setClientMode('NEW');
    setClientSearch('');
    setExistingClientId('');
    setTipoPersona('PERSONA');
    setNombres('');
    setApellidoPaterno('');
    setApellidoMaterno('');
    setRazonSocial('');
    setDniRuc('');
    setTelefono('');
    setCorreo('');
    setConsentimientoDatos(true);
    setDireccionCliente({ ...DEFAULT_ADDRESS });
    setSupplyCodeMode('AUTO');
    setManualSupplyCode('');
    setUseClientAddressForSupply(true);
    setDireccionSuministro({ ...DEFAULT_ADDRESS });
    setTipoServicio('USUARIO');
    setFaseSuministro('MONOFASICO');
    setMedidorNumero('');
    setMedidorMarca('HEXING');
    setMedidorLecturaInicial('0');
    setMedidorLecturaMaxima('');
    setMontoInstalacion(String(settings.ventaNuevoServicio ?? 150));
    setMetodoPago('EFECTIVO');
    setObservaciones('');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !userRole) {
      toast.error('Sesión no válida.');
      return;
    }

    if (clientMode === 'EXISTING') {
      if (!selectedExistingClient) {
        toast.error('Seleccione un cliente existente del listado.');
        return;
      }
    } else {
      const cleanDoc = dniRuc.trim();
      if (tipoPersona === 'PERSONA' && !/^\d{8}$/.test(cleanDoc)) {
        toast.error('El DNI para Persona Natural debe tener 8 dígitos.');
        return;
      }
      if (tipoPersona === 'EMPRESA' && !/^\d{11}$/.test(cleanDoc)) {
        toast.error('El RUC para Persona Jurídica debe tener 11 dígitos.');
        return;
      }
      if (tipoPersona === 'PERSONA' && (!nombres.trim() || !apellidoPaterno.trim() || !apellidoMaterno.trim())) {
        toast.error('Ingrese nombres, apellido paterno y apellido materno.');
        return;
      }
      if (tipoPersona === 'EMPRESA' && razonSocial.trim().length < 2) {
        toast.error('Ingrese la razón social de la empresa.');
        return;
      }
      if (telefono.trim().length < 6) {
        toast.error('Ingrese un teléfono válido (mínimo 6 dígitos).');
        return;
      }
      if (!direccionCliente.nombreVia.trim() || !direccionCliente.sector.trim()) {
        toast.error('Complete la vía y el sector de la dirección del cliente.');
        return;
      }
    }

    if (supplyCodeMode === 'MANUAL') {
      const codeUpper = manualSupplyCode.trim().toUpperCase();
      if (!SUPPLY_CODE_REGEX.test(codeUpper)) {
        toast.error('El código de suministro debe tener 3-32 caracteres (letras, números o guiones).');
        return;
      }
    }

    const supplyAddr =
      clientMode === 'EXISTING' && useClientAddressForSupply && selectedExistingClient
        ? selectedExistingClient.direccion
        : useClientAddressForSupply
          ? direccionCliente
          : direccionSuministro;

    if (!supplyAddr.nombreVia.trim() || !supplyAddr.sector.trim()) {
      toast.error('Complete la dirección del suministro.');
      return;
    }

    const cleanMedidorNum = medidorNumero.trim();
    const hasMeter = cleanMedidorNum.length > 0;
    const cleanMedidorMarca = medidorMarca.trim();

    let lecturaIni: number | undefined;
    let lecturaMax: number | null = null;

    if (hasMeter) {
      if (cleanMedidorNum.length < 3 || cleanMedidorMarca.length < 2) {
        toast.error('Si ingresa un número de medidor, debe tener al menos 3 caracteres y especificar la marca.');
        return;
      }
      lecturaIni = Number(medidorLecturaInicial);
      if (Number.isNaN(lecturaIni) || lecturaIni < 0) {
        toast.error('La lectura inicial debe ser mayor o igual a 0.');
        return;
      }
      const rawMax = medidorLecturaMaxima.trim();
      if (rawMax !== '') {
        const parsedMax = Number(rawMax);
        if (Number.isNaN(parsedMax) || parsedMax <= 0) {
          toast.error('La lectura máxima debe ser mayor a 0 o dejarse vacía.');
          return;
        }
        lecturaMax = parsedMax;
      }
    }

    const monto = Number(montoInstalacion);
    if (Number.isNaN(monto) || monto < 0) {
      toast.error('El monto de instalación debe ser mayor o igual a 0.');
      return;
    }

    const displayClientName =
      clientMode === 'EXISTING' && selectedExistingClient
        ? getClientDisplayName(selectedExistingClient)
        : tipoPersona === 'EMPRESA'
          ? razonSocial.trim().toUpperCase()
          : `${nombres.trim()} ${apellidoPaterno.trim()} ${apellidoMaterno.trim()}`.trim();

    const ok = await confirm({
      title: 'Confirmar Venta de Nuevo Servicio',
      type: 'confirm',
      confirmLabel: 'Registrar y Emitir Comprobante',
      cancelLabel: 'Revisar',
      message: (
        <div className="space-y-1.5 text-xs">
          <p>
            <span className="text-slate-400">Titular:</span>{' '}
            <strong className="text-slate-100">{displayClientName}</strong>
          </p>
          <p>
            <span className="text-slate-400">Suministro:</span>{' '}
            <strong className="text-blue-400">
              {supplyCodeMode === 'AUTO' ? 'Correlativo automático (S-AAAA-NNNN)' : manualSupplyCode.trim().toUpperCase()}
            </strong>{' '}
            · {tipoServicio} · {faseSuministro}
          </p>
          <p>
            <span className="text-slate-400">Medidor:</span>{' '}
            {hasMeter ? (
              <>
                <strong className="text-slate-100">{cleanMedidorNum.toUpperCase()}</strong> ({cleanMedidorMarca})
              </>
            ) : (
              <strong className="text-amber-300">Sin medidor asignado</strong>
            )}
          </p>
          <p>
            <span className="text-slate-400">Cobro total:</span>{' '}
            <strong className="text-emerald-400">{formatCurrency(monto)}</strong> ({metodoPago})
          </p>
        </div>
      ),
    });

    if (!ok) return;

    setSubmitting(true);
    try {
      const clientAddrPayload =
        clientMode === 'EXISTING' && selectedExistingClient
          ? selectedExistingClient.direccion
          : direccionCliente;

      const result = await executeNewSaleTransaction(
        {
          clientMode,
          existingClientId: selectedExistingClient?.id,
          tipoPersona:
            clientMode === 'EXISTING' && selectedExistingClient
              ? selectedExistingClient.tipoPersona
              : tipoPersona,
          nombres,
          apellidoPaterno,
          apellidoMaterno,
          razonSocial,
          dniRuc:
            clientMode === 'EXISTING' && selectedExistingClient
              ? selectedExistingClient.dniRuc
              : dniRuc,
          telefono:
            clientMode === 'EXISTING' && selectedExistingClient
              ? selectedExistingClient.telefono
              : telefono,
          correo:
            clientMode === 'EXISTING' && selectedExistingClient
              ? selectedExistingClient.correo
              : correo,
          consentimientoDatos,
          direccionCliente: clientAddrPayload,
          supplyCodeMode,
          manualSupplyCode,
          useClientAddressForSupply,
          direccionSuministro: supplyAddr,
          tipoServicio,
          faseSuministro,
          medidorNumero: hasMeter ? cleanMedidorNum : undefined,
          medidorMarca: hasMeter ? cleanMedidorMarca : undefined,
          medidorLecturaInicial: hasMeter ? lecturaIni : undefined,
          medidorLecturaMaxima: hasMeter ? lecturaMax : null,
          montoInstalacion: monto,
          metodoPago,
          observaciones,
        },
        { uid: user.uid, role: userRole, email: user.email || undefined }
      );

      generateNewServiceSalePDF({
        comprobante: result.comprobante,
        fechaLima: result.fechaLima,
        clienteNombre: result.clienteNombre,
        dniRuc:
          clientMode === 'EXISTING' && selectedExistingClient
            ? selectedExistingClient.dniRuc
            : dniRuc.trim(),
        tipoPersona:
          clientMode === 'EXISTING' && selectedExistingClient
            ? selectedExistingClient.tipoPersona
            : tipoPersona,
        tipoServicio,
        codigoSuministro: result.codigoSuministro,
        faseSuministro,
        medidorNumero: hasMeter ? cleanMedidorNum.toUpperCase() : null,
        medidorMarca: hasMeter ? cleanMedidorMarca : null,
        direccionCompleta: formatStructuredAddress(supplyAddr),
        montoTotal: monto,
        metodoPago,
        observaciones,
        operadorEmail: user.email || undefined,
      });

      toast.success(
        `Venta registrada (${result.comprobante}) — Suministro ${result.codigoSuministro} habilitado.`
      );
      resetForm();
      onSuccess?.();
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Error al registrar la venta.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-3 sm:p-6 overflow-y-auto"
      role="dialog"
      aria-modal="true"
    >
      <div className="glass-card w-full max-w-4xl border-slate-700/80 shadow-2xl my-auto max-h-[92vh] flex flex-col">
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-800 flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-lg bg-[#3B82F6]/15 border border-[#3B82F6]/30 text-[#3B82F6]">
              <UserPlus className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-lg font-bold text-slate-100">Nueva Venta de Servicio</h2>
              <p className="text-xs text-slate-400">
                Alta atómica de cliente, suministro, medidor, historial de titularidad y comprobante
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800"
            aria-label="Cerrar"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="flex-1 overflow-y-auto p-6 space-y-6">
          {/* Step 1: Cliente Nuevo o Existente */}
          <section className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h3 className="text-sm font-semibold text-slate-200 flex items-center gap-2">
                <User className="w-4 h-4 text-[#3B82F6]" />
                <span>1. Titular del Servicio</span>
              </h3>
              <div className="inline-flex rounded-lg bg-[#0B0E14] p-1 border border-slate-800">
                <button
                  type="button"
                  onClick={() => setClientMode('NEW')}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                    clientMode === 'NEW'
                      ? 'bg-[#3B82F6] text-white'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Cliente Nuevo
                </button>
                <button
                  type="button"
                  onClick={() => setClientMode('EXISTING')}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                    clientMode === 'EXISTING'
                      ? 'bg-[#3B82F6] text-white'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Cliente Existente
                </button>
              </div>
            </div>

            {clientMode === 'EXISTING' ? (
              <div className="space-y-3 p-4 rounded-xl bg-[#0B0E14] border border-slate-800">
                <div className="relative">
                  <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={clientSearch}
                    onChange={(e) => setClientSearch(e.target.value)}
                    placeholder="Buscar por DNI/RUC, nombre o código de suministro..."
                    className="w-full pl-9 pr-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-[#3B82F6]"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-44 overflow-y-auto">
                  {filteredExistingClients.map((c) => {
                    const selected = c.id === existingClientId;
                    const codes = suppliesByClientId.get(c.id) || [];
                    return (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => setExistingClientId(c.id)}
                        className={`text-left p-3 rounded-lg border transition-colors ${
                          selected
                            ? 'bg-[#3B82F6]/15 border-[#3B82F6] text-slate-100'
                            : 'bg-slate-900/70 border-slate-800 text-slate-300 hover:border-slate-700'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-sm font-semibold truncate">{getClientDisplayName(c)}</span>
                          <Badge variant={c.tipo === 'SOCIO' ? 'success' : 'info'}>{c.tipo}</Badge>
                        </div>
                        <p className="text-xs text-slate-400 mt-1 font-mono">
                          DNI/RUC: {c.dniRuc} {codes.length > 0 ? `· Sum: ${codes.join(', ')}` : ''}
                        </p>
                      </button>
                    );
                  })}
                  {filteredExistingClients.length === 0 && (
                    <p className="text-xs text-slate-500 col-span-2 py-3 text-center">
                      No se encontraron clientes coincidentes.
                    </p>
                  )}
                </div>
              </div>
            ) : (
              <div className="space-y-4 p-4 rounded-xl bg-[#0B0E14] border border-slate-800">
                <div className="flex flex-wrap gap-3">
                  <button
                    type="button"
                    onClick={() => setTipoPersona('PERSONA')}
                    className={`flex items-center gap-2 px-3.5 py-2 rounded-lg border text-xs font-medium ${
                      tipoPersona === 'PERSONA'
                        ? 'bg-[#3B82F6]/15 border-[#3B82F6] text-[#3B82F6]'
                        : 'bg-slate-900 border-slate-700 text-slate-400'
                    }`}
                  >
                    <User className="w-4 h-4" />
                    <span>Persona Natural (DNI)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setTipoPersona('EMPRESA')}
                    className={`flex items-center gap-2 px-3.5 py-2 rounded-lg border text-xs font-medium ${
                      tipoPersona === 'EMPRESA'
                        ? 'bg-[#3B82F6]/15 border-[#3B82F6] text-[#3B82F6]'
                        : 'bg-slate-900 border-slate-700 text-slate-400'
                    }`}
                  >
                    <Building2 className="w-4 h-4" />
                    <span>Persona Jurídica (RUC)</span>
                  </button>
                </div>

                {tipoPersona === 'PERSONA' ? (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-400 mb-1">Nombres *</label>
                      <input
                        type="text"
                        required
                        value={nombres}
                        onChange={(e) => setNombres(e.target.value)}
                        className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-sm text-slate-100"
                        placeholder="Ej. Juan Carlos"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-400 mb-1">Apellido Paterno *</label>
                      <input
                        type="text"
                        required
                        value={apellidoPaterno}
                        onChange={(e) => setApellidoPaterno(e.target.value)}
                        className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-sm text-slate-100"
                        placeholder="Ej. Quispe"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-400 mb-1">Apellido Materno *</label>
                      <input
                        type="text"
                        required
                        value={apellidoMaterno}
                        onChange={(e) => setApellidoMaterno(e.target.value)}
                        className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-sm text-slate-100"
                        placeholder="Ej. Huamán"
                      />
                    </div>
                  </div>
                ) : (
                  <div>
                    <label className="block text-xs font-medium text-slate-400 mb-1">Razón Social *</label>
                    <input
                      type="text"
                      required
                      value={razonSocial}
                      onChange={(e) => setRazonSocial(e.target.value)}
                      className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-sm text-slate-100"
                      placeholder="Ej. INVERSIONES COMUNALES PACCHA S.A.C."
                    />
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-400 mb-1">
                      {tipoPersona === 'PERSONA' ? 'DNI (8 dígitos) *' : 'RUC (11 dígitos) *'}
                    </label>
                    <input
                      type="text"
                      required
                      maxLength={tipoPersona === 'PERSONA' ? 8 : 11}
                      value={dniRuc}
                      onChange={(e) => setDniRuc(e.target.value.replace(/\D/g, ''))}
                      className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-sm font-mono text-slate-100"
                      placeholder={tipoPersona === 'PERSONA' ? '12345678' : '20123456789'}
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-400 mb-1">Teléfono *</label>
                    <input
                      type="text"
                      required
                      value={telefono}
                      onChange={(e) => setTelefono(e.target.value)}
                      className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-sm font-mono text-slate-100"
                      placeholder="987654321"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-400 mb-1">Correo electrónico</label>
                    <input
                      type="email"
                      value={correo}
                      onChange={(e) => setCorreo(e.target.value)}
                      className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-sm text-slate-100"
                      placeholder="correo@ejemplo.com"
                    />
                  </div>
                </div>

                {/* Dirección del Titular */}
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
                  <div>
                    <label className="block text-xs font-medium text-slate-400 mb-1">Tipo Vía</label>
                    <select
                      value={direccionCliente.tipoVia}
                      onChange={(e) =>
                        setDireccionCliente((prev) => ({ ...prev, tipoVia: e.target.value }))
                      }
                      className="w-full px-2.5 py-2 bg-slate-900 border border-slate-700 rounded-lg text-sm text-slate-100"
                    >
                      <option value="Jr.">Jr.</option>
                      <option value="Av.">Av.</option>
                      <option value="Calle">Calle</option>
                      <option value="Pasaje">Pasaje</option>
                      <option value="Carretera">Carretera</option>
                    </select>
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-medium text-slate-400 mb-1">Nombre de Vía *</label>
                    <input
                      type="text"
                      required
                      value={direccionCliente.nombreVia}
                      onChange={(e) =>
                        setDireccionCliente((prev) => ({ ...prev, nombreVia: e.target.value }))
                      }
                      className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-sm text-slate-100"
                      placeholder="Ej. Progreso"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-400 mb-1">Número / Mz</label>
                    <input
                      type="text"
                      value={direccionCliente.numeroDireccion}
                      onChange={(e) =>
                        setDireccionCliente((prev) => ({ ...prev, numeroDireccion: e.target.value }))
                      }
                      className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-sm text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-400 mb-1">Sector *</label>
                    <input
                      type="text"
                      required
                      value={direccionCliente.sector}
                      onChange={(e) =>
                        setDireccionCliente((prev) => ({ ...prev, sector: e.target.value }))
                      }
                      className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-sm text-slate-100"
                    />
                  </div>
                </div>

                <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={consentimientoDatos}
                    onChange={(e) => setConsentimientoDatos(e.target.checked)}
                    className="rounded border-slate-600 bg-slate-900 text-[#3B82F6]"
                  />
                  <span>Titular otorga consentimiento para tratamiento de datos personales (Ley N° 29733).</span>
                </label>
              </div>
            )}
          </section>

          {/* Step 2: Suministro & Dirección del Servicio */}
          <section className="space-y-4">
            <h3 className="text-sm font-semibold text-slate-200 flex items-center gap-2">
              <Zap className="w-4 h-4 text-[#10B981]" />
              <span>2. Configuración del Suministro y Dirección del Servicio</span>
            </h3>

            <div className="p-4 rounded-xl bg-[#0B0E14] border border-slate-800 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-400 mb-1">
                    Código de Suministro
                  </label>
                  <select
                    value={supplyCodeMode}
                    onChange={(e) => setSupplyCodeMode(e.target.value as 'AUTO' | 'MANUAL')}
                    className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-sm text-slate-100"
                  >
                    <option value="AUTO">Correlativo Automático (S-AAAA-NNNN)</option>
                    <option value="MANUAL">Código Manual</option>
                  </select>
                </div>

                {supplyCodeMode === 'MANUAL' && (
                  <div>
                    <label className="block text-xs font-medium text-slate-400 mb-1">
                      Código Manual *
                    </label>
                    <input
                      type="text"
                      required
                      value={manualSupplyCode}
                      onChange={(e) => setManualSupplyCode(e.target.value.toUpperCase())}
                      className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-sm font-mono text-slate-100"
                      placeholder="SUM-0001"
                    />
                  </div>
                )}

                <div>
                  <label className="block text-xs font-medium text-slate-400 mb-1">
                    Condición del Servicio
                  </label>
                  <select
                    value={tipoServicio}
                    onChange={(e) => setTipoServicio(e.target.value as 'SOCIO' | 'USUARIO')}
                    className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-sm text-slate-100"
                  >
                    <option value="USUARIO">USUARIO (Tarifa Regular)</option>
                    <option value="SOCIO">SOCIO (Tarifa Comunal)</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-400 mb-1">
                    Fase del Suministro
                  </label>
                  <select
                    value={faseSuministro}
                    onChange={(e) =>
                      setFaseSuministro(e.target.value as 'MONOFASICO' | 'TRIFASICO')
                    }
                    className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-sm text-slate-100"
                  >
                    <option value="MONOFASICO">MONOFÁSICO</option>
                    <option value="TRIFASICO">TRIFÁSICO (+ recargo)</option>
                  </select>
                </div>
              </div>

              <div className="pt-2 border-t border-slate-800/80 space-y-3">
                <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={useClientAddressForSupply}
                    onChange={(e) => setUseClientAddressForSupply(e.target.checked)}
                    className="rounded border-slate-600 bg-slate-900 text-[#3B82F6]"
                  />
                  <MapPin className="w-3.5 h-3.5 text-slate-400" />
                  <span>Usar la misma dirección principal del titular para este suministro</span>
                </label>

                {!useClientAddressForSupply && (
                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
                    <div>
                      <label className="block text-xs font-medium text-slate-400 mb-1">Tipo Vía</label>
                      <select
                        value={direccionSuministro.tipoVia}
                        onChange={(e) =>
                          setDireccionSuministro((p) => ({ ...p, tipoVia: e.target.value }))
                        }
                        className="w-full px-2.5 py-2 bg-slate-900 border border-slate-700 rounded-lg text-sm text-slate-100"
                      >
                        <option value="Jr.">Jr.</option>
                        <option value="Av.">Av.</option>
                        <option value="Calle">Calle</option>
                        <option value="Pasaje">Pasaje</option>
                        <option value="Carretera">Carretera</option>
                      </select>
                    </div>
                    <div className="sm:col-span-2">
                      <label className="block text-xs font-medium text-slate-400 mb-1">
                        Nombre de Vía *
                      </label>
                      <input
                        type="text"
                        required
                        value={direccionSuministro.nombreVia}
                        onChange={(e) =>
                          setDireccionSuministro((p) => ({ ...p, nombreVia: e.target.value }))
                        }
                        className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-sm text-slate-100"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-400 mb-1">Número</label>
                      <input
                        type="text"
                        value={direccionSuministro.numeroDireccion}
                        onChange={(e) =>
                          setDireccionSuministro((p) => ({
                            ...p,
                            numeroDireccion: e.target.value,
                          }))
                        }
                        className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-sm text-slate-100"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-400 mb-1">Sector *</label>
                      <input
                        type="text"
                        required
                        value={direccionSuministro.sector}
                        onChange={(e) =>
                          setDireccionSuministro((p) => ({ ...p, sector: e.target.value }))
                        }
                        className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-sm text-slate-100"
                      />
                    </div>
                  </div>
                )}
              </div>
            </div>
          </section>

          {/* Step 3: Medidor */}
          <section className="space-y-4">
            <h3 className="text-sm font-semibold text-slate-200 flex items-center gap-2">
              <Gauge className="w-4 h-4 text-[#F59E0B]" />
              <span>3. Medidor Eléctrico Asignado (Opcional)</span>
            </h3>

            <div className="p-4 rounded-xl bg-[#0B0E14] border border-slate-800 space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-400 mb-1">
                    Número de Medidor
                  </label>
                  <input
                    type="text"
                    value={medidorNumero}
                    onChange={(e) => setMedidorNumero(e.target.value.toUpperCase())}
                    className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-sm font-mono text-slate-100"
                    placeholder="Opcional (ej. MED-10045)"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-400 mb-1">
                    {medidorNumero.trim().length > 0 ? 'Marca *' : 'Marca'}
                  </label>
                  <input
                    type="text"
                    required={medidorNumero.trim().length > 0}
                    disabled={medidorNumero.trim().length === 0}
                    value={medidorMarca}
                    onChange={(e) => setMedidorMarca(e.target.value)}
                    className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-sm text-slate-100 disabled:opacity-50 disabled:cursor-not-allowed"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-400 mb-1">
                    Lectura Inicial (kWh)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    required={medidorNumero.trim().length > 0}
                    disabled={medidorNumero.trim().length === 0}
                    value={medidorLecturaInicial}
                    onChange={(e) => setMedidorLecturaInicial(e.target.value)}
                    className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-sm font-mono text-slate-100 disabled:opacity-50 disabled:cursor-not-allowed"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-400 mb-1">
                    Lectura Máxima (Reinicio)
                  </label>
                  <input
                    type="number"
                    step="1"
                    min="1"
                    disabled={medidorNumero.trim().length === 0}
                    value={medidorLecturaMaxima}
                    onChange={(e) => setMedidorLecturaMaxima(e.target.value)}
                    placeholder="Vacío = sin límite"
                    className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-sm font-mono text-slate-100 disabled:opacity-50 disabled:cursor-not-allowed"
                  />
                  <p className="text-[11px] text-slate-500 mt-1">
                    Opcional. Solo si el medidor reinicia a cero
                  </p>
                </div>
              </div>
              {medidorNumero.trim().length === 0 && (
                <p className="text-xs text-slate-400">
                  Si deja el número de medidor vacío, el suministro se creará sin medidor asignado y podrá asignarle uno después desde Clientes.
                </p>
              )}
            </div>
          </section>

          {/* Step 4: Detalles de Cobro */}
          <section className="space-y-4">
            <h3 className="text-sm font-semibold text-slate-200 flex items-center gap-2">
              <CreditCard className="w-4 h-4 text-[#10B981]" />
              <span>4. Detalles de Cobro (Instalación / Trámite)</span>
            </h3>

            <div className="p-4 rounded-xl bg-[#0B0E14] border border-slate-800 space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-400 mb-1">
                    Monto de Instalación (S/) *
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    required
                    value={montoInstalacion}
                    onChange={(e) => setMontoInstalacion(e.target.value)}
                    className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-sm font-mono text-emerald-400 font-semibold"
                  />
                  <p className="text-[11px] text-slate-500 mt-1">
                    Tarifa base configurada: {formatCurrency(settings.ventaNuevoServicio)}
                  </p>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-400 mb-1">
                    Método de Pago
                  </label>
                  <select
                    value={metodoPago}
                    onChange={(e) =>
                      setMetodoPago(e.target.value as 'EFECTIVO' | 'TRANSFERENCIA' | 'TARJETA')
                    }
                    className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-sm text-slate-100"
                  >
                    <option value="EFECTIVO">Efectivo</option>
                    <option value="TRANSFERENCIA">Transferencia</option>
                    <option value="TARJETA">Tarjeta / POS</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-400 mb-1">
                    Total a Cobrar
                  </label>
                  <div className="px-3 py-2 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 font-mono font-bold text-base tabular-nums">
                    {formatCurrency(Number(montoInstalacion) || 0)}
                  </div>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-400 mb-1">Observaciones</label>
                <input
                  type="text"
                  maxLength={200}
                  value={observaciones}
                  onChange={(e) => setObservaciones(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-sm text-slate-100"
                  placeholder="Detalles adicionales de instalación o punto de acometida..."
                />
              </div>
            </div>
          </section>

          <div className="flex items-center justify-end gap-3 pt-4 border-t border-slate-800">
            <Button type="button" variant="outline" onClick={onClose} disabled={submitting}>
              Cancelar
            </Button>
            <Button type="submit" variant="success" disabled={submitting} className="gap-2">
              <CheckCircle2 className="w-4 h-4" />
              <span>{submitting ? 'Procesando venta...' : 'Confirmar y Emitir Comprobante'}</span>
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}
