import type { EnrFlotaSosAlerta, SosMotivo } from '../types';

export const LOCAL_SOS_ALERTS_KEY = 'codi_local_sos_alerts_v1';
export const DRIVER_LAST_GPS_KEY = 'codi_driver_last_gps_v1';
export const DRIVER_NEARBY_TEAM_KEY = 'codi_driver_nearby_team_v1';

export interface CachedNearbyTeammate {
  chofer_nombre: string;
  placa: string;
  telefono: string;
  zona_codigo: string;
  trayecto: string;
  lat: number;
  lng: number;
  updated_at: string;
}

export interface CachedDriverGps {
  lat: number;
  lng: number;
  accuracy_m: number | null;
  captured_at: string;
  source: 'GPS_VIVO' | 'ULTIMA_UBICACION' | 'PARADA_REF';
}

export const SOS_MOTIVOS: {
  value: SosMotivo;
  label: string;
  shortLabel: string;
  defaultTools: string[];
}[] = [
  {
    value: 'CAUCHO_PINCHADO',
    label: 'Caucho pinchado / estallado',
    shortLabel: 'Caucho / Pinchazo',
    defaultTools: ['Gato hidráulico', 'Llave de cruz / cruceta', 'Caucho de repuesto'],
  },
  {
    value: 'VARADO_MECANICO',
    label: 'Varado por falla mecánica',
    shortLabel: 'Falla Mecánica',
    defaultTools: ['Caja de herramientas', 'Correa / manguera', 'Remolque / grúa'],
  },
  {
    value: 'SIN_COMBUSTIBLE',
    label: 'Sin gasoil / gasolina',
    shortLabel: 'Sin Combustible',
    defaultTools: ['Bidón de gasoil / gasolina', 'Manguera de trasvase'],
  },
  {
    value: 'ACCIDENTE',
    label: 'Accidente / choque en vía',
    shortLabel: 'Accidente Vial',
    defaultTools: ['Auxilio inmediato / grúa', 'Triángulos / señalización', 'Trasbordo de carga'],
  },
  {
    value: 'SEGURIDAD',
    label: 'Emergencia / seguridad en ruta',
    shortLabel: 'Seguridad / Emergencia',
    defaultTools: ['Apoyo inmediato en zona', 'Contacto Coordinación'],
  },
  {
    value: 'OTRO',
    label: 'Otro motivo de auxilio',
    shortLabel: 'Otro Auxilio',
    defaultTools: ['Cables pasar corriente', 'Batería', 'Agua / refrigerante'],
  },
];

export const SOS_QUICK_TOOLS: string[] = [
  'Gato hidráulico',
  'Llave de cruz / cruceta',
  'Caucho de repuesto',
  'Bidón de gasoil / gasolina',
  'Cables pasar corriente',
  'Batería 12V',
  'Agua / refrigerante',
  'Correa / manguera',
  'Caja de herramientas',
  'Remolque / grúa',
  'Trasbordo de carga fría',
];

export function getSosMotivoLabel(motivo: SosMotivo): string {
  return SOS_MOTIVOS.find((m) => m.value === motivo)?.label || motivo;
}

export function formatSosElapsed(iso: string | undefined): string {
  if (!iso) return 'ahora';
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return 'ahora';
  const mins = Math.max(0, Math.floor((Date.now() - ms) / 60000));
  if (mins < 1) return 'hace instantes';
  if (mins < 60) return `hace ${mins} min`;
  const hrs = Math.floor(mins / 60);
  const rem = mins % 60;
  return rem > 0 ? `hace ${hrs}h ${rem}m` : `hace ${hrs}h`;
}

export function buildGoogleMapsPinUrl(lat: number, lng: number): string {
  return `https://www.google.com/maps?q=${lat.toFixed(6)},${lng.toFixed(6)}`;
}

export function buildGoogleMapsNavUrl(lat: number, lng: number): string {
  return `https://www.google.com/maps/dir/?api=1&destination=${lat.toFixed(6)},${lng.toFixed(6)}`;
}

export function buildSosWhatsAppUrl(alert: {
  chofer_nombre: string;
  placa: string | null;
  zona_codigo?: string;
  motivo: SosMotivo;
  insumos_requeridos?: string;
  detalle?: string;
  latitud: number;
  longitud: number;
}): string {
  const lines = [
    `🚨 *ALERTA SOS CODIZULCA — AUXILIO EN RUTA*`,
    `👤 Chofer: *${alert.chofer_nombre}*`,
    `🚛 Unidad/Placa: *${alert.placa || 'Sin placa'}*${alert.zona_codigo ? ` · Zona ${alert.zona_codigo}` : ''}`,
    `⚠️ Motivo: *${getSosMotivoLabel(alert.motivo)}*`,
    alert.insumos_requeridos ? `🧰 Necesita: *${alert.insumos_requeridos}*` : '',
    alert.detalle ? `📝 Detalle: ${alert.detalle}` : '',
    `📍 Ubicación exacta: ${buildGoogleMapsPinUrl(alert.latitud, alert.longitud)}`,
  ].filter(Boolean);
  return `https://wa.me/?text=${encodeURIComponent(lines.join('\n'))}`;
}

/**
 * 1-tap SMS emergency link (works on basic 2G cellular signal WITHOUT mobile data / internet,
 * and on iPhone 14+ even via Satellite Messages). Compatible with Android & iOS Safari.
 */
export function buildSosSmsUrl(
  alert: {
    chofer_nombre: string;
    placa: string | null;
    zona_codigo?: string;
    motivo: SosMotivo;
    insumos_requeridos?: string;
    latitud: number;
    longitud: number;
  },
  recipientPhone = ''
): string {
  const body = [
    `SOS CODIZULCA`,
    `Chofer: ${alert.chofer_nombre}`,
    `Placa: ${alert.placa || 'S/P'}${alert.zona_codigo ? ` (${alert.zona_codigo})` : ''}`,
    `Motivo: ${getSosMotivoLabel(alert.motivo)}`,
    alert.insumos_requeridos ? `Necesita: ${alert.insumos_requeridos}` : '',
    `GPS: ${alert.latitud.toFixed(5)},${alert.longitud.toFixed(5)}`,
    buildGoogleMapsPinUrl(alert.latitud, alert.longitud),
  ]
    .filter(Boolean)
    .join(' | ');
  const isIos =
    typeof navigator !== 'undefined' && /iPad|iPhone|iPod/i.test(navigator.userAgent || '');
  const sep = isIos ? '&' : '?';
  return `sms:${recipientPhone}${sep}body=${encodeURIComponent(body)}`;
}

export function readCachedNearbyTeammates(): CachedNearbyTeammate[] {
  try {
    const raw = localStorage.getItem(DRIVER_NEARBY_TEAM_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as CachedNearbyTeammate[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveCachedNearbyTeammates(list: CachedNearbyTeammate[]): void {
  try {
    localStorage.setItem(DRIVER_NEARBY_TEAM_KEY, JSON.stringify(list.slice(0, 60)));
  } catch {
    // ignore quota errors
  }
}

export function readLocalSosAlerts(): EnrFlotaSosAlerta[] {
  try {
    const raw = localStorage.getItem(LOCAL_SOS_ALERTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as EnrFlotaSosAlerta[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function writeLocalSosAlerts(alerts: EnrFlotaSosAlerta[]): void {
  try {
    localStorage.setItem(LOCAL_SOS_ALERTS_KEY, JSON.stringify(alerts));
  } catch {
    // ignore storage quota errors
  }
}

export function readLastDriverGps(): CachedDriverGps | null {
  try {
    const raw = localStorage.getItem(DRIVER_LAST_GPS_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedDriverGps;
    if (
      parsed &&
      typeof parsed.lat === 'number' &&
      typeof parsed.lng === 'number' &&
      Number.isFinite(parsed.lat) &&
      Number.isFinite(parsed.lng)
    ) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

export function saveLastDriverGps(gps: CachedDriverGps): void {
  try {
    localStorage.setItem(DRIVER_LAST_GPS_KEY, JSON.stringify(gps));
  } catch {
    // ignore storage quota errors
  }
}
