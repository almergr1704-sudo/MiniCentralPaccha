import { UserRole } from '../schemas';

export const ROLE_LABELS: Record<UserRole, string> = {
  ADMIN: 'Administrador',
  TESORERO: 'Tesorero',
  FISCALIZADOR: 'Fiscalizador',
  OPERATOR: 'Operador de Planta',
  SECRETARIO: 'Secretario',
  VOCAL: 'Vocal',
};

export interface NavItemConfig {
  id: string;
  name: string;
  href: string;
  description: string;
  allowedRoles: UserRole[];
  iconName:
    | 'Home'
    | 'Users'
    | 'Briefcase'
    | 'Zap'
    | 'DollarSign'
    | 'Calendar'
    | 'FileText'
    | 'Eye'
    | 'ShieldCheck'
    | 'History'
    | 'Settings'
    | 'Lock';
}

export const NAV_ITEMS: NavItemConfig[] = [
  {
    id: 'dashboard',
    name: 'Dashboard',
    href: '/',
    description: 'Panel principal con indicadores operativos y financieros.',
    allowedRoles: ['ADMIN', 'TESORERO', 'FISCALIZADOR'],
    iconName: 'Home',
  },
  {
    id: 'clientes',
    name: 'Clientes y Suministros',
    href: '/clientes',
    description: 'Padrón de socios/usuarios, suministros, medidores y nueva venta.',
    allowedRoles: ['ADMIN', 'TESORERO', 'FISCALIZADOR'],
    iconName: 'Users',
  },
  {
    id: 'trabajadores',
    name: 'Trabajadores',
    href: '/trabajadores',
    description: 'Personal de planta y sueldos mensuales.',
    allowedRoles: ['ADMIN', 'TESORERO', 'FISCALIZADOR'],
    iconName: 'Briefcase',
  },
  {
    id: 'consumo',
    name: 'Consumo y Lecturas',
    href: '/consumo',
    description: 'Registro de lecturas, cálculo kWh, recibos y cobranza.',
    allowedRoles: ['ADMIN', 'TESORERO', 'FISCALIZADOR', 'OPERATOR'],
    iconName: 'Zap',
  },
  {
    id: 'finanzas',
    name: 'Finanzas',
    href: '/finanzas',
    description: 'Libro de caja, pagos, sueldos, cierres y resúmenes.',
    allowedRoles: ['ADMIN', 'TESORERO', 'FISCALIZADOR'],
    iconName: 'DollarSign',
  },
  {
    id: 'reuniones',
    name: 'Reuniones',
    href: '/reuniones',
    description: 'Asambleas, control de asistencia, actas y multas.',
    allowedRoles: ['ADMIN', 'TESORERO', 'FISCALIZADOR', 'SECRETARIO'],
    iconName: 'Calendar',
  },
  {
    id: 'reportes',
    name: 'Reportes',
    href: '/reportes',
    description: 'Reportes consolidados y exportación institucional.',
    allowedRoles: ['ADMIN', 'TESORERO', 'FISCALIZADOR', 'VOCAL'],
    iconName: 'FileText',
  },
  {
    id: 'observaciones',
    name: 'Observaciones',
    href: '/observaciones',
    description: 'Registro y seguimiento de observaciones de fiscalización.',
    allowedRoles: ['ADMIN', 'TESORERO', 'FISCALIZADOR'],
    iconName: 'Eye',
  },
  {
    id: 'usuarios',
    name: 'Usuarios',
    href: '/usuarios',
    description: 'Gestión de operadores y roles administrativos.',
    allowedRoles: ['ADMIN'],
    iconName: 'ShieldCheck',
  },
  {
    id: 'auditoria',
    name: 'Auditoría',
    href: '/auditoria',
    description: 'Bitácora inmutable con verificación de cadena SHA-256.',
    allowedRoles: ['ADMIN', 'FISCALIZADOR'],
    iconName: 'History',
  },
  {
    id: 'config',
    name: 'Configuración',
    href: '/config',
    description: 'Parámetros tarifarios, comité directivo y cuenta personal.',
    allowedRoles: ['ADMIN', 'TESORERO', 'FISCALIZADOR', 'OPERATOR', 'SECRETARIO', 'VOCAL'],
    iconName: 'Settings',
  },
  {
    id: 'privacidad',
    name: 'Privacidad y WhatsApp',
    href: '/privacidad',
    description: 'Política Ley N° 29733, consentimientos y plantillas wa.me.',
    allowedRoles: ['ADMIN', 'TESORERO', 'FISCALIZADOR', 'OPERATOR', 'SECRETARIO', 'VOCAL'],
    iconName: 'Lock',
  },
];

export const ROUTE_ALLOWED_ROLES: Record<string, UserRole[]> = {
  '/': ['ADMIN', 'TESORERO', 'FISCALIZADOR'],
  '/clientes': ['ADMIN', 'TESORERO', 'FISCALIZADOR'],
  '/servicios': ['ADMIN', 'TESORERO', 'FISCALIZADOR'],
  '/ventas': ['ADMIN', 'TESORERO', 'FISCALIZADOR'],
  '/trabajadores': ['ADMIN', 'TESORERO', 'FISCALIZADOR'],
  '/consumo': ['ADMIN', 'TESORERO', 'FISCALIZADOR', 'OPERATOR'],
  '/recibos': ['ADMIN', 'TESORERO', 'FISCALIZADOR'],
  '/finanzas': ['ADMIN', 'TESORERO', 'FISCALIZADOR'],
  '/reuniones': ['ADMIN', 'TESORERO', 'FISCALIZADOR', 'SECRETARIO'],
  '/reportes': ['ADMIN', 'TESORERO', 'FISCALIZADOR', 'VOCAL'],
  '/observaciones': ['ADMIN', 'TESORERO', 'FISCALIZADOR'],
  '/usuarios': ['ADMIN'],
  '/auditoria': ['ADMIN', 'FISCALIZADOR'],
  '/config': ['ADMIN', 'TESORERO', 'FISCALIZADOR', 'OPERATOR', 'SECRETARIO', 'VOCAL'],
  '/privacidad': ['ADMIN', 'TESORERO', 'FISCALIZADOR', 'OPERATOR', 'SECRETARIO', 'VOCAL'],
  '/cambiar-contrasena': ['ADMIN', 'TESORERO', 'FISCALIZADOR', 'OPERATOR', 'SECRETARIO', 'VOCAL'],
};

export function getDefaultRouteForRole(role: UserRole | null): string {
  switch (role) {
    case 'OPERATOR':
      return '/consumo';
    case 'SECRETARIO':
      return '/reuniones';
    case 'VOCAL':
      return '/reportes';
    case 'ADMIN':
    case 'TESORERO':
    case 'FISCALIZADOR':
      return '/';
    default:
      return '/login';
  }
}

export function hasRouteAccess(role: UserRole | null, path: string): boolean {
  if (!role) return false;
  const normalized = path === '/' ? '/' : path.replace(/\/+$/, '');
  const allowed = ROUTE_ALLOWED_ROLES[normalized];
  if (!allowed) return false;
  return allowed.includes(role);
}

export function isReadOnlyRole(role: UserRole | null): boolean {
  return role === 'FISCALIZADOR';
}
