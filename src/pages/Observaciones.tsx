import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  Eye,
  FileSpreadsheet,
  MessageSquare,
  Plus,
  Search,
  X,
} from 'lucide-react';
import { toast } from 'react-hot-toast';
import { useAuth } from '../contexts/AuthContext';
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
} from '../components/ui';
import { formatLimaDateTime, getLimaDateString } from '../lib/timezone';
import { exportRowsToExcel, exportTableToPdf } from '../lib/exportUtils';
import {
  createObservation,
  ObservacionRecord,
  subscribeObservaciones,
  updateObservationResponse,
} from '../services/finanzasService';

const PAGE_SIZE = 25;

export default function Observaciones() {
  const { user, userRole } = useAuth();
  const canCreate = userRole === 'FISCALIZADOR' || userRole === 'ADMIN';
  const canRespond = userRole === 'ADMIN' || userRole === 'TESORERO';

  const [observaciones, setObservaciones] = useState<ObservacionRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [estadoFilter, setEstadoFilter] = useState<string>('TODOS');
  const [severidadFilter, setSeveridadFilter] = useState<string>('TODOS');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);

  // Create Modal
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [titulo, setTitulo] = useState('');
  const [moduloAfectado, setModuloAfectado] = useState<
    'FINANZAS' | 'CLIENTES' | 'CONSUMOS' | 'TRABAJADORES' | 'REUNIONES' | 'MULTAS' | 'SUMINISTROS'
  >('FINANZAS');
  const [referenciaId, setReferenciaId] = useState('');
  const [severidad, setSeveridad] = useState<'BAJA' | 'MEDIA' | 'ALTA' | 'CRITICA'>('MEDIA');
  const [detalle, setDetalle] = useState('');
  const [savingNew, setSavingNew] = useState(false);

  // Respond Modal
  const [respondTarget, setRespondTarget] = useState<ObservacionRecord | null>(null);
  const [respEstado, setRespEstado] = useState<'ABIERTA' | 'EN_SEGUIMIENTO' | 'SUBSANADA'>(
    'EN_SEGUIMIENTO'
  );
  const [respTexto, setRespTexto] = useState('');
  const [savingResp, setSavingResp] = useState(false);

  useEffect(() => {
    setLoading(true);
    const unsub = subscribeObservaciones(
      (data) => {
        setObservaciones(data);
        setLoading(false);
      },
      (err) => {
        setError(err.message);
        setLoading(false);
      }
    );
    return () => unsub();
  }, []);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return observaciones.filter((o) => {
      if (estadoFilter !== 'TODOS' && o.estado !== estadoFilter) return false;
      if (severidadFilter !== 'TODOS' && o.severidad !== severidadFilter) return false;
      if (!q) return true;
      return (
        o.titulo.toLowerCase().includes(q) ||
        o.detalle.toLowerCase().includes(q) ||
        (o.referenciaId || '').toLowerCase().includes(q) ||
        o.moduloAfectado.toLowerCase().includes(q)
      );
    });
  }, [observaciones, estadoFilter, severidadFilter, search]);

  useEffect(() => {
    setPage(1);
  }, [estadoFilter, severidadFilter, search]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const paginated = useMemo(
    () => filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE),
    [filtered, page]
  );

  const kpis = useMemo(() => {
    return {
      abiertas: observaciones.filter((o) => o.estado === 'ABIERTA').length,
      seguimiento: observaciones.filter((o) => o.estado === 'EN_SEGUIMIENTO').length,
      subsanadas: observaciones.filter((o) => o.estado === 'SUBSANADA').length,
      criticas: observaciones.filter(
        (o) => (o.severidad === 'ALTA' || o.severidad === 'CRITICA') && o.estado !== 'SUBSANADA'
      ).length,
    };
  }, [observaciones]);

  const handleCreateObservation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !userRole || !canCreate) return;
    setSavingNew(true);
    try {
      await createObservation(
        {
          titulo,
          moduloAfectado,
          referenciaId,
          detalle,
          severidad,
        },
        { uid: user.uid, role: userRole, email: user.email || undefined }
      );
      toast.success('Observación registrada y auditada.');
      setShowCreateModal(false);
      setTitulo('');
      setReferenciaId('');
      setDetalle('');
      setSeveridad('MEDIA');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Error al registrar observación.');
    } finally {
      setSavingNew(false);
    }
  };

  const handleSaveResponse = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!respondTarget || !user || !userRole) return;
    setSavingResp(true);
    try {
      await updateObservationResponse({
        observacion: respondTarget,
        estado: respEstado,
        respuestaAdmin: respTexto,
        actor: { uid: user.uid, role: userRole, email: user.email || undefined },
      });
      toast.success('Seguimiento de observación actualizado.');
      setRespondTarget(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Error al actualizar observación.');
    } finally {
      setSavingResp(false);
    }
  };

  const handleExportExcel = () => {
    exportRowsToExcel(
      filtered.map((o) => ({
        Fecha: formatLimaDateTime(o.fechaRegistro),
        Titulo: o.titulo,
        Modulo: o.moduloAfectado,
        Referencia: o.referenciaId || '—',
        Severidad: o.severidad,
        Estado: o.estado,
        Detalle: o.detalle,
        Respuesta: o.respuestaAdmin || '',
        RegistradoPor: o.creadoPorEmail,
      })),
      'Observaciones',
      `Observaciones_Fiscalizacion_${getLimaDateString()}.xlsx`
    );
  };

  const handleExportPdf = () => {
    exportTableToPdf({
      title: 'Observaciones de Fiscalización — MiniHydro PACCHA',
      subtitle: `Total: ${filtered.length}`,
      headers: ['Fecha', 'Módulo', 'Referencia', 'Severidad', 'Título', 'Estado', 'Respuesta'],
      rows: filtered.map((o) => [
        formatLimaDateTime(o.fechaRegistro),
        o.moduloAfectado,
        o.referenciaId || '—',
        o.severidad,
        o.titulo,
        o.estado,
        o.respuestaAdmin || 'Sin respuesta',
      ]),
      filename: `Observaciones_Fiscalizacion_${getLimaDateString()}.pdf`,
      landscape: true,
    });
  };

  if (loading) {
    return (
      <LoadingState
        title="Cargando observaciones de fiscalización"
        description="Consultando hallazgos, conciliaciones observadas y respuestas..."
      />
    );
  }

  if (error) {
    return <ErrorState description={error} onRetry={() => window.location.reload()} />;
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold text-slate-100 flex items-center gap-2.5">
            <Eye className="w-6 h-6 text-[#F59E0B]" />
            <span>Observaciones de Fiscalización</span>
          </h2>
          <p className="text-sm text-slate-400 mt-1">
            Control de hallazgos de conciliación, recaudación y seguimiento correctivo entre Fiscalizador, Tesorería y Administración.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" onClick={handleExportExcel} className="gap-1.5">
            <FileSpreadsheet className="w-4 h-4 text-emerald-400" />
            <span>Excel</span>
          </Button>
          <Button variant="outline" size="sm" onClick={handleExportPdf} className="gap-1.5">
            <Download className="w-4 h-4 text-blue-400" />
            <span>PDF</span>
          </Button>
          {canCreate && (
            <Button size="sm" onClick={() => setShowCreateModal(true)} className="gap-1.5">
              <Plus className="w-4 h-4" />
              <span>Nueva Observación</span>
            </Button>
          )}
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-slate-400">Abiertas</p>
            <p className="text-2xl font-bold font-mono tabular-nums text-amber-400 mt-1">
              {kpis.abiertas}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-slate-400">En Seguimiento</p>
            <p className="text-2xl font-bold font-mono tabular-nums text-blue-400 mt-1">
              {kpis.seguimiento}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-slate-400">Subsanadas</p>
            <p className="text-2xl font-bold font-mono tabular-nums text-emerald-400 mt-1">
              {kpis.subsanadas}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-slate-400">Altas / Críticas Pendientes</p>
            <p className="text-2xl font-bold font-mono tabular-nums text-red-400 mt-1">
              {kpis.criticas}
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Table Card */}
      <Card>
        <CardHeader className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <CardTitle>Registro de Observaciones ({filtered.length})</CardTitle>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Buscar título, referencia o detalle..."
                className="pl-8 pr-3 py-1.5 bg-[#0B0E14] border border-slate-700 rounded-lg text-xs text-slate-100 w-56"
              />
            </div>

            <select
              value={estadoFilter}
              onChange={(e) => setEstadoFilter(e.target.value)}
              className="px-2.5 py-1.5 bg-[#0B0E14] border border-slate-700 rounded-lg text-xs text-slate-100"
            >
              <option value="TODOS">Todos los estados</option>
              <option value="ABIERTA">Abiertas</option>
              <option value="EN_SEGUIMIENTO">En Seguimiento</option>
              <option value="SUBSANADA">Subsanadas</option>
            </select>

            <select
              value={severidadFilter}
              onChange={(e) => setSeveridadFilter(e.target.value)}
              className="px-2.5 py-1.5 bg-[#0B0E14] border border-slate-700 rounded-lg text-xs text-slate-100"
            >
              <option value="TODOS">Toda severidad</option>
              <option value="CRITICA">Crítica</option>
              <option value="ALTA">Alta</option>
              <option value="MEDIA">Media</option>
              <option value="BAJA">Baja</option>
            </select>
          </div>
        </CardHeader>

        <CardContent className="p-0">
          {paginated.length === 0 ? (
            <div className="p-6">
              <EmptyState
                title="Sin observaciones registradas"
                description="No se encontraron hallazgos para los filtros seleccionados."
                actionLabel={canCreate ? 'Registrar Observación' : undefined}
                onAction={canCreate ? () => setShowCreateModal(true) : undefined}
              />
            </div>
          ) : (
            <>
              <div className="divide-y divide-slate-800/80">
                {paginated.map((obs) => {
                  const canEditObs =
                    canRespond || (userRole === 'FISCALIZADOR' && obs.creadoPorUid === user?.uid);
                  const sevVariant =
                    obs.severidad === 'CRITICA' || obs.severidad === 'ALTA'
                      ? 'danger'
                      : obs.severidad === 'MEDIA'
                        ? 'warning'
                        : 'default';
                  const estVariant =
                    obs.estado === 'SUBSANADA'
                      ? 'success'
                      : obs.estado === 'EN_SEGUIMIENTO'
                        ? 'info'
                        : 'warning';

                  return (
                    <div key={obs.id} className="p-5 hover:bg-slate-800/25 transition-colors">
                      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                        <div className="space-y-1.5 min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <Badge variant={sevVariant}>{obs.severidad}</Badge>
                            <Badge variant={estVariant}>{obs.estado.replace('_', ' ')}</Badge>
                            <span className="text-[11px] font-mono text-slate-400">
                              {obs.moduloAfectado}
                              {obs.referenciaId ? ` · Ref: ${obs.referenciaId}` : ''}
                            </span>
                          </div>
                          <h4 className="text-sm font-semibold text-slate-100">{obs.titulo}</h4>
                          <p className="text-xs text-slate-300 leading-relaxed">{obs.detalle}</p>
                          <p className="text-[11px] text-slate-500">
                            Emitido por {obs.creadoPorEmail} ·{' '}
                            {formatLimaDateTime(obs.fechaRegistro)}
                          </p>
                          {obs.respuestaAdmin && (
                            <div className="mt-2 p-3 rounded-lg bg-[#0B0E14] border border-slate-800 text-xs text-emerald-200">
                              <span className="font-semibold text-emerald-400">
                                Respuesta / Descargo:{' '}
                              </span>
                              {obs.respuestaAdmin}
                            </div>
                          )}
                        </div>

                        {canEditObs && (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              setRespondTarget(obs);
                              setRespEstado(obs.estado);
                              setRespTexto(obs.respuestaAdmin || '');
                            }}
                            className="gap-1.5 shrink-0"
                          >
                            <MessageSquare className="w-3.5 h-3.5" />
                            <span>{canRespond ? 'Responder / Estado' : 'Actualizar'}</span>
                          </Button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
              <Pagination
                currentPage={page}
                totalPages={totalPages}
                totalItems={filtered.length}
                itemsPerPage={PAGE_SIZE}
                onPageChange={setPage}
              />
            </>
          )}
        </CardContent>
      </Card>

      {/* Create Observation Modal */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4">
          <div className="w-full max-w-lg rounded-2xl bg-[#111622] border border-slate-800 shadow-2xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-800 flex items-center justify-between">
              <div className="flex items-center gap-2 text-amber-400">
                <AlertTriangle className="w-5 h-5" />
                <h3 className="text-base font-bold text-slate-100">
                  Nueva Observación de Fiscalización
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form
              onSubmit={(e) => void handleCreateObservation(e)}
              className="p-6 space-y-4 text-xs"
            >
              <div>
                <label className="block text-slate-400 mb-1">Título del hallazgo *</label>
                <input
                  type="text"
                  required
                  minLength={4}
                  maxLength={160}
                  value={titulo}
                  onChange={(e) => setTitulo(e.target.value)}
                  placeholder="Ej. Diferencia en comprobante o falta sustento"
                  className="w-full px-3 py-2 bg-[#0B0E14] border border-slate-700 rounded-lg text-sm text-slate-100"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-slate-400 mb-1">Módulo *</label>
                  <select
                    value={moduloAfectado}
                    onChange={(e) => setModuloAfectado(e.target.value as typeof moduloAfectado)}
                    className="w-full px-3 py-2 bg-[#0B0E14] border border-slate-700 rounded-lg text-sm text-slate-100"
                  >
                    <option value="FINANZAS">FINANZAS</option>
                    <option value="CONSUMOS">CONSUMOS</option>
                    <option value="CLIENTES">CLIENTES</option>
                    <option value="SUMINISTROS">SUMINISTROS</option>
                    <option value="TRABAJADORES">TRABAJADORES</option>
                    <option value="REUNIONES">REUNIONES</option>
                    <option value="MULTAS">MULTAS</option>
                  </select>
                </div>
                <div>
                  <label className="block text-slate-400 mb-1">Severidad *</label>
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
                  <label className="block text-slate-400 mb-1">Referencia (Comp./Sum.)</label>
                  <input
                    type="text"
                    maxLength={128}
                    value={referenciaId}
                    onChange={(e) => setReferenciaId(e.target.value)}
                    placeholder="Ej. TR-2026-0014"
                    className="w-full px-3 py-2 bg-[#0B0E14] border border-slate-700 rounded-lg text-sm font-mono text-slate-100"
                  />
                </div>
              </div>

              <div>
                <label className="block text-slate-400 mb-1">Detalle de la observación *</label>
                <textarea
                  rows={4}
                  required
                  minLength={10}
                  maxLength={2000}
                  value={detalle}
                  onChange={(e) => setDetalle(e.target.value)}
                  placeholder="Describa con precisión el hallazgo encontrado..."
                  className="w-full px-3 py-2 bg-[#0B0E14] border border-slate-700 rounded-lg text-sm text-slate-100"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-800">
                <Button type="button" variant="outline" onClick={() => setShowCreateModal(false)}>
                  Cancelar
                </Button>
                <Button type="submit" disabled={savingNew}>
                  {savingNew ? 'Registrando...' : 'Registrar Observación'}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Respond / Update Observation Modal */}
      {respondTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4">
          <div className="w-full max-w-md rounded-2xl bg-[#111622] border border-slate-800 shadow-2xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-800 flex items-center justify-between">
              <div className="flex items-center gap-2 text-emerald-400">
                <CheckCircle2 className="w-5 h-5" />
                <h3 className="text-base font-bold text-slate-100">Gestionar Observación</h3>
              </div>
              <button
                type="button"
                onClick={() => setRespondTarget(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={(e) => void handleSaveResponse(e)} className="p-6 space-y-4 text-xs">
              <div className="p-3 rounded-lg bg-[#0B0E14] border border-slate-800">
                <p className="font-semibold text-slate-100">{respondTarget.titulo}</p>
                <p className="text-slate-400 mt-1">{respondTarget.detalle}</p>
              </div>

              <div>
                <label className="block text-slate-400 mb-1">Estado *</label>
                <select
                  value={respEstado}
                  onChange={(e) => setRespEstado(e.target.value as typeof respEstado)}
                  className="w-full px-3 py-2 bg-[#0B0E14] border border-slate-700 rounded-lg text-sm text-slate-100"
                >
                  <option value="ABIERTA">ABIERTA</option>
                  <option value="EN_SEGUIMIENTO">EN SEGUIMIENTO</option>
                  <option value="SUBSANADA">SUBSANADA</option>
                </select>
              </div>

              <div>
                <label className="block text-slate-400 mb-1">Respuesta / Descargo</label>
                <textarea
                  rows={3}
                  maxLength={1000}
                  value={respTexto}
                  onChange={(e) => setRespTexto(e.target.value)}
                  placeholder="Indique la acción correctiva, sustento o descargo..."
                  className="w-full px-3 py-2 bg-[#0B0E14] border border-slate-700 rounded-lg text-sm text-slate-100"
                />
              </div>

              <div className="flex justify-end gap-2">
                <Button type="button" variant="outline" onClick={() => setRespondTarget(null)}>
                  Cancelar
                </Button>
                <Button type="submit" variant="success" disabled={savingResp}>
                  {savingResp ? 'Guardando...' : 'Actualizar Seguimiento'}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
