import React from 'react';
import { AlertCircle, Inbox, Loader2, RefreshCw } from 'lucide-react';
import { Button } from './index';

export function LoadingState({
  title = 'Cargando información',
  description = 'Consultando registros actualizados...',
  className = '',
}: {
  title?: string;
  description?: string;
  className?: string;
}) {
  return (
    <div
      className={`glass-card p-8 flex flex-col items-center justify-center text-center min-h-[220px] ${className}`}
      role="status"
      aria-live="polite"
    >
      <div className="w-11 h-11 rounded-full bg-[#3B82F6]/10 border border-[#3B82F6]/25 flex items-center justify-center mb-3">
        <Loader2 className="w-5 h-5 text-[#3B82F6] animate-spin" />
      </div>
      <h3 className="text-sm font-semibold text-slate-100">{title}</h3>
      <p className="text-xs text-slate-400 mt-1 max-w-sm">{description}</p>
    </div>
  );
}

export function EmptyState({
  title = 'Sin registros disponibles',
  description = 'No se encontraron elementos para los criterios actuales.',
  actionLabel,
  onAction,
  icon,
  className = '',
}: {
  title?: string;
  description?: string;
  actionLabel?: string;
  onAction?: () => void;
  icon?: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={`glass-card p-10 flex flex-col items-center justify-center text-center min-h-[240px] ${className}`}
    >
      <div className="w-12 h-12 rounded-full bg-slate-800/80 border border-slate-700 flex items-center justify-center mb-3 text-slate-400">
        {icon || <Inbox className="w-6 h-6" />}
      </div>
      <h3 className="text-base font-semibold text-slate-100">{title}</h3>
      <p className="text-sm text-slate-400 mt-1 max-w-md">{description}</p>
      {actionLabel && onAction && (
        <div className="mt-4">
          <Button onClick={onAction} size="sm">
            {actionLabel}
          </Button>
        </div>
      )}
    </div>
  );
}

export function ErrorState({
  title = 'No se pudo cargar la vista',
  description = 'Ocurrió un error al consultar los datos. Verifica tus permisos o la conexión.',
  onRetry,
  className = '',
}: {
  title?: string;
  description?: string;
  onRetry?: () => void;
  className?: string;
}) {
  return (
    <div
      className={`glass-card p-8 border-red-500/30 flex flex-col items-center justify-center text-center min-h-[240px] ${className}`}
      role="alert"
    >
      <div className="w-12 h-12 rounded-full bg-[#EF4444]/10 border border-[#EF4444]/30 flex items-center justify-center mb-3">
        <AlertCircle className="w-6 h-6 text-[#EF4444]" />
      </div>
      <h3 className="text-base font-semibold text-slate-100">{title}</h3>
      <p className="text-sm text-slate-400 mt-1 max-w-md">{description}</p>
      {onRetry && (
        <div className="mt-4">
          <Button variant="outline" size="sm" onClick={onRetry} className="gap-2">
            <RefreshCw className="w-4 h-4" />
            Reintentar
          </Button>
        </div>
      )}
    </div>
  );
}
