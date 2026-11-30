import React, { Suspense } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { Toaster } from 'react-hot-toast';
import { AuthProvider } from './contexts/AuthContext';
import { AuthGuard } from './components/guards/AuthGuard';
import { RoleGuard } from './components/guards/RoleGuard';
import { AppLayout } from './components/layout/AppLayout';
import { ConfirmProvider } from './components/ui/ConfirmDialog';
import { LoadingState } from './components/ui/StateViews';
import { ErrorBoundary } from './components/ErrorBoundary';
import { ROUTE_ALLOWED_ROLES } from './config/permissions';

const Login = React.lazy(() => import('./pages/Login'));
const ChangePassword = React.lazy(() => import('./pages/ChangePassword'));
const Dashboard = React.lazy(() => import('./pages/Dashboard'));
const Clientes = React.lazy(() => import('./pages/Clientes'));
const Trabajadores = React.lazy(() => import('./pages/Trabajadores'));
const Consumo = React.lazy(() => import('./pages/Consumo'));
const Finanzas = React.lazy(() => import('./pages/Finanzas'));
const Reuniones = React.lazy(() => import('./pages/Reuniones'));
const Reportes = React.lazy(() => import('./pages/Reportes'));
const Observaciones = React.lazy(() => import('./pages/Observaciones'));
const Usuarios = React.lazy(() => import('./pages/Usuarios'));
const Auditoria = React.lazy(() => import('./pages/Auditoria'));
const Configuracion = React.lazy(() => import('./pages/Configuracion'));
const Privacidad = React.lazy(() => import('./pages/Privacidad'));

function RecibosRedirect() {
  const location = useLocation();
  const params = new URLSearchParams(location.search);
  params.set('tab', 'recibos');
  return <Navigate to={`/consumo?${params.toString()}`} replace />;
}

function RouteSuspenseFallback() {
  return (
    <div className="min-h-[50vh] flex items-center justify-center p-6">
      <LoadingState title="Cargando módulo" description="Preparando componentes de la vista..." />
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AuthProvider>
        <ConfirmProvider>
          <Toaster
            position="bottom-right"
            toastOptions={{
              className: 'bg-slate-900 text-slate-100 border border-slate-700',
            }}
          />
          <BrowserRouter>
            <Suspense
              fallback={
                <div className="min-h-screen bg-[#0B0E14] flex items-center justify-center p-6">
                  <LoadingState title="Cargando MiniHydro PACCHA" />
                </div>
              }
            >
              <Routes>
                <Route path="/login" element={<Login />} />

                <Route
                  path="/"
                  element={
                    <AuthGuard>
                      <AppLayout />
                    </AuthGuard>
                  }
                >
                  <Route
                    index
                    element={
                      <RoleGuard allowedRoles={ROUTE_ALLOWED_ROLES['/']} redirectOnDenied>
                        <Suspense fallback={<RouteSuspenseFallback />}>
                          <Dashboard />
                        </Suspense>
                      </RoleGuard>
                    }
                  />
                  <Route
                    path="clientes"
                    element={
                      <RoleGuard allowedRoles={ROUTE_ALLOWED_ROLES['/clientes']}>
                        <Suspense fallback={<RouteSuspenseFallback />}>
                          <Clientes />
                        </Suspense>
                      </RoleGuard>
                    }
                  />
                  <Route
                    path="servicios"
                    element={<Navigate to="/clientes?nuevaVenta=true" replace />}
                  />
                  <Route
                    path="ventas"
                    element={<Navigate to="/clientes?nuevaVenta=true" replace />}
                  />
                  <Route
                    path="trabajadores"
                    element={
                      <RoleGuard allowedRoles={ROUTE_ALLOWED_ROLES['/trabajadores']}>
                        <Suspense fallback={<RouteSuspenseFallback />}>
                          <Trabajadores />
                        </Suspense>
                      </RoleGuard>
                    }
                  />
                  <Route
                    path="consumo"
                    element={
                      <RoleGuard allowedRoles={ROUTE_ALLOWED_ROLES['/consumo']}>
                        <Suspense fallback={<RouteSuspenseFallback />}>
                          <Consumo />
                        </Suspense>
                      </RoleGuard>
                    }
                  />
                  <Route path="recibos" element={<RecibosRedirect />} />
                  <Route
                    path="finanzas"
                    element={
                      <RoleGuard allowedRoles={ROUTE_ALLOWED_ROLES['/finanzas']}>
                        <Suspense fallback={<RouteSuspenseFallback />}>
                          <Finanzas />
                        </Suspense>
                      </RoleGuard>
                    }
                  />
                  <Route
                    path="reuniones"
                    element={
                      <RoleGuard allowedRoles={ROUTE_ALLOWED_ROLES['/reuniones']}>
                        <Suspense fallback={<RouteSuspenseFallback />}>
                          <Reuniones />
                        </Suspense>
                      </RoleGuard>
                    }
                  />
                  <Route
                    path="reportes"
                    element={
                      <RoleGuard allowedRoles={ROUTE_ALLOWED_ROLES['/reportes']}>
                        <Suspense fallback={<RouteSuspenseFallback />}>
                          <Reportes />
                        </Suspense>
                      </RoleGuard>
                    }
                  />
                  <Route
                    path="observaciones"
                    element={
                      <RoleGuard allowedRoles={ROUTE_ALLOWED_ROLES['/observaciones']}>
                        <Suspense fallback={<RouteSuspenseFallback />}>
                          <Observaciones />
                        </Suspense>
                      </RoleGuard>
                    }
                  />
                  <Route
                    path="usuarios"
                    element={
                      <RoleGuard allowedRoles={ROUTE_ALLOWED_ROLES['/usuarios']}>
                        <Suspense fallback={<RouteSuspenseFallback />}>
                          <Usuarios />
                        </Suspense>
                      </RoleGuard>
                    }
                  />
                  <Route
                    path="auditoria"
                    element={
                      <RoleGuard allowedRoles={ROUTE_ALLOWED_ROLES['/auditoria']}>
                        <Suspense fallback={<RouteSuspenseFallback />}>
                          <Auditoria />
                        </Suspense>
                      </RoleGuard>
                    }
                  />
                  <Route
                    path="config"
                    element={
                      <RoleGuard allowedRoles={ROUTE_ALLOWED_ROLES['/config']}>
                        <Suspense fallback={<RouteSuspenseFallback />}>
                          <Configuracion />
                        </Suspense>
                      </RoleGuard>
                    }
                  />
                  <Route
                    path="privacidad"
                    element={
                      <RoleGuard allowedRoles={ROUTE_ALLOWED_ROLES['/privacidad']}>
                        <Suspense fallback={<RouteSuspenseFallback />}>
                          <Privacidad />
                        </Suspense>
                      </RoleGuard>
                    }
                  />
                  <Route
                    path="cambiar-contrasena"
                    element={
                      <RoleGuard allowedRoles={ROUTE_ALLOWED_ROLES['/cambiar-contrasena']}>
                        <Suspense fallback={<RouteSuspenseFallback />}>
                          <ChangePassword />
                        </Suspense>
                      </RoleGuard>
                    }
                  />
                  <Route path="*" element={<Navigate to="/" replace />} />
                </Route>
              </Routes>
            </Suspense>
          </BrowserRouter>
        </ConfirmProvider>
      </AuthProvider>
    </ErrorBoundary>
  );
}
