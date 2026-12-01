import React, { useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  Clock,
  Layers,
  MapPin,
  Package,
  PieChart,
  Snowflake,
  TrendingUp,
  Truck,
  Users,
} from 'lucide-react';
import type { AuditBillingOrder } from '../lib/pedidosManualesBridge';
import type { EnrPedidoDb, EnrPedidoItemDb, EnrRutaDb, EnrRutaNovedadDb } from '../types';

export type OrderTraceStage = 'PENDIENTE' | 'CONFIRMADA' | 'EN_RUTA' | 'ENTREGADO';

export interface EnrichedOrderTrace {
  stage: OrderTraceStage;
  rutaLabel: string;
  placa: string;
  chofer: string;
  fechaDespacho: string;
}

interface AuditTraceabilityChartsProps {
  rows: AuditBillingOrder[];
  traceMap: Map<string, EnrichedOrderTrace>;
  historyRoutes: EnrRutaDb[];
  novedades?: EnrRutaNovedadDb[];
  incidentItems?: EnrPedidoItemDb[];
  dateFrom: string;
  dateTo: string;
  selectedZones: string[];
  selectedVendors: string[];
  selectedThermals: string[];
  selectedRouted: string[];
  onToggleZone: (zoneCode: string) => void;
  onToggleVendor: (vendor: string) => void;
  onToggleThermal: (thermal: string) => void;
  onToggleRouted: (routedKey: 'PENDIENTE' | 'ENRUTADO') => void;
}

type ChartMetric = 'PEDIDOS' | 'CAJAS' | 'KG' | 'USD';

const METRIC_LABELS: Record<ChartMetric, string> = {
  PEDIDOS: 'Pedidos',
  CAJAS: 'Cajas',
  KG: 'Kilos (kg)',
  USD: 'Monto ($)',
};

const STAGE_META: Record<
  OrderTraceStage,
  { label: string; short: string; color: string; bg: string; border: string; text: string }
> = {
  PENDIENTE: {
    label: 'Por Enrutar (En CEDI)',
    short: 'Por Enrutar',
    color: '#C00A14',
    bg: 'bg-red-50',
    border: 'border-red-200',
    text: 'text-[#C00A14]',
  },
  CONFIRMADA: {
    label: 'Ruta Confirmada (Carga)',
    short: 'Confirmada',
    color: '#F59E0B',
    bg: 'bg-amber-50',
    border: 'border-amber-200',
    text: 'text-amber-800',
  },
  EN_RUTA: {
    label: 'En Tránsito / Despachado',
    short: 'En Tránsito',
    color: '#0284C7',
    bg: 'bg-sky-50',
    border: 'border-sky-200',
    text: 'text-sky-800',
  },
  ENTREGADO: {
    label: 'Entregado al Cliente',
    short: 'Entregado',
    color: '#10B981',
    bg: 'bg-emerald-50',
    border: 'border-emerald-200',
    text: 'text-emerald-800',
  },
};

const THERMAL_COLORS: Record<string, { color: string; label: string }> = {
  FRIO: { color: '#0284C7', label: 'Frío' },
  CONGELADO: { color: '#4F46E5', label: 'Congelado' },
  MIXTO: { color: '#9333EA', label: 'Mixto' },
  SECO: { color: '#D97706', label: 'Seco' },
};

function formatMetric(value: number, metric: ChartMetric): string {
  if (metric === 'USD') {
    return `$${Math.round(value).toLocaleString('en-US')}`;
  }
  if (metric === 'KG') {
    return `${Math.round(value).toLocaleString('es-VE')} kg`;
  }
  if (metric === 'CAJAS') {
    return `${Math.round(value).toLocaleString('es-VE')} cj`;
  }
  return `${Math.round(value).toLocaleString('es-VE')}`;
}

function getMetricValue(row: AuditBillingOrder, metric: ChartMetric): number {
  switch (metric) {
    case 'CAJAS':
      return row.simOrder.cajas;
    case 'KG':
      return row.simOrder.pesoKg;
    case 'USD':
      return row.simOrder.totalPedido;
    default:
      return 1;
  }
}

interface DonutSegment {
  key: string;
  label: string;
  value: number;
  color: string;
  sublabel?: string;
}

const SvgDonutChart: React.FC<{
  segments: DonutSegment[];
  centerValue: string;
  centerLabel: string;
  activeKeys?: string[];
  onSelectSegment?: (key: string) => void;
}> = ({ segments, centerValue, centerLabel, activeKeys = [], onSelectSegment }) => {
  const total = segments.reduce((acc, s) => acc + s.value, 0);
  const radius = 52;
  const strokeWidth = 18;
  const circumference = 2 * Math.PI * radius;

  let cumulative = 0;
  const arcs = segments
    .filter((s) => s.value > 0)
    .map((seg) => {
      const fraction = total > 0 ? seg.value / total : 0;
      const dashLength = fraction * circumference;
      const dashOffset = -cumulative * circumference;
      cumulative += fraction;
      return { ...seg, fraction, dashLength, dashOffset };
    });

  return (
    <div className="flex flex-col sm:flex-row items-center gap-3">
      <div className="relative w-28 h-28 shrink-0">
        <svg viewBox="0 0 140 140" className="w-full h-full -rotate-90">
          <circle
            cx="70"
            cy="70"
            r={radius}
            fill="none"
            stroke="#F3F4F6"
            strokeWidth={strokeWidth}
          />
          {arcs.map((arc) => {
            const isDimmed = activeKeys.length > 0 && !activeKeys.includes(arc.key);
            return (
              <circle
                key={arc.key}
                cx="70"
                cy="70"
                r={radius}
                fill="none"
                stroke={arc.color}
                strokeWidth={strokeWidth}
                strokeDasharray={`${Math.max(0, arc.dashLength - 1.5)} ${circumference}`}
                strokeDashoffset={arc.dashOffset}
                strokeLinecap="butt"
                opacity={isDimmed ? 0.3 : 1}
                className={onSelectSegment ? 'cursor-pointer transition-opacity' : ''}
                onClick={() => onSelectSegment?.(arc.key)}
              >
                <title>
                  {arc.label}: {arc.value.toLocaleString('es-VE')} ({Math.round(arc.fraction * 100)}
                  %)
                </title>
              </circle>
            );
          })}
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center text-center pointer-events-none px-2">
          <span className="text-lg font-extrabold text-[#0D0F12] leading-none">{centerValue}</span>
          <span className="text-[10px] font-bold uppercase text-neutral-500 mt-1">
            {centerLabel}
          </span>
        </div>
      </div>

      <div className="flex-1 w-full space-y-1.5 min-w-0">
        {segments.map((seg) => {
          const pct = total > 0 ? Math.round((seg.value / total) * 100) : 0;
          const selected = activeKeys.includes(seg.key);
          return (
            <button
              key={seg.key}
              type="button"
              disabled={!onSelectSegment}
              onClick={() => onSelectSegment?.(seg.key)}
              className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl border text-left transition ${
                onSelectSegment ? 'cursor-pointer hover:bg-neutral-50' : 'cursor-default'
              } ${
                selected
                  ? 'border-[#0D0F12] bg-neutral-900/5'
                  : 'border-neutral-100 bg-neutral-50/60'
              }`}
            >
              <div className="flex items-center gap-2 min-w-0">
                <span
                  className="w-2.5 h-2.5 rounded-full shrink-0"
                  style={{ backgroundColor: seg.color }}
                />
                <span className="text-xs font-bold text-[#0D0F12] truncate">{seg.label}</span>
              </div>
              <div className="flex items-center gap-2 shrink-0 text-right">
                <span className="text-xs font-extrabold text-[#0D0F12]">
                  {seg.value.toLocaleString('es-VE')}
                </span>
                <span className="text-[10px] font-bold text-neutral-500 w-9 text-right">
                  {pct}%
                </span>
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
};

export function buildOrderTraceMap(
  historyOrders: EnrPedidoDb[],
  historyRoutes: EnrRutaDb[]
): Map<string, EnrichedOrderTrace> {
  const routesById = new Map<number, EnrRutaDb>();
  historyRoutes.forEach((r) => routesById.set(r.id, r));

  const map = new Map<string, EnrichedOrderTrace>();
  for (const ord of historyOrders) {
    const key = String(ord.nro_pedido || '').trim();
    if (!key) continue;
    const ordStatus = String(ord.estado || '').toUpperCase();
    if (ordStatus === 'ANULADO') continue;

    const route = ord.ruta_id ? routesById.get(ord.ruta_id) : undefined;
    if (route && route.estado === 'ANULADA') continue;

    let stage: OrderTraceStage = 'CONFIRMADA';
    if (ordStatus === 'ENTREGADO' || route?.estado === 'ENTREGADA') {
      stage = 'ENTREGADO';
    } else if (route?.estado === 'EN_RUTA' || ordStatus === 'EN_RUTA') {
      stage = 'EN_RUTA';
    } else if (route?.estado === 'CONFIRMADA') {
      stage = 'CONFIRMADA';
    }

    // Prefer most advanced stage if order appeared more than once
    const rank: Record<OrderTraceStage, number> = {
      PENDIENTE: 0,
      CONFIRMADA: 1,
      EN_RUTA: 2,
      ENTREGADO: 3,
    };
    const prev = map.get(key);
    if (prev && rank[prev.stage] >= rank[stage]) continue;

    map.set(key, {
      stage,
      rutaLabel: route?.codigo_sim || ord.ruta_asignada || route?.codigo_registro || 'RUTA',
      placa: route?.camion_placa || '',
      chofer: route?.chofer || '',
      fechaDespacho: route?.fecha_despacho || ord.fecha_carga || '',
    });
  }
  return map;
}

export const AuditTraceabilityCharts: React.FC<AuditTraceabilityChartsProps> = ({
  rows,
  traceMap,
  historyRoutes,
  novedades = [],
  incidentItems = [],
  dateFrom,
  dateTo,
  selectedZones,
  selectedVendors,
  selectedThermals,
  selectedRouted,
  onToggleZone,
  onToggleVendor,
  onToggleThermal,
  onToggleRouted,
}) => {
  const [metric, setMetric] = useState<ChartMetric>('PEDIDOS');
  const [hoveredDay, setHoveredDay] = useState<string | null>(null);
  const [productGroupFilter, setProductGroupFilter] = useState<'ALL' | 'FRIO' | 'VIVERES'>('ALL');
  const [productViewMode, setProductViewMode] = useState<'INCIDENCIAS' | 'EXPOSICION'>('INCIDENCIAS');

  const getStage = (r: AuditBillingOrder): OrderTraceStage => {
    const traced = traceMap.get(r.simOrder.nroPedido);
    if (traced) return traced.stage;
    return r.alreadyRouted ? 'CONFIRMADA' : 'PENDIENTE';
  };

  // 1. Pipeline / Funnel breakdown across 4 traceability stages
  const pipeline = useMemo(() => {
    const buckets: Record<
      OrderTraceStage,
      { orders: number; cajas: number; kg: number; usd: number }
    > = {
      PENDIENTE: { orders: 0, cajas: 0, kg: 0, usd: 0 },
      CONFIRMADA: { orders: 0, cajas: 0, kg: 0, usd: 0 },
      EN_RUTA: { orders: 0, cajas: 0, kg: 0, usd: 0 },
      ENTREGADO: { orders: 0, cajas: 0, kg: 0, usd: 0 },
    };

    for (const r of rows) {
      const st = getStage(r);
      buckets[st].orders += 1;
      buckets[st].cajas += r.simOrder.cajas;
      buckets[st].kg += r.simOrder.pesoKg;
      buckets[st].usd += r.simOrder.totalPedido;
    }

    const total = rows.length;
    const routed = total - buckets.PENDIENTE.orders;
    const dispatchedPct = total > 0 ? Math.round((routed / total) * 100) : 0;
    const deliveredPct = total > 0 ? Math.round((buckets.ENTREGADO.orders / total) * 100) : 0;

    return { buckets, total, routed, dispatchedPct, deliveredPct };
  }, [rows, traceMap]);

  // 2. Daily / Timeline trend (grouped by date; if single day, breaks down by Dispatch Zone!)
  const timeline = useMemo(() => {
    const uniqueDates = new Set(rows.map((r) => r.fecha || 'Sin fecha'));
    const mode: 'DAILY' | 'ZONE_SNAPSHOT' = uniqueDates.size > 1 ? 'DAILY' : 'ZONE_SNAPSHOT';

    const map = new Map<
      string,
      {
        key: string;
        label: string;
        fullLabel: string;
        pendiente: number;
        enProceso: number;
        entregado: number;
        total: number;
        orders: number;
        cajas: number;
        kg: number;
        usd: number;
      }
    >();

    for (const r of rows) {
      const key =
        mode === 'DAILY'
          ? r.fecha || 'Sin fecha'
          : r.simOrder.zonaCodigo || 'Z-99';
      const label =
        mode === 'DAILY'
          ? key.length >= 10
            ? `${key.slice(8, 10)}/${key.slice(5, 7)}`
            : key
          : key;
      const fullLabel =
        mode === 'DAILY' ? key : r.simOrder.zonaAuto || key;

      const cur = map.get(key) || {
        key,
        label,
        fullLabel,
        pendiente: 0,
        enProceso: 0,
        entregado: 0,
        total: 0,
        orders: 0,
        cajas: 0,
        kg: 0,
        usd: 0,
      };

      const v = getMetricValue(r, metric);
      const st = getStage(r);
      if (st === 'PENDIENTE') cur.pendiente += v;
      else if (st === 'ENTREGADO') cur.entregado += v;
      else cur.enProceso += v;

      cur.total += v;
      cur.orders += 1;
      cur.cajas += r.simOrder.cajas;
      cur.kg += r.simOrder.pesoKg;
      cur.usd += r.simOrder.totalPedido;
      map.set(key, cur);
    }

    const items = Array.from(map.values()).sort((a, b) =>
      mode === 'DAILY' ? a.key.localeCompare(b.key) : b.total - a.total
    );
    const sliced = mode === 'DAILY' ? items.slice(-14) : items.slice(0, 10);
    const maxVal = Math.max(1, ...sliced.map((i) => i.total));
    return { mode, items: sliced, maxVal };
  }, [rows, metric, traceMap]);

  // 3. Dispatch Zone breakdown (stacked routed vs pending)
  const zoneStats = useMemo(() => {
    const map = new Map<
      string,
      {
        code: string;
        label: string;
        orders: number;
        routed: number;
        pending: number;
        cajas: number;
        kg: number;
        usd: number;
        metricVal: number;
      }
    >();

    for (const r of rows) {
      const code = r.simOrder.zonaCodigo || 'Z-99';
      const cur = map.get(code) || {
        code,
        label: r.simOrder.zonaAuto || code,
        orders: 0,
        routed: 0,
        pending: 0,
        cajas: 0,
        kg: 0,
        usd: 0,
        metricVal: 0,
      };
      const st = getStage(r);
      cur.orders += 1;
      if (st === 'PENDIENTE') cur.pending += 1;
      else cur.routed += 1;
      cur.cajas += r.simOrder.cajas;
      cur.kg += r.simOrder.pesoKg;
      cur.usd += r.simOrder.totalPedido;
      cur.metricVal += getMetricValue(r, metric);
      map.set(code, cur);
    }

    const list = Array.from(map.values()).sort((a, b) => b.metricVal - a.metricVal);
    const maxMetric = Math.max(1, ...list.map((z) => z.metricVal));
    return { list, maxMetric };
  }, [rows, metric, traceMap]);

  // 4. Seller Ranking (Top 8)
  const vendorStats = useMemo(() => {
    const map = new Map<
      string,
      {
        vendor: string;
        orders: number;
        routed: number;
        cajas: number;
        kg: number;
        usd: number;
        metricVal: number;
      }
    >();

    for (const r of rows) {
      const vendor = (r.simOrder.vendedor || 'SIN VENDEDOR').trim();
      const cur = map.get(vendor) || {
        vendor,
        orders: 0,
        routed: 0,
        cajas: 0,
        kg: 0,
        usd: 0,
        metricVal: 0,
      };
      cur.orders += 1;
      if (getStage(r) !== 'PENDIENTE') cur.routed += 1;
      cur.cajas += r.simOrder.cajas;
      cur.kg += r.simOrder.pesoKg;
      cur.usd += r.simOrder.totalPedido;
      cur.metricVal += getMetricValue(r, metric);
      map.set(vendor, cur);
    }

    const list = Array.from(map.values())
      .sort((a, b) => b.metricVal - a.metricVal)
      .slice(0, 8);
    const maxMetric = Math.max(1, ...list.map((v) => v.metricVal));
    return { list, maxMetric };
  }, [rows, metric, traceMap]);

  // 5. Thermal & GPS Donut segments
  const thermalSegments = useMemo<DonutSegment[]>(() => {
    const counts: Record<string, number> = { FRIO: 0, SECO: 0, MIXTO: 0, CONGELADO: 0 };
    rows.forEach((r) => {
      const k = r.simOrder.perfilTermico || 'SECO';
      counts[k] = (counts[k] || 0) + 1;
    });
    return Object.entries(THERMAL_COLORS).map(([key, meta]) => ({
      key,
      label: meta.label,
      value: counts[key] || 0,
      color: meta.color,
    }));
  }, [rows]);

  const gpsSegments = useMemo<DonutSegment[]>(() => {
    const exact = rows.filter((r) => r.simOrder.gpsSource === 'CLIENT_GPS').length;
    const approx = rows.length - exact;
    return [
      { key: 'EXACTO', label: 'GPS Exacto (Pin)', value: exact, color: '#10B981' },
      { key: 'CIUDAD', label: 'Referencia Ciudad', value: approx, color: '#F59E0B' },
    ];
  }, [rows]);

  // 6. Active Routes in Period (for Fleet Dispatch Traceability)
  const periodRoutes = useMemo(() => {
    const active = historyRoutes.filter((r) => r.estado !== 'ANULADA');
    const inRange = active.filter(
      (r) => (!dateFrom || r.fecha_despacho >= dateFrom) && (!dateTo || r.fecha_despacho <= dateTo)
    );
    return {
      isFallbackRecent: inRange.length === 0 && active.length > 0,
      list: (inRange.length > 0 ? inRange : active).slice(0, 6),
      totalInRange: inRange.length,
    };
  }, [historyRoutes, dateFrom, dateTo]);

  // 7. Products with Most Dispatch Incidents (Cold Chain / Frío vs Dry Goods / Víveres)
  const productIncidentAnalytics = useMemo(() => {
    const INCIDENT_OBS_RE =
      /\b(DEVOL\w*|FALTANT\w*|DAÑAD\w*|DANAD\w*|AVERI\w*|ROTO|ROTA|VENCID\w*|RECHAZ\w*|CERRAD\w*|INCOMPLET\w*|RECLAM\w*|SIN\s+STOCK|NO\s+RECIB\w*)\b/i;

    type ProductBucket = {
      key: string;
      sku: string;
      descripcion: string;
      categoria: string;
      group: 'FRIO' | 'VIVERES';
      incidents: number;
      ordersCount: number;
      cajas: number;
      kg: number;
      reasonCounts: Map<string, number>;
    };

    const incidentMap = new Map<string, ProductBucket>();
    const exposureMap = new Map<string, ProductBucket>();

    const addBucket = (
      target: Map<string, ProductBucket>,
      item: {
        sku: string;
        descripcion: string;
        categoria: string;
        perfil: string;
        cajas: number;
        kg: number;
      },
      reason?: string
    ) => {
      const desc = (item.descripcion || item.sku || 'PRODUCTO SIN NOMBRE').trim().toUpperCase();
      const sku = (item.sku || '').trim().toUpperCase();
      const key = sku ? `${sku}::${desc.slice(0, 40)}` : desc.slice(0, 50);
      const group: 'FRIO' | 'VIVERES' =
        item.perfil === 'FRIO' || item.perfil === 'CONGELADO' ? 'FRIO' : 'VIVERES';
      const cur = target.get(key) || {
        key,
        sku,
        descripcion: item.descripcion || item.sku || 'Producto',
        categoria: item.categoria || (group === 'FRIO' ? 'REFRIGERADOS' : 'VÍVERES / SECOS'),
        group,
        incidents: 0,
        ordersCount: 0,
        cajas: 0,
        kg: 0,
        reasonCounts: new Map<string, number>(),
      };
      cur.ordersCount += 1;
      cur.cajas += Number(item.cajas || 0);
      cur.kg += Number(item.kg || 0);
      if (reason) {
        cur.incidents += 1;
        cur.reasonCounts.set(reason, (cur.reasonCounts.get(reason) || 0) + 1);
      }
      target.set(key, cur);
    };

    // A) Driver-reported incidents linked directly to enr_pedido_items (exact SKU traceability!)
    const novByPedidoId = new Map<number, EnrRutaNovedadDb[]>();
    const novByClientNorm = new Map<string, EnrRutaNovedadDb[]>();
    for (const nov of novedades) {
      if (nov.pedido_id && nov.pedido_id > 0) {
        const arr = novByPedidoId.get(nov.pedido_id) || [];
        arr.push(nov);
        novByPedidoId.set(nov.pedido_id, arr);
      }
      const cn = (nov.cliente || '').trim().toUpperCase();
      if (cn) {
        const arr = novByClientNorm.get(cn) || [];
        arr.push(nov);
        novByClientNorm.set(cn, arr);
      }
    }

    for (const it of incidentItems) {
      const linkedNovs = novByPedidoId.get(it.pedido_id) || [];
      for (const nov of linkedNovs) {
        addBucket(
          incidentMap,
          {
            sku: it.codigo_sku,
            descripcion: it.descripcion,
            categoria: it.categoria,
            perfil: it.perfil_termico,
            cajas: it.cajas,
            kg: it.peso_kg,
          },
          nov.tipo_novedad.replace(/_/g, ' ')
        );
      }
    }

    // B) Cross-check live billing orders: exposure volume + observation/client-matched incidents
    for (const row of rows) {
      const obs = String(row.observaciones || '');
      const hasObsIncident = INCIDENT_OBS_RE.test(obs);
      const clientNovs =
        incidentItems.length === 0
          ? novByClientNorm.get((row.simOrder.cliente || '').trim().toUpperCase()) || []
          : [];

      for (const it of row.simOrder.items) {
        addBucket(exposureMap, {
          sku: it.codigo,
          descripcion: it.descripcion,
          categoria: it.categoria,
          perfil: it.perfilTermico,
          cajas: it.cajas,
          kg: it.pesoKg,
        });

        if (hasObsIncident) {
          addBucket(
            incidentMap,
            {
              sku: it.codigo,
              descripcion: it.descripcion,
              categoria: it.categoria,
              perfil: it.perfilTermico,
              cajas: it.cajas,
              kg: it.pesoKg,
            },
            'NOVEDAD EN FACTURACIÓN'
          );
        }

        for (const nov of clientNovs) {
          addBucket(
            incidentMap,
            {
              sku: it.codigo,
              descripcion: it.descripcion,
              categoria: it.categoria,
              perfil: it.perfilTermico,
              cajas: it.cajas,
              kg: it.pesoKg,
            },
            nov.tipo_novedad.replace(/_/g, ' ')
          );
        }
      }
    }

    const toSortedList = (map: Map<string, ProductBucket>, byIncidents: boolean) =>
      Array.from(map.values())
        .map((b) => {
          let topReason = '';
          let topReasonCount = 0;
          b.reasonCounts.forEach((cnt, r) => {
            if (cnt > topReasonCount) {
              topReasonCount = cnt;
              topReason = r;
            }
          });
          return { ...b, topReason };
        })
        .sort((a, b) =>
          byIncidents
            ? b.incidents - a.incidents || b.cajas - a.cajas
            : b.cajas - a.cajas || b.kg - a.kg
        );

    const incidentsAll = toSortedList(incidentMap, true);
    const exposureAll = toSortedList(exposureMap, false);

    const frioIncidents = incidentsAll
      .filter((x) => x.group === 'FRIO')
      .reduce((s, x) => s + x.incidents, 0);
    const viveresIncidents = incidentsAll
      .filter((x) => x.group === 'VIVERES')
      .reduce((s, x) => s + x.incidents, 0);

    const frioExposureCajas = exposureAll
      .filter((x) => x.group === 'FRIO')
      .reduce((s, x) => s + x.cajas, 0);
    const viveresExposureCajas = exposureAll
      .filter((x) => x.group === 'VIVERES')
      .reduce((s, x) => s + x.cajas, 0);

    return {
      incidentsAll,
      exposureAll,
      totalIncidents: frioIncidents + viveresIncidents,
      frioIncidents,
      viveresIncidents,
      frioExposureCajas,
      viveresExposureCajas,
    };
  }, [rows, novedades, incidentItems]);

  const activeTimelinePoint =
    timeline.items.find((i) => i.key === hoveredDay) ||
    timeline.items[timeline.items.length - 1] ||
    null;

  if (rows.length === 0) {
    return (
      <div className="bg-white rounded-2xl border border-neutral-200 p-6 text-center space-y-1.5">
        <BarChart3 className="w-7 h-7 text-neutral-300 mx-auto" />
        <div className="text-sm font-extrabold text-[#0D0F12]">
          Sin pedidos en el filtro actual para graficar trazabilidad
        </div>
        <div className="text-xs text-neutral-500">
          Ajusta el rango de fechas (por ejemplo <b>Ayer</b> o <b>Últimos 7 días</b>) o limpia los
          filtros para ver las gráficas de desempeño y despacho.
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Toolbar: Metric Selector + Live Traceability Summary Pill */}
      <div className="bg-white rounded-2xl border border-neutral-200 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-xl bg-[#0D0F12] text-white flex items-center justify-center shrink-0">
            <Activity className="w-4 h-4 text-[#E53935]" />
          </div>
          <div>
            <h3 className="text-sm font-extrabold text-[#0D0F12] leading-tight">
              Tablero Gráfico de Funcionamiento y Trazabilidad de Despachos
            </h3>
            <p className="text-[11px] text-neutral-500">
              Haz clic en cualquier zona, vendedor o perfil térmico de las gráficas para filtrar el
              tablero y el detalle inferior en vivo.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1 bg-neutral-100 p-1 rounded-xl">
          {(['PEDIDOS', 'CAJAS', 'KG', 'USD'] as ChartMetric[]).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => setMetric(m)}
              className={`px-3 py-1.5 rounded-lg text-xs font-extrabold transition cursor-pointer ${
                metric === m
                  ? 'bg-[#0D0F12] text-white shadow-xs'
                  : 'text-neutral-600 hover:text-[#0D0F12]'
              }`}
            >
              {METRIC_LABELS[m]}
            </button>
          ))}
        </div>
      </div>

      {/* ROW 1: End-to-End Traceability Pipeline + Timeline / Zone Combo Chart */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        {/* Card A: Embudo de Trazabilidad de Pedidos (5 cols) */}
        <div className="xl:col-span-5 bg-white rounded-2xl border border-neutral-200 p-4 sm:p-5 flex flex-col justify-between gap-4">
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-wider text-neutral-500">
                <TrendingUp className="w-3.5 h-3.5 text-[#C00A14]" />
                Trazabilidad de Pedidos (Ciclo Completo)
              </div>
              <div className="text-xs text-neutral-500 mt-0.5">
                Cruce en vivo: Facturación vs Rutas Confirmadas, En Tránsito y Entregadas
              </div>
            </div>
            <span className="px-2.5 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 text-[11px] font-extrabold whitespace-nowrap">
              {pipeline.dispatchedPct}% Enrutado
            </span>
          </div>

          {/* Stacked Full-Width Progress Bar */}
          <div className="space-y-1.5">
            <div className="h-4 w-full rounded-full bg-neutral-100 overflow-hidden flex shadow-inner">
              {(['ENTREGADO', 'EN_RUTA', 'CONFIRMADA', 'PENDIENTE'] as OrderTraceStage[]).map(
                (stage) => {
                  const count = pipeline.buckets[stage].orders;
                  if (count <= 0) return null;
                  const pct = (count / Math.max(1, pipeline.total)) * 100;
                  return (
                    <div
                      key={stage}
                      style={{ width: `${pct}%`, backgroundColor: STAGE_META[stage].color }}
                      className="h-full transition-all duration-300"
                      title={`${STAGE_META[stage].label}: ${count} pedidos (${Math.round(pct)}%)`}
                    />
                  );
                }
              )}
            </div>
            <div className="flex items-center justify-between text-[10px] font-bold text-neutral-500">
              <span>0%</span>
              <span>
                {pipeline.routed} de {pipeline.total} pedidos asignados a ruta
              </span>
              <span>100%</span>
            </div>
          </div>

          {/* 4 Interactive Stage Cards */}
          <div className="grid grid-cols-2 gap-2.5">
            {(['PENDIENTE', 'CONFIRMADA', 'EN_RUTA', 'ENTREGADO'] as OrderTraceStage[]).map(
              (stage) => {
                const meta = STAGE_META[stage];
                const b = pipeline.buckets[stage];
                const pct = pipeline.total > 0 ? Math.round((b.orders / pipeline.total) * 100) : 0;
                const routedFilterKey: 'PENDIENTE' | 'ENRUTADO' =
                  stage === 'PENDIENTE' ? 'PENDIENTE' : 'ENRUTADO';
                const isSelected = selectedRouted.includes(routedFilterKey);

                return (
                  <button
                    key={stage}
                    type="button"
                    onClick={() => onToggleRouted(routedFilterKey)}
                    className={`rounded-xl border p-3 text-left transition cursor-pointer hover:shadow-xs ${
                      isSelected ? 'ring-2 ring-[#0D0F12]' : ''
                    } ${meta.bg} ${meta.border}`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className={`text-[10px] font-extrabold uppercase ${meta.text}`}>
                        {meta.short}
                      </span>
                      <span className={`text-[11px] font-extrabold ${meta.text}`}>{pct}%</span>
                    </div>
                    <div className="text-2xl font-extrabold text-[#0D0F12] leading-tight mt-1">
                      {b.orders}
                    </div>
                    <div className="text-[11px] text-neutral-600 font-semibold mt-0.5 truncate">
                      {b.cajas.toLocaleString('es-VE')} cj · {Math.round(b.kg).toLocaleString('es-VE')}{' '}
                      kg
                    </div>
                  </button>
                );
              }
            )}
          </div>
        </div>

        {/* Card B: Evolución Diaria / Panorama por Zona (SVG Stacked Column Chart - 7 cols) */}
        <div className="xl:col-span-7 bg-white rounded-2xl border border-neutral-200 p-4 sm:p-5 flex flex-col justify-between gap-3">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <div className="flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-wider text-neutral-500">
                <BarChart3 className="w-3.5 h-3.5 text-[#C00A14]" />
                {timeline.mode === 'DAILY'
                  ? `Evolución Diaria de Despacho (${METRIC_LABELS[metric]})`
                  : `Volumen y Estado de Despacho por Zona (${METRIC_LABELS[metric]})`}
              </div>
              <div className="text-xs text-neutral-500 mt-0.5">
                {timeline.mode === 'DAILY'
                  ? 'Comparativa diaria: Por Enrutar vs Confirmados/En Ruta vs Entregados'
                  : 'Vista del día seleccionado por zona de despacho (selecciona varios días para ver tendencia diaria)'}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3 text-[10px] font-bold text-neutral-600">
              <span className="inline-flex items-center gap-1">
                <span className="w-2.5 h-2.5 rounded-xs bg-[#10B981]" /> Entregado
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-2.5 h-2.5 rounded-xs bg-[#0284C7]" /> En Ruta / Carga
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-2.5 h-2.5 rounded-xs bg-[#C00A14]" /> Por Enrutar
              </span>
            </div>
          </div>

          {/* Interactive SVG Stacked Bar Chart */}
          <div className="w-full overflow-x-auto">
            <svg
              viewBox={`0 0 ${Math.max(520, timeline.items.length * 64 + 60)} 210`}
              className="w-full h-52 min-w-[460px]"
              role="img"
              aria-label="Gráfico de evolución de despacho"
            >
              {/* Horizontal Grid Lines */}
              {[0, 0.25, 0.5, 0.75, 1].map((step) => {
                const y = 170 - step * 145;
                const val = timeline.maxVal * step;
                return (
                  <g key={step}>
                    <line
                      x1="46"
                      x2={Math.max(520, timeline.items.length * 64 + 46)}
                      y1={y}
                      y2={y}
                      stroke="#E5E7EB"
                      strokeDasharray={step === 0 ? undefined : '3 3'}
                    />
                    <text
                      x="40"
                      y={y + 3}
                      textAnchor="end"
                      className="fill-neutral-400 text-[9px] font-bold"
                    >
                      {val >= 1000 ? `${(val / 1000).toFixed(1)}k` : Math.round(val)}
                    </text>
                  </g>
                );
              })}

              {/* Bars */}
              {timeline.items.map((item, idx) => {
                const slotWidth =
                  (Math.max(520, timeline.items.length * 64 + 60) - 66) /
                  Math.max(1, timeline.items.length);
                const barWidth = Math.min(34, Math.max(18, slotWidth * 0.56));
                const centerX = 56 + idx * slotWidth + slotWidth / 2;
                const x = centerX - barWidth / 2;

                const hEnt = (item.entregado / timeline.maxVal) * 145;
                const hProc = (item.enProceso / timeline.maxVal) * 145;
                const hPend = (item.pendiente / timeline.maxVal) * 145;

                const yEnt = 170 - hEnt;
                const yProc = yEnt - hProc;
                const yPend = yProc - hPend;
                const isHover = hoveredDay === item.key;

                return (
                  <g
                    key={item.key}
                    onMouseEnter={() => setHoveredDay(item.key)}
                    onClick={() => {
                      setHoveredDay(item.key);
                      if (timeline.mode === 'ZONE_SNAPSHOT') onToggleZone(item.key);
                    }}
                    className="cursor-pointer"
                  >
                    {isHover && (
                      <rect
                        x={centerX - slotWidth / 2 + 2}
                        y={16}
                        width={slotWidth - 4}
                        height={158}
                        rx="8"
                        fill="#0D0F12"
                        opacity="0.05"
                      />
                    )}
                    {hEnt > 0 && (
                      <rect
                        x={x}
                        y={yEnt}
                        width={barWidth}
                        height={hEnt}
                        rx="2"
                        fill="#10B981"
                      />
                    )}
                    {hProc > 0 && (
                      <rect
                        x={x}
                        y={yProc}
                        width={barWidth}
                        height={hProc}
                        rx="2"
                        fill="#0284C7"
                      />
                    )}
                    {hPend > 0 && (
                      <rect
                        x={x}
                        y={yPend}
                        width={barWidth}
                        height={hPend}
                        rx="3"
                        fill="#C00A14"
                      />
                    )}
                    {/* Value label above bar */}
                    <text
                      x={centerX}
                      y={Math.max(14, yPend - 5)}
                      textAnchor="middle"
                      className="fill-[#0D0F12] text-[9px] font-extrabold"
                    >
                      {item.total >= 1000
                        ? `${(item.total / 1000).toFixed(1)}k`
                        : Math.round(item.total)}
                    </text>
                    {/* X-axis label */}
                    <text
                      x={centerX}
                      y={188}
                      textAnchor="middle"
                      className={`text-[10px] font-bold ${
                        isHover ? 'fill-[#C00A14]' : 'fill-neutral-600'
                      }`}
                    >
                      {item.label}
                    </text>
                  </g>
                );
              })}
            </svg>
          </div>

          {/* Live Readout Strip for Focused Bar */}
          {activeTimelinePoint && (
            <div className="rounded-xl bg-neutral-50 border border-neutral-200 px-3.5 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="font-extrabold text-[#0D0F12] flex items-center gap-2">
                <span className="w-2 h-2 rounded-full bg-[#C00A14]" />
                {activeTimelinePoint.fullLabel}
              </div>
              <div className="flex flex-wrap items-center gap-3 text-[11px] font-bold text-neutral-700">
                <span>
                  <b className="text-[#0D0F12]">{activeTimelinePoint.orders}</b> ped.
                </span>
                <span>
                  <b className="text-[#0D0F12]">
                    {activeTimelinePoint.cajas.toLocaleString('es-VE')}
                  </b>{' '}
                  cajas
                </span>
                <span>
                  <b className="text-[#0D0F12]">
                    {Math.round(activeTimelinePoint.kg).toLocaleString('es-VE')}
                  </b>{' '}
                  kg
                </span>
                <span className="text-emerald-700">
                  ${Math.round(activeTimelinePoint.usd).toLocaleString('en-US')}
                </span>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* ROW 2: Volume & Routing Progress by Zone + Top Sellers + Thermal & GPS Donuts */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Card C: Carga y Avance por Zona de Despacho (4 cols) */}
        <div className="lg:col-span-4 bg-white rounded-2xl border border-neutral-200 p-4 sm:p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <div className="flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-wider text-neutral-500">
                <Layers className="w-3.5 h-3.5 text-[#C00A14]" />
                Carga y Despacho por Zona ({zoneStats.list.length})
              </div>
              <div className="text-[11px] text-neutral-500">
                Verde = Enrutado · Rojo = Pendiente por despachar
              </div>
            </div>
            <span className="text-[10px] font-bold uppercase text-neutral-400">
              {METRIC_LABELS[metric]}
            </span>
          </div>

          <div className="space-y-2.5 max-h-[290px] overflow-y-auto pr-1">
            {zoneStats.list.map((z) => {
              const barPct = Math.max(6, Math.round((z.metricVal / zoneStats.maxMetric) * 100));
              const routedRatio = z.orders > 0 ? (z.routed / z.orders) * 100 : 0;
              const isSelected = selectedZones.includes(z.code);
              return (
                <button
                  key={z.code}
                  type="button"
                  onClick={() => onToggleZone(z.code)}
                  className={`w-full text-left p-2 rounded-xl border transition cursor-pointer ${
                    isSelected
                      ? 'border-[#C00A14] bg-red-50/40'
                      : 'border-transparent hover:bg-neutral-50 hover:border-neutral-200'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 text-xs mb-1">
                    <span className="font-extrabold text-[#0D0F12] truncate">
                      {z.label}
                    </span>
                    <span className="font-extrabold text-[#0D0F12] whitespace-nowrap">
                      {formatMetric(z.metricVal, metric)}
                    </span>
                  </div>
                  <div className="h-2.5 w-full rounded-full bg-neutral-100 overflow-hidden">
                    <div
                      style={{ width: `${barPct}%` }}
                      className="h-full flex rounded-full overflow-hidden"
                    >
                      {z.routed > 0 && (
                        <div
                          style={{ width: `${routedRatio}%` }}
                          className="h-full bg-emerald-500"
                        />
                      )}
                      {z.pending > 0 && (
                        <div
                          style={{ width: `${100 - routedRatio}%` }}
                          className="h-full bg-[#C00A14]"
                        />
                      )}
                    </div>
                  </div>
                  <div className="flex items-center justify-between text-[10px] text-neutral-500 font-semibold mt-1">
                    <span>
                      {z.orders} ped · {z.cajas.toLocaleString('es-VE')} cj ·{' '}
                      {Math.round(z.kg).toLocaleString('es-VE')} kg
                    </span>
                    <span className={z.pending === 0 ? 'text-emerald-700 font-bold' : 'text-[#C00A14] font-bold'}>
                      {z.routed}/{z.orders} enrutados
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Card D: Top Vendedores por Volumen (4 cols) */}
        <div className="lg:col-span-4 bg-white rounded-2xl border border-neutral-200 p-4 sm:p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <div className="flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-wider text-neutral-500">
                <Users className="w-3.5 h-3.5 text-[#C00A14]" />
                Top Vendedores ({vendorStats.list.length})
              </div>
              <div className="text-[11px] text-neutral-500">
                Volumen facturado y % ya asignado a ruta
              </div>
            </div>
            <Package className="w-4 h-4 text-neutral-400" />
          </div>

          <div className="space-y-2.5 max-h-[290px] overflow-y-auto pr-1">
            {vendorStats.list.map((v, idx) => {
              const barPct = Math.max(8, Math.round((v.metricVal / vendorStats.maxMetric) * 100));
              const routedPct = v.orders > 0 ? Math.round((v.routed / v.orders) * 100) : 0;
              const isSelected = selectedVendors.includes(v.vendor);
              return (
                <button
                  key={v.vendor}
                  type="button"
                  onClick={() => onToggleVendor(v.vendor)}
                  className={`w-full text-left p-2 rounded-xl border transition cursor-pointer ${
                    isSelected
                      ? 'border-[#C00A14] bg-red-50/40'
                      : 'border-transparent hover:bg-neutral-50 hover:border-neutral-200'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 text-xs mb-1">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="w-4 h-4 rounded-md bg-[#0D0F12] text-white text-[9px] font-extrabold flex items-center justify-center shrink-0">
                        {idx + 1}
                      </span>
                      <span className="font-bold text-[#0D0F12] truncate">{v.vendor}</span>
                    </div>
                    <span className="font-extrabold text-[#0D0F12] whitespace-nowrap">
                      {formatMetric(v.metricVal, metric)}
                    </span>
                  </div>
                  <div className="h-2 w-full rounded-full bg-neutral-100 overflow-hidden">
                    <div
                      style={{ width: `${barPct}%` }}
                      className="h-full rounded-full bg-[#0D0F12]"
                    />
                  </div>
                  <div className="flex items-center justify-between text-[10px] text-neutral-500 font-semibold mt-1">
                    <span>
                      {v.orders} ped · {v.cajas.toLocaleString('es-VE')} cj ·{' '}
                      {Math.round(v.kg).toLocaleString('es-VE')} kg
                    </span>
                    <span className={routedPct === 100 ? 'text-emerald-700 font-bold' : ''}>
                      {routedPct}% ruta
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Card E: Cadena Térmica + Cobertura GPS (4 cols stacked donuts) */}
        <div className="lg:col-span-4 flex flex-col gap-4">
          <div className="bg-white rounded-2xl border border-neutral-200 p-4 space-y-3 flex-1">
            <div className="flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-wider text-neutral-500">
              <Snowflake className="w-3.5 h-3.5 text-sky-600" />
              Perfil Térmico de Carga
            </div>
            <SvgDonutChart
              segments={thermalSegments}
              centerValue={String(rows.length)}
              centerLabel="Pedidos"
              activeKeys={selectedThermals}
              onSelectSegment={onToggleThermal}
            />
          </div>

          <div className="bg-white rounded-2xl border border-neutral-200 p-4 space-y-3 flex-1">
            <div className="flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-wider text-neutral-500">
              <MapPin className="w-3.5 h-3.5 text-emerald-600" />
              Precisión GPS de Entregas
            </div>
            <SvgDonutChart
              segments={gpsSegments}
              centerValue={`${
                rows.length > 0
                  ? Math.round(
                      (rows.filter((r) => r.simOrder.gpsSource === 'CLIENT_GPS').length /
                        rows.length) *
                        100
                    )
                  : 0
              }%`}
              centerLabel="GPS Pin"
            />
          </div>
        </div>
      </div>

      {/* ROW 3: Productos con Más Incidencias en Despacho (Frío vs Víveres / Secos) */}
      {(() => {
        const hasRealIncidents = productIncidentAnalytics.totalIncidents > 0;
        const effectiveMode =
          productViewMode === 'INCIDENCIAS' && !hasRealIncidents ? 'EXPOSICION' : productViewMode;
        const rawList =
          effectiveMode === 'INCIDENCIAS'
            ? productIncidentAnalytics.incidentsAll
            : productIncidentAnalytics.exposureAll;
        const filteredList = rawList
          .filter((item) => productGroupFilter === 'ALL' || item.group === productGroupFilter)
          .slice(0, 10);
        const maxBar = Math.max(
          1,
          ...filteredList.map((i) => (effectiveMode === 'INCIDENCIAS' ? i.incidents : i.cajas))
        );
        const frioVal =
          effectiveMode === 'INCIDENCIAS'
            ? productIncidentAnalytics.frioIncidents
            : productIncidentAnalytics.frioExposureCajas;
        const vivVal =
          effectiveMode === 'INCIDENCIAS'
            ? productIncidentAnalytics.viveresIncidents
            : productIncidentAnalytics.viveresExposureCajas;
        const splitTotal = Math.max(1, frioVal + vivVal);
        const frioPct = Math.round((frioVal / splitTotal) * 100);
        const vivPct = 100 - frioPct;

        return (
          <div className="bg-white rounded-2xl border border-neutral-200 p-4 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <div className="flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-wider text-neutral-500">
                  <AlertTriangle className="w-3.5 h-3.5 text-[#C00A14]" />
                  Productos con Más Incidencias en Despacho (Frío vs Víveres)
                </div>
                <p className="text-xs text-neutral-500 mt-0.5">
                  {hasRealIncidents
                    ? `Cruce ligero de incidencias en ruta y observaciones de facturación (${productIncidentAnalytics.totalIncidents} incidencias por producto).`
                    : '0 incidencias registradas aún en el período · Mostrando productos de mayor volumen y exposición en despacho (Frío vs Víveres).'}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {hasRealIncidents && (
                  <div className="flex items-center gap-1 bg-neutral-100 p-1 rounded-xl">
                    <button
                      type="button"
                      onClick={() => setProductViewMode('INCIDENCIAS')}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-extrabold cursor-pointer ${
                        effectiveMode === 'INCIDENCIAS'
                          ? 'bg-[#C00A14] text-white'
                          : 'text-neutral-600 hover:text-[#0D0F12]'
                      }`}
                    >
                      Incidencias ({productIncidentAnalytics.totalIncidents})
                    </button>
                    <button
                      type="button"
                      onClick={() => setProductViewMode('EXPOSICION')}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-extrabold cursor-pointer ${
                        effectiveMode === 'EXPOSICION'
                          ? 'bg-[#0D0F12] text-white'
                          : 'text-neutral-600 hover:text-[#0D0F12]'
                      }`}
                    >
                      Exposición (Cajas)
                    </button>
                  </div>
                )}

                <div className="flex items-center gap-1 bg-neutral-100 p-1 rounded-xl">
                  {(
                    [
                      { id: 'ALL', label: 'Todos' },
                      { id: 'FRIO', label: '❄️ Frío' },
                      { id: 'VIVERES', label: '📦 Víveres' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setProductGroupFilter(opt.id)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-extrabold transition cursor-pointer ${
                        productGroupFilter === opt.id
                          ? opt.id === 'FRIO'
                            ? 'bg-sky-600 text-white'
                            : opt.id === 'VIVERES'
                            ? 'bg-amber-600 text-white'
                            : 'bg-[#0D0F12] text-white'
                          : 'text-neutral-600 hover:text-[#0D0F12]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Frío vs Víveres Split Bar */}
            <div className="rounded-xl bg-neutral-50 border border-neutral-200 p-3 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-extrabold">
                <span className="text-sky-700">
                  ❄️ Frío / Refrigerado: {frioVal.toLocaleString('es-VE')}{' '}
                  {effectiveMode === 'INCIDENCIAS' ? 'incid.' : 'cajas'} ({frioPct}%)
                </span>
                <span className="text-amber-700">
                  📦 Víveres / Secos: {vivVal.toLocaleString('es-VE')}{' '}
                  {effectiveMode === 'INCIDENCIAS' ? 'incid.' : 'cajas'} ({vivPct}%)
                </span>
              </div>
              <div className="h-3 w-full rounded-full bg-neutral-200 overflow-hidden flex">
                <div style={{ width: `${frioPct}%` }} className="h-full bg-sky-600 transition-all" />
                <div style={{ width: `${vivPct}%` }} className="h-full bg-amber-500 transition-all" />
              </div>
            </div>

            {/* Top 10 Ranked Products */}
            {filteredList.length === 0 ? (
              <div className="py-6 text-center text-xs text-neutral-500">
                No hay productos en la categoría seleccionada para este rango de fechas.
              </div>
            ) : (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-2.5">
                {filteredList.map((item, idx) => {
                  const val = effectiveMode === 'INCIDENCIAS' ? item.incidents : item.cajas;
                  const pct = Math.max(8, Math.round((val / maxBar) * 100));
                  const isFrio = item.group === 'FRIO';
                  return (
                    <div
                      key={item.key}
                      className="rounded-xl border border-neutral-200 bg-neutral-50/50 p-3 space-y-1.5"
                    >
                      <div className="flex items-start justify-between gap-2 text-xs">
                        <div className="flex items-start gap-2 min-w-0">
                          <span className="w-5 h-5 rounded-md bg-[#0D0F12] text-white text-[10px] font-extrabold flex items-center justify-center shrink-0 mt-0.5">
                            {idx + 1}
                          </span>
                          <div className="min-w-0">
                            <div className="font-extrabold text-[#0D0F12] truncate">
                              {item.descripcion}
                            </div>
                            <div className="flex flex-wrap items-center gap-1.5 mt-0.5 text-[10px]">
                              <span
                                className={`px-1.5 py-0.2 rounded-full font-extrabold border ${
                                  isFrio
                                    ? 'bg-sky-50 text-sky-800 border-sky-200'
                                    : 'bg-amber-50 text-amber-800 border-amber-200'
                                }`}
                              >
                                {isFrio ? '❄️ FRÍO' : '📦 VÍVERES'}
                              </span>
                              {item.sku && (
                                <span className="font-mono font-bold text-neutral-500">
                                  SKU {item.sku}
                                </span>
                              )}
                              <span className="text-neutral-500 font-semibold truncate">
                                {item.categoria}
                              </span>
                            </div>
                          </div>
                        </div>

                        <div className="text-right shrink-0">
                          <div
                            className={`text-sm font-extrabold ${
                              effectiveMode === 'INCIDENCIAS' ? 'text-[#C00A14]' : 'text-[#0D0F12]'
                            }`}
                          >
                            {effectiveMode === 'INCIDENCIAS'
                              ? `${item.incidents} inc.`
                              : `${item.cajas.toLocaleString('es-VE')} cj`}
                          </div>
                          <div className="text-[10px] text-neutral-500 font-semibold">
                            {effectiveMode === 'INCIDENCIAS'
                              ? `${item.cajas} cj · ${Math.round(item.kg)} kg`
                              : `${Math.round(item.kg).toLocaleString('es-VE')} kg · ${item.ordersCount} ped.`}
                          </div>
                        </div>
                      </div>

                      <div className="h-2 w-full rounded-full bg-neutral-200 overflow-hidden">
                        <div
                          style={{ width: `${pct}%` }}
                          className={`h-full rounded-full ${
                            effectiveMode === 'INCIDENCIAS'
                              ? 'bg-[#C00A14]'
                              : isFrio
                              ? 'bg-sky-600'
                              : 'bg-amber-500'
                          }`}
                        />
                      </div>

                      {item.topReason && effectiveMode === 'INCIDENCIAS' && (
                        <div className="text-[10px] font-bold text-[#C00A14]">
                          Motivo principal: {item.topReason}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        );
      })()}

      {/* ROW 4: Active Routes & Fleet Dispatch Traceability Strip */}
      {periodRoutes.list.length > 0 && (
        <div className="bg-white rounded-2xl border border-neutral-200 p-4 sm:p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-wider text-neutral-500">
                <Truck className="w-3.5 h-3.5 text-[#C00A14]" />
                Trazabilidad de Rutas Despachadas{' '}
                {periodRoutes.isFallbackRecent
                  ? '(Últimas rutas registradas)'
                  : `(${periodRoutes.totalInRange} en el período)`}
              </div>
              <div className="text-[11px] text-neutral-500">
                Nivel de ocupación por camión, chofer asignado y avance de entrega en calle
              </div>
            </div>
            <PieChart className="w-4 h-4 text-neutral-400" />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3">
            {periodRoutes.list.map((rt) => {
              const occ = Math.min(100, Math.max(0, Math.round(rt.ocupacion_pct || 0)));
              const statusBadge =
                rt.estado === 'ENTREGADA'
                  ? { cls: 'bg-emerald-50 text-emerald-800 border-emerald-200', icon: CheckCircle2, label: 'ENTREGADA' }
                  : rt.estado === 'EN_RUTA'
                  ? { cls: 'bg-sky-50 text-sky-800 border-sky-200', icon: Truck, label: 'EN RUTA' }
                  : { cls: 'bg-amber-50 text-amber-800 border-amber-200', icon: Clock, label: 'CONFIRMADA' };
              const StatusIcon = statusBadge.icon;

              return (
                <div
                  key={rt.id}
                  className="rounded-xl border border-neutral-200 bg-neutral-50/60 p-3 space-y-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="px-2 py-0.5 rounded-md bg-[#0D0F12] text-white text-[10px] font-extrabold">
                        {rt.codigo_sim || rt.codigo_registro}
                      </span>
                      <span className="text-[11px] font-bold text-neutral-600 truncate">
                        {rt.camion_placa || 'Sin placa'}
                      </span>
                    </div>
                    <span
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[10px] font-extrabold ${statusBadge.cls}`}
                    >
                      <StatusIcon className="w-3 h-3" />
                      {statusBadge.label}
                    </span>
                  </div>

                  <div className="text-xs font-bold text-[#0D0F12] truncate">
                    {rt.chofer || 'Sin chofer'} ·{' '}
                    <span className="text-neutral-500 font-semibold">{rt.fecha_despacho}</span>
                  </div>

                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[10px] font-bold text-neutral-600">
                      <span>
                        {rt.total_pedidos} ped · {rt.total_cajas} cj ·{' '}
                        {Math.round(rt.peso_total_kg).toLocaleString('es-VE')} kg
                      </span>
                      <span className="text-[#0D0F12]">{occ}% cap.</span>
                    </div>
                    <div className="h-2 w-full rounded-full bg-neutral-200 overflow-hidden">
                      <div
                        style={{ width: `${occ}%` }}
                        className={`h-full rounded-full ${
                          occ > 95
                            ? 'bg-[#C00A14]'
                            : occ >= 65
                            ? 'bg-emerald-500'
                            : 'bg-amber-500'
                        }`}
                      />
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
