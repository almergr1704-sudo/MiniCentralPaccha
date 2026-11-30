import React from 'react';
import { Lock, Layers } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { isReadOnlyRole, ROLE_LABELS } from '../config/permissions';
import { Badge, EmptyState } from '../components/ui';

interface ModuleScaffoldProps {
  title: string;
  description: string;
  collections: string[];
}

export function ModuleScaffold({ title, description, collections }: ModuleScaffoldProps) {
  const { userRole } = useAuth();
  const readOnly = isReadOnlyRole(userRole);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold text-slate-100">{title}</h2>
          <p className="text-sm text-slate-400 mt-1">{description}</p>
        </div>

        <div className="flex items-center gap-2">
          {userRole && <Badge variant="info">{ROLE_LABELS[userRole]}</Badge>}
          {readOnly && (
            <Badge variant="warning" className="gap-1">
              <Lock className="w-3 h-3" />
              Solo lectura
            </Badge>
          )}
        </div>
      </div>

      <EmptyState
        title="Módulo listo para Fase 2"
        description={`La ruta, guardas RBAC, esquemas Zod y reglas de Firestore/Storage para ${collections.join(
          ', '
        )} ya están configurados. Este módulo de negocio se construirá en el siguiente paso.`}
        icon={<Layers className="w-6 h-6 text-[#3B82F6]" />}
      />
    </div>
  );
}
