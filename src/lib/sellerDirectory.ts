/**
 * Directorio oficial de vendedores y supervisores Codizulca:
 * Traduce los correos capturados en el levantamiento GPS original a los nombres
 * reales verificados contra el sistema de Pedidos Manuales de Codizulca y vincula
 * cada vendedor con su Supervisor de Ventas.
 */
export const SELLER_EMAIL_TO_NAME: Record<string, string> = {
  'adeljaraba0704@gmail.com': 'Adel Jaraba',
  'araujojuanpabla@gmail.com': 'Juan Pablo Araujo',
  'carlos.fuenmayorrp@gmail.com': 'Carlos Fuenmayor',
  'cobranzaslauyleo05@gmail.com': 'Leonardo Ríos',
  'elchupax@gmail.com': 'Mariángel González',
  'epina3343@gmail.com': 'Eduardo Piña',
  'hernandj81@gmail.com': 'Hernán Paz',
  'jh3590055@gmail.com': 'Juan Hernández',
  'johnatansoto18@gmail.com': 'Johnatan Soto',
  'josegregorio161177@gmail.com': 'José Gregorio González',
  'lugoyoleida00@gmail.com': 'Yoleida Lugo',
  'luisgustavo127@gmail.com': 'Victoria Vargas',
  'mariabricenosala@gmail.com': 'María Briceño',
  'marianachacinrosas@gmail.com': 'Mariana Chacín (Cuentas Clave 1)',
  'maryerygarcia29@gmail.com': 'Maryery García',
  'moremelcobranza@gmail.com': 'Angélica Moreno',
  'oscardortizh06@gmail.com': 'Oscar Ortiz',
  'oswaldochurioncodizulca@gmail.com': 'Oswaldo Churión',
  'paab937@gmail.com': 'Pedro Abreu',
  'sairuvalles92@gmail.com': 'Sairu Valles (Cuentas Clave 2)',
  'santaanadeparaguana.09@gmail.com': 'Santa Ana de Paraguaná',
  'sarahreyesrosales@gmail.com': 'Sarah Reyes',
  'solerelisab@gmail.com': 'Elisa Soler',
};

export const OFFICIAL_SELLER_NAMES: string[] = Array.from(
  new Set(Object.values(SELLER_EMAIL_TO_NAME))
).sort((a, b) => a.localeCompare(b));

export const UNASSIGNED_SUPERVISOR_LABEL = 'Sin Supervisor Asignado';
export const LOCAL_SUPERVISOR_MAP_KEY = 'codi_supervisor_sellers_map_v1';
export const LOCAL_SUPERVISOR_LIST_KEY = 'codi_supervisors_list_v1';

export const DEFAULT_SUPERVISOR_LIST: string[] = [
  'Nelson Finol',
  'Alí Pérez',
  'Johnatan Soto',
  'Julio Espina',
  'Cuentas Clave',
];

/**
 * Asignación inicial verificada contra Pedidos Manuales de Codizulca.
 * Editable en vivo desde Clientes -> Supervisores sin perder ningún vendedor.
 */
export const DEFAULT_SELLER_TO_SUPERVISOR: Record<string, string> = {
  'PEDRO ABREU': 'Nelson Finol',
  'YOLEIDA LUGO': 'Nelson Finol',
  'JOSE GREGORIO GONZALEZ': 'Nelson Finol',
  'CARLOS FUENMAYOR': 'Nelson Finol',
  'MARYERY GARCIA': 'Nelson Finol',
  'SARAH REYES': 'Nelson Finol',

  'LEONARDO RIOS': 'Alí Pérez',
  'MARIANGEL GONZALEZ': 'Alí Pérez',
  'VICTORIA VARGAS': 'Alí Pérez',

  'JOHNATAN SOTO': 'Johnatan Soto',
  'ADEL JARABA': 'Johnatan Soto',
  'OSWALDO CHURION': 'Johnatan Soto',
  'HERNAN PAZ': 'Johnatan Soto',
  'ANGELICA MORENO': 'Johnatan Soto',

  'MARIANA CHACIN (CUENTAS CLAVE 1)': 'Cuentas Clave',
  'SAIRU VALLES (CUENTAS CLAVE 2)': 'Cuentas Clave',
};

export function normalizeSellerKey(raw: string | null | undefined): string {
  return String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function toTitleCase(input: string): string {
  return input
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
    .join(' ');
}

/**
 * Devuelve siempre el nombre limpio del vendedor (nunca un correo electrónico).
 */
export function resolveSellerDisplayName(rawVendedor: string | null | undefined): string {
  const clean = String(rawVendedor || '').trim();
  if (!clean) return '';

  const lower = clean.toLowerCase();
  if (SELLER_EMAIL_TO_NAME[lower]) {
    return SELLER_EMAIL_TO_NAME[lower];
  }

  // Fallback seguro para cualquier otro correo no mapeado aún
  if (lower.includes('@')) {
    const local = lower.split('@')[0];
    const readable = local
      .replace(/[._-]+/g, ' ')
      .replace(/\d+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    return readable ? toTitleCase(readable) : 'Vendedor Asignado';
  }

  return clean;
}

export function loadSupervisorAssignments(): Record<string, string> {
  try {
    const raw = localStorage.getItem(LOCAL_SUPERVISOR_MAP_KEY);
    if (!raw) return { ...DEFAULT_SELLER_TO_SUPERVISOR };
    const parsed = JSON.parse(raw) as Record<string, string>;
    if (!parsed || typeof parsed !== 'object') return { ...DEFAULT_SELLER_TO_SUPERVISOR };
    return { ...DEFAULT_SELLER_TO_SUPERVISOR, ...parsed };
  } catch {
    return { ...DEFAULT_SELLER_TO_SUPERVISOR };
  }
}

export function saveSupervisorAssignments(map: Record<string, string>): void {
  try {
    localStorage.setItem(LOCAL_SUPERVISOR_MAP_KEY, JSON.stringify(map));
  } catch {
    // ignore quota errors
  }
}

export function loadSupervisorsList(assignments?: Record<string, string>): string[] {
  const set = new Set<string>(DEFAULT_SUPERVISOR_LIST);
  try {
    const raw = localStorage.getItem(LOCAL_SUPERVISOR_LIST_KEY);
    if (raw) {
      const arr = JSON.parse(raw) as string[];
      if (Array.isArray(arr)) {
        arr.forEach((s) => {
          const clean = String(s || '').trim();
          if (clean && clean !== UNASSIGNED_SUPERVISOR_LABEL) set.add(clean);
        });
      }
    }
  } catch {
    // ignore
  }
  if (assignments) {
    Object.values(assignments).forEach((s) => {
      const clean = String(s || '').trim();
      if (clean && clean !== UNASSIGNED_SUPERVISOR_LABEL) set.add(clean);
    });
  }
  return Array.from(set).sort((a, b) => a.localeCompare(b));
}

export function saveSupervisorsList(list: string[]): void {
  try {
    localStorage.setItem(LOCAL_SUPERVISOR_LIST_KEY, JSON.stringify(list));
  } catch {
    // ignore
  }
}

/**
 * Resuelve el Supervisor asignado a un vendedor (aceptando correo o nombre).
 */
export function resolveSellerSupervisor(
  rawVendedor: string | null | undefined,
  assignments: Record<string, string> = DEFAULT_SELLER_TO_SUPERVISOR
): string {
  const display = resolveSellerDisplayName(rawVendedor);
  const key = normalizeSellerKey(display);
  if (!key) return UNASSIGNED_SUPERVISOR_LABEL;
  const sup = (assignments[key] || '').trim();
  return sup || UNASSIGNED_SUPERVISOR_LABEL;
}
