import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  ExternalLink,
  FileCheck,
  Lock,
  MessageCircle,
  Search,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { toast } from 'react-hot-toast';
import { useAuth } from '../contexts/AuthContext';
import { isReadOnlyRole } from '../config/permissions';
import { Badge, Button, Card, CardContent, CardHeader, CardTitle } from '../components/ui';
import { maskDocumentNumber } from '../lib/exportUtils';
import { formatLimaDateTime, getLimaDateString, getLimaMonthString } from '../lib/timezone';
import {
  buildAssemblyNoticeMessage,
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
  updateClientDataConsent,
} from '../services/clientsService';

type TemplateType = 'RECIBO' | 'PRE_CORTE' | 'ASAMBLEA';

export default function Privacidad() {
  const { user, userRole } = useAuth();
  const readOnly = isReadOnlyRole(userRole);
  const canViewClients =
    userRole === 'ADMIN' || userRole === 'TESORERO' || userRole === 'FISCALIZADOR';
  const canEditConsent = (userRole === 'ADMIN' || userRole === 'TESORERO') && !readOnly;

  const [clients, setClients] = useState<ClientRecord[]>([]);
  const [supplies, setSupplies] = useState<SupplyInfoRecord[]>([]);
  const [searchTerm, setSearchTerm] = useState('');
  const [updatingClientId, setUpdatingClientId] = useState<string | null>(null);

  // WhatsApp Template Generator State
  const [templateType, setTemplateType] = useState<TemplateType>('RECIBO');
  const [waClientId, setWaClientId] = useState('');
  const [waPhone, setWaPhone] = useState('');
  const [waNombre, setWaNombre] = useState('Titular de Suministro');
  const [waSuministro, setWaSuministro] = useState('S-2026-0001');
  const [waRecibo, setWaRecibo] = useState(`REC-${getLimaMonthString()}-0001`);
  const [waMes, setWaMes] = useState(getLimaMonthString());
  const [waKwh, setWaKwh] = useState('45');
  const [waMonto, setWaMonto] = useState('32.50');
  const [waFechaLimite, setWaFechaLimite] = useState(getLimaDateString());
  const [waMotivoAsamblea, setWaMotivoAsamblea] = useState('Asamblea Ordinaria Comunal');
  const [waLugarAsamblea, setWaLugarAsamblea] = useState('Local Comunal Paccha');
  const [waInvitados, setWaInvitados] = useState<'SOCIO' | 'TODOS'>('SOCIO');

  useEffect(() => {
    if (!canViewClients) return;
    const u1 = subscribeAllClients(setClients);
    const u2 = subscribeSuppliesInfo(setSupplies);
    return () => {
      u1();
      u2();
    };
  }, [canViewClients]);

  const suppliesByClientId = useMemo(() => {
    const map = new Map<string, SupplyInfoRecord[]>();
    for (const s of supplies) {
      const list = map.get(s.titularActualId) || [];
      list.push(s);
      map.set(s.titularActualId, list);
    }
    return map;
  }, [supplies]);

  const handleSelectClientForWa = (clientId: string) => {
    setWaClientId(clientId);
    const c = clients.find((item) => item.id === clientId);
    if (!c) return;
    setWaNombre(getClientDisplayName(c));
    setWaPhone(c.telefono || '');
    const firstSupply = (suppliesByClientId.get(c.id) || [])[0];
    if (firstSupply) {
      setWaSuministro(firstSupply.codigoSuministro);
    }
  };

  const generatedMessage = useMemo(() => {
    if (templateType === 'RECIBO') {
      return buildReceiptNoticeMessage({
        clienteNombre: waNombre || 'Titular',
        codigoSuministro: waSuministro || 'S-0000',
        reciboNo: waRecibo || 'REC-0000',
        mes: waMes,
        kwh: Number(waKwh) || 0,
        saldo: Number(waMonto) || 0,
      });
    }
    if (templateType === 'PRE_CORTE') {
      return buildPreCorteNoticeMessage({
        clienteNombre: waNombre || 'Titular',
        codigoSuministro: waSuministro || 'S-0000',
        deudaTotal: Number(waMonto) || 0,
        fechaLimite: waFechaLimite,
      });
    }
    return buildAssemblyNoticeMessage({
      clienteNombre: waClientId ? waNombre : undefined,
      motivo: waMotivoAsamblea || 'Asamblea Comunal',
      fecha: `${waFechaLimite}T18:00:00`,
      lugar: waLugarAsamblea || 'Local Comunal Paccha',
      invitados: waInvitados,
    });
  }, [
    templateType,
    waNombre,
    waSuministro,
    waRecibo,
    waMes,
    waKwh,
    waMonto,
    waFechaLimite,
    waClientId,
    waMotivoAsamblea,
    waLugarAsamblea,
    waInvitados,
  ]);

  const waUrl = useMemo(() => buildWhatsAppUrl(waPhone, generatedMessage), [waPhone, generatedMessage]);

  const filteredClients = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return clients
      .filter((c) => c.estado !== 'INACTIVO')
      .filter((c) => {
        if (!q) return true;
        return (
          getClientDisplayName(c).toLowerCase().includes(q) ||
          c.dniRuc.toLowerCase().includes(q)
        );
      });
  }, [clients, searchTerm]);

  const consentStats = useMemo(() => {
    const active = clients.filter((c) => c.estado !== 'INACTIVO');
    const granted = active.filter((c) => c.consentimientoDatos).length;
    return {
      total: active.length,
      granted,
      pending: Math.max(0, active.length - granted),
    };
  }, [clients]);

  const handleToggleConsent = async (client: ClientRecord) => {
    if (!user || !userRole || !canEditConsent) return;
    setUpdatingClientId(client.id);
    try {
      await updateClientDataConsent({
        client,
        consentimientoDatos: !client.consentimientoDatos,
        actor: { uid: user.uid, role: userRole, email: user.email || undefined },
      });
      toast.success(
        !client.consentimientoDatos
          ? `Consentimiento Ley N° 29733 registrado para ${getClientDisplayName(client)}.`
          : `Consentimiento revocado y auditado para ${getClientDisplayName(client)}.`
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Error al actualizar consentimiento.');
    } finally {
      setUpdatingClientId(null);
    }
  };

  return (
    <div className="space-y-6 max-w-6xl">
      <div>
        <h2 className="text-2xl font-bold text-slate-100 flex items-center gap-2.5">
          <Lock className="w-6 h-6 text-[#10B981]" />
          <span>Privacidad (Ley N° 29733) y Plantillas WhatsApp</span>
        </h2>
        <p className="text-sm text-slate-400 mt-1">
          Política de Protección de Datos Personales del Perú, registro de consentimiento informado de socios/usuarios y mensajería directa wa.me.
        </p>
      </div>

      {/* Policy Card - Ley 29733 */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="p-2 rounded-lg bg-[#10B981]/10 border border-[#10B981]/30 text-[#10B981]">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div>
              <CardTitle>Política de Tratamiento de Datos Personales — Ley N° 29733 (Perú)</CardTitle>
              <p className="text-xs text-slate-400 mt-0.5">
                Conforme a la Ley N° 29733 y su Reglamento (D.S. N° 003-2013-JUS / D.S. N° 016-2024-JUS)
              </p>
            </div>
          </div>
          <Badge variant="success">Cumplimiento Comunal</Badge>
        </CardHeader>

        <CardContent className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs text-slate-300 leading-relaxed">
          <div className="p-4 rounded-xl bg-[#0B0E14] border border-slate-800 space-y-2">
            <h3 className="text-sm font-semibold text-slate-100">
              1. Responsable y Finalidad del Banco de Datos
            </h3>
            <p>
              La administración de <strong>MiniHydro PACCHA</strong> recopila y trata únicamente los datos indispensables (nombres/razón social, DNI/RUC, dirección del suministro, teléfono, correo opcional y registros de consumo/pagos/asistencia) con la finalidad exclusiva de prestar, facturar, cobrar y fiscalizar el servicio eléctrico comunal.
            </p>
            <h3 className="text-sm font-semibold text-slate-100 pt-2">
              2. Principio de Consentimiento y Seguridad
            </h3>
            <p>
              Todo titular otorga su consentimiento previo, informado y expreso. Los documentos de identidad (DNI/RUC) y sueldos se muestran enmascarados por defecto y su visualización o actualización queda registrada en la bitácora inmutable SHA-256 (<code className="font-mono text-blue-400">auditLogs</code>).
            </p>
          </div>

          <div className="p-4 rounded-xl bg-[#0B0E14] border border-slate-800 space-y-2">
            <h3 className="text-sm font-semibold text-slate-100">
              3. Derechos ARCO (Acceso, Rectificación, Cancelación y Oposición)
            </h3>
            <p>
              Los socios y usuarios pueden ejercer sus derechos ARCO solicitando la actualización, verificación o revocatoria de su consentimiento ante la Junta Directiva / Secretaría o Tesorería de MiniHydro PACCHA, conservándose únicamente la información contable y tributaria exigida por ley comunal.
            </p>
            <h3 className="text-sm font-semibold text-slate-100 pt-2">
              4. Uso de Mensajería WhatsApp (wa.me)
            </h3>
            <p>
              Los enlaces <code className="font-mono text-emerald-400">wa.me</code> se generan bajo demanda en el navegador del operador autorizado sin compartir bases de datos con terceros ni automatizar envíos masivos no solicitados.
            </p>
          </div>
        </CardContent>
      </Card>

      {/* WhatsApp Templates Interactive Generator */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <MessageCircle className="w-5 h-5 text-emerald-400" />
            <span>Plantillas Oficiales de Comunicación por WhatsApp (wa.me)</span>
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap gap-2">
            {(
              [
                ['RECIBO', 'Aviso de Recibo'],
                ['PRE_CORTE', 'Notificación de Pre-Corte'],
                ['ASAMBLEA', 'Convocatoria a Asamblea'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setTemplateType(key)}
                className={`px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors ${
                  templateType === key
                    ? 'bg-emerald-500 text-slate-950'
                    : 'bg-slate-800/80 text-slate-300 hover:bg-slate-800'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            <div className="lg:col-span-6 grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              {canViewClients && clients.length > 0 && (
                <div className="sm:col-span-2">
                  <label className="block text-slate-400 mb-1">
                    Autocompletar desde padrón de clientes (opcional)
                  </label>
                  <select
                    value={waClientId}
                    onChange={(e) => handleSelectClientForWa(e.target.value)}
                    className="w-full px-3 py-2 bg-[#0B0E14] border border-slate-700 rounded-lg text-xs text-slate-100"
                  >
                    <option value="">-- Ingreso manual --</option>
                    {clients
                      .filter((c) => c.estado !== 'INACTIVO')
                      .map((c) => (
                        <option key={c.id} value={c.id}>
                          {getClientDisplayName(c)} ({c.telefono || 'Sin teléfono'})
                        </option>
                      ))}
                  </select>
                </div>
              )}

              <div>
                <label className="block text-slate-400 mb-1">Teléfono destino (Perú)</label>
                <input
                  type="text"
                  value={waPhone}
                  onChange={(e) => setWaPhone(e.target.value)}
                  placeholder="987654321"
                  className="w-full px-3 py-2 bg-[#0B0E14] border border-slate-700 rounded-lg text-sm font-mono text-slate-100"
                />
              </div>

              <div>
                <label className="block text-slate-400 mb-1">Nombre del titular</label>
                <input
                  type="text"
                  value={waNombre}
                  onChange={(e) => setWaNombre(e.target.value)}
                  className="w-full px-3 py-2 bg-[#0B0E14] border border-slate-700 rounded-lg text-sm text-slate-100"
                />
              </div>

              {templateType !== 'ASAMBLEA' && (
                <>
                  <div>
                    <label className="block text-slate-400 mb-1">Código Suministro</label>
                    <input
                      type="text"
                      value={waSuministro}
                      onChange={(e) => setWaSuministro(e.target.value)}
                      className="w-full px-3 py-2 bg-[#0B0E14] border border-slate-700 rounded-lg text-sm font-mono text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-400 mb-1">Importe / Deuda (S/)</label>
                    <input
                      type="number"
                      step="0.1"
                      value={waMonto}
                      onChange={(e) => setWaMonto(e.target.value)}
                      className="w-full px-3 py-2 bg-[#0B0E14] border border-slate-700 rounded-lg text-sm font-mono text-slate-100"
                    />
                  </div>
                </>
              )}

              {templateType === 'RECIBO' && (
                <>
                  <div>
                    <label className="block text-slate-400 mb-1">N° Recibo</label>
                    <input
                      type="text"
                      value={waRecibo}
                      onChange={(e) => setWaRecibo(e.target.value)}
                      className="w-full px-3 py-2 bg-[#0B0E14] border border-slate-700 rounded-lg text-sm font-mono text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-400 mb-1">Mes (YYYY-MM) / kWh</label>
                    <div className="grid grid-cols-2 gap-2">
                      <input
                        type="month"
                        value={waMes}
                        onChange={(e) => setWaMes(e.target.value)}
                        className="px-2 py-2 bg-[#0B0E14] border border-slate-700 rounded-lg text-xs font-mono text-slate-100"
                      />
                      <input
                        type="number"
                        step="0.1"
                        value={waKwh}
                        onChange={(e) => setWaKwh(e.target.value)}
                        className="px-2 py-2 bg-[#0B0E14] border border-slate-700 rounded-lg text-xs font-mono text-slate-100"
                      />
                    </div>
                  </div>
                </>
              )}

              {templateType === 'PRE_CORTE' && (
                <div className="sm:col-span-2">
                  <label className="block text-slate-400 mb-1">Fecha Límite de Regularización</label>
                  <input
                    type="date"
                    value={waFechaLimite}
                    onChange={(e) => setWaFechaLimite(e.target.value)}
                    className="w-full px-3 py-2 bg-[#0B0E14] border border-slate-700 rounded-lg text-sm font-mono text-slate-100"
                  />
                </div>
              )}

              {templateType === 'ASAMBLEA' && (
                <>
                  <div className="sm:col-span-2">
                    <label className="block text-slate-400 mb-1">Motivo de Asamblea</label>
                    <input
                      type="text"
                      value={waMotivoAsamblea}
                      onChange={(e) => setWaMotivoAsamblea(e.target.value)}
                      className="w-full px-3 py-2 bg-[#0B0E14] border border-slate-700 rounded-lg text-sm text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-400 mb-1">Fecha</label>
                    <input
                      type="date"
                      value={waFechaLimite}
                      onChange={(e) => setWaFechaLimite(e.target.value)}
                      className="w-full px-3 py-2 bg-[#0B0E14] border border-slate-700 rounded-lg text-sm font-mono text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-400 mb-1">Convocados</label>
                    <select
                      value={waInvitados}
                      onChange={(e) => setWaInvitados(e.target.value as 'SOCIO' | 'TODOS')}
                      className="w-full px-3 py-2 bg-[#0B0E14] border border-slate-700 rounded-lg text-sm text-slate-100"
                    >
                      <option value="SOCIO">Solo Socios</option>
                      <option value="TODOS">Todos</option>
                    </select>
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-slate-400 mb-1">Lugar</label>
                    <input
                      type="text"
                      value={waLugarAsamblea}
                      onChange={(e) => setWaLugarAsamblea(e.target.value)}
                      className="w-full px-3 py-2 bg-[#0B0E14] border border-slate-700 rounded-lg text-sm text-slate-100"
                    />
                  </div>
                </>
              )}
            </div>

            <div className="lg:col-span-6 p-4 rounded-xl bg-[#0B0E14] border border-slate-800 space-y-3">
              <div className="flex items-center justify-between">
                <p className="text-xs font-semibold text-slate-300">Vista previa del mensaje</p>
                <Badge variant="info">wa.me</Badge>
              </div>
              <pre className="whitespace-pre-wrap text-xs text-slate-200 font-sans leading-relaxed bg-slate-900/70 p-3.5 rounded-lg border border-slate-800">
                {generatedMessage}
              </pre>
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <span className="text-[11px] text-slate-500">
                  {waPhone.trim()
                    ? 'Se abrirá chat directo con el número indicado.'
                    : 'Sin número: WhatsApp te permitirá elegir el contacto o grupo.'}
                </span>
                <a
                  href={waUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#10B981] hover:bg-emerald-400 text-slate-950 font-semibold text-xs transition-colors"
                >
                  <MessageCircle className="w-4 h-4" />
                  <span>Enviar por WhatsApp</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              </div>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Client Data Consent Registry (ADMIN / TESORERO / FISCALIZADOR) */}
      {canViewClients && (
        <Card>
          <CardHeader className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <CardTitle className="flex items-center gap-2">
                <FileCheck className="w-5 h-5 text-[#3B82F6]" />
                <span>Registro de Consentimiento del Socio / Usuario (Ley N° 29733)</span>
              </CardTitle>
              <p className="text-xs text-slate-400 mt-0.5">
                Otorgados: <strong className="text-emerald-400">{consentStats.granted}</strong> · Pendientes:{' '}
                <strong className="text-amber-400">{consentStats.pending}</strong> (Total activos: {consentStats.total})
              </p>
            </div>

            <div className="relative w-full sm:w-64">
              <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Buscar titular o DNI/RUC..."
                className="w-full pl-9 pr-3 py-1.5 bg-[#0B0E14] border border-slate-700 rounded-lg text-xs text-slate-100"
              />
            </div>
          </CardHeader>

          <CardContent className="p-0">
            <div className="overflow-x-auto max-h-[420px] overflow-y-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-800 bg-slate-900/60 text-[11px] uppercase text-slate-400">
                    <th className="py-3 px-4">Titular</th>
                    <th className="py-3 px-4">DNI / RUC</th>
                    <th className="py-3 px-4">Tipo</th>
                    <th className="py-3 px-4">Consentimiento Ley 29733</th>
                    <th className="py-3 px-4">Fecha Registro</th>
                    {canEditConsent && <th className="py-3 px-4 text-right">Acción</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {filteredClients.slice(0, 100).map((c) => (
                    <tr key={c.id} className="hover:bg-slate-800/30">
                      <td className="py-2.5 px-4 font-medium text-slate-100">
                        {getClientDisplayName(c)}
                      </td>
                      <td className="py-2.5 px-4 font-mono text-slate-400">
                        {maskDocumentNumber(c.dniRuc)}
                      </td>
                      <td className="py-2.5 px-4">
                        <Badge variant={c.tipo === 'SOCIO' ? 'success' : 'info'}>{c.tipo}</Badge>
                      </td>
                      <td className="py-2.5 px-4">
                        {c.consentimientoDatos ? (
                          <span className="inline-flex items-center gap-1 text-emerald-400 font-semibold">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>Otorgado</span>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-amber-400 font-semibold">
                            <XCircle className="w-3.5 h-3.5" />
                            <span>Pendiente</span>
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-4 text-slate-400 font-mono">
                        {c.consentimientoFecha
                          ? formatLimaDateTime(c.consentimientoFecha)
                          : c.consentimientoDatos
                            ? formatLimaDateTime(c.fechaRegistro)
                            : '—'}
                      </td>
                      {canEditConsent && (
                        <td className="py-2.5 px-4 text-right">
                          <Button
                            type="button"
                            size="sm"
                            variant={c.consentimientoDatos ? 'outline' : 'success'}
                            disabled={updatingClientId === c.id}
                            onClick={() => void handleToggleConsent(c)}
                          >
                            {updatingClientId === c.id
                              ? 'Guardando...'
                              : c.consentimientoDatos
                                ? 'Revocar'
                                : 'Registrar Consentimiento'}
                          </Button>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
