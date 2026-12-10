import type {
  EnrCamion,
  EnrZona,
  PredictiveRouteMeta,
  RedistributionSuggestion,
  RoutingSettings,
  SimOrder,
  SimRoute,
  StopDeliveryWindow,
  ThermalProfile,
} from '../types';
import {
  computeDynamicStopWindows,
  type PredictiveRoutingModel,
  type PredictiveStopInput,
} from './predictiveRoutingEngine';
import {
  aggregateOrdersByClientVrp,
  buildOptimizedBucketsLeanVRP,
  computeRouteAngularSpreadDeg,
  isForbiddenZonePair,
  sequenceStopsGlobally,
  VRP_CONFIG,
} from './vrpLeanEngine';

export const ORIGIN_COORDS = {
  lat: 10.585,
  lng: -71.645,
  label: 'CEDI Codizulca — Zona Industrial, Maracaibo',
};

const FTL_THRESHOLD_KG = 4200;

export function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

const JUNK_CLIENT_CODES = new Set([
  '',
  '0',
  '00',
  '000',
  '0000',
  '00000',
  '000000',
  '-',
  'N/A',
  'NA',
  'S/N',
  'S/C',
  'NULL',
  'NONE',
  'SIN CODIGO',
  'SIN CÓDIGO',
]);

function normalizeStopName(raw: string): string {
  return String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Generates an exact physical-stop key for an order:
 * - Never collapses two distinct client names or branches that share a parent/colliding code
 * - Never collapses placeholder/junk codes ("0", "-", "N/A")
 * - Merges multiple orders ONLY when they belong to the exact same physical client & branch/city
 */
export function computeStopKeyFromFields(
  codCliente: string | null | undefined,
  cliente: string | null | undefined,
  city: string | null | undefined,
  nroPedido?: string | null | undefined
): string {
  const rawCod = (codCliente || '').trim().toUpperCase();
  const cleanCod =
    rawCod && !rawCod.startsWith('C-') && !JUNK_CLIENT_CODES.has(rawCod)
      ? rawCod.replace(/^0+/, '') || rawCod
      : '';
  const cleanName = normalizeStopName(cliente || '');
  const cleanCity = normalizeStopName(city || '');

  if (cleanName && cleanName !== 'SIN CLIENTE') {
    // Combine valid code + normalized store name + city so shared parent codes
    // (e.g. different branches or colliding codes) ALWAYS count as distinct physical stops!
    return cleanCod
      ? `${cleanCod}::${cleanName}::${cleanCity}`
      : `${cleanName}::${cleanCity}`;
  }
  if (cleanCod) return `COD::${cleanCod}::${cleanCity}`;
  return `ORD::${(nroPedido || '').trim().toUpperCase()}`;
}

export function getClientKey(order: SimOrder): string {
  return computeStopKeyFromFields(
    order.codCliente,
    order.cliente,
    order.displayCity,
    order.nroPedido
  );
}

export function countUniqueClients(orders: SimOrder[]): number {
  return new Set(orders.map(getClientKey)).size;
}

export function getOrderDistanceKm(order: SimOrder): number {
  if (order.latitud !== null && order.longitud !== null) {
    return haversineKm(ORIGIN_COORDS.lat, ORIGIN_COORDS.lng, order.latitud, order.longitud);
  }
  return Math.max(1, order.corridorOrder || 1) * 12;
}

export function computeRouteThermal(orders: SimOrder[]): ThermalProfile {
  if (orders.length === 0) return 'SECO';
  const hasCongelado = orders.some((o) => o.perfilTermico === 'CONGELADO');
  const hasFrio = orders.some((o) => o.perfilTermico === 'FRIO' || o.perfilTermico === 'MIXTO');
  const hasSeco = orders.some((o) => o.perfilTermico === 'SECO' || o.perfilTermico === 'MIXTO');
  if (hasCongelado && !hasSeco && !orders.some((o) => o.perfilTermico === 'FRIO')) {
    return 'CONGELADO';
  }
  if ((hasFrio || hasCongelado) && hasSeco) return 'MIXTO';
  if (hasFrio || hasCongelado) return 'FRIO';
  return 'SECO';
}

export function isColdThermal(perfil: ThermalProfile): boolean {
  return perfil === 'FRIO' || perfil === 'CONGELADO' || perfil === 'MIXTO';
}

export function isTruckColdCompatible(truck: EnrCamion): boolean {
  return (
    truck.clasificacion === '5TON FRIO' ||
    truck.carroceria === 'CAVA' ||
    truck.carroceria === 'PANEL'
  );
}

/**
 * Ordena los pedidos de la ruta de forma global (Nearest Neighbor + 2-opt + Or-opt)
 * desde el CEDI para eliminar cruces/zigzags y genera la hoja de carga LIFO
 * (el más lejano se carga primero al fondo de la cava).
 */
export function computeSequences(orders: SimOrder[]): {
  unloadSequence: SimOrder[];
  lifoLoadSequence: SimOrder[];
} {
  const stops = aggregateOrdersByClientVrp(orders, getClientKey);
  const { unloadSequence, lifoLoadSequence } = sequenceStopsGlobally(stops);
  return { unloadSequence, lifoLoadSequence };
}

export function formatDurationMin(totalMin: number): string {
  const m = Math.max(0, Math.round(totalMin));
  const h = Math.floor(m / 60);
  const rem = m % 60;
  if (h === 0) return `${rem} min`;
  return rem === 0 ? `${h} h` : `${h} h ${rem} min`;
}

function formatFinishClock(totalMin: number, departureHour = 7): string {
  const startMinutes = departureHour * 60;
  const endMinutes = startMinutes + Math.round(totalMin);
  const h24 = Math.floor(endMinutes / 60) % 24;
  const mins = endMinutes % 60;
  const suffix = h24 >= 12 ? 'PM' : 'AM';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  const nextDay = endMinutes >= 24 * 60 ? ' (+1d)' : '';
  return `${h12}:${String(mins).padStart(2, '0')} ${suffix}${nextDay}`;
}

/**
 * Calcula la distancia vial estimada y el tiempo seguro de culminación de la ruta
 * considerando velocidad segura urbana/foránea, descarga por cliente/peso, margen de seguridad (12%)
 * y pausa obligatoria de descanso (30 min) para jornadas > 4.5 horas.
 */
export function computeSafeRouteEstimate(
  unloadSequence: SimOrder[],
  zone: EnrZona | undefined,
  isRetiro: boolean,
  predictiveModel?: PredictiveRoutingModel | null
): {
  estimatedDistanceKm: number;
  estimatedDrivingMin: number;
  estimatedServiceMin: number;
  estimatedTotalMin: number;
  estimatedFinishLabel: string;
  workdayAlert: 'OK' | 'LARGA' | 'EXCEDIDA';
  stopWindows: StopDeliveryWindow[];
  predictiveMeta: PredictiveRouteMeta;
} {
  if (unloadSequence.length === 0 || isRetiro) {
    return {
      estimatedDistanceKm: 0,
      estimatedDrivingMin: 0,
      estimatedServiceMin: unloadSequence.length * 8,
      estimatedTotalMin: unloadSequence.length * 8,
      estimatedFinishLabel: isRetiro ? 'Retiro en CEDI' : '-',
      workdayAlert: 'OK',
      stopWindows: [],
      predictiveMeta: {
        mode: predictiveModel?.mode || 'CALIBRANDO',
        sampleRoutes: predictiveModel?.totalHistoricalRoutes || 0,
        sampleDeliveries: predictiveModel?.totalHistoricalDeliveries || 0,
        confidencePct: predictiveModel?.globalConfidencePct || 50,
        learnedSpeedKmh: 0,
        avgUnloadMinPerStop: 8,
        trafficImpactMin: 0,
        windowRangeLabel: isRetiro ? 'Retiro CEDI' : '-',
      },
    };
  }

  // Group into unique physical stops preserving exact unload order
  const stops: {
    clientKey: string;
    codCliente: string;
    cliente: string;
    ciudad: string;
    lat: number | null;
    lng: number | null;
    kg: number;
    corridor: number;
  }[] = [];
  const seenIdx = new Map<string, number>();
  for (const o of unloadSequence) {
    const key = getClientKey(o);
    const existing = seenIdx.get(key);
    if (existing !== undefined) {
      stops[existing].kg += o.pesoKg || 0;
    } else {
      seenIdx.set(key, stops.length);
      stops.push({
        clientKey: key,
        codCliente: o.codCliente || '',
        cliente: o.cliente || 'Cliente',
        ciudad: o.displayCity || '',
        lat: o.latitud,
        lng: o.longitud,
        kg: o.pesoKg || 0,
        corridor: o.corridorOrder || 1,
      });
    }
  }

  const isUrban = zone ? zone.es_urbana : true;
  const tortuosity = isUrban ? 1.28 : 1.22;

  let prevLat = ORIGIN_COORDS.lat;
  let prevLng = ORIGIN_COORDS.lng;
  let rawDistanceKm = 0;

  const stopInputs: PredictiveStopInput[] = [];
  stops.forEach((st, idx) => {
    let legKm: number;
    if (st.lat !== null && st.lng !== null) {
      legKm = haversineKm(prevLat, prevLng, st.lat, st.lng) * tortuosity;
      prevLat = st.lat;
      prevLng = st.lng;
    } else {
      legKm = isUrban ? 4.5 : 12.0;
    }
    rawDistanceKm += legKm;
    stopInputs.push({
      stopNum: idx + 1,
      clientKey: st.clientKey,
      codCliente: st.codCliente,
      cliente: st.cliente,
      ciudad: st.ciudad,
      kg: st.kg,
      legKm,
    });
  });

  // Return leg back to CEDI Codizulca
  const returnKm =
    prevLat !== ORIGIN_COORDS.lat || prevLng !== ORIGIN_COORDS.lng
      ? haversineKm(prevLat, prevLng, ORIGIN_COORDS.lat, ORIGIN_COORDS.lng) * tortuosity
      : isUrban
      ? 6
      : 28;

  const estimatedDistanceKm = +(rawDistanceKm + returnKm).toFixed(1);
  const dynamic = computeDynamicStopWindows({
    stops: stopInputs,
    returnKm,
    zoneCode: zone?.codigo || 'Z-01',
    isUrban,
    startHour: 7,
    model: predictiveModel,
  });

  const isColdRoute = unloadSequence.some((o) => isColdThermal(o.perfilTermico));
  const maxAllowedMin = isColdRoute ? VRP_CONFIG.MAX_WORKDAY_MIN_COLD : VRP_CONFIG.MAX_WORKDAY_MIN_DRY;
  const warnMin = maxAllowedMin - 60;

  return {
    estimatedDistanceKm,
    estimatedDrivingMin: dynamic.estimatedDrivingMin,
    estimatedServiceMin: dynamic.estimatedServiceMin,
    estimatedTotalMin: dynamic.estimatedTotalMin,
    estimatedFinishLabel: formatFinishClock(dynamic.estimatedTotalMin, 7),
    workdayAlert: dynamic.estimatedTotalMin > maxAllowedMin ? 'EXCEDIDA' : dynamic.estimatedTotalMin > warnMin ? 'LARGA' : 'OK',
    stopWindows: dynamic.stopWindows,
    predictiveMeta: dynamic.predictiveMeta,
  };
}

/**
 * Recalcula todos los KPIs, título, subtítulo, secuencia LIFO, ocupación y justificación
 * de una ruta cada vez que se crea o se edita manualmente (evita títulos/datos desactualizados).
 */
export function recalculateRouteStats(
  route: SimRoute,
  fleet: EnrCamion[],
  zonesByCode: Map<string, EnrZona>,
  settings: RoutingSettings,
  predictiveModel?: PredictiveRoutingModel | null
): SimRoute {
  const orders = route.orders.map((o) => ({ ...o, rutaAsignada: route.id }));
  const totalPedidos = orders.length;
  const totalClientes = countUniqueClients(orders);
  const totalCajas = orders.reduce((acc, o) => acc + (o.cajas || 0), 0);
  const pesoTotalKg = +orders.reduce((acc, o) => acc + (o.pesoKg || 0), 0).toFixed(2);
  const totalMonto = +orders.reduce((acc, o) => acc + (o.totalPedido || 0), 0).toFixed(2);
  const perfilTermico = computeRouteThermal(orders);
  const { unloadSequence, lifoLoadSequence } = computeSequences(orders);

  // Derive active zones and cities dynamically from current orders
  const zoneCounts = new Map<string, number>();
  const citiesSet = new Set<string>();
  for (const o of orders) {
    zoneCounts.set(o.zonaCodigo, (zoneCounts.get(o.zonaCodigo) || 0) + 1);
    if (o.displayCity) citiesSet.add(o.displayCity);
  }
  const sortedZones = Array.from(zoneCounts.entries()).sort((a, b) => b[1] - a[1]);
  const primaryZoneCode = sortedZones[0]?.[0] || route.zonaCodigo || 'Z-99';
  const distinctZones = sortedZones.map(([z]) => z);
  const zonaLabel =
    distinctZones.length > 1
      ? distinctZones
          .map((zc) => zonesByCode.get(zc)?.etiqueta_corta || zc)
          .join(' + ')
      : zonesByCode.get(primaryZoneCode)?.nombre || primaryZoneCode;

  const citiesArr = Array.from(citiesSet);
  const corredor =
    citiesArr.length === 0
      ? 'Sin pedidos asignados'
      : citiesArr.slice(0, 4).join(' · ') +
        (citiesArr.length > 4 ? ` (+${citiesArr.length - 4})` : '');

  // Look up assigned truck details
  const truck = route.camionPlaca
    ? fleet.find((f) => f.placa === route.camionPlaca) || null
    : null;

  const capacidadKg = truck ? truck.capacidad_kg : 0;
  const ocupacionPct =
    capacidadKg > 0 ? +((pesoTotalKg / capacidadKg) * 100).toFixed(1) : 0;

  const isRetiro = primaryZoneCode === 'Z-08';
  let alertaCapacidad: SimRoute['alertaCapacidad'] = 'OK';
  if (isRetiro) {
    alertaCapacidad = 'RETIRO';
  } else if (!truck) {
    alertaCapacidad = 'SIN_CAMION';
  } else if (ocupacionPct > 100) {
    alertaCapacidad = 'SOBREPESO';
  } else if (ocupacionPct < 65 && totalPedidos > 0) {
    alertaCapacidad = 'BAJA';
  }

  // Build fresh human-readable justification
  const notes: string[] = [];
  if (isRetiro) {
    notes.push('Retiro en planta / despacho directo en almacén (no consume camión de flota).');
  } else if (!truck) {
    notes.push('Sin unidad disponible compatible en flota. Asigna un camión manualmente o libera unidades.');
  } else {
    if (isColdThermal(perfilTermico) && !isTruckColdCompatible(truck)) {
      notes.push('ALERTA TÉRMICA: esta ruta lleva frío/mixto pero tiene un camión SECO asignado.');
    } else if (perfilTermico === 'SECO' && isTruckColdCompatible(truck)) {
      notes.push('Ruta SECA asignada en unidad CAVA FRÍO por disponibilidad de flota.');
    }
    if (ocupacionPct > 100) {
      notes.push(
        `SOBREPESO: excede la capacidad de ${truck.capacidad_kg.toLocaleString()} kg en ${(
          pesoTotalKg - truck.capacidad_kg
        ).toFixed(0)} kg.`
      );
    } else if (ocupacionPct >= 80) {
      notes.push(`Aprovechamiento óptimo (${ocupacionPct}% — meta ≥80%) con carga balanceada.`);
    } else if (ocupacionPct < 65 && totalPedidos > 0) {
      notes.push(`Ocupación por debajo del piso 65% (${ocupacionPct}%): evalúa consolidar o asignar unidad más liviana.`);
    } else {
      notes.push(`Ocupación operativa (${ocupacionPct}% — sobre piso 65%, meta 80%).`);
    }
  }

  if (totalClientes > settings.maxStopsPerTruck) {
    notes.push(
      `ALERTA PARADAS: ${totalClientes} clientes superan el límite estricto de ${settings.maxStopsPerTruck}.`
    );
  }
  if (distinctZones.length > 1) {
    notes.push(`Ruta consolidada multi-zona (${distinctZones.join(' + ')}).`);
  }
  if (pesoTotalKg >= FTL_THRESHOLD_KG && totalClientes <= 2) {
    notes.push('Despacho FTL / carga directa de alto volumen.');
  }
  if (route.esManual) {
    notes.push('Ruta creada manualmente por coordinación.');
  }

  const primaryZoneObj = zonesByCode.get(primaryZoneCode);
  const eta = computeSafeRouteEstimate(unloadSequence, primaryZoneObj, isRetiro, predictiveModel);
  const angularSpreadDeg = isRetiro ? 0 : computeRouteAngularSpreadDeg(unloadSequence);

  if (eta.workdayAlert === 'EXCEDIDA') {
    notes.push(
      `JORNADA EXTENDIDA (${formatDurationMin(eta.estimatedTotalMin)}): se recomienda redistribuir paradas con otro chofer.`
    );
  }
  if (primaryZoneObj?.es_urbana && angularSpreadDeg > VRP_CONFIG.MAX_ANGULAR_SPREAD_DEG) {
    notes.push(
      `ARCO ANGULAR ${angularSpreadDeg}° (> ${VRP_CONFIG.MAX_ANGULAR_SPREAD_DEG}°): revisar dispersión respecto al CEDI.`
    );
  }

  return {
    ...route,
    zonaCodigo: primaryZoneCode,
    zonaLabel,
    corredor,
    perfilTermico,
    camionPlaca: truck ? truck.placa : null,
    vehiculo: truck ? truck.vehiculo : isRetiro ? 'RETIRO EN PLANTA' : 'SIN ASIGNAR',
    carroceria: truck ? truck.carroceria : isRetiro ? 'ALMACÉN' : '-',
    clasificacion: truck ? truck.clasificacion : isRetiro ? 'RETIRO' : '-',
    chofer:
      route.chofer &&
      route.chofer !== 'SIN CHOFER' &&
      route.chofer !== 'CLIENTE RETIRA' &&
      truck &&
      route.camionPlaca === truck.placa
        ? route.chofer
        : truck
        ? truck.chofer
        : isRetiro
        ? 'CLIENTE RETIRA'
        : 'SIN CHOFER',
    capacidadKg,
    orders,
    lifoLoadSequence,
    unloadSequence,
    totalPedidos,
    totalClientes,
    totalCajas,
    pesoTotalKg,
    totalMonto,
    ocupacionPct,
    alertaCapacidad,
    justificacion: notes.join(' '),
    angularSpreadDeg,
    ...eta,
  };
}

/**
 * Marca pedidos outliers por vendedor (>=70% de pedidos del vendedor en una zona, con >=3 pedidos).
 */
function markVendorOutliers(
  orders: SimOrder[],
  zonesByCode: Map<string, EnrZona>
): SimOrder[] {
  const byVendor = new Map<string, SimOrder[]>();
  for (const o of orders) {
    const v = (o.vendedor || 'SIN VENDEDOR').trim().toUpperCase();
    const arr = byVendor.get(v) || [];
    arr.push(o);
    byVendor.set(v, arr);
  }

  const vendorDominant = new Map<string, { zone: string; pct: number }>();
  for (const [vendor, list] of byVendor.entries()) {
    if (vendor === 'SIN VENDEDOR' || list.length < 3) continue;
    const zCount = new Map<string, number>();
    for (const o of list) {
      if (o.zonaCodigo === 'Z-99' || o.zonaCodigo === 'Z-08') continue;
      zCount.set(o.zonaCodigo, (zCount.get(o.zonaCodigo) || 0) + 1);
    }
    const top = Array.from(zCount.entries()).sort((a, b) => b[1] - a[1])[0];
    if (top) {
      const pct = Math.round((top[1] / list.length) * 100);
      if (pct >= 70) {
        vendorDominant.set(vendor, { zone: top[0], pct });
      }
    }
  }

  return orders.map((o) => {
    const v = (o.vendedor || 'SIN VENDEDOR').trim().toUpperCase();
    const dom = vendorDominant.get(v);
    if (dom && o.zonaCodigo !== dom.zone && o.zonaCodigo !== 'Z-08') {
      const zName = zonesByCode.get(dom.zone)?.etiqueta_corta || dom.zone;
      return {
        ...o,
        esOutlier: true,
        motivoOutlier: `Vendedor concentra ${dom.pct}% en ${dom.zone} (${zName}); confirmar ciudad/zona.`,
      };
    }
    return { ...o, esOutlier: false, motivoOutlier: '' };
  });
}

interface ClientBundle {
  clientKey: string;
  orders: SimOrder[];
  totalKg: number;
  corridor: number;
  distKm: number;
}

function groupByClient(orders: SimOrder[]): ClientBundle[] {
  const map = new Map<string, SimOrder[]>();
  for (const o of orders) {
    const k = getClientKey(o);
    const arr = map.get(k) || [];
    arr.push(o);
    map.set(k, arr);
  }
  return Array.from(map.entries()).map(([clientKey, list]) => ({
    clientKey,
    orders: list,
    totalKg: +list.reduce((a, b) => a + b.pesoKg, 0).toFixed(2),
    corridor: list[0].corridorOrder || 1,
    distKm: getOrderDistanceKm(list[0]),
  }));
}

function selectBestTruck(
  weightKg: number,
  perfil: ThermalProfile,
  zone: EnrZona | undefined,
  availableTrucks: EnrCamion[],
  usedPlacas: Set<string>
): EnrCamion | null {
  const candidates = availableTrucks.filter((t) => !usedPlacas.has(t.placa));
  if (candidates.length === 0) return null;

  const needCold = isColdThermal(perfil);
  const thermalPool = needCold
    ? candidates.filter(isTruckColdCompatible)
    : candidates;

  if (thermalPool.length === 0) return null;

  const minZ = zone?.min_camion_kg || 0;
  const maxZ = zone?.max_camion_kg || 999999;
  const isLongHaulForaneo =
    Boolean(zone) &&
    !zone!.es_urbana &&
    !['Z-05', 'Z-11', 'Z-12'].includes(zone!.codigo);

  const fitting = thermalPool.filter((t) => t.capacidad_kg >= weightKg);
  const pool = fitting.length > 0 ? fitting : thermalPool;

  pool.sort((a, b) => {
    // 0. En rutas foráneas largas (Perijá, Sur del Lago, Falcón, Trujillo), evitar PANEL gasolina
    if (isLongHaulForaneo) {
      const aPanel = a.carroceria === 'PANEL' ? 1 : 0;
      const bPanel = b.carroceria === 'PANEL' ? 1 : 0;
      if (aPanel !== bPanel) return aPanel - bPanel;
    }

    if (fitting.length > 0) {
      const occA = weightKg / a.capacidad_kg;
      const occB = weightKg / b.capacidad_kg;

      // 1. Priorizar unidades que logren el piso mínimo de 65% de ocupación
      const aMeetsFloor = occA >= VRP_CONFIG.MIN_UTILIZATION_PCT ? 0 : 1;
      const bMeetsFloor = occB >= VRP_CONFIG.MIN_UTILIZATION_PCT ? 0 : 1;
      if (aMeetsFloor !== bMeetsFloor) return aMeetsFloor - bMeetsFloor;

      // 2. Si ambos cumplen (o ambos faltan) el piso y la carga es SECA, preservar flota fría
      //    cuando haya furgón seco de tamaño equivalente o que cumpla el piso 65%
      if (!needCold) {
        const aCold = isTruckColdCompatible(a) ? 1 : 0;
        const bCold = isTruckColdCompatible(b) ? 1 : 0;
        if (aCold !== bCold && aMeetsFloor === 0 && bMeetsFloor === 0) {
          return aCold - bCold;
        }
      }

      // 3. Elegir la unidad más pequeña que quepa (maximiza ocupación hacia meta 80%+)
      if (a.capacidad_kg !== b.capacidad_kg) {
        return a.capacidad_kg - b.capacidad_kg;
      }

      // 4. Desempate por rango sugerido de zona
      const aInZone = a.capacidad_kg >= minZ && a.capacidad_kg <= maxZ ? 0 : 1;
      const bInZone = b.capacidad_kg >= minZ && b.capacidad_kg <= maxZ ? 0 : 1;
      return aInZone - bInZone;
    }

    // Si ninguno alcanza en peso, elegir el camión más grande disponible
    return b.capacidad_kg - a.capacidad_kg;
  });

  return pool[0] || null;
}

interface DraftRouteBucket {
  zonaCodes: string[];
  primaryZone: string;
  orders: SimOrder[];
}

export function generateOptimalRoutes(
  rawOrders: SimOrder[],
  fleet: EnrCamion[],
  zones: EnrZona[],
  settings: RoutingSettings,
  predictiveModel?: PredictiveRoutingModel | null
): { routes: SimRoute[]; orders: SimOrder[] } {
  const zonesByCode = new Map<string, EnrZona>();
  zones.forEach((z) => zonesByCode.set(z.codigo, z));

  const ordersWithOutliers = markVendorOutliers(rawOrders, zonesByCode);
  const availableTrucks = fleet.filter((t) => t.estado === 'DISPONIBLE' && t.disponible);

  const buckets: DraftRouteBucket[] = [];

  // Retiro en planta (Z-08): canal sin camión
  const retiroOrders = ordersWithOutliers.filter((o) => o.zonaCodigo === 'Z-08');
  if (retiroOrders.length > 0) {
    buckets.push({ zonaCodes: ['Z-08'], primaryZone: 'Z-08', orders: retiroOrders });
  }

  // Motor VRP Lean Six Sigma: Sweep Angular + Heijunka + Clarke-Wright + 2-opt/Or-opt + LIFO
  const deliveryOrders = ordersWithOutliers.filter((o) => o.zonaCodigo !== 'Z-08');
  if (deliveryOrders.length > 0) {
    const { buckets: vrpBuckets } = buildOptimizedBucketsLeanVRP(
      deliveryOrders,
      fleet,
      zones,
      settings,
      getClientKey
    );
    for (const vb of vrpBuckets) {
      if (vb.unloadSequence.length === 0) continue;
      buckets.push({
        zonaCodes: vb.zonaCodes,
        primaryZone: vb.primaryZone,
        orders: vb.unloadSequence,
      });
    }
  }

  // Sort buckets deterministically: Retiro last, largest cold routes first so they get best cold trucks
  buckets.sort((a, b) => {
    if (a.primaryZone === 'Z-08') return 1;
    if (b.primaryZone === 'Z-08') return -1;
    const coldA = isColdThermal(computeRouteThermal(a.orders)) ? 0 : 1;
    const coldB = isColdThermal(computeRouteThermal(b.orders)) ? 0 : 1;
    if (coldA !== coldB) return coldA - coldB;
    const kgA = a.orders.reduce((s, o) => s + o.pesoKg, 0);
    const kgB = b.orders.reduce((s, o) => s + o.pesoKg, 0);
    return kgB - kgA;
  });

  // Assign fleet trucks & build route objects (cold-heaviest first so cold trucks are preserved)
  const usedPlacas = new Set<string>();

  const draftRoutes: SimRoute[] = buckets.map((bucket, idx) => {
    const zone = zonesByCode.get(bucket.primaryZone);
    const tempId = `TMP-${idx + 1}`;

    const pesoKg = bucket.orders.reduce((s, o) => s + o.pesoKg, 0);
    const perfil = computeRouteThermal(bucket.orders);

    let assignedTruck: EnrCamion | null = null;
    if (bucket.primaryZone !== 'Z-08') {
      assignedTruck = selectBestTruck(pesoKg, perfil, zone, availableTrucks, usedPlacas);
      if (assignedTruck) usedPlacas.add(assignedTruck.placa);
    }

    const baseRoute: SimRoute = {
      id: tempId,
      zonaCodigo: bucket.primaryZone,
      zonaLabel: zone?.nombre || bucket.primaryZone,
      corredor: '',
      perfilTermico: perfil,
      camionPlaca: assignedTruck?.placa ?? null,
      vehiculo: assignedTruck?.vehiculo ?? 'SIN ASIGNAR',
      carroceria: assignedTruck?.carroceria ?? '-',
      clasificacion: assignedTruck?.clasificacion ?? '-',
      chofer: assignedTruck?.chofer ?? 'SIN CHOFER',
      capacidadKg: assignedTruck?.capacidad_kg ?? 0,
      orders: bucket.orders,
      lifoLoadSequence: [],
      unloadSequence: [],
      totalPedidos: 0,
      totalClientes: 0,
      totalCajas: 0,
      pesoTotalKg: 0,
      totalMonto: 0,
      ocupacionPct: 0,
      alertaCapacidad: 'OK',
      justificacion: '',
      estimatedDistanceKm: 0,
      estimatedDrivingMin: 0,
      estimatedServiceMin: 0,
      estimatedTotalMin: 0,
      estimatedFinishLabel: '-',
      workdayAlert: 'OK',
    };

    return recalculateRouteStats(baseRoute, fleet, zonesByCode, settings, predictiveModel);
  });

  // Sort deterministically by Zone (Z-01 -> Z-12, Retiro last) then cold-first & weight,
  // and assign clean sequential names: RUTA 1, RUTA 2, RUTA 3...
  draftRoutes.sort((a, b) => {
    if (a.zonaCodigo === 'Z-08' && b.zonaCodigo !== 'Z-08') return 1;
    if (b.zonaCodigo === 'Z-08' && a.zonaCodigo !== 'Z-08') return -1;
    const zCmp = a.zonaCodigo.localeCompare(b.zonaCodigo, undefined, { numeric: true });
    if (zCmp !== 0) return zCmp;
    const coldA = isColdThermal(a.perfilTermico) ? 0 : 1;
    const coldB = isColdThermal(b.perfilTermico) ? 0 : 1;
    if (coldA !== coldB) return coldA - coldB;
    return b.pesoTotalKg - a.pesoTotalKg;
  });

  let routeSeq = 0;
  let retiroSeq = 0;
  const routes: SimRoute[] = draftRoutes.map((r) => {
    let finalId: string;
    if (r.zonaCodigo === 'Z-08') {
      retiroSeq += 1;
      finalId = retiroSeq === 1 ? 'RETIRO EN PLANTA' : `RETIRO EN PLANTA ${retiroSeq}`;
    } else {
      routeSeq += 1;
      finalId = `RUTA ${routeSeq}`;
    }
    const taggedOrders = r.orders.map((o) => ({ ...o, rutaAsignada: finalId }));
    const taggedLifo = r.lifoLoadSequence.map((o) => ({ ...o, rutaAsignada: finalId }));
    const taggedUnload = r.unloadSequence.map((o) => ({ ...o, rutaAsignada: finalId }));
    return {
      ...r,
      id: finalId,
      orders: taggedOrders,
      lifoLoadSequence: taggedLifo,
      unloadSequence: taggedUnload,
    };
  });

  const orderMap = new Map<string, SimOrder>();
  for (const r of routes) {
    for (const o of r.orders) {
      orderMap.set(o.nroPedido, o);
    }
  }
  const updatedOrders = ordersWithOutliers.map((o) => orderMap.get(o.nroPedido) || o);

  return { routes, orders: updatedOrders };
}

export function getNextSequentialRouteId(existingRoutes: SimRoute[]): string {
  const usedNums = new Set<number>();
  for (const r of existingRoutes) {
    const m = r.id.match(/^RUTA\s+(\d+)$/i);
    if (m) usedNums.add(Number(m[1]));
  }
  let n = 1;
  while (usedNums.has(n) || existingRoutes.some((r) => r.id === `RUTA ${n}`)) {
    n++;
  }
  return `RUTA ${n}`;
}

/**
 * Construye URL de Google Maps en orden de descarga usando coordenadas GPS exactas cuando existen.
 */
export function buildGoogleMapsUrl(route: SimRoute): string {
  const seen = new Set<string>();
  const stops: string[] = [];

  for (const o of route.unloadSequence) {
    const key = getClientKey(o);
    if (seen.has(key)) continue;
    seen.add(key);
    if (o.latitud !== null && o.longitud !== null) {
      stops.push(`${o.latitud.toFixed(6)},${o.longitud.toFixed(6)}`);
    } else {
      stops.push(`${o.cliente}, ${o.displayCity}, Venezuela`);
    }
  }

  const origin = `${ORIGIN_COORDS.lat},${ORIGIN_COORDS.lng}`;
  if (stops.length === 0) {
    return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(origin)}`;
  }

  // Google Maps web supports up to 9 waypoints + 1 destination cleanly
  const limited = stops.slice(0, 10);
  const destination = limited[limited.length - 1];
  const waypoints = limited.slice(0, -1);

  const params = new URLSearchParams({
    api: '1',
    origin,
    destination,
    travelmode: 'driving',
  });
  if (waypoints.length > 0) {
    params.set('waypoints', waypoints.join('|'));
  }
  return `https://www.google.com/maps/dir/?${params.toString()}`;
}

/**
 * Analiza las rutas actuales y genera sugerencias accionables de redistribución
 * basadas en carga de pedidos/paradas, jornada segura estimada, sobrepeso y subutilización.
 */
export function computeRedistributionSuggestions(
  routes: SimRoute[],
  fleet: EnrCamion[],
  zones: EnrZona[],
  settings: RoutingSettings
): RedistributionSuggestion[] {
  const suggestions: RedistributionSuggestion[] = [];
  const zonesByCode = new Map(zones.map((z) => [z.codigo, z]));
  const usedPlacas = new Set(routes.map((r) => r.camionPlaca).filter(Boolean) as string[]);
  const freeTrucks = fleet.filter(
    (t) => t.estado === 'DISPONIBLE' && t.disponible && !usedPlacas.has(t.placa)
  );

  // 1. Overweight swap OR Split overloaded route (by stops, time > 8.5h, or multi-stop overweight)
  for (const r of routes) {
    if (r.zonaCodigo === 'Z-08' || r.orders.length === 0) continue;

    if (r.alertaCapacidad === 'SOBREPESO') {
      const needCold = isColdThermal(r.perfilTermico);
      const biggerTruck = freeTrucks
        .filter((t) => t.capacidad_kg >= r.pesoTotalKg && (!needCold || isTruckColdCompatible(t)))
        .sort((a, b) => a.capacidad_kg - b.capacidad_kg)[0];

      if (biggerTruck) {
        suggestions.push({
          id: `swap-${r.id}`,
          type: 'SWAP_TRUCK',
          severity: 'ALTA',
          title: `Cambiar camión en ${r.id} (${r.ocupacionPct}% sobrepeso)`,
          description: `${r.id} lleva ${r.pesoTotalKg.toLocaleString()} kg en ${r.camionPlaca} (${r.capacidadKg} kg). Puedes asignarla a ${biggerTruck.placa} (${biggerTruck.vehiculo} · ${biggerTruck.capacidad_kg.toLocaleString()} kg · ${biggerTruck.chofer}).`,
          sourceRouteId: r.id,
          recommendedTruckPlaca: biggerTruck.placa,
          actionLabel: `Asignar ${biggerTruck.placa}`,
        });
        continue;
      }
    }

    const overloadedByTime = r.estimatedTotalMin > 510 && r.totalClientes >= 4;
    const overloadedByStops = r.totalClientes > Math.min(18, settings.maxStopsPerTruck - 4);
    const multiStopOverweight = r.alertaCapacidad === 'SOBREPESO' && r.totalClientes >= 2;

    if ((overloadedByTime || overloadedByStops || multiStopOverweight) && freeTrucks.length > 0) {
      const reasons: string[] = [];
      if (multiStopOverweight) reasons.push(`sobrepeso (${r.ocupacionPct}%)`);
      if (overloadedByTime) reasons.push(`jornada larga (${formatDurationMin(r.estimatedTotalMin)})`);
      if (overloadedByStops) reasons.push(`${r.totalClientes} paradas asignadas a un solo chofer`);

      suggestions.push({
        id: `split-${r.id}`,
        type: 'SPLIT_ROUTE',
        severity: multiStopOverweight || r.estimatedTotalMin > 540 ? 'ALTA' : 'MEDIA',
        title: `Dividir ${r.id} en 2 choferes`,
        description: `${r.id} (${r.chofer}) acumula ${reasons.join(' y ')}. Dividirla en dos mitades del corredor reduce la jornada a ~${formatDurationMin(
          Math.round(r.estimatedTotalMin * 0.56)
        )} por chofer.`,
        sourceRouteId: r.id,
        actionLabel: 'Dividir en 2 rutas',
      });
    }
  }

  // 2. Rebalance two routes in the SAME zone with uneven stop/time load
  const byZone = new Map<string, SimRoute[]>();
  for (const r of routes) {
    if (r.zonaCodigo === 'Z-08' || r.orders.length === 0) continue;
    const arr = byZone.get(r.zonaCodigo) || [];
    arr.push(r);
    byZone.set(r.zonaCodigo, arr);
  }

  for (const [zCode, list] of byZone.entries()) {
    if (list.length < 2) continue;
    const sorted = [...list].sort((a, b) => b.totalClientes - a.totalClientes);
    const heavy = sorted[0];
    const light = sorted[sorted.length - 1];
    const stopDiff = heavy.totalClientes - light.totalClientes;
    const timeDiff = heavy.estimatedTotalMin - light.estimatedTotalMin;

    if (
      stopDiff >= 5 &&
      timeDiff >= 90 &&
      heavy.totalClientes >= 7 &&
      heavy.perfilTermico === light.perfilTermico
    ) {
      suggestions.push({
        id: `rebal-${heavy.id}-${light.id}`,
        type: 'REBALANCE_PAIR',
        severity: 'MEDIA',
        title: `Equilibrar ${heavy.id} ↔ ${light.id} (${zCode})`,
        description: `${heavy.id} tiene ${heavy.totalClientes} paradas (${formatDurationMin(
          heavy.estimatedTotalMin
        )}) frente a ${light.totalClientes} paradas (${formatDurationMin(
          light.estimatedTotalMin
        )}) en ${light.id}. Redistribuir ~${Math.floor(stopDiff / 2)} clientes nivela ambos choferes.`,
        sourceRouteId: heavy.id,
        targetRouteId: light.id,
        actionLabel: 'Nivelar choferes',
      });
    }
  }

  // 3. Merge two underutilized compatible routes (same zone or adjacent urban) to save 1 truck
  const mergedAlready = new Set<string>();
  for (let i = 0; i < routes.length; i++) {
    const a = routes[i];
    if (
      a.zonaCodigo === 'Z-08' ||
      a.orders.length === 0 ||
      a.ocupacionPct >= 65 ||
      mergedAlready.has(a.id)
    ) {
      continue;
    }
    const zA = zonesByCode.get(a.zonaCodigo);
    const adj = (zA?.zonas_adyacentes || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    for (let j = i + 1; j < routes.length; j++) {
      const b = routes[j];
      if (
        b.zonaCodigo === 'Z-08' ||
        b.orders.length === 0 ||
        b.ocupacionPct >= 65 ||
        mergedAlready.has(b.id)
      ) {
        continue;
      }
      if (isForbiddenZonePair(a.zonaCodigo, b.zonaCodigo)) continue;
      if (
        a.zonaCodigo !== b.zonaCodigo &&
        computeRouteAngularSpreadDeg([...a.orders, ...b.orders]) > VRP_CONFIG.MAX_ANGULAR_SPREAD_DEG
      ) {
        continue;
      }
      const sameOrAdj = a.zonaCodigo === b.zonaCodigo || adj.includes(b.zonaCodigo);
      if (!sameOrAdj) continue;

      const combinedOrders = [...a.orders, ...b.orders];
      const combinedClients = countUniqueClients(combinedOrders);
      const combinedKg = +(a.pesoTotalKg + b.pesoTotalKg).toFixed(1);
      const targetCap = Math.max(a.capacidadKg, b.capacidadKg);
      if (
        combinedClients > settings.maxStopsPerTruck ||
        targetCap <= 0 ||
        combinedKg > targetCap * 0.96
      ) {
        continue;
      }
      // Thermal compatibility check
      const combinedCold = isColdThermal(a.perfilTermico) || isColdThermal(b.perfilTermico);
      const targetTruck = fleet.find(
        (t) => t.placa === (a.capacidadKg >= b.capacidadKg ? a.camionPlaca : b.camionPlaca)
      );
      if (combinedCold && targetTruck && !isTruckColdCompatible(targetTruck)) continue;

      if (a.estimatedTotalMin + b.estimatedTotalMin > (combinedCold ? VRP_CONFIG.MAX_WORKDAY_MIN_COLD : VRP_CONFIG.MAX_WORKDAY_MIN_DRY)) continue;

      mergedAlready.add(a.id);
      mergedAlready.add(b.id);
      suggestions.push({
        id: `merge-${a.id}-${b.id}`,
        type: 'MERGE_ROUTES',
        severity: 'OPTIMIZACION',
        title: `Consolidar ${a.id} + ${b.id} (liberas 1 camión)`,
        description: `Ambas rutas tienen baja ocupación (${a.ocupacionPct}% y ${b.ocupacionPct}%). Juntas suman ${combinedKg.toLocaleString()} kg (${combinedClients} clientes) y caben en una sola unidad.`,
        sourceRouteId: a.id,
        targetRouteId: b.id,
        actionLabel: 'Consolidar en 1 ruta',
      });
      break;
    }
  }

  return suggestions;
}

/**
 * Ejecuta una sugerencia de redistribución en 1 clic devolviendo las rutas y pedidos actualizados.
 */
export function applyRedistributionSuggestion(
  suggestion: RedistributionSuggestion,
  routes: SimRoute[],
  orders: SimOrder[],
  fleet: EnrCamion[],
  zones: EnrZona[],
  settings: RoutingSettings
): { routes: SimRoute[]; orders: SimOrder[]; summary: string } {
  const zonesByCode = new Map(zones.map((z) => [z.codigo, z]));
  const availableTrucks = fleet.filter((t) => t.estado === 'DISPONIBLE' && t.disponible);
  const usedPlacas = new Set(routes.map((r) => r.camionPlaca).filter(Boolean) as string[]);

  let nextRoutes = [...routes];

  if (suggestion.type === 'SWAP_TRUCK' && suggestion.recommendedTruckPlaca) {
    nextRoutes = nextRoutes.map((r) =>
      r.id === suggestion.sourceRouteId
        ? recalculateRouteStats(
            { ...r, camionPlaca: suggestion.recommendedTruckPlaca!, chofer: 'SIN CHOFER' },
            fleet,
            zonesByCode,
            settings
          )
        : r
    );
    const updatedOrders = syncOrdersFromRoutes(orders, nextRoutes);
    return {
      routes: nextRoutes,
      orders: updatedOrders,
      summary: `Unidad ${suggestion.recommendedTruckPlaca} asignada a ${suggestion.sourceRouteId}.`,
    };
  }

  if (suggestion.type === 'SPLIT_ROUTE') {
    const src = nextRoutes.find((r) => r.id === suggestion.sourceRouteId);
    if (!src || src.orders.length < 2) {
      return { routes, orders, summary: 'No hay suficientes pedidos para dividir esta ruta.' };
    }
    const clientBundles = groupByClient(src.unloadSequence);
    const mid = Math.ceil(clientBundles.length / 2);
    const firstHalf = clientBundles.slice(0, mid).flatMap((b) => b.orders);
    const secondHalf = clientBundles.slice(mid).flatMap((b) => b.orders);

    const zObj = zonesByCode.get(src.zonaCodigo);
    const newId = getNextSequentialRouteId(nextRoutes);

    const secondKg = secondHalf.reduce((a, b) => a + b.pesoKg, 0);
    const secondPerfil = computeRouteThermal(secondHalf);
    const newTruck = selectBestTruck(secondKg, secondPerfil, zObj, availableTrucks, usedPlacas);

    const updatedFirst = recalculateRouteStats(
      { ...src, orders: firstHalf },
      fleet,
      zonesByCode,
      settings
    );
    const createdSecond = recalculateRouteStats(
      {
        ...src,
        id: newId,
        camionPlaca: newTruck?.placa ?? null,
        chofer: newTruck?.chofer ?? 'SIN CHOFER',
        orders: secondHalf,
      },
      fleet,
      zonesByCode,
      settings
    );

    nextRoutes = nextRoutes.flatMap((r) =>
      r.id === src.id ? [updatedFirst, createdSecond] : [r]
    );
    const updatedOrders = syncOrdersFromRoutes(orders, nextRoutes);
    return {
      routes: nextRoutes,
      orders: updatedOrders,
      summary: `${src.id} dividida en ${updatedFirst.id} (${updatedFirst.totalClientes} cl) y ${createdSecond.id} (${createdSecond.totalClientes} cl).`,
    };
  }

  if (suggestion.type === 'REBALANCE_PAIR' && suggestion.targetRouteId) {
    const heavy = nextRoutes.find((r) => r.id === suggestion.sourceRouteId);
    const light = nextRoutes.find((r) => r.id === suggestion.targetRouteId);
    if (!heavy || !light) return { routes, orders, summary: 'Rutas no encontradas.' };

    const heavyBundles = groupByClient(heavy.unloadSequence);
    const toMoveCount = Math.max(1, Math.floor((heavy.totalClientes - light.totalClientes) / 2));
    const movedOrders: SimOrder[] = [];
    const remainingOrders: SimOrder[] = [];

    let lightKg = light.pesoTotalKg;
    const capLimit = light.capacidadKg > 0 ? light.capacidadKg : 5000;

    // Move from tail of heavy corridor to light without exceeding light truck capacity
    for (let i = heavyBundles.length - 1; i >= 0; i--) {
      const b = heavyBundles[i];
      if (
        movedOrders.length < toMoveCount * 2 &&
        countUniqueClients(movedOrders) < toMoveCount &&
        lightKg + b.totalKg <= capLimit
      ) {
        movedOrders.push(...b.orders);
        lightKg += b.totalKg;
      } else {
        remainingOrders.push(...b.orders);
      }
    }

    if (movedOrders.length === 0) {
      return {
        routes,
        orders,
        summary: `No se pudieron mover clientes a ${light.id} sin exceder su capacidad.`,
      };
    }

    nextRoutes = nextRoutes.map((r) => {
      if (r.id === heavy.id) {
        return recalculateRouteStats(
          { ...r, orders: remainingOrders },
          fleet,
          zonesByCode,
          settings
        );
      }
      if (r.id === light.id) {
        return recalculateRouteStats(
          { ...r, orders: [...r.orders, ...movedOrders] },
          fleet,
          zonesByCode,
          settings
        );
      }
      return r;
    });

    const updatedOrders = syncOrdersFromRoutes(orders, nextRoutes);
    return {
      routes: nextRoutes,
      orders: updatedOrders,
      summary: `Redistribuidos ${movedOrders.length} pedidos de ${heavy.id} hacia ${light.id}.`,
    };
  }

  if (suggestion.type === 'MERGE_ROUTES' && suggestion.targetRouteId) {
    const a = nextRoutes.find((r) => r.id === suggestion.sourceRouteId);
    const b = nextRoutes.find((r) => r.id === suggestion.targetRouteId);
    if (!a || !b) return { routes, orders, summary: 'Rutas no encontradas.' };

    const keepTruckPlaca = a.capacidadKg >= b.capacidadKg ? a.camionPlaca : b.camionPlaca;
    const merged = recalculateRouteStats(
      {
        ...a,
        camionPlaca: keepTruckPlaca,
        orders: [...a.orders, ...b.orders],
      },
      fleet,
      zonesByCode,
      settings
    );
    nextRoutes = nextRoutes
      .filter((r) => r.id !== b.id)
      .map((r) => (r.id === a.id ? merged : r));

    const updatedOrders = syncOrdersFromRoutes(orders, nextRoutes);
    return {
      routes: nextRoutes,
      orders: updatedOrders,
      summary: `${a.id} y ${b.id} consolidadas en ${merged.id} (1 camión liberado).`,
    };
  }

  return { routes, orders, summary: 'Sin cambios aplicados.' };
}

function syncOrdersFromRoutes(orders: SimOrder[], routes: SimRoute[]): SimOrder[] {
  const byNro = new Map<string, SimOrder>();
  for (const r of routes) {
    for (const o of r.orders) byNro.set(o.nroPedido, o);
  }
  return orders.map((o) => byNro.get(o.nroPedido) || o);
}
