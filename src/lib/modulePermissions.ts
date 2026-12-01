import type { AppModuleId, EnrUsuario, UserRole } from '../types';

const LOCAL_USER_MODULES_KEY = 'codi_user_module_perms_v1';

export const APP_MODULES: {
  id: AppModuleId;
  label: string;
  description: string;
}[] = [
  { id: 'SIMULATOR', label: 'Simulador', description: 'Carga de pedidos, rutas y despacho' },
  { id: 'HISTORY', label: 'Historial', description: 'Rutas despachadas y costos por trayecto' },
  { id: 'FLEET', label: 'Flota', description: 'Unidades, choferes, gastos e inventario' },
  { id: 'CLIENTS', label: 'Clientes', description: 'Mapa GPS y cartera de clientes' },
  { id: 'USERS', label: 'Usuarios', description: 'Perfiles administrativos y permisos' },
  { id: 'AUDITORIA', label: 'Auditoría', description: 'Facturación, comparativa y preventivo' },
];

export const ALL_APP_MODULE_IDS: AppModuleId[] = APP_MODULES.map((m) => m.id);

export const ROLE_HIERARCHY_META: Record<
  UserRole,
  { label: string; level: number; summary: string; defaultModules: AppModuleId[] }
> = {
  MASTER: {
    label: 'Dirección General / Master',
    level: 4,
    summary: 'Control ejecutivo completo y gestión de accesos',
    defaultModules: ['SIMULATOR', 'HISTORY', 'FLEET', 'CLIENTS', 'USERS', 'AUDITORIA'],
  },
  COORDINADOR_RUTAS: {
    label: 'Gerencia de Despacho y Rutas',
    level: 3,
    summary: 'Planificación diaria, despacho, clientes y auditoría',
    defaultModules: ['SIMULATOR', 'HISTORY', 'CLIENTS', 'AUDITORIA'],
  },
  SUPERVISOR_FLOTA: {
    label: 'Gerencia / Supervisión de Flota',
    level: 2,
    summary: 'Control de unidades, choferes, inventario y auditoría',
    defaultModules: ['FLEET', 'HISTORY', 'AUDITORIA'],
  },
  CONSULTA_ALMACEN: {
    label: 'Analista / Almacén',
    level: 1,
    summary: 'Consulta operativa de rutas e historial de despachos',
    defaultModules: ['SIMULATOR', 'HISTORY'],
  },
};

function readOverrides(): Record<string, AppModuleId[]> {
  try {
    const raw = localStorage.getItem(LOCAL_USER_MODULES_KEY);
    return raw ? (JSON.parse(raw) as Record<string, AppModuleId[]>) : {};
  } catch {
    return {};
  }
}

export function saveUserModuleOverride(
  userKey: string,
  modules: AppModuleId[]
): void {
  const cleanKey = userKey.trim().toLowerCase();
  if (!cleanKey) return;
  try {
    const cur = readOverrides();
    cur[cleanKey] = Array.from(new Set(modules));
    localStorage.setItem(LOCAL_USER_MODULES_KEY, JSON.stringify(cur));
  } catch {
    // ignore storage errors
  }
}

export function resolveAllowedModules(
  user: Pick<EnrUsuario, 'username' | 'email' | 'rol' | 'modulos_permitidos'>
): AppModuleId[] {
  // Reserved primary admin always retains full access so the platform can never lock out
  if (user.username.trim().toLowerCase() === 'admin') {
    return [...ALL_APP_MODULE_IDS];
  }

  if (Array.isArray(user.modulos_permitidos) && user.modulos_permitidos.length > 0) {
    const valid = user.modulos_permitidos.filter((m): m is AppModuleId =>
      ALL_APP_MODULE_IDS.includes(m as AppModuleId)
    );
    if (valid.length > 0) return Array.from(new Set(valid));
  }

  const overrides = readOverrides();
  const byEmail = user.email ? overrides[user.email.trim().toLowerCase()] : undefined;
  const byUsername = overrides[user.username.trim().toLowerCase()];
  const found = byEmail || byUsername;
  if (Array.isArray(found) && found.length > 0) {
    return found.filter((m): m is AppModuleId => ALL_APP_MODULE_IDS.includes(m));
  }

  return [...(ROLE_HIERARCHY_META[user.rol]?.defaultModules || ['SIMULATOR', 'HISTORY'])];
}
