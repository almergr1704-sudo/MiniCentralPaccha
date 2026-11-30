import React, { useEffect, useMemo, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  Briefcase,
  Calendar,
  ChevronLeft,
  ChevronRight,
  Clock,
  DollarSign,
  Eye,
  FileText,
  History,
  Home,
  KeyRound,
  Lock,
  LogOut,
  Menu,
  Settings,
  ShieldCheck,
  Users,
  X,
  Zap,
  AlertTriangle,
} from 'lucide-react';
import { cn } from '../../lib/utils';
import { useAuth } from '../../contexts/AuthContext';
import { NAV_ITEMS, NavItemConfig, ROLE_LABELS } from '../../config/permissions';
import { ErrorBoundary } from '../ErrorBoundary';
import { formatLimaDateTime } from '../../lib/timezone';
import { Button } from '../ui';
import { OfflineSyncIndicator } from '../pwa/OfflineSyncIndicator';
import { PWAInstallButton } from '../pwa/PWAInstallButton';

const ICON_MAP: Record<NavItemConfig['iconName'], React.ComponentType<{ className?: string }>> = {
  Home,
  Users,
  Briefcase,
  Zap,
  DollarSign,
  Calendar,
  FileText,
  Eye,
  ShieldCheck,
  History,
  Settings,
  Lock,
};

export function AppLayout() {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem('minihydro_sidebar_collapsed') === 'true';
    } catch {
      return false;
    }
  });
  const [limaClock, setLimaClock] = useState(() => formatLimaDateTime(new Date()));

  const {
    user,
    profile,
    userRole,
    mustChangePassword,
    inactivityWarningSeconds,
    staySignedIn,
    logout,
  } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();

  useEffect(() => {
    const id = window.setInterval(() => {
      setLimaClock(formatLimaDateTime(new Date()));
    }, 1000);
    return () => window.clearInterval(id);
  }, []);

  const toggleCollapse = () => {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('minihydro_sidebar_collapsed', String(next));
      } catch {
        // Ignore
      }
      return next;
    });
  };

  const visibleNavItems = useMemo(() => {
    if (!userRole) return [];
    if (mustChangePassword) return [];
    return NAV_ITEMS.filter((item) => item.allowedRoles.includes(userRole));
  }, [userRole, mustChangePassword]);

  const currentNavItem = useMemo(() => {
    if (location.pathname === '/cambiar-contrasena') {
      return { name: 'Cambio de Contraseña' };
    }
    return visibleNavItems.find((item) => item.href === location.pathname) || { name: 'MiniHydro PACCHA' };
  }, [location.pathname, visibleNavItems]);

  const displayName = profile?.nombres
    ? `${profile.nombres} ${profile.apellidos || ''}`.trim()
    : user?.email || 'Usuario';

  const roleLabel = userRole ? ROLE_LABELS[userRole] : 'Sin rol';

  const renderNavLinks = (isCollapsed: boolean, onNavigate?: () => void) => (
    <nav className="flex-1 px-2.5 space-y-1 overflow-y-auto">
      {visibleNavItems.map((item) => {
        const Icon = ICON_MAP[item.iconName];
        return (
          <NavLink
            key={item.id}
            to={item.href}
            end={item.href === '/'}
            onClick={onNavigate}
            title={isCollapsed ? item.name : undefined}
            className={({ isActive }) =>
              cn(
                'group flex items-center rounded-lg px-3 py-2.5 text-sm font-medium transition-colors whitespace-nowrap',
                isActive
                  ? 'bg-[#3B82F6]/15 text-[#3B82F6] border border-[#3B82F6]/30'
                  : 'text-slate-300 hover:bg-slate-800/70 hover:text-slate-100 border border-transparent',
                isCollapsed && 'justify-center px-2'
              )
            }
          >
            <Icon className={cn('h-5 w-5 shrink-0', !isCollapsed && 'mr-3')} />
            {!isCollapsed && <span className="truncate">{item.name}</span>}
          </NavLink>
        );
      })}
    </nav>
  );

  return (
    <div className="h-screen flex overflow-hidden bg-[#0B0E14] text-slate-100">
      {/* Mobile Drawer */}
      <div
        className={cn(
          'fixed inset-0 z-40 flex lg:hidden transition-opacity duration-200',
          mobileOpen ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'
        )}
      >
        <div
          className="fixed inset-0 bg-black/70 backdrop-blur-sm"
          onClick={() => setMobileOpen(false)}
        />
        <aside
          className={cn(
            'relative flex-1 flex flex-col max-w-xs w-full bg-[#0B0E14] border-r border-slate-800 transform transition-transform duration-200',
            mobileOpen ? 'translate-x-0' : '-translate-x-full'
          )}
        >
          <div className="flex items-center justify-between px-4 h-16 border-b border-slate-800">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-lg bg-[#3B82F6] flex items-center justify-center">
                <Zap className="w-4 h-4 text-white" />
              </div>
              <span className="font-bold text-slate-100 tracking-tight">MiniHydro PACCHA</span>
            </div>
            <button
              type="button"
              onClick={() => setMobileOpen(false)}
              className="p-2 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800"
              aria-label="Cerrar menú"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          <div className="flex-1 flex flex-col py-4 overflow-y-auto">
            {renderNavLinks(false, () => setMobileOpen(false))}
          </div>

          <div className="p-3 border-t border-slate-800 space-y-2">
            <button
              type="button"
              onClick={() => {
                setMobileOpen(false);
                navigate('/cambiar-contrasena');
              }}
              className="w-full flex items-center gap-3 px-3 py-2 rounded-lg text-sm text-slate-300 hover:bg-slate-800/80 hover:text-slate-100"
            >
              <KeyRound className="w-4 h-4 text-[#3B82F6]" />
              <span>Cambiar Contraseña</span>
            </button>
            <button
              type="button"
              onClick={() => void logout('manual')}
              className="w-full flex items-center gap-3 px-3 py-2 rounded-lg text-sm text-red-400 hover:bg-red-500/10"
            >
              <LogOut className="w-4 h-4" />
              <span>Cerrar Sesión</span>
            </button>
          </div>
        </aside>
      </div>

      {/* Desktop Collapsible Sidebar */}
      <aside
        className={cn(
          'hidden lg:flex lg:flex-col shrink-0 bg-[#0B0E14] border-r border-slate-800 transition-all duration-200',
          sidebarCollapsed ? 'w-[76px]' : 'w-64'
        )}
      >
        <div className="h-16 px-4 flex items-center justify-between border-b border-slate-800">
          {!sidebarCollapsed && (
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-8 h-8 rounded-lg bg-[#3B82F6] flex items-center justify-center shrink-0">
                <Zap className="w-4 h-4 text-white" />
              </div>
              <span className="font-bold text-sm text-slate-100 tracking-tight truncate">
                MiniHydro PACCHA
              </span>
            </div>
          )}
          {sidebarCollapsed && (
            <div className="w-8 h-8 mx-auto rounded-lg bg-[#3B82F6] flex items-center justify-center">
              <Zap className="w-4 h-4 text-white" />
            </div>
          )}
          {!sidebarCollapsed && (
            <button
              type="button"
              onClick={toggleCollapse}
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800"
              aria-label="Colapsar barra lateral"
              title="Colapsar barra lateral"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
          )}
        </div>

        {sidebarCollapsed && (
          <div className="px-2 py-2 flex justify-center border-b border-slate-800/70">
            <button
              type="button"
              onClick={toggleCollapse}
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800"
              aria-label="Expandir barra lateral"
              title="Expandir barra lateral"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        )}

        <div className="flex-1 flex flex-col py-4 overflow-y-auto">
          {renderNavLinks(sidebarCollapsed)}
        </div>

        <div className="p-3 border-t border-slate-800 space-y-1.5">
          <button
            type="button"
            onClick={() => navigate('/cambiar-contrasena')}
            title={sidebarCollapsed ? 'Cambiar Contraseña' : undefined}
            className={cn(
              'w-full flex items-center gap-3 px-3 py-2 rounded-lg text-sm text-slate-300 hover:bg-slate-800/80 hover:text-slate-100 transition-colors',
              sidebarCollapsed && 'justify-center px-2'
            )}
          >
            <KeyRound className="w-4 h-4 text-[#3B82F6] shrink-0" />
            {!sidebarCollapsed && <span className="truncate">Cambiar Contraseña</span>}
          </button>

          <button
            type="button"
            onClick={() => void logout('manual')}
            title={sidebarCollapsed ? 'Cerrar Sesión' : undefined}
            className={cn(
              'w-full flex items-center gap-3 px-3 py-2 rounded-lg text-sm text-red-400 hover:bg-red-500/10 transition-colors',
              sidebarCollapsed && 'justify-center px-2'
            )}
          >
            <LogOut className="w-4 h-4 shrink-0" />
            {!sidebarCollapsed && <span className="truncate">Cerrar Sesión</span>}
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        <header className="h-16 shrink-0 border-b border-slate-800 bg-[#0B0E14]/95 px-4 sm:px-6 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="lg:hidden p-2 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800"
              aria-label="Abrir menú"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="min-w-0">
              <h1 className="text-sm sm:text-base font-semibold text-slate-100 truncate">
                {currentNavItem.name}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-3 text-xs">
            <OfflineSyncIndicator />
            <PWAInstallButton />

            <div className="hidden md:flex items-center gap-1.5 text-slate-400 tabular-nums font-mono">
              <Clock className="w-3.5 h-3.5 text-slate-500" />
              <span>{limaClock}</span>
              <span className="text-slate-600">·</span>
              <span>Lima</span>
            </div>

            <div className="flex items-center gap-2.5 pl-3 border-l border-slate-800">
              <div className="text-right hidden sm:block">
                <p className="text-xs font-semibold text-slate-200 leading-tight">{displayName}</p>
                <p className="text-[11px] text-[#3B82F6] font-medium leading-tight">{roleLabel}</p>
              </div>
              <div className="w-8 h-8 rounded-full bg-slate-800 border border-slate-700 flex items-center justify-center text-xs font-bold text-[#3B82F6]">
                {displayName.charAt(0).toUpperCase()}
              </div>
            </div>
          </div>
        </header>

        <main className="flex-1 overflow-y-auto p-4 sm:p-6 lg:p-8">
          <ErrorBoundary>
            <Outlet />
          </ErrorBoundary>
        </main>
      </div>

      {/* 2-minute Inactivity Warning Modal */}
      {inactivityWarningSeconds !== null && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="glass-card max-w-md w-full p-6 border-[#F59E0B]/40 space-y-4">
            <div className="flex items-start gap-3">
              <div className="p-2.5 rounded-lg bg-[#F59E0B]/10 border border-[#F59E0B]/30 shrink-0">
                <AlertTriangle className="w-5 h-5 text-[#F59E0B]" />
              </div>
              <div className="space-y-1">
                <h2 className="text-base font-bold text-slate-100">
                  Sesión próxima a cerrarse por inactividad
                </h2>
                <p className="text-sm text-slate-300 leading-relaxed">
                  Por seguridad, tu sesión se cerrará automáticamente en{' '}
                  <span className="font-mono font-bold text-[#F59E0B] tabular-nums">
                    {Math.floor(inactivityWarningSeconds / 60)}:
                    {String(inactivityWarningSeconds % 60).padStart(2, '0')}
                  </span>
                  .
                </p>
              </div>
            </div>

            <div className="flex items-center justify-end gap-3 pt-2">
              <Button variant="outline" size="sm" onClick={() => void logout('manual')}>
                Cerrar sesión ahora
              </Button>
              <Button variant="primary" size="sm" onClick={staySignedIn}>
                Continuar sesión
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
