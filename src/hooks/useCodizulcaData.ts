import { useCallback, useEffect, useMemo, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { supabase } from '../lib/supabase';
import { buildCatalogIndex, normalizeCityKey, normalizeText } from '../lib/parser';
import { CODIZULCA_DRIVERS_SEED } from '../data/codizulcaDriversSeed';
import {
  LOCAL_SOS_ALERTS_KEY,
  readLocalSosAlerts,
  writeLocalSosAlerts,
} from '../lib/sosPanic';
import type {
  EnrCamion,
  EnrCategoriaProducto,
  EnrChofer,
  EnrCiudadZona,
  EnrClienteUbicacion,
  EnrFlotaCaucho,
  EnrFlotaGasoil,
  EnrFlotaRepuesto,
  EnrFlotaSosAlerta,
  EnrInventarioMovimiento,
  EnrInventarioRepuesto,
  EnrPalabraFrio,
  EnrPedidoDb,
  EnrPedidoItemDb,
  EnrReglaConfig,
  EnrRutaDb,
  EnrRutaNovedadDb,
  EnrTrayectoEstimado,
  EnrUsuario,
  EnrZona,
  RouteStatus,
  RoutingSettings,
  SimRoute,
  UserRole,
} from '../types';

export const LOCAL_FUEL_LOGS_KEY = 'codi_local_fuel_logs_v1';
export const LOCAL_TIRE_LOGS_KEY = 'codi_local_tire_logs_v1';
export const LOCAL_PART_LOGS_KEY = 'codi_local_part_logs_v1';
export const LOCAL_TIRE_THUMBS_KEY = 'codi_local_tire_thumbs_v1';
export const LOCAL_PARTS_INVENTORY_KEY = 'codi_local_parts_inventory_v1';
export const LOCAL_PARTS_MOVEMENTS_KEY = 'codi_local_parts_movements_v1';
export const LOCAL_TRIP_ESTIMATES_KEY = 'codi_local_trip_estimates_v1';
const TRIP_ESTIMATES_CLOUD_READY_KEY = 'codi_trip_estimates_cloud_ready_v1';

function readLocalJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function writeLocalJson<T>(key: string, value: T): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // ignore quota errors
  }
}

const DRIVER_SAFE_COLS =
  'id,codigo,nombre,cedula,telefono,licencia,placa_habitual,usuario,estado,disponible,activo,notas,ultimo_acceso_at,created_at,updated_at';

export function buildDriverUsername(nombre: string, codigo: string, fallbackNum = 1): string {
  const firstRaw = String(nombre || 'chofer')
    .trim()
    .split(/\s+/)[0] || 'chofer';
  const first = firstRaw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z]/g, '')
    .toLowerCase() || 'chofer';
  const digits = String(codigo || '').replace(/[^0-9]/g, '').replace(/^0+/, '');
  const numStr = digits || String(Math.max(1, fallbackNum));
  const padded = numStr.length === 1 ? `0${numStr}` : numStr;
  return `${first}${padded}`;
}

export function translateDbError(err: unknown): string {
  if (!err || typeof err !== 'object') return 'Error inesperado al comunicar con Supabase.';
  const e = err as { code?: string; message?: string; details?: string };
  if (e.code === '23505') {
    if ((e.message || '').includes('enr_pedidos_nro_pedido_activo_uidx')) {
      return 'Uno o más pedidos de esta ruta ya fueron despachados en una ruta activa. Revisa el Historial antes de confirmar.';
    }
    if ((e.message || '').includes('enr_choferes_usuario')) {
      return 'Ese usuario de App ya está asignado a otro chofer. Elige otro nombre de usuario.';
    }
    if ((e.message || '').includes('enr_choferes_codigo')) {
      return 'Ya existe un chofer registrado con ese código.';
    }
    return 'Ya existe un registro con ese identificador único en Supabase.';
  }
  if (e.code === '42501') {
    return 'Permiso denegado por seguridad (RLS): tu rol actual no puede realizar esta operación.';
  }
  if (e.code === '23503') {
    return 'No se puede guardar o eliminar porque existe una referencia vinculada (zona, camión o ruta).';
  }
  return e.message || 'Error de base de datos.';
}

async function fetchAllClientsPaginated(): Promise<EnrClienteUbicacion[]> {
  const all: EnrClienteUbicacion[] = [];
  const pageSize = 1000;
  let from = 0;

  while (true) {
    const { data, error } = await supabase
      .from('enr_clientes_ubicacion')
      .select(
        'id,rif_cedula,cod_cliente,cliente,cliente_norm,tipo_cliente,vendedor,telefono,estado_geo,municipio,zona_codigo,latitud,longitud,max_camion_kg,updated_at'
      )
      .order('id', { ascending: true })
      .range(from, from + pageSize - 1);

    if (error) throw error;
    const rows = (data || []) as EnrClienteUbicacion[];
    all.push(...rows);
    if (rows.length < pageSize) break;
    from += pageSize;
  }

  return all;
}

export function useCodizulcaData() {
  const [session, setSession] = useState<Session | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [profile, setProfile] = useState<EnrUsuario | null>(null);
  const [profileError, setProfileError] = useState<string | null>(null);

  const [loadingData, setLoadingData] = useState(false);
  const [fleet, setFleet] = useState<EnrCamion[]>([]);
  const [drivers, setDrivers] = useState<EnrChofer[]>([]);
  const [driversTableReady, setDriversTableReady] = useState(true);
  const [zones, setZones] = useState<EnrZona[]>([]);
  const [cities, setCities] = useState<EnrCiudadZona[]>([]);
  const [coldKeywords, setColdKeywords] = useState<EnrPalabraFrio[]>([]);
  const [rules, setRules] = useState<EnrReglaConfig[]>([]);
  const [categories, setCategories] = useState<EnrCategoriaProducto[]>([]);
  const [clients, setClients] = useState<EnrClienteUbicacion[]>([]);
  const [historyRoutes, setHistoryRoutes] = useState<EnrRutaDb[]>([]);
  const [novedades, setNovedades] = useState<EnrRutaNovedadDb[]>([]);
  const [usersList, setUsersList] = useState<EnrUsuario[]>([]);
  const [fuelLogs, setFuelLogs] = useState<EnrFlotaGasoil[]>([]);
  const [tireLogs, setTireLogs] = useState<EnrFlotaCaucho[]>([]);
  const [partLogs, setPartLogs] = useState<EnrFlotaRepuesto[]>([]);
  const [fleetOpsTablesReady, setFleetOpsTablesReady] = useState(true);
  const [inventoryItems, setInventoryItems] = useState<EnrInventarioRepuesto[]>([]);
  const [inventoryMovements, setInventoryMovements] = useState<EnrInventarioMovimiento[]>([]);
  const [inventoryTablesReady, setInventoryTablesReady] = useState(true);
  const [sosAlerts, setSosAlerts] = useState<EnrFlotaSosAlerta[]>([]);
  const [sosTableReady, setSosTableReady] = useState(true);
  const [tripEstimates, setTripEstimates] = useState<EnrTrayectoEstimado[]>(() =>
    readLocalJson<EnrTrayectoEstimado[]>(LOCAL_TRIP_ESTIMATES_KEY, [])
  );
  const [tripEstimatesCloudReady, setTripEstimatesCloudReady] = useState<boolean>(
    () => localStorage.getItem(TRIP_ESTIMATES_CLOUD_READY_KEY) === '1'
  );
  const [liveSyncConnected, setLiveSyncConnected] = useState(false);
  const [lastLiveSyncAt, setLastLiveSyncAt] = useState<string | null>(null);

  const clearAllMemoryState = useCallback(() => {
    setProfile(null);
    setProfileError(null);
    setFleet([]);
    setDrivers([]);
    setDriversTableReady(true);
    setZones([]);
    setCities([]);
    setColdKeywords([]);
    setRules([]);
    setCategories([]);
    setClients([]);
    setHistoryRoutes([]);
    setNovedades([]);
    setUsersList([]);
    setFuelLogs([]);
    setTireLogs([]);
    setPartLogs([]);
    setFleetOpsTablesReady(true);
    setInventoryItems([]);
    setInventoryMovements([]);
    setInventoryTablesReady(true);
    setSosAlerts([]);
    setSosTableReady(true);
  }, []);

  const deriveFallbackDriversFromFleet = useCallback((fleetRows: EnrCamion[]): EnrChofer[] => {
    const out: EnrChofer[] = CODIZULCA_DRIVERS_SEED.map((d) => ({ ...d }));
    const seen = new Set<string>(out.map((d) => d.nombre.trim().toUpperCase()));
    const sorted = [...fleetRows].sort((a, b) => (a.chofer || '').localeCompare(b.chofer || ''));
    let idx = out.length + 1;
    for (const t of sorted) {
      const name = (t.chofer || '').trim();
      const key = name.toUpperCase();
      if (!name || ['SIN CHOFER', 'POR ASIGNAR', 'N/A', '-', 'SIN ASIGNAR'].includes(key)) continue;
      if (seen.has(key)) continue;
      seen.add(key);
      const code = `CHF-${String(idx).padStart(3, '0')}`;
      out.push({
        id: -idx,
        codigo: code,
        nombre: name.toUpperCase(),
        cedula: '',
        telefono: '',
        licencia: '5TO GRADO',
        placa_habitual: t.placa,
        usuario: buildDriverUsername(name, code, idx),
        estado: t.estado === 'EN_RUTA' ? 'EN_RUTA' : 'DISPONIBLE',
        disponible: t.estado !== 'EN_RUTA',
        activo: true,
        notas: '',
      });
      idx++;
    }
    return out;
  }, []);

  const loadAllCatalogs = useCallback(async (userRole: UserRole) => {
    setLoadingData(true);
    try {
      const [
        fleetRes,
        driversRes,
        zonesRes,
        citiesRes,
        coldRes,
        rulesRes,
        catRes,
        routesRes,
        clientsData,
      ] = await Promise.all([
        supabase.from('enr_flota_camiones').select('*').order('placa', { ascending: true }),
        supabase.from('enr_choferes').select(DRIVER_SAFE_COLS).order('codigo', { ascending: true }),
        supabase.from('enr_zonas').select('*').order('codigo', { ascending: true }),
        supabase
          .from('enr_ciudades_zonas')
          .select('*')
          .order('zona_codigo', { ascending: true })
          .order('orden_corredor', { ascending: true }),
        supabase
          .from('enr_palabras_clave_frio')
          .select('*')
          .order('palabra_clave', { ascending: true }),
        supabase.from('enr_reglas_configuracion').select('*').order('clave', { ascending: true }),
        supabase
          .from('enr_categorias_productos')
          .select('*')
          .order('prioridad', { ascending: true }),
        supabase
          .from('enr_rutas')
          .select('*')
          .order('fecha_despacho', { ascending: false })
          .order('created_at', { ascending: false })
          .limit(400),
        fetchAllClientsPaginated(),
      ]);

      if (fleetRes.error) throw fleetRes.error;
      if (zonesRes.error) throw zonesRes.error;
      if (citiesRes.error) throw citiesRes.error;
      if (coldRes.error) throw coldRes.error;
      if (rulesRes.error) throw rulesRes.error;
      if (catRes.error) throw catRes.error;
      if (routesRes.error) throw routesRes.error;

      const fleetRows = (fleetRes.data || []) as EnrCamion[];
      setFleet(fleetRows);
      if (driversRes.error) {
        // Graceful fallback before Migration 004 is applied in Supabase
        setDriversTableReady(false);
        setDrivers(deriveFallbackDriversFromFleet(fleetRows));
      } else {
        setDriversTableReady(true);
        setDrivers((driversRes.data || []) as EnrChofer[]);
      }
      setZones((zonesRes.data || []) as EnrZona[]);
      setCities((citiesRes.data || []) as EnrCiudadZona[]);
      setColdKeywords((coldRes.data || []) as EnrPalabraFrio[]);
      setRules((rulesRes.data || []) as EnrReglaConfig[]);
      setCategories((catRes.data || []) as EnrCategoriaProducto[]);
      setHistoryRoutes((routesRes.data || []) as EnrRutaDb[]);
      setClients(clientsData);

      // Load all driver-reported route incidents (novedades + cloud photo URLs)
      const novRes = await supabase
        .from('enr_ruta_novedades')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(400);
      setNovedades(novRes.error ? [] : ((novRes.data || []) as EnrRutaNovedadDb[]));

      // Load Operational Fleet Control tables (Migration 005) with graceful local fallback
      const [fuelRes, tireRes, partRes] = await Promise.all([
        supabase
          .from('enr_flota_gasoil')
          .select('*')
          .order('fecha', { ascending: false })
          .order('id', { ascending: false })
          .limit(500),
        supabase
          .from('enr_flota_cauchos')
          .select('*')
          .order('placa', { ascending: true })
          .limit(600),
        supabase
          .from('enr_flota_repuestos')
          .select('*')
          .order('fecha_cambio', { ascending: false })
          .order('id', { ascending: false })
          .limit(600),
      ]);

      if (fuelRes.error || tireRes.error || partRes.error) {
        setFleetOpsTablesReady(false);
        const localFuel = readLocalJson<EnrFlotaGasoil[]>(LOCAL_FUEL_LOGS_KEY, []);
        const localTires = readLocalJson<EnrFlotaCaucho[]>(LOCAL_TIRE_LOGS_KEY, []);
        const localParts = readLocalJson<EnrFlotaRepuesto[]>(LOCAL_PART_LOGS_KEY, []);
        setFuelLogs(localFuel);
        setTireLogs(localTires);
        setPartLogs(localParts);
      } else {
        setFleetOpsTablesReady(true);
        const thumbs = readLocalJson<Record<string, string>>(LOCAL_TIRE_THUMBS_KEY, {});
        const mergedTires = ((tireRes.data || []) as EnrFlotaCaucho[]).map((t) =>
          t.foto_thumb ? t : { ...t, foto_thumb: thumbs[`${t.placa}__${t.posicion}`] || null }
        );
        setFuelLogs((fuelRes.data || []) as EnrFlotaGasoil[]);
        setTireLogs(mergedTires);
        setPartLogs((partRes.data || []) as EnrFlotaRepuesto[]);
      }

      // Load Spare Parts Warehouse Inventory (Migration 007) with graceful local fallback
      const [invRes, movRes] = await Promise.all([
        supabase
          .from('enr_inventario_repuestos')
          .select('*')
          .order('nombre', { ascending: true })
          .limit(600),
        supabase
          .from('enr_inventario_movimientos')
          .select('*')
          .order('fecha', { ascending: false })
          .order('id', { ascending: false })
          .limit(600),
      ]);

      if (invRes.error || movRes.error) {
        setInventoryTablesReady(false);
        setInventoryItems(readLocalJson<EnrInventarioRepuesto[]>(LOCAL_PARTS_INVENTORY_KEY, []));
        setInventoryMovements(
          readLocalJson<EnrInventarioMovimiento[]>(LOCAL_PARTS_MOVEMENTS_KEY, [])
        );
      } else {
        setInventoryTablesReady(true);
        setInventoryItems((invRes.data || []) as EnrInventarioRepuesto[]);
        setInventoryMovements((movRes.data || []) as EnrInventarioMovimiento[]);
      }

      // Load active SOS Panic Alerts (Migration 008) with graceful local fallback
      const sosRes = await supabase
        .from('enr_flota_sos_alertas')
        .select('*')
        .in('estado', ['ACTIVA', 'EN_AUXILIO'])
        .order('created_at', { ascending: false })
        .limit(50);

      const localActiveSos = readLocalSosAlerts().filter(
        (a) => a.estado === 'ACTIVA' || a.estado === 'EN_AUXILIO'
      );
      if (sosRes.error) {
        setSosTableReady(false);
        setSosAlerts(localActiveSos);
      } else {
        setSosTableReady(true);
        const cloudSos = (sosRes.data || []) as EnrFlotaSosAlerta[];
        const cloudIds = new Set(cloudSos.map((a) => a.id));
        setSosAlerts([...cloudSos, ...localActiveSos.filter((l) => l.id < 0 && !cloudIds.has(l.id))]);
      }

      if (localStorage.getItem(TRIP_ESTIMATES_CLOUD_READY_KEY) === '1') {
        const estRes = await supabase
          .from('enr_trayectos_estimados')
          .select('*')
          .order('created_at', { ascending: false })
          .limit(300);
        if (!estRes.error && estRes.data) {
          const cloudRows = estRes.data as EnrTrayectoEstimado[];
          setTripEstimates(cloudRows);
          writeLocalJson(LOCAL_TRIP_ESTIMATES_KEY, cloudRows);
          setTripEstimatesCloudReady(true);
        } else {
          setTripEstimates(readLocalJson<EnrTrayectoEstimado[]>(LOCAL_TRIP_ESTIMATES_KEY, []));
        }
      } else {
        setTripEstimates(readLocalJson<EnrTrayectoEstimado[]>(LOCAL_TRIP_ESTIMATES_KEY, []));
      }

      if (userRole === 'MASTER') {
        const usersRes = await supabase
          .from('enr_usuarios')
          .select('*')
          .order('id', { ascending: true });
        if (!usersRes.error) {
          setUsersList((usersRes.data || []) as EnrUsuario[]);
        }
      } else {
        setUsersList([]);
      }
    } finally {
      setLoadingData(false);
    }
  }, [deriveFallbackDriversFromFleet]);

  const loadUserProfile = useCallback(
    async (activeSession: Session | null) => {
      if (!activeSession?.user) {
        clearAllMemoryState();
        setAuthLoading(false);
        return;
      }

      setAuthLoading(true);
      setProfileError(null);
      try {
        const { data, error } = await supabase
          .from('enr_usuarios')
          .select('*')
          .eq('auth_user_id', activeSession.user.id)
          .eq('activo', true)
          .maybeSingle();

        if (error) throw error;
        if (!data) {
          setProfile(null);
          setProfileError(
            `El usuario ${activeSession.user.email} inició sesión en Supabase, pero no tiene rol activo en enr_usuarios. Solicita al Master que te habilite.`
          );
          return;
        }

        const usr = data as EnrUsuario;
        setProfile(usr);
        await loadAllCatalogs(usr.rol);
      } catch (err) {
        setProfile(null);
        setProfileError(translateDbError(err));
      } finally {
        setAuthLoading(false);
      }
    },
    [clearAllMemoryState, loadAllCatalogs]
  );

  useEffect(() => {
    let mounted = true;
    supabase.auth.getSession().then(({ data }) => {
      if (!mounted) return;
      setSession(data.session);
      void loadUserProfile(data.session);
    });

    const { data: sub } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      setSession(nextSession);
      void loadUserProfile(nextSession);
    });

    return () => {
      mounted = false;
      sub.subscription.unsubscribe();
    };
  }, [loadUserProfile]);

  const signIn = useCallback(async (email: string, password: string) => {
    const { error } = await supabase.auth.signInWithPassword({
      email: email.trim(),
      password,
    });
    if (error) {
      if (error.message.toLowerCase().includes('invalid login')) {
        throw new Error('Correo o contraseña incorrectos.');
      }
      throw new Error(error.message);
    }
  }, []);

  const signOut = useCallback(async () => {
    await supabase.auth.signOut({ scope: 'local' });
    clearAllMemoryState();
  }, [clearAllMemoryState]);

  // Derived settings & catalog index
  const routingSettings = useMemo<RoutingSettings>(() => {
    const byKey = new Map(rules.map((r) => [r.clave, r.valor]));
    return {
      maxStopsPerTruck: Math.max(1, Number(byKey.get('max_stops_per_truck') || 26)),
      mixedConsolidationThreshold: Math.max(
        0,
        Number(
          byKey.get('mixed_consolidation_threshold') ??
            byKey.get('mixed_consolidation_threshold_kg') ??
            0.4
        )
      ),
      separateFrioSeco: (byKey.get('separate_frio_seco') || 'true') === 'true',
      consolidateAdjacentUrban: (byKey.get('consolidate_adjacent_urban') || 'true') === 'true',
      originAddress:
        byKey.get('origin_address') || 'Zona Industrial, Maracaibo, Zulia, Venezuela',
    };
  }, [rules]);

  const catalogIndex = useMemo(
    () =>
      buildCatalogIndex(
        zones,
        cities,
        clients,
        coldKeywords.filter((k) => k.activa).map((k) => k.palabra_clave),
        categories
      ),
    [zones, cities, clients, coldKeywords, categories]
  );

  // Refresh helpers
  const refreshFleet = useCallback(async () => {
    const { data, error } = await supabase
      .from('enr_flota_camiones')
      .select('*')
      .order('placa', { ascending: true });
    if (error) throw new Error(translateDbError(error));
    setFleet((data || []) as EnrCamion[]);
  }, []);

  const refreshDrivers = useCallback(async () => {
    const { data, error } = await supabase
      .from('enr_choferes')
      .select(DRIVER_SAFE_COLS)
      .order('codigo', { ascending: true });
    if (error) {
      setDriversTableReady(false);
      return;
    }
    setDriversTableReady(true);
    setDrivers((data || []) as EnrChofer[]);
  }, []);

  const refreshHistory = useCallback(async () => {
    const [routesRes, novRes] = await Promise.all([
      supabase
        .from('enr_rutas')
        .select('*')
        .order('fecha_despacho', { ascending: false })
        .order('created_at', { ascending: false })
        .limit(400),
      supabase
        .from('enr_ruta_novedades')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(400),
    ]);
    if (routesRes.error) throw new Error(translateDbError(routesRes.error));
    setHistoryRoutes((routesRes.data || []) as EnrRutaDb[]);
    if (!novRes.error) {
      setNovedades((novRes.data || []) as EnrRutaNovedadDb[]);
    }
  }, []);

  // Transactional-safe route confirmation (rolls back route row if order insert hits duplicate)
  const confirmRouteToDb = useCallback(
    async (
      route: SimRoute,
      coordinador: string,
      fechaDespacho: string,
      notas: string
    ): Promise<EnrRutaDb> => {
      const codeDate = fechaDespacho.replace(/-/g, '');
      const rand = Math.floor(1000 + Math.random() * 9000);
      const codigoRegistro = `RUT-${codeDate}-${rand}`;

      // Resolve chofer_id from fixed 70-driver roster if available
      const matchedDriver =
        route.choferId && route.choferId > 0
          ? drivers.find((d) => d.id === route.choferId)
          : drivers.find(
              (d) =>
                d.id > 0 &&
                d.nombre.trim().toUpperCase() === (route.chofer || '').trim().toUpperCase()
            );

      const baseRoutePayload = {
        codigo_registro: codigoRegistro,
        codigo_sim: route.id,
        fecha_despacho: fechaDespacho,
        zona_codigo: route.zonaCodigo || 'Z-99',
        camion_placa: route.camionPlaca || null,
        chofer: route.chofer || 'SIN CHOFER',
        coordinador: coordinador.trim() || profile?.nombre || 'Coordinador',
        perfil_termico: route.perfilTermico,
        total_pedidos: route.totalPedidos,
        total_clientes: route.totalClientes,
        total_cajas: route.totalCajas,
        peso_total_kg: route.pesoTotalKg,
        ocupacion_pct: route.ocupacionPct,
        // Assigned routes start as CONFIRMADA (Pending driver acceptance in App Choferes)
        estado: 'CONFIRMADA' as RouteStatus,
        notas: notas.trim(),
        created_by: session?.user.id ?? null,
      };

      let insertedRoute: unknown = null;
      let routeErr: unknown = null;

      // Try Migration 004 payload first (chofer_id + aceptada_chofer = false)
      const extAttempt = await supabase
        .from('enr_rutas')
        .insert({
          ...baseRoutePayload,
          chofer_id: matchedDriver && matchedDriver.id > 0 ? matchedDriver.id : null,
          aceptada_chofer: false,
        })
        .select('*')
        .single();

      if (extAttempt.error) {
        const errMsg = String(extAttempt.error.message || '');
        const errCode = String(extAttempt.error.code || '');
        if (
          errCode === '42703' ||
          errCode === 'PGRST204' ||
          errMsg.includes('aceptada_chofer') ||
          errMsg.includes('chofer_id')
        ) {
          // Graceful fallback before Migration 004 is applied
          const fallbackAttempt = await supabase
            .from('enr_rutas')
            .insert(baseRoutePayload)
            .select('*')
            .single();
          insertedRoute = fallbackAttempt.data;
          routeErr = fallbackAttempt.error;
        } else {
          routeErr = extAttempt.error;
        }
      } else {
        insertedRoute = extAttempt.data;
      }

      if (routeErr || !insertedRoute) {
        throw new Error(translateDbError(routeErr));
      }

      const rutaRow = insertedRoute as EnrRutaDb;

      try {
        // Map LIFO order index
        const lifoIdxMap = new Map<string, number>();
        route.lifoLoadSequence.forEach((o, i) => lifoIdxMap.set(o.nroPedido, i + 1));

        const orderPayload = route.orders.map((o) => ({
          nro_pedido: o.nroPedido,
          archivo_origen: o.archivoOrigen,
          vendedor: o.vendedor,
          cod_cliente: o.codCliente,
          cliente: o.cliente,
          ciudad: o.displayCity,
          zona_codigo: o.zonaCodigo || 'Z-99',
          zona_auto: o.zonaAuto,
          cajas: Math.round(o.cajas),
          peso_kg: o.pesoKg,
          perfil_termico: o.perfilTermico,
          ruta_id: rutaRow.id,
          ruta_asignada: route.id,
          orden_lifo: lifoIdxMap.get(o.nroPedido) ?? null,
          subtotal: o.subtotalPedido ?? o.totalPedido,
          impuesto: o.impuestoPedido ?? 0,
          total_pedido: o.totalPedido,
          dia_visita: o.diaVisita || 'TODOS',
          estatus_s4us: o.estatusS4us || 'PENDIENTE',
          es_outlier: o.esOutlier,
          motivo_outlier: o.motivoOutlier,
          estado: 'EN_RUTA',
          fecha_carga: fechaDespacho,
        }));

        const { data: insertedOrders, error: ordErr } = await supabase
          .from('enr_pedidos')
          .insert(orderPayload)
          .select('id,nro_pedido');

        if (ordErr) throw ordErr;

        // Insert compact items if present
        const idByNro = new Map<string, number>();
        (insertedOrders || []).forEach((r: { id: number; nro_pedido: string }) =>
          idByNro.set(r.nro_pedido, r.id)
        );

        const itemRows: Omit<EnrPedidoItemDb, 'id'>[] = [];
        for (const o of route.orders) {
          const pedidoId = idByNro.get(o.nroPedido);
          if (!pedidoId || o.items.length === 0) continue;
          for (const it of o.items) {
            itemRows.push({
              pedido_id: pedidoId,
              codigo_sku: it.codigo,
              descripcion: it.descripcion,
              categoria: it.categoria,
              perfil_termico: it.perfilTermico,
              cajas: Math.round(it.cajas),
              unidades: Math.round(it.unidades),
              peso_kg: it.pesoKg,
              subtotal: it.subtotal ?? 0,
              impuesto: it.impuesto ?? 0,
              total: it.total ?? (it.subtotal ?? 0) + (it.impuesto ?? 0),
              sin_facturar_cajas: it.sinFacturarCajas ?? it.cajas,
              sin_facturar_unidades: it.sinFacturarUnidades ?? it.unidades,
            });
          }
        }

        if (itemRows.length > 0) {
          const { error: itemErr } = await supabase.from('enr_pedido_items').insert(itemRows);
          if (itemErr) throw itemErr;
        }
      } catch (innerErr) {
        // Roll back header route so no orphan record remains
        await supabase.from('enr_rutas').delete().eq('id', rutaRow.id);
        throw new Error(translateDbError(innerErr));
      }

      // Sync fleet, drivers & history immediately
      await Promise.all([refreshHistory(), refreshFleet(), refreshDrivers()]);
      return rutaRow;
    },
    [drivers, profile?.nombre, refreshDrivers, refreshFleet, refreshHistory, session?.user.id]
  );

  const updateRouteStatus = useCallback(
    async (rutaId: number, nuevoEstado: RouteStatus) => {
      const { error } = await supabase
        .from('enr_rutas')
        .update({ estado: nuevoEstado })
        .eq('id', rutaId);
      if (error) throw new Error(translateDbError(error));

      // Also sync orders status cleanly
      const orderStatus =
        nuevoEstado === 'ENTREGADA'
          ? 'ENTREGADO'
          : nuevoEstado === 'ANULADA'
          ? 'ANULADO'
          : 'EN_RUTA';
      await supabase.from('enr_pedidos').update({ estado: orderStatus }).eq('ruta_id', rutaId);

      // Reload history, fleet AND drivers (Postgres trigger automatically released/locked truck & driver!)
      await Promise.all([refreshHistory(), refreshFleet(), refreshDrivers()]);
    },
    [refreshDrivers, refreshFleet, refreshHistory]
  );

  const deleteRouteFromDb = useCallback(
    async (rutaId: number) => {
      const { error } = await supabase.from('enr_rutas').delete().eq('id', rutaId);
      if (error) throw new Error(translateDbError(error));
      await Promise.all([refreshHistory(), refreshFleet(), refreshDrivers()]);
    },
    [refreshDrivers, refreshFleet, refreshHistory]
  );

  const fetchRouteDetail = useCallback(
    async (
      rutaId: number
    ): Promise<{
      orders: EnrPedidoDb[];
      items: EnrPedidoItemDb[];
      novedades: EnrRutaNovedadDb[];
    }> => {
      const [ordRes, novRes] = await Promise.all([
        supabase
          .from('enr_pedidos')
          .select('*')
          .eq('ruta_id', rutaId)
          .order('orden_lifo', { ascending: true }),
        supabase
          .from('enr_ruta_novedades')
          .select('*')
          .eq('ruta_id', rutaId)
          .order('created_at', { ascending: false }),
      ]);
      if (ordRes.error) throw new Error(translateDbError(ordRes.error));
      const orders = (ordRes.data || []) as EnrPedidoDb[];
      // Graceful fallback if Migration 004 hasn't been applied yet
      const novedades = novRes.error ? [] : ((novRes.data || []) as EnrRutaNovedadDb[]);

      if (orders.length === 0) return { orders: [], items: [], novedades };
      const ids = orders.map((o) => o.id);
      const { data: itemData, error: itemErr } = await supabase
        .from('enr_pedido_items')
        .select('*')
        .in('pedido_id', ids);
      if (itemErr) throw new Error(translateDbError(itemErr));
      return { orders, items: (itemData || []) as EnrPedidoItemDb[], novedades };
    },
    []
  );

  const fetchAllHistoryOrders = useCallback(async (): Promise<EnrPedidoDb[]> => {
    const { data, error } = await supabase
      .from('enr_pedidos')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(5000);
    if (error) throw new Error(translateDbError(error));
    return (data || []) as EnrPedidoDb[];
  }, []);

  const fetchHistoryItemsByOrderIds = useCallback(
    async (pedidoIds: number[]): Promise<EnrPedidoItemDb[]> => {
      const cleanIds = Array.from(new Set(pedidoIds.filter((n) => Number.isFinite(n))));
      if (cleanIds.length === 0) return [];
      const allItems: EnrPedidoItemDb[] = [];
      const CHUNK = 300;
      for (let i = 0; i < cleanIds.length; i += CHUNK) {
        const slice = cleanIds.slice(i, i + CHUNK);
        const { data, error } = await supabase
          .from('enr_pedido_items')
          .select('*')
          .in('pedido_id', slice);
        if (error) throw new Error(translateDbError(error));
        if (data && data.length > 0) {
          allItems.push(...(data as EnrPedidoItemDb[]));
        }
      }
      return allItems;
    },
    []
  );

  // Ultra-lightweight query: fetches ONLY items for orders that actually had an incident (zero RAM bloat)
  const fetchIncidentOrderItems = useCallback(
    async (pedidoIds: number[]): Promise<EnrPedidoItemDb[]> => {
      const cleanIds = Array.from(new Set(pedidoIds.filter((id) => Number.isFinite(id) && id > 0)));
      if (cleanIds.length === 0) return [];
      const { data, error } = await supabase
        .from('enr_pedido_items')
        .select('*')
        .in('pedido_id', cleanIds.slice(0, 400));
      if (error) return [];
      return (data || []) as EnrPedidoItemDb[];
    },
    []
  );

  const fetchActiveDispatchedOrderNumbers = useCallback(async (): Promise<Set<string>> => {
    const { data, error } = await supabase
      .from('enr_pedidos')
      .select('nro_pedido')
      .neq('estado', 'ANULADO')
      .limit(5000);
    if (error) return new Set<string>();
    return new Set<string>(
      ((data || []) as { nro_pedido: string }[]).map((r) => String(r.nro_pedido || '').trim())
    );
  }, []);

  // Fleet CRUD
  const upsertTruck = useCallback(
    async (truck: Omit<EnrCamion, 'disponible' | 'updated_at'>) => {
      const payload = {
        ...truck,
        placa: truck.placa.trim().toUpperCase(),
        capacidad_ton: +(truck.capacidad_kg / 1000).toFixed(3),
        disponible: truck.estado === 'DISPONIBLE',
      };
      const { error } = await supabase
        .from('enr_flota_camiones')
        .upsert(payload, { onConflict: 'placa' });
      if (error) throw new Error(translateDbError(error));
      await refreshFleet();
    },
    [refreshFleet]
  );

  const deleteTruck = useCallback(
    async (placa: string) => {
      const { error } = await supabase.from('enr_flota_camiones').delete().eq('placa', placa);
      if (error) throw new Error(translateDbError(error));
      await refreshFleet();
    },
    [refreshFleet]
  );

  const markAllTrucksAvailable = useCallback(async () => {
    const { error } = await supabase
      .from('enr_flota_camiones')
      .update({ estado: 'DISPONIBLE', disponible: true })
      .neq('estado', 'DISPONIBLE');
    if (error) throw new Error(translateDbError(error));
    await refreshFleet();
  }, [refreshFleet]);

  // Driver Fixed Roster CRUD (enr_choferes) — immediate DB sync & instant App access
  const upsertDriver = useCallback(
    async (
      driver: Omit<EnrChofer, 'id' | 'disponible' | 'created_at' | 'updated_at'> & {
        id?: number;
        individualPassword?: string;
        resetToGeneralPassword?: boolean;
      }
    ): Promise<{
      id: number | null;
      codigo: string;
      nombre: string;
      usuario: string;
      activo: boolean;
      hasIndividualPassword: boolean;
    }> => {
      if (!driversTableReady) {
        throw new Error(
          'Primero ejecuta la Migración 004 (004_enr_choferes_y_aceptacion.sql) en Supabase SQL Editor para habilitar la tabla de choferes.'
        );
      }
      const cleanCode = driver.codigo.trim().toUpperCase();
      const cleanName = driver.nombre.trim().toUpperCase();
      const manualUser = (driver.usuario || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-zA-Z0-9._-]/g, '')
        .toLowerCase()
        .trim();

      const usedUsernames = new Set(
        drivers
          .filter((d) => !(driver.id && d.id === driver.id))
          .map((d) => (d.usuario || '').trim().toLowerCase())
          .filter(Boolean)
      );

      let cleanUser =
        manualUser || buildDriverUsername(cleanName, cleanCode, drivers.length + 1);
      if (!manualUser && usedUsernames.has(cleanUser)) {
        const baseLetters = cleanUser.replace(/[0-9]+$/, '') || 'chofer';
        let suffix = drivers.length + 1;
        while (usedUsernames.has(`${baseLetters}${String(suffix).padStart(2, '0')}`)) {
          suffix++;
        }
        cleanUser = `${baseLetters}${String(suffix).padStart(2, '0')}`;
      }

      const isActive = driver.estado !== 'INACTIVO' && driver.activo !== false;
      const payload = {
        codigo: cleanCode,
        nombre: cleanName,
        cedula: (driver.cedula || '').trim(),
        telefono: (driver.telefono || '').trim(),
        licencia: (driver.licencia || '5TO GRADO').trim().toUpperCase(),
        placa_habitual: driver.placa_habitual ? driver.placa_habitual.trim().toUpperCase() : null,
        usuario: cleanUser,
        estado: driver.estado,
        disponible: driver.estado === 'DISPONIBLE' && isActive,
        activo: isActive,
        notas: (driver.notas || '').trim(),
      };
      let savedId = driver.id && driver.id > 0 ? driver.id : null;
      let savedUsuario = cleanUser;
      if (savedId) {
        const { data: updatedRow, error } = await supabase
          .from('enr_choferes')
          .update(payload)
          .eq('id', savedId)
          .select('id, usuario')
          .single();
        if (error) throw new Error(translateDbError(error));
        if ((updatedRow as { usuario?: string } | null)?.usuario) {
          savedUsuario = (updatedRow as { usuario: string }).usuario;
        }
      } else {
        const { data: savedRow, error } = await supabase
          .from('enr_choferes')
          .upsert(payload, { onConflict: 'codigo' })
          .select('id, usuario')
          .single();
        if (error) throw new Error(translateDbError(error));
        savedId = (savedRow as { id?: number } | null)?.id ?? null;
        if ((savedRow as { usuario?: string } | null)?.usuario) {
          savedUsuario = (savedRow as { usuario: string }).usuario;
        }
      }

      const cleanIndividualPwd = (driver.individualPassword || '').trim();
      const shouldUpdatePwd =
        Boolean(savedId) &&
        (cleanIndividualPwd.length > 0 || driver.resetToGeneralPassword === true);

      if (savedId && shouldUpdatePwd) {
        const { data: pwdRes, error: pwdErr } = await supabase.rpc(
          'enr_admin_set_driver_password',
          {
            p_chofer_id: savedId,
            p_new_password: driver.resetToGeneralPassword ? null : cleanIndividualPwd,
          }
        );
        if (pwdErr) throw new Error(translateDbError(pwdErr));
        const parsed = pwdRes as { ok?: boolean; error?: string } | null;
        if (parsed && parsed.ok === false) {
          throw new Error(parsed.error || 'Error guardando contraseña individual.');
        }
      }

      await refreshDrivers();
      return {
        id: savedId,
        codigo: cleanCode,
        nombre: cleanName,
        usuario: savedUsuario,
        activo: isActive,
        hasIndividualPassword: cleanIndividualPwd.length > 0 && !driver.resetToGeneralPassword,
      };
    },
    [drivers, driversTableReady, refreshDrivers]
  );

  const setGeneralDriverPassword = useCallback(
    async (newPassword: string) => {
      if (!driversTableReady) {
        throw new Error(
          'Primero ejecuta la Migración 004 en Supabase SQL Editor para gestionar la contraseña general.'
        );
      }
      const { data, error } = await supabase.rpc('enr_admin_set_general_driver_password', {
        p_new_password: newPassword.trim(),
      });
      if (error) throw new Error(translateDbError(error));
      const res = data as { ok?: boolean; error?: string } | null;
      if (!res?.ok) throw new Error(res?.error || 'No se pudo actualizar la contraseña general.');
    },
    [driversTableReady]
  );

  const bulkUpsertDrivers = useCallback(
    async (
      rows: Array<{
        codigo: string;
        nombre: string;
        usuario?: string;
        cedula?: string;
        telefono?: string;
        licencia?: string;
        placa_habitual?: string | null;
        estado?: EnrChofer['estado'];
        notas?: string;
      }>
    ) => {
      if (!driversTableReady) {
        throw new Error(
          'Primero ejecuta la Migración 004 (004_enr_choferes_y_aceptacion.sql) en Supabase SQL Editor para importar los choferes.'
        );
      }
      const validPlacas = new Set(fleet.map((f) => f.placa.toUpperCase()));
      const payload = rows
        .filter((r) => r.codigo.trim() && r.nombre.trim())
        .map((r, idx) => {
          const placaClean = (r.placa_habitual || '').trim().toUpperCase();
          const st: EnrChofer['estado'] =
            r.estado && ['DISPONIBLE', 'EN_RUTA', 'PERMISO', 'INACTIVO'].includes(r.estado)
              ? r.estado
              : 'DISPONIBLE';
          const cleanCode = r.codigo.trim().toUpperCase();
          const cleanName = r.nombre.trim().toUpperCase();
          const cleanUser =
            (r.usuario || '').trim().toLowerCase() ||
            buildDriverUsername(cleanName, cleanCode, idx + 1);
          return {
            codigo: cleanCode,
            nombre: cleanName,
            usuario: cleanUser,
            cedula: (r.cedula || '').trim(),
            telefono: (r.telefono || '').trim(),
            licencia: (r.licencia || '5TO GRADO').trim().toUpperCase(),
            placa_habitual: placaClean && validPlacas.has(placaClean) ? placaClean : null,
            estado: st,
            disponible: st === 'DISPONIBLE',
            activo: st !== 'INACTIVO',
            notas: (r.notas || '').trim(),
          };
        });

      if (payload.length === 0) return 0;
      const { error } = await supabase
        .from('enr_choferes')
        .upsert(payload, { onConflict: 'codigo' });
      if (error) throw new Error(translateDbError(error));
      await refreshDrivers();
      return payload.length;
    },
    [driversTableReady, fleet, refreshDrivers]
  );

  const deleteDriver = useCallback(
    async (id: number) => {
      const { error } = await supabase.from('enr_choferes').delete().eq('id', id);
      if (error) throw new Error(translateDbError(error));
      await refreshDrivers();
    },
    [refreshDrivers]
  );

  const markAllDriversAvailable = useCallback(async () => {
    if (!driversTableReady) return;
    const { error } = await supabase
      .from('enr_choferes')
      .update({ estado: 'DISPONIBLE', disponible: true })
      .eq('estado', 'EN_RUTA');
    if (error) throw new Error(translateDbError(error));
    await refreshDrivers();
  }, [driversTableReady, refreshDrivers]);

  // Clients GPS CRUD
  const updateClientLocation = useCallback(
    async (
      id: number,
      patch: Partial<
        Pick<
          EnrClienteUbicacion,
          | 'cliente'
          | 'cod_cliente'
          | 'rif_cedula'
          | 'tipo_cliente'
          | 'vendedor'
          | 'telefono'
          | 'estado_geo'
          | 'municipio'
          | 'zona_codigo'
          | 'latitud'
          | 'longitud'
          | 'max_camion_kg'
        >
      >
    ) => {
      const payload: Record<string, unknown> = { ...patch };
      if (patch.cliente) payload.cliente_norm = normalizeText(patch.cliente);
      const { data, error } = await supabase
        .from('enr_clientes_ubicacion')
        .update(payload)
        .eq('id', id)
        .select('*')
        .single();
      if (error) throw new Error(translateDbError(error));
      const updated = data as EnrClienteUbicacion;
      setClients((prev) => prev.map((c) => (c.id === id ? updated : c)));
      return updated;
    },
    []
  );

  const createClientLocation = useCallback(
    async (
      record: Omit<EnrClienteUbicacion, 'id' | 'cliente_norm' | 'updated_at'>
    ) => {
      const { data, error } = await supabase
        .from('enr_clientes_ubicacion')
        .insert({
          ...record,
          cliente_norm: normalizeText(record.cliente),
        })
        .select('*')
        .single();
      if (error) throw new Error(translateDbError(error));
      const created = data as EnrClienteUbicacion;
      setClients((prev) => [created, ...prev]);
      return created;
    },
    []
  );

  const deleteClientLocation = useCallback(async (id: number) => {
    const { error } = await supabase.from('enr_clientes_ubicacion').delete().eq('id', id);
    if (error) throw new Error(translateDbError(error));
    setClients((prev) => prev.filter((c) => c.id !== id));
  }, []);

  // Rules, Zones, Cities, Cold Keywords CRUD
  const updateRule = useCallback(async (clave: string, valor: string) => {
    const { error } = await supabase
      .from('enr_reglas_configuracion')
      .update({ valor })
      .eq('clave', clave);
    if (error) throw new Error(translateDbError(error));
    setRules((prev) => prev.map((r) => (r.clave === clave ? { ...r, valor } : r)));
  }, []);

  const upsertZone = useCallback(async (zone: EnrZona) => {
    const { error } = await supabase.from('enr_zonas').upsert(zone, { onConflict: 'codigo' });
    if (error) throw new Error(translateDbError(error));
    setZones((prev) => {
      const exists = prev.some((z) => z.codigo === zone.codigo);
      return exists
        ? prev.map((z) => (z.codigo === zone.codigo ? zone : z))
        : [...prev, zone].sort((a, b) => a.codigo.localeCompare(b.codigo));
    });
  }, []);

  const upsertCity = useCallback(async (city: EnrCiudadZona) => {
    const payload: EnrCiudadZona = {
      ...city,
      clave_ciudad: normalizeCityKey(city.clave_ciudad || city.ciudad_mostrar),
      ciudad_mostrar: city.ciudad_mostrar.trim().toUpperCase(),
    };
    const { error } = await supabase
      .from('enr_ciudades_zonas')
      .upsert(payload, { onConflict: 'clave_ciudad' });
    if (error) throw new Error(translateDbError(error));
    setCities((prev) => {
      const exists = prev.some((c) => c.clave_ciudad === payload.clave_ciudad);
      return exists
        ? prev.map((c) => (c.clave_ciudad === payload.clave_ciudad ? payload : c))
        : [...prev, payload];
    });
  }, []);

  const deleteCity = useCallback(async (claveCiudad: string) => {
    const { error } = await supabase
      .from('enr_ciudades_zonas')
      .delete()
      .eq('clave_ciudad', claveCiudad);
    if (error) throw new Error(translateDbError(error));
    setCities((prev) => prev.filter((c) => c.clave_ciudad !== claveCiudad));
  }, []);

  const addColdKeyword = useCallback(async (keyword: string) => {
    const clean = normalizeCityKey(keyword);
    if (!clean) return;
    const { error } = await supabase
      .from('enr_palabras_clave_frio')
      .upsert({ palabra_clave: clean, activa: true }, { onConflict: 'palabra_clave' });
    if (error) throw new Error(translateDbError(error));
    setColdKeywords((prev) =>
      prev.some((k) => k.palabra_clave === clean)
        ? prev.map((k) => (k.palabra_clave === clean ? { ...k, activa: true } : k))
        : [...prev, { palabra_clave: clean, activa: true }].sort((a, b) =>
            a.palabra_clave.localeCompare(b.palabra_clave)
          )
    );
  }, []);

  const deleteColdKeyword = useCallback(async (keyword: string) => {
    const { error } = await supabase
      .from('enr_palabras_clave_frio')
      .delete()
      .eq('palabra_clave', keyword);
    if (error) throw new Error(translateDbError(error));
    setColdKeywords((prev) => prev.filter((k) => k.palabra_clave !== keyword));
  }, []);

  // Users CRUD (Master only) + Provisional Auth Password via Edge Function
  const upsertEnrUsuario = useCallback(
    async (user: {
      id?: number;
      username: string;
      nombre: string;
      email: string;
      rol: UserRole;
      activo: boolean;
      auth_user_id?: string | null;
      modulos_permitidos?: EnrUsuario['modulos_permitidos'];
      provisionalPassword?: string;
    }) => {
      const cleanUsername = user.username.trim().toLowerCase();
      const cleanEmail = user.email.trim().toLowerCase();
      const cleanProvisionalPass = (user.provisionalPassword || '').trim();

      if (cleanProvisionalPass) {
        if (cleanProvisionalPass.length < 8) {
          throw new Error('La contraseña provisional debe tener al menos 8 caracteres.');
        }
        const { data: fnData, error: fnErr } = await supabase.functions.invoke(
          'admin-manage-user',
          {
            body: {
              action: 'upsert_user_with_auth',
              id: user.id,
              username: cleanUsername,
              nombre: user.nombre.trim(),
              email: cleanEmail,
              rol: user.rol,
              activo: user.activo,
              auth_user_id: user.auth_user_id,
              modulos_permitidos: user.modulos_permitidos,
              provisionalPassword: cleanProvisionalPass,
            },
          }
        );
        if (fnErr) {
          throw new Error(fnErr.message || 'Error creando usuario con contraseña provisional.');
        }
        const parsed = (fnData || {}) as { error?: string };
        if (parsed.error) {
          throw new Error(parsed.error);
        }
      } else {
        const basePayload = {
          username: cleanUsername,
          nombre: user.nombre.trim(),
          email: cleanEmail,
          rol: user.rol,
          activo: user.activo,
          ...(user.auth_user_id !== undefined ? { auth_user_id: user.auth_user_id } : {}),
        };
        const extPayload =
          user.modulos_permitidos !== undefined
            ? { ...basePayload, modulos_permitidos: user.modulos_permitidos }
            : basePayload;

        const writeRow = async (payloadObj: Record<string, unknown>) => {
          if (user.id) {
            return supabase.from('enr_usuarios').update(payloadObj).eq('id', user.id);
          }
          return supabase.from('enr_usuarios').insert(payloadObj);
        };

        const attempt = await writeRow(extPayload);
        if (attempt.error) {
          const msg = String(attempt.error.message || '');
          const code = String(attempt.error.code || '');
          if (code === '42703' || code === 'PGRST204' || msg.includes('modulos_permitidos')) {
            const fallback = await writeRow(basePayload);
            if (fallback.error) throw new Error(translateDbError(fallback.error));
          } else {
            throw new Error(translateDbError(attempt.error));
          }
        }
      }

      const { data } = await supabase
        .from('enr_usuarios')
        .select('*')
        .order('id', { ascending: true });
      if (data) setUsersList(data as EnrUsuario[]);
    },
    []
  );

  const setUserProvisionalPassword = useCallback(
    async (userId: number, provisionalPassword: string) => {
      const cleanPass = provisionalPassword.trim();
      if (cleanPass.length < 8) {
        throw new Error('La contraseña provisional debe tener al menos 8 caracteres.');
      }
      const { data: fnData, error: fnErr } = await supabase.functions.invoke('admin-manage-user', {
        body: {
          action: 'set_provisional_password',
          userId,
          provisionalPassword: cleanPass,
        },
      });
      if (fnErr) {
        throw new Error(fnErr.message || 'No se pudo asignar la contraseña provisional.');
      }
      const parsed = (fnData || {}) as { error?: string };
      if (parsed.error) {
        throw new Error(parsed.error);
      }

      const { data } = await supabase
        .from('enr_usuarios')
        .select('*')
        .order('id', { ascending: true });
      if (data) setUsersList(data as EnrUsuario[]);
    },
    []
  );

  const changeOwnPassword = useCallback(async (newPassword: string) => {
    const cleanPass = newPassword.trim();
    if (cleanPass.length < 8) {
      throw new Error('La nueva contraseña debe tener al menos 8 caracteres.');
    }
    const { error: authErr } = await supabase.auth.updateUser({ password: cleanPass });
    if (authErr) {
      throw new Error(authErr.message || 'No se pudo cambiar la contraseña en Supabase Auth.');
    }
    const { data: fnData, error: fnErr } = await supabase.functions.invoke('admin-manage-user', {
      body: { action: 'resolve_provisional_password', changed: true },
    });
    if (fnErr) {
      console.warn('No se pudo actualizar clave_cambiada_at:', fnErr.message);
    }
    const nowIso = new Date().toISOString();
    const updatedFromFn = (fnData as { user?: EnrUsuario } | null)?.user;
    setProfile((prev) =>
      updatedFromFn
        ? updatedFromFn
        : prev
        ? { ...prev, debe_cambiar_clave: false, clave_cambiada_at: nowIso }
        : prev
    );
  }, []);

  const dismissProvisionalPasswordPrompt = useCallback(async () => {
    const { data: fnData, error: fnErr } = await supabase.functions.invoke('admin-manage-user', {
      body: { action: 'resolve_provisional_password', changed: false },
    });
    if (fnErr) {
      throw new Error(fnErr.message || 'No se pudo guardar tu preferencia.');
    }
    const parsed = (fnData || {}) as { error?: string; user?: EnrUsuario };
    if (parsed.error) {
      throw new Error(parsed.error);
    }
    setProfile((prev) =>
      parsed.user ? parsed.user : prev ? { ...prev, debe_cambiar_clave: false } : prev
    );
  }, []);

  // Listen for localStorage sync from Driver App preview tab (before Migration 005 is applied)
  useEffect(() => {
    const syncFromLocal = () => {
      if (!fleetOpsTablesReady) {
        setFuelLogs(readLocalJson<EnrFlotaGasoil[]>(LOCAL_FUEL_LOGS_KEY, []));
        setTireLogs(readLocalJson<EnrFlotaCaucho[]>(LOCAL_TIRE_LOGS_KEY, []));
        setPartLogs(readLocalJson<EnrFlotaRepuesto[]>(LOCAL_PART_LOGS_KEY, []));
      }
    };
    const onStorage = (ev: StorageEvent) => {
      if (
        ev.key === LOCAL_FUEL_LOGS_KEY ||
        ev.key === LOCAL_TIRE_LOGS_KEY ||
        ev.key === LOCAL_PART_LOGS_KEY
      ) {
        syncFromLocal();
      }
    };
    window.addEventListener('storage', onStorage);
    window.addEventListener('codi-fleet-ops-updated', syncFromLocal);
    return () => {
      window.removeEventListener('storage', onStorage);
      window.removeEventListener('codi-fleet-ops-updated', syncFromLocal);
    };
  }, [fleetOpsTablesReady]);

  // Fleet Operational Control CRUD (Gasoil/Gasolina, Cauchos, Repuestos)
  const refreshFleetOps = useCallback(async () => {
    const [fuelRes, tireRes, partRes] = await Promise.all([
      supabase
        .from('enr_flota_gasoil')
        .select('*')
        .order('fecha', { ascending: false })
        .order('id', { ascending: false })
        .limit(500),
      supabase
        .from('enr_flota_cauchos')
        .select('*')
        .order('placa', { ascending: true })
        .limit(600),
      supabase
        .from('enr_flota_repuestos')
        .select('*')
        .order('fecha_cambio', { ascending: false })
        .order('id', { ascending: false })
        .limit(600),
    ]);
    if (fuelRes.error || tireRes.error || partRes.error) {
      setFleetOpsTablesReady(false);
      setFuelLogs(readLocalJson<EnrFlotaGasoil[]>(LOCAL_FUEL_LOGS_KEY, []));
      setTireLogs(readLocalJson<EnrFlotaCaucho[]>(LOCAL_TIRE_LOGS_KEY, []));
      setPartLogs(readLocalJson<EnrFlotaRepuesto[]>(LOCAL_PART_LOGS_KEY, []));
      return;
    }
    setFleetOpsTablesReady(true);
    const thumbs = readLocalJson<Record<string, string>>(LOCAL_TIRE_THUMBS_KEY, {});
    const mergedTires = ((tireRes.data || []) as EnrFlotaCaucho[]).map((t) =>
      t.foto_thumb ? t : { ...t, foto_thumb: thumbs[`${t.placa}__${t.posicion}`] || null }
    );
    setFuelLogs((fuelRes.data || []) as EnrFlotaGasoil[]);
    setTireLogs(mergedTires);
    setPartLogs((partRes.data || []) as EnrFlotaRepuesto[]);
  }, []);

  const addFuelLog = useCallback(
    async (
      entry: Omit<EnrFlotaGasoil, 'id' | 'km_recorridos' | 'rendimiento_km_l' | 'created_at'> & {
        km_recorridos?: number;
      }
    ) => {
      const placaClean = entry.placa.trim().toUpperCase();
      const prevOdo = Math.max(
        Number(fleet.find((f) => f.placa === placaClean)?.km_actual || 0),
        ...fuelLogs
          .filter((l) => l.placa === placaClean)
          .map((l) => Number(l.km_odometro || 0))
      );
      const kmRec =
        entry.km_recorridos && entry.km_recorridos > 0
          ? Math.round(entry.km_recorridos)
          : entry.km_odometro > prevOdo && prevOdo > 0
          ? Math.round(entry.km_odometro - prevOdo)
          : 0;
      const kml =
        kmRec > 0 && entry.litros > 0 ? +(kmRec / entry.litros).toFixed(2) : null;

      if (!fleetOpsTablesReady) {
        const nextRow: EnrFlotaGasoil = {
          ...entry,
          id: -Date.now(),
          placa: placaClean,
          origen: entry.origen || 'SUPERVISOR',
          momento: entry.momento || 'CARGA',
          km_recorridos: kmRec,
          rendimiento_km_l: kml,
          created_at: new Date().toISOString(),
        };
        const updated = [nextRow, ...fuelLogs];
        setFuelLogs(updated);
        writeLocalJson(LOCAL_FUEL_LOGS_KEY, updated);
        if (entry.km_odometro > 0) {
          setFleet((prev) =>
            prev.map((t) =>
              t.placa === placaClean
                ? { ...t, km_actual: Math.max(Number(t.km_actual || 0), entry.km_odometro) }
                : t
            )
          );
        }
        return;
      }

      const { error } = await supabase.from('enr_flota_gasoil').insert({
        placa: placaClean,
        ruta_id: entry.ruta_id ?? null,
        trayecto: (entry.trayecto || '').trim(),
        chofer: (entry.chofer || '').trim(),
        fecha: entry.fecha,
        tipo_combustible: entry.tipo_combustible,
        origen: entry.origen || 'SUPERVISOR',
        momento: entry.momento || 'CARGA',
        litros: Number(entry.litros) || 0,
        km_odometro: Math.max(0, Math.round(Number(entry.km_odometro) || 0)),
        km_recorridos: kmRec,
        rendimiento_km_l: kml,
        costo_usd: Math.max(0, Number(entry.costo_usd) || 0),
        estacion: (entry.estacion || '').trim(),
        notas: (entry.notas || '').trim(),
        created_by: session?.user.id ?? null,
      });
      if (error) throw new Error(translateDbError(error));
      await Promise.all([refreshFleetOps(), refreshFleet()]);
    },
    [fleet, fleetOpsTablesReady, fuelLogs, refreshFleet, refreshFleetOps, session?.user.id]
  );

  const deleteFuelLog = useCallback(
    async (id: number) => {
      if (!fleetOpsTablesReady || id < 0) {
        const updated = fuelLogs.filter((l) => l.id !== id);
        setFuelLogs(updated);
        writeLocalJson(LOCAL_FUEL_LOGS_KEY, updated);
        return;
      }
      const { error } = await supabase.from('enr_flota_gasoil').delete().eq('id', id);
      if (error) throw new Error(translateDbError(error));
      await refreshFleetOps();
    },
    [fleetOpsTablesReady, fuelLogs, refreshFleetOps]
  );

  const upsertTireLog = useCallback(
    async (tire: Omit<EnrFlotaCaucho, 'id' | 'updated_at'> & { id?: number }) => {
      const placaClean = tire.placa.trim().toUpperCase();
      if (!fleetOpsTablesReady) {
        const saved: EnrFlotaCaucho = {
          ...tire,
          id: tire.id && tire.id !== 0 ? tire.id : -Date.now(),
          placa: placaClean,
          updated_at: new Date().toISOString(),
        };
        const updated = tire.id
          ? tireLogs.map((t) => (t.id === tire.id ? saved : t))
          : [saved, ...tireLogs];
        setTireLogs(updated);
        writeLocalJson(LOCAL_TIRE_LOGS_KEY, updated);
        return;
      }

      const basePayload = {
        placa: placaClean,
        posicion: tire.posicion,
        marca_medida: (tire.marca_medida || '').trim(),
        fecha_instalacion: tire.fecha_instalacion,
        km_instalacion: Math.max(0, Math.round(Number(tire.km_instalacion) || 0)),
        vida_util_km: Math.max(1000, Math.round(Number(tire.vida_util_km) || 60000)),
        km_actual_ref: Math.max(0, Math.round(Number(tire.km_actual_ref) || 0)),
        profundidad_mm:
          tire.profundidad_mm !== null && tire.profundidad_mm !== undefined
            ? Number(tire.profundidad_mm)
            : null,
        estado: tire.estado,
        notas: (tire.notas || '').trim(),
      };
      const extPayload = {
        ...basePayload,
        vida_restante_pct:
          tire.vida_restante_pct !== null && tire.vida_restante_pct !== undefined
            ? Math.max(0, Math.min(100, Math.round(Number(tire.vida_restante_pct))))
            : null,
        patron_desgaste: (tire.patron_desgaste || '').trim(),
        riesgo_foranea: (tire.riesgo_foranea || '').trim(),
        diagnostico_ia: (tire.diagnostico_ia || '').trim(),
        foto_thumb: tire.foto_thumb ?? null,
        origen: tire.origen || 'SUPERVISOR',
        inspeccionado_por: (tire.inspeccionado_por || profile?.nombre || '').trim(),
      };

      const saveRow = async (payloadObj: Record<string, unknown>) => {
        if (tire.id && tire.id > 0) {
          return supabase.from('enr_flota_cauchos').update(payloadObj).eq('id', tire.id);
        }
        return supabase.from('enr_flota_cauchos').insert(payloadObj);
      };

      const attempt = await saveRow(extPayload);
      if (attempt.error) {
        const msg = String(attempt.error.message || '');
        const code = String(attempt.error.code || '');
        if (
          code === '42703' ||
          code === 'PGRST204' ||
          msg.includes('foto_thumb') ||
          msg.includes('vida_restante_pct') ||
          msg.includes('diagnostico_ia')
        ) {
          // Graceful fallback before Migration 006 is applied in Supabase
          const fallback = await saveRow(basePayload);
          if (fallback.error) throw new Error(translateDbError(fallback.error));
          if (tire.foto_thumb) {
            const thumbs = readLocalJson<Record<string, string>>(LOCAL_TIRE_THUMBS_KEY, {});
            thumbs[`${placaClean}__${tire.posicion}`] = tire.foto_thumb;
            writeLocalJson(LOCAL_TIRE_THUMBS_KEY, thumbs);
          }
        } else {
          throw new Error(translateDbError(attempt.error));
        }
      }
      await refreshFleetOps();
    },
    [fleetOpsTablesReady, profile?.nombre, refreshFleetOps, tireLogs]
  );

  const deleteTireLog = useCallback(
    async (id: number) => {
      if (!fleetOpsTablesReady || id < 0) {
        const updated = tireLogs.filter((t) => t.id !== id);
        setTireLogs(updated);
        writeLocalJson(LOCAL_TIRE_LOGS_KEY, updated);
        return;
      }
      const { error } = await supabase.from('enr_flota_cauchos').delete().eq('id', id);
      if (error) throw new Error(translateDbError(error));
      await refreshFleetOps();
    },
    [fleetOpsTablesReady, refreshFleetOps, tireLogs]
  );

  const upsertPartLog = useCallback(
    async (part: Omit<EnrFlotaRepuesto, 'id' | 'proximo_km' | 'updated_at'> & { id?: number }) => {
      const placaClean = part.placa.trim().toUpperCase();
      if (!fleetOpsTablesReady) {
        const saved: EnrFlotaRepuesto = {
          ...part,
          id: part.id && part.id !== 0 ? part.id : -Date.now(),
          placa: placaClean,
          proximo_km: (Number(part.km_ultimo_cambio) || 0) + (Number(part.intervalo_km) || 0),
          updated_at: new Date().toISOString(),
        };
        const updated = part.id
          ? partLogs.map((p) => (p.id === part.id ? saved : p))
          : [saved, ...partLogs];
        setPartLogs(updated);
        writeLocalJson(LOCAL_PART_LOGS_KEY, updated);
        return;
      }

      const payload = {
        placa: placaClean,
        categoria: part.categoria,
        repuesto: part.repuesto.trim(),
        fecha_cambio: part.fecha_cambio,
        km_ultimo_cambio: Math.max(0, Math.round(Number(part.km_ultimo_cambio) || 0)),
        intervalo_km: Math.max(0, Math.round(Number(part.intervalo_km) || 10000)),
        proxima_fecha: part.proxima_fecha || null,
        costo_usd: Math.max(0, Number(part.costo_usd) || 0),
        proveedor_taller: (part.proveedor_taller || '').trim(),
        estado: part.estado,
        notas: (part.notas || '').trim(),
      };
      if (part.id && part.id > 0) {
        const { error } = await supabase
          .from('enr_flota_repuestos')
          .update(payload)
          .eq('id', part.id);
        if (error) throw new Error(translateDbError(error));
      } else {
        const { error } = await supabase.from('enr_flota_repuestos').insert(payload);
        if (error) throw new Error(translateDbError(error));
      }
      await refreshFleetOps();
    },
    [fleetOpsTablesReady, partLogs, refreshFleetOps]
  );

  const deletePartLog = useCallback(
    async (id: number) => {
      if (!fleetOpsTablesReady || id < 0) {
        const updated = partLogs.filter((p) => p.id !== id);
        setPartLogs(updated);
        writeLocalJson(LOCAL_PART_LOGS_KEY, updated);
        return;
      }
      const { error } = await supabase.from('enr_flota_repuestos').delete().eq('id', id);
      if (error) throw new Error(translateDbError(error));
      await refreshFleetOps();
    },
    [fleetOpsTablesReady, partLogs, refreshFleetOps]
  );

  // ============================================================================
  // INVENTARIO DE REPUESTOS EN FLOTA (STOCK + INSTALACIÓN CON DESCUENTO + KARDEX)
  // ============================================================================
  const refreshInventory = useCallback(async () => {
    const [invRes, movRes] = await Promise.all([
      supabase
        .from('enr_inventario_repuestos')
        .select('*')
        .order('nombre', { ascending: true })
        .limit(600),
      supabase
        .from('enr_inventario_movimientos')
        .select('*')
        .order('fecha', { ascending: false })
        .order('id', { ascending: false })
        .limit(600),
    ]);
    if (invRes.error || movRes.error) {
      setInventoryTablesReady(false);
      setInventoryItems(readLocalJson<EnrInventarioRepuesto[]>(LOCAL_PARTS_INVENTORY_KEY, []));
      setInventoryMovements(
        readLocalJson<EnrInventarioMovimiento[]>(LOCAL_PARTS_MOVEMENTS_KEY, [])
      );
      return;
    }
    setInventoryTablesReady(true);
    setInventoryItems((invRes.data || []) as EnrInventarioRepuesto[]);
    setInventoryMovements((movRes.data || []) as EnrInventarioMovimiento[]);
  }, []);

  const upsertInventoryItem = useCallback(
    async (
      item: Omit<EnrInventarioRepuesto, 'id' | 'created_at' | 'updated_at'> & { id?: number }
    ): Promise<EnrInventarioRepuesto> => {
      const codigoClean = item.codigo.trim().toUpperCase();
      const nombreClean = item.nombre.trim().toUpperCase();
      const stockClean = Math.max(0, +(Number(item.stock_actual) || 0).toFixed(2));
      const minClean = Math.max(0, +(Number(item.stock_minimo) || 0).toFixed(2));
      const lifeKm = Math.max(0, Math.round(Number(item.vida_util_km_default) || 25000));
      const lifeDays = Math.max(0, Math.round(Number(item.vida_util_dias_default) || 180));
      const unitCost = Math.max(0, +(Number(item.costo_unitario_usd) || 0).toFixed(2));

      if (!inventoryTablesReady) {
        const nowIso = new Date().toISOString();
        const isNew = !(item.id && item.id !== 0);
        const dup = inventoryItems.find(
          (i) => i.codigo.toUpperCase() === codigoClean && i.id !== item.id
        );
        if (dup) {
          throw new Error(`Ya existe un repuesto en inventario con el código ${codigoClean}.`);
        }
        const saved: EnrInventarioRepuesto = {
          ...item,
          id: isNew ? -Date.now() : (item.id as number),
          codigo: codigoClean,
          nombre: nombreClean,
          marca: (item.marca || '').trim().toUpperCase(),
          compatibilidad: (item.compatibilidad || 'UNIVERSAL').trim().toUpperCase(),
          stock_actual: stockClean,
          stock_minimo: minClean,
          vida_util_km_default: lifeKm,
          vida_util_dias_default: lifeDays,
          costo_unitario_usd: unitCost,
          proveedor_habitual: (item.proveedor_habitual || '').trim(),
          ubicacion_almacen: (item.ubicacion_almacen || '').trim().toUpperCase(),
          notas: (item.notas || '').trim(),
          activo: item.activo !== false,
          created_at: isNew ? nowIso : undefined,
          updated_at: nowIso,
        };
        const updatedItems = isNew
          ? [saved, ...inventoryItems].sort((a, b) => a.nombre.localeCompare(b.nombre))
          : inventoryItems
              .map((i) => (i.id === saved.id ? saved : i))
              .sort((a, b) => a.nombre.localeCompare(b.nombre));
        setInventoryItems(updatedItems);
        writeLocalJson(LOCAL_PARTS_INVENTORY_KEY, updatedItems);

        if (isNew && stockClean > 0) {
          const initMov: EnrInventarioMovimiento = {
            id: -(Date.now() + 1),
            inventario_id: saved.id,
            tipo: 'ENTRADA_COMPRA',
            cantidad: stockClean,
            stock_anterior: 0,
            stock_nuevo: stockClean,
            placa: null,
            fecha: nowIso.slice(0, 10),
            km_camion: 0,
            vida_util_km: lifeKm,
            vida_util_dias: lifeDays,
            costo_total_usd: +(stockClean * unitCost).toFixed(2),
            referencia: 'Stock inicial',
            responsable: profile?.nombre || 'Flota',
            notas: saved.notas,
            created_at: nowIso,
          };
          const updatedMovs = [initMov, ...inventoryMovements];
          setInventoryMovements(updatedMovs);
          writeLocalJson(LOCAL_PARTS_MOVEMENTS_KEY, updatedMovs);
        }
        return saved;
      }

      const payload = {
        codigo: codigoClean,
        nombre: nombreClean,
        categoria: item.categoria,
        marca: (item.marca || '').trim().toUpperCase(),
        compatibilidad: (item.compatibilidad || 'UNIVERSAL').trim().toUpperCase(),
        unidad_medida: item.unidad_medida,
        stock_actual: stockClean,
        stock_minimo: minClean,
        vida_util_km_default: lifeKm,
        vida_util_dias_default: lifeDays,
        costo_unitario_usd: unitCost,
        proveedor_habitual: (item.proveedor_habitual || '').trim(),
        ubicacion_almacen: (item.ubicacion_almacen || '').trim().toUpperCase(),
        notas: (item.notas || '').trim(),
        activo: item.activo !== false,
      };

      let savedRow: EnrInventarioRepuesto;
      if (item.id && item.id > 0) {
        const { data, error } = await supabase
          .from('enr_inventario_repuestos')
          .update(payload)
          .eq('id', item.id)
          .select('*')
          .single();
        if (error) throw new Error(translateDbError(error));
        savedRow = data as EnrInventarioRepuesto;
      } else {
        const { data, error } = await supabase
          .from('enr_inventario_repuestos')
          .insert(payload)
          .select('*')
          .single();
        if (error) throw new Error(translateDbError(error));
        savedRow = data as EnrInventarioRepuesto;
        if (stockClean > 0) {
          await supabase.from('enr_inventario_movimientos').insert({
            inventario_id: savedRow.id,
            tipo: 'ENTRADA_COMPRA',
            cantidad: stockClean,
            stock_anterior: 0,
            stock_nuevo: stockClean,
            fecha: new Date().toISOString().slice(0, 10),
            vida_util_km: lifeKm,
            vida_util_dias: lifeDays,
            costo_total_usd: +(stockClean * unitCost).toFixed(2),
            referencia: 'Stock inicial',
            responsable: profile?.nombre || 'Flota',
            notas: payload.notas,
          });
        }
      }
      await refreshInventory();
      return savedRow;
    },
    [inventoryItems, inventoryMovements, inventoryTablesReady, profile?.nombre, refreshInventory]
  );

  const deleteInventoryItem = useCallback(
    async (id: number) => {
      if (!inventoryTablesReady || id < 0) {
        const updatedItems = inventoryItems.filter((i) => i.id !== id);
        const updatedMovs = inventoryMovements.filter((m) => m.inventario_id !== id);
        setInventoryItems(updatedItems);
        setInventoryMovements(updatedMovs);
        writeLocalJson(LOCAL_PARTS_INVENTORY_KEY, updatedItems);
        writeLocalJson(LOCAL_PARTS_MOVEMENTS_KEY, updatedMovs);
        return;
      }
      const { error } = await supabase.from('enr_inventario_repuestos').delete().eq('id', id);
      if (error) throw new Error(translateDbError(error));
      await refreshInventory();
    },
    [inventoryItems, inventoryMovements, inventoryTablesReady, refreshInventory]
  );

  const registerInventoryEntry = useCallback(
    async (input: {
      inventario_id: number;
      cantidad: number;
      costo_unitario_usd?: number | null;
      proveedor?: string;
      referencia?: string;
      notas?: string;
    }) => {
      const qty = +(Number(input.cantidad) || 0).toFixed(2);
      if (qty <= 0) throw new Error('La cantidad de entrada debe ser mayor a cero.');

      if (!inventoryTablesReady || input.inventario_id < 0) {
        const item = inventoryItems.find((i) => i.id === input.inventario_id);
        if (!item) throw new Error('Repuesto no encontrado en inventario.');
        const prevStock = Number(item.stock_actual || 0);
        const newStock = +(prevStock + qty).toFixed(2);
        const nextCost =
          input.costo_unitario_usd && input.costo_unitario_usd > 0
            ? +Number(input.costo_unitario_usd).toFixed(2)
            : Number(item.costo_unitario_usd || 0);
        const nextProv = input.proveedor?.trim() || item.proveedor_habitual;
        const nowIso = new Date().toISOString();

        const updatedItems = inventoryItems.map((i) =>
          i.id === item.id
            ? {
                ...i,
                stock_actual: newStock,
                costo_unitario_usd: nextCost,
                proveedor_habitual: nextProv,
                updated_at: nowIso,
              }
            : i
        );
        const mov: EnrInventarioMovimiento = {
          id: -Date.now(),
          inventario_id: item.id,
          tipo: 'ENTRADA_COMPRA',
          cantidad: qty,
          stock_anterior: prevStock,
          stock_nuevo: newStock,
          placa: null,
          fecha: nowIso.slice(0, 10),
          km_camion: 0,
          vida_util_km: item.vida_util_km_default,
          vida_util_dias: item.vida_util_dias_default,
          costo_total_usd: +(nextCost * qty).toFixed(2),
          referencia: (input.referencia || 'Ingreso por compra').trim(),
          responsable: profile?.nombre || 'Flota',
          notas: (input.notas || '').trim(),
          created_at: nowIso,
        };
        const updatedMovs = [mov, ...inventoryMovements];
        setInventoryItems(updatedItems);
        setInventoryMovements(updatedMovs);
        writeLocalJson(LOCAL_PARTS_INVENTORY_KEY, updatedItems);
        writeLocalJson(LOCAL_PARTS_MOVEMENTS_KEY, updatedMovs);
        return { stockAnterior: prevStock, stockNuevo: newStock, itemNombre: item.nombre };
      }

      const { data, error } = await supabase.rpc('enr_registrar_entrada_inventario', {
        p_inventario_id: input.inventario_id,
        p_cantidad: qty,
        p_costo_unitario_usd:
          input.costo_unitario_usd && input.costo_unitario_usd > 0
            ? Number(input.costo_unitario_usd)
            : null,
        p_proveedor: input.proveedor?.trim() || null,
        p_referencia: (input.referencia || '').trim(),
        p_responsable: profile?.nombre || 'Flota',
        p_notas: (input.notas || '').trim(),
      });
      if (error) throw new Error(translateDbError(error));
      const res = data as {
        ok?: boolean;
        error?: string;
        stock_anterior?: number;
        stock_nuevo?: number;
      } | null;
      if (!res?.ok) throw new Error(res?.error || 'Error registrando entrada de inventario.');
      const item = inventoryItems.find((i) => i.id === input.inventario_id);
      await refreshInventory();
      return {
        stockAnterior: Number(res.stock_anterior ?? 0),
        stockNuevo: Number(res.stock_nuevo ?? 0),
        itemNombre: item?.nombre || 'Repuesto',
      };
    },
    [inventoryItems, inventoryMovements, inventoryTablesReady, profile?.nombre, refreshInventory]
  );

  const installInventoryPartOnTruck = useCallback(
    async (input: {
      inventario_id: number;
      placa: string;
      cantidad: number;
      fecha: string;
      km_camion: number;
      vida_util_km: number;
      vida_util_dias: number;
      proveedor_taller: string;
      notas: string;
    }) => {
      const placaClean = input.placa.trim().toUpperCase();
      const qty = +(Number(input.cantidad) || 0).toFixed(2);
      if (!placaClean) throw new Error('Selecciona la placa del camión.');
      if (qty <= 0) throw new Error('La cantidad a instalar debe ser mayor a cero.');

      const item = inventoryItems.find((i) => i.id === input.inventario_id);
      if (!item) throw new Error('Repuesto no encontrado en el inventario.');
      if (Number(item.stock_actual || 0) < qty) {
        throw new Error(
          `Stock insuficiente para ${item.nombre} (disponible: ${item.stock_actual}, solicitado: ${qty}).`
        );
      }

      const lifeKm = Math.max(0, Math.round(Number(input.vida_util_km) || item.vida_util_km_default || 25000));
      const lifeDays = Math.max(0, Math.round(Number(input.vida_util_dias) || item.vida_util_dias_default || 180));
      const kmStart = Math.max(0, Math.round(Number(input.km_camion) || 0));
      const fechaInstall = input.fecha || new Date().toISOString().slice(0, 10);

      if (!inventoryTablesReady || input.inventario_id < 0) {
        const prevStock = Number(item.stock_actual || 0);
        const newStock = +(prevStock - qty).toFixed(2);
        const startMs = Date.parse(`${fechaInstall}T00:00:00Z`);
        const proximaFecha =
          lifeDays > 0 && Number.isFinite(startMs)
            ? new Date(startMs + lifeDays * 86400000).toISOString().slice(0, 10)
            : null;
        const costTotal = +(Number(item.costo_unitario_usd || 0) * qty).toFixed(2);
        const repuestoLabel =
          qty > 1 ? `${item.nombre} (x${qty} ${item.unidad_medida})` : item.nombre;
        const composedNotes = [
          `SKU ${item.codigo}`,
          item.marca || '',
          input.notas.trim(),
        ]
          .filter(Boolean)
          .join(' · ');

        // Save installation directly into live enr_flota_repuestos (already active in Supabase!)
        await upsertPartLog({
          placa: placaClean,
          categoria: item.categoria,
          repuesto: repuestoLabel,
          fecha_cambio: fechaInstall,
          km_ultimo_cambio: kmStart,
          intervalo_km: lifeKm,
          proxima_fecha: proximaFecha,
          costo_usd: costTotal,
          proveedor_taller: input.proveedor_taller.trim() || 'Taller Codizulca',
          estado: 'VIGENTE',
          notas: composedNotes,
          inventario_id: item.id,
          cantidad_instalada: qty,
          vida_util_dias: lifeDays,
        });

        const nowIso = new Date().toISOString();
        const updatedItems = inventoryItems.map((i) =>
          i.id === item.id ? { ...i, stock_actual: newStock, updated_at: nowIso } : i
        );
        const mov: EnrInventarioMovimiento = {
          id: -Date.now(),
          inventario_id: item.id,
          tipo: 'SALIDA_INSTALACION',
          cantidad: qty,
          stock_anterior: prevStock,
          stock_nuevo: newStock,
          placa: placaClean,
          fecha: fechaInstall,
          km_camion: kmStart,
          vida_util_km: lifeKm,
          vida_util_dias: lifeDays,
          costo_total_usd: costTotal,
          referencia: input.proveedor_taller.trim() || 'Taller Codizulca',
          responsable: profile?.nombre || 'Flota',
          notas: input.notas.trim(),
          created_at: nowIso,
        };
        const updatedMovs = [mov, ...inventoryMovements];
        setInventoryItems(updatedItems);
        setInventoryMovements(updatedMovs);
        writeLocalJson(LOCAL_PARTS_INVENTORY_KEY, updatedItems);
        writeLocalJson(LOCAL_PARTS_MOVEMENTS_KEY, updatedMovs);

        return {
          stockAnterior: prevStock,
          stockNuevo: newStock,
          lowStock: newStock <= Number(item.stock_minimo || 0),
          proximaFecha,
          itemNombre: item.nombre,
          placa: placaClean,
        };
      }

      const { data, error } = await supabase.rpc('enr_instalar_repuesto_camion', {
        p_inventario_id: input.inventario_id,
        p_placa: placaClean,
        p_cantidad: qty,
        p_fecha: fechaInstall,
        p_km_camion: kmStart,
        p_vida_util_km: lifeKm,
        p_vida_util_dias: lifeDays,
        p_proveedor_taller: input.proveedor_taller.trim() || 'Taller Codizulca',
        p_responsable: profile?.nombre || 'Flota',
        p_notas: input.notas.trim(),
      });
      if (error) throw new Error(translateDbError(error));
      const res = data as {
        ok?: boolean;
        error?: string;
        stock_anterior?: number;
        stock_nuevo?: number;
        low_stock?: boolean;
        proxima_fecha?: string | null;
      } | null;
      if (!res?.ok) throw new Error(res?.error || 'Error instalando repuesto en el camión.');
      await Promise.all([refreshInventory(), refreshFleetOps(), refreshFleet()]);
      return {
        stockAnterior: Number(res.stock_anterior ?? 0),
        stockNuevo: Number(res.stock_nuevo ?? 0),
        lowStock: Boolean(res.low_stock),
        proximaFecha: res.proxima_fecha ?? null,
        itemNombre: item.nombre,
        placa: placaClean,
      };
    },
    [
      inventoryItems,
      inventoryMovements,
      inventoryTablesReady,
      profile?.nombre,
      refreshFleet,
      refreshFleetOps,
      refreshInventory,
      upsertPartLog,
    ]
  );

  // ============================================================================
  // RED NACIONAL DE AUXILIO SOS (ALERTAS DE PÁNICO DE CHOFERES EN TIEMPO REAL)
  // ============================================================================
  const refreshSosAlerts = useCallback(async () => {
    const localActive = readLocalSosAlerts().filter(
      (a) => a.estado === 'ACTIVA' || a.estado === 'EN_AUXILIO'
    );
    if (!sosTableReady) {
      setSosAlerts(localActive);
      return;
    }
    const { data, error } = await supabase
      .from('enr_flota_sos_alertas')
      .select('*')
      .in('estado', ['ACTIVA', 'EN_AUXILIO'])
      .order('created_at', { ascending: false })
      .limit(50);
    if (error) {
      setSosTableReady(false);
      setSosAlerts(localActive);
      return;
    }
    const cloudSos = (data || []) as EnrFlotaSosAlerta[];
    const cloudIds = new Set(cloudSos.map((a) => a.id));
    setSosAlerts([...cloudSos, ...localActive.filter((l) => l.id < 0 && !cloudIds.has(l.id))]);
  }, [sosTableReady]);

  const addTripEstimate = useCallback(
    async (
      payload: Omit<EnrTrayectoEstimado, 'id' | 'created_at' | 'creado_por'>
    ): Promise<EnrTrayectoEstimado> => {
      const createdBy = profile?.nombre || 'Coordinación';
      const nowIso = new Date().toISOString();
      const rowBody = {
        ...payload,
        creado_por: createdBy,
      };

      // Try Supabase Cloud when migration 011 is active (or probe once on save if authenticated)
      if (tripEstimatesCloudReady) {
        const { data, error } = await supabase
          .from('enr_trayectos_estimados')
          .insert(rowBody)
          .select('*')
          .single();
        if (!error && data) {
          const saved = data as EnrTrayectoEstimado;
          setTripEstimates((prev) => {
            const next = [saved, ...prev.filter((x) => x.id !== saved.id)].slice(0, 300);
            writeLocalJson(LOCAL_TRIP_ESTIMATES_KEY, next);
            return next;
          });
          return saved;
        }
        if (error && (error.code === '42P01' || error.code === 'PGRST205')) {
          localStorage.removeItem(TRIP_ESTIMATES_CLOUD_READY_KEY);
          setTripEstimatesCloudReady(false);
        }
      }

      // Instant resilient local persistence (zero friction, zero errors!)
      const localItem: EnrTrayectoEstimado = {
        ...rowBody,
        id: -Date.now(),
        created_at: nowIso,
      };
      setTripEstimates((prev) => {
        const next = [localItem, ...prev].slice(0, 300);
        writeLocalJson(LOCAL_TRIP_ESTIMATES_KEY, next);
        return next;
      });
      return localItem;
    },
    [profile?.nombre, tripEstimatesCloudReady]
  );

  const deleteTripEstimate = useCallback(
    async (id: number) => {
      if (tripEstimatesCloudReady && id > 0) {
        const { error } = await supabase
          .from('enr_trayectos_estimados')
          .delete()
          .eq('id', id);
        if (error && error.code !== '42P01' && error.code !== 'PGRST205') {
          throw new Error(translateDbError(error));
        }
      }
      setTripEstimates((prev) => {
        const next = prev.filter((x) => x.id !== id);
        writeLocalJson(LOCAL_TRIP_ESTIMATES_KEY, next);
        return next;
      });
    },
    [tripEstimatesCloudReady]
  );

  const resolveSosAlert = useCallback(
    async (id: number, nextStatus: 'RESUELTA' | 'CANCELADA' = 'RESUELTA') => {
      const remainingLocal = readLocalSosAlerts().filter((a) => a.id !== id);
      writeLocalSosAlerts(remainingLocal);
      if (sosTableReady && id > 0) {
        const { error } = await supabase
          .from('enr_flota_sos_alertas')
          .update({
            estado: nextStatus,
            resuelta_por: profile?.nombre || 'Torre de Control',
            resuelta_at: new Date().toISOString(),
          })
          .eq('id', id);
        if (error) throw new Error(translateDbError(error));
      }
      await refreshSosAlerts();
    },
    [profile?.nombre, refreshSosAlerts, sosTableReady]
  );

  // Bidirectional Live Background Sync (Supabase Realtime + cross-tab + 30s resilient heartbeat)
  useEffect(() => {
    if (!profile) {
      setLiveSyncConnected(false);
      return;
    }

    let historyTimer: number | null = null;
    let fleetOpsTimer: number | null = null;
    let inventoryTimer: number | null = null;
    let sosTimer: number | null = null;

    const markSynced = () =>
      setLastLiveSyncAt(
        new Date().toLocaleTimeString('es-VE', { hour: '2-digit', minute: '2-digit' })
      );

    const scheduleHistoryRefresh = () => {
      if (historyTimer) window.clearTimeout(historyTimer);
      historyTimer = window.setTimeout(() => {
        void refreshHistory().then(markSynced).catch(() => {});
      }, 1200);
    };

    const scheduleFleetOpsRefresh = () => {
      if (fleetOpsTimer) window.clearTimeout(fleetOpsTimer);
      fleetOpsTimer = window.setTimeout(() => {
        void refreshFleetOps().then(markSynced).catch(() => {});
      }, 1200);
    };

    const scheduleInventoryRefresh = () => {
      if (inventoryTimer) window.clearTimeout(inventoryTimer);
      inventoryTimer = window.setTimeout(() => {
        void refreshInventory().then(markSynced).catch(() => {});
      }, 1200);
    };

    const scheduleSosRefresh = () => {
      if (sosTimer) window.clearTimeout(sosTimer);
      sosTimer = window.setTimeout(() => {
        void refreshSosAlerts().then(markSynced).catch(() => {});
      }, 600);
    };

    const channel = supabase
      .channel(`hq-live-ops-sync-${String(profile.id || 'hq').slice(0, 8)}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'enr_rutas' }, scheduleHistoryRefresh)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'enr_pedidos' }, scheduleHistoryRefresh)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'enr_ruta_novedades' }, scheduleHistoryRefresh)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'enr_flota_sos_alertas' }, scheduleSosRefresh)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'enr_flota_gasoil' }, scheduleFleetOpsRefresh)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'enr_flota_cauchos' }, scheduleFleetOpsRefresh)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'enr_flota_repuestos' }, scheduleFleetOpsRefresh)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'enr_inventario_repuestos' }, scheduleInventoryRefresh)
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') {
          setLiveSyncConnected(true);
          markSynced();
        } else if (status === 'CLOSED' || status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          setLiveSyncConnected(false);
        }
      });

    const onStorage = (ev: StorageEvent) => {
      if (ev.key === LOCAL_SOS_ALERTS_KEY) {
        void refreshSosAlerts();
      }
    };
    window.addEventListener('storage', onStorage);

    const interval = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void refreshSosAlerts();
      }
    }, 30000);

    return () => {
      if (historyTimer) window.clearTimeout(historyTimer);
      if (fleetOpsTimer) window.clearTimeout(fleetOpsTimer);
      if (inventoryTimer) window.clearTimeout(inventoryTimer);
      if (sosTimer) window.clearTimeout(sosTimer);
      window.removeEventListener('storage', onStorage);
      window.clearInterval(interval);
      void supabase.removeChannel(channel);
    };
  }, [profile, refreshFleetOps, refreshHistory, refreshInventory, refreshSosAlerts]);

  return {
    session,
    authLoading,
    profile,
    profileError,
    loadingData,
    liveSyncConnected,
    lastLiveSyncAt,
    fleet,
    drivers,
    driversTableReady,
    fuelLogs,
    tireLogs,
    partLogs,
    fleetOpsTablesReady,
    inventoryItems,
    inventoryMovements,
    inventoryTablesReady,
    sosAlerts,
    sosTableReady,
    tripEstimates,
    tripEstimatesCloudReady,
    addTripEstimate,
    deleteTripEstimate,
    zones,
    cities,
    coldKeywords,
    rules,
    categories,
    clients,
    historyRoutes,
    novedades,
    usersList,
    routingSettings,
    catalogIndex,
    signIn,
    signOut,
    refreshAll: () => (profile ? loadAllCatalogs(profile.rol) : Promise.resolve()),
    refreshFleet,
    refreshDrivers,
    refreshHistory,
    refreshFleetOps,
    refreshInventory,
    refreshSosAlerts,
    resolveSosAlert,
    addFuelLog,
    deleteFuelLog,
    upsertTireLog,
    deleteTireLog,
    upsertPartLog,
    deletePartLog,
    upsertInventoryItem,
    deleteInventoryItem,
    registerInventoryEntry,
    installInventoryPartOnTruck,
    confirmRouteToDb,
    updateRouteStatus,
    deleteRouteFromDb,
    fetchRouteDetail,
    fetchAllHistoryOrders,
    fetchHistoryItemsByOrderIds,
    fetchIncidentOrderItems,
    fetchActiveDispatchedOrderNumbers,
    upsertTruck,
    deleteTruck,
    markAllTrucksAvailable,
    upsertDriver,
    bulkUpsertDrivers,
    deleteDriver,
    markAllDriversAvailable,
    setGeneralDriverPassword,
    updateClientLocation,
    createClientLocation,
    deleteClientLocation,
    updateRule,
    upsertZone,
    upsertCity,
    deleteCity,
    addColdKeyword,
    deleteColdKeyword,
    upsertEnrUsuario,
    setUserProvisionalPassword,
    changeOwnPassword,
    dismissProvisionalPasswordPrompt,
  };
}
