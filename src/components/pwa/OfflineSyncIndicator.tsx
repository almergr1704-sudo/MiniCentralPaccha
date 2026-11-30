import React from 'react';
import { AlertTriangle, CheckCircle2, RefreshCw, WifiOff } from 'lucide-react';
import { useFirestoreSyncStatus } from '../../hooks/useFirestoreSyncStatus';
import { cn } from '../../lib/utils';

export function OfflineSyncIndicator() {
  const { status, pendingCount, conflictCount } = useFirestoreSyncStatus();

  const config = {
    offline: {
      label: pendingCount > 0 ? `Sin conexión (${pendingCount} pend.)` : 'Sin conexión',
      icon: WifiOff,
      classes: 'bg-[#F59E0B]/10 text-[#F59E0B] border-[#F59E0B]/30',
      spin: false,
    },
    syncing: {
      label: pendingCount > 0 ? `Sincronizando (${pendingCount})` : 'Sincronizando',
      icon: RefreshCw,
      classes: 'bg-[#3B82F6]/10 text-[#3B82F6] border-[#3B82F6]/30',
      spin: true,
    },
    conflict: {
      label: `Conflicto (${conflictCount})`,
      icon: AlertTriangle,
      classes: 'bg-[#EF4444]/10 text-[#EF4444] border-[#EF4444]/30',
      spin: false,
    },
    synced: {
      label: 'Sincronizado',
      icon: CheckCircle2,
      classes: 'bg-[#10B981]/10 text-[#10B981] border-[#10B981]/30',
      spin: false,
    },
  }[status];

  const Icon = config.icon;

  return (
    <div
      className={cn(
        'inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-xs font-medium whitespace-nowrap',
        config.classes
      )}
      title="Estado de conectividad y sincronización offline"
    >
      <Icon className={cn('w-3.5 h-3.5 shrink-0', config.spin && 'animate-spin')} />
      <span>{config.label}</span>
    </div>
  );
}
