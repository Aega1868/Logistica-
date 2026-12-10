/**
 * ============================================================================
 * CODIZULCA — MOTOR DE ENRUTAMIENTO VRP LEAN SIX SIGMA + HEIJUNKA
 * ============================================================================
 * Principios implementados:
 *  1. Poka-Yoke Geográfico + Barrido Angular (Sweep Algorithm):
 *     - Calcula ángulo polar (atan2) respecto al CEDI (10.585, -71.645).
 *     - Prohíbe que cualquier ruta urbana exceda MAX_ANGULAR_SPREAD_DEG (65°)
 *       alrededor del CEDI, eliminando cruces Norte <-> Sur (ej. Mara + La Cañada).
 *  2. Consolidación por Ahorros de Clarke-Wright:
 *     - Reemplaza la fusión ciega (< 72% por etiqueta de zona).
 *     - Solo consolida dos buckets urbanos adyacentes si cumplen los 7 guardarraíles
 *       (pares prohibidos, adyacencia declarada, capacidad/paradas, compatibilidad
 *       térmica, distancia entre centroides <= 8.5 km, arco <= 65°, ahorro real >= 2 km
 *       y jornada <= 450 min).
 *  3. Heijunka — Nivelación Equitativa de Carga (Lean Six Sigma):
 *     - Calcula el número óptimo de camiones K por sector y balancea paradas en
 *       frontera minimizando la varianza (sigma) de ocupación % y paradas.
 *     - Protege clientes FTL multi-pedido dividiendo pedidos que excedan la capacidad
 *       de una sola unidad (cero sobrecargas > 100%).
 *  4. Secuenciación Global Nearest Neighbor + 2-opt + Or-opt + LIFO:
 *     - Optimiza el recorrido completo del camión e invierte el orden para LIFO.
 * ============================================================================
 */

import type {
  EnrCamion,
  EnrZona,
  RoutingSettings,
  SimOrder,
  SimRoute,
  SixSigmaRouteKPIs,
  ThermalProfile,
} from '../types';

export const CEDI_ORIGIN = {
  lat: 10.585,
  lng: -71.645,
  label: 'CEDI Codizulca — Zona Industrial, Maracaibo',
} as const;

export const VRP_CONFIG = {
  FTL_THRESHOLD_KG: 4200,
  MIN_UTILIZATION_PCT: 0.65,
  TARGET_UTILIZATION_PCT: 0.80,
  MAX_ANGULAR_SPREAD_DEG: 65,
  MAX_CENTROID_DIST_KM: 10.0,
  MIN_CLARKE_WRIGHT_SAVINGS_KM: 2.0,
  MAX_WORKDAY_MIN: 570,
  MAX_WORKDAY_MIN_COLD: 510,
  MAX_WORKDAY_MIN_DRY: 570,
  AVG_URBAN_SPEED_KMH: 28,
  AVG_HIGHWAY_SPEED_KMH: 55,
  AVG_UNLOAD_MIN_PER_STOP: 12,
  ROAD_TORTUOSITY_FACTOR: 1.28,
  TWO_OPT_MAX_PASSES: 25,
  HEIJUNKA_MAX_ITERS: 40,
} as const;

export function getMaxWorkdayMinForProfile(perfil: ThermalProfile): number {
  return perfil === 'FRIO' || perfil === 'CONGELADO' || perfil === 'MIXTO'
    ? VRP_CONFIG.MAX_WORKDAY_MIN_COLD
    : VRP_CONFIG.MAX_WORKDAY_MIN_DRY;
}

/**
 * Matriz Poka-Yoke de pares de zonas PROHIBIDOS para consolidación
 * (evita cruzar el CEDI o mezclar corredores foráneos con urbanos).
 */
export const FORBIDDEN_ZONE_PAIRS: ReadonlyArray<[string, string]> = [
  ['Z-11', 'Z-03'], // La Cañada (Sur) JAMÁS con Maracaibo Oeste
  ['Z-11', 'Z-01'], // La Cañada (Sur) JAMÁS con Maracaibo Norte
  ['Z-11', 'Z-12'], // La Cañada (Sur) JAMÁS con Mara / El Moján
  ['Z-12', 'Z-01'], // Mara / El Moján JAMÁS con Maracaibo Urbano / Norte
  ['Z-12', 'Z-02'], // Mara / El Moján JAMÁS con Maracaibo Centro
  ['Z-12', 'Z-03'], // Mara / El Moján JAMÁS con Maracaibo Oeste
  ['Z-12', 'Z-04'], // Mara / El Moján JAMÁS con San Francisco / Sur
  ['Z-04', 'Z-01'], // San Francisco (Sur) JAMÁS con Maracaibo Norte
  ['Z-04', 'Z-03'], // San Francisco (Sur) JAMÁS con Maracaibo Oeste
];

export interface VrpClientStop {
  clientKey: string;
  cliente: string;
  codCliente: string;
  zonaCodigo: string;
  displayCity: string;
  lat: number | null;
  lng: number | null;
  totalKg: number;
  totalCajas: number;
  totalMonto: number;
  perfilTermico: ThermalProfile;
  bearingFromCediDeg: number; // [0, 360)
  distFromCediKm: number;
  orders: SimOrder[];
}

export interface VrpRouteBucket {
  primaryZone: string;
  zonaCodes: string[];
  stops: VrpClientStop[];
  totalKg: number;
  perfilTermico: ThermalProfile;
  maxCapKg: number;
  maxStops: number;
}

export interface EnrichedVrpBucket extends VrpRouteBucket {
  orderedStops: VrpClientStop[];
  unloadSequence: SimOrder[];
  lifoLoadSequence: SimOrder[];
  estimatedMetrics: ReturnType<typeof estimateBucketMetrics>;
  angularSpreadDeg: number;
}

// ----------------------------------------------------------------------------
// Geometría GPS (Haversine, ángulo polar, arco circular mínimo, centroide)
// ----------------------------------------------------------------------------

function haversineKmLocal(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function estimatedRoadKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  return haversineKmLocal(lat1, lng1, lat2, lng2) * VRP_CONFIG.ROAD_TORTUOSITY_FACTOR;
}

/**
 * Ángulo polar [0, 360) desde el CEDI (0° = Este, 90° = Norte, 180° = Oeste, 270° = Sur).
 */
export function polarBearingFromCediDeg(lat: number, lng: number): number {
  const rad = Math.atan2(lat - CEDI_ORIGIN.lat, lng - CEDI_ORIGIN.lng);
  return ((rad * 180) / Math.PI + 360) % 360;
}

/**
 * Calcula el mínimo arco angular [0, 360] que cubre un conjunto de ángulos polares
 * (maneja correctamente el cruce 359° -> 0°).
 */
export function computeAngularSpreadDeg(anglesDeg: number[]): number {
  if (anglesDeg.length <= 1) return 0;
  const sorted = [...anglesDeg].sort((a, b) => a - b);
  let maxGap = 0;
  for (let i = 1; i < sorted.length; i++) {
    maxGap = Math.max(maxGap, sorted[i] - sorted[i - 1]);
  }
  const wrapGap = 360 - sorted[sorted.length - 1] + sorted[0];
  maxGap = Math.max(maxGap, wrapGap);
  return Math.max(0, 360 - maxGap);
}

export function computeRouteAngularSpreadDeg(orders: SimOrder[]): number {
  const angles: number[] = [];
  const seenCoords = new Set<string>();
  for (const o of orders) {
    if (o.latitud === null || o.longitud === null) continue;
    const coordKey = `${o.latitud.toFixed(4)}_${o.longitud.toFixed(4)}`;
    if (seenCoords.has(coordKey)) continue;
    seenCoords.add(coordKey);
    angles.push(polarBearingFromCediDeg(o.latitud, o.longitud));
  }
  return Number(computeAngularSpreadDeg(angles).toFixed(1));
}

export function computeCentroid(stops: VrpClientStop[]): { lat: number; lng: number } | null {
  const gpsStops = stops.filter((s) => s.lat !== null && s.lng !== null);
  if (gpsStops.length === 0) return null;
  const lat = gpsStops.reduce((acc, s) => acc + (s.lat as number), 0) / gpsStops.length;
  const lng = gpsStops.reduce((acc, s) => acc + (s.lng as number), 0) / gpsStops.length;
  return { lat, lng };
}

export function isForbiddenZonePair(zA: string, zB: string): boolean {
  if (zA === zB) return false;
  return FORBIDDEN_ZONE_PAIRS.some(
    ([a, b]) => (a === zA && b === zB) || (a === zB && b === zA)
  );
}

// ----------------------------------------------------------------------------
// Agregación de clientes (usando llave física exacta) y perfil térmico
// ----------------------------------------------------------------------------

function isColdProfile(p: ThermalProfile): boolean {
  return p === 'FRIO' || p === 'CONGELADO' || p === 'MIXTO';
}

function mergeThermalProfiles(profiles: ThermalProfile[]): ThermalProfile {
  const hasCold = profiles.some((p) => p === 'FRIO' || p === 'CONGELADO' || p === 'MIXTO');
  const hasDry = profiles.some((p) => p === 'SECO' || p === 'MIXTO');
  if (hasCold && hasDry) return 'MIXTO';
  if (profiles.includes('CONGELADO')) return 'CONGELADO';
  if (hasCold) return 'FRIO';
  return 'SECO';
}

/**
 * Normaliza mixedConsolidationThreshold: en Supabase `enr_reglas_configuracion`
 * se guarda como fracción (ej. 0.40 = 40% de capacidad), pero también soporta kg (> 1).
 */
function resolveMixedThresholdKg(threshold: number, maxCapKg: number): number {
  if (!Number.isFinite(threshold) || threshold <= 0) return 0;
  return threshold <= 1 ? threshold * maxCapKg : threshold;
}

export function aggregateOrdersByClientVrp(
  orders: SimOrder[],
  getStopKeyFn: (order: SimOrder) => string
): VrpClientStop[] {
  const grouped = new Map<string, SimOrder[]>();
  for (const ord of orders) {
    const key = `${ord.zonaCodigo}::${getStopKeyFn(ord)}`;
    const list = grouped.get(key) ?? [];
    list.push(ord);
    grouped.set(key, list);
  }

  const stops: VrpClientStop[] = [];
  for (const [clientKey, list] of grouped.entries()) {
    const first = list[0];
    const gpsOrder = list.find((o) => o.latitud !== null && o.longitud !== null);
    const lat = gpsOrder?.latitud ?? null;
    const lng = gpsOrder?.longitud ?? null;

    stops.push({
      clientKey,
      cliente: first.cliente,
      codCliente: first.codCliente,
      zonaCodigo: first.zonaCodigo,
      displayCity: first.displayCity,
      lat,
      lng,
      totalKg: Number(list.reduce((s, o) => s + o.pesoKg, 0).toFixed(2)),
      totalCajas: list.reduce((s, o) => s + o.cajas, 0),
      totalMonto: Number(list.reduce((s, o) => s + o.totalPedido, 0).toFixed(2)),
      perfilTermico: mergeThermalProfiles(list.map((o) => o.perfilTermico)),
      bearingFromCediDeg:
        lat !== null && lng !== null ? polarBearingFromCediDeg(lat, lng) : 0,
      distFromCediKm:
        lat !== null && lng !== null
          ? haversineKmLocal(CEDI_ORIGIN.lat, CEDI_ORIGIN.lng, lat, lng)
          : 0,
      orders: list,
    });
  }
  return stops;
}

// ----------------------------------------------------------------------------
// Secuenciación global: Nearest Neighbor + 2-opt + Or-opt + LIFO
// ----------------------------------------------------------------------------

export function estimateBucketMetrics(
  stops: VrpClientStop[],
  isUrban: boolean
): {
  distanceKm: number;
  drivingMin: number;
  serviceMin: number;
  totalMin: number;
} {
  const gps = stops.filter((s) => s.lat !== null && s.lng !== null);
  let distanceKm = 0;
  let prevLat: number = CEDI_ORIGIN.lat;
  let prevLng: number = CEDI_ORIGIN.lng;

  for (const stop of gps) {
    distanceKm += estimatedRoadKm(prevLat, prevLng, stop.lat as number, stop.lng as number);
    prevLat = stop.lat as number;
    prevLng = stop.lng as number;
  }
  if (gps.length > 0) {
    distanceKm += estimatedRoadKm(prevLat, prevLng, CEDI_ORIGIN.lat, CEDI_ORIGIN.lng);
  }

  const speed = isUrban ? VRP_CONFIG.AVG_URBAN_SPEED_KMH : VRP_CONFIG.AVG_HIGHWAY_SPEED_KMH;
  const drivingMin = (distanceKm / speed) * 60;
  const serviceMin = stops.length * VRP_CONFIG.AVG_UNLOAD_MIN_PER_STOP;
  return {
    distanceKm: Number(distanceKm.toFixed(1)),
    drivingMin: Math.round(drivingMin),
    serviceMin: Math.round(serviceMin),
    totalMin: Math.round(drivingMin + serviceMin),
  };
}

function openRouteDistanceKm(seq: VrpClientStop[]): number {
  if (seq.length === 0) return 0;
  let total = haversineKmLocal(
    CEDI_ORIGIN.lat,
    CEDI_ORIGIN.lng,
    seq[0].lat as number,
    seq[0].lng as number
  );
  for (let i = 0; i < seq.length - 1; i++) {
    total += haversineKmLocal(
      seq[i].lat as number,
      seq[i].lng as number,
      seq[i + 1].lat as number,
      seq[i + 1].lng as number
    );
  }
  return total;
}

/**
 * Optimiza la secuencia COMPLETA de paradas de un camión usando:
 *  1) Nearest Neighbor anclado al CEDI
 *  2) 2-opt global (eliminación de cruces en toda la ruta)
 *  3) Or-opt (reubicación individual para eliminar desvíos)
 * Devuelve { orderedStops, unloadSequence, lifoLoadSequence }.
 */
export function sequenceStopsGlobally(stops: VrpClientStop[]): {
  orderedStops: VrpClientStop[];
  unloadSequence: SimOrder[];
  lifoLoadSequence: SimOrder[];
} {
  const gpsStops = stops.filter((s) => s.lat !== null && s.lng !== null);
  const noGpsStops = stops
    .filter((s) => s.lat === null || s.lng === null)
    .sort((a, b) => a.cliente.localeCompare(b.cliente));

  if (gpsStops.length <= 1) {
    const orderedStops = [...gpsStops, ...noGpsStops];
    const unloadSequence = orderedStops.flatMap((s) => s.orders);
    return { orderedStops, unloadSequence, lifoLoadSequence: [...unloadSequence].reverse() };
  }

  // Paso 1: Nearest Neighbor desde el CEDI
  const remaining = [...gpsStops];
  const route: VrpClientStop[] = [];
  let curLat: number = CEDI_ORIGIN.lat;
  let curLng: number = CEDI_ORIGIN.lng;

  while (remaining.length > 0) {
    let bestIdx = 0;
    let bestDist = Infinity;
    for (let i = 0; i < remaining.length; i++) {
      const d = haversineKmLocal(
        curLat,
        curLng,
        remaining[i].lat as number,
        remaining[i].lng as number
      );
      if (d < bestDist) {
        bestDist = d;
        bestIdx = i;
      }
    }
    const [chosen] = remaining.splice(bestIdx, 1);
    route.push(chosen);
    curLat = chosen.lat as number;
    curLng = chosen.lng as number;
  }

  // Paso 2: 2-opt global sobre toda la ruta (incluyendo tramo inicial desde CEDI)
  if (route.length >= 3 && route.length <= 65) {
    let improved = true;
    let pass = 0;
    while (improved && pass < VRP_CONFIG.TWO_OPT_MAX_PASSES) {
      improved = false;
      pass++;
      let bestDist = openRouteDistanceKm(route);

      for (let i = 0; i < route.length - 1; i++) {
        for (let j = i + 1; j < route.length; j++) {
          const candidate = [
            ...route.slice(0, i),
            ...route.slice(i, j + 1).reverse(),
            ...route.slice(j + 1),
          ];
          const candDist = openRouteDistanceKm(candidate);
          if (candDist + 0.02 < bestDist) {
            route.splice(0, route.length, ...candidate);
            bestDist = candDist;
            improved = true;
          }
        }
      }
    }
  }

  // Paso 3: Or-opt (mover 1 cliente a mejor posición si reduce km)
  if (route.length >= 4 && route.length <= 50) {
    let orImproved = true;
    let orPass = 0;
    while (orImproved && orPass < 8) {
      orImproved = false;
      orPass++;
      let bestDist = openRouteDistanceKm(route);

      for (let i = 0; i < route.length; i++) {
        const [moved] = route.splice(i, 1);
        let bestPos = i;
        for (let pos = 0; pos <= route.length; pos++) {
          route.splice(pos, 0, moved);
          const d = openRouteDistanceKm(route);
          if (d + 0.02 < bestDist) {
            bestDist = d;
            bestPos = pos;
            orImproved = true;
          }
          route.splice(pos, 1);
        }
        route.splice(bestPos, 0, moved);
      }
    }
  }

  const orderedStops = [...route, ...noGpsStops];
  const unloadSequence = orderedStops.flatMap((s) => s.orders);
  const lifoLoadSequence = [...unloadSequence].reverse();

  return { orderedStops, unloadSequence, lifoLoadSequence };
}

// ----------------------------------------------------------------------------
// Sweep Angular + Heijunka (balanceo equitativo Lean Six Sigma)
// ----------------------------------------------------------------------------

export function partitionWithSweepAndHeijunka(
  stops: VrpClientStop[],
  zoneCode: string,
  maxCapKg: number,
  maxStops: number,
  isUrban: boolean
): VrpRouteBucket[] {
  if (stops.length === 0) return [];

  // 1. Separar clientes FTL dedicados (>= 4.200 kg o > 92% de capacidad)
  //    y dividir multi-pedido FTL que superen maxCapKg para evitar sobrecargas > 100%
  const dedicatedBuckets: VrpRouteBucket[] = [];
  const regularStops: VrpClientStop[] = [];
  for (const s of stops) {
    if (s.totalKg >= VRP_CONFIG.FTL_THRESHOLD_KG || s.totalKg > maxCapKg * 0.92) {
      if (s.orders.length > 1 && s.totalKg > maxCapKg) {
        const sortedOrders = [...s.orders].sort((a, b) => b.pesoKg - a.pesoKg);
        const subTrips: { orders: SimOrder[]; kg: number }[] = [];
        for (const ord of sortedOrders) {
          const fit = subTrips.find((t) => t.kg + ord.pesoKg <= maxCapKg);
          if (fit) {
            fit.orders.push(ord);
            fit.kg = Number((fit.kg + ord.pesoKg).toFixed(2));
          } else {
            subTrips.push({ orders: [ord], kg: ord.pesoKg });
          }
        }
        for (const trip of subTrips) {
          const subStop: VrpClientStop = {
            ...s,
            orders: trip.orders,
            totalKg: trip.kg,
            totalCajas: trip.orders.reduce((acc, o) => acc + o.cajas, 0),
            totalMonto: Number(trip.orders.reduce((acc, o) => acc + o.totalPedido, 0).toFixed(2)),
            perfilTermico: mergeThermalProfiles(trip.orders.map((o) => o.perfilTermico)),
          };
          dedicatedBuckets.push({
            primaryZone: zoneCode,
            zonaCodes: [zoneCode],
            stops: [subStop],
            totalKg: subStop.totalKg,
            perfilTermico: subStop.perfilTermico,
            maxCapKg,
            maxStops,
          });
        }
      } else {
        dedicatedBuckets.push({
          primaryZone: zoneCode,
          zonaCodes: [zoneCode],
          stops: [s],
          totalKg: s.totalKg,
          perfilTermico: s.perfilTermico,
          maxCapKg,
          maxStops,
        });
      }
    } else {
      regularStops.push(s);
    }
  }

  if (regularStops.length === 0) return dedicatedBuckets;

  // 2. Ordenar por ángulo polar respecto al CEDI (Sweep Algorithm)
  //    Ajustamos el corte del barrido al mayor hueco angular para evitar partir un sector unido en 359°/0°
  const gpsAngles = regularStops
    .filter((s) => s.lat !== null && s.lng !== null)
    .map((s) => s.bearingFromCediDeg)
    .sort((a, b) => a - b);

  let sweepStartDeg = 0;
  if (gpsAngles.length >= 2) {
    let bestGap = 360 - gpsAngles[gpsAngles.length - 1] + gpsAngles[0];
    sweepStartDeg = gpsAngles[0];
    for (let i = 1; i < gpsAngles.length; i++) {
      const gap = gpsAngles[i] - gpsAngles[i - 1];
      if (gap > bestGap) {
        bestGap = gap;
        sweepStartDeg = gpsAngles[i];
      }
    }
  }

  const shiftedAngle = (deg: number) => (deg - sweepStartDeg + 360) % 360;
  const sorted = [...regularStops].sort((a, b) => {
    const aHas = a.lat !== null && a.lng !== null;
    const bHas = b.lat !== null && b.lng !== null;
    if (aHas !== bHas) return aHas ? -1 : 1;
    if (aHas && bHas) {
      const diff = shiftedAngle(a.bearingFromCediDeg) - shiftedAngle(b.bearingFromCediDeg);
      if (Math.abs(diff) > 1e-4) return diff;
    }
    return a.distFromCediKm - b.distFromCediKm;
  });

  // 3. Calcular K óptimo (Lean: meta 80% y piso mínimo 65% por unidad)
  const totalKg = sorted.reduce((acc, s) => acc + s.totalKg, 0);
  const kByWeight = Math.ceil(totalKg / (maxCapKg * VRP_CONFIG.TARGET_UTILIZATION_PCT));
  const kByStops = Math.ceil(sorted.length / maxStops);
  const totalSpread = computeAngularSpreadDeg(gpsAngles);
  const maxKKeepingFloor = Math.max(
    1,
    Math.floor(totalKg / (maxCapKg * VRP_CONFIG.MIN_UTILIZATION_PCT))
  );
  const rawKByAngle = isUrban
    ? Math.max(1, Math.ceil(totalSpread / VRP_CONFIG.MAX_ANGULAR_SPREAD_DEG))
    : 1;
  const kByAngle = Math.min(rawKByAngle, maxKKeepingFloor);

  const K = Math.max(1, kByWeight, kByStops, kByAngle);

  // 4. Semilla inicial contigua por Sweep con objetivo equitativo (totalKg / K)
  const targetKg = totalKg / K;
  const targetStops = sorted.length / K;
  const buckets: VrpRouteBucket[] = Array.from({ length: K }, () => ({
    primaryZone: zoneCode,
    zonaCodes: [zoneCode],
    stops: [],
    totalKg: 0,
    perfilTermico: 'SECO',
    maxCapKg,
    maxStops,
  }));

  let bIdx = 0;
  for (let i = 0; i < sorted.length; i++) {
    const stop = sorted[i];
    const remainingStops = sorted.length - i;
    const remainingBuckets = K - bIdx;
    const cur = buckets[bIdx];

    const wouldExceedHardCap =
      cur.stops.length + 1 > maxStops || cur.totalKg + stop.totalKg > maxCapKg;
    const wouldExceedUrbanArc =
      isUrban &&
      cur.stops.length > 0 &&
      stop.lat !== null &&
      computeAngularSpreadDeg([
        ...cur.stops.filter((s) => s.lat !== null).map((s) => s.bearingFromCediDeg),
        stop.bearingFromCediDeg,
      ]) > VRP_CONFIG.MAX_ANGULAR_SPREAD_DEG;
    const reachedEquitableTarget =
      cur.stops.length > 0 &&
      bIdx < K - 1 &&
      (cur.totalKg + stop.totalKg * 0.5 > targetKg ||
        cur.stops.length >= Math.ceil(targetStops));
    const mustReserveForLaterBuckets =
      cur.stops.length > 0 && remainingStops === remainingBuckets - 1;

    if (
      (wouldExceedHardCap ||
        wouldExceedUrbanArc ||
        reachedEquitableTarget ||
        mustReserveForLaterBuckets) &&
      bIdx < K - 1
    ) {
      bIdx++;
    }

    // Si aún excede la capacidad dura o el arco urbano del último bucket, abrir un bucket extra
    const targetBucket = buckets[bIdx];
    const hardOverflow =
      targetBucket.stops.length + 1 > maxStops ||
      targetBucket.totalKg + stop.totalKg > maxCapKg;
    const urbanArcOverflow =
      isUrban &&
      targetBucket.stops.length > 0 &&
      stop.lat !== null &&
      computeAngularSpreadDeg([
        ...targetBucket.stops.filter((s) => s.lat !== null).map((s) => s.bearingFromCediDeg),
        stop.bearingFromCediDeg,
      ]) > VRP_CONFIG.MAX_ANGULAR_SPREAD_DEG;

    if (hardOverflow || urbanArcOverflow) {
      buckets.push({
        primaryZone: zoneCode,
        zonaCodes: [zoneCode],
        stops: [],
        totalKg: 0,
        perfilTermico: 'SECO',
        maxCapKg,
        maxStops,
      });
      bIdx = buckets.length - 1;
    }

    buckets[bIdx].stops.push(stop);
    buckets[bIdx].totalKg = Number((buckets[bIdx].totalKg + stop.totalKg).toFixed(2));
  }

  const activeBuckets = buckets.filter((b) => b.stops.length > 0);

  // 5. Optimización Heijunka: mover paradas de frontera entre sectores adyacentes
  //    minimizando varianza de (peso%, paradas%) sin romper el arco angular <= 65°
  const imbalanceScore = (bs: VrpRouteBucket[]): number => {
    const wRatios = bs.map((b) => b.totalKg / maxCapKg);
    const sRatios = bs.map((b) => b.stops.length / maxStops);
    const mean = (arr: number[]) => arr.reduce((a, v) => a + v, 0) / arr.length;
    const variance = (arr: number[]) => {
      const m = mean(arr);
      return arr.reduce((a, v) => a + (v - m) ** 2, 0) / arr.length;
    };
    return variance(wRatios) * 0.65 + variance(sRatios) * 0.35;
  };

  for (let iter = 0; iter < VRP_CONFIG.HEIJUNKA_MAX_ITERS && activeBuckets.length > 1; iter++) {
    let movedAny = false;
    let curScore = imbalanceScore(activeBuckets);

    for (let i = 0; i < activeBuckets.length - 1; i++) {
      const left = activeBuckets[i];
      const right = activeBuckets[i + 1];

      // Mover última parada izquierda -> derecha
      if (left.stops.length > 1 && right.stops.length + 1 <= maxStops) {
        const cand = left.stops[left.stops.length - 1];
        if (right.totalKg + cand.totalKg <= maxCapKg) {
          left.stops.pop();
          left.totalKg = Number((left.totalKg - cand.totalKg).toFixed(2));
          right.stops.unshift(cand);
          right.totalKg = Number((right.totalKg + cand.totalKg).toFixed(2));

          const newScore = imbalanceScore(activeBuckets);
          const rightSpread = computeAngularSpreadDeg(
            right.stops.filter((s) => s.lat !== null).map((s) => s.bearingFromCediDeg)
          );
          if (
            newScore + 1e-5 < curScore &&
            (!isUrban || rightSpread <= VRP_CONFIG.MAX_ANGULAR_SPREAD_DEG)
          ) {
            curScore = newScore;
            movedAny = true;
          } else {
            right.stops.shift();
            right.totalKg = Number((right.totalKg - cand.totalKg).toFixed(2));
            left.stops.push(cand);
            left.totalKg = Number((left.totalKg + cand.totalKg).toFixed(2));
          }
        }
      }

      // Mover primera parada derecha -> izquierda
      if (right.stops.length > 1 && left.stops.length + 1 <= maxStops) {
        const cand = right.stops[0];
        if (left.totalKg + cand.totalKg <= maxCapKg) {
          right.stops.shift();
          right.totalKg = Number((right.totalKg - cand.totalKg).toFixed(2));
          left.stops.push(cand);
          left.totalKg = Number((left.totalKg + cand.totalKg).toFixed(2));

          const newScore = imbalanceScore(activeBuckets);
          const leftSpread = computeAngularSpreadDeg(
            left.stops.filter((s) => s.lat !== null).map((s) => s.bearingFromCediDeg)
          );
          if (
            newScore + 1e-5 < curScore &&
            (!isUrban || leftSpread <= VRP_CONFIG.MAX_ANGULAR_SPREAD_DEG)
          ) {
            curScore = newScore;
            movedAny = true;
          } else {
            left.stops.pop();
            left.totalKg = Number((left.totalKg - cand.totalKg).toFixed(2));
            right.stops.unshift(cand);
            right.totalKg = Number((right.totalKg + cand.totalKg).toFixed(2));
          }
        }
      }
    }
    if (!movedAny) break;
  }

  for (const b of activeBuckets) {
    b.perfilTermico = mergeThermalProfiles(b.stops.map((s) => s.perfilTermico));
  }

  return [...dedicatedBuckets, ...activeBuckets];
}

// ----------------------------------------------------------------------------
// Consolidación Clarke-Wright con 7 guardarraíles Poka-Yoke GPS
// ----------------------------------------------------------------------------

export function consolidateWithClarkeWright(
  buckets: VrpRouteBucket[],
  zonesMap: Map<string, EnrZona>,
  settings: RoutingSettings
): VrpRouteBucket[] {
  const result = [...buckets];
  let merged = true;

  while (merged) {
    merged = false;
    let bestPair: { i: number; j: number; score: number } | null = null;

    for (let i = 0; i < result.length; i++) {
      const bA = result[i];
      const zA = zonesMap.get(bA.primaryZone);
      if (!zA || bA.primaryZone === 'Z-08') continue;

      const adjA = (zA.zonas_adyacentes || '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);

      const centA = computeCentroid(bA.stops);

      for (let j = i + 1; j < result.length; j++) {
        const bB = result[j];
        const zB = zonesMap.get(bB.primaryZone);
        if (!zB || bB.primaryZone === 'Z-08') continue;

        const sameZone = bA.primaryZone === bB.primaryZone;
        const occA = bA.maxCapKg > 0 ? bA.totalKg / bA.maxCapKg : 0;
        const occB = bB.maxCapKg > 0 ? bB.totalKg / bB.maxCapKg : 0;
        const eitherUnderFloor =
          occA < VRP_CONFIG.MIN_UTILIZATION_PCT || occB < VRP_CONFIG.MIN_UTILIZATION_PCT;

        // Si son zonas distintas: requiere consolidación urbana activa + ambas urbanas + adyacentes
        if (!sameZone) {
          if (!settings.consolidateAdjacentUrban) continue;
          if (!zA.es_urbana || !zB.es_urbana) continue;
          if (bA.zonaCodes.some((za) => bB.zonaCodes.some((zb) => isForbiddenZonePair(za, zb)))) {
            continue;
          }
          if (!adjA.includes(bB.primaryZone)) continue;
        } else {
          // Misma zona (urbana o foránea): consolidar si al menos uno está bajo piso 65%
          // o si consolidación urbana está activa
          if (!eitherUnderFloor && !settings.consolidateAdjacentUrban) continue;
        }

        // Capacidad física y tope de paradas
        const combinedStops = [...bA.stops, ...bB.stops];
        const combinedKg = bA.totalKg + bB.totalKg;
        const maxCap = Math.min(bA.maxCapKg, bB.maxCapKg);
        const maxStops = Math.min(bA.maxStops, bB.maxStops, settings.maxStopsPerTruck);
        if (combinedStops.length > maxStops || combinedKg > maxCap) continue;

        // Compatibilidad térmica: si ambos están >= 65%, respetar separateFrioSeco estricto;
        // si alguno es huérfano (< 65%), permitir mezcla en unidad CAVA siempre respetando tope frío 8.5h
        const combinedThermal = mergeThermalProfiles([bA.perfilTermico, bB.perfilTermico]);
        if (settings.separateFrioSeco && !eitherUnderFloor) {
          const coldA = isColdProfile(bA.perfilTermico);
          const coldB = isColdProfile(bB.perfilTermico);
          const mixedThreshKg = resolveMixedThresholdKg(
            settings.mixedConsolidationThreshold,
            maxCap
          );
          if (coldA !== coldB && Math.min(bA.totalKg, bB.totalKg) >= mixedThreshKg) {
            continue;
          }
        }

        // Geometría GPS (en urbano o cruce entre zonas)
        let savingsKm = 0;
        const centB = computeCentroid(bB.stops);
        if (centA && centB) {
          const distAB = haversineKmLocal(centA.lat, centA.lng, centB.lat, centB.lng);
          if (!sameZone && distAB > VRP_CONFIG.MAX_CENTROID_DIST_KM) continue;

          if (zA.es_urbana || !sameZone) {
            const combinedSpread = computeAngularSpreadDeg(
              combinedStops.filter((s) => s.lat !== null).map((s) => s.bearingFromCediDeg)
            );
            if (combinedSpread > VRP_CONFIG.MAX_ANGULAR_SPREAD_DEG) continue;
          }

          const d0A = haversineKmLocal(CEDI_ORIGIN.lat, CEDI_ORIGIN.lng, centA.lat, centA.lng);
          const d0B = haversineKmLocal(CEDI_ORIGIN.lat, CEDI_ORIGIN.lng, centB.lat, centB.lng);
          savingsKm = d0A + d0B - distAB;
          if (!sameZone && !eitherUnderFloor && savingsKm < VRP_CONFIG.MIN_CLARKE_WRIGHT_SAVINGS_KM) {
            continue;
          }
        } else if (!sameZone) {
          continue;
        }

        // Tope estricto de horas en ruta por perfil térmico (8.5h Frío/Mixto = 510 min, 9.5h Seco = 570 min)
        const seqPreview = sequenceStopsGlobally(combinedStops).orderedStops;
        const est = estimateBucketMetrics(seqPreview, Boolean(zA.es_urbana));
        const maxWorkdayMin = getMaxWorkdayMinForProfile(combinedThermal);
        if (est.totalMin > maxWorkdayMin) continue;

        // Priorizar: misma zona + rescate sub-65% + acercarse a meta 80% + ahorro km
        const combinedOcc = combinedKg / maxCap;
        const rescueBonus = eitherUnderFloor ? 25 : 0;
        const sameZoneBonus = sameZone ? 15 : 0;
        const targetProximity = 10 - Math.abs(combinedOcc - VRP_CONFIG.TARGET_UTILIZATION_PCT) * 10;
        const score = rescueBonus + sameZoneBonus + targetProximity + Math.max(0, savingsKm);

        if (!bestPair || score > bestPair.score) {
          bestPair = { i, j, score };
        }
      }
    }

    if (bestPair) {
      const target = result[bestPair.i];
      const absorbed = result[bestPair.j];
      target.stops = [...target.stops, ...absorbed.stops];
      target.totalKg = Number((target.totalKg + absorbed.totalKg).toFixed(2));
      target.zonaCodes = Array.from(new Set([...target.zonaCodes, ...absorbed.zonaCodes]));
      target.perfilTermico = mergeThermalProfiles([target.perfilTermico, absorbed.perfilTermico]);
      result.splice(bestPair.j, 1);
      merged = true;
    }
  }

  return result;
}

// ----------------------------------------------------------------------------
// Orquestador principal VRP Lean Six Sigma + cálculo en vivo de KPIs
// ----------------------------------------------------------------------------

export function buildOptimizedBucketsLeanVRP(
  orders: SimOrder[],
  fleet: EnrCamion[],
  zones: EnrZona[],
  settings: RoutingSettings,
  getStopKeyFn: (order: SimOrder) => string
): {
  buckets: EnrichedVrpBucket[];
  sixSigmaKPIs: SixSigmaRouteKPIs;
} {
  const zonesMap = new Map(zones.map((z) => [z.codigo, z]));
  const availableFleet = fleet.filter((f) => f.estado === 'DISPONIBLE' && f.disponible);
  const coldFleet = availableFleet.filter(
    (f) => f.clasificacion === '5TON FRIO' || f.carroceria === 'CAVA' || f.carroceria === 'PANEL'
  );

  const pickTypicalCap = (list: EnrCamion[]): number => {
    if (list.length === 0) return 5000;
    const sorted = [...list].sort((a, b) => a.capacidad_kg - b.capacidad_kg);
    const med = sorted[Math.floor(sorted.length / 2)].capacidad_kg;
    return Math.min(5000, Math.max(3500, med));
  };

  const typicalAnyCap = pickTypicalCap(availableFleet);
  const typicalColdCap = pickTypicalCap(coldFleet.length > 0 ? coldFleet : availableFleet);

  // Agrupar pedidos por zona (excluyendo Retiro en Planta Z-08)
  const ordersByZone = new Map<string, SimOrder[]>();
  for (const ord of orders) {
    if (ord.zonaCodigo === 'Z-08') continue;
    const list = ordersByZone.get(ord.zonaCodigo) ?? [];
    list.push(ord);
    ordersByZone.set(ord.zonaCodigo, list);
  }

  let allBuckets: VrpRouteBucket[] = [];

  for (const [zoneCode, zoneOrders] of ordersByZone.entries()) {
    const zone = zonesMap.get(zoneCode);
    const maxCapDry = Math.min(zone?.max_camion_kg || 5000, typicalAnyCap);
    const maxCapCold = Math.min(zone?.max_camion_kg || 5000, typicalColdCap);
    const maxStops = Math.max(
      1,
      Math.min(zone?.max_paradas || settings.maxStopsPerTruck, settings.maxStopsPerTruck)
    );
    const isUrban = Boolean(zone?.es_urbana);

    const clientStops = aggregateOrdersByClientVrp(zoneOrders, getStopKeyFn);

    if (settings.separateFrioSeco) {
      const coldStops = clientStops.filter((s) => isColdProfile(s.perfilTermico));
      const dryStops = clientStops.filter((s) => !isColdProfile(s.perfilTermico));
      const coldKg = coldStops.reduce((a, s) => a + s.totalKg, 0);
      const dryKg = dryStops.reduce((a, s) => a + s.totalKg, 0);
      const mixedThreshKg = resolveMixedThresholdKg(
        settings.mixedConsolidationThreshold,
        maxCapCold
      );

      const canMix =
        coldStops.length > 0 &&
        dryStops.length > 0 &&
        (Math.min(coldKg, dryKg) < mixedThreshKg ||
          coldKg < maxCapCold * VRP_CONFIG.MIN_UTILIZATION_PCT ||
          dryKg < maxCapDry * VRP_CONFIG.MIN_UTILIZATION_PCT) &&
        coldKg + dryKg <= maxCapCold &&
        coldStops.length + dryStops.length <= maxStops;

      if (canMix) {
        allBuckets.push(
          ...partitionWithSweepAndHeijunka(clientStops, zoneCode, maxCapCold, maxStops, isUrban)
        );
      } else {
        allBuckets.push(
          ...partitionWithSweepAndHeijunka(coldStops, zoneCode, maxCapCold, maxStops, isUrban)
        );
        allBuckets.push(
          ...partitionWithSweepAndHeijunka(dryStops, zoneCode, maxCapDry, maxStops, isUrban)
        );
      }
    } else {
      const hasCold = clientStops.some((s) => isColdProfile(s.perfilTermico));
      const cap = hasCold ? maxCapCold : maxCapDry;
      allBuckets.push(
        ...partitionWithSweepAndHeijunka(clientStops, zoneCode, cap, maxStops, isUrban)
      );
    }
  }

  // Consolidación controlada por Clarke-Wright + 7 guardarraíles Poka-Yoke GPS
  allBuckets = consolidateWithClarkeWright(allBuckets, zonesMap, settings);

  // Secuenciación global (Nearest Neighbor + 2-opt + Or-opt + LIFO) por camión
  const enriched: EnrichedVrpBucket[] = allBuckets.map((bucket) => {
    const zone = zonesMap.get(bucket.primaryZone);
    const { orderedStops, unloadSequence, lifoLoadSequence } = sequenceStopsGlobally(bucket.stops);
    const estimatedMetrics = estimateBucketMetrics(orderedStops, Boolean(zone?.es_urbana));
    const angularSpreadDeg = Number(
      computeAngularSpreadDeg(
        orderedStops.filter((s) => s.lat !== null).map((s) => s.bearingFromCediDeg)
      ).toFixed(1)
    );
    return {
      ...bucket,
      orderedStops,
      unloadSequence,
      lifoLoadSequence,
      estimatedMetrics,
      angularSpreadDeg,
    };
  });

  // Calcular KPIs Lean Six Sigma de la simulación
  const utils = enriched.map((b) => (b.totalKg / b.maxCapKg) * 100);
  const avgUtil = utils.length ? utils.reduce((a, v) => a + v, 0) / utils.length : 0;
  const stdUtil = utils.length
    ? Math.sqrt(utils.reduce((a, v) => a + (v - avgUtil) ** 2, 0) / utils.length)
    : 0;
  const urbanSpreads = enriched
    .filter((b) => Boolean(zonesMap.get(b.primaryZone)?.es_urbana))
    .map((b) => b.angularSpreadDeg);

  return {
    buckets: enriched,
    sixSigmaKPIs: {
      totalRoutes: enriched.length,
      avgUtilizationPct: Number(avgUtil.toFixed(1)),
      stdDevUtilizationPct: Number(stdUtil.toFixed(1)),
      maxAngularSpreadDeg: enriched.reduce((m, b) => Math.max(m, b.angularSpreadDeg), 0),
      maxUrbanAngularSpreadDeg: urbanSpreads.reduce((m, v) => Math.max(m, v), 0),
      totalEstimatedKm: Number(
        enriched.reduce((a, b) => a + b.estimatedMetrics.distanceKm, 0).toFixed(1)
      ),
    },
  };
}

/**
 * Calcula los KPIs Lean Six Sigma en tiempo real sobre las rutas actuales del Simulador
 * (incluyendo ajustes manuales hechos por el coordinador).
 */
export function computeSixSigmaKPIsForRoutes(
  routes: SimRoute[],
  zones: EnrZona[]
): SixSigmaRouteKPIs {
  const zonesMap = new Map(zones.map((z) => [z.codigo, z]));
  const truckRoutes = routes.filter((r) => r.zonaCodigo !== 'Z-08' && r.orders.length > 0);
  if (truckRoutes.length === 0) {
    return {
      totalRoutes: 0,
      avgUtilizationPct: 0,
      stdDevUtilizationPct: 0,
      maxAngularSpreadDeg: 0,
      maxUrbanAngularSpreadDeg: 0,
      totalEstimatedKm: 0,
    };
  }

  const utils = truckRoutes.map((r) =>
    r.capacidadKg > 0 ? r.ocupacionPct : Math.round((r.pesoTotalKg / 5000) * 100)
  );
  const avgUtil = utils.reduce((a, v) => a + v, 0) / utils.length;
  const stdUtil = Math.sqrt(
    utils.reduce((a, v) => a + (v - avgUtil) ** 2, 0) / utils.length
  );

  let maxAllSpread = 0;
  let maxUrbanSpread = 0;
  let totalKm = 0;
  for (const r of truckRoutes) {
    const spread =
      typeof r.angularSpreadDeg === 'number'
        ? r.angularSpreadDeg
        : computeRouteAngularSpreadDeg(r.orders);
    if (spread > maxAllSpread) maxAllSpread = spread;
    if (zonesMap.get(r.zonaCodigo)?.es_urbana && spread > maxUrbanSpread) {
      maxUrbanSpread = spread;
    }
    totalKm += r.estimatedDistanceKm || 0;
  }

  return {
    totalRoutes: truckRoutes.length,
    avgUtilizationPct: Number(avgUtil.toFixed(1)),
    stdDevUtilizationPct: Number(stdUtil.toFixed(1)),
    maxAngularSpreadDeg: Number(maxAllSpread.toFixed(1)),
    maxUrbanAngularSpreadDeg: Number(maxUrbanSpread.toFixed(1)),
    totalEstimatedKm: Number(totalKm.toFixed(1)),
  };
}
