import type {
  EnrCamion,
  EnrFlotaCaucho,
  EnrFlotaGasoil,
  EnrFlotaRepuesto,
  EnrRutaDb,
  SimRoute,
} from '../types';
import {
  estimateCityPairRoadKm,
  findCityByName,
  parseCorridorLabel,
} from '../data/venezuelaCities';

export type FuelType = 'GASOIL' | 'GASOLINA';

export interface RouteFuelEstimate {
  fuelType: FuelType;
  roundTripKm: number;
  estimatedLiters: number;
  kmPerLiter: number;
  source: 'HISTORICO_CAMION' | 'HISTORICO_CLASE' | 'ESTIMADO_MOTOR';
  historicalTripsCount: number;
  corridorLabel: string;
  tireWearPctTrip: number;
  serviceWearPctTrip: number;
}

export interface CorridorHistoryRow {
  key: string;
  placa: string;
  vehiculo: string;
  trayecto: string;
  fuelType: FuelType;
  tripsCount: number;
  avgLiters: number;
  minLiters: number;
  maxLiters: number;
  lastLiters: number;
  avgKm: number;
  avgKmPerLiter: number | null;
  lastDate: string;
  deviationPct: number | null; // Last trip vs historical avg
}

export interface TruckTelemetrySummary {
  placa: string;
  vehiculo: string;
  clasificacion: EnrCamion['clasificacion'];
  chofer: string;
  estadoFlota: EnrCamion['estado'];
  fuelType: FuelType;
  kmActual: number;
  salidasTotales: number;
  salidasEntregadas: number;
  kmEstimadosSalidas: number;
  litrosEstimadosSalidas: number;
  litrosRealesRegistrados: number;
  costoCombustibleUsd: number;
  rendimientoRealKmL: number | null;
  rendimientoBaseKmL: number;
  desgasteCauchosPct: number;
  cauchosAlertaCount: number;
  desgastePreventivoPct: number;
  repuestosAlertaCount: number;
  enTallerCount: number;
  saludOperativa: 'OPTIMO' | 'PREVENTIVO' | 'ATENCION' | 'EN_TALLER';
}

export const COMMON_CORRIDORS: { label: string; approxRoundTripKm: number }[] = [
  { label: 'Z-01 · Maracaibo Norte / Centro', approxRoundTripKm: 52 },
  { label: 'Z-02 · Maracaibo Oeste / La Concepción', approxRoundTripKm: 64 },
  { label: 'Z-03 · Maracaibo Sur', approxRoundTripKm: 44 },
  { label: 'Z-04 · San Francisco / La Cañada', approxRoundTripKm: 58 },
  { label: 'Z-05 · Costa Oriental (Cabimas / Ojeda)', approxRoundTripKm: 165 },
  { label: 'Z-06 · Perijá (La Villa / Machiques)', approxRoundTripKm: 245 },
  { label: 'Z-07 · Sur del Lago / Santa Bárbara', approxRoundTripKm: 430 },
  { label: 'Z-09 · Falcón / Dabajuro / Coro', approxRoundTripKm: 490 },
  { label: 'Z-10 · Trujillo / Valera / Andes', approxRoundTripKm: 460 },
  { label: 'Maracaibo ↔ Barquisimeto (Ida y Vuelta)', approxRoundTripKm: 660 },
  { label: 'Maracaibo ↔ Valencia (Ida y Vuelta)', approxRoundTripKm: 1080 },
  { label: 'Maracaibo ↔ Maracay (Ida y Vuelta)', approxRoundTripKm: 1180 },
  { label: 'Maracaibo ↔ Caracas (Ida y Vuelta)', approxRoundTripKm: 1380 },
  { label: 'Maracaibo ↔ Maturín (Ida y Vuelta)', approxRoundTripKm: 2360 },
];

export const REAL_WORKSHOP_SEED: Omit<EnrFlotaRepuesto, 'id' | 'updated_at'>[] = [
  { placa: '09DIAE', categoria: 'BATERIA', repuesto: 'Bote de aceite y consumo de batería', fecha_cambio: '2026-11-23', km_ultimo_cambio: 0, intervalo_km: 10000, proxima_fecha: null, costo_usd: 0, proveedor_taller: 'Taller Codizulca', estado: 'EN_TALLER', notas: 'Control Diario 23/11' },
  { placa: '36ZVAT', categoria: 'TREN_DELANTERO', repuesto: 'Cambio de brazo de pin', fecha_cambio: '2026-11-23', km_ultimo_cambio: 0, intervalo_km: 25000, proxima_fecha: null, costo_usd: 0, proveedor_taller: 'Taller Codizulca', estado: 'EN_TALLER', notas: 'Control Diario 23/11' },
  { placa: '73CEAE', categoria: 'TREN_DELANTERO', repuesto: 'Cambio de envase de hidráulico', fecha_cambio: '2026-11-23', km_ultimo_cambio: 0, intervalo_km: 25000, proxima_fecha: null, costo_usd: 0, proveedor_taller: 'Taller Codizulca', estado: 'EN_TALLER', notas: 'Control Diario 23/11' },
  { placa: 'A05DI7K', categoria: 'TREN_DELANTERO', repuesto: 'Guía de ballesta y cambio de envase', fecha_cambio: '2026-11-23', km_ultimo_cambio: 0, intervalo_km: 30000, proxima_fecha: null, costo_usd: 0, proveedor_taller: 'Taller Codizulca', estado: 'EN_TALLER', notas: 'Control Diario 23/11' },
  { placa: 'A17BN2P', categoria: 'CAVA_REFRIGERACION', repuesto: 'Reparación piso de la cava', fecha_cambio: '2026-11-23', km_ultimo_cambio: 0, intervalo_km: 40000, proxima_fecha: null, costo_usd: 0, proveedor_taller: 'Taller Codizulca', estado: 'EN_TALLER', notas: 'Control Diario 23/11' },
  { placa: 'A17CG2D', categoria: 'CAVA_REFRIGERACION', repuesto: 'Fuga de aire y empacar compresor', fecha_cambio: '2026-11-23', km_ultimo_cambio: 0, intervalo_km: 20000, proxima_fecha: null, costo_usd: 0, proveedor_taller: 'Taller Codizulca', estado: 'EN_TALLER', notas: 'Control Diario 23/11' },
  { placa: 'A25BZ0V', categoria: 'CAVA_REFRIGERACION', repuesto: 'Soldar esquinas del furgón', fecha_cambio: '2026-11-23', km_ultimo_cambio: 0, intervalo_km: 40000, proxima_fecha: null, costo_usd: 0, proveedor_taller: 'Taller Codizulca', estado: 'EN_TALLER', notas: 'Control Diario 23/11' },
  { placa: 'A29CD8V', categoria: 'MOTOR', repuesto: 'Revisión / reparación de motor', fecha_cambio: '2026-11-23', km_ultimo_cambio: 0, intervalo_km: 50000, proxima_fecha: null, costo_usd: 0, proveedor_taller: 'Taller Codizulca', estado: 'EN_TALLER', notas: 'Control Diario 23/11' },
  { placa: 'A52A04W', categoria: 'TREN_DELANTERO', repuesto: 'Bote de aceite y amortiguadores', fecha_cambio: '2026-11-23', km_ultimo_cambio: 0, intervalo_km: 30000, proxima_fecha: null, costo_usd: 0, proveedor_taller: 'Taller Codizulca', estado: 'EN_TALLER', notas: 'Control Diario 23/11' },
  { placa: 'A59EF9P', categoria: 'FRENOS', repuesto: 'Freno de motor y luces traseras', fecha_cambio: '2026-11-23', km_ultimo_cambio: 0, intervalo_km: 25000, proxima_fecha: null, costo_usd: 0, proveedor_taller: 'Taller Codizulca', estado: 'EN_TALLER', notas: 'Control Diario 23/11' },
  { placa: 'A72AR8V', categoria: 'ACEITE_FILTROS', repuesto: 'Cruceta y cambio de aceite', fecha_cambio: '2026-11-23', km_ultimo_cambio: 0, intervalo_km: 10000, proxima_fecha: null, costo_usd: 0, proveedor_taller: 'Taller Codizulca', estado: 'EN_TALLER', notas: 'Control Diario 23/11' },
  { placa: '59IDAV', categoria: 'MOTOR', repuesto: 'Reparación de motor', fecha_cambio: '2026-11-23', km_ultimo_cambio: 0, intervalo_km: 50000, proxima_fecha: null, costo_usd: 0, proveedor_taller: 'Taller Codizulca', estado: 'EN_TALLER', notas: 'Control Diario 23/11' },
  { placa: 'A18BF8V', categoria: 'TREN_DELANTERO', repuesto: 'Mazo de ballesta y amortiguadores', fecha_cambio: '2026-11-23', km_ultimo_cambio: 0, intervalo_km: 30000, proxima_fecha: null, costo_usd: 0, proveedor_taller: 'Taller Codizulca', estado: 'EN_TALLER', notas: 'Control Diario 23/11' },
  { placa: 'A18CD8V', categoria: 'ELECTRICO', repuesto: 'Cambio de pila de gasolina', fecha_cambio: '2026-11-23', km_ultimo_cambio: 0, intervalo_km: 35000, proxima_fecha: null, costo_usd: 0, proveedor_taller: 'Taller Codizulca', estado: 'EN_TALLER', notas: 'Control Diario 23/11' },
];

export function detectFuelType(truck?: Pick<EnrCamion, 'clasificacion' | 'clase' | 'carroceria'> | null): FuelType {
  if (!truck) return 'GASOIL';
  if (truck.clasificacion === 'GASOLINA' || truck.carroceria === 'PANEL') return 'GASOLINA';
  return 'GASOIL';
}

export function getBaselineKmPerLiter(
  truck: Pick<EnrCamion, 'clasificacion' | 'capacidad_kg' | 'clase' | 'carroceria'> | null | undefined,
  isUrban: boolean,
  loadPct = 70
): number {
  const fuel = detectFuelType(truck);
  const loadFactor = 1 - Math.min(0.14, Math.max(0, loadPct / 100) * 0.12);
  if (fuel === 'GASOLINA') {
    return +((isUrban ? 6.8 : 8.4) * loadFactor).toFixed(2);
  }
  const cap = truck?.capacidad_kg || 4500;
  if (cap >= 7500) {
    return +((isUrban ? 3.2 : 4.2) * loadFactor).toFixed(2);
  }
  if (truck?.clasificacion === '5TON FRIO') {
    // Refrigerated cava compressor adds ~14% diesel load
    return +((isUrban ? 4.1 : 5.2) * loadFactor).toFixed(2);
  }
  return +((isUrban ? 4.7 : 5.9) * loadFactor).toFixed(2);
}

function normCorridor(s: string): string {
  return String(s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .trim();
}

export function estimateZoneRoundTripKm(zonaCodigo: string | null, totalClientes: number): number {
  const z = (zonaCodigo || 'Z-01').toUpperCase();
  if (z === 'Z-08') return 0;
  if (z === 'Z-01') return 26 + totalClientes * 2.8;
  if (z === 'Z-02') return 32 + totalClientes * 3.1;
  if (z === 'Z-03') return 22 + totalClientes * 2.5;
  if (z === 'Z-04') return 30 + totalClientes * 3.0;
  if (z === 'Z-05') return 135 + totalClientes * 3.4;
  if (z === 'Z-06') return 215 + totalClientes * 4.2;
  if (z === 'Z-07') return 390 + totalClientes * 5.0;
  if (z === 'Z-09') return 450 + totalClientes * 4.5;
  if (z === 'Z-10') return 420 + totalClientes * 4.5;
  return 65 + totalClientes * 3.2;
}

/**
 * Estima consumo de Gasoil/Gasolina + desgaste de cauchos y repuestos para una ruta simulada,
 * priorizando el HISTORIAL REAL de ese mismo camión en ese mismo trayecto si existe.
 */
export function estimateRouteOperationalCost(
  route: SimRoute,
  fleet: EnrCamion[],
  fuelLogs: EnrFlotaGasoil[],
  isUrbanZone = true
): RouteFuelEstimate {
  const truck = route.camionPlaca
    ? fleet.find((f) => f.placa === route.camionPlaca) || null
    : null;
  const fuelType = detectFuelType(truck);
  const corridorLabel = `${route.zonaCodigo} · ${route.zonaLabel || route.corredor}`;
  const roundTripKm =
    route.zonaCodigo === 'Z-08'
      ? 0
      : route.estimatedDistanceKm > 0
      ? route.estimatedDistanceKm
      : estimateZoneRoundTripKm(route.zonaCodigo, route.totalClientes);

  if (roundTripKm <= 0) {
    return {
      fuelType,
      roundTripKm: 0,
      estimatedLiters: 0,
      kmPerLiter: getBaselineKmPerLiter(truck, isUrbanZone, route.ocupacionPct),
      source: 'ESTIMADO_MOTOR',
      historicalTripsCount: 0,
      corridorLabel,
      tireWearPctTrip: 0,
      serviceWearPctTrip: 0,
    };
  }

  const targetZoneKey = normCorridor(route.zonaCodigo);
  const targetLabelKey = normCorridor(route.zonaLabel);
  const matchesCorridor = (logTrayecto: string) => {
    const t = normCorridor(logTrayecto);
    if (!t) return false;
    return (
      (targetZoneKey && t.includes(targetZoneKey)) ||
      (targetLabelKey && targetLabelKey.length >= 4 && t.includes(targetLabelKey))
    );
  };

  // 1. Exact historical match: same truck on same corridor!
  const sameTruckLogs = truck
    ? fuelLogs.filter((l) => l.placa === truck.placa && matchesCorridor(l.trayecto))
    : [];

  if (sameTruckLogs.length > 0) {
    const avgLiters = +(
      sameTruckLogs.reduce((acc, l) => acc + Number(l.litros || 0), 0) / sameTruckLogs.length
    ).toFixed(1);
    const kmlLogs = sameTruckLogs.filter((l) => l.rendimiento_km_l && l.rendimiento_km_l > 0);
    const kmPerLiter =
      kmlLogs.length > 0
        ? +(
            kmlLogs.reduce((acc, l) => acc + Number(l.rendimiento_km_l || 0), 0) / kmlLogs.length
          ).toFixed(2)
        : +(roundTripKm / Math.max(1, avgLiters)).toFixed(2);

    return {
      fuelType,
      roundTripKm,
      estimatedLiters: avgLiters,
      kmPerLiter,
      source: 'HISTORICO_CAMION',
      historicalTripsCount: sameTruckLogs.length,
      corridorLabel,
      tireWearPctTrip: +((roundTripKm / 60000) * 100).toFixed(2),
      serviceWearPctTrip: +((roundTripKm / 10000) * 100).toFixed(2),
    };
  }

  // 2. Same truck class on same corridor
  const sameClassPlacas = new Set(
    truck
      ? fleet.filter((f) => f.clasificacion === truck.clasificacion).map((f) => f.placa)
      : []
  );
  const sameClassLogs = fuelLogs.filter(
    (l) => sameClassPlacas.has(l.placa) && matchesCorridor(l.trayecto)
  );
  if (sameClassLogs.length > 0) {
    const avgLiters = +(
      sameClassLogs.reduce((acc, l) => acc + Number(l.litros || 0), 0) / sameClassLogs.length
    ).toFixed(1);
    const kmPerLiter = +(roundTripKm / Math.max(1, avgLiters)).toFixed(2);
    return {
      fuelType,
      roundTripKm,
      estimatedLiters: avgLiters,
      kmPerLiter,
      source: 'HISTORICO_CLASE',
      historicalTripsCount: sameClassLogs.length,
      corridorLabel,
      tireWearPctTrip: +((roundTripKm / 60000) * 100).toFixed(2),
      serviceWearPctTrip: +((roundTripKm / 10000) * 100).toFixed(2),
    };
  }

  // 3. Engineering baseline (CEDI -> stops -> CEDI, load + refrigeration adjusted)
  const kmPerLiter = getBaselineKmPerLiter(truck, isUrbanZone, route.ocupacionPct);
  const estimatedLiters = +(roundTripKm / Math.max(1, kmPerLiter)).toFixed(1);

  return {
    fuelType,
    roundTripKm,
    estimatedLiters,
    kmPerLiter,
    source: 'ESTIMADO_MOTOR',
    historicalTripsCount: 0,
    corridorLabel,
    tireWearPctTrip: +((roundTripKm / 60000) * 100).toFixed(2),
    serviceWearPctTrip: +((roundTripKm / 10000) * 100).toFixed(2),
  };
}

/**
 * Agrupa el historial de combustible por (Placa + Trayecto) para comparar viajes repetidos
 * (ej. Maracaibo ↔ Valencia en una unidad específica) y alertar desviaciones >15%.
 */
export function buildCorridorHistorySummary(
  fuelLogs: EnrFlotaGasoil[],
  fleet: EnrCamion[]
): CorridorHistoryRow[] {
  const truckMap = new Map(fleet.map((f) => [f.placa, f]));
  const grouped = new Map<string, EnrFlotaGasoil[]>();

  for (const log of fuelLogs) {
    const trayecto = (log.trayecto || 'Ruta General').trim();
    const key = `${log.placa}__${normCorridor(trayecto)}`;
    const list = grouped.get(key) || [];
    list.push(log);
    grouped.set(key, list);
  }

  const out: CorridorHistoryRow[] = [];
  for (const [key, list] of grouped.entries()) {
    const sorted = [...list].sort(
      (a, b) => b.fecha.localeCompare(a.fecha) || b.id - a.id
    );
    const first = sorted[0];
    const truck = truckMap.get(first.placa);
    const litersArr = sorted.map((x) => Number(x.litros || 0));
    const avgLiters = +(litersArr.reduce((a, b) => a + b, 0) / litersArr.length).toFixed(1);
    const minLiters = +Math.min(...litersArr).toFixed(1);
    const maxLiters = +Math.max(...litersArr).toFixed(1);
    const lastLiters = +Number(first.litros || 0).toFixed(1);
    const kmArr = sorted.map((x) => Number(x.km_recorridos || 0)).filter((k) => k > 0);
    const avgKm =
      kmArr.length > 0 ? Math.round(kmArr.reduce((a, b) => a + b, 0) / kmArr.length) : 0;
    const kmlArr = sorted
      .map((x) => Number(x.rendimiento_km_l || 0))
      .filter((v) => v > 0);
    const avgKmPerLiter =
      kmlArr.length > 0
        ? +(kmlArr.reduce((a, b) => a + b, 0) / kmlArr.length).toFixed(2)
        : null;
    const deviationPct =
      sorted.length >= 2 && avgLiters > 0
        ? Math.round(((lastLiters - avgLiters) / avgLiters) * 100)
        : null;

    out.push({
      key,
      placa: first.placa,
      vehiculo: truck?.vehiculo || '-',
      trayecto: first.trayecto || 'Ruta General',
      fuelType: first.tipo_combustible || detectFuelType(truck),
      tripsCount: sorted.length,
      avgLiters,
      minLiters,
      maxLiters,
      lastLiters,
      avgKm,
      avgKmPerLiter,
      lastDate: first.fecha,
      deviationPct,
    });
  }

  return out.sort((a, b) => b.tripsCount - a.tripsCount || b.lastDate.localeCompare(a.lastDate));
}

/**
 * Calcula el tablero integral de desgaste (Gasoil/Gasolina, Cauchos, Repuestos) para las 26 unidades
 * cruzando salidas históricas (enr_rutas) + registros reales de combustible, cauchos y taller.
 */
export function computeFleetTelemetry(
  fleet: EnrCamion[],
  historyRoutes: EnrRutaDb[],
  fuelLogs: EnrFlotaGasoil[],
  tireLogs: EnrFlotaCaucho[],
  partLogs: EnrFlotaRepuesto[]
): TruckTelemetrySummary[] {
  return fleet.map((truck) => {
    const fuelType = detectFuelType(truck);
    const truckRoutes = historyRoutes.filter(
      (r) => r.camion_placa === truck.placa && r.estado !== 'ANULADA'
    );
    const truckFuel = fuelLogs.filter((f) => f.placa === truck.placa);
    const truckTires = tireLogs.filter((t) => t.placa === truck.placa && t.estado !== 'REEMPLAZADO');
    const truckParts = partLogs.filter((p) => p.placa === truck.placa);

    const maxOdoFuel = truckFuel.reduce((m, f) => Math.max(m, Number(f.km_odometro || 0)), 0);
    const kmActual = Math.max(Number(truck.km_actual || 0), maxOdoFuel);

    const salidasTotales = Math.max(truckRoutes.length, truckFuel.length);
    const salidasEntregadas = truckRoutes.filter((r) => r.estado === 'ENTREGADA').length;

    const kmFromRoutes = truckRoutes.reduce(
      (sum, r) => sum + estimateZoneRoundTripKm(r.zona_codigo, r.total_clientes || 1),
      0
    );
    const kmFromFuel = truckFuel.reduce((sum, f) => sum + Number(f.km_recorridos || 0), 0);
    const kmEstimadosSalidas = Math.round(Math.max(kmFromRoutes, kmFromFuel));

    const rendimientoBaseKmL = getBaselineKmPerLiter(truck, true, 75);
    const litrosEstimadosSalidas = +(kmEstimadosSalidas / Math.max(1, rendimientoBaseKmL)).toFixed(1);
    const litrosRealesRegistrados = +truckFuel
      .reduce((sum, f) => sum + Number(f.litros || 0), 0)
      .toFixed(1);
    const costoCombustibleUsd = +truckFuel
      .reduce((sum, f) => sum + Number(f.costo_usd || 0), 0)
      .toFixed(2);

    const kmlSamples = truckFuel
      .map((f) => Number(f.rendimiento_km_l || 0))
      .filter((v) => v > 0);
    const rendimientoRealKmL =
      kmlSamples.length > 0
        ? +(kmlSamples.reduce((a, b) => a + b, 0) / kmlSamples.length).toFixed(2)
        : null;

    // Tire wear %: max wear across registered tires, else estimated from kmEstimadosSalidas / 60,000 km
    let desgasteCauchosPct = 0;
    let cauchosAlertaCount = 0;
    if (truckTires.length > 0) {
      for (const t of truckTires) {
        const refKm = Math.max(kmActual, t.km_actual_ref || 0);
        const kmUsed = Math.max(0, refKm - (t.km_instalacion || 0));
        const pct = Math.min(100, Math.round((kmUsed / Math.max(1, t.vida_util_km || 60000)) * 100));
        if (pct > desgasteCauchosPct) desgasteCauchosPct = pct;
        if (
          pct >= 80 ||
          t.estado === 'CAMBIO_URGENTE' ||
          t.estado === 'ATENCION' ||
          (t.profundidad_mm !== null && t.profundidad_mm <= 3.5)
        ) {
          cauchosAlertaCount++;
        }
      }
    } else {
      desgasteCauchosPct = Math.min(100, Math.round((kmEstimadosSalidas / 60000) * 100));
    }

    // Preventive spare-parts wear % (10,000 km standard oil/service cycle + explicit parts status)
    let desgastePreventivoPct = Math.min(100, Math.round(((kmEstimadosSalidas % 10000) / 10000) * 100));
    if (kmEstimadosSalidas >= 10000 && kmEstimadosSalidas % 10000 === 0) desgastePreventivoPct = 100;
    let repuestosAlertaCount = 0;
    let enTallerCount = 0;

    for (const p of truckParts) {
      if (p.estado === 'EN_TALLER') {
        enTallerCount++;
        repuestosAlertaCount++;
      } else if (p.estado === 'VENCIDO' || p.estado === 'PROXIMO') {
        repuestosAlertaCount++;
      }
      if (p.intervalo_km > 0 && kmActual > p.km_ultimo_cambio) {
        const used = kmActual - p.km_ultimo_cambio;
        const pct = Math.min(100, Math.round((used / p.intervalo_km) * 100));
        if (pct > desgastePreventivoPct) desgastePreventivoPct = pct;
        if (pct >= 85 && p.estado === 'VIGENTE') repuestosAlertaCount++;
      }
    }

    const saludOperativa: TruckTelemetrySummary['saludOperativa'] =
      truck.estado === 'REPARACION' || truck.estado === 'DANADO' || enTallerCount > 0
        ? 'EN_TALLER'
        : cauchosAlertaCount > 0 || repuestosAlertaCount > 0 || desgasteCauchosPct >= 85
        ? 'ATENCION'
        : desgastePreventivoPct >= 70 || desgasteCauchosPct >= 65
        ? 'PREVENTIVO'
        : 'OPTIMO';

    return {
      placa: truck.placa,
      vehiculo: truck.vehiculo,
      clasificacion: truck.clasificacion,
      chofer: truck.chofer,
      estadoFlota: truck.estado,
      fuelType,
      kmActual,
      salidasTotales,
      salidasEntregadas,
      kmEstimadosSalidas,
      litrosEstimadosSalidas,
      litrosRealesRegistrados,
      costoCombustibleUsd,
      rendimientoRealKmL,
      rendimientoBaseKmL,
      desgasteCauchosPct,
      cauchosAlertaCount,
      desgastePreventivoPct,
      repuestosAlertaCount,
      enTallerCount,
      saludOperativa,
    };
  });
}

// ============================================================================
// AUDITORÍA: COMPARATIVA DE COMBUSTIBLE ENTRE CHOFERES EN MISMO TRAYECTO
// ============================================================================
export interface DriverComparisonTrip {
  id: number;
  fecha: string;
  chofer: string;
  placa: string;
  vehiculo: string;
  trayecto: string;
  fuelType: FuelType;
  origen: 'CHOFER_APP' | 'SUPERVISOR';
  momento: string;
  litros: number;
  kmRecorridos: number;
  kmPerLiter: number | null;
  costoUsd: number;
  corridorAvgLiters: number;
  diffLiters: number;
  diffPct: number;
  verdict: 'EFICIENTE' | 'NORMAL' | 'REVISAR' | 'DISCREPANCIA';
}

export interface CorridorDriverAuditGroup {
  corridorKey: string;
  trayecto: string;
  tripsCount: number;
  uniqueDriversCount: number;
  avgLiters: number;
  minLiters: number;
  maxLiters: number;
  spreadLiters: number;
  spreadPct: number;
  avgKmPerLiter: number | null;
  hasDiscrepancy: boolean;
  trips: DriverComparisonTrip[];
  byDriver: {
    chofer: string;
    tripsCount: number;
    avgLiters: number;
    avgKmPerLiter: number | null;
    diffVsCorridorPct: number;
    placas: string[];
  }[];
}

export function buildDriverCorridorComparison(
  fuelLogs: EnrFlotaGasoil[],
  fleet: EnrCamion[]
): CorridorDriverAuditGroup[] {
  const truckMap = new Map(fleet.map((f) => [f.placa, f]));
  const grouped = new Map<string, EnrFlotaGasoil[]>();

  for (const log of fuelLogs) {
    if (Number(log.litros || 0) <= 0) continue;
    const trayecto = (log.trayecto || 'Ruta General').trim();
    const key = normCorridor(trayecto);
    const list = grouped.get(key) || [];
    list.push(log);
    grouped.set(key, list);
  }

  const out: CorridorDriverAuditGroup[] = [];
  for (const [corridorKey, list] of grouped.entries()) {
    const sorted = [...list].sort(
      (a, b) => b.fecha.localeCompare(a.fecha) || b.id - a.id
    );
    const litersArr = sorted.map((x) => Number(x.litros || 0));
    const avgLiters = +(litersArr.reduce((a, b) => a + b, 0) / litersArr.length).toFixed(1);
    const minLiters = +Math.min(...litersArr).toFixed(1);
    const maxLiters = +Math.max(...litersArr).toFixed(1);
    const spreadLiters = +(maxLiters - minLiters).toFixed(1);
    const spreadPct = minLiters > 0 ? Math.round(((maxLiters - minLiters) / minLiters) * 100) : 0;

    const kmlSamples = sorted.map((x) => Number(x.rendimiento_km_l || 0)).filter((v) => v > 0);
    const avgKmPerLiter =
      kmlSamples.length > 0
        ? +(kmlSamples.reduce((a, b) => a + b, 0) / kmlSamples.length).toFixed(2)
        : null;

    const trips: DriverComparisonTrip[] = sorted.map((log) => {
      const truck = truckMap.get(log.placa);
      const litros = +Number(log.litros || 0).toFixed(1);
      const diffLiters = +(litros - avgLiters).toFixed(1);
      const diffPct = avgLiters > 0 ? Math.round(((litros - avgLiters) / avgLiters) * 100) : 0;
      const verdict: DriverComparisonTrip['verdict'] =
        sorted.length < 2
          ? 'NORMAL'
          : diffPct >= 15
          ? 'DISCREPANCIA'
          : diffPct >= 8
          ? 'REVISAR'
          : diffPct <= -8
          ? 'EFICIENTE'
          : 'NORMAL';

      return {
        id: log.id,
        fecha: log.fecha,
        chofer: (log.chofer || truck?.chofer || 'SIN CHOFER').trim().toUpperCase(),
        placa: log.placa,
        vehiculo: truck?.vehiculo || '-',
        trayecto: log.trayecto || 'Ruta General',
        fuelType: log.tipo_combustible || detectFuelType(truck),
        origen: log.origen || 'SUPERVISOR',
        momento: log.momento || 'CARGA',
        litros,
        kmRecorridos: Number(log.km_recorridos || 0),
        kmPerLiter: log.rendimiento_km_l ? +Number(log.rendimiento_km_l).toFixed(2) : null,
        costoUsd: +Number(log.costo_usd || 0).toFixed(2),
        corridorAvgLiters: avgLiters,
        diffLiters,
        diffPct,
        verdict,
      };
    });

    // Aggregate per driver on this exact corridor
    const drvMap = new Map<string, DriverComparisonTrip[]>();
    for (const t of trips) {
      const arr = drvMap.get(t.chofer) || [];
      arr.push(t);
      drvMap.set(t.chofer, arr);
    }
    const byDriver = Array.from(drvMap.entries())
      .map(([chofer, dTrips]) => {
        const dAvg = +(dTrips.reduce((s, x) => s + x.litros, 0) / dTrips.length).toFixed(1);
        const dKml = dTrips.map((x) => x.kmPerLiter || 0).filter((v) => v > 0);
        const dAvgKml =
          dKml.length > 0 ? +(dKml.reduce((a, b) => a + b, 0) / dKml.length).toFixed(2) : null;
        const diffVsCorridorPct =
          avgLiters > 0 ? Math.round(((dAvg - avgLiters) / avgLiters) * 100) : 0;
        const placas = Array.from(new Set(dTrips.map((x) => x.placa)));
        return {
          chofer,
          tripsCount: dTrips.length,
          avgLiters: dAvg,
          avgKmPerLiter: dAvgKml,
          diffVsCorridorPct,
          placas,
        };
      })
      .sort((a, b) => b.avgLiters - a.avgLiters);

    out.push({
      corridorKey,
      trayecto: sorted[0].trayecto || 'Ruta General',
      tripsCount: sorted.length,
      uniqueDriversCount: drvMap.size,
      avgLiters,
      minLiters,
      maxLiters,
      spreadLiters,
      spreadPct,
      avgKmPerLiter,
      hasDiscrepancy: trips.some((t) => t.verdict === 'DISCREPANCIA' || t.verdict === 'REVISAR'),
      trips,
      byDriver,
    });
  }

  return out.sort(
    (a, b) =>
      Number(b.hasDiscrepancy) - Number(a.hasDiscrepancy) ||
      b.uniqueDriversCount - a.uniqueDriversCount ||
      b.tripsCount - a.tripsCount
  );
}

// ============================================================================
// AUDITORÍA: ANALÍTICA PREVENTIVA ANTI-VARADAS EN CARRETERA
// ============================================================================
export interface PreventiveBreakdownAlert {
  id: string;
  placa: string;
  vehiculo: string;
  clasificacion: EnrCamion['clasificacion'];
  chofer: string;
  componente: string;
  categoria: string;
  kmActual: number;
  intervaloKm: number;
  kmRecorridosCiclo: number;
  kmRestantes: number;
  desgastePct: number;
  salidasRestantesEst: number;
  riesgo: 'CRITICO_NO_FORANEA' | 'PROGRAMAR_SEMANA' | 'PREVENTIVO' | 'OPTIMO';
  recomendacion: string;
}

const STANDARD_CRITICAL_CYCLES: {
  categoria: string;
  componente: string;
  intervaloKm: number;
}[] = [
  { categoria: 'ACEITE_FILTROS', componente: 'Aceite de Motor y Filtros (Gasoil/Aceite)', intervaloKm: 10000 },
  { categoria: 'FRENOS', componente: 'Bandas / Pastillas y Sistema de Frenos', intervaloKm: 25000 },
  { categoria: 'TREN_DELANTERO', componente: 'Tren Delantero, Ballestas y Crucetas', intervaloKm: 30000 },
  { categoria: 'CAUCHOS', componente: 'Rotación y Cambio Preventivo de Cauchos', intervaloKm: 60000 },
];

export interface InstalledPartLifespan {
  kmUsed: number;
  kmRemaining: number;
  kmWearPct: number;
  daysTotal: number | null;
  daysElapsed: number | null;
  daysRemaining: number | null;
  timeWearPct: number;
  effectiveWearPct: number;
  remainingLifePct: number;
  driver: 'KM' | 'TIEMPO' | 'ESTADO';
  status: 'VENCIDO' | 'PROXIMO' | 'PREVENTIVO' | 'VIGENTE';
}

export function evaluatePartLifespan(
  part: EnrFlotaRepuesto,
  truckCurrentKm: number,
  todayIso = new Date().toISOString().slice(0, 10)
): InstalledPartLifespan {
  const intervalKm = Math.max(0, Number(part.intervalo_km) || 0);
  const kmStart = Math.max(0, Number(part.km_ultimo_cambio) || 0);
  const kmUsed = Math.max(0, Math.round(truckCurrentKm - kmStart));
  const kmRemaining = intervalKm > 0 ? Math.max(0, intervalKm - kmUsed) : 0;
  const kmWearPct =
    intervalKm > 0 ? Math.min(100, Math.round((kmUsed / intervalKm) * 100)) : 0;

  let daysTotal: number | null = null;
  let daysElapsed: number | null = null;
  let daysRemaining: number | null = null;
  let timeWearPct = 0;

  const startMs = Date.parse(`${part.fecha_cambio}T00:00:00Z`);
  const todayMs = Date.parse(`${todayIso}T00:00:00Z`);
  const endMs = part.proxima_fecha
    ? Date.parse(`${part.proxima_fecha}T00:00:00Z`)
    : part.vida_util_dias && part.vida_util_dias > 0 && Number.isFinite(startMs)
    ? startMs + part.vida_util_dias * 86400000
    : NaN;

  if (Number.isFinite(startMs) && Number.isFinite(todayMs) && Number.isFinite(endMs) && endMs > startMs) {
    daysTotal = Math.max(1, Math.round((endMs - startMs) / 86400000));
    daysElapsed = Math.max(0, Math.round((todayMs - startMs) / 86400000));
    daysRemaining = Math.round((endMs - todayMs) / 86400000);
    timeWearPct = Math.max(0, Math.min(100, Math.round((daysElapsed / daysTotal) * 100)));
  }

  let effectiveWearPct = Math.max(kmWearPct, timeWearPct);
  let driver: InstalledPartLifespan['driver'] =
    timeWearPct > kmWearPct ? 'TIEMPO' : 'KM';

  if (part.estado === 'EN_TALLER' || part.estado === 'VENCIDO') {
    effectiveWearPct = 100;
    driver = 'ESTADO';
  } else if (daysRemaining !== null && daysRemaining <= 0) {
    effectiveWearPct = 100;
    driver = 'TIEMPO';
  } else if (part.estado === 'PROXIMO' && effectiveWearPct < 80) {
    effectiveWearPct = 82;
    driver = 'ESTADO';
  }

  const status: InstalledPartLifespan['status'] =
    part.estado === 'EN_TALLER' ||
    part.estado === 'VENCIDO' ||
    effectiveWearPct >= 95 ||
    (daysRemaining !== null && daysRemaining <= 0)
      ? 'VENCIDO'
      : effectiveWearPct >= 75 || (daysRemaining !== null && daysRemaining <= 15)
      ? 'PROXIMO'
      : effectiveWearPct >= 55
      ? 'PREVENTIVO'
      : 'VIGENTE';

  return {
    kmUsed,
    kmRemaining,
    kmWearPct,
    daysTotal,
    daysElapsed,
    daysRemaining,
    timeWearPct,
    effectiveWearPct,
    remainingLifePct: Math.max(0, 100 - effectiveWearPct),
    driver,
    status,
  };
}

export function buildPredictivePreventiveAnalytics(
  fleet: EnrCamion[],
  historyRoutes: EnrRutaDb[],
  fuelLogs: EnrFlotaGasoil[],
  tireLogs: EnrFlotaCaucho[],
  partLogs: EnrFlotaRepuesto[]
): PreventiveBreakdownAlert[] {
  const summaries = computeFleetTelemetry(fleet, historyRoutes, fuelLogs, tireLogs, partLogs);
  const alerts: PreventiveBreakdownAlert[] = [];

  for (const s of summaries) {
    const avgKmPerTrip =
      s.salidasTotales > 0 && s.kmEstimadosSalidas > 0
        ? Math.max(45, Math.round(s.kmEstimadosSalidas / s.salidasTotales))
        : 120;
    const effectiveKm = Math.max(s.kmActual, s.kmEstimadosSalidas);

    // 1. Explicit registered parts / workshop alerts for this truck (KM + calendar durability)
    const truckParts = partLogs.filter((p) => p.placa === s.placa);
    const coveredCats = new Set<string>();

    for (const p of truckParts) {
      coveredCats.add(p.categoria);
      const intervalo = Math.max(1000, p.intervalo_km || 10000);
      const life = evaluatePartLifespan(p, effectiveKm);
      const used = life.kmUsed;
      const remaining = life.kmRemaining;
      const pct = life.effectiveWearPct;

      const salidasRest =
        p.estado === 'EN_TALLER' || p.estado === 'VENCIDO' || (life.daysRemaining !== null && life.daysRemaining <= 0)
          ? 0
          : Math.max(0, Math.floor(remaining / avgKmPerTrip));

      const riesgo: PreventiveBreakdownAlert['riesgo'] =
        p.estado === 'EN_TALLER' ||
        p.estado === 'VENCIDO' ||
        pct >= 90 ||
        (life.daysRemaining !== null && life.daysRemaining <= 5)
          ? 'CRITICO_NO_FORANEA'
          : p.estado === 'PROXIMO' ||
            pct >= 75 ||
            (life.daysRemaining !== null && life.daysRemaining <= 20)
          ? 'PROGRAMAR_SEMANA'
          : pct >= 55
          ? 'PREVENTIVO'
          : 'OPTIMO';

      const daysNote =
        life.daysRemaining !== null
          ? life.daysRemaining <= 0
            ? ` · Vida útil vencida hace ${Math.abs(life.daysRemaining)} día(s)`
            : ` · Faltan ${life.daysRemaining} días de vida útil`
          : '';

      const recomendacion =
        p.estado === 'EN_TALLER'
          ? `Unidad reportada EN TALLER (${p.repuesto}). Validar liberación mecánica antes de enrutar.`
          : riesgo === 'CRITICO_NO_FORANEA'
          ? `Cambio INMEDIATO (${remaining.toLocaleString()} km restantes${daysNote}). NO despachar a viajes foráneos largos.`
          : riesgo === 'PROGRAMAR_SEMANA'
          ? `Programar cambio preventivo en ~${salidasRest} salida(s) (${remaining.toLocaleString()} km${daysNote}).`
          : `Vigente: próximo servicio en ${remaining.toLocaleString()} km (~${salidasRest} salidas${daysNote}).`;

      alerts.push({
        id: `part-${p.id}`,
        placa: s.placa,
        vehiculo: s.vehiculo,
        clasificacion: s.clasificacion,
        chofer: s.chofer,
        componente: p.repuesto,
        categoria: p.categoria,
        kmActual: effectiveKm,
        intervaloKm: intervalo,
        kmRecorridosCiclo: used,
        kmRestantes: remaining,
        desgastePct: pct,
        salidasRestantesEst: salidasRest,
        riesgo,
        recomendacion,
      });
    }

    // 2. Explicit tires near limit
    const truckTires = tireLogs.filter((t) => t.placa === s.placa && t.estado !== 'REEMPLAZADO');
    if (truckTires.length > 0) {
      coveredCats.add('CAUCHOS');
      for (const t of truckTires) {
        const refKm = Math.max(effectiveKm, t.km_actual_ref || 0);
        const used = Math.max(0, refKm - (t.km_instalacion || 0));
        const life = Math.max(10000, t.vida_util_km || 60000);
        const remaining = Math.max(0, life - used);
        let pct = Math.min(100, Math.round((used / life) * 100));
        if (t.estado === 'CAMBIO_URGENTE' || (t.profundidad_mm !== null && t.profundidad_mm <= 3)) {
          pct = Math.max(pct, 95);
        }
        const salidasRest = Math.max(0, Math.floor(remaining / avgKmPerTrip));
        const riesgo: PreventiveBreakdownAlert['riesgo'] =
          pct >= 90 || t.estado === 'CAMBIO_URGENTE'
            ? 'CRITICO_NO_FORANEA'
            : pct >= 75 || t.estado === 'ATENCION'
            ? 'PROGRAMAR_SEMANA'
            : pct >= 55
            ? 'PREVENTIVO'
            : 'OPTIMO';

        alerts.push({
          id: `tire-${t.id}`,
          placa: s.placa,
          vehiculo: s.vehiculo,
          clasificacion: s.clasificacion,
          chofer: s.chofer,
          componente: `Caucho ${t.posicion.replace(/_/g, ' ')}${t.marca_medida ? ` (${t.marca_medida})` : ''}`,
          categoria: 'CAUCHOS',
          kmActual: refKm,
          intervaloKm: life,
          kmRecorridosCiclo: used,
          kmRestantes: remaining,
          desgastePct: pct,
          salidasRestantesEst: salidasRest,
          riesgo,
          recomendacion:
            riesgo === 'CRITICO_NO_FORANEA'
              ? `Riesgo de estallido/varada (${t.profundidad_mm ? `${t.profundidad_mm} mm` : `${pct}%`}). Reemplazar antes de salir a carretera.`
              : riesgo === 'PROGRAMAR_SEMANA'
              ? `Programar rotación/reemplazo en ~${salidasRest} salida(s) (${remaining.toLocaleString()} km).`
              : `Vida útil saludable (${remaining.toLocaleString()} km disponibles).`,
        });
      }
    }

    // 3. Automatic preventive projections for standard critical cycles when truck has km/trips logged
    if (effectiveKm > 0) {
      for (const cyc of STANDARD_CRITICAL_CYCLES) {
        if (coveredCats.has(cyc.categoria)) continue;
        const used = effectiveKm % cyc.intervaloKm;
        const remaining = cyc.intervaloKm - used;
        const pct = Math.round((used / cyc.intervaloKm) * 100);
        if (pct < 60) continue; // Only surface actionable preventive recommendations
        const salidasRest = Math.max(1, Math.floor(remaining / avgKmPerTrip));
        const riesgo: PreventiveBreakdownAlert['riesgo'] =
          pct >= 90 ? 'CRITICO_NO_FORANEA' : pct >= 78 ? 'PROGRAMAR_SEMANA' : 'PREVENTIVO';
        alerts.push({
          id: `proj-${s.placa}-${cyc.categoria}`,
          placa: s.placa,
          vehiculo: s.vehiculo,
          clasificacion: s.clasificacion,
          chofer: s.chofer,
          componente: cyc.componente,
          categoria: cyc.categoria,
          kmActual: effectiveKm,
          intervaloKm: cyc.intervaloKm,
          kmRecorridosCiclo: used,
          kmRestantes: remaining,
          desgastePct: pct,
          salidasRestantesEst: salidasRest,
          riesgo,
          recomendacion:
            riesgo === 'CRITICO_NO_FORANEA'
              ? `Ciclo de ${cyc.intervaloKm.toLocaleString()} km casi agotado (${remaining.toLocaleString()} km). Hacer servicio antes de ruta foránea.`
              : `Agendar preventivo en las próximas ${salidasRest} salida(s) (${remaining.toLocaleString()} km restantes).`,
        });
      }
    }
  }

  const rank: Record<PreventiveBreakdownAlert['riesgo'], number> = {
    CRITICO_NO_FORANEA: 0,
    PROGRAMAR_SEMANA: 1,
    PREVENTIVO: 2,
    OPTIMO: 3,
  };
  return alerts.sort(
    (a, b) => rank[a.riesgo] - rank[b.riesgo] || b.desgastePct - a.desgastePct || a.placa.localeCompare(b.placa)
  );
}

export interface TripExpenseBreakdown {
  hasDestination: boolean;
  origin: string;
  destination: string;
  roundTrip: boolean;
  truck: EnrCamion | null;
  fuelType: FuelType;
  source: string;
  kmTotal: number;
  oneWayKm: number;
  estHours: number;
  estimatedDays: number;
  overnightNights: number;
  // 1. Fuel
  estLiters: number;
  kmPerLiter: number;
  fuelPriceUsd: number;
  fuelCostUsd: number;
  // 2. Tires
  tireCount: number;
  tirePerKmUsd: number;
  tireWearPct: number;
  tireCostUsd: number;
  // 3. Preventive Maintenance & Spare Parts
  maintPerKmUsd: number;
  serviceWearPct: number;
  maintenanceCostUsd: number;
  // 4. Viáticos (Driver meals & overnight lodging)
  viaticosUsd: number;
  viaticosDetail: string;
  // 5. Peajes & Bridge
  tollBoothsCount: number;
  crossesLakeBridge: boolean;
  tollsUsd: number;
  tollsDetail: string;
  // 6. Imprevistos / Otros gastos (5% operational buffer)
  contingencyUsd: number;
  // Totals & Economic Feasibility
  totalOpCostUsd: number;
  costPerKmUsd: number;
  freightPct: number;
  verdict: 'FACTIBLE' | 'AJUSTADO' | 'NO_RENTABLE';
}

const WEST_LAKE_CITY_CODES = new Set(['MAR', 'SFR', 'LCA', 'MCG', 'STB']);

/**
 * Motor Automático de Estimación de Gastos de Viaje (Combustible, Cauchos, Mantenimiento/Repuestos,
 * Viáticos, Peajes/Puente e Imprevistos) al elegir Origen ↔ Destino y Unidad.
 */
export function estimateTripExpenseBreakdown(params: {
  corridorLabel: string;
  placa: string;
  fleet: EnrCamion[];
  corridorHistory: CorridorHistoryRow[];
  fuelLogs?: EnrFlotaGasoil[];
  tireLogs?: EnrFlotaCaucho[];
  billedUsd?: number;
  overrides?: {
    fuelPriceUsd?: number | null;
    viaticosUsd?: number | null;
    tollsUsd?: number | null;
  };
}): TripExpenseBreakdown {
  const {
    corridorLabel,
    placa,
    fleet,
    corridorHistory,
    fuelLogs = [],
    tireLogs = [],
    billedUsd = 0,
    overrides,
  } = params;

  const activePlaca = placa || fleet[0]?.placa || '';
  const truck = fleet.find((f) => f.placa === activePlaca) || fleet[0] || null;
  const fuelType = detectFuelType(truck);

  const parsed = parseCorridorLabel(corridorLabel);
  const origin = parsed.origin || 'Maracaibo';
  const destination = parsed.destination || '';
  const roundTrip = parsed.roundTrip;
  const hasDestination = destination.trim().length >= 2;

  const preset = COMMON_CORRIDORS.find(
    (c) => c.label.toUpperCase() === corridorLabel.trim().toUpperCase()
  );

  const needle = corridorLabel.trim().toUpperCase().slice(0, 18);
  const exactHist =
    hasDestination && needle.length >= 6
      ? corridorHistory.find(
          (c) => c.placa === activePlaca && c.trayecto.toUpperCase().includes(needle)
        )
      : undefined;
  const sameCorridorAny =
    hasDestination && needle.length >= 6
      ? corridorHistory.find((c) => c.trayecto.toUpperCase().includes(needle))
      : undefined;

  const cityPairKm = hasDestination
    ? estimateCityPairRoadKm(origin, destination, roundTrip)
    : 0;

  const kmTotal = !hasDestination
    ? 0
    : exactHist && exactHist.avgKm > 0
    ? exactHist.avgKm
    : cityPairKm > 0
    ? cityPairKm
    : preset?.approxRoundTripKm || (sameCorridorAny?.avgKm ?? 240);

  const oneWayKm = roundTrip ? +(kmTotal / 2).toFixed(1) : kmTotal;
  const isUrban = kmTotal <= 120;
  const baseKml = getBaselineKmPerLiter(truck, isUrban, 78);
  const kmPerLiter = exactHist?.avgKmPerLiter || baseKml;
  const estLiters = !hasDestination
    ? 0
    : exactHist
    ? exactHist.avgLiters
    : +(kmTotal / Math.max(1, kmPerLiter)).toFixed(1);

  const avgSpeedKmh = isUrban ? 28 : 60;
  const estHours = !hasDestination
    ? 0
    : +(kmTotal / avgSpeedKmh + (isUrban ? 2.0 : roundTrip ? 2.5 : 1.2)).toFixed(1);

  // 1) Automatic Fuel Price ($/L) calibrated from real fuelLogs when present
  const validFuelPrices = fuelLogs
    .filter(
      (l) =>
        (l.tipo_combustible || 'GASOIL') === fuelType &&
        Number(l.litros) > 0 &&
        Number(l.costo_usd) > 0
    )
    .map((l) => Number(l.costo_usd) / Number(l.litros))
    .filter((p) => p >= 0.15 && p <= 1.8);
  const autoFuelPriceUsd =
    validFuelPrices.length > 0
      ? +(validFuelPrices.reduce((a, b) => a + b, 0) / validFuelPrices.length).toFixed(2)
      : 0.5;
  const fuelPriceUsd =
    overrides?.fuelPriceUsd !== undefined && overrides.fuelPriceUsd !== null
      ? Math.max(0, overrides.fuelPriceUsd)
      : autoFuelPriceUsd;
  const fuelCostUsd = +(estLiters * fuelPriceUsd).toFixed(2);

  // 2) Automatic Tire Wear Expense ($USD & % wear) by truck class (calibrated with real tireLogs vida_util_km if any)
  const capKg = truck?.capacidad_kg || 5000;
  const isGasolinaPanel = fuelType === 'GASOLINA' || truck?.carroceria === 'PANEL';
  const isHeavy8T = capKg >= 7500;
  const tireCount = isGasolinaPanel ? 4 : isHeavy8T ? 8 : 6;
  const matchingTireLives = tireLogs
    .filter((t) => Number(t.vida_util_km) >= 20000 && (!truck || t.placa === truck.placa))
    .map((t) => Number(t.vida_util_km));
  const tireLifeKm =
    matchingTireLives.length > 0
      ? Math.round(matchingTireLives.reduce((a, b) => a + b, 0) / matchingTireLives.length)
      : isGasolinaPanel
      ? 50000
      : isHeavy8T
      ? 65000
      : 60000;
  const avgSingleTireUsd = isGasolinaPanel ? 135 : isHeavy8T ? 360 : 245;
  // Include 15% rotation/balancing/vulcanization amortization
  const tirePerKmUsd = +(((avgSingleTireUsd * tireCount * 1.15) / tireLifeKm)).toFixed(4);
  const tireWearPct = kmTotal > 0 ? +((kmTotal / tireLifeKm) * 100).toFixed(2) : 0;
  const tireCostUsd = +(kmTotal * tirePerKmUsd).toFixed(2);

  // 3) Automatic Preventive Maintenance & Spare Parts Expense (oil 10k, brakes, suspension, thermo cava)
  const isColdTruck = truck?.clasificacion === '5TON FRIO' || truck?.carroceria === 'CAVA';
  const maintPerKmUsd = isGasolinaPanel
    ? 0.045
    : isHeavy8T
    ? 0.105
    : isColdTruck
    ? 0.085
    : 0.065;
  const serviceWearPct = kmTotal > 0 ? +((kmTotal / 10000) * 100).toFixed(2) : 0;
  const maintenanceCostUsd = +(kmTotal * maintPerKmUsd).toFixed(2);

  // 4) Automatic Viáticos (meals + overnight lodging based on trip duration & km)
  let estimatedDays = 0;
  let overnightNights = 0;
  let autoViaticosUsd = 0;
  let viaticosDetail = 'Selecciona origen y destino';

  if (hasDestination) {
    if (kmTotal <= 65 && estHours <= 4.5) {
      estimatedDays = 1;
      overnightNights = 0;
      autoViaticosUsd = 6;
      viaticosDetail = 'Ruta local corta · Hidratación y apoyo en ruta';
    } else if (kmTotal <= 145 && estHours <= 6.5) {
      estimatedDays = 1;
      overnightNights = 0;
      autoViaticosUsd = 12;
      viaticosDetail = '1 jornada corta · Almuerzo e hidratación';
    } else if (kmTotal <= 340 && estHours <= 9.5) {
      estimatedDays = 1;
      overnightNights = 0;
      autoViaticosUsd = 20;
      viaticosDetail = '1 día foráneo · Desayuno y almuerzo';
    } else if (estHours <= 12.5) {
      estimatedDays = 1;
      overnightNights = 0;
      autoViaticosUsd = 28;
      viaticosDetail = '1 jornada extendida · 3 comidas en ruta';
    } else {
      estimatedDays = Math.max(2, Math.ceil(estHours / 10));
      overnightNights = Math.max(1, estimatedDays - 1);
      autoViaticosUsd = estimatedDays * 22 + overnightNights * 32;
      viaticosDetail = `${estimatedDays} días · ${overnightNights} noche${
        overnightNights === 1 ? '' : 's'
      } (comidas + pernocta segura)`;
    }
  }
  const viaticosUsd =
    overrides?.viaticosUsd !== undefined && overrides.viaticosUsd !== null
      ? Math.max(0, overrides.viaticosUsd)
      : autoViaticosUsd;

  // 5) Automatic Peajes & Puente sobre el Lago (real Venezuelan corridor booths)
  const origCity = findCityByName(origin);
  const destCity = findCityByName(destination);
  const origWest = origCity ? WEST_LAKE_CITY_CODES.has(origCity.code) : origin.toUpperCase().includes('MARACAIBO');
  const destWest = destCity ? WEST_LAKE_CITY_CODES.has(destCity.code) : false;
  const crossesLakeBridge = hasDestination && Boolean(destCity) && origWest !== destWest;

  let oneWayBooths = 0;
  if (hasDestination) {
    if (oneWayKm < 42 && !crossesLakeBridge) {
      oneWayBooths = 0;
    } else {
      oneWayBooths = Math.max(crossesLakeBridge ? 1 : 0, Math.round(oneWayKm / 115));
      if (crossesLakeBridge && oneWayKm > 100) {
        oneWayBooths = Math.max(2, oneWayBooths);
      }
    }
  }
  const tollBoothsCount = roundTrip ? oneWayBooths * 2 : oneWayBooths;
  const tollUnitUsd = isGasolinaPanel ? 2.5 : isHeavy8T ? 6.0 : 4.0;
  const autoTollsUsd = +(tollBoothsCount * tollUnitUsd).toFixed(2);
  const tollsUsd =
    overrides?.tollsUsd !== undefined && overrides.tollsUsd !== null
      ? Math.max(0, overrides.tollsUsd)
      : autoTollsUsd;

  const tollsDetail = !hasDestination
    ? 'Sin peajes aún'
    : tollBoothsCount === 0
    ? 'Trayecto urbano sin peajes'
    : `${tollBoothsCount} peaje${tollBoothsCount === 1 ? '' : 's'} est.${
        crossesLakeBridge ? ' (incl. Puente del Lago)' : ''
      } · $${tollUnitUsd.toFixed(2)} c/u`;

  // 6) Automatic Imprevistos / Otros Gastos Operativos (5% buffer: estacionamiento, caleta, lavado, etc.)
  const subtotalUsd = fuelCostUsd + tireCostUsd + maintenanceCostUsd + viaticosUsd + tollsUsd;
  const contingencyUsd = hasDestination ? +(subtotalUsd * 0.05).toFixed(2) : 0;

  const totalOpCostUsd = +(subtotalUsd + contingencyUsd).toFixed(2);
  const costPerKmUsd = kmTotal > 0 ? +(totalOpCostUsd / kmTotal).toFixed(2) : 0;
  const freightPct = billedUsd > 0 ? +((totalOpCostUsd / billedUsd) * 100).toFixed(2) : 0;
  const verdict: 'FACTIBLE' | 'AJUSTADO' | 'NO_RENTABLE' =
    billedUsd <= 0 || !hasDestination
      ? 'FACTIBLE'
      : freightPct <= 6
      ? 'FACTIBLE'
      : freightPct <= 12
      ? 'AJUSTADO'
      : 'NO_RENTABLE';

  const source = !hasDestination
    ? 'Selecciona origen y destino para calcular automáticamente'
    : exactHist
    ? `Histórico real unidad ${activePlaca} (${exactHist.tripsCount} viaje${
        exactHist.tripsCount === 1 ? '' : 's'
      })`
    : sameCorridorAny
    ? `Referencia histórica flota (${sameCorridorAny.placa})`
    : `Cálculo automático (${truck?.clasificacion || '5TON'} · ${
        roundTrip ? 'Ida y Vuelta' : 'Solo Ida'
      })`;

  return {
    hasDestination,
    origin,
    destination,
    roundTrip,
    truck,
    fuelType,
    source,
    kmTotal,
    oneWayKm,
    estHours,
    estimatedDays,
    overnightNights,
    estLiters,
    kmPerLiter,
    fuelPriceUsd,
    fuelCostUsd,
    tireCount,
    tirePerKmUsd,
    tireWearPct,
    tireCostUsd,
    maintPerKmUsd,
    serviceWearPct,
    maintenanceCostUsd,
    viaticosUsd,
    viaticosDetail,
    tollBoothsCount,
    crossesLakeBridge,
    tollsUsd,
    tollsDetail,
    contingencyUsd,
    totalOpCostUsd,
    costPerKmUsd,
    freightPct,
    verdict,
  };
}
