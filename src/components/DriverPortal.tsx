import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import {
  MapPin,
  Navigation,
  CheckCircle2,
  LocateFixed,
  Phone,
  Truck,
  Package,
  RefreshCw,
  AlertCircle,
  ShieldCheck,
  ShieldAlert,
  ExternalLink,
  Wifi,
  WifiOff,
  CloudUpload,
  Download,
  ArrowLeft,
  Search,
  PlayCircle,
  Lock,
  BellRing,
  AlertTriangle,
  MessageSquarePlus,
  X,
  LogOut,
  User,
  KeyRound,
  Eye,
  EyeOff,
  Fuel,
  Gauge,
  Flag,
  Camera,
  ImagePlus,
  Sparkles,
  Wrench,
} from 'lucide-react';
import { supabase } from '../lib/supabase';
import {
  compressIncidentPhoto,
  MAX_INCIDENT_PHOTOS,
  uploadIncidentPhotosToCloud,
  type CompressedIncidentPhoto,
} from '../lib/incidentPhotoUploader';
import { computeStopKeyFromFields, haversineKm, ORIGIN_COORDS } from '../lib/routerEngine';
import { computeDynamicStopWindows } from '../lib/predictiveRoutingEngine';
import { COMMON_CORRIDORS } from '../lib/fleetTelemetryEngine';
import { CorridorCityPicker } from './CorridorCityPicker';
import { TIRE_POSITION_META, TruckTireHologram } from './TruckTireHologram';
import { DriverSosPanel, type DriverSosEnqueuePayload } from './DriverSosPanel';
import {
  readLocalSosAlerts,
  saveLastDriverGps,
  writeLocalSosAlerts,
} from '../lib/sosPanic';
import { getSavedGeminiKey } from '../lib/geminiParser';
import {
  createCompactTireThumbnail,
  createTirePreviewAndAnalyze,
  type TireAiAnalysisResult,
} from '../lib/tireVisionAi';
import {
  LOCAL_FUEL_LOGS_KEY,
  LOCAL_PART_LOGS_KEY,
  LOCAL_TIRE_LOGS_KEY,
  LOCAL_TIRE_THUMBS_KEY,
} from '../hooks/useCodizulcaData';
import type {
  EnrFlotaCaucho,
  EnrFlotaGasoil,
  EnrFlotaRepuesto,
  NovedadTipo,
  PartCategory,
  SosMotivo,
  TirePosition,
  TireStatus,
} from '../types';

export interface DriverRouteHeader {
  id?: number;
  driver_token?: string;
  codigo_registro: string;
  codigo_sim: string;
  fecha_despacho: string;
  zona_codigo: string;
  camion_placa: string | null;
  chofer_id?: number | null;
  chofer: string;
  coordinador: string;
  perfil_termico: string;
  total_pedidos: number;
  total_clientes: number;
  total_cajas: number;
  peso_total_kg: number;
  estado: string;
  aceptada_chofer?: boolean;
  aceptada_at?: string | null;
  km_salida?: number | null;
  litros_salida?: number | null;
  tipo_combustible?: 'GASOIL' | 'GASOLINA';
  km_regreso?: number | null;
  litros_recargados?: number | null;
  regreso_at?: string | null;
  trayecto_label?: string | null;
  truck_km_actual?: number | null;
  truck_clasificacion?: string | null;
  truck_vehiculo?: string | null;
  truck_carroceria?: 'CAVA' | 'FURGON' | 'PANEL' | 'OTRO' | null;
  truck_clase?: 'CAMION' | 'CAMIONETA' | 'OTRO' | null;
  truck_capacidad_kg?: number | null;
  notas?: string;
}

export interface DriverStopItem {
  pedido_id: number;
  nro_pedido: string;
  cod_cliente: string;
  cliente: string;
  ciudad: string;
  zona_codigo: string;
  cajas: number;
  peso_kg: number;
  perfil_termico: string;
  orden_lifo: number | null;
  estado: string;
  gps_estado: 'PENDIENTE' | 'VALIDADO' | 'ACTUALIZADO' | 'OMITIDO_YA_VERIFICADO';
  gps_verificado_chofer: boolean;
  gps_lat_llegada: number | null;
  gps_lng_llegada: number | null;
  gps_distancia_m: number | null;
  gps_validado_at: string | null;
  telefono?: string;
  rif_cedula?: string;
  latitud: number | null;
  longitud: number | null;
  gps_source: 'CLIENT_GPS' | 'CITY_FALLBACK' | 'NONE';
  ventana_eta?: string | null;
  pendingSync?: boolean;
}

export interface DriverNovedadItem {
  id: number | string;
  pedido_id: number | null;
  cliente: string;
  tipo_novedad: NovedadTipo;
  descripcion: string;
  registrado_offline?: boolean;
  foto_urls?: string[];
  created_at: string;
  pendingSync?: boolean;
}

export interface DriverPreviewPayload {
  route: DriverRouteHeader;
  stops: DriverStopItem[];
  novedades?: DriverNovedadItem[];
}

interface OfflineCheckinTask {
  id: string;
  kind?:
    | 'CHECKIN'
    | 'ACCEPT_ROUTE'
    | 'NOVEDAD'
    | 'TRIP_START'
    | 'TRIP_FUEL_RETURN'
    | 'TIRE_INSPECTION'
    | 'PART_REPORT'
    | 'PANIC_SOS';
  token: string;
  pedido_id: number;
  cliente: string;
  lat: number | null;
  lng: number | null;
  updateMaster: boolean;
  markDelivered: boolean;
  tipoNovedad?: NovedadTipo;
  descripcion?: string;
  novedadFotos?: string[];
  kmOdometro?: number | null;
  litros?: number | null;
  tipoCombustible?: 'GASOIL' | 'GASOLINA';
  trayecto?: string;
  momento?: 'RECARGA_RUTA' | 'REGRESO';
  costoUsd?: number;
  estacion?: string;
  tirePosicion?: TirePosition;
  tireMm?: number | null;
  tireVidaPct?: number | null;
  tireEstado?: TireStatus;
  tirePatron?: string;
  tireRiesgo?: string;
  tireDiagnostico?: string;
  tireThumb?: string | null;
  partCategoria?: PartCategory;
  partRepuesto?: string;
  partCambioReciente?: boolean;
  partObsReciente?: string;
  sosMotivo?: SosMotivo;
  sosInsumos?: string;
  sosPrecisionM?: number | null;
  sosGpsFuente?: 'GPS_VIVO' | 'ULTIMA_UBICACION' | 'PARADA_REF';
  sosPlaca?: string | null;
  sosRutaId?: number | null;
  sosZonaCodigo?: string;
  sosLocalAlertId?: number;
  capturedAt: string;
}

function mirrorDriverTireToLocalFleet(entry: Omit<EnrFlotaCaucho, 'id' | 'updated_at'>): void {
  try {
    const raw = localStorage.getItem(LOCAL_TIRE_LOGS_KEY);
    const list: EnrFlotaCaucho[] = raw ? (JSON.parse(raw) as EnrFlotaCaucho[]) : [];
    const filtered = list.filter(
      (t) => !(t.placa === entry.placa && t.posicion === entry.posicion && t.estado !== 'REEMPLAZADO')
    );
    const next: EnrFlotaCaucho = {
      ...entry,
      id: -Date.now() - Math.floor(Math.random() * 999),
      updated_at: new Date().toISOString(),
    };
    localStorage.setItem(LOCAL_TIRE_LOGS_KEY, JSON.stringify([next, ...filtered]));
    if (entry.foto_thumb) {
      const tRaw = localStorage.getItem(LOCAL_TIRE_THUMBS_KEY);
      const thumbs: Record<string, string> = tRaw ? JSON.parse(tRaw) : {};
      thumbs[`${entry.placa}__${entry.posicion}`] = entry.foto_thumb;
      localStorage.setItem(LOCAL_TIRE_THUMBS_KEY, JSON.stringify(thumbs));
    }
    window.dispatchEvent(new Event('codi-fleet-ops-updated'));
  } catch {
    // ignore storage errors
  }
}

function mirrorDriverFuelToLocalFleet(entry: Omit<EnrFlotaGasoil, 'id' | 'created_at'>): void {
  try {
    const raw = localStorage.getItem(LOCAL_FUEL_LOGS_KEY);
    const list: EnrFlotaGasoil[] = raw ? (JSON.parse(raw) as EnrFlotaGasoil[]) : [];
    const next: EnrFlotaGasoil = {
      ...entry,
      id: -Date.now() - Math.floor(Math.random() * 999),
      created_at: new Date().toISOString(),
    };
    localStorage.setItem(LOCAL_FUEL_LOGS_KEY, JSON.stringify([next, ...list]));
    window.dispatchEvent(new Event('codi-fleet-ops-updated'));
  } catch {
    // ignore storage errors
  }
}

const NOVEDAD_OPTIONS: { value: NovedadTipo; label: string; scope: 'STOP' | 'ROUTE' | 'BOTH' }[] = [
  { value: 'CLIENTE_CERRADO', label: 'Local Cerrado', scope: 'STOP' },
  { value: 'DEVOLUCION_PARCIAL', label: 'Devolución Parcial', scope: 'STOP' },
  { value: 'DEVOLUCION_TOTAL', label: 'Devolución Total', scope: 'STOP' },
  { value: 'DIRECCION_ERRADA', label: 'Dirección Errada', scope: 'STOP' },
  { value: 'ESPERA_PROLONGADA', label: 'Espera / Cola Larga', scope: 'BOTH' },
  { value: 'FALLA_MECANICA', label: 'Falla Mecánica', scope: 'ROUTE' },
  { value: 'TRAFICO_VIA', label: 'Tráfico / Vía Cerrada', scope: 'ROUTE' },
  { value: 'OTRA', label: 'Otra Novedad', scope: 'BOTH' },
];

const NOVEDAD_LABELS: Record<NovedadTipo, string> = {
  CLIENTE_CERRADO: 'Local Cerrado',
  DEVOLUCION_PARCIAL: 'Devolución Parcial',
  DEVOLUCION_TOTAL: 'Devolución Total',
  DIRECCION_ERRADA: 'Dirección Errada',
  ESPERA_PROLONGADA: 'Espera Prolongada',
  FALLA_MECANICA: 'Falla Mecánica',
  TRAFICO_VIA: 'Tráfico / Vía',
  OTRA: 'Otra Novedad',
};

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

interface DriverSessionData {
  session_token: string;
  isAdminMaster?: boolean;
  driver: {
    id: number;
    codigo: string;
    nombre: string;
    usuario: string;
    placa_habitual?: string | null;
    telefono?: string;
  };
}

const OFFLINE_QUEUE_KEY = 'codi_driver_offline_queue_v1';
const ACTIVE_ROUTES_CACHE_KEY = 'codi_driver_active_routes_cache_v1';
const LAST_TOKEN_KEY = 'codi_driver_last_token_v1';
const DRIVER_SESSION_KEY = 'codi_driver_session_v1';

function readDriverSession(): DriverSessionData | null {
  try {
    const raw = localStorage.getItem(DRIVER_SESSION_KEY);
    return raw ? (JSON.parse(raw) as DriverSessionData) : null;
  } catch {
    return null;
  }
}

function writeDriverSession(sess: DriverSessionData | null): void {
  if (!sess) localStorage.removeItem(DRIVER_SESSION_KEY);
  else localStorage.setItem(DRIVER_SESSION_KEY, JSON.stringify(sess));
}

function readOfflineQueue(): OfflineCheckinTask[] {
  try {
    const raw = localStorage.getItem(OFFLINE_QUEUE_KEY);
    return raw ? (JSON.parse(raw) as OfflineCheckinTask[]) : [];
  } catch {
    return [];
  }
}

function writeOfflineQueue(items: OfflineCheckinTask[]): void {
  localStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(items));
}

function cacheRouteLocally(
  token: string,
  route: DriverRouteHeader,
  stops: DriverStopItem[],
  novedades: DriverNovedadItem[] = []
): void {
  try {
    localStorage.setItem(
      `codi_driver_route_cache_${token}`,
      JSON.stringify({ route, stops, novedades, cachedAt: new Date().toISOString() })
    );
    localStorage.setItem(LAST_TOKEN_KEY, token);
  } catch {
    // ignore quota errors
  }
}

function readCachedRoute(
  token: string
): {
  route: DriverRouteHeader;
  stops: DriverStopItem[];
  novedades?: DriverNovedadItem[];
  cachedAt?: string;
} | null {
  try {
    const raw = localStorage.getItem(`codi_driver_route_cache_${token}`);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function escapeHtml(text: string): string {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

interface DemoDriverDataset {
  route: DriverRouteHeader;
  stops: DriverStopItem[];
  novedades: DriverNovedadItem[];
  tires: EnrFlotaCaucho[];
  parts: EnrFlotaRepuesto[];
}

function buildDemoDriverPayload(
  driverName?: string | null,
  placaHabitual?: string | null
): DemoDriverDataset {
  const todayStr = new Date().toISOString().slice(0, 10);
  const now = Date.now();
  const acceptedIso = new Date(now - 55 * 60000).toISOString();
  const placa = (placaHabitual || '09DIAE').trim().toUpperCase();
  const chofer = (driverName || 'ADOLFO GARCIA').trim().toUpperCase();

  const route: DriverRouteHeader = {
    codigo_registro: `DEMO-${todayStr.replace(/-/g, '')}-01`,
    codigo_sim: 'RUTA 1 · DEMO',
    fecha_despacho: todayStr,
    zona_codigo: 'Z-01 MARACAIBO NORTE',
    camion_placa: placa,
    chofer,
    coordinador: 'DESPACHO CODIZULCA',
    perfil_termico: 'FRIO',
    total_pedidos: 6,
    total_clientes: 6,
    total_cajas: 248,
    peso_total_kg: 3120,
    estado: 'EN_RUTA',
    aceptada_chofer: true,
    aceptada_at: acceptedIso,
    km_salida: 124500,
    litros_salida: 85,
    tipo_combustible: 'GASOIL',
    km_regreso: null,
    litros_recargados: 20,
    regreso_at: null,
    trayecto_label: 'CEDI Codizulca → Maracaibo Norte (Bella Vista / 5 de Julio)',
    truck_km_actual: 124500,
    truck_clasificacion: '5TON FRIO',
    truck_vehiculo: 'TOYOTA DYNA TURBO 343',
    truck_carroceria: 'CAVA',
    truck_clase: 'CAMION',
    truck_capacidad_kg: 5000,
    notas:
      'Datos de demostración operativa · Mantener cava entre 2°C y 4°C. Entregar primero clientes con recepción matutina.',
  };

  const stops: DriverStopItem[] = [
    {
      pedido_id: 90411,
      nro_pedido: 'PED-90411',
      cod_cliente: 'CLI-1042',
      cliente: 'AUTOMERCADO BELLA VISTA, C.A.',
      ciudad: 'MARACAIBO',
      zona_codigo: 'Z-01',
      cajas: 48,
      peso_kg: 620,
      perfil_termico: 'FRIO',
      orden_lifo: 1,
      estado: 'ENTREGADO',
      gps_estado: 'VALIDADO',
      gps_verificado_chofer: true,
      gps_lat_llegada: 10.6652,
      gps_lng_llegada: -71.6085,
      gps_distancia_m: 18,
      gps_validado_at: new Date(now - 38 * 60000).toISOString(),
      telefono: '0414-6214410',
      latitud: 10.6652,
      longitud: -71.6085,
      gps_source: 'CLIENT_GPS',
      ventana_eta: '07:45–08:15',
    },
    {
      pedido_id: 90412,
      nro_pedido: 'PED-90412',
      cod_cliente: 'CLI-1088',
      cliente: 'SUPERMERCADO 5 DE JULIO EXPRESS',
      ciudad: 'MARACAIBO',
      zona_codigo: 'Z-01',
      cajas: 36,
      peso_kg: 455,
      perfil_termico: 'FRIO',
      orden_lifo: 2,
      estado: 'ENTREGADO',
      gps_estado: 'VALIDADO',
      gps_verificado_chofer: true,
      gps_lat_llegada: 10.6731,
      gps_lng_llegada: -71.6134,
      gps_distancia_m: 14,
      gps_validado_at: new Date(now - 19 * 60000).toISOString(),
      telefono: '0412-6553201',
      latitud: 10.6731,
      longitud: -71.6134,
      gps_source: 'CLIENT_GPS',
      ventana_eta: '08:25–08:55',
    },
    {
      pedido_id: 90413,
      nro_pedido: 'PED-90413',
      cod_cliente: 'CLI-1125',
      cliente: 'INVERSIONES LAGO MALL FOODS, C.A.',
      ciudad: 'MARACAIBO',
      zona_codigo: 'Z-01',
      cajas: 52,
      peso_kg: 680,
      perfil_termico: 'FRIO',
      orden_lifo: 3,
      estado: 'PENDIENTE',
      gps_estado: 'PENDIENTE',
      gps_verificado_chofer: true,
      gps_lat_llegada: null,
      gps_lng_llegada: null,
      gps_distancia_m: null,
      gps_validado_at: null,
      telefono: '0424-6189904',
      latitud: 10.6808,
      longitud: -71.6012,
      gps_source: 'CLIENT_GPS',
      ventana_eta: '09:10–09:45',
    },
    {
      pedido_id: 90414,
      nro_pedido: 'PED-90414',
      cod_cliente: 'CLI-1179',
      cliente: 'CHARCUTERIA Y LACTEOS LA LAGO',
      ciudad: 'MARACAIBO',
      zona_codigo: 'Z-01',
      cajas: 40,
      peso_kg: 510,
      perfil_termico: 'FRIO',
      orden_lifo: 4,
      estado: 'PENDIENTE',
      gps_estado: 'PENDIENTE',
      gps_verificado_chofer: false,
      gps_lat_llegada: null,
      gps_lng_llegada: null,
      gps_distancia_m: null,
      gps_validado_at: null,
      telefono: '0414-6402198',
      latitud: 10.6762,
      longitud: -71.5955,
      gps_source: 'CLIENT_GPS',
      ventana_eta: '09:55–10:25',
    },
    {
      pedido_id: 90415,
      nro_pedido: 'PED-90415',
      cod_cliente: 'CLI-1210',
      cliente: 'ABASTOS DELICIAS NORTE, S.R.L.',
      ciudad: 'MARACAIBO',
      zona_codigo: 'Z-01',
      cajas: 38,
      peso_kg: 465,
      perfil_termico: 'FRIO',
      orden_lifo: 5,
      estado: 'PENDIENTE',
      gps_estado: 'PENDIENTE',
      gps_verificado_chofer: true,
      gps_lat_llegada: null,
      gps_lng_llegada: null,
      gps_distancia_m: null,
      gps_validado_at: null,
      telefono: '0412-7890043',
      latitud: 10.6914,
      longitud: -71.6228,
      gps_source: 'CLIENT_GPS',
      ventana_eta: '10:35–11:05',
    },
    {
      pedido_id: 90416,
      nro_pedido: 'PED-90416',
      cod_cliente: 'CLI-1254',
      cliente: 'DISTRIBUIDORA MILAGRO NORTE, C.A.',
      ciudad: 'MARACAIBO',
      zona_codigo: 'Z-01',
      cajas: 34,
      peso_kg: 390,
      perfil_termico: 'FRIO',
      orden_lifo: 6,
      estado: 'PENDIENTE',
      gps_estado: 'PENDIENTE',
      gps_verificado_chofer: true,
      gps_lat_llegada: null,
      gps_lng_llegada: null,
      gps_distancia_m: null,
      gps_validado_at: null,
      telefono: '0414-6098712',
      latitud: 10.7035,
      longitud: -71.6078,
      gps_source: 'CLIENT_GPS',
      ventana_eta: '11:20–11:50',
    },
  ];

  const novedades: DriverNovedadItem[] = [
    {
      id: 'demo-nov-1',
      pedido_id: 90413,
      cliente: 'INVERSIONES LAGO MALL FOODS, C.A.',
      tipo_novedad: 'ESPERA_PROLONGADA',
      descripcion:
        'Cola de 2 camiones en muelle de recepción; tiempo estimado de descarga 25 minutos.',
      registrado_offline: false,
      foto_urls: [],
      created_at: new Date(now - 12 * 60000).toISOString(),
      pendingSync: false,
    },
    {
      id: 'demo-nov-2',
      pedido_id: 90411,
      cliente: 'AUTOMERCADO BELLA VISTA, C.A.',
      tipo_novedad: 'DEVOLUCION_PARCIAL',
      descripcion:
        'Devolución de 2 cajas por empaque abollado en carga; 46 cajas recibidas conformes y firmadas.',
      registrado_offline: false,
      foto_urls: [],
      created_at: new Date(now - 35 * 60000).toISOString(),
      pendingSync: false,
    },
  ];

  const tires: EnrFlotaCaucho[] = [
    {
      id: -9001,
      placa,
      posicion: 'DELANTERO_IZQ',
      marca_medida: 'Bridgestone R268 215/75R17.5',
      fecha_instalacion: todayStr,
      km_instalacion: 112000,
      vida_util_km: 60000,
      km_actual_ref: 124500,
      profundidad_mm: 9.2,
      vida_restante_pct: 84,
      patron_desgaste: 'PAREJO',
      riesgo_foranea: 'BAJO',
      diagnostico_ia: 'Desgaste uniforme y presión óptima; apto para rutas urbanas y foráneas.',
      foto_thumb: null,
      origen: 'CHOFER_APP',
      inspeccionado_por: chofer,
      estado: 'OPTIMO',
      notas: 'Inspección de salida conforme.',
    },
    {
      id: -9002,
      placa,
      posicion: 'TRASERO_DER_EXT',
      marca_medida: 'Goodyear G658 215/75R17.5',
      fecha_instalacion: todayStr,
      km_instalacion: 96000,
      vida_util_km: 60000,
      km_actual_ref: 124500,
      profundidad_mm: 4.8,
      vida_restante_pct: 46,
      patron_desgaste: 'BORDE_EXTERIOR',
      riesgo_foranea: 'MODERADO',
      diagnostico_ia: 'Desgaste leve en borde exterior; programar rotación en próximo mantenimiento.',
      foto_thumb: null,
      origen: 'CHOFER_APP',
      inspeccionado_por: chofer,
      estado: 'ATENCION',
      notas: 'Revisar alineación al retorno al CEDI.',
    },
  ];

  const parts: EnrFlotaRepuesto[] = [
    {
      id: -8001,
      placa,
      categoria: 'MOTOR',
      repuesto: 'Bomba de agua y correa de alternador',
      fecha_cambio: todayStr,
      km_ultimo_cambio: 124180,
      intervalo_km: 40000,
      proxima_fecha: null,
      costo_usd: 145,
      proveedor_taller: 'Taller Codizulca',
      estado: 'VIGENTE',
      notas: 'Instalación preventiva antes de temporada alta.',
      cambio_reciente: true,
      observacion_cambio_reciente:
        'Instalada hace 4 días — vigilar temperatura y tensión de correa para descartar falla repetitiva.',
      origen: 'CHOFER_APP',
      reportado_por: chofer,
    },
    {
      id: -8002,
      placa,
      categoria: 'ACEITE_FILTROS',
      repuesto: 'Filtro de gasoil primario y trampa de agua',
      fecha_cambio: todayStr,
      km_ultimo_cambio: 124000,
      intervalo_km: 15000,
      proxima_fecha: null,
      costo_usd: 38,
      proveedor_taller: 'Taller Codizulca',
      estado: 'VIGENTE',
      notas: 'Servicio de 124,000 km completado.',
      cambio_reciente: false,
      observacion_cambio_reciente: '',
      origen: 'CHOFER_APP',
      reportado_por: chofer,
    },
  ];

  return { route, stops, novedades, tires, parts };
}

interface DriverPortalProps {
  token: string | null; // 'app' for universal driver selector, or 32-char route token
  previewKey: string | null;
}

export const DriverPortal: React.FC<DriverPortalProps> = ({ token, previewKey }) => {
  const [demoMode, setDemoMode] = useState<boolean>(previewKey === 'DEMO');
  const isDemoMode = demoMode || previewKey === 'DEMO';
  const isUniversalHub = token === 'app' && !previewKey && !demoMode;
  const [selectedToken, setSelectedToken] = useState<string | null>(
    token === 'app' || previewKey === 'DEMO' ? null : token
  );
  const isPreview = Boolean((previewKey || demoMode) && !selectedToken);

  const [isOnline, setIsOnline] = useState<boolean>(() => navigator.onLine);
  const [installEvent, setInstallEvent] = useState<BeforeInstallPromptEvent | null>(null);
  const [offlineQueue, setOfflineQueue] = useState<OfflineCheckinTask[]>(readOfflineQueue);
  const [syncingQueue, setSyncingQueue] = useState(false);

  // Driver Auth Session (for ?chofer=app — delimits routes strictly to logged-in driver!)
  const [driverSession, setDriverSession] = useState<DriverSessionData | null>(readDriverSession);
  const [loginUser, setLoginUser] = useState('');
  const [loginPass, setLoginPass] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [loggingIn, setLoggingIn] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);
  const autoOpenedOnceRef = useRef(false);

  // Scoped driver active routes list
  const [activeRoutes, setActiveRoutes] = useState<DriverRouteHeader[]>([]);
  const [hubSearch, setHubSearch] = useState('');
  const [hubFilter, setHubFilter] = useState<'ALL' | 'PENDING' | 'ACCEPTED'>('ALL');
  const [loadingHub, setLoadingHub] = useState(false);
  const [hubError, setHubError] = useState<string | null>(null);
  const [acceptingRoute, setAcceptingRoute] = useState(false);

  // Active route state
  const [loading, setLoading] = useState(!isUniversalHub);
  const [error, setError] = useState<string | null>(null);
  const [usingOfflineCache, setUsingOfflineCache] = useState(false);
  const [bgSyncStatus, setBgSyncStatus] = useState<'LIVE' | 'SYNCING' | 'OFFLINE' | 'PREVIEW'>(
    previewKey ? 'PREVIEW' : typeof navigator !== 'undefined' && navigator.onLine ? 'LIVE' : 'OFFLINE'
  );
  const [lastBgSyncAt, setLastBgSyncAt] = useState<string | null>(null);
  const lastRouteFingerprintRef = useRef<string>('');
  const bgSyncInFlightRef = useRef<boolean>(false);
  const [route, setRoute] = useState<DriverRouteHeader | null>(null);
  const [stops, setStops] = useState<DriverStopItem[]>([]);
  const [novedades, setNovedades] = useState<DriverNovedadItem[]>([]);
  const [driverTab, setDriverTab] = useState<'RUTA' | 'INCIDENCIAS' | 'MI_UNIDAD' | 'EMERGENCIA'>('RUTA');
  const [hubTab, setHubTab] = useState<'RUTA' | 'INCIDENCIAS' | 'MI_UNIDAD' | 'EMERGENCIA'>('RUTA');
  const [driverPartsSession, setDriverPartsSession] = useState<EnrFlotaRepuesto[]>([]);
  const [partModal, setPartModal] = useState<{
    categoria: PartCategory;
    repuesto: string;
    kmActual: string;
    costoUsd: string;
    proveedorTaller: string;
    cambioReciente: boolean;
    observacionCambioReciente: string;
    notas: string;
  } | null>(null);
  const [savingPart, setSavingPart] = useState(false);
  const [driverPos, setDriverPos] = useState<{ lat: number; lng: number; acc: number } | null>(
    null
  );
  const [locating, setLocating] = useState(false);
  const [checkingStopId, setCheckingStopId] = useState<number | null>(null);
  const [toast, setToast] = useState<{ text: string; type: 'success' | 'error' } | null>(null);

  // Novedad (Incident/Remark) modal state (with up to 3 lightweight cloud photos)
  const [novedadModal, setNovedadModal] = useState<{
    stop: DriverStopItem | null;
    tipo: NovedadTipo;
    descripcion: string;
    includeGps: boolean;
    photos: CompressedIncidentPhoto[];
  } | null>(null);
  const [compressingNovedadPhotos, setCompressingNovedadPhotos] = useState(false);
  const [savingNovedad, setSavingNovedad] = useState(false);
  const novedadCameraInputRef = useRef<HTMLInputElement | null>(null);
  const novedadGalleryInputRef = useRef<HTMLInputElement | null>(null);

  // Start-of-route & Round-trip Fuel / Odometer Telemetry (synced directly to Flota -> Gastos Operativos!)
  const [startKmInput, setStartKmInput] = useState('');
  const [startLitersInput, setStartLitersInput] = useState('');
  const [startFuelType, setStartFuelType] = useState<'GASOIL' | 'GASOLINA'>('GASOIL');
  const [startTrayectoInput, setStartTrayectoInput] = useState('');
  const [fuelReturnModal, setFuelReturnModal] = useState<{
    momento: 'RECARGA_RUTA' | 'REGRESO';
    kmOdometro: string;
    litros: string;
    costoUsd: string;
    estacion: string;
    notas: string;
  } | null>(null);
  const [savingFuelReturn, setSavingFuelReturn] = useState(false);

  // Mobile Tire Photo AI Inspection (Hologram Position -> Camera -> Gemini Vision -> Flota)
  const [driverTiresSession, setDriverTiresSession] = useState<EnrFlotaCaucho[]>([]);
  const [tireModalOpen, setTireModalOpen] = useState(false);
  const [tirePos, setTirePos] = useState<TirePosition>('DELANTERO_IZQ');
  const [tireThumb, setTireThumb] = useState<string | null>(null);
  const [tireEstado, setTireEstado] = useState<Exclude<TireStatus, 'REEMPLAZADO'>>('OPTIMO');
  const [tireMm, setTireMm] = useState<string>('');
  const [tireVidaPct, setTireVidaPct] = useState<string>('');
  const [tireNotes, setTireNotes] = useState<string>('');
  const [tireAiResult, setTireAiResult] = useState<TireAiAnalysisResult | null>(null);
  const [analyzingMobileTire, setAnalyzingMobileTire] = useState(false);
  const [savingMobileTire, setSavingMobileTire] = useState(false);

  const [gpsConfirmModal, setGpsConfirmModal] = useState<{
    stop: DriverStopItem;
    lat: number;
    lng: number;
    acc: number;
    distMeters: number | null;
  } | null>(null);

  const mapElRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerRef = useRef<L.LayerGroup | null>(null);
  const stopMarkersRef = useRef<Map<number, L.Marker>>(new Map());

  // iOS Safari vs Android Standalone PWA detection
  const isIosDevice = useMemo(() => {
    if (typeof navigator === 'undefined') return false;
    return (
      /iPad|iPhone|iPod/i.test(navigator.userAgent) ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
    );
  }, []);
  const isStandalonePwa = useMemo(() => {
    if (typeof window === 'undefined') return false;
    const nav = navigator as Navigator & { standalone?: boolean };
    return (
      Boolean(nav.standalone) ||
      window.matchMedia?.('(display-mode: standalone)').matches === true
    );
  }, []);
  const [iosGuideDismissed, setIosGuideDismissed] = useState<boolean>(() => {
    try {
      return localStorage.getItem('codi_ios_install_dismissed') === '1';
    } catch {
      return false;
    }
  });

  const showToast = useCallback((text: string, type: 'success' | 'error' = 'success') => {
    setToast({ text, type });
    setTimeout(() => setToast(null), 5000);
  }, []);

  // PWA Install Prompt listener (Android Chrome) + Persistent Offline Storage request (iOS & Android)
  useEffect(() => {
    const onInstallPrompt = (e: Event) => {
      e.preventDefault();
      setInstallEvent(e as BeforeInstallPromptEvent);
    };
    window.addEventListener('beforeinstallprompt', onInstallPrompt);
    if (navigator.storage && typeof navigator.storage.persist === 'function') {
      void navigator.storage.persist().catch(() => {});
    }
    return () => window.removeEventListener('beforeinstallprompt', onInstallPrompt);
  }, []);

  // Phase 2 Sync: flush offline queue to Supabase whenever internet returns
  const flushOfflineQueue = useCallback(
    async (silentIfEmpty = true) => {
      const currentQueue = readOfflineQueue();
      if (currentQueue.length === 0) {
        if (!silentIfEmpty) showToast('No hay registros pendientes por sincronizar.');
        return;
      }
      if (!navigator.onLine) {
        if (!silentIfEmpty) {
          showToast('Aún sin señal de internet. Los datos siguen seguros en tu teléfono.', 'error');
        }
        return;
      }

      setSyncingQueue(true);
      const remaining: OfflineCheckinTask[] = [];
      let syncedCount = 0;

      for (const task of currentQueue) {
        try {
          if (task.kind === 'ACCEPT_ROUTE') {
            const { data, error: rpcErr } = await supabase.rpc('enr_driver_accept_route', {
              p_token: task.token,
              p_lat: task.lat,
              p_lng: task.lng,
            });
            if (rpcErr) throw rpcErr;
            const res = data as { ok?: boolean };
            if (!res?.ok) throw new Error('RPC rechazó la aceptación de ruta');
            syncedCount++;
          } else if (task.kind === 'NOVEDAD') {
            let uploadedUrls: string[] = [];
            if (task.novedadFotos && task.novedadFotos.length > 0) {
              const up = await uploadIncidentPhotosToCloud(task.novedadFotos, task.token);
              uploadedUrls = up.urls;
            }
            const basePayload = {
              p_token: task.token,
              p_tipo_novedad: task.tipoNovedad || 'OTRA',
              p_descripcion: task.descripcion || '',
              p_pedido_id: task.pedido_id > 0 ? task.pedido_id : null,
              p_cliente: task.cliente || '',
              p_lat: task.lat,
              p_lng: task.lng,
              p_registrado_offline: true,
            };
            let rpcRes = await supabase.rpc('enr_driver_report_novedad', {
              ...basePayload,
              p_foto_urls: uploadedUrls,
            });
            if (
              rpcRes.error &&
              (rpcRes.error.code === 'PGRST202' ||
                String(rpcRes.error.message || '').includes('p_foto_urls'))
            ) {
              rpcRes = await supabase.rpc('enr_driver_report_novedad', basePayload);
            }
            if (rpcRes.error) throw rpcRes.error;
            const res = rpcRes.data as { ok?: boolean };
            if (!res?.ok) throw new Error('RPC rechazó la novedad');
            syncedCount++;
          } else if (task.kind === 'TRIP_START') {
            const { data, error: rpcErr } = await supabase.rpc('enr_driver_log_trip_start', {
              p_token: task.token,
              p_km_salida: task.kmOdometro ?? null,
              p_litros_salida: task.litros ?? null,
              p_tipo_combustible: task.tipoCombustible || 'GASOIL',
              p_trayecto: task.trayecto || '',
              p_notas: task.descripcion || '',
            });
            if (rpcErr) throw rpcErr;
            const res = data as { ok?: boolean };
            if (!res?.ok) throw new Error('RPC rechazó el inicio de combustible/km');
            syncedCount++;
          } else if (task.kind === 'TRIP_FUEL_RETURN') {
            const { data, error: rpcErr } = await supabase.rpc(
              'enr_driver_log_trip_fuel_or_return',
              {
                p_token: task.token,
                p_momento: task.momento || 'REGRESO',
                p_km_odometro: task.kmOdometro ?? null,
                p_litros: task.litros ?? 0,
                p_costo_usd: task.costoUsd ?? 0,
                p_estacion: task.estacion || '',
                p_notas: task.descripcion || '',
              }
            );
            if (rpcErr) throw rpcErr;
            const res = data as { ok?: boolean };
            if (!res?.ok) throw new Error('RPC rechazó el registro de recarga/regreso');
            syncedCount++;
          } else if (task.kind === 'TIRE_INSPECTION') {
            const { data, error: rpcErr } = await supabase.rpc(
              'enr_driver_report_tire_inspection',
              {
                p_token: task.token,
                p_posicion: task.tirePosicion || 'DELANTERO_IZQ',
                p_profundidad_mm: task.tireMm ?? null,
                p_vida_restante_pct: task.tireVidaPct ?? null,
                p_estado: task.tireEstado || 'OPTIMO',
                p_patron_desgaste: task.tirePatron || '',
                p_riesgo_foranea: task.tireRiesgo || '',
                p_diagnostico_ia: task.tireDiagnostico || '',
                p_foto_thumb: task.tireThumb ?? null,
                p_notas: task.descripcion || '',
              }
            );
            if (rpcErr) throw rpcErr;
            const res = data as { ok?: boolean };
            if (!res?.ok) throw new Error('RPC rechazó la inspección de caucho');
            syncedCount++;
          } else if (task.kind === 'PART_REPORT') {
            const { data, error: rpcErr } = await supabase.rpc('enr_driver_report_part', {
              p_token: task.token,
              p_categoria: task.partCategoria || 'OTRO',
              p_repuesto: task.partRepuesto || 'Repuesto',
              p_km_actual: task.kmOdometro ?? null,
              p_costo_usd: task.costoUsd ?? 0,
              p_proveedor_taller: task.estacion || '',
              p_cambio_reciente: Boolean(task.partCambioReciente),
              p_observacion_cambio_reciente: task.partObsReciente || '',
              p_notas: task.descripcion || '',
            });
            if (rpcErr) {
              if (rpcErr.message.includes('enr_driver_report_part')) {
                syncedCount++;
                continue;
              }
              throw rpcErr;
            }
            const res = data as { ok?: boolean };
            if (!res?.ok) throw new Error('RPC rechazó el reporte de repuesto');
            syncedCount++;
          } else if (task.kind === 'PANIC_SOS') {
            const { data, error: rpcErr } = await supabase.rpc('enr_driver_trigger_sos', {
              p_session_token: task.token,
              p_motivo: task.sosMotivo || 'VARADO_MECANICO',
              p_insumos_requeridos: task.sosInsumos || '',
              p_detalle: task.descripcion || '',
              p_lat: task.lat,
              p_lng: task.lng,
              p_precision_m: task.sosPrecisionM ?? null,
              p_gps_fuente: task.sosGpsFuente || 'ULTIMA_UBICACION',
              p_placa: task.sosPlaca ?? null,
              p_ruta_id: task.sosRutaId ?? null,
              p_zona_codigo: task.sosZonaCodigo || '',
              p_trayecto_label: task.trayecto || '',
              p_captured_at: task.capturedAt,
            });
            if (rpcErr) {
              if (rpcErr.message.includes('enr_driver_trigger_sos')) {
                syncedCount++;
                continue;
              }
              throw rpcErr;
            }
            const res = data as { ok?: boolean; alert_id?: number };
            if (!res?.ok) throw new Error('RPC rechazó la alerta SOS');
            if (task.sosLocalAlertId) {
              const localAlerts = readLocalSosAlerts().map((a) =>
                a.id === task.sosLocalAlertId
                  ? { ...a, id: res.alert_id || a.id, pendingSync: false }
                  : a
              );
              writeLocalSosAlerts(localAlerts);
            }
            syncedCount++;
          } else {
            const { data, error: rpcErr } = await supabase.rpc('enr_driver_checkin_gps', {
              p_token: task.token,
              p_pedido_id: task.pedido_id,
              p_lat: task.lat,
              p_lng: task.lng,
              p_update_master: task.updateMaster,
              p_mark_delivered: task.markDelivered,
            });
            if (rpcErr) throw rpcErr;
            const res = data as { ok?: boolean };
            if (!res?.ok) throw new Error('RPC rechazó el check-in');
            syncedCount++;
          }
        } catch {
          remaining.push(task);
        }
      }

      writeOfflineQueue(remaining);
      setOfflineQueue(remaining);
      setSyncingQueue(false);

      if (syncedCount > 0) {
        setStops((prev) =>
          prev.map((s) =>
            remaining.some((q) => q.kind !== 'NOVEDAD' && q.pedido_id === s.pedido_id)
              ? s
              : { ...s, pendingSync: false }
          )
        );
        setNovedades((prev) =>
          prev.map((n) =>
            remaining.some((q) => q.kind === 'NOVEDAD' && q.id === String(n.id))
              ? n
              : { ...n, pendingSync: false }
          )
        );
        showToast(
          `Sincronización Fase 2 completada: ${syncedCount} registro(s) enviados a Codizulca.`
        );
      } else if (!silentIfEmpty) {
        showToast('No se pudo conectar todavía con el servidor. Reintenta con mejor señal.', 'error');
      }
    },
    [showToast]
  );

  const handleEnqueueOfflineSos = useCallback((payload: DriverSosEnqueuePayload) => {
    const task: OfflineCheckinTask = {
      id: `SOS-${Date.now()}`,
      kind: 'PANIC_SOS',
      token: payload.sessionToken,
      pedido_id: 0,
      cliente: 'ALERTA SOS',
      lat: payload.lat,
      lng: payload.lng,
      updateMaster: false,
      markDelivered: false,
      descripcion: payload.detalle,
      trayecto: payload.trayectoLabel,
      sosMotivo: payload.motivo,
      sosInsumos: payload.insumosRequeridos,
      sosPrecisionM: payload.precisionM,
      sosGpsFuente: payload.gpsFuente,
      sosPlaca: payload.placa,
      sosRutaId: payload.rutaId,
      sosZonaCodigo: payload.zonaCodigo,
      sosLocalAlertId: payload.localAlertId,
      capturedAt: payload.capturedAt,
    };
    const nextQueue = [...readOfflineQueue(), task];
    writeOfflineQueue(nextQueue);
    setOfflineQueue(nextQueue);
  }, []);

  // Online / Offline listeners + auto-sync when connectivity returns
  useEffect(() => {
    const onOnline = () => {
      setIsOnline(true);
      showToast('Señal recuperada. Sincronizando registros guardados...');
      void flushOfflineQueue(true);
    };
    const onOffline = () => {
      setIsOnline(false);
      showToast('Sin cobertura: trabajando en modo OFFLINE. Todo se guarda en el teléfono.');
    };
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [flushOfflineQueue, showToast]);

  // Driver login handler (usuario = nombre01 + contraseña general, OR Admin/Supervisor Supabase Auth)
  const handleDriverLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginError(null);
    const rawUser = loginUser.trim();
    const rawPass = loginPass.trim();
    if (!rawUser || !rawPass) {
      setLoginError('Ingresa tu usuario y contraseña para continuar.');
      return;
    }
    setLoggingIn(true);
    try {
      const lowerUser = rawUser.toLowerCase();
      const adminAliasMap: Record<string, string> = {
        master_pagos: 'pagos.codizulca@gmail.com',
        master_logistica: 'logistica@codizulca.com',
        admin: 'pagos.codizulca@gmail.com',
      };
      const resolvedAdminEmail = lowerUser.includes('@')
        ? lowerUser
        : adminAliasMap[lowerUser] || null;

      if (resolvedAdminEmail) {
        const { data: authData, error: authErr } = await supabase.auth.signInWithPassword({
          email: resolvedAdminEmail,
          password: rawPass,
        });
        if (authErr || !authData.user) {
          throw new Error('Correo o contraseña de administrador incorrectos.');
        }

        const { data: profData, error: profErr } = await supabase
          .from('enr_usuarios')
          .select('id, username, nombre, email, rol, activo')
          .or(`auth_user_id.eq.${authData.user.id},email.eq.${resolvedAdminEmail}`)
          .limit(1)
          .maybeSingle();

        if (profErr || !profData || !profData.activo) {
          await supabase.auth.signOut().catch(() => {});
          throw new Error('Tu cuenta corporativa no está activa en Enrutador Codizulca.');
        }

        const allowedAdminRoles = ['MASTER', 'SUPERVISOR_FLOTA', 'COORDINADOR_RUTAS'];
        if (!allowedAdminRoles.includes(String(profData.rol || ''))) {
          await supabase.auth.signOut().catch(() => {});
          throw new Error('Tu rol corporativo no tiene acceso al portal operativo de choferes.');
        }

        const { data: fleetRoutes } = await supabase
          .from('enr_rutas')
          .select(
            'id, driver_token, codigo_registro, codigo_sim, fecha_despacho, zona_codigo, camion_placa, chofer_id, chofer, coordinador, perfil_termico, total_pedidos, total_clientes, total_cajas, peso_total_kg, estado, aceptada_chofer, aceptada_at'
          )
          .in('estado', ['CONFIRMADA', 'EN_RUTA'])
          .not('driver_token', 'is', null)
          .order('created_at', { ascending: false })
          .limit(50);

        const nextSession: DriverSessionData = {
          session_token: 'ADMIN_AUTH',
          isAdminMaster: true,
          driver: {
            id: 0,
            codigo: String(profData.rol || 'MASTER'),
            nombre: String(profData.nombre || 'Master Codizulca'),
            usuario: String(profData.email || resolvedAdminEmail),
            placa_habitual: '09DIAE',
            telefono: '',
          },
        };
        writeDriverSession(nextSession);
        setDriverSession(nextSession);
        setLoginPass('');
        const routesList = (fleetRoutes || []) as DriverRouteHeader[];
        setActiveRoutes(routesList);
        localStorage.setItem(ACTIVE_ROUTES_CACHE_KEY, JSON.stringify(routesList));
        showToast(`Acceso Administrador (${profData.rol}) habilitado en App Choferes.`);
        return;
      }

      const { data, error: rpcErr } = await supabase.rpc('enr_driver_login', {
        p_usuario: rawUser,
        p_password: rawPass,
      });
      if (rpcErr) {
        if (rpcErr.message.includes('enr_driver_login')) {
          throw new Error(
            'El módulo de inicio de sesión requiere ejecutar la Migración 004 (004_enr_choferes_y_aceptacion.sql) en Supabase SQL Editor.'
          );
        }
        throw new Error(rpcErr.message);
      }
      const res = data as {
        ok?: boolean;
        error?: string;
        session_token?: string;
        driver?: DriverSessionData['driver'];
        routes?: DriverRouteHeader[];
      };
      if (!res?.ok || !res.session_token || !res.driver) {
        throw new Error(res?.error || 'Usuario o contraseña incorrectos.');
      }

      const nextSession: DriverSessionData = {
        session_token: res.session_token,
        driver: res.driver,
      };
      writeDriverSession(nextSession);
      setDriverSession(nextSession);
      setLoginPass('');

      const myRoutes = res.routes || [];
      setActiveRoutes(myRoutes);
      localStorage.setItem(ACTIVE_ROUTES_CACHE_KEY, JSON.stringify(myRoutes));

      // Auto-open the route of the day if the driver has exactly 1 active assigned route!
      if (myRoutes.length === 1 && myRoutes[0].driver_token) {
        autoOpenedOnceRef.current = true;
        setSelectedToken(myRoutes[0].driver_token);
      } else {
        showToast(`Bienvenido ${res.driver.nombre}.`);
      }
    } catch (err) {
      setLoginError(err instanceof Error ? err.message : 'No se pudo iniciar sesión.');
    } finally {
      setLoggingIn(false);
    }
  };

  const handleDriverLogout = async () => {
    if (driverSession?.isAdminMaster) {
      try {
        await supabase.auth.signOut();
      } catch {
        // ignore network error on logout
      }
    } else if (driverSession?.session_token && navigator.onLine) {
      try {
        await supabase.rpc('enr_driver_logout', {
          p_session_token: driverSession.session_token,
        });
      } catch {
        // ignore network error on logout
      }
    }
    writeDriverSession(null);
    localStorage.removeItem(ACTIVE_ROUTES_CACHE_KEY);
    localStorage.removeItem(LAST_TOKEN_KEY);
    setDriverSession(null);
    setActiveRoutes([]);
    setSelectedToken(null);
    setRoute(null);
    setStops([]);
    autoOpenedOnceRef.current = false;
  };

  // Load ONLY the logged-in driver's assigned routes (?chofer=app) — or all active routes for MASTER admin
  const loadActiveRoutesHub = useCallback(async () => {
    if (!driverSession?.session_token) return;
    setLoadingHub(true);
    setHubError(null);
    try {
      if (driverSession.isAdminMaster) {
        const { data: sessData } = await supabase.auth.getSession();
        if (!sessData.session) {
          writeDriverSession(null);
          setDriverSession(null);
          setLoginError('Tu sesión de administrador expiró. Inicia sesión nuevamente.');
          return;
        }
        const { data: fleetRoutes, error: routesErr } = await supabase
          .from('enr_rutas')
          .select(
            'id, driver_token, codigo_registro, codigo_sim, fecha_despacho, zona_codigo, camion_placa, chofer_id, chofer, coordinador, perfil_termico, total_pedidos, total_clientes, total_cajas, peso_total_kg, estado, aceptada_chofer, aceptada_at'
          )
          .in('estado', ['CONFIRMADA', 'EN_RUTA'])
          .not('driver_token', 'is', null)
          .order('created_at', { ascending: false })
          .limit(50);
        if (routesErr) throw routesErr;
        const list = (fleetRoutes || []) as DriverRouteHeader[];
        setActiveRoutes(list);
        localStorage.setItem(ACTIVE_ROUTES_CACHE_KEY, JSON.stringify(list));
        return;
      }

      const { data, error: rpcErr } = await supabase.rpc('enr_driver_get_my_routes', {
        p_session_token: driverSession.session_token,
      });
      if (rpcErr) {
        if (rpcErr.message.includes('enr_driver_get_my_routes')) {
          throw new Error(
            'Ejecuta la Migración 004 (004_enr_choferes_y_aceptacion.sql) en Supabase SQL Editor para activar el acceso por usuario.'
          );
        }
        throw new Error(rpcErr.message);
      }
      const payload = data as {
        ok?: boolean;
        expired?: boolean;
        error?: string;
        driver?: DriverSessionData['driver'];
        routes?: DriverRouteHeader[];
      };
      if (!payload?.ok) {
        if (payload?.expired) {
          writeDriverSession(null);
          setDriverSession(null);
          setLoginError(payload.error || 'Tu sesión expiró. Inicia sesión nuevamente.');
          return;
        }
        throw new Error(payload?.error || 'No se pudieron consultar tus rutas.');
      }

      if (payload.driver) {
        const refreshed: DriverSessionData = {
          session_token: driverSession.session_token,
          driver: payload.driver,
        };
        writeDriverSession(refreshed);
        setDriverSession(refreshed);
      }

      const list = payload.routes || [];
      setActiveRoutes(list);
      localStorage.setItem(ACTIVE_ROUTES_CACHE_KEY, JSON.stringify(list));

      // Auto-load route of the day on initial app open when exactly 1 route is assigned
      if (!autoOpenedOnceRef.current && list.length === 1 && list[0].driver_token) {
        autoOpenedOnceRef.current = true;
        setSelectedToken(list[0].driver_token);
      }
    } catch (err) {
      const cachedRaw = localStorage.getItem(ACTIVE_ROUTES_CACHE_KEY);
      if (cachedRaw) {
        setActiveRoutes(JSON.parse(cachedRaw) as DriverRouteHeader[]);
        setHubError('Sin internet: mostrando tu ruta descargada anteriormente en este teléfono.');
      } else {
        setHubError(
          err instanceof Error ? err.message : 'No se pudo cargar tus rutas asignadas.'
        );
      }
    } finally {
      setLoadingHub(false);
    }
  }, [driverSession?.isAdminMaster, driverSession?.session_token]);

  useEffect(() => {
    if (isUniversalHub && driverSession && !selectedToken) {
      void loadActiveRoutesHub();
    }
  }, [driverSession, isUniversalHub, loadActiveRoutesHub, selectedToken]);

  // Load specific route (with full offline cache fallback!)
  const loadRoute = useCallback(
    async (targetToken: string | null) => {
      if (!targetToken && !previewKey) return;
      setLoading(true);
      setError(null);
      setUsingOfflineCache(false);

      try {
        if (targetToken) {
          try {
            const { data, error: rpcErr } = await supabase.rpc('enr_driver_get_route', {
              p_token: targetToken,
            });
            if (rpcErr) throw new Error(rpcErr.message);
            const payload = data as {
              ok: boolean;
              error?: string;
              route?: DriverRouteHeader;
              stops?: DriverStopItem[];
              novedades?: DriverNovedadItem[];
            };
            if (!payload?.ok || !payload.route) {
              throw new Error(payload?.error || 'Ruta no encontrada o anulada.');
            }

            // Overlay any un-synced offline actions from localStorage so driver never loses progress
            const queued = readOfflineQueue().filter((q) => q.token === targetToken);
            const pendingAccept = queued.find((q) => q.kind === 'ACCEPT_ROUTE');
            const effectiveRoute: DriverRouteHeader = pendingAccept
              ? {
                  ...payload.route,
                  aceptada_chofer: true,
                  aceptada_at: payload.route.aceptada_at || pendingAccept.capturedAt,
                  estado: payload.route.estado === 'CONFIRMADA' ? 'EN_RUTA' : payload.route.estado,
                }
              : payload.route;

            const mergedStops: DriverStopItem[] = (payload.stops || []).map((st) => {
              const pending = queued.find(
                (q) =>
                  q.kind !== 'ACCEPT_ROUTE' && q.kind !== 'NOVEDAD' && q.pedido_id === st.pedido_id
              );
              if (!pending) return st;
              return {
                ...st,
                estado: pending.markDelivered ? 'ENTREGADO' : st.estado,
                gps_lat_llegada: pending.lat ?? st.gps_lat_llegada,
                gps_lng_llegada: pending.lng ?? st.gps_lng_llegada,
                gps_estado: (pending.updateMaster
                  ? 'ACTUALIZADO'
                  : 'VALIDADO') as DriverStopItem['gps_estado'],
                gps_verificado_chofer: pending.lat !== null ? true : st.gps_verificado_chofer,
                pendingSync: true,
              };
            });

            const pendingNovedades: DriverNovedadItem[] = queued
              .filter((q) => q.kind === 'NOVEDAD')
              .map((q) => ({
                id: q.id,
                pedido_id: q.pedido_id > 0 ? q.pedido_id : null,
                cliente: q.cliente,
                tipo_novedad: q.tipoNovedad || 'OTRA',
                descripcion: q.descripcion || '',
                registrado_offline: true,
                foto_urls: q.novedadFotos || [],
                created_at: q.capturedAt,
                pendingSync: true,
              }));
            const mergedNovedades = [...pendingNovedades, ...(payload.novedades || [])];

            setRoute(effectiveRoute);
            setStops(mergedStops);
            setNovedades(mergedNovedades);
            lastRouteFingerprintRef.current = buildRouteFingerprint(
              effectiveRoute,
              mergedStops,
              mergedNovedades
            );
            setLastBgSyncAt(
              new Date().toLocaleTimeString('es-VE', { hour: '2-digit', minute: '2-digit' })
            );
            setBgSyncStatus('LIVE');
            cacheRouteLocally(targetToken, effectiveRoute, mergedStops, mergedNovedades);
          } catch (netErr) {
            // Try offline localStorage cache!
            const cached = readCachedRoute(targetToken);
            if (cached) {
              setRoute(cached.route);
              setStops(cached.stops);
              setNovedades(cached.novedades || []);
              setUsingOfflineCache(true);
            } else {
              throw netErr;
            }
          }
        } else if (previewKey === 'DEMO' || demoMode) {
          const demo = buildDemoDriverPayload(
            driverSession?.driver.nombre,
            driverSession?.driver.placa_habitual
          );
          setRoute(demo.route);
          setStops(demo.stops);
          setNovedades(demo.novedades);
          setDriverTiresSession(demo.tires);
          setDriverPartsSession(demo.parts);
          setBgSyncStatus('PREVIEW');
        } else if (previewKey) {
          const raw = localStorage.getItem(`codi_driver_preview_${previewKey}`);
          if (!raw) {
            throw new Error(
              'Esta vista previa expiró. Confirma la ruta en el Simulador para obtener el enlace permanente.'
            );
          }
          const parsed = JSON.parse(raw) as DriverPreviewPayload;
          setRoute(parsed.route);
          setStops(parsed.stops);
          setNovedades(parsed.novedades || []);
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'No se pudo cargar la ruta asignada.');
      } finally {
        setLoading(false);
      }
    },
    [demoMode, driverSession?.driver.nombre, driverSession?.driver.placa_habitual, previewKey]
  );

  const activateDemoRoute = useCallback(
    (initialTab: 'RUTA' | 'INCIDENCIAS' | 'MI_UNIDAD' | 'EMERGENCIA' = 'RUTA') => {
      const demo = buildDemoDriverPayload(
        driverSession?.driver.nombre,
        driverSession?.driver.placa_habitual
      );
      setSelectedToken(null);
      setDemoMode(true);
      setRoute(demo.route);
      setStops(demo.stops);
      setNovedades(demo.novedades);
      setDriverTiresSession(demo.tires);
      setDriverPartsSession(demo.parts);
      setDriverTab(initialTab);
      setBgSyncStatus('PREVIEW');
      setError(null);
      setLoading(false);
      showToast('Datos de prueba cargados en los 4 módulos (sin escribir en base de datos).');
    },
    [driverSession?.driver.nombre, driverSession?.driver.placa_habitual, showToast]
  );

  const exitDemoRoute = useCallback(() => {
    setDemoMode(false);
    setSelectedToken(null);
    setRoute(null);
    setStops([]);
    setNovedades([]);
    setDriverTiresSession([]);
    setDriverPartsSession([]);
    setHubTab('RUTA');
  }, []);

  useEffect(() => {
    if (selectedToken || previewKey) {
      void loadRoute(selectedToken);
    }
  }, [loadRoute, previewKey, selectedToken]);

  const buildRouteFingerprint = (
    r: DriverRouteHeader,
    stList: DriverStopItem[],
    novList: DriverNovedadItem[]
  ): string =>
    [
      r.estado,
      r.camion_placa || '',
      r.chofer || '',
      r.notas || '',
      r.aceptada_chofer ? '1' : '0',
      stList
        .map((s) => `${s.pedido_id}:${s.orden_lifo ?? ''}:${s.estado}:${s.gps_estado}:${s.cajas}`)
        .join(','),
      novList.length,
    ].join('|');

  // Silent bidirectional background sync (never flashes loading spinners or interrupts modals!)
  const syncRouteSilently = useCallback(
    async (targetToken: string, notifyIfChanged = true) => {
      if (!targetToken || !navigator.onLine || bgSyncInFlightRef.current) return;
      bgSyncInFlightRef.current = true;
      setBgSyncStatus('SYNCING');
      try {
        // 1) Push any queued offline driver events to HQ first
        if (readOfflineQueue().length > 0) {
          await flushOfflineQueue(true);
        }

        // 2) Pull latest authoritative sheet from HQ
        const { data, error: rpcErr } = await supabase.rpc('enr_driver_get_route', {
          p_token: targetToken,
        });
        if (rpcErr) throw rpcErr;
        const payload = data as {
          ok: boolean;
          route?: DriverRouteHeader;
          stops?: DriverStopItem[];
          novedades?: DriverNovedadItem[];
        };
        if (!payload?.ok || !payload.route) return;

        const queued = readOfflineQueue().filter((q) => q.token === targetToken);
        const pendingAccept = queued.find((q) => q.kind === 'ACCEPT_ROUTE');
        const effectiveRoute: DriverRouteHeader = pendingAccept
          ? {
              ...payload.route,
              aceptada_chofer: true,
              aceptada_at: payload.route.aceptada_at || pendingAccept.capturedAt,
              estado: payload.route.estado === 'CONFIRMADA' ? 'EN_RUTA' : payload.route.estado,
            }
          : payload.route;

        const mergedStops: DriverStopItem[] = (payload.stops || []).map((st) => {
          const pending = queued.find(
            (q) =>
              q.kind !== 'ACCEPT_ROUTE' && q.kind !== 'NOVEDAD' && q.pedido_id === st.pedido_id
          );
          if (!pending) return st;
          return {
            ...st,
            estado: pending.markDelivered ? 'ENTREGADO' : st.estado,
            gps_lat_llegada: pending.lat ?? st.gps_lat_llegada,
            gps_lng_llegada: pending.lng ?? st.gps_lng_llegada,
            gps_estado: (pending.updateMaster
              ? 'ACTUALIZADO'
              : 'VALIDADO') as DriverStopItem['gps_estado'],
            gps_verificado_chofer: pending.lat !== null ? true : st.gps_verificado_chofer,
            pendingSync: true,
          };
        });

        const pendingNovedades: DriverNovedadItem[] = queued
          .filter((q) => q.kind === 'NOVEDAD')
          .map((q) => ({
            id: q.id,
            pedido_id: q.pedido_id > 0 ? q.pedido_id : null,
            cliente: q.cliente,
            tipo_novedad: q.tipoNovedad || 'OTRA',
            descripcion: q.descripcion || '',
            registrado_offline: true,
            foto_urls: q.novedadFotos || [],
            created_at: q.capturedAt,
            pendingSync: true,
          }));
        const mergedNovedades = [...pendingNovedades, ...(payload.novedades || [])];

        const nextFp = buildRouteFingerprint(effectiveRoute, mergedStops, mergedNovedades);
        const prevFp = lastRouteFingerprintRef.current;

        setUsingOfflineCache(false);
        setLastBgSyncAt(
          new Date().toLocaleTimeString('es-VE', { hour: '2-digit', minute: '2-digit' })
        );
        setBgSyncStatus('LIVE');

        if (nextFp !== prevFp) {
          lastRouteFingerprintRef.current = nextFp;
          setRoute(effectiveRoute);
          setStops(mergedStops);
          setNovedades(mergedNovedades);
          cacheRouteLocally(targetToken, effectiveRoute, mergedStops, mergedNovedades);
          if (notifyIfChanged && prevFp) {
            showToast('Hoja de ruta sincronizada en segundo plano desde Torre de Control.');
          }
        }
      } catch {
        setBgSyncStatus(navigator.onLine ? 'LIVE' : 'OFFLINE');
      } finally {
        bgSyncInFlightRef.current = false;
      }
    },
    [flushOfflineQueue, showToast]
  );

  // Bidirectional Realtime + 20s background heartbeat + visibility/focus auto-reconcile
  useEffect(() => {
    if (!selectedToken || previewKey || demoMode) return;
    const routeDbId = route?.id;
    let debounceTimer: number | null = null;
    const scheduleSilentSync = () => {
      if (debounceTimer) window.clearTimeout(debounceTimer);
      debounceTimer = window.setTimeout(() => {
        void syncRouteSilently(selectedToken, true);
      }, 750);
    };

    const channel = supabase
      .channel(`driver-live-sync-${routeDbId || selectedToken.slice(0, 12)}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'enr_rutas',
          ...(routeDbId ? { filter: `id=eq.${routeDbId}` } : {}),
        },
        scheduleSilentSync
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'enr_pedidos',
          ...(routeDbId ? { filter: `ruta_id=eq.${routeDbId}` } : {}),
        },
        scheduleSilentSync
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'enr_ruta_novedades',
          ...(routeDbId ? { filter: `ruta_id=eq.${routeDbId}` } : {}),
        },
        scheduleSilentSync
      )
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') {
          setBgSyncStatus('LIVE');
        }
      });

    const onVisibilityOrFocus = () => {
      if (document.visibilityState === 'visible' && navigator.onLine) {
        void syncRouteSilently(selectedToken, true);
      }
    };
    const onOnlineRefresh = () => {
      setBgSyncStatus('SYNCING');
      void syncRouteSilently(selectedToken, true);
    };
    const onOfflineFlag = () => setBgSyncStatus('OFFLINE');

    window.addEventListener('focus', onVisibilityOrFocus);
    document.addEventListener('visibilitychange', onVisibilityOrFocus);
    window.addEventListener('online', onOnlineRefresh);
    window.addEventListener('offline', onOfflineFlag);

    const heartbeat = window.setInterval(() => {
      if (document.visibilityState === 'visible' && navigator.onLine) {
        void syncRouteSilently(selectedToken, true);
      }
    }, 20000);

    return () => {
      if (debounceTimer) window.clearTimeout(debounceTimer);
      window.clearInterval(heartbeat);
      window.removeEventListener('focus', onVisibilityOrFocus);
      document.removeEventListener('visibilitychange', onVisibilityOrFocus);
      window.removeEventListener('online', onOnlineRefresh);
      window.removeEventListener('offline', onOfflineFlag);
      void supabase.removeChannel(channel);
    };
  }, [previewKey, route?.id, selectedToken, syncRouteSilently]);

  // Pre-fill fuel type & corridor suggestion whenever a route loads
  useEffect(() => {
    if (!route) return;
    const defaultFuel: 'GASOIL' | 'GASOLINA' =
      route.tipo_combustible === 'GASOLINA' || route.truck_clasificacion === 'GASOLINA'
        ? 'GASOLINA'
        : 'GASOIL';
    setStartFuelType(defaultFuel);
    if (route.km_salida && route.km_salida > 0) {
      setStartKmInput(String(route.km_salida));
    } else if (route.truck_km_actual && route.truck_km_actual > 0) {
      setStartKmInput(String(route.truck_km_actual));
    }
    if (route.litros_salida && route.litros_salida > 0) {
      setStartLitersInput(String(route.litros_salida));
    }
    if (route.trayecto_label) {
      setStartTrayectoInput(route.trayecto_label);
    } else {
      const zMatch = COMMON_CORRIDORS.find((c) =>
        c.label.toUpperCase().startsWith((route.zona_codigo || '').toUpperCase())
      );
      setStartTrayectoInput(zMatch ? zMatch.label : route.zona_codigo || 'Ruta General');
    }
  }, [route?.codigo_registro]);

  const requestCurrentGps = (): Promise<{ lat: number; lng: number; acc: number }> => {
    const runAttempt = (highAccuracy: boolean, timeoutMs: number) =>
      new Promise<{ lat: number; lng: number; acc: number }>((resolve, reject) => {
        if (!navigator.geolocation) {
          reject(new Error('Tu teléfono/navegador no soporta GPS.'));
          return;
        }
        navigator.geolocation.getCurrentPosition(
          (pos) => {
            const next = {
              lat: +pos.coords.latitude.toFixed(6),
              lng: +pos.coords.longitude.toFixed(6),
              acc: Math.round(pos.coords.accuracy || 0),
            };
            setDriverPos(next);
            saveLastDriverGps({
              lat: next.lat,
              lng: next.lng,
              accuracy_m: next.acc || null,
              captured_at: new Date().toISOString(),
              source: 'GPS_VIVO',
            });
            resolve(next);
          },
          (err) => reject(err),
          {
            enableHighAccuracy: highAccuracy,
            timeout: timeoutMs,
            maximumAge: highAccuracy ? 15000 : 60000,
          }
        );
      });

    return runAttempt(true, 10000).catch((err: GeolocationPositionError | Error) => {
      if ('code' in err && err.code === 1) {
        throw new Error(
          'Permiso GPS denegado. En iPhone (Ajustes > Privacidad > Localización) o Android activa Ubicación para el navegador.'
        );
      }
      // Graceful fallback for iOS/Android indoor warehouse signal (standard accuracy)
      return runAttempt(false, 9000).catch(() => {
        throw new Error('No se obtuvo señal satelital GPS. Intenta cerca de la entrada o al aire libre.');
      });
    });
  };

  // Init Leaflet croquis map (re-initializes cleanly whenever returning to the Ruta tab)
  useEffect(() => {
    if (!mapElRef.current || mapRef.current || !route || driverTab !== 'RUTA') return;
    const map = L.map(mapElRef.current, {
      center: [ORIGIN_COORDS.lat, ORIGIN_COORDS.lng],
      zoom: 11,
      zoomControl: true,
    });
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap',
      maxZoom: 19,
    }).addTo(map);
    layerRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;

    return () => {
      map.remove();
      mapRef.current = null;
      layerRef.current = null;
    };
  }, [route, driverTab]);

  // Plot consecutive numbered markers (1, 2, 3...) + anti-overlap spiral + client-name speech bubbles ("globitos")
  useEffect(() => {
    const map = mapRef.current;
    const group = layerRef.current;
    if (!map || !group || !route || driverTab !== 'RUTA') return;

    group.clearLayers();
    stopMarkersRef.current.clear();
    const bounds: L.LatLngExpression[] = [[ORIGIN_COORDS.lat, ORIGIN_COORDS.lng]];
    const polyPts: L.LatLngExpression[] = [[ORIGIN_COORDS.lat, ORIGIN_COORDS.lng]];

    const cediIcon = L.divIcon({
      className: '',
      html: `<div style="background:#0D0F12;color:#fff;border:2px solid #C00A14;border-radius:8px;padding:2px 6px;font-weight:800;font-size:10px;white-space:nowrap;">CEDI</div>`,
      iconSize: [44, 22],
      iconAnchor: [22, 11],
    });
    L.marker([ORIGIN_COORDS.lat, ORIGIN_COORDS.lng], { icon: cediIcon, zIndexOffset: 900 })
      .bindPopup('<b>CEDI Codizulca</b><br/>Zona Industrial, Maracaibo')
      .addTo(group);

    // Pre-group identical / near-identical coordinates (~28m buckets) so NO consecutive pin
    // gets buried underneath another pin (fixes missing 3, 4, 7..11 on map!)
    const coordBuckets = new Map<string, number[]>();
    stops.forEach((st, idx) => {
      const lat = st.gps_lat_llegada ?? st.latitud;
      const lng = st.gps_lng_llegada ?? st.longitud;
      if (lat === null || lng === null) return;
      const key = `${Math.round(lat * 3600)}_${Math.round(lng * 3600)}`;
      const arr = coordBuckets.get(key) || [];
      arr.push(idx);
      coordBuckets.set(key, arr);
    });

    let firstPendingMarker: L.Marker | null = null;

    stops.forEach((st, idx) => {
      const rawLat = st.gps_lat_llegada ?? st.latitud;
      const rawLng = st.gps_lng_llegada ?? st.longitud;
      if (rawLat === null || rawLng === null) return;

      const bucketKey = `${Math.round(rawLat * 3600)}_${Math.round(rawLng * 3600)}`;
      const bucket = coordBuckets.get(bucketKey) || [idx];
      const slot = bucket.indexOf(idx);

      let lat = rawLat;
      let lng = rawLng;
      if (bucket.length > 1) {
        // Spread overlapping consecutive stops cleanly in a compact ring (~38m) so every # is visible
        const angle = (2 * Math.PI * slot) / bucket.length - Math.PI / 2;
        const radius = 0.00035 + Math.floor(slot / 8) * 0.00022;
        lat = rawLat + Math.sin(angle) * radius;
        lng = rawLng + Math.cos(angle) * radius;
      }

      const stopNum = idx + 1;
      const pt: L.LatLngExpression = [lat, lng];
      bounds.push(pt);
      polyPts.push(pt);

      const isDone = st.estado === 'ENTREGADO' || st.gps_estado !== 'PENDIENTE';
      const bg = st.pendingSync ? '#D97706' : isDone ? '#059669' : '#C00A14';
      const icon = L.divIcon({
        className: '',
        html: `<div style="background:${bg};color:#fff;width:28px;height:28px;border-radius:99px;border:2.5px solid #fff;font-weight:800;font-size:12px;display:flex;align-items:center;justify-content:center;box-shadow:0 3px 10px rgba(0,0,0,0.35);">${
          isDone ? '✓' : stopNum
        }</div>`,
        iconSize: [28, 28],
        iconAnchor: [14, 14],
      });

      const marker = L.marker(pt, {
        icon,
        zIndexOffset: isDone ? 100 + idx : 700 - idx,
      })
        .bindTooltip(`#${stopNum} · ${escapeHtml(st.cliente)}`, {
          direction: 'top',
          offset: [0, -14],
          className: 'codi-stop-tooltip',
          opacity: 0.98,
        })
        .bindPopup(
          `<div style="font-size:12px;line-height:1.45;min-width:170px;">
            <div style="font-weight:800;color:#0D0F12;">#${stopNum} · ${escapeHtml(st.cliente)}</div>
            <div style="font-size:11px;color:#4B5563;margin-top:2px;">
              Ped. <b>${escapeHtml(st.nro_pedido)}</b> · ${escapeHtml(st.ciudad)}
            </div>
            <div style="font-size:11px;color:#111827;margin-top:2px;">
              <b>${st.cajas}</b> cajas · <b>${st.peso_kg} kg</b>
            </div>
            <div style="font-weight:700;color:${bg};font-size:11px;margin-top:3px;">${
              st.pendingSync
                ? 'Guardado offline (pendiente subir)'
                : isDone
                ? '✓ Entregado'
                : `Próxima parada #${stopNum}`
            }</div>
          </div>`
        )
        .addTo(group);

      stopMarkersRef.current.set(st.pedido_id, marker);
      if (!isDone && !firstPendingMarker) {
        firstPendingMarker = marker;
      }
    });

    if (polyPts.length > 1) {
      L.polyline(polyPts, { color: '#C00A14', weight: 3.5, opacity: 0.85 }).addTo(group);
    }

    if (driverPos) {
      const dPt: L.LatLngExpression = [driverPos.lat, driverPos.lng];
      bounds.push(dPt);
      const drvIcon = L.divIcon({
        className: '',
        html: `<div style="width:18px;height:18px;border-radius:99px;background:#2563EB;border:3px solid #FFFFFF;box-shadow:0 0 0 6px rgba(37,99,235,0.28);"></div>`,
        iconSize: [18, 18],
        iconAnchor: [9, 9],
      });
      L.marker(dPt, { icon: drvIcon, zIndexOffset: 1000 })
        .bindPopup(`<b>Tu ubicación satelital</b><br/>Precisión ±${driverPos.acc} m`)
        .addTo(group);
    }

    if (bounds.length > 1) {
      map.fitBounds(L.latLngBounds(bounds), { padding: [36, 36], maxZoom: 15, animate: false });
    }

    // Automatically open the speech bubble ("globito") on stop #1 (or next pending stop)
    if (firstPendingMarker) {
      const targetMarker: L.Marker = firstPendingMarker;
      setTimeout(() => {
        try {
          targetMarker.openPopup();
        } catch {
          // ignore if map unmounted
        }
      }, 120);
    }
  }, [route, stops, driverPos, driverTab]);

  const focusStopOnMap = (stop: DriverStopItem) => {
    const marker = stopMarkersRef.current.get(stop.pedido_id);
    const map = mapRef.current;
    if (!marker || !map) return;
    const pos = marker.getLatLng();
    map.setView(pos, Math.max(map.getZoom(), 15), { animate: true });
    marker.openPopup();
    mapElRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  const queueOfflineCheckin = (
    stop: DriverStopItem,
    lat: number | null,
    lng: number | null,
    updateMaster: boolean
  ) => {
    if (!selectedToken || !route) return;
    const task: OfflineCheckinTask = {
      id: `${selectedToken}-${stop.pedido_id}`,
      token: selectedToken,
      pedido_id: stop.pedido_id,
      cliente: stop.cliente,
      lat,
      lng,
      updateMaster,
      markDelivered: true,
      capturedAt: new Date().toISOString(),
    };
    const nextQueue = [
      ...readOfflineQueue().filter((q) => q.id !== task.id),
      task,
    ];
    writeOfflineQueue(nextQueue);
    setOfflineQueue(nextQueue);

    const updatedStops = stops.map((s) =>
      s.pedido_id === stop.pedido_id
        ? {
            ...s,
            estado: 'ENTREGADO',
            gps_estado: (updateMaster && lat !== null
              ? 'ACTUALIZADO'
              : lat !== null
              ? 'VALIDADO'
              : 'OMITIDO_YA_VERIFICADO') as DriverStopItem['gps_estado'],
            gps_verificado_chofer: lat !== null ? true : s.gps_verificado_chofer,
            gps_lat_llegada: lat ?? s.gps_lat_llegada,
            gps_lng_llegada: lng ?? s.gps_lng_llegada,
            latitud: updateMaster && lat !== null ? lat : s.latitud,
            longitud: updateMaster && lng !== null ? lng : s.longitud,
            gps_source: updateMaster && lat !== null ? ('CLIENT_GPS' as const) : s.gps_source,
            pendingSync: true,
          }
        : s
    );
    setStops(updatedStops);
    cacheRouteLocally(selectedToken, route, updatedStops);
    showToast(
      `Guardado OFFLINE en el teléfono (${stop.cliente}). Se subirá automáticamente al tener señal.`
    );
  };

  const executeCheckin = async (
    stop: DriverStopItem,
    lat: number | null,
    lng: number | null,
    updateMaster: boolean
  ) => {
    setCheckingStopId(stop.pedido_id);
    try {
      if (selectedToken) {
        if (!navigator.onLine) {
          queueOfflineCheckin(stop, lat, lng, updateMaster);
          setGpsConfirmModal(null);
          return;
        }

        try {
          const { data, error: rpcErr } = await supabase.rpc('enr_driver_checkin_gps', {
            p_token: selectedToken,
            p_pedido_id: stop.pedido_id,
            p_lat: lat,
            p_lng: lng,
            p_update_master: updateMaster,
            p_mark_delivered: true,
          });
          if (rpcErr) throw new Error(rpcErr.message);
          const res = data as {
            ok: boolean;
            error?: string;
            gps_estado?: DriverStopItem['gps_estado'];
            distance_m?: number | null;
            client_updated?: boolean;
            already_verified?: boolean;
          };
          if (!res?.ok) throw new Error(res?.error || 'Error guardando check-in.');

          const updatedStops = stops.map((s) =>
            s.pedido_id === stop.pedido_id
              ? {
                  ...s,
                  estado: 'ENTREGADO',
                  gps_estado: res.gps_estado || 'VALIDADO',
                  gps_verificado_chofer: lat !== null ? true : s.gps_verificado_chofer,
                  gps_lat_llegada: lat ?? s.gps_lat_llegada,
                  gps_lng_llegada: lng ?? s.gps_lng_llegada,
                  gps_distancia_m: res.distance_m ?? s.gps_distancia_m,
                  latitud: res.client_updated && lat !== null ? lat : s.latitud,
                  longitud: res.client_updated && lng !== null ? lng : s.longitud,
                  gps_source: res.client_updated ? ('CLIENT_GPS' as const) : s.gps_source,
                  pendingSync: false,
                }
              : s
          );
          setStops(updatedStops);
          if (route) cacheRouteLocally(selectedToken, route, updatedStops);

          showToast(
            res.already_verified
              ? `Entrega confirmada (${stop.cliente}). GPS ya estaba verificado — sin recargar la BD.`
              : res.client_updated
              ? `Entrega confirmada y GPS de ${stop.cliente} guardado (ya no se pedirá en futuras visitas).`
              : `Entrega confirmada y GPS validado en sitio (marcado como verificado).`
          );
        } catch {
          // Network dropped mid-request -> seamlessly fall back to offline queue!
          queueOfflineCheckin(stop, lat, lng, updateMaster);
        }
      } else {
        // Preview mode local simulation
        setStops((prev) =>
          prev.map((s) =>
            s.pedido_id === stop.pedido_id
              ? {
                  ...s,
                  estado: 'ENTREGADO',
                  gps_estado: lat !== null ? (updateMaster ? 'ACTUALIZADO' : 'VALIDADO') : 'OMITIDO_YA_VERIFICADO',
                  gps_verificado_chofer: true,
                  gps_lat_llegada: lat ?? s.gps_lat_llegada,
                  gps_lng_llegada: lng ?? s.gps_lng_llegada,
                }
              : s
          )
        );
        showToast('Vista previa: entrega marcada localmente.');
      }
      setGpsConfirmModal(null);
    } finally {
      setCheckingStopId(null);
    }
  };

  // Accept assigned route & sync initial odometer + fuel directly to Flota -> Gastos Operativos
  const handleAcceptRoute = async () => {
    if (!route) return;
    setAcceptingRoute(true);
    const nowIso = new Date().toISOString();
    const parsedKm = startKmInput.trim() ? Math.max(0, Math.round(Number(startKmInput))) : null;
    const parsedLiters = startLitersInput.trim()
      ? Math.max(0, +Number(startLitersInput).toFixed(2))
      : null;
    const trayectoClean = startTrayectoInput.trim() || route.zona_codigo || 'Ruta General';

    // Best-effort quick start GPS (never blocks acceptance if indoors/denied)
    let startLat: number | null = null;
    let startLng: number | null = null;
    try {
      const pos = await Promise.race([
        requestCurrentGps(),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 3500)),
      ]);
      if (pos) {
        startLat = pos.lat;
        startLng = pos.lng;
      }
    } catch {
      // ignore GPS error on route acceptance
    }

    const applyLocalAcceptance = (queuedOffline: boolean) => {
      const updatedRoute: DriverRouteHeader = {
        ...route,
        aceptada_chofer: true,
        aceptada_at: nowIso,
        estado: route.estado === 'CONFIRMADA' ? 'EN_RUTA' : route.estado,
        km_salida: parsedKm ?? route.km_salida ?? null,
        litros_salida: parsedLiters ?? route.litros_salida ?? null,
        tipo_combustible: startFuelType,
        trayecto_label: trayectoClean,
      };
      setRoute(updatedRoute);
      if (selectedToken) {
        cacheRouteLocally(selectedToken, updatedRoute, stops, novedades);
      }
      setActiveRoutes((prev) =>
        prev.map((r) =>
          r.driver_token === selectedToken
            ? { ...r, aceptada_chofer: true, aceptada_at: nowIso, estado: 'EN_RUTA' }
            : r
        )
      );

      // Mirror to local Flota bridge when running locally / preview (skip in Demo mode to keep HQ clean)
      if (
        !isDemoMode &&
        route.camion_placa &&
        ((parsedKm !== null && parsedKm > 0) || (parsedLiters !== null && parsedLiters > 0))
      ) {
        mirrorDriverFuelToLocalFleet({
          placa: route.camion_placa,
          ruta_id: route.id ?? null,
          trayecto: trayectoClean,
          chofer: route.chofer,
          fecha: route.fecha_despacho || new Date().toISOString().slice(0, 10),
          tipo_combustible: startFuelType,
          origen: 'CHOFER_APP',
          momento: 'SALIDA',
          litros: parsedLiters ?? 0,
          km_odometro: parsedKm ?? 0,
          km_recorridos: 0,
          rendimiento_km_l: null,
          costo_usd: 0,
          estacion: 'Salida CEDI (App Chofer)',
          notas: `Inicio ruta ${route.codigo_sim}`,
        });
      }

      const telemetryNote =
        parsedKm || parsedLiters
          ? ` (${parsedKm ? `${parsedKm.toLocaleString()} km` : ''}${
              parsedKm && parsedLiters ? ' · ' : ''
            }${parsedLiters ? `${parsedLiters} L ${startFuelType}` : ''} sincronizado con Flota)`
          : '';

      showToast(
        queuedOffline
          ? `Ruta aceptada OFFLINE${telemetryNote}. Se enviará a Codizulca al recuperar señal.`
          : `¡Ruta aceptada!${telemetryNote} Comienza el trazado de tus entregas.`
      );
    };

    try {
      if (selectedToken) {
        const enqueueAcceptAndStart = () => {
          const acceptTask: OfflineCheckinTask = {
            id: `ACCEPT-${selectedToken}`,
            kind: 'ACCEPT_ROUTE',
            token: selectedToken,
            pedido_id: 0,
            cliente: `Aceptación ${route.codigo_sim}`,
            lat: startLat,
            lng: startLng,
            updateMaster: false,
            markDelivered: false,
            capturedAt: nowIso,
          };
          const tasks: OfflineCheckinTask[] = [acceptTask];
          if ((parsedKm && parsedKm > 0) || (parsedLiters && parsedLiters > 0)) {
            tasks.push({
              id: `START-FUEL-${selectedToken}`,
              kind: 'TRIP_START',
              token: selectedToken,
              pedido_id: 0,
              cliente: `Salida ${route.camion_placa || route.codigo_sim}`,
              lat: null,
              lng: null,
              updateMaster: false,
              markDelivered: false,
              kmOdometro: parsedKm,
              litros: parsedLiters,
              tipoCombustible: startFuelType,
              trayecto: trayectoClean,
              descripcion: `Inicio ruta ${route.codigo_sim}`,
              capturedAt: nowIso,
            });
          }
          const ids = new Set(tasks.map((t) => t.id));
          const nextQueue = [...readOfflineQueue().filter((q) => !ids.has(q.id)), ...tasks];
          writeOfflineQueue(nextQueue);
          setOfflineQueue(nextQueue);
        };

        if (!navigator.onLine) {
          enqueueAcceptAndStart();
          applyLocalAcceptance(true);
          return;
        }

        try {
          const { data, error: rpcErr } = await supabase.rpc('enr_driver_accept_route', {
            p_token: selectedToken,
            p_lat: startLat,
            p_lng: startLng,
          });
          if (rpcErr) {
            if (rpcErr.message.includes('enr_driver_accept_route')) {
              applyLocalAcceptance(false);
              return;
            }
            throw rpcErr;
          }
          const res = data as { ok?: boolean; error?: string };
          if (!res?.ok) throw new Error(res?.error || 'No se pudo aceptar la ruta.');

          // Sync start odometer & fuel to enr_flota_gasoil + enr_rutas (Migration 005 RPC)
          if ((parsedKm && parsedKm > 0) || (parsedLiters && parsedLiters > 0)) {
            await supabase.rpc('enr_driver_log_trip_start', {
              p_token: selectedToken,
              p_km_salida: parsedKm,
              p_litros_salida: parsedLiters,
              p_tipo_combustible: startFuelType,
              p_trayecto: trayectoClean,
              p_notas: `Inicio ruta ${route.codigo_sim}`,
            });
          }

          applyLocalAcceptance(false);
        } catch {
          enqueueAcceptAndStart();
          applyLocalAcceptance(true);
        }
      } else {
        // Preview mode
        applyLocalAcceptance(false);
      }
    } finally {
      setAcceptingRoute(false);
    }
  };

  // Submit mid-route Refuel (RECARGA_RUTA) OR Round-trip CEDI Return (REGRESO) — synced directly to Flota!
  const handleSubmitTripFuelReturn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!fuelReturnModal || !route) return;
    setSavingFuelReturn(true);
    const nowIso = new Date().toISOString();
    const kmOdo = fuelReturnModal.kmOdometro.trim()
      ? Math.max(0, Math.round(Number(fuelReturnModal.kmOdometro)))
      : 0;
    const litrosNum = fuelReturnModal.litros.trim()
      ? Math.max(0, +Number(fuelReturnModal.litros).toFixed(2))
      : 0;
    const costoNum = fuelReturnModal.costoUsd.trim()
      ? Math.max(0, +Number(fuelReturnModal.costoUsd).toFixed(2))
      : 0;
    const estacionClean =
      fuelReturnModal.estacion.trim() ||
      (fuelReturnModal.momento === 'RECARGA_RUTA'
        ? 'Recarga en Ruta (App Chofer)'
        : 'Cierre Ida y Vuelta CEDI (App Chofer)');
    const notasClean = fuelReturnModal.notas.trim().slice(0, 300);
    const trayectoClean = route.trayecto_label || startTrayectoInput || route.zona_codigo || 'Ruta General';
    const kmSalidaRef = Number(route.km_salida || 0);
    const kmIdaVuelta = kmOdo > 0 && kmSalidaRef > 0 && kmOdo >= kmSalidaRef ? kmOdo - kmSalidaRef : 0;
    const prevRecargados = Number(route.litros_recargados || 0);
    const totalLitrosTrip = +(Number(route.litros_salida || 0) + prevRecargados + litrosNum).toFixed(2);
    const kmlCalc =
      fuelReturnModal.momento === 'REGRESO' && kmIdaVuelta > 0 && totalLitrosTrip > 0
        ? +(kmIdaVuelta / totalLitrosTrip).toFixed(2)
        : kmIdaVuelta > 0 && litrosNum > 0
        ? +(kmIdaVuelta / litrosNum).toFixed(2)
        : null;

    const applyLocalFuelReturn = (queuedOffline: boolean) => {
      const updatedRoute: DriverRouteHeader = {
        ...route,
        km_regreso: fuelReturnModal.momento === 'REGRESO' && kmOdo > 0 ? kmOdo : route.km_regreso,
        litros_recargados: +(prevRecargados + litrosNum).toFixed(2),
        regreso_at: fuelReturnModal.momento === 'REGRESO' ? nowIso : route.regreso_at,
      };
      setRoute(updatedRoute);
      if (selectedToken) {
        cacheRouteLocally(selectedToken, updatedRoute, stops, novedades);
      }
      if (!isDemoMode && route.camion_placa) {
        mirrorDriverFuelToLocalFleet({
          placa: route.camion_placa,
          ruta_id: route.id ?? null,
          trayecto: trayectoClean,
          chofer: route.chofer,
          fecha: new Date().toISOString().slice(0, 10),
          tipo_combustible: route.tipo_combustible || startFuelType,
          origen: 'CHOFER_APP',
          momento: fuelReturnModal.momento,
          litros: fuelReturnModal.momento === 'REGRESO' && litrosNum === 0 ? totalLitrosTrip : litrosNum,
          km_odometro: kmOdo,
          km_recorridos: kmIdaVuelta,
          rendimiento_km_l: kmlCalc,
          costo_usd: costoNum,
          estacion: estacionClean,
          notas: notasClean || `${fuelReturnModal.momento} ${route.codigo_sim}`,
        });
      }
      showToast(
        queuedOffline
          ? `Registro guardado OFFLINE (${fuelReturnModal.momento === 'REGRESO' ? 'Regreso CEDI' : 'Recarga'}). Se enviará a Flota al recuperar señal.`
          : fuelReturnModal.momento === 'REGRESO'
          ? `¡Regreso registrado y sincronizado con Flota!${
              kmIdaVuelta > 0 ? ` Ida y vuelta: ${kmIdaVuelta.toLocaleString()} km` : ''
            }${kmlCalc ? ` · ${kmlCalc} km/L` : ''}.`
          : `Recarga de ${litrosNum} L registrada y sincronizada con Flota -> Gastos Operativos.`
      );
    };

    try {
      if (selectedToken) {
        const enqueueFuelTask = () => {
          const task: OfflineCheckinTask = {
            id: `FUEL-${fuelReturnModal.momento}-${selectedToken}-${Date.now()}`,
            kind: 'TRIP_FUEL_RETURN',
            token: selectedToken,
            pedido_id: 0,
            cliente: `${fuelReturnModal.momento} ${route.camion_placa || route.codigo_sim}`,
            lat: null,
            lng: null,
            updateMaster: false,
            markDelivered: false,
            momento: fuelReturnModal.momento,
            kmOdometro: kmOdo || null,
            litros: litrosNum,
            costoUsd: costoNum,
            estacion: estacionClean,
            descripcion: notasClean,
            capturedAt: nowIso,
          };
          const nextQueue = [...readOfflineQueue(), task];
          writeOfflineQueue(nextQueue);
          setOfflineQueue(nextQueue);
        };

        if (!navigator.onLine) {
          enqueueFuelTask();
          applyLocalFuelReturn(true);
          setFuelReturnModal(null);
          return;
        }

        try {
          const { data, error: rpcErr } = await supabase.rpc(
            'enr_driver_log_trip_fuel_or_return',
            {
              p_token: selectedToken,
              p_momento: fuelReturnModal.momento,
              p_km_odometro: kmOdo || null,
              p_litros: litrosNum,
              p_costo_usd: costoNum,
              p_estacion: estacionClean,
              p_notas: notasClean,
            }
          );
          if (rpcErr) {
            if (rpcErr.message.includes('enr_driver_log_trip_fuel_or_return')) {
              applyLocalFuelReturn(false);
              setFuelReturnModal(null);
              return;
            }
            throw rpcErr;
          }
          const res = data as { ok?: boolean; error?: string };
          if (!res?.ok) throw new Error(res?.error || 'Error guardando combustible/regreso.');
          applyLocalFuelReturn(false);
        } catch {
          enqueueFuelTask();
          applyLocalFuelReturn(true);
        }
      } else {
        applyLocalFuelReturn(false);
      }
      setFuelReturnModal(null);
    } finally {
      setSavingFuelReturn(false);
    }
  };

  // Capture / Analyze tire photo from driver's phone camera (Gemini Vision + compact hologram thumb)
  const handleDriverTirePhotoChange = async (file: File) => {
    if (!route) return;
    setAnalyzingMobileTire(true);
    setTireAiResult(null);
    try {
      const apiKey = getSavedGeminiKey();
      if (apiKey && navigator.onLine) {
        const { result, compactThumbUrl } = await createTirePreviewAndAnalyze(file, {
          placa: route.camion_placa || '',
          posicion: tirePos,
          vidaUtilKm: 60000,
          apiKeyOverride: apiKey,
        });
        setTireThumb(compactThumbUrl);
        setTireAiResult(result);
        setTireMm(String(result.profundidad_estimada_mm));
        setTireVidaPct(String(result.vida_util_restante_pct));
        setTireEstado(result.estado_recomendado);
        setTireNotes(result.recomendacion_accion);
        showToast(
          `IA analizó ${TIRE_POSITION_META[tirePos].shortLabel}: ${result.vida_util_restante_pct}% vida útil (~${result.profundidad_estimada_mm} mm).`
        );
      } else {
        const compactThumbUrl = await createCompactTireThumbnail(file);
        setTireThumb(compactThumbUrl);
        showToast(
          'Foto lista para el holograma. Selecciona el estado visual del caucho y presiona Enviar a Flota.'
        );
      }
    } catch {
      try {
        const compactThumbUrl = await createCompactTireThumbnail(file);
        setTireThumb(compactThumbUrl);
      } catch {
        // ignore
      }
      showToast('Foto capturada. Indica la condición visual del caucho para enviarla a Flota.');
    } finally {
      setAnalyzingMobileTire(false);
    }
  };

  // Submit driver tire inspection directly into Flota Hologram (online RPC + Phase 2 offline outbox!)
  const handleSubmitDriverTireInspection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!route?.camion_placa) return;
    setSavingMobileTire(true);
    const nowIso = new Date().toISOString();
    const mmNum = tireMm.trim() ? +Number(tireMm).toFixed(1) : null;
    const vidaNum = tireVidaPct.trim()
      ? Math.max(0, Math.min(100, Math.round(Number(tireVidaPct))))
      : tireEstado === 'CAMBIO_URGENTE'
      ? 15
      : tireEstado === 'ATENCION'
      ? 45
      : 85;
    const diagText = tireAiResult
      ? `${tireAiResult.diagnostico_tecnico} ${tireAiResult.recomendacion_accion}`.trim()
      : tireNotes.trim();

    const applyLocalTire = (queuedOffline: boolean) => {
      const localRecord: EnrFlotaCaucho = {
        id: -Date.now(),
        placa: route.camion_placa!,
        posicion: tirePos,
        marca_medida: 'Inspección Móvil',
        fecha_instalacion: new Date().toISOString().slice(0, 10),
        km_instalacion: 0,
        vida_util_km: 60000,
        km_actual_ref: Number(route.km_regreso || route.km_salida || route.truck_km_actual || 0),
        profundidad_mm: mmNum,
        vida_restante_pct: vidaNum,
        patron_desgaste: tireAiResult?.patron_desgaste || '',
        riesgo_foranea: tireAiResult?.riesgo_foranea || '',
        diagnostico_ia: diagText,
        foto_thumb: tireThumb,
        origen: 'CHOFER_APP',
        inspeccionado_por: route.chofer,
        estado: tireEstado,
        notas: tireNotes.trim(),
      };
      setDriverTiresSession((prev) => [
        localRecord,
        ...prev.filter((t) => t.posicion !== tirePos),
      ]);
      if (!isDemoMode) {
        mirrorDriverTireToLocalFleet(localRecord);
      }
      showToast(
        queuedOffline
          ? `Caucho ${TIRE_POSITION_META[tirePos].shortLabel} guardado OFFLINE. Se cargará al holograma de Flota al recuperar señal.`
          : `¡${TIRE_POSITION_META[tirePos].fullLabel} enviado al Holograma de Flota (${vidaNum}% vida útil)!`
      );
      setTireThumb(null);
      setTireAiResult(null);
      setTireMm('');
      setTireVidaPct('');
      setTireNotes('');
    };

    try {
      if (selectedToken) {
        const enqueueTireTask = () => {
          const task: OfflineCheckinTask = {
            id: `TIRE-${selectedToken}-${tirePos}-${Date.now()}`,
            kind: 'TIRE_INSPECTION',
            token: selectedToken,
            pedido_id: 0,
            cliente: `Caucho ${tirePos} (${route.camion_placa})`,
            lat: null,
            lng: null,
            updateMaster: false,
            markDelivered: false,
            tirePosicion: tirePos,
            tireMm: mmNum,
            tireVidaPct: vidaNum,
            tireEstado,
            tirePatron: tireAiResult?.patron_desgaste || '',
            tireRiesgo: tireAiResult?.riesgo_foranea || '',
            tireDiagnostico: diagText,
            tireThumb,
            descripcion: tireNotes.trim(),
            capturedAt: nowIso,
          };
          const nextQueue = [...readOfflineQueue(), task];
          writeOfflineQueue(nextQueue);
          setOfflineQueue(nextQueue);
        };

        if (!navigator.onLine) {
          enqueueTireTask();
          applyLocalTire(true);
          return;
        }

        try {
          const { data, error: rpcErr } = await supabase.rpc('enr_driver_report_tire_inspection', {
            p_token: selectedToken,
            p_posicion: tirePos,
            p_profundidad_mm: mmNum,
            p_vida_restante_pct: vidaNum,
            p_estado: tireEstado,
            p_patron_desgaste: tireAiResult?.patron_desgaste || '',
            p_riesgo_foranea: tireAiResult?.riesgo_foranea || '',
            p_diagnostico_ia: diagText,
            p_foto_thumb: tireThumb,
            p_notas: tireNotes.trim(),
          });
          if (rpcErr) {
            if (rpcErr.message.includes('enr_driver_report_tire_inspection')) {
              applyLocalTire(false);
              return;
            }
            throw rpcErr;
          }
          const res = data as { ok?: boolean; error?: string };
          if (!res?.ok) throw new Error(res?.error || 'Error enviando inspección.');
          applyLocalTire(false);
        } catch {
          enqueueTireTask();
          applyLocalTire(true);
        }
      } else {
        applyLocalTire(false);
      }
    } finally {
      setSavingMobileTire(false);
    }
  };

  // Submit Repuesto / Cambio Reciente (lightweight -> syncs directly to Flota -> Gastos Operativos -> Repuestos)
  const handleSubmitDriverPart = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!partModal || !route || !route.camion_placa) return;
    const cleanRep = partModal.repuesto.trim().slice(0, 140);
    if (!cleanRep) {
      showToast('Indica el nombre del repuesto o trabajo.', 'error');
      return;
    }
    setSavingPart(true);
    const kmNum = partModal.kmActual.trim()
      ? Math.max(0, Math.round(Number(partModal.kmActual)))
      : Number(route.km_regreso || route.km_salida || route.truck_km_actual || 0);
    const costNum = partModal.costoUsd.trim()
      ? Math.max(0, +Number(partModal.costoUsd).toFixed(2))
      : 0;
    const obsReciente = partModal.observacionCambioReciente.trim().slice(0, 300);
    const notasClean = partModal.notas.trim().slice(0, 300);
    const tallerClean = partModal.proveedorTaller.trim().slice(0, 120) || 'Reporte en Ruta';
    const todayStr = new Date().toISOString().slice(0, 10);

    const localItem: EnrFlotaRepuesto = {
      id: -Date.now(),
      placa: route.camion_placa,
      categoria: partModal.categoria,
      repuesto: cleanRep,
      fecha_cambio: todayStr,
      km_ultimo_cambio: kmNum,
      intervalo_km: 25000,
      proxima_fecha: null,
      costo_usd: costNum,
      proveedor_taller: tallerClean,
      estado: 'VIGENTE',
      notas: notasClean,
      cambio_reciente: partModal.cambioReciente,
      observacion_cambio_reciente: obsReciente,
      origen: 'CHOFER_APP',
      reportado_por: route.chofer,
    };

    const persistLocalPart = () => {
      try {
        const raw = localStorage.getItem(LOCAL_PART_LOGS_KEY);
        const existing = raw ? (JSON.parse(raw) as EnrFlotaRepuesto[]) : [];
        const next = [localItem, ...(Array.isArray(existing) ? existing : [])].slice(0, 80);
        localStorage.setItem(LOCAL_PART_LOGS_KEY, JSON.stringify(next));
      } catch {
        // ignore storage quota
      }
      setDriverPartsSession((prev) => [localItem, ...prev].slice(0, 20));
    };

    try {
      if (selectedToken) {
        const enqueuePart = () => {
          const task: OfflineCheckinTask = {
            id: `PART-${selectedToken}-${Date.now()}`,
            kind: 'PART_REPORT',
            token: selectedToken,
            pedido_id: 0,
            cliente: route.camion_placa || '',
            lat: null,
            lng: null,
            updateMaster: false,
            markDelivered: false,
            kmOdometro: kmNum,
            costoUsd: costNum,
            estacion: tallerClean,
            descripcion: notasClean,
            partCategoria: partModal.categoria,
            partRepuesto: cleanRep,
            partCambioReciente: partModal.cambioReciente,
            partObsReciente: obsReciente,
            capturedAt: new Date().toISOString(),
          };
          const nextQueue = [...readOfflineQueue(), task];
          writeOfflineQueue(nextQueue);
          setOfflineQueue(nextQueue);
          persistLocalPart();
          showToast(
            `Repuesto guardado OFFLINE (${cleanRep}). Se sincronizará a Flota → Gastos Operativos al recuperar señal.`
          );
        };

        if (!navigator.onLine) {
          enqueuePart();
          setPartModal(null);
          return;
        }

        try {
          const { data, error: rpcErr } = await supabase.rpc('enr_driver_report_part', {
            p_token: selectedToken,
            p_categoria: partModal.categoria,
            p_repuesto: cleanRep,
            p_km_actual: kmNum,
            p_costo_usd: costNum,
            p_proveedor_taller: tallerClean,
            p_cambio_reciente: partModal.cambioReciente,
            p_observacion_cambio_reciente: obsReciente,
            p_notas: notasClean,
          });
          if (rpcErr) {
            if (rpcErr.message.includes('enr_driver_report_part')) {
              persistLocalPart();
              showToast(
                `Repuesto registrado (${cleanRep}) y reflejado en Flota → Gastos Operativos.`
              );
              setPartModal(null);
              return;
            }
            throw rpcErr;
          }
          const res = data as { ok?: boolean; error?: string } | null;
          if (!res?.ok) throw new Error(res?.error || 'Error guardando repuesto.');
          setDriverPartsSession((prev) => [localItem, ...prev].slice(0, 20));
          showToast(
            `Repuesto "${cleanRep}" enviado directo a Flota → Gastos Operativos${
              partModal.cambioReciente ? ' (marcado como Cambio Reciente / Descarte)' : ''
            }.`
          );
        } catch {
          enqueuePart();
        }
      } else {
        // Preview mode (zero DB writes!)
        setDriverPartsSession((prev) => [localItem, ...prev].slice(0, 20));
        showToast(
          `Vista previa: repuesto "${cleanRep}" registrado${
            partModal.cambioReciente ? ' con nota de cambio reciente' : ''
          }.`
        );
      }
      setPartModal(null);
    } finally {
      setSavingPart(false);
    }
  };

  // Compress up to 3 lightweight photos on-device before cloud Storage upload
  const handlePickNovedadPhotos = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0 || !novedadModal) return;
    const remainingSlots = MAX_INCIDENT_PHOTOS - novedadModal.photos.length;
    if (remainingSlots <= 0) {
      showToast(`Máximo ${MAX_INCIDENT_PHOTOS} fotos por incidencia.`, 'error');
      return;
    }
    const picked = Array.from(fileList).slice(0, remainingSlots);
    setCompressingNovedadPhotos(true);
    try {
      const compressed: CompressedIncidentPhoto[] = [];
      for (const file of picked) {
        try {
          const item = await compressIncidentPhoto(file);
          compressed.push(item);
        } catch {
          // ignore unreadable single file
        }
      }
      if (compressed.length > 0) {
        setNovedadModal((prev) =>
          prev
            ? {
                ...prev,
                photos: [...prev.photos, ...compressed].slice(0, MAX_INCIDENT_PHOTOS),
              }
            : prev
        );
      } else {
        showToast('No se pudo procesar la foto seleccionada.', 'error');
      }
    } finally {
      setCompressingNovedadPhotos(false);
      if (novedadCameraInputRef.current) novedadCameraInputRef.current.value = '';
      if (novedadGalleryInputRef.current) novedadGalleryInputRef.current.value = '';
    }
  };

  // Submit Novedad (Incident / Remark + up to 3 lightweight cloud photos) — ONLINE & OFFLINE
  const handleSubmitNovedad = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!novedadModal || !route) return;
    setSavingNovedad(true);
    const nowIso = new Date().toISOString();
    const cleanDesc = novedadModal.descripcion.trim().slice(0, 300);
    const stopTarget = novedadModal.stop;
    const clienteLabel = stopTarget ? stopTarget.cliente : '';
    const localPhotoPreviews = novedadModal.photos
      .slice(0, MAX_INCIDENT_PHOTOS)
      .map((p) => p.previewDataUrl);

    let lat: number | null = null;
    let lng: number | null = null;
    if (novedadModal.includeGps) {
      try {
        const pos = await Promise.race([
          requestCurrentGps(),
          new Promise<null>((resolve) => setTimeout(() => resolve(null), 4000)),
        ]);
        if (pos) {
          lat = pos.lat;
          lng = pos.lng;
        }
      } catch {
        // non-blocking
      }
    }

    const pushLocalNovedad = (item: DriverNovedadItem) => {
      const nextList = [item, ...novedades];
      setNovedades(nextList);
      if (selectedToken) {
        cacheRouteLocally(selectedToken, route, stops, nextList);
      }
    };

    try {
      if (selectedToken) {
        const enqueueNovedad = () => {
          const taskId = `NOV-${selectedToken}-${Date.now()}`;
          const task: OfflineCheckinTask = {
            id: taskId,
            kind: 'NOVEDAD',
            token: selectedToken,
            pedido_id: stopTarget ? stopTarget.pedido_id : 0,
            cliente: clienteLabel,
            lat,
            lng,
            updateMaster: false,
            markDelivered: false,
            tipoNovedad: novedadModal.tipo,
            descripcion: cleanDesc,
            novedadFotos: localPhotoPreviews,
            capturedAt: nowIso,
          };
          const nextQueue = [...readOfflineQueue(), task];
          writeOfflineQueue(nextQueue);
          setOfflineQueue(nextQueue);
          pushLocalNovedad({
            id: taskId,
            pedido_id: stopTarget ? stopTarget.pedido_id : null,
            cliente: clienteLabel,
            tipo_novedad: novedadModal.tipo,
            descripcion: cleanDesc,
            registrado_offline: true,
            foto_urls: localPhotoPreviews,
            created_at: nowIso,
            pendingSync: true,
          });
          showToast(
            `Novedad guardada OFFLINE (${NOVEDAD_LABELS[novedadModal.tipo]}${
              localPhotoPreviews.length > 0 ? ` · ${localPhotoPreviews.length} foto(s)` : ''
            }). Se subirá a la nube al recuperar señal.`
          );
        };

        if (!navigator.onLine) {
          enqueueNovedad();
          setNovedadModal(null);
          return;
        }

        try {
          // 1) Upload ultra-light compressed photos directly to Supabase Storage (zero DB bloat!)
          let cloudUrls: string[] = [];
          let photoUploadNotice = '';
          if (localPhotoPreviews.length > 0) {
            const uploaded = await uploadIncidentPhotosToCloud(localPhotoPreviews, selectedToken);
            cloudUrls = uploaded.urls;
            if (uploaded.failedCount > 0 && uploaded.urls.length === 0) {
              photoUploadNotice = ' (fotos pendientes de habilitar bucket en nube)';
            }
          }

          const basePayload = {
            p_token: selectedToken,
            p_tipo_novedad: novedadModal.tipo,
            p_descripcion: cleanDesc,
            p_pedido_id: stopTarget ? stopTarget.pedido_id : null,
            p_cliente: clienteLabel,
            p_lat: lat,
            p_lng: lng,
            p_registrado_offline: false,
          };
          let rpcRes = await supabase.rpc('enr_driver_report_novedad', {
            ...basePayload,
            p_foto_urls: cloudUrls,
          });
          if (
            rpcRes.error &&
            (rpcRes.error.code === 'PGRST202' ||
              String(rpcRes.error.message || '').includes('p_foto_urls'))
          ) {
            rpcRes = await supabase.rpc('enr_driver_report_novedad', basePayload);
          }
          if (rpcRes.error) throw rpcRes.error;
          const res = rpcRes.data as { ok?: boolean; error?: string; novedad?: DriverNovedadItem };
          if (!res?.ok || !res.novedad) {
            throw new Error(res?.error || 'Error guardando novedad.');
          }
          pushLocalNovedad({
            ...res.novedad,
            foto_urls:
              res.novedad.foto_urls && res.novedad.foto_urls.length > 0
                ? res.novedad.foto_urls
                : cloudUrls,
            pendingSync: false,
          });
          showToast(
            `Novedad enviada a Codizulca (${NOVEDAD_LABELS[novedadModal.tipo]}${
              cloudUrls.length > 0 ? ` · ${cloudUrls.length} foto(s) en nube` : ''
            })${photoUploadNotice}.`
          );
        } catch {
          enqueueNovedad();
        }
      } else {
        // Preview mode
        pushLocalNovedad({
          id: `prev-nov-${Date.now()}`,
          pedido_id: stopTarget ? stopTarget.pedido_id : null,
          cliente: clienteLabel,
          tipo_novedad: novedadModal.tipo,
          descripcion: cleanDesc,
          registrado_offline: false,
          foto_urls: localPhotoPreviews,
          created_at: nowIso,
          pendingSync: false,
        });
        showToast(
          `Vista previa: novedad "${NOVEDAD_LABELS[novedadModal.tipo]}" registrada${
            localPhotoPreviews.length > 0 ? ` con ${localPhotoPreviews.length} foto(s) ligeras` : ''
          }.`
        );
      }
      setNovedadModal(null);
    } finally {
      setSavingNovedad(false);
    }
  };

  // Click handler for UNVERIFIED client (captures satellite GPS even offline!)
  const handleCaptureGpsAndDeliver = async (stop: DriverStopItem) => {
    setCheckingStopId(stop.pedido_id);
    try {
      const pos = await requestCurrentGps();
      const hasStoredGps =
        stop.gps_source === 'CLIENT_GPS' && stop.latitud !== null && stop.longitud !== null;
      const distMeters =
        hasStoredGps && stop.latitud !== null && stop.longitud !== null
          ? Math.round(haversineKm(pos.lat, pos.lng, stop.latitud, stop.longitud) * 1000)
          : null;

      if (hasStoredGps && distMeters !== null && distMeters <= 150) {
        await executeCheckin(stop, pos.lat, pos.lng, false);
      } else {
        setCheckingStopId(null);
        setGpsConfirmModal({
          stop,
          lat: pos.lat,
          lng: pos.lng,
          acc: pos.acc,
          distMeters,
        });
      }
    } catch (err) {
      setCheckingStopId(null);
      showToast(err instanceof Error ? err.message : 'Error leyendo GPS.', 'error');
    }
  };

  const stats = useMemo(() => {
    const done = stops.filter((s) => s.estado === 'ENTREGADO' || s.gps_estado !== 'PENDIENTE').length;
    const verified = stops.filter((s) => s.gps_verificado_chofer).length;
    const stopKeyMap = new Map<string, { num: number; allDone: boolean }>();
    let seq = 1;
    for (const s of stops) {
      const key = computeStopKeyFromFields(s.cod_cliente, s.cliente, s.ciudad, s.nro_pedido);
      const isStDone = s.estado === 'ENTREGADO' || s.gps_estado !== 'PENDIENTE';
      const existing = stopKeyMap.get(key);
      if (!existing) {
        stopKeyMap.set(key, { num: seq++, allDone: isStDone });
      } else if (!isStDone) {
        existing.allDone = false;
      }
    }
    let uniqueStopsDone = 0;
    stopKeyMap.forEach((v) => {
      if (v.allDone) uniqueStopsDone += 1;
    });
    return {
      total: stops.length,
      done,
      verified,
      uniqueStopsTotal: stopKeyMap.size,
      uniqueStopsDone,
    };
  }, [stops]);

  // Dynamic delivery windows per physical stop (synchronized with predictive routing engine)
  const stopWindowByClientKey = useMemo(() => {
    const out = new Map<string, string>();
    if (stops.length === 0) return out;

    const grouped: Array<{
      clientKey: string;
      codCliente: string;
      cliente: string;
      ciudad: string;
      kg: number;
      lat: number | null;
      lng: number | null;
      presetWindow: string | null;
    }> = [];
    const seen = new Map<string, number>();

    for (const s of stops) {
      const ck = computeStopKeyFromFields(s.cod_cliente, s.cliente, s.ciudad, s.nro_pedido);
      const idx = seen.get(ck);
      if (idx !== undefined) {
        grouped[idx].kg += Number(s.peso_kg || 0);
        if (!grouped[idx].presetWindow && s.ventana_eta) {
          grouped[idx].presetWindow = s.ventana_eta;
        }
      } else {
        seen.set(ck, grouped.length);
        grouped.push({
          clientKey: ck,
          codCliente: s.cod_cliente || '',
          cliente: s.cliente || '',
          ciudad: s.ciudad || '',
          kg: Number(s.peso_kg || 0),
          lat: s.gps_lat_llegada ?? s.latitud,
          lng: s.gps_lng_llegada ?? s.longitud,
          presetWindow: s.ventana_eta || null,
        });
      }
    }

    let prevLat = ORIGIN_COORDS.lat;
    let prevLng = ORIGIN_COORDS.lng;
    const isUrban = !route?.zona_codigo || ['Z-01', 'Z-02', 'Z-03', 'Z-04', 'Z-09'].includes(route.zona_codigo);
    const tort = isUrban ? 1.28 : 1.22;

    const inputs = grouped.map((g, idx) => {
      let legKm = isUrban ? 4.5 : 12.0;
      if (g.lat !== null && g.lng !== null) {
        legKm = haversineKm(prevLat, prevLng, g.lat, g.lng) * tort;
        prevLat = g.lat;
        prevLng = g.lng;
      }
      return {
        stopNum: idx + 1,
        clientKey: g.clientKey,
        codCliente: g.codCliente,
        cliente: g.cliente,
        ciudad: g.ciudad,
        kg: g.kg,
        legKm,
      };
    });

    const dyn = computeDynamicStopWindows({
      stops: inputs,
      returnKm: isUrban ? 6 : 25,
      zoneCode: route?.zona_codigo || 'Z-01',
      isUrban,
      startHour: 7,
    });
    dyn.stopWindows.forEach((w) => {
      const preset = grouped[w.stopNum - 1]?.presetWindow;
      out.set(w.clientKey, preset || `${w.etaStartLabel}–${w.etaEndLabel}`);
    });
    return out;
  }, [route?.zona_codigo, stops]);

  const fullMapsUrl = useMemo(() => {
    const pts = stops
      .map((s) =>
        s.latitud !== null && s.longitud !== null
          ? `${s.latitud.toFixed(6)},${s.longitud.toFixed(6)}`
          : `${s.cliente}, ${s.ciudad}, Venezuela`
      )
      .slice(0, 10);
    if (pts.length === 0) return '#';
    const dest = pts[pts.length - 1];
    const wp = pts.slice(0, -1);
    const p = new URLSearchParams({
      api: '1',
      origin: `${ORIGIN_COORDS.lat},${ORIGIN_COORDS.lng}`,
      destination: dest,
      travelmode: 'driving',
    });
    if (wp.length > 0) p.set('waypoints', wp.join('|'));
    return `https://www.google.com/maps/dir/?${p.toString()}`;
  }, [stops]);

  const lastSavedToken = localStorage.getItem(LAST_TOKEN_KEY);

  // =========================================================================
  // VIEW 0: DRIVER LOGIN SCREEN (?chofer=app when not signed in)
  // =========================================================================
  if (isUniversalHub && !selectedToken && !driverSession) {
    return (
      <div className="driver-pwa-root pwa-safe-top pwa-safe-bottom bg-[#0D0F12] flex flex-col justify-between p-5">
        <div className="max-w-sm w-full mx-auto pt-6 space-y-5">
          {/* Corporate Header */}
          <div className="flex flex-col items-center text-center space-y-2.5">
            <div className="w-16 h-16 rounded-2xl bg-white p-2 shadow-xl shadow-black/40">
              <img
                src="/logo-codizulca.png"
                alt="Codizulca"
                className="w-full h-full object-contain"
              />
            </div>
            <div>
              <div className="text-[11px] font-extrabold uppercase tracking-[0.2em] text-[#E53935]">
                Portal Móvil Offline
              </div>
              <h1 className="text-xl font-extrabold text-white tracking-tight">
                CODIZULCA <span className="text-[#E53935]">CHOFERES</span>
              </h1>
              <p className="text-xs text-neutral-400 mt-1">
                Inicia sesión para cargar automáticamente tu ruta asignada del día
              </p>
            </div>
          </div>

          {installEvent && (
            <button
              type="button"
              onClick={async () => {
                await installEvent.prompt();
                await installEvent.userChoice;
                setInstallEvent(null);
              }}
              className="w-full py-2.5 px-4 rounded-xl bg-white/10 hover:bg-white/15 text-white border border-[#C00A14] font-extrabold text-xs flex items-center justify-center gap-2 cursor-pointer"
            >
              <Download className="w-4 h-4 text-[#E53935]" />
              Instalar App en tu Celular (Modo Offline)
            </button>
          )}

          {/* Login Card */}
          <div className="bg-white rounded-2xl shadow-2xl overflow-hidden border border-neutral-200">
            <div className="h-1.5 bg-[#C00A14] w-full" />
            <form onSubmit={handleDriverLogin} className="p-5 space-y-4">
              {loginError && (
                <div className="rounded-xl bg-red-50 border border-red-200 p-3 text-xs text-red-800 font-semibold flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 text-[#C00A14] shrink-0 mt-0.5" />
                  <span>{loginError}</span>
                </div>
              )}

              <div>
                <label className="block text-[11px] font-extrabold uppercase tracking-wider text-neutral-600 mb-1.5">
                  Usuario de Chofer o Correo Admin
                </label>
                <div className="relative">
                  <User className="w-4 h-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    required
                    autoCapitalize="none"
                    autoCorrect="off"
                    autoComplete="username"
                    value={loginUser}
                    onChange={(e) => setLoginUser(e.target.value)}
                    placeholder="Ej. adolfo01 o pagos.codizulca@gmail.com"
                    className="w-full pl-9 pr-3 py-2.5 rounded-xl border border-neutral-300 text-sm font-bold text-[#0D0F12] focus:outline-none focus:border-[#C00A14]"
                  />
                </div>
                <p className="text-[10px] text-neutral-500 mt-1">
                  Choferes: nombre + número (código CHF o cédula) · Administradores: correo corporativo o master_pagos
                </p>
              </div>

              <div>
                <label className="block text-[11px] font-extrabold uppercase tracking-wider text-neutral-600 mb-1.5">
                  Contraseña
                </label>
                <div className="relative">
                  <KeyRound className="w-4 h-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type={showPass ? 'text' : 'password'}
                    required
                    autoComplete="current-password"
                    value={loginPass}
                    onChange={(e) => setLoginPass(e.target.value)}
                    placeholder="••••••••"
                    className="w-full pl-9 pr-10 py-2.5 rounded-xl border border-neutral-300 text-sm font-bold text-[#0D0F12] focus:outline-none focus:border-[#C00A14]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPass((v) => !v)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-neutral-400 hover:text-neutral-700 cursor-pointer"
                    tabIndex={-1}
                  >
                    {showPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={loggingIn || !isOnline}
                className="w-full py-3 px-4 rounded-xl bg-[#C00A14] hover:bg-[#9B070F] disabled:opacity-60 text-white font-extrabold text-sm shadow-md shadow-[#C00A14]/30 cursor-pointer transition"
              >
                {loggingIn ? 'Validando acceso...' : 'Ingresar a Mi Ruta del Día'}
              </button>

              {!isOnline && (
                <div className="rounded-xl bg-amber-50 border border-amber-200 p-2.5 text-[11px] text-amber-900 font-semibold text-center">
                  Conéctate al Wi-Fi del CEDI para iniciar sesión por primera vez y descargar tu
                  ruta offline.
                </div>
              )}
            </form>
          </div>
        </div>

        <div className="text-center text-[11px] text-neutral-500 pt-6 pb-2">
          Acceso privado por conductor · Codizulca © 2026
        </div>
      </div>
    );
  }

  // =========================================================================
  // VIEW 1: SCOPED DRIVER HUB (?chofer=app — ONLY logged-in driver's routes)
  // =========================================================================
  if (isUniversalHub && !selectedToken && driverSession) {
    const q = hubSearch.trim().toUpperCase();
    const isRouteAccepted = (r: DriverRouteHeader) =>
      Boolean(r.aceptada_chofer || r.estado === 'EN_RUTA' || r.estado === 'ENTREGADA');
    const pendingCount = activeRoutes.filter((r) => !isRouteAccepted(r)).length;
    const acceptedCount = activeRoutes.filter((r) => isRouteAccepted(r)).length;

    const visibleRoutes = activeRoutes.filter((r) => {
      if (hubFilter === 'PENDING' && isRouteAccepted(r)) return false;
      if (hubFilter === 'ACCEPTED' && !isRouteAccepted(r)) return false;
      if (
        q &&
        !(
          r.chofer.toUpperCase().includes(q) ||
          (r.camion_placa || '').toUpperCase().includes(q) ||
          r.codigo_sim.toUpperCase().includes(q) ||
          r.codigo_registro.toUpperCase().includes(q) ||
          (r.zona_codigo || '').toUpperCase().includes(q)
        )
      ) {
        return false;
      }
      return true;
    });

    return (
      <div className="driver-pwa-root bg-[#F4F5F7] pwa-safe-bottom">
        <header className="sticky top-0 z-40 bg-[#0D0F12] text-white border-b-2 border-[#C00A14] shadow-md pwa-safe-top">
          <div className="max-w-xl mx-auto px-4 py-3 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-9 h-9 rounded-xl bg-white p-1 shrink-0">
                <img
                  src="/logo-codizulca.png"
                  alt="Codizulca"
                  className="w-full h-full object-contain"
                />
              </div>
              <div className="min-w-0">
                <div className="text-xs sm:text-sm font-extrabold truncate">
                  {driverSession.driver.nombre}
                </div>
                <div className="text-[10px] text-neutral-400 font-semibold truncate">
                  Usuario: <span className="text-[#E53935]">{driverSession.driver.usuario}</span> ·{' '}
                  {driverSession.driver.codigo}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <span
                className={`px-2 py-1 rounded-full text-[10px] font-extrabold inline-flex items-center gap-1 ${
                  isOnline
                    ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/30'
                    : 'bg-amber-500/20 text-amber-200 border border-amber-400/40'
                }`}
              >
                {isOnline ? <Wifi className="w-3 h-3" /> : <WifiOff className="w-3 h-3" />}
                {isOnline ? 'En línea' : 'Offline'}
              </span>
              <button
                type="button"
                onClick={() => void handleDriverLogout()}
                className="p-1.5 rounded-lg bg-white/10 hover:bg-[#C00A14] text-white cursor-pointer"
                title="Cerrar sesión"
              >
                <LogOut className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </header>

        {/* Full 4-Module Navigation for Driver Hub: Ruta | Incidencias | Mi Unidad | Emergencia */}
        <nav
          aria-label="Navegación App Choferes"
          className="bg-white border-b border-neutral-200 sticky top-[60px] z-30 shadow-xs"
        >
          <div className="max-w-xl mx-auto px-2 py-1.5 grid grid-cols-4 gap-1">
            <button
              type="button"
              onClick={() => setHubTab('RUTA')}
              className={`py-1.5 px-1 rounded-xl text-[10px] sm:text-xs font-extrabold flex flex-col sm:flex-row items-center justify-center gap-0.5 sm:gap-1.5 transition cursor-pointer ${
                hubTab === 'RUTA'
                  ? 'bg-[#0D0F12] text-white shadow-xs'
                  : 'bg-neutral-100 text-neutral-700 hover:bg-neutral-200'
              }`}
            >
              <Navigation
                className={`w-3.5 h-3.5 shrink-0 ${hubTab === 'RUTA' ? 'text-[#E53935]' : ''}`}
              />
              <span>Ruta{activeRoutes.length > 0 ? ` (${activeRoutes.length})` : ''}</span>
            </button>

            <button
              type="button"
              onClick={() => setHubTab('INCIDENCIAS')}
              className={`py-1.5 px-1 rounded-xl text-[10px] sm:text-xs font-extrabold flex flex-col sm:flex-row items-center justify-center gap-0.5 sm:gap-1.5 transition cursor-pointer ${
                hubTab === 'INCIDENCIAS'
                  ? 'bg-[#0D0F12] text-white shadow-xs'
                  : 'bg-neutral-100 text-neutral-700 hover:bg-neutral-200'
              }`}
            >
              <AlertTriangle
                className={`w-3.5 h-3.5 shrink-0 ${
                  hubTab === 'INCIDENCIAS' ? 'text-amber-400' : 'text-amber-600'
                }`}
              />
              <span>Incidencias</span>
            </button>

            <button
              type="button"
              onClick={() => setHubTab('MI_UNIDAD')}
              className={`py-1.5 px-1 rounded-xl text-[10px] sm:text-xs font-extrabold flex flex-col sm:flex-row items-center justify-center gap-0.5 sm:gap-1.5 transition cursor-pointer ${
                hubTab === 'MI_UNIDAD'
                  ? 'bg-[#0D0F12] text-white shadow-xs'
                  : 'bg-neutral-100 text-neutral-700 hover:bg-neutral-200'
              }`}
            >
              <Wrench
                className={`w-3.5 h-3.5 shrink-0 ${
                  hubTab === 'MI_UNIDAD' ? 'text-[#E53935]' : 'text-neutral-600'
                }`}
              />
              <span>Mi Unidad</span>
            </button>

            <button
              type="button"
              onClick={() => setHubTab('EMERGENCIA')}
              className={`py-1.5 px-1 rounded-xl text-[10px] sm:text-xs font-extrabold leading-tight flex flex-col sm:flex-row items-center justify-center gap-0.5 sm:gap-1 text-center transition cursor-pointer ${
                hubTab === 'EMERGENCIA'
                  ? 'bg-[#C00A14] text-white shadow-xs'
                  : 'bg-red-50 text-[#C00A14] border border-red-200 hover:bg-red-100'
              }`}
            >
              <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
              <span>Emergencia</span>
            </button>
          </div>
        </nav>

        <main className="max-w-xl mx-auto px-4 pt-4 space-y-4">
          {hubTab === 'EMERGENCIA' ? (
            <DriverSosPanel
              sessionToken={driverSession.isAdminMaster ? null : driverSession.session_token}
              driverId={driverSession.isAdminMaster ? null : driverSession.driver.id}
              driverName={driverSession.driver.nombre}
              driverPhone={driverSession.driver.telefono}
              currentPlaca={
                activeRoutes[0]?.camion_placa || driverSession.driver.placa_habitual || null
              }
              currentRutaId={activeRoutes[0]?.id ?? null}
              currentZonaCodigo={activeRoutes[0]?.zona_codigo || ''}
              currentTrayecto={activeRoutes[0]?.trayecto_label || ''}
              isOnline={isOnline}
              onEnqueueOfflineSos={handleEnqueueOfflineSos}
              onNotify={showToast}
            />
          ) : hubTab === 'INCIDENCIAS' ? (
            <div className="space-y-3.5">
              <div className="bg-white rounded-2xl border border-neutral-200 shadow-sm p-4 space-y-3">
                <div>
                  <div className="text-sm font-extrabold text-[#0D0F12] flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 text-[#C00A14]" />
                    Novedades e Incidencias de Clientes / Carga
                  </div>
                  <p className="text-[11px] text-neutral-500 mt-0.5">
                    Reporta clientes cerrados, devoluciones, espera o novedades de carga con hasta 3
                    fotos ligeras en la nube. Funciona incluso sin internet.
                  </p>
                </div>

                {activeRoutes.length > 0 ? (
                  <div className="space-y-2">
                    <div className="text-[10px] font-extrabold uppercase tracking-wider text-neutral-500">
                      Selecciona tu ruta activa para reportar una incidencia:
                    </div>
                    {activeRoutes.map((r) => (
                      <button
                        key={`hub-inc-${r.driver_token || r.codigo_registro}`}
                        type="button"
                        onClick={() => {
                          if (!r.driver_token) return;
                          setDriverTab('INCIDENCIAS');
                          setSelectedToken(r.driver_token);
                        }}
                        className="w-full text-left rounded-xl border-2 border-neutral-200 hover:border-[#C00A14] bg-neutral-50 hover:bg-red-50/30 p-3 flex items-center justify-between gap-2 cursor-pointer transition"
                      >
                        <div>
                          <div className="text-xs font-extrabold text-[#0D0F12]">
                            {r.codigo_sim} · {r.camion_placa || 'RETIRO'}
                          </div>
                          <div className="text-[11px] text-neutral-600">
                            {r.total_clientes} paradas · {r.total_cajas} cj · {r.zona_codigo}
                          </div>
                        </div>
                        <span className="px-2.5 py-1.5 rounded-xl bg-[#C00A14] text-white text-[11px] font-extrabold shrink-0">
                          Reportar
                        </span>
                      </button>
                    ))}
                  </div>
                ) : (
                  <div className="rounded-xl bg-neutral-50 border border-dashed border-neutral-300 p-4 text-center space-y-3">
                    <div className="text-xs text-neutral-600">
                      Aún no tienes una ruta asignada hoy para vincular incidencias en vivo. Puedes
                      cargar la <b>ruta de demostración</b> para explorar y mostrar este módulo con
                      datos de prueba.
                    </div>
                    <button
                      type="button"
                      onClick={() => activateDemoRoute('INCIDENCIAS')}
                      className="w-full py-2.5 px-3.5 rounded-xl bg-[#C00A14] hover:bg-[#9B070F] text-white text-xs font-extrabold inline-flex items-center justify-center gap-1.5 shadow-sm cursor-pointer transition"
                    >
                      <Sparkles className="w-4 h-4" />
                      Cargar Datos de Prueba en Incidencias (Demo)
                    </button>
                  </div>
                )}
              </div>
            </div>
          ) : hubTab === 'MI_UNIDAD' ? (
            (() => {
              const hubPlaca =
                activeRoutes[0]?.camion_placa || driverSession.driver.placa_habitual || '09DIAE';
              return (
                <div className="space-y-3.5">
                  <div className="rounded-2xl bg-[#0D0F12] text-white p-4 border-l-4 border-[#C00A14] flex items-center justify-between gap-3">
                    <div>
                      <div className="text-[10px] font-extrabold uppercase tracking-wider text-[#E53935]">
                        Gastos Operativos · Sincroniza con Flota
                      </div>
                      <div className="text-sm font-extrabold">Unidad {hubPlaca}</div>
                      <div className="text-[11px] text-neutral-400">
                        Combustible, inspección de cauchos (Foto IA) y repuestos / cambios recientes
                      </div>
                    </div>
                    <Truck className="w-7 h-7 text-[#E53935] shrink-0" />
                  </div>

                  <div className="rounded-2xl bg-white border border-neutral-200 shadow-xs p-4 space-y-3">
                    <div className="text-xs font-extrabold text-[#0D0F12] flex items-center gap-1.5">
                      <Camera className="w-4 h-4 text-[#C00A14]" />
                      Holograma de Unidad ({hubPlaca})
                    </div>
                    <TruckTireHologram
                      compact
                      placa={hubPlaca}
                      tires={driverTiresSession}
                      selectedPosition={tirePos}
                      onSelectPosition={(pos) => setTirePos(pos)}
                    />
                  </div>

                  <div className="rounded-2xl bg-white border border-neutral-200 shadow-xs p-4 space-y-3">
                    {activeRoutes.length > 0 ? (
                      <>
                        <div className="text-xs font-bold text-neutral-700">
                          Abre tu ruta activa para registrar combustible, foto IA de cauchos o
                          repuestos en <b>Flota → Gastos Operativos</b>:
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            const firstToken = activeRoutes[0]?.driver_token;
                            if (!firstToken) return;
                            setDriverTab('MI_UNIDAD');
                            setSelectedToken(firstToken);
                          }}
                          className="w-full py-2.5 px-3.5 rounded-xl bg-[#0D0F12] hover:bg-neutral-800 text-white text-xs font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                        >
                          <Wrench className="w-4 h-4 text-[#E53935]" />
                          Abrir Mi Unidad en {activeRoutes[0]?.codigo_sim}
                        </button>
                      </>
                    ) : (
                      <div className="space-y-2.5 text-center">
                        <div className="text-xs text-neutral-600">
                          Cuando Coordinación te asigne una ruta hoy podrás registrar salida de
                          odómetro, recargas de gasoil, foto IA de cauchos y repuestos. Para
                          mostrarlo ahora con telemetría cargada:
                        </div>
                        <button
                          type="button"
                          onClick={() => activateDemoRoute('MI_UNIDAD')}
                          className="w-full py-2.5 px-3.5 rounded-xl bg-[#C00A14] hover:bg-[#9B070F] text-white text-xs font-extrabold inline-flex items-center justify-center gap-1.5 shadow-sm cursor-pointer transition"
                        >
                          <Sparkles className="w-4 h-4" />
                          Cargar Datos de Prueba en Mi Unidad (Demo)
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              );
            })()
          ) : (
            <>
              {/* PWA Install CTA (Android Chrome 1-tap OR iOS Safari 2-step guide) */}
          {installEvent && (
            <button
              type="button"
              onClick={async () => {
                await installEvent.prompt();
                await installEvent.userChoice;
                setInstallEvent(null);
              }}
              className="w-full py-3 px-4 rounded-2xl bg-[#0D0F12] text-white border-2 border-[#C00A14] font-extrabold text-xs flex items-center justify-center gap-2 shadow-md cursor-pointer"
            >
              <Download className="w-4 h-4 text-[#E53935]" />
              Instalar App Codizulca Choferes en Android (Modo Offline)
            </button>
          )}
          {!installEvent && isIosDevice && !isStandalonePwa && !iosGuideDismissed && (
            <div className="rounded-2xl bg-[#0D0F12] text-white border-2 border-[#C00A14] p-3.5 text-xs flex items-start justify-between gap-2.5 shadow-md">
              <div className="space-y-1">
                <div className="font-extrabold text-white flex items-center gap-1.5">
                  <Download className="w-4 h-4 text-[#E53935]" />
                  Instalar en iPhone (iOS) para modo offline
                </div>
                <div className="text-[11px] text-neutral-300 leading-relaxed">
                  1. Pulsa el botón <b>Compartir (□↑)</b> en la barra inferior de Safari.{' '}
                  <br />
                  2. Toca <b>“Agregar a pantalla de inicio”</b> para que tus rutas y GPS no se
                  borren sin señal.
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setIosGuideDismissed(true);
                  try {
                    localStorage.setItem('codi_ios_install_dismissed', '1');
                  } catch {
                    // ignore
                  }
                }}
                className="p-1 rounded-lg bg-white/10 text-neutral-300 hover:text-white shrink-0 cursor-pointer"
                title="Cerrar aviso"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* Pending Offline Sync Banner */}
          {offlineQueue.length > 0 && (
            <div className="rounded-2xl bg-amber-50 border-2 border-amber-400 p-3.5 flex items-center justify-between gap-3">
              <div className="text-xs text-amber-950">
                <div className="font-extrabold">
                  {offlineQueue.length} entrega(s)/GPS guardados sin internet
                </div>
                <div className="text-[11px] opacity-80">
                  Listos para subir a Codizulca (Fase 2)
                </div>
              </div>
              <button
                type="button"
                disabled={syncingQueue || !isOnline}
                onClick={() => void flushOfflineQueue(false)}
                className="px-3.5 py-2 rounded-xl bg-[#C00A14] hover:bg-[#9B070F] disabled:opacity-50 text-white text-xs font-extrabold flex items-center gap-1.5 shrink-0 cursor-pointer"
              >
                <CloudUpload className="w-4 h-4" />
                {syncingQueue ? 'Subiendo...' : 'Sincronizar'}
              </button>
            </div>
          )}

          {/* Resume last downloaded offline route */}
          {lastSavedToken && readCachedRoute(lastSavedToken) && (
            <button
              type="button"
              onClick={() => setSelectedToken(lastSavedToken)}
              className="w-full text-left bg-white rounded-2xl border-2 border-emerald-500 p-4 shadow-sm flex items-center justify-between gap-3 cursor-pointer hover:bg-emerald-50/40"
            >
              <div>
                <div className="text-[10px] font-extrabold uppercase text-emerald-700">
                  Disponible sin internet (Descargada)
                </div>
                <div className="text-sm font-extrabold text-[#0D0F12]">
                  Continuar mi ruta: {readCachedRoute(lastSavedToken)?.route.codigo_sim} ·{' '}
                  {readCachedRoute(lastSavedToken)?.route.chofer}
                </div>
              </div>
              <span className="px-3 py-1.5 rounded-xl bg-emerald-600 text-white text-xs font-bold shrink-0">
                Abrir
              </span>
            </button>
          )}

          <div className="bg-white rounded-2xl border border-neutral-200 shadow-sm p-4 space-y-3">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <h2 className="font-extrabold text-sm text-[#0D0F12]">
                Mi Ruta Asignada del Día
              </h2>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => activateDemoRoute('RUTA')}
                  className="px-2.5 py-1.5 rounded-xl bg-red-50 hover:bg-red-100 border border-red-200 text-xs font-extrabold text-[#C00A14] flex items-center gap-1 cursor-pointer transition"
                  title="Cargar información de prueba en los 4 módulos sin escribir en base de datos"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  Datos de Prueba
                </button>
                <button
                  type="button"
                  disabled={loadingHub}
                  onClick={() => void loadActiveRoutesHub()}
                  className="px-2.5 py-1.5 rounded-xl bg-neutral-100 hover:bg-neutral-200 text-xs font-bold text-[#0D0F12] flex items-center gap-1 cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loadingHub ? 'animate-spin' : ''}`} />
                  Actualizar
                </button>
              </div>
            </div>

            <div className="relative">
              <Search className="w-4 h-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={hubSearch}
                onChange={(e) => setHubSearch(e.target.value)}
                placeholder="Buscar tu nombre, placa, zona o ruta..."
                className="w-full pl-9 pr-3 py-2 rounded-xl border border-neutral-300 text-sm focus:outline-none focus:border-[#C00A14]"
              />
            </div>

            <div className="flex items-center gap-1.5 text-[11px] font-bold">
              <button
                type="button"
                onClick={() => setHubFilter('ALL')}
                className={`px-2.5 py-1 rounded-full cursor-pointer transition ${
                  hubFilter === 'ALL'
                    ? 'bg-[#0D0F12] text-white'
                    : 'bg-neutral-100 text-neutral-600 hover:bg-neutral-200'
                }`}
              >
                Todas ({activeRoutes.length})
              </button>
              <button
                type="button"
                onClick={() => setHubFilter('PENDING')}
                className={`px-2.5 py-1 rounded-full cursor-pointer transition ${
                  hubFilter === 'PENDING'
                    ? 'bg-[#C00A14] text-white'
                    : 'bg-red-50 text-[#C00A14] hover:bg-red-100'
                }`}
              >
                Por Aceptar ({pendingCount})
              </button>
              <button
                type="button"
                onClick={() => setHubFilter('ACCEPTED')}
                className={`px-2.5 py-1 rounded-full cursor-pointer transition ${
                  hubFilter === 'ACCEPTED'
                    ? 'bg-emerald-700 text-white'
                    : 'bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                }`}
              >
                En Ruta ({acceptedCount})
              </button>
            </div>

            {hubError && (
              <div className="rounded-xl bg-amber-50 border border-amber-200 p-3 text-xs text-amber-900 font-semibold">
                {hubError}
              </div>
            )}

            <div className="space-y-2.5">
              {visibleRoutes.map((r) => {
                const accepted = isRouteAccepted(r);
                return (
                  <button
                    key={r.driver_token || r.codigo_registro}
                    type="button"
                    onClick={() => r.driver_token && setSelectedToken(r.driver_token)}
                    className={`w-full text-left rounded-xl border-2 p-3.5 transition cursor-pointer ${
                      accepted
                        ? 'border-emerald-200 hover:border-emerald-500 bg-emerald-50/20'
                        : 'border-[#C00A14]/50 hover:border-[#C00A14] bg-red-50/30'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <span className="font-extrabold text-sm text-[#0D0F12]">
                          {r.codigo_sim}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[9px] font-extrabold inline-flex items-center gap-1 ${
                            accepted
                              ? 'bg-emerald-100 text-emerald-800'
                              : 'bg-[#C00A14] text-white'
                          }`}
                        >
                          {accepted ? '✓ ACEPTADA · EN RUTA' : '🔔 PENDIENTE ACEPTAR'}
                        </span>
                      </div>
                      <span className="px-2 py-0.5 rounded-full bg-[#0D0F12] text-white text-[10px] font-extrabold">
                        {r.camion_placa || 'RETIRO'}
                      </span>
                    </div>
                    <div className="text-xs font-extrabold text-neutral-900 mt-1.5">{r.chofer}</div>
                    <div className="text-[11px] text-neutral-600 mt-0.5">
                      {r.fecha_despacho} · {r.total_clientes} paradas · {r.total_cajas} cj ·{' '}
                      {Number(r.peso_total_kg).toLocaleString()} kg · {r.perfil_termico}
                    </div>
                  </button>
                );
              })}

              {!loadingHub && visibleRoutes.length === 0 && (
                <div className="py-6 text-center space-y-3">
                  <div className="text-xs text-neutral-500">
                    Hola <b>{driverSession.driver.nombre}</b>, aún no tienes una ruta asignada hoy.
                    Cuando Coordinación te asigne tu despacho en el Simulador, presiona{' '}
                    <b>Actualizar</b> y aparecerá cargada automáticamente aquí.
                  </div>
                  <button
                    type="button"
                    onClick={() => activateDemoRoute('RUTA')}
                    className="w-full py-2.5 px-4 rounded-xl bg-[#C00A14] hover:bg-[#9B070F] text-white text-xs font-extrabold inline-flex items-center justify-center gap-1.5 shadow-sm cursor-pointer transition"
                  >
                    <Sparkles className="w-4 h-4" />
                    Cargar Datos de Prueba en los 4 Módulos (Demo)
                  </button>
                </div>
              )}
            </div>
          </div>

          <div className="text-[11px] text-neutral-500 text-center px-3 leading-relaxed">
            Abre tu ruta en el CEDI con Wi-Fi para descargar el croquis del día. En carretera sin
            cobertura podrás marcar entregas y capturar GPS satelital sin consumir megas.
          </div>
            </>
          )}
        </main>

        {toast && (
          <div
            className={`fixed bottom-4 left-4 right-4 max-w-md mx-auto z-50 px-4 py-3 rounded-xl shadow-xl text-xs font-bold text-white ${
              toast.type === 'error' ? 'bg-[#C00A14]' : 'bg-[#0D0F12]'
            }`}
          >
            {toast.text}
          </div>
        )}
      </div>
    );
  }

  // =========================================================================
  // VIEW 2: ROUTE CROQUIS & OFFLINE CHECK-IN VIEW
  // =========================================================================
  if (loading) {
    return (
      <div className="min-h-screen bg-[#0D0F12] flex flex-col items-center justify-center text-white gap-3 p-6">
        <div className="w-14 h-14 rounded-2xl bg-white p-1.5 shadow-lg animate-pulse">
          <img src="/logo-codizulca.png" alt="Codizulca" className="w-full h-full object-contain" />
        </div>
        <div className="text-sm font-bold">Descargando ruta y croquis para uso offline...</div>
      </div>
    );
  }

  if (error || !route) {
    return (
      <div className="min-h-screen bg-[#0D0F12] flex items-center justify-center p-5">
        <div className="w-full max-w-md bg-white rounded-2xl p-6 text-center space-y-3 shadow-2xl">
          <AlertCircle className="w-10 h-10 text-[#C00A14] mx-auto" />
          <h2 className="text-lg font-extrabold text-[#0D0F12]">No se pudo abrir la ruta</h2>
          <p className="text-xs text-neutral-600 leading-relaxed">{error}</p>
          <div className="flex justify-center gap-2">
            {isUniversalHub && (
              <button
                type="button"
                onClick={() => setSelectedToken(null)}
                className="px-4 py-2 rounded-xl border border-neutral-300 text-xs font-bold cursor-pointer"
              >
                Volver a Rutas
              </button>
            )}
            <button
              type="button"
              onClick={() => void loadRoute(selectedToken)}
              className="px-4 py-2 rounded-xl bg-[#C00A14] text-white text-xs font-bold cursor-pointer"
            >
              Reintentar
            </button>
          </div>
        </div>
      </div>
    );
  }

  const pctDone = stats.total > 0 ? Math.round((stats.done / stats.total) * 100) : 0;
  const isRouteAccepted = Boolean(
    route.aceptada_chofer || route.estado === 'EN_RUTA' || route.estado === 'ENTREGADA'
  );
  const acceptedTimeLabel = route.aceptada_at
    ? new Date(route.aceptada_at).toLocaleTimeString('es-VE', {
        hour: '2-digit',
        minute: '2-digit',
      })
    : null;

  return (
    <div className="driver-pwa-root bg-[#F4F5F7] pwa-safe-bottom">
      {/* Mobile Corporate Header */}
      <header className="sticky top-0 z-40 bg-[#0D0F12] text-white border-b-2 border-[#C00A14] shadow-md pwa-safe-top">
        <div className="max-w-xl mx-auto px-3.5 py-2.5 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            {(isUniversalHub || (demoMode && token === 'app')) && (
              <button
                type="button"
                onClick={() => {
                  if (demoMode) exitDemoRoute();
                  else setSelectedToken(null);
                }}
                className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white shrink-0 cursor-pointer"
                title={demoMode ? 'Salir del modo prueba' : 'Cambiar de ruta'}
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
            )}
            <div className="w-8 h-8 rounded-xl bg-white p-1 shrink-0">
              <img
                src="/logo-codizulca.png"
                alt="Codizulca"
                className="w-full h-full object-contain"
              />
            </div>
            <div className="min-w-0">
              <div className="text-xs font-extrabold tracking-tight truncate">
                {route.codigo_sim} · <span className="text-[#E53935]">{route.camion_placa || 'RETIRO'}</span>
              </div>
              <div className="text-[11px] text-neutral-300 truncate">{route.chofer}</div>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <span
              title={
                lastBgSyncAt
                  ? `Sincronización bidireccional automática · Última: ${lastBgSyncAt}`
                  : 'Sincronización bidireccional automática en segundo plano'
              }
              className={`px-2 py-1 rounded-lg text-[10px] font-extrabold inline-flex items-center gap-1 ${
                !isOnline || bgSyncStatus === 'OFFLINE'
                  ? 'bg-amber-500/25 text-amber-200'
                  : bgSyncStatus === 'SYNCING'
                  ? 'bg-sky-500/25 text-sky-200'
                  : 'bg-emerald-500/20 text-emerald-300'
              }`}
            >
              {!isOnline || bgSyncStatus === 'OFFLINE' ? (
                <WifiOff className="w-3 h-3" />
              ) : bgSyncStatus === 'SYNCING' ? (
                <RefreshCw className="w-3 h-3 animate-spin" />
              ) : (
                <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
              )}
              {!isOnline || bgSyncStatus === 'OFFLINE'
                ? 'Offline'
                : bgSyncStatus === 'SYNCING'
                ? 'Sync...'
                : bgSyncStatus === 'PREVIEW'
                ? isDemoMode
                  ? 'Demo · Prueba'
                  : 'En vivo · Previa'
                : lastBgSyncAt
                ? `En vivo · ${lastBgSyncAt}`
                : 'En vivo'}
            </span>
            <button
              type="button"
              onClick={async () => {
                setLocating(true);
                try {
                  const pos = await requestCurrentGps();
                  mapRef.current?.setView([pos.lat, pos.lng], 15, { animate: false });
                  showToast(`GPS satelital listo (±${pos.acc} m).`);
                } catch (e) {
                  showToast(e instanceof Error ? e.message : 'Error GPS', 'error');
                } finally {
                  setLocating(false);
                }
              }}
              className="px-2.5 py-1.5 rounded-xl bg-[#C00A14] hover:bg-[#9B070F] text-xs font-bold flex items-center gap-1 cursor-pointer"
            >
              <LocateFixed className={`w-3.5 h-3.5 ${locating ? 'animate-spin' : ''}`} />
              GPS
            </button>
          </div>
        </div>
      </header>

      {/* Clean 4-Tab Switcher: Ruta | Incidencias | Mi Unidad (Gastos) | Emergencia */}
      <nav
        aria-label="Navegación App Choferes"
        className="sticky top-[56px] z-30 bg-white border-b border-neutral-200 shadow-xs"
      >
        <div className="max-w-xl mx-auto px-2 py-1.5 grid grid-cols-4 gap-1">
          <button
            type="button"
            onClick={() => setDriverTab('RUTA')}
            className={`py-1.5 px-1 rounded-xl text-[10px] sm:text-xs font-extrabold flex flex-col sm:flex-row items-center justify-center gap-0.5 sm:gap-1.5 transition cursor-pointer ${
              driverTab === 'RUTA'
                ? 'bg-[#0D0F12] text-white shadow-xs'
                : 'bg-neutral-100 text-neutral-700 hover:bg-neutral-200'
            }`}
          >
            <Navigation className={`w-3.5 h-3.5 shrink-0 ${driverTab === 'RUTA' ? 'text-[#E53935]' : ''}`} />
            <span>Ruta</span>
          </button>

          <button
            type="button"
            onClick={() => setDriverTab('INCIDENCIAS')}
            className={`py-1.5 px-1 rounded-xl text-[10px] sm:text-xs font-extrabold flex flex-col sm:flex-row items-center justify-center gap-0.5 sm:gap-1.5 transition cursor-pointer relative ${
              driverTab === 'INCIDENCIAS'
                ? 'bg-[#0D0F12] text-white shadow-xs'
                : 'bg-neutral-100 text-neutral-700 hover:bg-neutral-200'
            }`}
          >
            <AlertTriangle
              className={`w-3.5 h-3.5 shrink-0 ${
                driverTab === 'INCIDENCIAS' ? 'text-amber-400' : 'text-amber-600'
              }`}
            />
            <span>
              Incidencias{novedades.length > 0 ? ` (${novedades.length})` : ''}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setDriverTab('MI_UNIDAD')}
            className={`py-1.5 px-1 rounded-xl text-[10px] sm:text-xs font-extrabold flex flex-col sm:flex-row items-center justify-center gap-0.5 sm:gap-1.5 transition cursor-pointer ${
              driverTab === 'MI_UNIDAD'
                ? 'bg-[#0D0F12] text-white shadow-xs'
                : 'bg-neutral-100 text-neutral-700 hover:bg-neutral-200'
            }`}
          >
            <Wrench
              className={`w-3.5 h-3.5 shrink-0 ${
                driverTab === 'MI_UNIDAD' ? 'text-[#E53935]' : 'text-neutral-600'
              }`}
            />
            <span>Mi Unidad</span>
          </button>

          <button
            type="button"
            onClick={() => setDriverTab('EMERGENCIA')}
            className={`py-1.5 px-1 rounded-xl text-[10px] sm:text-xs font-extrabold leading-tight flex flex-col sm:flex-row items-center justify-center gap-0.5 sm:gap-1 text-center transition cursor-pointer ${
              driverTab === 'EMERGENCIA'
                ? 'bg-[#C00A14] text-white shadow-xs'
                : 'bg-red-50 text-[#C00A14] border border-red-200 hover:bg-red-100'
            }`}
          >
            <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
            <span>Emergencia</span>
          </button>
        </div>
      </nav>

      <main className="max-w-xl mx-auto px-3.5 pt-3.5 pb-6 space-y-3.5">
        {installEvent && (
          <button
            type="button"
            onClick={async () => {
              await installEvent.prompt();
              await installEvent.userChoice;
              setInstallEvent(null);
            }}
            className="w-full py-2.5 px-3 rounded-xl bg-[#0D0F12] text-white border border-[#C00A14] text-xs font-extrabold flex items-center justify-center gap-2 cursor-pointer"
          >
            <Download className="w-4 h-4 text-[#E53935]" />
            Instalar en pantalla de inicio (trabaja sin internet)
          </button>
        )}

        {/* Phase 2 Offline Sync Outbox Banner */}
        {offlineQueue.length > 0 && (
          <div className="rounded-2xl bg-amber-50 border-2 border-amber-400 p-3.5 flex items-center justify-between gap-3">
            <div className="text-xs text-amber-950">
              <div className="font-extrabold">
                📡 {offlineQueue.length} registro(s) guardados en modo offline
              </div>
              <div className="text-[11px] opacity-85">
                {isOnline
                  ? 'Señal detectada — presiona Sincronizar para enviar a Codizulca.'
                  : 'Sin cobertura aún. Se enviarán en Fase 2 al recuperar señal.'}
              </div>
            </div>
            <button
              type="button"
              disabled={syncingQueue || !isOnline}
              onClick={() => void flushOfflineQueue(false)}
              className="px-3.5 py-2 rounded-xl bg-[#C00A14] hover:bg-[#9B070F] disabled:opacity-50 text-white text-xs font-extrabold flex items-center gap-1.5 shrink-0 cursor-pointer"
            >
              <CloudUpload className="w-4 h-4" />
              {syncingQueue ? 'Enviando...' : 'Sincronizar'}
            </button>
          </div>
        )}

        {usingOfflineCache && (
          <div className="rounded-xl bg-neutral-900 text-neutral-100 px-3.5 py-2 text-[11px] font-semibold flex items-center gap-2">
            <WifiOff className="w-3.5 h-3.5 text-amber-400 shrink-0" />
            Trabajando con copia offline guardada en tu celular. El GPS satelital sigue activo.
          </div>
        )}

        {isPreview && (
          <div className="rounded-xl bg-amber-50 border border-amber-300 px-3.5 py-2 text-xs text-amber-950 font-semibold flex items-center justify-between gap-2">
            <span>
              {isDemoMode
                ? 'Modo Demostración (Datos de Prueba) · Los 4 módulos muestran información operativa de ejemplo sin afectar la base de datos.'
                : 'Vista previa de ruta del Simulador. Confirma la ruta para activarla en la App Choferes con guardado directo en Supabase.'}
            </span>
            {demoMode && token === 'app' && (
              <button
                type="button"
                onClick={exitDemoRoute}
                className="px-2.5 py-1 rounded-lg bg-[#0D0F12] text-white text-[11px] font-extrabold shrink-0 cursor-pointer"
              >
                Salir Demo
              </button>
            )}
          </div>
        )}

        {/* TAB 4: EN CASO DE EMERGENCIA (Botón SOS Pánico + Radar Offline + Red Nacional) */}
        {driverTab === 'EMERGENCIA' && (
          <DriverSosPanel
            sessionToken={
              isDemoMode || driverSession?.isAdminMaster
                ? null
                : driverSession?.session_token || null
            }
            driverId={
              driverSession?.isAdminMaster ? null : driverSession?.driver.id ?? route.chofer_id ?? null
            }
            driverName={driverSession?.driver.nombre || route.chofer}
            driverPhone={driverSession?.driver.telefono || ''}
            currentPlaca={route.camion_placa || driverSession?.driver.placa_habitual || null}
            currentRutaId={isDemoMode ? null : route.id ?? null}
            currentZonaCodigo={route.zona_codigo || ''}
            currentTrayecto={route.trayecto_label || ''}
            fallbackStopCoords={(() => {
              const withGps = stops.find((s) => s.latitud !== null && s.longitud !== null);
              return withGps && withGps.latitud !== null && withGps.longitud !== null
                ? { lat: withGps.latitud, lng: withGps.longitud }
                : null;
            })()}
            isOnline={isOnline}
            onEnqueueOfflineSos={handleEnqueueOfflineSos}
            onNotify={showToast}
          />
        )}

        {/* TAB 3: MI UNIDAD — GASTOS OPERATIVOS (Gasolina/Gasoil + Cauchos Foto IA + Repuestos/Cambio Reciente) */}
        {driverTab === 'MI_UNIDAD' && (
          <div className="space-y-3.5">
            <div className="rounded-2xl bg-[#0D0F12] text-white p-4 border-l-4 border-[#C00A14] flex items-center justify-between gap-3">
              <div>
                <div className="text-[10px] font-extrabold uppercase tracking-wider text-[#E53935]">
                  Gastos Operativos · Sincroniza con Flota
                </div>
                <div className="text-sm font-extrabold">
                  Unidad {route.camion_placa || 'Sin placa asignada'}
                </div>
                <div className="text-[11px] text-neutral-400">
                  Combustible, inspección de cauchos y cambios recientes de repuestos (modo ligero)
                </div>
              </div>
              <Truck className="w-7 h-7 text-[#E53935] shrink-0" />
            </div>

            {!route.camion_placa ? (
              <div className="bg-white rounded-2xl border border-neutral-200 p-6 text-center text-xs text-neutral-500">
                Esta ruta no tiene una unidad de flota asignada (Retiro en Planta).
              </div>
            ) : (
              <>
                {/* 1. Combustible y Odómetro */}
                <div className="rounded-2xl bg-white border border-neutral-200 shadow-xs p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-xs font-extrabold text-[#0D0F12] flex items-center gap-1.5">
                      <Fuel className="w-4 h-4 text-[#C00A14]" />
                      1. Combustible (Gasoil / Gasolina) y Odómetro
                    </div>
                    <span className="px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 text-[9px] font-extrabold">
                      → FLOTA · GASOIL
                    </span>
                  </div>

                  <div className="grid grid-cols-3 gap-2 text-center bg-neutral-50 rounded-xl p-2.5 border border-neutral-200 text-[11px]">
                    <div>
                      <div className="text-[9px] font-bold uppercase text-neutral-500">Km Salida</div>
                      <div className="font-extrabold text-[#0D0F12]">
                        {route.km_salida ? `${Number(route.km_salida).toLocaleString()} km` : '—'}
                      </div>
                    </div>
                    <div>
                      <div className="text-[9px] font-bold uppercase text-neutral-500">
                        {route.tipo_combustible || startFuelType}
                      </div>
                      <div className="font-extrabold text-[#C00A14]">
                        {route.litros_salida || route.litros_recargados
                          ? `${+(
                              Number(route.litros_salida || 0) + Number(route.litros_recargados || 0)
                            ).toFixed(1)} L`
                          : '—'}
                      </div>
                    </div>
                    <div>
                      <div className="text-[9px] font-bold uppercase text-neutral-500">Km Regreso</div>
                      <div className="font-extrabold text-emerald-700">
                        {route.km_regreso ? `${Number(route.km_regreso).toLocaleString()} km` : 'Pend.'}
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        setFuelReturnModal({
                          momento: 'RECARGA_RUTA',
                          kmOdometro: route.km_salida ? String(route.km_salida) : '',
                          litros: '',
                          costoUsd: '',
                          estacion: '',
                          notas: '',
                        })
                      }
                      className="py-2.5 px-3 rounded-xl border border-neutral-300 hover:border-[#0D0F12] bg-white text-[#0D0F12] text-xs font-extrabold flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Fuel className="w-3.5 h-3.5 text-amber-600" />
                      Recarga en Ruta
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setFuelReturnModal({
                          momento: 'REGRESO',
                          kmOdometro: route.km_regreso
                            ? String(route.km_regreso)
                            : route.km_salida
                            ? String(route.km_salida)
                            : '',
                          litros: '',
                          costoUsd: '',
                          estacion: 'CEDI Codizulca',
                          notas: '',
                        })
                      }
                      className="py-2.5 px-3 rounded-xl bg-[#0D0F12] hover:bg-neutral-800 text-white text-xs font-extrabold flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Flag className="w-3.5 h-3.5 text-emerald-400" />
                      {route.km_regreso ? 'Editar Regreso' : 'Regreso al CEDI'}
                    </button>
                  </div>
                </div>

                {/* 2. Cauchos (Holograma + Foto IA) */}
                <div className="rounded-2xl bg-white border border-neutral-200 shadow-xs p-4 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-xs font-extrabold text-[#0D0F12] flex items-center gap-1.5">
                      <Camera className="w-4 h-4 text-[#C00A14]" />
                      2. Inspección de Cauchos (Foto IA)
                    </div>
                    <span className="px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 text-[9px] font-extrabold">
                      → FLOTA · CAUCHOS
                    </span>
                  </div>
                  <p className="text-[11px] text-neutral-500">
                    Toca la posición del caucho en el holograma, toma una foto ligera y actualiza su
                    estado directamente en el tablero de Flota.
                  </p>
                  <button
                    type="button"
                    onClick={() => setTireModalOpen(true)}
                    className="w-full py-2.5 px-3.5 rounded-xl bg-[#0D0F12] hover:bg-neutral-800 text-white text-xs font-extrabold flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Camera className="w-4 h-4 text-[#E53935]" />
                    Abrir Holograma y Foto de Cauchos{' '}
                    {driverTiresSession.length > 0 ? `(${driverTiresSession.length}/7)` : ''}
                  </button>
                </div>

                {/* 3. Repuestos, Taller y Cambios Recientes (Descarte de fallas) */}
                <div className="rounded-2xl bg-white border border-neutral-200 shadow-xs p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-xs font-extrabold text-[#0D0F12] flex items-center gap-1.5">
                      <Wrench className="w-4 h-4 text-[#C00A14]" />
                      3. Repuestos, Taller y Cambios Recientes
                    </div>
                    <span className="px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 text-[9px] font-extrabold">
                      → FLOTA · REPUESTOS
                    </span>
                  </div>
                  <p className="text-[11px] text-neutral-500">
                    Registra gastos de repuestos o anota un <b>cambio reciente realizado</b> (ej. base
                    de motor) para descartar fallas repetitivas si vuelve a romperse.
                  </p>

                  <button
                    type="button"
                    onClick={() =>
                      setPartModal({
                        categoria: 'MOTOR',
                        repuesto: '',
                        kmActual: String(
                          route.km_regreso || route.km_salida || route.truck_km_actual || ''
                        ),
                        costoUsd: '',
                        proveedorTaller: '',
                        cambioReciente: true,
                        observacionCambioReciente: '',
                        notas: '',
                      })
                    }
                    className="w-full py-2.5 px-3.5 rounded-xl bg-[#C00A14] hover:bg-[#9B070F] text-white text-xs font-extrabold flex items-center justify-center gap-1.5 shadow-sm cursor-pointer"
                  >
                    <Wrench className="w-4 h-4" />
                    Registrar Repuesto / Cambio Reciente
                  </button>

                  {driverPartsSession.length > 0 && (
                    <div className="space-y-1.5 pt-1">
                      {driverPartsSession.map((pt) => (
                        <div
                          key={pt.id}
                          className="rounded-xl bg-neutral-50 border border-neutral-200 px-3 py-2 text-xs space-y-0.5"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-extrabold text-[#0D0F12]">{pt.repuesto}</span>
                            {pt.cambio_reciente && (
                              <span className="px-1.5 py-0.2 rounded-full bg-amber-100 border border-amber-300 text-amber-950 text-[9px] font-extrabold">
                                CAMBIO RECIENTE
                              </span>
                            )}
                          </div>
                          {pt.observacion_cambio_reciente && (
                            <div className="text-[11px] font-semibold text-amber-900">
                              Descarte: {pt.observacion_cambio_reciente}
                            </div>
                          )}
                          <div className="text-[10px] text-neutral-500">
                            {pt.categoria.replace(/_/g, ' ')} · {pt.km_ultimo_cambio.toLocaleString()} km
                            {pt.costo_usd > 0 ? ` · $${pt.costo_usd.toFixed(2)}` : ''}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        )}

        {/* TAB 2: INCIDENCIAS / NOVEDADES (Solo novedades de clientes/carga con hasta 3 fotos ligeras) */}
        {driverTab === 'INCIDENCIAS' && (
          <div className="space-y-3.5">
            <div className="bg-white rounded-2xl border border-neutral-200 shadow-sm p-4 space-y-3">
              <div>
                <div className="text-sm font-extrabold text-[#0D0F12] flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 text-[#C00A14]" />
                  Novedades e Incidencias de Clientes / Carga
                </div>
                <p className="text-[11px] text-neutral-500 mt-0.5">
                  Reporta clientes cerrados, devoluciones, espera o problemas de entrega con hasta 3
                  fotos ligeras en la nube. Funciona incluso sin internet.
                </p>
              </div>

              <button
                type="button"
                onClick={() =>
                  setNovedadModal({
                    stop: null,
                    tipo: 'CLIENTE_CERRADO',
                    descripcion: '',
                    includeGps: false,
                    photos: [],
                  })
                }
                className="w-full py-3 px-3.5 rounded-xl bg-[#C00A14] hover:bg-[#9B070F] text-white text-xs font-extrabold flex items-center justify-center gap-1.5 shadow-sm cursor-pointer transition"
              >
                <MessageSquarePlus className="w-4 h-4" />
                Reportar Incidencia (Hasta 3 Fotos)
              </button>

              {/* Quick 1-tap client shortcut chips */}
              {stops.length > 0 && (
                <div className="pt-2 border-t border-neutral-100 space-y-1.5">
                  <div className="text-[10px] font-extrabold uppercase tracking-wider text-neutral-500">
                    Reportar novedad rápida sobre una parada:
                  </div>
                  <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto">
                    {stops.map((st, idx) => (
                      <button
                        key={`inc-stop-${st.pedido_id}`}
                        type="button"
                        onClick={() =>
                          setNovedadModal({
                            stop: st,
                            tipo: 'CLIENTE_CERRADO',
                            descripcion: '',
                            includeGps: false,
                            photos: [],
                          })
                        }
                        className="px-2.5 py-1 rounded-lg bg-neutral-100 hover:bg-amber-100 border border-neutral-200 hover:border-amber-300 text-[10px] font-bold text-[#0D0F12] truncate max-w-[200px] cursor-pointer transition"
                      >
                        #{idx + 1} · {st.cliente}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Logged Novedades List */}
            <div className="bg-white rounded-2xl border border-neutral-200 shadow-sm p-4 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="text-xs font-extrabold text-[#0D0F12] flex items-center gap-1.5">
                  <AlertTriangle className="w-4 h-4 text-[#C00A14]" />
                  Incidencias Registradas ({novedades.length})
                </div>
                <span className="text-[10px] font-bold text-neutral-500">
                  Cae en Historial → Incidencias en Ruta
                </span>
              </div>

              {novedades.length === 0 ? (
                <div className="rounded-xl bg-neutral-50 border border-dashed border-neutral-200 p-6 text-center text-xs text-neutral-500">
                  Sin incidencias registradas en esta ruta. Presiona{' '}
                  <b>Reportar Incidencia</b> arriba cuando ocurra cualquier novedad.
                </div>
              ) : (
                <div className="space-y-2">
                  {novedades.map((nov) => (
                    <div
                      key={nov.id}
                      className="rounded-xl bg-amber-50/70 border border-amber-200 px-3 py-2.5 text-xs space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-extrabold text-[#C00A14] truncate">
                          {NOVEDAD_LABELS[nov.tipo_novedad] || nov.tipo_novedad}
                          {nov.cliente ? ` · ${nov.cliente}` : ' · Ruta General'}
                        </span>
                        <span
                          className={`px-1.5 py-0.2 rounded-full text-[9px] font-extrabold shrink-0 ${
                            nov.pendingSync
                              ? 'bg-amber-200 text-amber-950'
                              : 'bg-emerald-100 text-emerald-800'
                          }`}
                        >
                          {nov.pendingSync ? 'PEND. SYNC' : 'ENVIADA'}
                        </span>
                      </div>
                      {nov.descripcion && <div className="text-neutral-700">{nov.descripcion}</div>}
                      {nov.foto_urls && nov.foto_urls.length > 0 && (
                        <div className="flex items-center gap-1.5 pt-1">
                          {nov.foto_urls.slice(0, MAX_INCIDENT_PHOTOS).map((url, idx) => (
                            <a
                              key={`${nov.id}-ph-${idx}`}
                              href={url}
                              target="_blank"
                              rel="noreferrer"
                              className="w-12 h-12 rounded-lg overflow-hidden border border-amber-300 bg-white shrink-0 block"
                              title={`Ver foto ${idx + 1}`}
                            >
                              <img
                                src={url}
                                alt={`Evidencia ${idx + 1}`}
                                loading="lazy"
                                className="w-full h-full object-cover"
                              />
                            </a>
                          ))}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB 1: RUTA (100% enfocada en entregas, croquis y secuencia — limpia y sin recarga) */}
        {driverTab === 'RUTA' && (
          <>
        {/* Summary & Progress */}
        <div className="bg-white rounded-2xl border border-neutral-200 shadow-sm p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <div className="text-[11px] font-bold uppercase text-neutral-500">
                {route.codigo_registro} · {route.fecha_despacho}
              </div>
              <div className="text-base font-extrabold text-[#0D0F12] flex items-center gap-1.5 mt-0.5">
                <Truck className="w-4 h-4 text-[#C00A14]" />
                {route.camion_placa || 'RETIRO'} · {route.perfil_termico}
              </div>
            </div>
            <button
              type="button"
              onClick={() => void loadRoute(selectedToken)}
              className="p-2 rounded-xl border border-neutral-200 text-neutral-600 hover:text-[#0D0F12] cursor-pointer"
              title="Actualizar ruta"
            >
              <RefreshCw className="w-4 h-4" />
            </button>
          </div>

          <div className="grid grid-cols-3 gap-2 text-center bg-neutral-50 rounded-xl p-2.5 border border-neutral-200">
            <div>
              <div className="text-[10px] font-bold uppercase text-neutral-500">Paradas</div>
              <div className="text-base font-extrabold text-[#0D0F12]">
                {stats.uniqueStopsDone}/{stats.uniqueStopsTotal}
              </div>
              {stats.total !== stats.uniqueStopsTotal && (
                <div className="text-[9px] font-semibold text-neutral-500 leading-none">
                  {stats.done}/{stats.total} ped.
                </div>
              )}
            </div>
            <div>
              <div className="text-[10px] font-bold uppercase text-neutral-500">Cajas</div>
              <div className="text-base font-extrabold text-[#0D0F12]">{route.total_cajas}</div>
            </div>
            <div>
              <div className="text-[10px] font-bold uppercase text-neutral-500">Peso</div>
              <div className="text-base font-extrabold text-[#0D0F12]">
                {Number(route.peso_total_kg).toLocaleString()} kg
              </div>
            </div>
          </div>

          <div>
            <div className="flex justify-between text-[11px] font-bold mb-1">
              <span className="text-neutral-600">
                Avance ({stats.verified}/{stats.total} clientes con GPS verificado)
              </span>
              <span className="text-[#C00A14]">{pctDone}%</span>
            </div>
            <div className="w-full h-2.5 rounded-full bg-neutral-200 overflow-hidden">
              <div
                className="h-full bg-emerald-600 rounded-full transition-all"
                style={{ width: `${pctDone}%` }}
              />
            </div>
          </div>

          {route.notas && (
            <div className="text-xs bg-neutral-50 border border-neutral-200 rounded-xl p-2.5 text-neutral-700">
              <b>Indicaciones:</b> {route.notas}
            </div>
          )}
        </div>

        {/* Route Acceptance Gate: Driver enters start km & fuel and accepts route */}
        {!isRouteAccepted ? (
          <div className="rounded-2xl bg-[#0D0F12] text-white border-2 border-[#C00A14] p-4 shadow-lg space-y-3.5">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-[#C00A14]/20 border border-[#C00A14] flex items-center justify-center shrink-0">
                <BellRing className="w-5 h-5 text-[#E53935]" />
              </div>
              <div className="space-y-1">
                <div className="text-[10px] font-extrabold uppercase tracking-wider text-[#E53935]">
                  Nueva Ruta Asignada · Pendiente por Aceptar
                </div>
                <h2 className="text-sm font-extrabold leading-snug">
                  Registra combustible y odómetro de salida para iniciar tus {stops.length} entregas
                </h2>
                <p className="text-[11px] text-neutral-300 leading-relaxed">
                  Estos datos de tu unidad (<b>{route.camion_placa || 'RETIRO'}</b>) se sincronizan
                  automáticamente con <b>Flota → Gastos Operativos</b> para medir el rendimiento ida
                  y vuelta.
                </p>
              </div>
            </div>

            {route.camion_placa && (
              <div className="rounded-xl bg-white/10 border border-white/15 p-3 space-y-2.5 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-extrabold uppercase tracking-wider text-amber-300 flex items-center gap-1">
                    <Fuel className="w-3.5 h-3.5" />
                    Control de Salida (Sincroniza con Flota)
                  </span>
                  <div className="flex rounded-lg overflow-hidden border border-white/20 text-[10px] font-extrabold">
                    <button
                      type="button"
                      onClick={() => setStartFuelType('GASOIL')}
                      className={`px-2 py-0.5 cursor-pointer ${
                        startFuelType === 'GASOIL' ? 'bg-[#C00A14] text-white' : 'text-neutral-300'
                      }`}
                    >
                      Gasoil
                    </button>
                    <button
                      type="button"
                      onClick={() => setStartFuelType('GASOLINA')}
                      className={`px-2 py-0.5 cursor-pointer ${
                        startFuelType === 'GASOLINA'
                          ? 'bg-[#C00A14] text-white'
                          : 'text-neutral-300'
                      }`}
                    >
                      Gasolina
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[10px] font-bold text-neutral-300 mb-1 flex items-center gap-1">
                      <Gauge className="w-3 h-3 text-amber-300" />
                      Kilometraje Salida (km)
                    </label>
                    <input
                      type="number"
                      min={0}
                      inputMode="numeric"
                      value={startKmInput}
                      onChange={(e) => setStartKmInput(e.target.value)}
                      placeholder={
                        route.truck_km_actual && route.truck_km_actual > 0
                          ? `Últ: ${route.truck_km_actual}`
                          : 'Ej. 124500'
                      }
                      className="w-full px-2.5 py-2 rounded-xl bg-white text-[#0D0F12] text-sm font-extrabold focus:outline-none focus:ring-2 focus:ring-[#C00A14]"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-neutral-300 mb-1 flex items-center gap-1">
                      <Fuel className="w-3 h-3 text-emerald-300" />
                      {startFuelType === 'GASOIL' ? 'Gasoil' : 'Gasolina'} Cargado (L)
                    </label>
                    <input
                      type="number"
                      min={0}
                      step="0.5"
                      inputMode="decimal"
                      value={startLitersInput}
                      onChange={(e) => setStartLitersInput(e.target.value)}
                      placeholder="Ej. 85"
                      className="w-full px-2.5 py-2 rounded-xl bg-white text-[#0D0F12] text-sm font-extrabold focus:outline-none focus:ring-2 focus:ring-[#C00A14]"
                    />
                  </div>
                </div>

                <div>
                  <CorridorCityPicker
                    compact
                    dark
                    label="Trayecto (Occidente · Centro · Capital)"
                    value={startTrayectoInput}
                    onChange={(formatted) => setStartTrayectoInput(formatted)}
                  />
                </div>
              </div>
            )}

            <button
              type="button"
              disabled={acceptingRoute}
              onClick={() => void handleAcceptRoute()}
              className="w-full py-3 px-4 rounded-xl bg-[#C00A14] hover:bg-[#9B070F] disabled:opacity-60 text-white text-sm font-extrabold flex items-center justify-center gap-2 shadow-md shadow-[#C00A14]/30 cursor-pointer transition"
            >
              <PlayCircle className="w-5 h-5" />
              {acceptingRoute ? 'Aceptando y sincronizando...' : 'Aceptar Ruta e Iniciar Entregas'}
            </button>
          </div>
        ) : (
          <div className="rounded-xl bg-emerald-50 border border-emerald-300 px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs text-emerald-900 font-bold">
            <span className="inline-flex items-center gap-1.5">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              Ruta aceptada · Trazado de entregas activo
            </span>
            {acceptedTimeLabel && (
              <span className="text-[11px] font-extrabold text-emerald-700">
                {acceptedTimeLabel}
              </span>
            )}
          </div>
        )}

        {/* Interactive Croquis Map */}
        <div className="bg-white rounded-2xl border border-neutral-200 shadow-sm overflow-clip">
          <div className="px-3.5 py-2.5 bg-[#0D0F12] text-white flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs font-bold">
              <MapPin className="w-4 h-4 text-[#E53935]" />
              Croquis del Día ({stats.uniqueStopsTotal}{' '}
              {stats.uniqueStopsTotal === 1 ? 'parada' : 'paradas'}
              {stats.total !== stats.uniqueStopsTotal ? ` · ${stats.total} ped.` : ''})
            </div>
            <a
              href={fullMapsUrl}
              target="_blank"
              rel="noreferrer"
              className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold inline-flex items-center gap-1"
            >
              <Navigation className="w-3 h-3" />
              Ruta en Maps
            </a>
          </div>
          <div ref={mapElRef} className="w-full h-[300px]" />
        </div>

        {/* Stop-by-Stop Checklist Cards */}
        <div className="space-y-3">
          <h3 className="text-xs font-extrabold uppercase tracking-wider text-neutral-600 px-1 flex items-center gap-1.5">
            <Package className="w-3.5 h-3.5 text-[#C00A14]" />
            Orden de Entrega ({stats.uniqueStopsTotal}{' '}
            {stats.uniqueStopsTotal === 1 ? 'parada' : 'paradas'}
            {stats.total !== stats.uniqueStopsTotal ? ` · ${stats.total} pedidos` : ''})
          </h3>

          {stops.map((st, idx) => {
            const isDone = st.estado === 'ENTREGADO' || st.gps_estado !== 'PENDIENTE';
            const alreadyVerifiedInDb = Boolean(st.gps_verificado_chofer);
            const navDest =
              st.latitud !== null && st.longitud !== null
                ? `${st.latitud.toFixed(6)},${st.longitud.toFixed(6)}`
                : encodeURIComponent(`${st.cliente}, ${st.ciudad}, Venezuela`);
            const stopMapsUrl = `https://www.google.com/maps/dir/?api=1&destination=${navDest}&travelmode=driving`;

            return (
              <div
                key={st.pedido_id}
                className={`bg-white rounded-2xl border shadow-sm p-4 space-y-3 ${
                  st.pendingSync
                    ? 'border-amber-400 bg-amber-50/30'
                    : isDone
                    ? 'border-emerald-300 bg-emerald-50/25'
                    : 'border-neutral-200'
                }`}
              >
                <div className="flex items-start justify-between gap-2.5">
                  <button
                    type="button"
                    onClick={() => focusStopOnMap(st)}
                    className="flex items-start gap-2.5 min-w-0 text-left cursor-pointer group"
                    title="Ver globito de este cliente en el mapa"
                  >
                    <div
                      className={`w-8 h-8 rounded-full text-white font-extrabold text-xs flex items-center justify-center shrink-0 mt-0.5 shadow-xs group-hover:scale-105 transition ${
                        st.pendingSync ? 'bg-amber-600' : isDone ? 'bg-emerald-600' : 'bg-[#C00A14]'
                      }`}
                    >
                      {isDone ? '✓' : idx + 1}
                    </div>
                    <div className="min-w-0">
                      <div className="font-extrabold text-sm text-[#0D0F12] leading-snug group-hover:text-[#C00A14] transition">
                        {st.cliente}
                      </div>
                      <div className="text-xs text-neutral-500">
                        {st.ciudad} · Ped. <b>{st.nro_pedido}</b>
                        {st.cod_cliente ? ` · Cód. ${st.cod_cliente}` : ''}
                      </div>
                    </div>
                  </button>

                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold shrink-0 border ${
                      st.pendingSync
                        ? 'bg-amber-100 text-amber-900 border-amber-300'
                        : alreadyVerifiedInDb
                        ? 'bg-emerald-100 text-emerald-800 border-emerald-200'
                        : st.gps_source === 'CLIENT_GPS'
                        ? 'bg-sky-50 text-sky-800 border-sky-200'
                        : 'bg-red-50 text-[#C00A14] border-red-200'
                    }`}
                  >
                    {st.pendingSync
                      ? 'PEND. SYNC'
                      : alreadyVerifiedInDb
                      ? '✓ GPS VERIFICADO'
                      : st.gps_source === 'CLIENT_GPS'
                      ? 'VALIDAR GPS 1 VEZ'
                      : 'CAPTURAR GPS'}
                  </span>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 text-xs bg-neutral-50 rounded-xl px-3 py-2 border border-neutral-200">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span>
                      <b>{st.cajas}</b> cajas · <b>{st.peso_kg} kg</b> · {st.perfil_termico}
                    </span>
                    {(() => {
                      const ck = computeStopKeyFromFields(
                        st.cod_cliente,
                        st.cliente,
                        st.ciudad,
                        st.nro_pedido
                      );
                      const winLabel = st.ventana_eta || stopWindowByClientKey.get(ck);
                      return winLabel ? (
                        <span className="px-1.5 py-0.5 rounded bg-white border border-neutral-300 font-mono text-[10px] font-extrabold text-[#0D0F12]">
                          Ventana {winLabel}
                        </span>
                      ) : null;
                    })()}
                  </div>
                  <div className="flex items-center gap-2">
                    {st.telefono && (
                      <a
                        href={`tel:${st.telefono}`}
                        className="inline-flex items-center gap-1 font-bold text-[#C00A14]"
                      >
                        <Phone className="w-3.5 h-3.5" />
                        {st.telefono}
                      </a>
                    )}
                  </div>
                </div>

                {alreadyVerifiedInDb && (
                  <div className="text-[11px] text-emerald-800 font-semibold flex items-center gap-1.5">
                    <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                    Ubicación ya validada en base Codizulca — no requiere reenviar GPS.
                  </div>
                )}

                <div className="grid grid-cols-2 gap-2">
                  <a
                    href={stopMapsUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="py-2.5 px-3 rounded-xl border border-neutral-300 bg-white hover:border-[#0D0F12] text-[#0D0F12] text-xs font-extrabold flex items-center justify-center gap-1.5"
                  >
                    <ExternalLink className="w-3.5 h-3.5 text-emerald-700" />
                    Ir con Maps
                  </a>

                  {!isRouteAccepted ? (
                    <button
                      type="button"
                      onClick={() => void handleAcceptRoute()}
                      className="py-2.5 px-3 rounded-xl bg-neutral-100 hover:bg-red-50 border border-neutral-300 text-neutral-600 hover:text-[#C00A14] text-xs font-extrabold flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Lock className="w-3.5 h-3.5" />
                      Aceptar ruta primero
                    </button>
                  ) : isDone ? (
                    <div className="py-2.5 px-3 rounded-xl bg-emerald-100 text-emerald-900 text-xs font-extrabold flex items-center justify-center gap-1.5">
                      <CheckCircle2 className="w-4 h-4" />
                      {st.pendingSync ? 'Entregado (Offline)' : 'Entregado'}
                    </div>
                  ) : alreadyVerifiedInDb ? (
                    /* Client GPS ALREADY verified in past -> DO NOT ask for GPS again! */
                    <button
                      type="button"
                      disabled={checkingStopId === st.pedido_id}
                      onClick={() => void executeCheckin(st, null, null, false)}
                      className="py-2.5 px-3 rounded-xl bg-[#0D0F12] hover:bg-neutral-800 text-white text-xs font-extrabold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
                    >
                      <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                      Marcar Entregado
                    </button>
                  ) : (
                    /* First-time GPS validation/capture on-site (works offline via satellite!) */
                    <button
                      type="button"
                      disabled={checkingStopId === st.pedido_id}
                      onClick={() => void handleCaptureGpsAndDeliver(st)}
                      className="py-2.5 px-3 rounded-xl bg-[#C00A14] hover:bg-[#9B070F] text-white text-xs font-extrabold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
                    >
                      <LocateFixed className="w-4 h-4" />
                      {checkingStopId === st.pedido_id ? 'Leyendo GPS...' : 'Llegué · Marcar GPS'}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
          </>
        )}
      </main>

      {/* Mobile Tire Hologram & AI Camera Inspection Modal — Syncs to Flota -> Gastos Operativos -> Cauchos */}
      {tireModalOpen && route.camion_placa && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-3 overflow-y-auto">
          <div className="bg-white rounded-2xl w-full max-w-md overflow-hidden shadow-2xl my-4">
            <div className="px-4 py-3 bg-[#0D0F12] text-white flex items-center justify-between gap-2 border-b border-[#C00A14]">
              <div className="font-extrabold text-sm flex items-center gap-2">
                <Camera className="w-4 h-4 text-[#E53935]" />
                Inspección de Cauchos (Foto IA)
              </div>
              <button
                type="button"
                onClick={() => setTireModalOpen(false)}
                className="text-neutral-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form
              onSubmit={handleSubmitDriverTireInspection}
              className="p-3.5 space-y-3 text-xs max-h-[82vh] overflow-y-auto"
            >
              <div className="text-[11px] font-semibold text-neutral-600">
                1. <b>Toca el caucho exacto</b> en el camión · 2. <b>Toma la foto</b> · 3. La IA
                calcula la durabilidad y lo ubica en el holograma de <b>Flota</b>.
              </div>

              <TruckTireHologram
                compact
                placa={route.camion_placa}
                vehiculo={route.truck_vehiculo || undefined}
                truck={{
                  placa: route.camion_placa,
                  vehiculo: route.truck_vehiculo || '',
                  carroceria: route.truck_carroceria || 'CAVA',
                  clase: route.truck_clase || 'CAMION',
                  clasificacion:
                    (route.truck_clasificacion as '5TON FRIO' | '5TON SECO' | 'GASOLINA' | 'OTRO') ||
                    '5TON FRIO',
                  capacidad_kg: Number(route.truck_capacidad_kg || 5000),
                  km_actual: Number(route.km_regreso || route.km_salida || route.truck_km_actual || 0),
                }}
                kmActual={Number(route.km_regreso || route.km_salida || route.truck_km_actual || 0)}
                tires={driverTiresSession}
                selectedPosition={tirePos}
                onSelectPosition={(pos) => {
                  setTirePos(pos);
                  setTireThumb(null);
                  setTireAiResult(null);
                }}
              />

              <div className="rounded-xl bg-neutral-100 border border-neutral-200 p-3 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="text-[10px] font-bold uppercase text-neutral-500">
                      Caucho Seleccionado
                    </div>
                    <div className="font-extrabold text-sm text-[#0D0F12]">
                      {TIRE_POSITION_META[tirePos].fullLabel}
                    </div>
                  </div>
                  <label className="px-3 py-2 rounded-xl bg-[#C00A14] hover:bg-[#9B070F] text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer shrink-0">
                    <Camera className="w-3.5 h-3.5" />
                    {analyzingMobileTire ? 'Analizando...' : tireThumb ? 'Otra Foto' : 'Tomar Foto'}
                    <input
                      type="file"
                      accept="image/*"
                      capture="environment"
                      disabled={analyzingMobileTire}
                      className="hidden"
                      onChange={(ev) => {
                        const f = ev.target.files?.[0];
                        if (f) void handleDriverTirePhotoChange(f);
                        ev.target.value = '';
                      }}
                    />
                  </label>
                </div>

                {tireThumb && (
                  <div className="flex items-start gap-2.5 bg-white rounded-xl p-2 border border-neutral-200">
                    <img
                      src={tireThumb}
                      alt="Foto caucho"
                      className="w-16 h-16 rounded-lg object-cover shrink-0 border border-neutral-200"
                    />
                    <div className="text-[11px] flex-1">
                      {tireAiResult ? (
                        <div className="space-y-0.5">
                          <div className="font-extrabold text-[#0D0F12] flex items-center gap-1">
                            <Sparkles className="w-3.5 h-3.5 text-[#C00A14]" />
                            Vida útil IA: {tireAiResult.vida_util_restante_pct}% (~
                            {tireAiResult.profundidad_estimada_mm} mm)
                          </div>
                          <div className="text-neutral-600">{tireAiResult.diagnostico_tecnico}</div>
                        </div>
                      ) : (
                        <div className="text-neutral-600 font-semibold">
                          Foto capturada y comprimida lista para ubicar en{' '}
                          <b>{TIRE_POSITION_META[tirePos].shortLabel}</b> del holograma de Flota.
                        </div>
                      )}
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-3 gap-1.5">
                  {(
                    [
                      { id: 'OPTIMO', label: 'Óptimo', cls: 'bg-emerald-600 text-white border-emerald-600' },
                      { id: 'ATENCION', label: 'Atención', cls: 'bg-amber-500 text-white border-amber-500' },
                      { id: 'CAMBIO_URGENTE', label: 'Urgente', cls: 'bg-[#C00A14] text-white border-[#C00A14]' },
                    ] as const
                  ).map((st) => (
                    <button
                      key={st.id}
                      type="button"
                      onClick={() => setTireEstado(st.id)}
                      className={`py-2 rounded-xl border text-[11px] font-extrabold cursor-pointer transition ${
                        tireEstado === st.id
                          ? st.cls
                          : 'bg-white border-neutral-300 text-neutral-700'
                      }`}
                    >
                      {st.label}
                    </button>
                  ))}
                </div>

                <input
                  type="text"
                  maxLength={250}
                  value={tireNotes}
                  onChange={(e) => setTireNotes(e.target.value)}
                  placeholder="Observación breve (ej. desgaste lateral, grieta, poca banda)..."
                  className="w-full px-3 py-2 rounded-xl border border-neutral-300 bg-white text-xs"
                />
              </div>

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setTireModalOpen(false)}
                  className="px-3.5 py-2 rounded-xl border border-neutral-300 font-bold text-neutral-700 cursor-pointer"
                >
                  Cerrar
                </button>
                <button
                  type="submit"
                  disabled={savingMobileTire || analyzingMobileTire}
                  className="px-4 py-2 rounded-xl bg-[#C00A14] hover:bg-[#9B070F] disabled:opacity-60 text-white font-extrabold cursor-pointer"
                >
                  {savingMobileTire
                    ? 'Enviando...'
                    : isOnline
                    ? 'Enviar al Holograma de Flota'
                    : 'Guardar Offline'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Mid-Route Refuel / Round-Trip Return Modal — Syncs automatically to Flota -> Gastos Operativos */}
      {fuelReturnModal && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl w-full max-w-sm overflow-hidden shadow-2xl">
            <div className="px-4 py-3.5 bg-[#0D0F12] text-white flex items-center justify-between gap-2">
              <div className="font-extrabold text-sm flex items-center gap-2">
                {fuelReturnModal.momento === 'REGRESO' ? (
                  <Flag className="w-4 h-4 text-emerald-400" />
                ) : (
                  <Fuel className="w-4 h-4 text-amber-400" />
                )}
                {fuelReturnModal.momento === 'REGRESO'
                  ? 'Registrar Regreso al CEDI (Ida y Vuelta)'
                  : 'Registrar Recarga en Ruta'}
              </div>
              <button
                type="button"
                onClick={() => setFuelReturnModal(null)}
                className="text-neutral-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSubmitTripFuelReturn} className="p-4 space-y-3 text-xs">
              <div className="rounded-xl bg-neutral-100 px-3 py-2 text-neutral-700">
                Unidad: <b className="text-[#0D0F12]">{route.camion_placa}</b> · Trayecto:{' '}
                <b>{route.trayecto_label || startTrayectoInput || route.zona_codigo}</b>
                {route.km_salida && (
                  <span className="block text-[10px] text-neutral-500 mt-0.5">
                    Km de salida registrado: <b>{Number(route.km_salida).toLocaleString()} km</b> ·{' '}
                    Combustible salida: <b>{Number(route.litros_salida || 0)} L</b>
                  </span>
                )}
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[11px] font-extrabold text-neutral-600 mb-1">
                    {fuelReturnModal.momento === 'REGRESO'
                      ? 'Km de Regreso (Final) *'
                      : 'Odómetro Actual (km)'}
                  </label>
                  <input
                    type="number"
                    required={fuelReturnModal.momento === 'REGRESO'}
                    min={0}
                    inputMode="numeric"
                    value={fuelReturnModal.kmOdometro}
                    onChange={(e) =>
                      setFuelReturnModal({ ...fuelReturnModal, kmOdometro: e.target.value })
                    }
                    placeholder="Ej. 125580"
                    className="w-full px-3 py-2 rounded-xl border border-neutral-300 text-sm font-extrabold focus:outline-none focus:border-[#C00A14]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-extrabold text-neutral-600 mb-1">
                    {fuelReturnModal.momento === 'REGRESO'
                      ? 'Litros adicionales (opc.)'
                      : 'Litros Recargados *'}
                  </label>
                  <input
                    type="number"
                    required={fuelReturnModal.momento === 'RECARGA_RUTA'}
                    min={0}
                    step="0.5"
                    inputMode="decimal"
                    value={fuelReturnModal.litros}
                    onChange={(e) =>
                      setFuelReturnModal({ ...fuelReturnModal, litros: e.target.value })
                    }
                    placeholder="Ej. 45"
                    className="w-full px-3 py-2 rounded-xl border border-neutral-300 text-sm font-extrabold focus:outline-none focus:border-[#C00A14]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-2.5">
                <div>
                  <label className="block text-[11px] font-extrabold text-neutral-600 mb-1">
                    Estación / Punto
                  </label>
                  <input
                    type="text"
                    value={fuelReturnModal.estacion}
                    onChange={(e) =>
                      setFuelReturnModal({ ...fuelReturnModal, estacion: e.target.value })
                    }
                    placeholder="Ej. E/S El Tablazo"
                    className="w-full px-3 py-2 rounded-xl border border-neutral-300 text-xs"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-extrabold text-neutral-600 mb-1">
                  Observaciones (opc.)
                </label>
                <input
                  type="text"
                  maxLength={250}
                  value={fuelReturnModal.notas}
                  onChange={(e) =>
                    setFuelReturnModal({ ...fuelReturnModal, notas: e.target.value })
                  }
                  placeholder="Ej. Tráfico pesado en puente / tanque lleno al regresar"
                  className="w-full px-3 py-2 rounded-xl border border-neutral-300 text-xs"
                />
              </div>

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setFuelReturnModal(null)}
                  className="px-3.5 py-2 rounded-xl border border-neutral-300 font-bold text-neutral-700 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={savingFuelReturn}
                  className="px-4 py-2 rounded-xl bg-[#C00A14] hover:bg-[#9B070F] disabled:opacity-60 text-white font-extrabold cursor-pointer"
                >
                  {savingFuelReturn
                    ? 'Sincronizando...'
                    : isOnline
                    ? 'Guardar y Enviar a Flota'
                    : 'Guardar Offline'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Report Novedad (Incident / Remark + up to 3 lightweight cloud photos) Modal */}
      {novedadModal && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-3 sm:p-4">
          <div className="bg-white rounded-2xl w-full max-w-sm max-h-[90vh] flex flex-col overflow-hidden shadow-2xl">
            <div className="px-4 py-3.5 bg-[#0D0F12] text-white flex items-center justify-between gap-2 shrink-0">
              <div className="font-extrabold text-sm flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-[#E53935]" />
                Reportar Novedad / Incidencia
              </div>
              <button
                type="button"
                onClick={() => setNovedadModal(null)}
                className="text-neutral-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form
              onSubmit={handleSubmitNovedad}
              className="p-4 space-y-3 text-xs overflow-y-auto"
            >
              <div>
                <label className="block text-[11px] font-extrabold text-neutral-600 mb-1">
                  ¿A qué parada o cliente aplica?
                </label>
                <select
                  value={novedadModal.stop ? String(novedadModal.stop.pedido_id) : 'GENERAL'}
                  onChange={(e) => {
                    const val = e.target.value;
                    if (val === 'GENERAL') {
                      setNovedadModal({ ...novedadModal, stop: null });
                    } else {
                      const found = stops.find((s) => String(s.pedido_id) === val) || null;
                      setNovedadModal({ ...novedadModal, stop: found });
                    }
                  }}
                  className="w-full px-3 py-2 rounded-xl border border-neutral-300 bg-neutral-50 font-bold text-[#0D0F12] text-xs focus:outline-none focus:border-[#C00A14]"
                >
                  <option value="GENERAL">Ruta General ({route.codigo_sim})</option>
                  {stops.map((st, idx) => (
                    <option key={st.pedido_id} value={String(st.pedido_id)}>
                      #{idx + 1} · {st.cliente} (Ped. {st.nro_pedido})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-extrabold text-neutral-600 mb-1.5">
                  Tipo de incidencia *
                </label>
                <div className="grid grid-cols-2 gap-1.5">
                  {NOVEDAD_OPTIONS.map((opt) => {
                    const active = novedadModal.tipo === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => setNovedadModal({ ...novedadModal, tipo: opt.value })}
                        className={`px-2.5 py-2 rounded-xl border text-[11px] font-bold text-left transition cursor-pointer ${
                          active
                            ? 'bg-[#C00A14] border-[#C00A14] text-white shadow-xs'
                            : 'bg-white border-neutral-300 text-neutral-800 hover:border-[#0D0F12]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <div className="flex justify-between text-[11px] font-extrabold text-neutral-600 mb-1">
                  <label>Detalle breve (opcional)</label>
                  <span className="font-normal text-neutral-400">
                    {novedadModal.descripcion.length}/300
                  </span>
                </div>
                <textarea
                  rows={2}
                  maxLength={300}
                  value={novedadModal.descripcion}
                  onChange={(e) =>
                    setNovedadModal({ ...novedadModal, descripcion: e.target.value })
                  }
                  placeholder="Ej. Local cerrado a las 11:20 AM, devolución de 2 cajas..."
                  className="w-full p-2.5 rounded-xl border border-neutral-300 text-xs focus:outline-none focus:border-[#C00A14]"
                />
              </div>

              {/* Up to 3 Lightweight Cloud Photos (auto-compressed WebP/JPEG -> direct to Storage) */}
              <div className="rounded-xl border border-neutral-200 bg-neutral-50 p-2.5 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-[11px] font-extrabold text-[#0D0F12] flex items-center gap-1.5">
                    <Camera className="w-3.5 h-3.5 text-[#C00A14]" />
                    Fotos de evidencia ({novedadModal.photos.length}/{MAX_INCIDENT_PHOTOS})
                  </label>
                  <span className="text-[10px] font-semibold text-emerald-700">
                    Compresión ligera → Nube
                  </span>
                </div>

                {/* Hidden inputs for iOS & Android rear camera + gallery */}
                <input
                  ref={novedadCameraInputRef}
                  type="file"
                  accept="image/*"
                  capture="environment"
                  onChange={(e) => void handlePickNovedadPhotos(e.target.files)}
                  className="hidden"
                />
                <input
                  ref={novedadGalleryInputRef}
                  type="file"
                  accept="image/*"
                  multiple
                  onChange={(e) => void handlePickNovedadPhotos(e.target.files)}
                  className="hidden"
                />

                {novedadModal.photos.length < MAX_INCIDENT_PHOTOS && (
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      disabled={compressingNovedadPhotos}
                      onClick={() => novedadCameraInputRef.current?.click()}
                      className="py-2 px-2.5 rounded-xl bg-[#0D0F12] hover:bg-neutral-800 disabled:opacity-60 text-white text-[11px] font-extrabold flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Camera className="w-3.5 h-3.5 text-[#E53935]" />
                      {compressingNovedadPhotos ? 'Optimizando...' : 'Tomar Foto'}
                    </button>
                    <button
                      type="button"
                      disabled={compressingNovedadPhotos}
                      onClick={() => novedadGalleryInputRef.current?.click()}
                      className="py-2 px-2.5 rounded-xl bg-white hover:bg-neutral-100 disabled:opacity-60 text-[#0D0F12] border border-neutral-300 text-[11px] font-extrabold flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <ImagePlus className="w-3.5 h-3.5 text-[#C00A14]" />
                      Galería ({MAX_INCIDENT_PHOTOS - novedadModal.photos.length})
                    </button>
                  </div>
                )}

                {novedadModal.photos.length > 0 && (
                  <div className="grid grid-cols-3 gap-2 pt-0.5">
                    {novedadModal.photos.map((ph, idx) => (
                      <div
                        key={ph.id}
                        className="relative aspect-square rounded-xl overflow-hidden border border-neutral-300 bg-white"
                      >
                        <img
                          src={ph.previewDataUrl}
                          alt={`Foto ${idx + 1}`}
                          className="w-full h-full object-cover"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            setNovedadModal((prev) =>
                              prev
                                ? {
                                    ...prev,
                                    photos: prev.photos.filter((x) => x.id !== ph.id),
                                  }
                                : prev
                            )
                          }
                          title="Quitar foto"
                          className="absolute top-1 right-1 w-5 h-5 rounded-full bg-black/75 text-white flex items-center justify-center cursor-pointer"
                        >
                          <X className="w-3 h-3" />
                        </button>
                        <span className="absolute bottom-1 left-1 px-1.5 py-0.5 rounded bg-black/75 text-white text-[9px] font-bold">
                          {ph.sizeKb} KB
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <label className="flex items-center gap-2 text-[11px] font-semibold text-neutral-700 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={novedadModal.includeGps}
                  onChange={(e) =>
                    setNovedadModal({ ...novedadModal, includeGps: e.target.checked })
                  }
                  className="accent-[#C00A14]"
                />
                Adjuntar coordenadas GPS actuales (opcional)
              </label>

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setNovedadModal(null)}
                  className="px-3.5 py-2 rounded-xl border border-neutral-300 font-bold text-neutral-700 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={savingNovedad || compressingNovedadPhotos}
                  className="px-4 py-2 rounded-xl bg-[#C00A14] hover:bg-[#9B070F] disabled:opacity-60 text-white font-extrabold cursor-pointer"
                >
                  {savingNovedad
                    ? 'Subiendo...'
                    : isOnline
                    ? 'Guardar Incidencia'
                    : 'Guardar Offline'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Report Repuesto / Cambio Reciente Modal (Syncs directly to Flota -> Gastos Operativos -> Repuestos) */}
      {partModal && route.camion_placa && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-3 sm:p-4">
          <div className="bg-white rounded-2xl w-full max-w-sm max-h-[90vh] flex flex-col overflow-hidden shadow-2xl">
            <div className="px-4 py-3.5 bg-[#0D0F12] text-white flex items-center justify-between gap-2 shrink-0 border-b border-[#C00A14]">
              <div className="font-extrabold text-sm flex items-center gap-2">
                <Wrench className="w-4 h-4 text-[#E53935]" />
                Repuesto / Cambio Reciente ({route.camion_placa})
              </div>
              <button
                type="button"
                onClick={() => setPartModal(null)}
                className="text-neutral-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form
              onSubmit={handleSubmitDriverPart}
              className="p-4 space-y-3 text-xs overflow-y-auto"
            >
              <div>
                <label className="block text-[11px] font-extrabold text-neutral-600 mb-1">
                  Sistema / Categoría *
                </label>
                <select
                  value={partModal.categoria}
                  onChange={(e) =>
                    setPartModal({ ...partModal, categoria: e.target.value as PartCategory })
                  }
                  className="w-full px-3 py-2 rounded-xl border border-neutral-300 bg-white font-bold text-[#0D0F12] text-xs"
                >
                  <option value="MOTOR">Motor (Bases, correas, mangueras)</option>
                  <option value="TREN_DELANTERO">Tren Delantero / Suspensión</option>
                  <option value="FRENOS">Frenos</option>
                  <option value="ACEITE_FILTROS">Aceite y Filtros</option>
                  <option value="BATERIA">Batería</option>
                  <option value="TRANSMISION">Transmisión / Caja / Embrague</option>
                  <option value="CAVA_REFRIGERACION">Cava / Refrigeración</option>
                  <option value="ELECTRICO">Sistema Eléctrico</option>
                  <option value="OTRO">Otro Repuesto / Taller</option>
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-extrabold text-neutral-600 mb-1">
                  Repuesto o Trabajo Realizado *
                </label>
                <input
                  type="text"
                  required
                  maxLength={140}
                  value={partModal.repuesto}
                  onChange={(e) => setPartModal({ ...partModal, repuesto: e.target.value })}
                  placeholder="Ej. Base del motor, correa alternador, pastillas..."
                  className="w-full px-3 py-2 rounded-xl border border-neutral-300 text-xs font-bold focus:outline-none focus:border-[#C00A14]"
                />
              </div>

              {/* Cambio reciente realizado para descarte de fallas recurrentes */}
              <div className="rounded-xl border-2 border-amber-300 bg-amber-50/70 p-3 space-y-2">
                <label className="flex items-start gap-2 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={partModal.cambioReciente}
                    onChange={(e) =>
                      setPartModal({ ...partModal, cambioReciente: e.target.checked })
                    }
                    className="w-4 h-4 mt-0.5 accent-[#C00A14]"
                  />
                  <div>
                    <div className="text-[11px] font-extrabold text-amber-950">
                      Cambio reciente realizado (Descarte de fallas)
                    </div>
                    <div className="text-[10px] text-amber-900">
                      Marca esta casilla para llevar control de qué se cambió recientemente y
                      descartar si vuelve a romperse la misma pieza.
                    </div>
                  </div>
                </label>

                <div>
                  <label className="block text-[10px] font-extrabold uppercase text-amber-950 mb-1">
                    Observación de cambio reciente / descarte
                  </label>
                  <textarea
                    rows={2}
                    maxLength={300}
                    value={partModal.observacionCambioReciente}
                    onChange={(e) =>
                      setPartModal({
                        ...partModal,
                        observacionCambioReciente: e.target.value,
                      })
                    }
                    placeholder="Ej. Se cambió la base del motor hace 1 semana; si vibra o suena, revisar primero esa base..."
                    className="w-full p-2 rounded-xl border border-amber-300 bg-white text-xs focus:outline-none focus:border-[#C00A14]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[11px] font-extrabold text-neutral-600 mb-1">
                    Kilometraje (km)
                  </label>
                  <input
                    type="number"
                    min={0}
                    inputMode="numeric"
                    value={partModal.kmActual}
                    onChange={(e) => setPartModal({ ...partModal, kmActual: e.target.value })}
                    placeholder="Ej. 125400"
                    className="w-full px-3 py-2 rounded-xl border border-neutral-300 text-xs font-bold"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-extrabold text-neutral-600 mb-1">
                    Costo ($) opcional
                  </label>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    inputMode="decimal"
                    value={partModal.costoUsd}
                    onChange={(e) => setPartModal({ ...partModal, costoUsd: e.target.value })}
                    placeholder="0.00"
                    className="w-full px-3 py-2 rounded-xl border border-neutral-300 text-xs font-bold"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-extrabold text-neutral-600 mb-1">
                  Taller / Proveedor (opcional)
                </label>
                <input
                  type="text"
                  maxLength={120}
                  value={partModal.proveedorTaller}
                  onChange={(e) =>
                    setPartModal({ ...partModal, proveedorTaller: e.target.value })
                  }
                  placeholder="Ej. Taller Codizulca / Repuestos La Limpia"
                  className="w-full px-3 py-2 rounded-xl border border-neutral-300 text-xs"
                />
              </div>

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setPartModal(null)}
                  className="px-3.5 py-2 rounded-xl border border-neutral-300 font-bold text-neutral-700 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={savingPart}
                  className="px-4 py-2 rounded-xl bg-[#C00A14] hover:bg-[#9B070F] disabled:opacity-60 text-white font-extrabold cursor-pointer"
                >
                  {savingPart ? 'Guardando...' : isOnline ? 'Guardar en Flota' : 'Guardar Offline'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Confirm GPS Update Modal */}
      {gpsConfirmModal && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl w-full max-w-sm overflow-hidden shadow-2xl">
            <div className="px-4 py-3.5 bg-[#0D0F12] text-white font-extrabold text-sm flex items-center gap-2">
              <MapPin className="w-4 h-4 text-[#E53935]" />
              Confirmar GPS Único del Local
            </div>
            <div className="p-4 space-y-3 text-xs">
              <div className="font-extrabold text-sm text-[#0D0F12]">
                {gpsConfirmModal.stop.cliente}
              </div>
              <div className="rounded-xl bg-neutral-100 p-3 space-y-1">
                <div>
                  GPS satelital:{' '}
                  <b>
                    {gpsConfirmModal.lat.toFixed(5)}, {gpsConfirmModal.lng.toFixed(5)}
                  </b>{' '}
                  (±{gpsConfirmModal.acc} m)
                </div>
                {gpsConfirmModal.distMeters !== null ? (
                  <div className="text-amber-800 font-bold">
                    Distancia vs pin anterior: {gpsConfirmModal.distMeters.toLocaleString()} m.
                  </div>
                ) : (
                  <div className="text-emerald-800 font-bold">
                    Cliente sin GPS exacto en la base. ¡Solo se guardará esta única vez!
                  </div>
                )}
              </div>
              <p className="text-neutral-600">
                Una vez guardado, este cliente quedará verificado y no volverá a pedir GPS en
                próximas visitas.
              </p>

              <div className="space-y-2 pt-1">
                <button
                  type="button"
                  disabled={checkingStopId !== null}
                  onClick={() =>
                    void executeCheckin(
                      gpsConfirmModal.stop,
                      gpsConfirmModal.lat,
                      gpsConfirmModal.lng,
                      true
                    )
                  }
                  className="w-full py-2.5 px-3 rounded-xl bg-[#C00A14] hover:bg-[#9B070F] text-white font-extrabold cursor-pointer"
                >
                  Guardar GPS del Local y Marcar Entrega
                </button>
                <button
                  type="button"
                  disabled={checkingStopId !== null}
                  onClick={() =>
                    void executeCheckin(gpsConfirmModal.stop, null, null, false)
                  }
                  className="w-full py-2 px-3 rounded-xl bg-neutral-100 hover:bg-neutral-200 text-[#0D0F12] font-bold cursor-pointer"
                >
                  Solo marcar entrega (sin actualizar GPS)
                </button>
                <button
                  type="button"
                  onClick={() => setGpsConfirmModal(null)}
                  className="w-full py-1.5 text-neutral-500 font-semibold cursor-pointer"
                >
                  Cancelar
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {toast && (
        <div
          className={`fixed bottom-4 left-4 right-4 max-w-md mx-auto z-50 px-4 py-3 rounded-xl shadow-xl text-xs font-bold text-white ${
            toast.type === 'error' ? 'bg-[#C00A14]' : 'bg-[#0D0F12]'
          }`}
        >
          {toast.text}
        </div>
      )}
    </div>
  );
};
