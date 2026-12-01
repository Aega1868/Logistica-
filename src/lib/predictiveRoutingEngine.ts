import type {
  EnrPedidoDb,
  EnrRutaDb,
  EnrZona,
  PredictiveRouteMeta,
  StopDeliveryWindow,
} from '../types';

export interface LearnedZoneMetrics {
  zoneCode: string;
  avgSpeedKmh: number;
  avgUnloadBaseMin: number;
  sampleRoutes: number;
  sampleDeliveries: number;
}

export interface LearnedClientMetrics {
  clientKey: string;
  avgUnloadMin: number;
  samples: number;
}

export interface PredictiveRoutingModel {
  trainedAt: string;
  totalHistoricalRoutes: number;
  totalHistoricalDeliveries: number;
  globalConfidencePct: number;
  mode: 'APRENDIDO' | 'HIBRIDO' | 'CALIBRANDO';
  zoneMetrics: Map<string, LearnedZoneMetrics>;
  clientMetrics: Map<string, LearnedClientMetrics>;
  /** Learned urban/interurban speed multiplier by departure hour bucket (0..23) */
  hourlyTrafficMultiplier: Record<number, number>;
}

/**
 * Operational traffic curve for Maracaibo / Zulia & Western Venezuela corridors.
 * 1.0 = normal flow, < 1.0 = slower traffic (peak hours), > 1.0 = faster off-peak flow.
 */
const BASE_URBAN_TRAFFIC_CURVE: Record<number, number> = {
  6: 1.08,
  7: 0.86,
  8: 0.76, // Morning rush hour (CEDI exit, Circunvalación 1 & 2, Av. Padilla)
  9: 0.84,
  10: 0.96,
  11: 0.92,
  12: 0.80, // Midday peak
  13: 0.82,
  14: 0.94,
  15: 0.95,
  16: 0.84, // Afternoon rush
  17: 0.74,
  18: 0.78,
  19: 0.95,
};

const BASE_INTERURBAN_TRAFFIC_CURVE: Record<number, number> = {
  6: 1.05,
  7: 0.94, // Puente sobre el Lago / Lara-Zulia morning exits
  8: 0.90,
  9: 0.96,
  10: 1.02,
  11: 1.00,
  12: 0.94,
  13: 0.95,
  14: 1.00,
  15: 0.98,
  16: 0.90,
  17: 0.86,
  18: 0.88,
  19: 0.96,
};

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function normalizeClientForLearning(
  codCliente: string | null | undefined,
  cliente: string | null | undefined
): string {
  const cod = String(codCliente || '')
    .trim()
    .toUpperCase()
    .replace(/^0+/, '');
  const name = String(cliente || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, ' ')
    .trim();
  if (cod && cod !== '0' && cod !== 'N/A' && !cod.startsWith('C-') && name) {
    return `${cod}::${name}`;
  }
  return name || cod;
}

export function formatMinutesAsClock(totalMinFromMidnight: number): string {
  const normalized = ((Math.round(totalMinFromMidnight) % 1440) + 1440) % 1440;
  const hh = Math.floor(normalized / 60);
  const mm = normalized % 60;
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

export function getTrafficProfileAtMinute(
  minuteOfDay: number,
  isUrban: boolean,
  model?: PredictiveRoutingModel | null
): { multiplier: number; level: 'FLUIDO' | 'MODERADO' | 'PICO' } {
  const hour = clamp(Math.floor(minuteOfDay / 60) % 24, 6, 19);
  const baseCurve = isUrban ? BASE_URBAN_TRAFFIC_CURVE : BASE_INTERURBAN_TRAFFIC_CURVE;
  const baseMult = baseCurve[hour] ?? 0.95;
  const learnedAdj = model?.hourlyTrafficMultiplier?.[hour] ?? 1.0;
  const multiplier = clamp(+(baseMult * learnedAdj).toFixed(3), 0.62, 1.18);
  const level: 'FLUIDO' | 'MODERADO' | 'PICO' =
    multiplier <= 0.82 ? 'PICO' : multiplier <= 0.94 ? 'MODERADO' : 'FLUIDO';
  return { multiplier, level };
}

/**
 * Trains an adaptive predictive routing model directly from real completed/in-progress
 * routes (`enr_rutas`) and verified GPS check-ins (`enr_pedidos`).
 * Uses Bayesian shrinkage toward Codizulca operational baselines so predictions are
 * reliable on Day 1 and automatically self-calibrate with every completed route.
 */
export function trainPredictiveRoutingModel(
  historyRoutes: EnrRutaDb[],
  historyOrders: Array<EnrPedidoDb & { gps_validado_at?: string | null }> = [],
  zones: EnrZona[] = []
): PredictiveRoutingModel {
  const zoneByCode = new Map<string, EnrZona>();
  for (const z of zones) zoneByCode.set(z.codigo, z);

  // Accumulators
  const zoneSpeedAccum = new Map<string, { sum: number; count: number }>();
  const zoneUnloadAccum = new Map<string, { sum: number; count: number }>();
  const clientUnloadAccum = new Map<string, { sum: number; count: number }>();
  const hourlyRatioAccum = new Map<number, { sum: number; count: number }>();

  let totalHistoricalRoutes = 0;
  let totalHistoricalDeliveries = 0;

  // 1) Learn corridor speeds & average stop times from completed routes with real timestamps
  for (const r of historyRoutes) {
    if (!r || r.estado === 'ANULADA') continue;
    const zCode = r.zona_codigo || 'Z-01';
    const zone = zoneByCode.get(zCode);
    const isUrban = zone ? zone.es_urbana : true;
    const baselineSpeed = isUrban ? 26 : 58;

    const startMs = r.aceptada_at ? Date.parse(r.aceptada_at) : NaN;
    const endMs = r.regreso_at
      ? Date.parse(r.regreso_at)
      : r.estado === 'ENTREGADA' && r.updated_at
      ? Date.parse(r.updated_at)
      : NaN;

    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) continue;
    const elapsedMin = (endMs - startMs) / 60000;
    // Ignore unrealistically short (< 15 min) or stale multi-day (> 15h) closes
    if (elapsedMin < 15 || elapsedMin > 900) continue;

    totalHistoricalRoutes += 1;

    const kmDelta =
      r.km_salida && r.km_regreso && r.km_regreso > r.km_salida
        ? r.km_regreso - r.km_salida
        : 0;
    const stops = Math.max(1, Number(r.total_clientes || r.total_pedidos || 1));
    const kg = Math.max(0, Number(r.peso_total_kg || 0));

    // Estimate driving vs unloading split when odometer km is recorded
    if (kmDelta >= 5 && kmDelta <= 1400) {
      const expectedUnloadMin = stops * 14 + Math.min(stops * 45, Math.round(kg / 45));
      const inferredDriveMin = Math.max(12, elapsedMin - expectedUnloadMin);
      const effectiveSpeed = clamp((kmDelta / inferredDriveMin) * 60, isUrban ? 14 : 32, isUrban ? 44 : 76);

      const zs = zoneSpeedAccum.get(zCode) || { sum: 0, count: 0 };
      zs.sum += effectiveSpeed;
      zs.count += 1;
      zoneSpeedAccum.set(zCode, zs);

      // Hourly traffic ratio calibration
      const startHour = clamp(new Date(startMs).getHours(), 6, 19);
      const ratio = clamp(effectiveSpeed / baselineSpeed, 0.72, 1.25);
      const hr = hourlyRatioAccum.get(startHour) || { sum: 0, count: 0 };
      hr.sum += ratio;
      hr.count += 1;
      hourlyRatioAccum.set(startHour, hr);
    }

    // Infer average unload duration per stop for the zone
    const estDriveFallback = kmDelta > 0 ? (kmDelta / baselineSpeed) * 60 : stops * (isUrban ? 9 : 18);
    const inferredUnloadPerStop = clamp((elapsedMin - estDriveFallback) / stops, 8, 65);
    const zu = zoneUnloadAccum.get(zCode) || { sum: 0, count: 0 };
    zu.sum += inferredUnloadPerStop;
    zu.count += 1;
    zoneUnloadAccum.set(zCode, zu);
  }

  // 2) Learn exact client-level & zone-level dwell times from consecutive GPS check-ins (`gps_validado_at`)
  const ordersByRoute = new Map<number, Array<EnrPedidoDb & { gps_validado_at?: string | null }>>();
  for (const ord of historyOrders) {
    if (!ord.ruta_id || !ord.gps_validado_at) continue;
    const ms = Date.parse(ord.gps_validado_at);
    if (!Number.isFinite(ms)) continue;
    const arr = ordersByRoute.get(ord.ruta_id) || [];
    arr.push(ord);
    ordersByRoute.set(ord.ruta_id, arr);
  }

  ordersByRoute.forEach((routeOrders) => {
    const sorted = [...routeOrders].sort(
      (a, b) => Date.parse(a.gps_validado_at || '') - Date.parse(b.gps_validado_at || '')
    );
    for (let i = 0; i < sorted.length; i++) {
      const curr = sorted[i];
      totalHistoricalDeliveries += 1;
      if (i === 0) continue;
      const prev = sorted[i - 1];
      const gapMin =
        (Date.parse(curr.gps_validado_at || '') - Date.parse(prev.gps_validado_at || '')) / 60000;
      // Ignore same-minute batch clicks (< 3 min) or multi-hour gaps (> 120 min)
      if (gapMin < 3 || gapMin > 120) continue;

      // Subtract average inter-stop transit (~7 min urban) to approximate true unload time
      const estimatedUnload = clamp(gapMin - 7, 6, 70);
      const clientKey = normalizeClientForLearning(curr.cod_cliente, curr.cliente);
      if (clientKey) {
        const ca = clientUnloadAccum.get(clientKey) || { sum: 0, count: 0 };
        ca.sum += estimatedUnload;
        ca.count += 1;
        clientUnloadAccum.set(clientKey, ca);
      }
      if (curr.zona_codigo) {
        const zu = zoneUnloadAccum.get(curr.zona_codigo) || { sum: 0, count: 0 };
        zu.sum += estimatedUnload;
        zu.count += 1;
        zoneUnloadAccum.set(curr.zona_codigo, zu);
      }
    }
  });

  // 3) Apply Bayesian shrinkage so learned metrics blend smoothly with Codizulca operational priors
  const zoneMetrics = new Map<string, LearnedZoneMetrics>();
  const allZoneCodes = new Set<string>([
    ...zones.map((z) => z.codigo),
    ...zoneSpeedAccum.keys(),
    ...zoneUnloadAccum.keys(),
  ]);

  const PRIOR_WEIGHT = 4; // Equivalent to 4 baseline reference routes
  allZoneCodes.forEach((zCode) => {
    const zone = zoneByCode.get(zCode);
    const isUrban = zone ? zone.es_urbana : true;
    const priorSpeed = isUrban ? 26 : 58;
    const priorUnload = isUrban ? 14 : 18;

    const zs = zoneSpeedAccum.get(zCode);
    const zu = zoneUnloadAccum.get(zCode);

    const avgSpeedKmh = zs
      ? +((zs.sum + priorSpeed * PRIOR_WEIGHT) / (zs.count + PRIOR_WEIGHT)).toFixed(1)
      : priorSpeed;
    const avgUnloadBaseMin = zu
      ? +((zu.sum + priorUnload * PRIOR_WEIGHT) / (zu.count + PRIOR_WEIGHT)).toFixed(1)
      : priorUnload;

    zoneMetrics.set(zCode, {
      zoneCode: zCode,
      avgSpeedKmh,
      avgUnloadBaseMin,
      sampleRoutes: zs?.count || 0,
      sampleDeliveries: zu?.count || 0,
    });
  });

  const clientMetrics = new Map<string, LearnedClientMetrics>();
  clientUnloadAccum.forEach((acc, clientKey) => {
    // Shrink gently toward 15 min base
    const smoothed = +((acc.sum + 15 * 2) / (acc.count + 2)).toFixed(1);
    clientMetrics.set(clientKey, {
      clientKey,
      avgUnloadMin: smoothed,
      samples: acc.count,
    });
  });

  const hourlyTrafficMultiplier: Record<number, number> = {};
  hourlyRatioAccum.forEach((acc, hour) => {
    hourlyTrafficMultiplier[hour] = +((acc.sum + 1.0 * 3) / (acc.count + 3)).toFixed(3);
  });

  const totalSamples = totalHistoricalRoutes * 3 + totalHistoricalDeliveries;
  const globalConfidencePct = clamp(Math.round(42 + Math.min(55, totalSamples * 1.8)), 42, 97);
  const mode: PredictiveRoutingModel['mode'] =
    totalHistoricalRoutes >= 10 || totalHistoricalDeliveries >= 25
      ? 'APRENDIDO'
      : totalHistoricalRoutes >= 2 || totalHistoricalDeliveries >= 4
      ? 'HIBRIDO'
      : 'CALIBRANDO';

  return {
    trainedAt: new Date().toISOString(),
    totalHistoricalRoutes,
    totalHistoricalDeliveries,
    globalConfidencePct,
    mode,
    zoneMetrics,
    clientMetrics,
    hourlyTrafficMultiplier,
  };
}

export interface PredictiveStopInput {
  stopNum: number;
  clientKey: string;
  codCliente: string;
  cliente: string;
  ciudad: string;
  kg: number;
  legKm: number;
}

/**
 * Generates dynamic stop-by-stop delivery windows & predictive ETA telemetry
 * accounting for learned client unload speeds, learned zone speeds, and time-of-day traffic.
 */
export function computeDynamicStopWindows(params: {
  stops: PredictiveStopInput[];
  returnKm: number;
  zoneCode: string;
  isUrban: boolean;
  startHour?: number;
  model?: PredictiveRoutingModel | null;
}): {
  stopWindows: StopDeliveryWindow[];
  estimatedDrivingMin: number;
  estimatedServiceMin: number;
  estimatedTotalMin: number;
  estimatedFinishLabel: string;
  workdayAlert: 'OK' | 'LARGA' | 'EXCEDIDA';
  predictiveMeta: PredictiveRouteMeta;
} {
  const { stops, returnKm, zoneCode, isUrban, startHour = 7, model } = params;
  const zm = model?.zoneMetrics.get(zoneCode);
  const baseSpeedKmh = zm?.avgSpeedKmh ?? (isUrban ? 26 : 58);
  const zoneBaseUnload = zm?.avgUnloadBaseMin ?? (isUrban ? 14 : 18);

  let currentMin = startHour * 60; // e.g. 07:00 = 420
  let totalDriveMin = 0;
  let totalServiceMin = 0;
  let baselineDriveWithoutTraffic = 0;
  let breakTaken = false;

  const stopWindows: StopDeliveryWindow[] = [];

  for (const st of stops) {
    // 1) Dynamic traffic factor at the exact clock minute this leg starts
    const traffic = getTrafficProfileAtMinute(currentMin, isUrban, model);
    const effectiveSpeed = Math.max(10, baseSpeedKmh * traffic.multiplier);
    const rawLegDrive = (st.legKm / baseSpeedKmh) * 60;
    const legDriveMin = Math.max(4, Math.round((st.legKm / effectiveSpeed) * 60));

    baselineDriveWithoutTraffic += rawLegDrive;
    totalDriveMin += legDriveMin;
    currentMin += legDriveMin;

    // 2) Mandatory 30-min driver safety rest break after 4.5h of continuous work
    if (!breakTaken && currentMin - startHour * 60 >= 270) {
      currentMin += 30;
      breakTaken = true;
    }

    // 3) Learned client unload time -> zone learned time -> weight-adjusted baseline
    const learnKey = normalizeClientForLearning(st.codCliente, st.cliente);
    const learnedClient = learnKey ? model?.clientMetrics.get(learnKey) : undefined;
    const weightHandlingMin = Math.min(50, Math.round(st.kg / 48));

    let expectedUnloadMin: number;
    let source: StopDeliveryWindow['source'];
    if (learnedClient && learnedClient.samples >= 1) {
      expectedUnloadMin = clamp(
        Math.round(learnedClient.avgUnloadMin * 0.72 + (10 + weightHandlingMin) * 0.28),
        8,
        65
      );
      source = 'HISTORICO_CLIENTE';
    } else if (zm && zm.sampleDeliveries >= 2) {
      expectedUnloadMin = clamp(Math.round(zoneBaseUnload + weightHandlingMin * 0.85), 9, 65);
      source = 'HISTORICO_ZONA';
    } else {
      expectedUnloadMin = clamp(Math.round(zoneBaseUnload + weightHandlingMin), 10, 65);
      source = 'PERFIL_TRAFICO';
    }

    // Window buffer: tighter (+/- 8m) on early/confident stops, slightly wider (+/- 14m) late in day
    const elapsedSinceStart = currentMin - startHour * 60;
    const bufferMin = elapsedSinceStart > 240 ? 15 : elapsedSinceStart > 120 ? 12 : 8;
    const etaStartMin = Math.max(startHour * 60 + 5, currentMin - Math.round(bufferMin * 0.4));
    const etaEndMin = currentMin + expectedUnloadMin + Math.round(bufferMin * 0.6);

    stopWindows.push({
      stopNum: st.stopNum,
      clientKey: st.clientKey,
      cliente: st.cliente,
      ciudad: st.ciudad,
      etaStartMin,
      etaEndMin,
      etaStartLabel: formatMinutesAsClock(etaStartMin),
      etaEndLabel: formatMinutesAsClock(etaEndMin),
      expectedUnloadMin,
      legDriveMin,
      trafficFactor: traffic.multiplier,
      trafficLevel: traffic.level,
      source,
    });

    totalServiceMin += expectedUnloadMin;
    currentMin += expectedUnloadMin;
  }

  // Return leg to CEDI Codizulca
  const returnTraffic = getTrafficProfileAtMinute(currentMin, isUrban, model);
  const returnDriveMin = Math.max(
    6,
    Math.round((returnKm / Math.max(10, baseSpeedKmh * returnTraffic.multiplier)) * 60)
  );
  baselineDriveWithoutTraffic += (returnKm / baseSpeedKmh) * 60;
  totalDriveMin += returnDriveMin;
  currentMin += returnDriveMin;

  const estimatedTotalMin = Math.max(10, Math.round(currentMin - startHour * 60));
  const workdayAlert: 'OK' | 'LARGA' | 'EXCEDIDA' =
    estimatedTotalMin > 540 ? 'EXCEDIDA' : estimatedTotalMin > 450 ? 'LARGA' : 'OK';

  const trafficImpactMin = Math.round(totalDriveMin - baselineDriveWithoutTraffic);
  const windowRangeLabel =
    stopWindows.length > 0
      ? `${stopWindows[0].etaStartLabel} → ${stopWindows[stopWindows.length - 1].etaEndLabel}`
      : '-';

  const predictiveMeta: PredictiveRouteMeta = {
    mode: model?.mode || 'CALIBRANDO',
    sampleRoutes: model?.totalHistoricalRoutes || 0,
    sampleDeliveries: model?.totalHistoricalDeliveries || 0,
    confidencePct: model?.globalConfidencePct || 48,
    learnedSpeedKmh: +baseSpeedKmh.toFixed(1),
    avgUnloadMinPerStop:
      stops.length > 0 ? +(totalServiceMin / stops.length).toFixed(0) : Math.round(zoneBaseUnload),
    trafficImpactMin,
    windowRangeLabel,
  };

  return {
    stopWindows,
    estimatedDrivingMin: totalDriveMin,
    estimatedServiceMin: totalServiceMin,
    estimatedTotalMin,
    estimatedFinishLabel: formatMinutesAsClock(currentMin),
    workdayAlert,
    predictiveMeta,
  };
}
