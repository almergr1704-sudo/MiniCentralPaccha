import React from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { ShieldOff, ArrowLeft } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { getDefaultRouteForRole } from '../../config/permissions';
import { UserRole } from '../../schemas';
import { Button } from '../ui';

interface RoleGuardProps {
  allowedRoles: UserRole[];
  children: React.ReactNode;
  redirectOnDenied?: boolean;
}

export function RoleGuard({
  allowedRoles,
  children,
  redirectOnDenied = false,
}: RoleGuardProps) {
  const { userRole } = useAuth();
  const navigate = useNavigate();

  if (!userRole) {
    return <Navigate to="/login" replace />;
  }

  if (!allowedRoles.includes(userRole)) {
    const fallback = getDefaultRouteForRole(userRole);
    if (redirectOnDenied) {
      return <Navigate to={fallback} replace />;
    }

    return (
      <div className="min-h-[60vh] flex items-center justify-center p-6">
        <div className="glass-card max-w-md w-full p-8 text-center space-y-4">
          <div className="mx-auto w-12 h-12 rounded-full bg-red-500/10 border border-red-500/30 flex items-center justify-center">
            <ShieldOff className="w-6 h-6 text-red-400" />
          </div>
          <h2 className="text-lg font-bold text-slate-100">Acceso restringido</h2>
          <p className="text-sm text-slate-400">
            Tu rol actual no cuenta con permisos para visualizar este módulo.
          </p>
          <div className="pt-2">
            <Button onClick={() => navigate(fallback)} className="gap-2">
              <ArrowLeft className="w-4 h-4" />
              Ir a mi panel inicial
            </Button>
          </div>
        </div>
      </div>
    );
  }

  return <>{children}</>;
}
