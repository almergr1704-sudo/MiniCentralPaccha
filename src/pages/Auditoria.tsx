import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Filter,
  History,
  Link2,
  Search,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import { AuditLogRecord } from '../schemas';
import {
  AuditChainVerificationSummary,
  subscribeAuditLogs,
  verifyAuditChain,
} from '../services/auditService';
import { formatLimaDateTime } from '../lib/timezone';
import {
  Badge,
  Button,
  Card,
  CardContent,
  EmptyState,
  ErrorState,
  LoadingState,
  Pagination,
} from '../components/ui';

export default function Auditoria() {
  const [logs, setLogs] = useState<AuditLogRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [verification, setVerification] = useState<AuditChainVerificationSummary | null>(null);
  const [verifying, setVerifying] = useState(false);

  const [searchTerm, setSearchTerm] = useState('');
  const [moduloFilter, setModuloFilter] = useState('TODOS');
  const [accionFilter, setAccionFilter] = useState('TODAS');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [currentPage, setCurrentPage] = useState(1);
  const [itemsPerPage, setItemsPerPage] = useState(15);
  const [retryNonce, setRetryNonce] = useState(0);

  useEffect(() => {
    setLoading(true);
    setLoadError(null);

    const unsubscribe = subscribeAuditLogs(
      (items) => {
        setLogs(items);
        setLoading(false);
      },
      (err) => {
        setLoadError(err.message || 'No se pudieron cargar los registros de auditoría.');
        setLoading(false);
      },
      300
    );

    return () => unsubscribe();
  }, [retryNonce]);

  useEffect(() => {
    let active = true;
    const runVerification = async () => {
      setVerifying(true);
      const summary = await verifyAuditChain(logs);
      if (active) {
        setVerification(summary);
        setVerifying(false);
      }
    };
    void runVerification();
    return () => {
      active = false;
    };
  }, [logs]);

  const handleManualVerify = async () => {
    setVerifying(true);
    const summary = await verifyAuditChain(logs);
    setVerification(summary);
    setVerifying(false);
  };

  const filteredLogs = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return logs.filter((log) => {
      if (moduloFilter !== 'TODOS' && log.modulo !== moduloFilter) return false;
      if (accionFilter !== 'TODAS' && log.accion !== accionFilter) return false;
      if (!q) return true;
      return (
        log.uid.toLowerCase().includes(q) ||
        (log.usuarioEmail || '').toLowerCase().includes(q) ||
        log.documentoAfectado.toLowerCase().includes(q) ||
        log.rol.toLowerCase().includes(q)
      );
    });
  }, [logs, searchTerm, moduloFilter, accionFilter]);

  const totalPages = Math.max(1, Math.ceil(filteredLogs.length / itemsPerPage));
  const paginatedLogs = filteredLogs.slice(
    (currentPage - 1) * itemsPerPage,
    currentPage * itemsPerPage
  );

  const getActionBadgeVariant = (accion: string) => {
    switch (accion) {
      case 'CREAR':
        return 'success';
      case 'ANULAR':
        return 'danger';
      case 'ACTUALIZAR':
        return 'warning';
      default:
        return 'info';
    }
  };

  if (loading) {
    return (
      <LoadingState
        title="Cargando bitácora de auditoría"
        description="Recuperando registros append-only y verificando enlaces criptográficos SHA-256..."
      />
    );
  }

  if (loadError) {
    return (
      <ErrorState
        title="Error al consultar auditoría"
        description="No se pudo acceder a la colección auditLogs. Verifique que su rol tenga permisos vigentes."
        onRetry={() => setRetryNonce((n) => n + 1)}
      />
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold text-slate-100 flex items-center gap-2.5">
            <History className="w-6 h-6 text-[#3B82F6]" />
            <span>Auditoría e Integridad de Cadena</span>
          </h2>
          <p className="text-sm text-slate-400 mt-1">
            Registro inmutable append-only con encadenamiento criptográfico SHA-256 · Horario
            America/Lima
          </p>
        </div>

        <Button
          variant="outline"
          size="sm"
          onClick={() => void handleManualVerify()}
          disabled={verifying}
          className="gap-2 self-start sm:self-auto"
        >
          <ShieldCheck className="w-4 h-4 text-[#10B981]" />
          <span>{verifying ? 'Verificando...' : 'Reverificar cadena SHA-256'}</span>
        </Button>
      </div>

      {/* Visual Chain Verification Banner */}
      {verification && (
        <div
          className={`glass-card p-5 border ${
            verification.totalRecords === 0
              ? 'border-slate-700'
              : verification.isValid
              ? 'border-[#10B981]/35 bg-[#10B981]/5'
              : 'border-[#EF4444]/40 bg-[#EF4444]/10'
          }`}
        >
          <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
            <div className="flex items-start gap-3">
              {verification.totalRecords === 0 ? (
                <Link2 className="w-6 h-6 text-slate-400 shrink-0 mt-0.5" />
              ) : verification.isValid ? (
                <CheckCircle2 className="w-6 h-6 text-[#10B981] shrink-0 mt-0.5" />
              ) : (
                <ShieldAlert className="w-6 h-6 text-[#EF4444] shrink-0 mt-0.5" />
              )}
              <div>
                <h3 className="text-sm font-bold text-slate-100">
                  {verification.totalRecords === 0
                    ? 'Cadena lista para el primer registro'
                    : verification.isValid
                    ? 'Integridad de la cadena verificada (100 % íntegra)'
                    : `Alerta de integridad: ${verification.brokenCount} registro(s) con enlace o hash alterado`}
                </h3>
                <p className="text-xs text-slate-400 mt-1">
                  {verification.totalRecords === 0
                    ? 'Aún no existen eventos registrados en auditLogs.'
                    : 'Cada registro enlaza su payload canónico con el hash SHA-256 del evento cronológico anterior.'}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-6 text-xs tabular-nums font-mono shrink-0">
              <div>
                <span className="text-slate-400 block">Evaluados</span>
                <span className="text-base font-bold text-slate-100">
                  {verification.totalRecords}
                </span>
              </div>
              <div>
                <span className="text-slate-400 block">Válidos</span>
                <span className="text-base font-bold text-[#10B981]">
                  {verification.validCount}
                </span>
              </div>
              <div>
                <span className="text-slate-400 block">Rotos</span>
                <span
                  className={`text-base font-bold ${
                    verification.brokenCount > 0 ? 'text-[#EF4444]' : 'text-slate-300'
                  }`}
                >
                  {verification.brokenCount}
                </span>
              </div>
            </div>
          </div>
        </div>
      )}

      {logs.length === 0 ? (
        <EmptyState
          title="Sin eventos de auditoría"
          description="Los inicios de sesión, cambios de contraseña y operaciones del sistema aparecerán aquí encadenados cronológicamente."
          icon={<History className="w-6 h-6" />}
        />
      ) : (
        <Card>
          <CardContent className="p-0">
            {/* Filter bar */}
            <div className="p-4 border-b border-slate-800 flex flex-col md:flex-row md:items-center gap-3">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={searchTerm}
                  onChange={(e) => {
                    setSearchTerm(e.target.value);
                    setCurrentPage(1);
                  }}
                  placeholder="Buscar por UID, correo, rol o documento afectado..."
                  className="w-full rounded-lg border border-slate-700 bg-[#0B0E14] pl-9 pr-3 py-2 text-sm text-slate-100 focus:outline-none focus:ring-2 focus:ring-[#3B82F6]"
                />
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Filter className="w-4 h-4 text-slate-500 hidden sm:block" />
                <select
                  value={moduloFilter}
                  onChange={(e) => {
                    setModuloFilter(e.target.value);
                    setCurrentPage(1);
                  }}
                  className="rounded-lg border border-slate-700 bg-[#0B0E14] px-3 py-2 text-sm text-slate-100"
                >
                  <option value="TODOS">Todos los módulos</option>
                  <option value="AUTH">Autenticación</option>
                  <option value="CLIENTES">Clientes</option>
                  <option value="SUMINISTROS">Suministros</option>
                  <option value="MEDIDORES">Medidores</option>
                  <option value="CONSUMOS">Consumos</option>
                  <option value="FINANZAS">Finanzas</option>
                  <option value="REUNIONES">Reuniones</option>
                  <option value="MULTAS">Multas</option>
                  <option value="OBSERVACIONES">Observaciones</option>
                  <option value="USUARIOS">Usuarios</option>
                  <option value="CONFIGURACION">Configuración</option>
                </select>

                <select
                  value={accionFilter}
                  onChange={(e) => {
                    setAccionFilter(e.target.value);
                    setCurrentPage(1);
                  }}
                  className="rounded-lg border border-slate-700 bg-[#0B0E14] px-3 py-2 text-sm text-slate-100"
                >
                  <option value="TODAS">Todas las acciones</option>
                  <option value="LOGIN">LOGIN</option>
                  <option value="LOGOUT">LOGOUT</option>
                  <option value="CREAR">CREAR</option>
                  <option value="ACTUALIZAR">ACTUALIZAR</option>
                  <option value="ANULAR">ANULAR</option>
                  <option value="REPORTE">REPORTE</option>
                  <option value="VER_DATO_SENSIBLE">VER_DATO_SENSIBLE</option>
                </select>
              </div>
            </div>

            <Pagination
              currentPage={currentPage}
              totalPages={totalPages}
              totalItems={filteredLogs.length}
              itemsPerPage={itemsPerPage}
              onPageChange={setCurrentPage}
              onItemsPerPageChange={(n) => {
                setItemsPerPage(n);
                setCurrentPage(1);
              }}
              disableTopBorder
            />

            {filteredLogs.length === 0 ? (
              <div className="p-8">
                <EmptyState
                  title="Sin coincidencias"
                  description="Ningún evento coincide con los filtros aplicados."
                />
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="min-w-full divide-y divide-slate-800 text-sm">
                  <thead className="bg-slate-900/70 text-xs uppercase text-slate-400">
                    <tr>
                      <th className="px-4 py-3 text-left font-medium">Fecha (Lima)</th>
                      <th className="px-4 py-3 text-left font-medium">Actor</th>
                      <th className="px-4 py-3 text-left font-medium">Módulo / Acción</th>
                      <th className="px-4 py-3 text-left font-medium">Documento</th>
                      <th className="px-4 py-3 text-left font-medium">Hash SHA-256</th>
                      <th className="px-4 py-3 text-right font-medium">Integridad</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/80">
                    {paginatedLogs.map((log, idx) => {
                      const rowId = log.id || `row_${idx}`;
                      const check = verification?.resultsById[rowId];
                      const isExpanded = expandedId === rowId;

                      return (
                        <React.Fragment key={rowId}>
                          <tr
                            onClick={() => setExpandedId(isExpanded ? null : rowId)}
                            className="hover:bg-slate-800/40 cursor-pointer transition-colors"
                          >
                            <td className="px-4 py-3 whitespace-nowrap font-mono text-xs text-slate-300 tabular-nums">
                              <div className="flex items-center gap-2">
                                {isExpanded ? (
                                  <ChevronDown className="w-4 h-4 text-slate-500" />
                                ) : (
                                  <ChevronRight className="w-4 h-4 text-slate-500" />
                                )}
                                <span>{formatLimaDateTime(log.fechaLima || log.timestamp)}</span>
                              </div>
                            </td>
                            <td className="px-4 py-3">
                              <p className="text-xs font-medium text-slate-200">
                                {log.usuarioEmail || log.uid}
                              </p>
                              <p className="text-[11px] text-slate-400 font-mono">
                                {log.rol} · {log.uid.slice(0, 10)}
                              </p>
                            </td>
                            <td className="px-4 py-3 whitespace-nowrap">
                              <div className="flex items-center gap-2">
                                <span className="text-xs text-slate-300 font-medium">
                                  {log.modulo}
                                </span>
                                <Badge variant={getActionBadgeVariant(log.accion)}>
                                  {log.accion}
                                </Badge>
                              </div>
                            </td>
                            <td className="px-4 py-3 text-xs font-mono text-slate-300">
                              {log.documentoAfectado}
                            </td>
                            <td className="px-4 py-3 text-xs font-mono text-slate-400 tabular-nums">
                              {log.hash ? `${log.hash.slice(0, 12)}…${log.hash.slice(-6)}` : '—'}
                            </td>
                            <td className="px-4 py-3 text-right whitespace-nowrap">
                              {check ? (
                                check.valid ? (
                                  <Badge variant="success">Íntegro</Badge>
                                ) : (
                                  <Badge variant="danger">Alterado</Badge>
                                )
                              ) : (
                                <Badge variant="default">Pendiente</Badge>
                              )}
                            </td>
                          </tr>

                          {isExpanded && (
                            <tr className="bg-slate-900/50">
                              <td colSpan={6} className="px-6 py-4 space-y-3 text-xs">
                                {check && !check.valid && (
                                  <div className="rounded-lg bg-[#EF4444]/10 border border-[#EF4444]/30 p-3 text-red-300">
                                    <strong>Detalle de fallo:</strong> {check.reason}
                                  </div>
                                )}
                                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                  <div className="space-y-1">
                                    <p className="font-semibold text-slate-300">Valores Antes</p>
                                    <pre className="rounded-lg bg-[#0B0E14] border border-slate-800 p-3 font-mono text-[11px] text-slate-300 overflow-x-auto">
                                      {JSON.stringify(log.valoresAntes ?? null, null, 2)}
                                    </pre>
                                  </div>
                                  <div className="space-y-1">
                                    <p className="font-semibold text-slate-300">Valores Después</p>
                                    <pre className="rounded-lg bg-[#0B0E14] border border-slate-800 p-3 font-mono text-[11px] text-slate-300 overflow-x-auto">
                                      {JSON.stringify(log.valoresDespues ?? null, null, 2)}
                                    </pre>
                                  </div>
                                </div>
                                <div className="grid grid-cols-1 md:grid-cols-2 gap-2 font-mono text-[11px] text-slate-400 pt-1">
                                  <div className="truncate">
                                    <span className="text-slate-500">previousHash: </span>
                                    {log.previousHash}
                                  </div>
                                  <div className="truncate">
                                    <span className="text-slate-500">hash: </span>
                                    {log.hash}
                                  </div>
                                </div>
                              </td>
                            </tr>
                          )}
                        </React.Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
