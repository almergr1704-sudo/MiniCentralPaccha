import React, { useState, useMemo, useEffect } from 'react';
import { PlusCircle, Search, UserCheck, UserPlus, CheckCircle, X, DollarSign, Zap } from 'lucide-react';
import { useAppContext } from '../store/AppContext';
import { Button } from './ui';
import { useConfirm } from './ui/ConfirmDialog';
import { ClientFormFields } from './ClientFormFields';
import { normalizeSupplyCode, normalizeSearchText, scoreClientSuppliesMatch, normalizarNombreApellido } from '../lib/utils';
import { Client } from '../store/types';
import { toast } from 'react-hot-toast';
import { generateGeneralPaymentReceiptPDF } from '../lib/receipts';
import { useFormPristine } from '../hooks/useFormPristine';

interface NuevaVentaModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess?: (clientId: string, supplyCode: string) => void;
}

export function NuevaVentaModal({ isOpen, onClose, onSuccess }: NuevaVentaModalProps) {
  const { confirm } = useConfirm();
  const { 
    clients, 
    settings, 
    addClient, 
    updateClient, 
    addTransaction, 
    setSupplySocioStatus, 
    suppliesInfo 
  } = useAppContext();

  // Sale Type: new client vs existing client
  const [saleType, setSaleType] = useState<'NEW_CLIENT' | 'EXISTING_CLIENT'>('NEW_CLIENT');
  
  // Existing client selection
  const [selectedClientId, setSelectedClientId] = useState('');
  const [useExistingAddress, setUseExistingAddress] = useState(true);
  const [clientSearchQuery, setClientSearchQuery] = useState('');
  
  // Natural Person surname state
  const [apellidoPaterno, setApellidoPaterno] = useState('');
  const [apellidoMaterno, setApellidoMaterno] = useState('');

  // Form State
  const [formData, setFormData] = useState({
    tipoPersona: 'PERSONA' as 'PERSONA' | 'EMPRESA',
    nombres: '',
    apellidos: '',
    dni: '',
    direccion: '',
    sector: '',
    referenciaDireccion: '',
    telefono: '',
    codigoSuministro: '',
    numeroMedidor: '',
    tipo: 'USUARIO' as 'USUARIO' | 'SOCIO',
    categoria: 'MONOFASICO' as 'MONOFASICO' | 'TRIFASICO',
    montoPagado: settings?.ventaNuevoServicio || 0,
    observacionPago: 'Venta de Nuevo Servicio de Energía',
    tipoVia: '',
    nombreVia: '',
    numeroDireccion: '',
  });

  // Reset form whenever modal opens
  useEffect(() => {
    if (isOpen) {
      setApellidoPaterno('');
      setApellidoMaterno('');
      setFormData({
        tipoPersona: 'PERSONA',
        nombres: '',
        apellidos: '',
        dni: '',
        direccion: '',
        sector: '',
        referenciaDireccion: '',
        telefono: '',
        codigoSuministro: '',
        numeroMedidor: '',
        tipo: 'USUARIO',
        categoria: 'MONOFASICO',
        montoPagado: settings?.ventaNuevoServicio || 0,
        observacionPago: 'Venta de Nuevo Servicio de Energía',
        tipoVia: '',
        nombreVia: '',
        numeroDireccion: '',
      });
      setSaleType('NEW_CLIENT');
      setSelectedClientId('');
      setClientSearchQuery('');
      setUseExistingAddress(true);
    }
  }, [isOpen, settings]);

  const currentVentaState = useMemo(() => ({
    saleType,
    selectedClientId,
    useExistingAddress,
    apellidoPaterno,
    apellidoMaterno,
    formData
  }), [saleType, selectedClientId, useExistingAddress, apellidoPaterno, apellidoMaterno, formData]);

  const initialVentaState = useMemo(() => ({
    saleType: 'NEW_CLIENT' as const,
    selectedClientId: '',
    useExistingAddress: true,
    apellidoPaterno: '',
    apellidoMaterno: '',
    formData: {
      tipoPersona: 'PERSONA' as const,
      nombres: '',
      apellidos: '',
      dni: '',
      direccion: '',
      sector: '',
      referenciaDireccion: '',
      telefono: '',
      codigoSuministro: '',
      numeroMedidor: '',
      tipo: 'USUARIO' as const,
      categoria: 'MONOFASICO' as const,
      montoPagado: settings?.ventaNuevoServicio || 0,
      observacionPago: 'Venta de Nuevo Servicio de Energía',
      tipoVia: '',
      nombreVia: '',
      numeroDireccion: '',
    }
  }), [settings]);

  const { isDirty: isVentaDirty } = useFormPristine(initialVentaState, currentVentaState);

  // Calculate Next Suministro ID automatically
  const handleAutoGenerateSuministro = () => {
    let maxNum = 0;
    clients.forEach(c => {
      const sups = c.suministros?.length ? c.suministros : [c.codigoSuministro].filter(Boolean);
      sups.forEach(s => {
        if (!s) return;
        const norm = normalizeSupplyCode(s as string);
        const match = norm.match(/SUM-(\d+)/);
        if (match && match[1]) {
          const num = parseInt(match[1], 10);
          if (num > maxNum) maxNum = num;
        }
      });
    });
    const nextCode = `SUM-${String(maxNum + 1).padStart(4, '0')}`;
    setFormData(prev => ({ ...prev, codigoSuministro: nextCode }));
  };

  const selectedClient = useMemo(() => {
    return clients.find(c => c.id === selectedClientId);
  }, [clients, selectedClientId]);

  const filteredClients = useMemo(() => {
    if (!clientSearchQuery.trim()) return [];
    const query = normalizeSearchText(clientSearchQuery);
    const filtered = clients.filter(c => {
      const fullname = `${c.nombres} ${c.apellidos}`;
      const legacyName = c.nombre || '';
      const supScore = scoreClientSuppliesMatch(c.codigoSuministro, c.suministros, clientSearchQuery);
      return (
        supScore > 0 ||
        normalizeSearchText(c.dni || '').includes(query) ||
        normalizeSearchText(c.nombres || '').includes(query) ||
        normalizeSearchText(c.apellidos || '').includes(query) ||
        normalizeSearchText(fullname).includes(query) ||
        normalizeSearchText(legacyName).includes(query)
      );
    });

    // Sort: prioritize highest supply code match score, then sort alphabetically by name
    return [...filtered].sort((a, b) => {
      const scoreA = scoreClientSuppliesMatch(a.codigoSuministro, a.suministros, clientSearchQuery);
      const scoreB = scoreClientSuppliesMatch(b.codigoSuministro, b.suministros, clientSearchQuery);
      if (scoreA !== scoreB) {
        return scoreB - scoreA;
      }
      const nameA = (a.nombre || `${a.nombres || ''} ${a.apellidos || ''}`).trim();
      const nameB = (b.nombre || `${b.nombres || ''} ${b.apellidos || ''}`).trim();
      return nameA.localeCompare(nameB, 'es', { sensitivity: 'base' });
    });
  }, [clients, clientSearchQuery]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formData.codigoSuministro) {
      toast.error('Debe ingresar o generar un código de suministro');
      return;
    }

    const normSupply = normalizeSupplyCode(formData.codigoSuministro);

    // Validate that supply code is not already assigned to another client
    const existingSupplyOwner = clients.find(c => {
      const sups = c.suministros?.length ? c.suministros : [c.codigoSuministro].filter(Boolean);
      return sups.some(s => normalizeSupplyCode(s as string) === normSupply);
    });

    if (existingSupplyOwner && (saleType === 'NEW_CLIENT' || existingSupplyOwner.id !== selectedClientId)) {
      toast.error(`El suministro ${normSupply} ya se encuentra asignado a: ${existingSupplyOwner.nombres} ${existingSupplyOwner.apellidos}`);
      return;
    }

    const isConfirmed = await confirm({
      title: 'Registrar Nueva Venta de Servicio',
      message: '¿Está seguro de que desea realizar esta acción?\n\nVerifique la información antes de continuar.',
      confirmLabel: 'Confirmar Venta',
      cancelLabel: 'Cancelar',
    });

    if (!isConfirmed) return;
    
    try {
      let finalClientId = '';
      let targetClientObj: Client | null = null;
      let finalSupplyAddress = '';
      
      if (saleType === 'NEW_CLIENT') {
        if (formData.tipoPersona === 'PERSONA') {
          if (!formData.nombres.trim() || !apellidoPaterno.trim()) {
            toast.error('Los nombres y el apellido paterno son obligatorios');
            return;
          }
        } else {
          if (!formData.nombres.trim()) {
            toast.error('La Razón Social es obligatoria');
            return;
          }
        }
        
        const fullApellidos = formData.tipoPersona === 'PERSONA' 
          ? `${apellidoPaterno.trim()} ${apellidoMaterno.trim()}`.trim() 
          : '';

        const viaCombined = `${formData.tipoVia || ''} ${formData.nombreVia || ''}`.trim();
        const constructedDireccion = `${viaCombined}${formData.numeroDireccion ? ` N° ${formData.numeroDireccion}` : ''}${formData.sector ? ` - ${formData.sector}` : ''}`;
        finalSupplyAddress = constructedDireccion;

        const newClient = await addClient({
          nombres: normalizarNombreApellido(formData.nombres),
          apellidos: normalizarNombreApellido(fullApellidos),
          tipoPersona: formData.tipoPersona,
          dni: formData.dni.trim(),
          direccion: constructedDireccion,
          numeroDireccion: formData.numeroDireccion,
          referenciaDireccion: formData.referenciaDireccion,
          telefono: formData.telefono.trim(),
          correo: '',
          codigoSuministro: normSupply,
          suministros: [normSupply],
          numeroMedidor: formData.numeroMedidor ? formData.numeroMedidor.trim() : undefined,
          tipo: formData.tipo,
          faseSuministro: formData.categoria,
          estado: 'ACTIVO',
          tipoVia: formData.tipoVia,
          nombreVia: formData.nombreVia,
          sector: formData.sector
        });
        finalClientId = newClient.id;
        targetClientObj = newClient;

        await setSupplySocioStatus(normSupply, formData.tipo === 'SOCIO', {
          direccion: constructedDireccion,
          sector: formData.sector,
          referenciaDireccion: formData.referenciaDireccion,
          tipoVia: formData.tipoVia,
          nombreVia: formData.nombreVia,
          numeroDireccion: formData.numeroDireccion
        });
      } else {
        if (!selectedClientId) {
          toast.error('Debe seleccionar un cliente existente');
          return;
        }
        const clientObj = clients.find(c => c.id === selectedClientId);
        if (!clientObj) {
          toast.error('No se encontró el cliente seleccionado');
          return;
        }
        
        let targetDireccion = '';
        let targetSector = '';
        let targetReferencia = '';
        let targetTipoVia = '';
        let targetNombreVia = '';
        let targetNumeroDireccion = '';

        if (useExistingAddress) {
          targetDireccion = clientObj.direccion || '';
          targetSector = clientObj.sector || '';
          targetReferencia = clientObj.referenciaDireccion || '';
          targetTipoVia = clientObj.tipoVia || '';
          targetNombreVia = clientObj.nombreVia || '';
          targetNumeroDireccion = clientObj.numeroDireccion || '';
        } else {
          const viaCombined = `${formData.tipoVia || ''} ${formData.nombreVia || ''}`.trim();
          targetDireccion = `${viaCombined}${formData.numeroDireccion ? ` N° ${formData.numeroDireccion}` : ''}${formData.sector ? ` - ${formData.sector}` : ''}`;
          targetSector = formData.sector;
          targetReferencia = formData.referenciaDireccion;
          targetTipoVia = formData.tipoVia;
          targetNombreVia = formData.nombreVia;
          targetNumeroDireccion = formData.numeroDireccion;
        }
        finalSupplyAddress = targetDireccion;

        const updatedSuministros = Array.from(new Set([...(clientObj.suministros || []), normSupply]));

        await updateClient(selectedClientId, {
          suministros: updatedSuministros,
          numeroMedidor: formData.numeroMedidor ? formData.numeroMedidor.trim() : clientObj.numeroMedidor
        });

        await setSupplySocioStatus(normSupply, formData.tipo === 'SOCIO', {
          direccion: targetDireccion,
          sector: targetSector,
          referenciaDireccion: targetReferencia,
          tipoVia: targetTipoVia,
          nombreVia: targetNombreVia,
          numeroDireccion: targetNumeroDireccion
        });
        finalClientId = selectedClientId;
        targetClientObj = {
          ...clientObj,
          suministros: updatedSuministros
        };
      }

      // Add transaction for the sale and automatically issue/generate the official payment receipt
      if (formData.montoPagado > 0) {
        const newTx = await addTransaction({
          tipo: 'INGRESO',
          categoria: 'VENTA_SERVICIO',
          monto: Number(formData.montoPagado),
          descripcion: formData.observacionPago || 'Venta de Nuevo Servicio de Energía',
          fecha: new Date().toISOString(),
          clientId: finalClientId,
          codigoSuministro: normSupply,
          referencia: `Venta Suministro: ${normSupply}`,
          comprobante: '',
          metodoPago: 'EFECTIVO'
        });

        if (newTx && targetClientObj) {
          generateGeneralPaymentReceiptPDF(newTx, targetClientObj, finalSupplyAddress);
        }
      }

      toast.success('✅ Venta registrada y procesada correctamente.');
      onSuccess?.(finalClientId, normSupply);
      onClose();
    } catch (error: any) {
      toast.error(error?.message || '❌ No se pudo registrar la venta.');
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto" aria-labelledby="modal-nueva-venta" role="dialog" aria-modal="true">
      <div className="flex items-center justify-center min-h-screen px-4 pt-4 pb-20 text-center sm:p-0">
        <div className="fixed inset-0 transition-opacity bg-slate-950/80 backdrop-blur-sm" onClick={onClose}></div>
        <div className="relative z-10 inline-block w-full max-w-2xl text-left align-middle transition-all transform bg-[#0B0E14] border border-slate-800 rounded-xl shadow-2xl sm:my-8 text-slate-200 overflow-hidden">
          <form onSubmit={handleSubmit}>
            {/* MODAL HEADER */}
            <div className="px-6 py-4 border-b border-slate-800 flex justify-between items-center bg-slate-900/60">
              <div className="flex items-center gap-2.5">
                <div className="p-2 bg-blue-500/10 rounded-lg text-blue-400 border border-blue-500/20">
                  <PlusCircle className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-lg font-semibold text-white">
                    Nueva Venta de Servicio
                  </h3>
                  <p className="text-xs text-slate-400">
                    Registro de cliente, asignación de suministro y cobro por instalación
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="text-slate-400 hover:text-slate-200 p-1.5 rounded-lg hover:bg-slate-800 transition"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            
            <div className="px-6 py-5 space-y-6 max-h-[72vh] overflow-y-auto">
              {/* TIPO DE CLIENTE SELECTOR */}
              <div className="flex bg-slate-900 p-1 rounded-lg border border-slate-800">
                <button 
                  type="button" 
                  onClick={() => setSaleType('NEW_CLIENT')}
                  className={`flex-1 py-2 text-xs font-semibold rounded-md flex items-center justify-center gap-2 transition-all ${
                    saleType === 'NEW_CLIENT' 
                      ? 'bg-blue-600 text-white shadow-sm' 
                      : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/60'
                  }`}
                >
                  <UserPlus className="w-4 h-4" /> Cliente Nuevo
                </button>
                <button 
                  type="button" 
                  onClick={() => setSaleType('EXISTING_CLIENT')}
                  className={`flex-1 py-2 text-xs font-semibold rounded-md flex items-center justify-center gap-2 transition-all ${
                    saleType === 'EXISTING_CLIENT' 
                      ? 'bg-blue-600 text-white shadow-sm' 
                      : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/60'
                  }`}
                >
                  <UserCheck className="w-4 h-4" /> Cliente Existente
                </button>
              </div>

              {saleType === 'EXISTING_CLIENT' ? (
                <div className="space-y-3">
                  {selectedClientId && selectedClient ? (
                    <div className="bg-slate-900/50 p-4 rounded-lg border border-slate-800 space-y-3 relative">
                      <div className="flex justify-between items-start">
                        <div>
                          <span className="text-[10px] font-bold uppercase text-blue-400 tracking-wider bg-blue-500/10 px-2 py-0.5 rounded border border-blue-500/20">
                            Cliente Seleccionado
                          </span>
                          <p className="text-base font-bold text-white mt-1.5">
                            {selectedClient.nombres} {selectedClient.apellidos}
                          </p>
                        </div>
                        <Button 
                          type="button" 
                          variant="outline" 
                          size="sm" 
                          className="text-xs text-rose-400 border-rose-500/30 hover:bg-rose-500/10 hover:text-rose-300" 
                          onClick={() => {
                            setSelectedClientId('');
                            setClientSearchQuery('');
                          }}
                        >
                          Cambiar Cliente
                        </Button>
                      </div>

                      <div className="grid grid-cols-2 gap-3 text-xs text-slate-300 border-t border-slate-800/80 pt-2.5">
                        <div>
                          <span className="text-slate-500 block">DNI / RUC</span>
                          <span className="font-semibold text-slate-200">{selectedClient.dni || 'No Registrado'}</span>
                        </div>
                        <div>
                          <span className="text-slate-500 block">Teléfono</span>
                          <span className="font-semibold text-slate-200">{selectedClient.telefono || 'No Registrado'}</span>
                        </div>
                        <div>
                          <span className="text-slate-500 block">Condición</span>
                          <span className={`inline-block px-2 py-0.5 rounded text-[10px] font-semibold ${selectedClient.tipo === 'SOCIO' ? 'bg-amber-500/10 text-amber-400 border border-amber-500/20' : 'bg-blue-500/10 text-blue-400 border border-blue-500/20'}`}>
                            {selectedClient.tipo === 'SOCIO' ? 'Socio' : 'Usuario'}
                          </span>
                        </div>
                        <div>
                          <span className="text-slate-500 block">Estado Actual</span>
                          <span className={`inline-block px-2 py-0.5 rounded text-[10px] font-semibold ${selectedClient.estado === 'ACTIVO' ? 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/20' : 'bg-rose-500/10 text-rose-400 border border-rose-500/20'}`}>
                            {selectedClient.estado}
                          </span>
                        </div>
                        <div className="col-span-2">
                          <span className="text-slate-500 block">Dirección Registrada</span>
                          <span className="font-semibold text-slate-200">{selectedClient.direccion || 'Sin Dirección'}</span>
                        </div>
                      </div>

                      {/* Existing supplies summary list */}
                      <div className="mt-3 bg-slate-950/60 p-3 rounded-lg border border-slate-800/80">
                        <h5 className="text-xs font-semibold text-amber-400 flex items-center gap-1.5 mb-2">
                          <span>⚠️ Suministros Existentes ({selectedClient.suministros?.length || 0})</span>
                        </h5>
                        {selectedClient.suministros && selectedClient.suministros.length > 0 ? (
                          <div className="flex flex-wrap gap-1.5">
                            {selectedClient.suministros.map(sup => (
                              <span key={sup} className="px-2.5 py-1 bg-slate-800 text-slate-200 font-mono text-xs rounded border border-slate-700 shadow-sm">
                                {normalizeSupplyCode(sup)}
                              </span>
                            ))}
                          </div>
                        ) : (
                          <p className="text-xs text-slate-400 italic">Este cliente no tiene suministros activos registrados todavía.</p>
                        )}
                        <p className="text-[11px] text-slate-400 mt-2 italic">
                          Al procesar la venta, se generará y anexará un suministro adicional a este cliente.
                        </p>
                      </div>

                      {/* Address selection for new supply of existing client */}
                      <div className="mt-4 pt-3 border-t border-slate-800/80 space-y-3">
                        <label className="block text-xs font-semibold uppercase text-slate-400 tracking-wider">Dirección para el Nuevo Suministro</label>
                        <div className="grid grid-cols-2 gap-3">
                          <button
                            type="button"
                            onClick={() => setUseExistingAddress(true)}
                            className={`py-2 px-3 text-xs font-medium rounded-lg border transition ${
                              useExistingAddress 
                                ? 'bg-blue-600/20 border-blue-500 text-blue-400 font-semibold' 
                                : 'bg-slate-900/60 border-slate-800 text-slate-400 hover:bg-slate-800'
                            }`}
                          >
                            Usar Misma Dirección
                          </button>
                          <button
                            type="button"
                            onClick={() => setUseExistingAddress(false)}
                            className={`py-2 px-3 text-xs font-medium rounded-lg border transition ${
                              !useExistingAddress 
                                ? 'bg-blue-600/20 border-blue-500 text-blue-400 font-semibold' 
                                : 'bg-slate-900/60 border-slate-800 text-slate-400 hover:bg-slate-800'
                            }`}
                          >
                            Registrar Nueva Dirección
                          </button>
                        </div>

                        {!useExistingAddress && (
                          <div className="space-y-3 bg-slate-950/60 p-3.5 rounded-lg border border-slate-800 mt-3">
                            <div className="text-xs font-bold uppercase text-blue-400 tracking-wider">Nueva Dirección Estructurada</div>
                            
                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                              <div>
                                <label className="block text-xs font-medium text-slate-400">Tipo de Vía *</label>
                                <select 
                                  required 
                                  value={formData.tipoVia} 
                                  onChange={e => setFormData({...formData, tipoVia: e.target.value})} 
                                  className="mt-1 block w-full bg-[#0B0E14] border border-slate-700 rounded-md py-1.5 px-3 text-xs focus:outline-none focus:ring-1 focus:ring-blue-500 text-slate-200"
                                >
                                  <option value="">-- Seleccionar --</option>
                                  <option value="Avenida">Avenida</option>
                                  <option value="Calle">Calle</option>
                                  <option value="Jirón">Jirón</option>
                                  <option value="Pasaje">Pasaje</option>
                                  <option value="Carretera">Carretera</option>
                                  <option value="Prolongación">Prolongación</option>
                                  <option value="Otros">Otros</option>
                                </select>
                              </div>
                              <div className="sm:col-span-2">
                                <label className="block text-xs font-medium text-slate-400">Nombre de la Vía *</label>
                                <input 
                                  type="text" 
                                  required 
                                  value={formData.nombreVia} 
                                  onChange={e => setFormData({...formData, nombreVia: e.target.value})} 
                                  placeholder="Ej: Larco, Bolognesi, etc."
                                  className="mt-1 block w-full bg-[#0B0E14] border border-slate-700 rounded-md py-1.5 px-3 text-xs focus:outline-none focus:ring-1 focus:ring-blue-500 text-slate-200" 
                                />
                              </div>
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                              <div>
                                <label className="block text-xs font-medium text-slate-400">N.º de Dirección *</label>
                                <input 
                                  type="text" 
                                  required 
                                  value={formData.numeroDireccion} 
                                  onChange={e => setFormData({...formData, numeroDireccion: e.target.value})} 
                                  placeholder="Ej: 123, S/N, Mz A Lt 5"
                                  className="mt-1 block w-full bg-[#0B0E14] border border-slate-700 rounded-md py-1.5 px-3 text-xs focus:outline-none focus:ring-1 focus:ring-blue-500 text-slate-200" 
                                />
                              </div>
                              <div>
                                <label className="block text-xs font-medium text-slate-400">Sector / Barrio / Urbanización *</label>
                                <input 
                                  type="text" 
                                  required 
                                  value={formData.sector} 
                                  onChange={e => setFormData({...formData, sector: e.target.value})} 
                                  placeholder="Ej: Sector Alto, Barrio San José"
                                  className="mt-1 block w-full bg-[#0B0E14] border border-slate-700 rounded-md py-1.5 px-3 text-xs focus:outline-none focus:ring-1 focus:ring-blue-500 text-slate-200" 
                                />
                              </div>
                            </div>

                            <div>
                              <label className="block text-xs font-medium text-slate-400">Referencia (Opcional)</label>
                              <input 
                                type="text" 
                                value={formData.referenciaDireccion} 
                                onChange={e => setFormData({...formData, referenciaDireccion: e.target.value})} 
                                placeholder="Ej: Costado del parque, portón azul"
                                className="mt-1 block w-full bg-[#0B0E14] border border-slate-700 rounded-md py-1.5 px-3 text-xs focus:outline-none focus:ring-1 focus:ring-blue-500 text-slate-200" 
                              />
                            </div>
                          </div>
                        )}
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      <label className="block text-xs font-semibold uppercase text-slate-400 tracking-wider">
                        Buscar Cliente por Suministro, DNI o Nombre
                      </label>
                      <div className="relative">
                        <input 
                          type="text" 
                          placeholder="Escriba DNI, Nombres, Apellidos o Suministro..." 
                          value={clientSearchQuery} 
                          onChange={(e) => setClientSearchQuery(e.target.value)} 
                          className="w-full bg-[#0B0E14] border border-slate-700 rounded-lg py-2.5 pl-10 pr-4 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 text-white placeholder:text-slate-500"
                        />
                        <Search className="absolute left-3.5 top-3 w-4 h-4 text-slate-400" />
                      </div>

                      {/* Search Results dropdown */}
                      {clientSearchQuery.trim() && (
                        <div className="bg-slate-900 border border-slate-800 rounded-lg max-h-56 overflow-y-auto divide-y divide-slate-800 mt-1 shadow-xl">
                          {filteredClients.length === 0 ? (
                            <div className="p-4 text-center text-xs text-slate-400">
                              No se encontraron coincidencias. Puede registrarlo como <span className="text-blue-400 font-semibold cursor-pointer underline hover:text-blue-300" onClick={() => { setSaleType('NEW_CLIENT'); setClientSearchQuery(''); }}>Cliente Nuevo</span>.
                            </div>
                          ) : (
                            filteredClients.map(c => {
                              const numSuministros = c.suministros?.length || 0;
                              return (
                                <div 
                                  key={c.id} 
                                  onClick={() => {
                                    setSelectedClientId(c.id);
                                    setClientSearchQuery('');
                                  }} 
                                  className="p-3 hover:bg-slate-800/70 transition-colors cursor-pointer flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                                >
                                  <div>
                                    <div className="font-semibold text-sm text-white">
                                      {c.nombres} {c.apellidos}
                                    </div>
                                    <div className="text-xs text-slate-400 flex flex-wrap gap-x-2 gap-y-0.5 mt-0.5">
                                      <span>DNI: <strong className="text-slate-300">{c.dni || 'N/A'}</strong></span>
                                      <span>•</span>
                                      <span className="truncate max-w-[200px]" title={c.direccion}>Dir: {c.direccion || 'Sin dirección'}</span>
                                    </div>
                                  </div>
                                  <div className="flex items-center gap-2 self-start sm:self-center">
                                    <span className="text-[10px] bg-slate-800 px-2 py-0.5 rounded border border-slate-700 font-mono text-slate-300">
                                      {numSuministros} sum.
                                    </span>
                                    <span className={`text-[10px] px-2 py-0.5 rounded font-semibold ${
                                      c.estado === 'ACTIVO' ? 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/20' :
                                      c.estado === 'CORTADO' ? 'bg-amber-500/10 text-amber-400 border border-amber-500/20' : 'bg-slate-500/10 text-slate-400'
                                    }`}>
                                      {c.estado}
                                    </span>
                                  </div>
                                </div>
                              );
                            })
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              ) : (
                <div className="bg-slate-900/40 p-4 rounded-lg border border-slate-800">
                  <div className="text-xs font-bold uppercase text-blue-400 tracking-wider border-b border-slate-800 pb-2 mb-3">
                    Datos del Nuevo Cliente
                  </div>
                  <ClientFormFields
                    values={{
                      tipoPersona: formData.tipoPersona,
                      nombres: formData.nombres,
                      apellidoPaterno: apellidoPaterno,
                      apellidoMaterno: apellidoMaterno,
                      dni: formData.dni,
                      tipoVia: formData.tipoVia,
                      nombreVia: formData.nombreVia,
                      numeroDireccion: formData.numeroDireccion,
                      sector: formData.sector,
                      referenciaDireccion: formData.referenciaDireccion,
                      telefono: formData.telefono,
                    }}
                    onChange={updated => {
                      if ('apellidoPaterno' in updated) {
                        setApellidoPaterno(updated.apellidoPaterno!);
                      }
                      if ('apellidoMaterno' in updated) {
                        setApellidoMaterno(updated.apellidoMaterno!);
                      }
                      setFormData(prev => ({
                        ...prev,
                        ...updated,
                        nombres: updated.nombres !== undefined ? updated.nombres : prev.nombres
                      }));
                    }}
                  />
                </div>
              )}

              {/* DATOS TÉCNICOS DEL SERVICIO */}
              <div className="bg-emerald-950/20 p-4 rounded-lg border border-emerald-800/30 space-y-4">
                <div className="text-xs font-bold uppercase text-emerald-400 tracking-wider flex items-center gap-1.5 border-b border-emerald-900/30 pb-2">
                  <Zap className="w-4 h-4" />
                  Datos Técnicos del Servicio
                </div>
                
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-300">Código Suministro *</label>
                    <div className="flex mt-1">
                      <input 
                        type="text" 
                        required 
                        value={formData.codigoSuministro} 
                        onChange={e => setFormData({...formData, codigoSuministro: e.target.value})} 
                        className="block w-full bg-[#0B0E14] border border-slate-700 rounded-l-lg py-2 px-3 text-sm focus:outline-none focus:ring-1 focus:ring-emerald-500 placeholder:text-slate-600 font-mono text-emerald-400 font-semibold" 
                        placeholder="Ej: SUM-0001"
                      />
                      <button 
                        type="button" 
                        onClick={handleAutoGenerateSuministro} 
                        className="bg-slate-800 hover:bg-slate-700 px-3.5 py-2 rounded-r-lg text-slate-200 text-xs font-medium whitespace-nowrap border border-l-0 border-slate-700 transition"
                      >
                        Generar
                      </button>
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-300">Número de Medidor</label>
                    <input 
                      type="text" 
                      value={formData.numeroMedidor} 
                      onChange={e => setFormData({...formData, numeroMedidor: e.target.value})} 
                      placeholder="Ej: MED-1001 (Opcional)" 
                      className="mt-1 block w-full bg-[#0B0E14] border border-slate-700 rounded-lg py-2 px-3 text-sm focus:outline-none focus:ring-1 focus:ring-emerald-500 placeholder:text-slate-600 text-slate-200" 
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-300 mb-1">Condición del Servicio</label>
                    <select 
                      value={formData.tipo} 
                      onChange={e => setFormData({...formData, tipo: e.target.value as any})} 
                      className="block w-full bg-[#0B0E14] border border-slate-700 rounded-lg py-2 px-3 text-xs focus:outline-none focus:ring-1 focus:ring-emerald-500 text-slate-200"
                    >
                      <option value="USUARIO">Solo Usuario (Tarifa Regular)</option>
                      <option value="SOCIO">Socio Titular (Con Derechos)</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-300 mb-1">Categoría (Fase)</label>
                    <select 
                      value={formData.categoria} 
                      onChange={e => setFormData({...formData, categoria: e.target.value as any})} 
                      className="block w-full bg-[#0B0E14] border border-slate-700 rounded-lg py-2 px-3 text-xs focus:outline-none focus:ring-1 focus:ring-emerald-500 text-slate-200"
                    >
                      <option value="MONOFASICO">Monofásico (Doméstico)</option>
                      <option value="TRIFASICO">Trifásico (Comercial / Industrial)</option>
                    </select>
                  </div>
                </div>
              </div>

              {/* DETALLES DE COBRO */}
              <div className="bg-slate-900/40 p-4 rounded-lg border border-slate-800 space-y-3">
                <div className="text-xs font-bold uppercase text-slate-300 tracking-wider flex items-center gap-1.5 border-b border-slate-800 pb-2">
                  <DollarSign className="w-4 h-4 text-emerald-400" />
                  Detalles de Cobro (Instalación / Trámite)
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-400">Monto Cobrado (S/)</label>
                    <input 
                      type="number" 
                      step="0.10" 
                      min="0" 
                      value={formData.montoPagado} 
                      onChange={e => setFormData({...formData, montoPagado: Number(e.target.value)})} 
                      className="mt-1 block w-full bg-[#0B0E14] border border-slate-700 rounded-lg py-2 px-3 text-lg font-bold text-emerald-400 focus:outline-none focus:ring-1 focus:ring-emerald-500 font-mono" 
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-400">Concepto Referencial</label>
                    <input 
                      type="text" 
                      value={formData.observacionPago} 
                      onChange={e => setFormData({...formData, observacionPago: e.target.value})} 
                      className="mt-1 block w-full bg-[#0B0E14] border border-slate-700 rounded-lg py-2 px-3 text-xs focus:outline-none focus:ring-1 focus:ring-blue-500 text-slate-200" 
                    />
                  </div>
                </div>
              </div>

            </div>
            
            {/* MODAL FOOTER */}
            <div className="px-6 py-4 border-t border-slate-800 flex justify-end gap-3 bg-slate-900/70 rounded-b-xl">
              <Button type="button" variant="cancel" onClick={onClose}>
                Cancelar
              </Button>
              <Button 
                type="submit" 
                variant="primary" 
                disabled={!isVentaDirty}
                className="bg-emerald-600 hover:bg-emerald-500 text-white shadow-lg shadow-emerald-900/20 disabled:opacity-50 disabled:cursor-not-allowed font-medium"
              >
                <CheckCircle className="w-4 h-4 mr-2" />
                Registrar Venta
              </Button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}
