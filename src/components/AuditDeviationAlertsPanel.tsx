import React, { useMemo, useState } from 'react';
import {
  AlertOctagon,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  MapPinOff,
  PackageX,
  Route,
  Scale,
  ShieldAlert,
  ShieldCheck,
  Snowflake,
  Wrench,
} from 'lucide-react';
import type {
  EnrInventarioRepuesto,
  EnrPedidoItemDb,
  EnrRutaNovedadDb,
} from '../types';
import type { AuditBillingOrder } from '../lib/pedidosManualesBridge';

export type DeviationSeverity = 'CRITICA' | 'ALTA' | 'MEDIA';
export type DeviationCategory =
  | 'DESPACHO_REZAGADO'
  | 'MERMA_INVENTARIO'
  | 'ANOMALIA_CAPTURA'
  | 'STOCK_FLOTA_CRITICO'
  | 'BRECHA_GPS';

export interface AuditDeviationAlert {
  id: string;
  category: DeviationCategory;
  severity: DeviationSeverity;
  title: string;
  summary: string;
  impactLabel: string;
  count: number;
  details: Array<{
    code: string;
    label: string;
    metric: string;
    subtext?: string;
  }>;
  actionLabel?: string;
  onAction?: () => void;
}

interface AuditDeviationAlertsPanelProps {
  rows: AuditBillingOrder[];
  novedades: EnrRutaNovedadDb[];
  incidentItems: EnrPedidoItemDb[];
  inventoryItems: EnrInventarioRepuesto[];
  onRoutePendingOrders?: (orders: AuditBillingOrder[]) => void;
  onFilterByOrder?: (nroPedido: string) => void;
}

const INVENTORY_INCIDENT_TYPES = new Set([
  'DEVOLUCION',
  'PRODUCTO_DANADO',
  'RECHAZO_PEDIDO',
  'CLIENTE_CERRADO',
  'FALTA_MERCANCIA',
  'MERCANCIA_INCOMPLETA',
]);

export const AuditDeviationAlertsPanel: React.FC<AuditDeviationAlertsPanelProps> = ({
  rows,
  novedades,
  incidentItems,
  inventoryItems,
  onRoutePendingOrders,
  onFilterByOrder,
}) => {
  const [severityFilter, setSeverityFilter] = useState<'ALL' | DeviationSeverity>('ALL');
  const [expandedAlertId, setExpandedAlertId] = useState<string | null>(null);

  const analysis = useMemo(() => {
    const alerts: AuditDeviationAlert[] = [];

    // 1) Desviación de Despacho: Pedidos FACTURADOS (COMPLETADO) sin enrutar
    const unroutedInvoiced = rows.filter(
      (r) => !r.alreadyRouted && r.statusRaw === 'COMPLETADO'
    );
    if (unroutedInvoiced.length > 0) {
      const coldUnrouted = unroutedInvoiced.filter(
        (r) =>
          r.simOrder.perfilTermico === 'FRIO' ||
          r.simOrder.perfilTermico === 'CONGELADO' ||
          r.simOrder.perfilTermico === 'MIXTO'
      );
      const totalKg = unroutedInvoiced.reduce((a, r) => a + r.simOrder.pesoKg, 0);
      const totalCajas = unroutedInvoiced.reduce((a, r) => a + r.simOrder.cajas, 0);
      const totalUsd = unroutedInvoiced.reduce((a, r) => a + r.simOrder.totalPedido, 0);
      const severity: DeviationSeverity =
        coldUnrouted.length >= 3 || unroutedInvoiced.length >= 15 || totalKg >= 5000
          ? 'CRITICA'
          : unroutedInvoiced.length >= 4
          ? 'ALTA'
          : 'MEDIA';

      alerts.push({
        id: 'dev-unrouted-invoiced',
        category: 'DESPACHO_REZAGADO',
        severity,
        title: 'Inventario facturado pendiente por enrutar',
        summary: `${unroutedInvoiced.length} pedido(s) completados en Facturación aún no tienen ruta asignada${
          coldUnrouted.length > 0
            ? ` (incluye ${coldUnrouted.length} de cadena de Frío/Congelado)`
            : ''
        }.`,
        impactLabel: `${totalCajas.toLocaleString()} cj · ${Math.round(totalKg).toLocaleString()} kg · $${totalUsd.toLocaleString(
          undefined,
          { maximumFractionDigits: 0 }
        )}`,
        count: unroutedInvoiced.length,
        details: [...unroutedInvoiced]
          .sort((a, b) => b.simOrder.pesoKg - a.simOrder.pesoKg)
          .slice(0, 8)
          .map((r) => ({
            code: r.simOrder.nroPedido,
            label: `${r.simOrder.cliente} (${r.simOrder.displayCity})`,
            metric: `${r.simOrder.cajas} cj · ${r.simOrder.pesoKg.toLocaleString()} kg`,
            subtext: `${r.simOrder.perfilTermico} · ${r.fecha} · $${r.simOrder.totalPedido.toLocaleString()}`,
          })),
        actionLabel: onRoutePendingOrders ? `Enrutar ${unroutedInvoiced.length} ahora` : undefined,
        onAction: onRoutePendingOrders ? () => onRoutePendingOrders(unroutedInvoiced) : undefined,
      });
    }

    // 2) Desviación de Inventario en Ruta: Devoluciones, Producto Dañado, Rechazos y Faltantes
    const inventoryIncidents = novedades.filter((n) =>
      INVENTORY_INCIDENT_TYPES.has(String(n.tipo_novedad || '').toUpperCase())
    );
    if (inventoryIncidents.length > 0) {
      const frioItems = incidentItems.filter(
        (it) => it.perfil_termico === 'FRIO' || it.perfil_termico === 'CONGELADO'
      );
      const dryItems = incidentItems.filter((it) => it.perfil_termico === 'SECO');
      const totalImpactedKg = incidentItems.reduce((a, it) => a + Number(it.peso_kg || 0), 0);
      const totalImpactedCj = incidentItems.reduce((a, it) => a + Number(it.cajas || 0), 0);

      alerts.push({
        id: 'dev-route-shrinkage',
        category: 'MERMA_INVENTARIO',
        severity:
          inventoryIncidents.length >= 5 || frioItems.length >= 3 ? 'CRITICA' : 'ALTA',
        title: 'Desviaciones de mercancía y devoluciones en ruta',
        summary: `${inventoryIncidents.length} incidencia(s) con impacto en inventario (devoluciones, rechazos o producto dañado)${
          incidentItems.length > 0
            ? ` · ${frioItems.length} líneas Frío / ${dryItems.length} Víveres`
            : ''
        }.`,
        impactLabel:
          totalImpactedCj > 0 || totalImpactedKg > 0
            ? `${totalImpactedCj} cj · ${Math.round(totalImpactedKg).toLocaleString()} kg en riesgo`
            : `${inventoryIncidents.length} reporte(s) activos`,
        count: inventoryIncidents.length,
        details: inventoryIncidents.slice(0, 8).map((n) => ({
          code: n.tipo_novedad,
          label: n.cliente || 'Cliente sin especificar',
          metric: new Date(n.created_at).toLocaleDateString('es-VE'),
          subtext: n.descripcion || 'Sin detalle adicional',
        })),
      });
    }

    // 3) Anomalías de Captura de Peso / Cajas / Sobredimensión (> 5T en 1 pedido o 0 kg)
    const captureAnomalies: Array<{
      order: AuditBillingOrder;
      reason: string;
      severity: DeviationSeverity;
    }> = [];

    for (const r of rows) {
      const o = r.simOrder;
      if (o.pesoKg <= 0 && (o.items.length > 0 || o.totalPedido > 0)) {
        captureAnomalies.push({
          order: r,
          reason: 'Peso en 0 kg (verificar conversión SKU)',
          severity: 'ALTA',
        });
        continue;
      }
      if (o.pesoKg > 5000) {
        captureAnomalies.push({
          order: r,
          reason: `Excede unidad 5T (${o.pesoKg.toLocaleString()} kg en 1 solo pedido — validar FTL/división)`,
          severity: 'ALTA',
        });
        continue;
      }
      if (o.cajas >= 5 && o.pesoKg > 0) {
        const kgPerBox = o.pesoKg / o.cajas;
        const hasBulkKgItem = o.items.some((it) =>
          /\bPOR\s*KG\b|\bX\s*KG\b|\bXKG\b/.test(it.descripcion)
        );
        if (!hasBulkKgItem && (kgPerBox < 0.4 || kgPerBox > 48)) {
          captureAnomalies.push({
            order: r,
            reason: `Ratio atípico (${kgPerBox.toFixed(2)} kg/cj en ${o.cajas} cj — revisar bulto vs unidad)`,
            severity: 'MEDIA',
          });
        }
      }
    }

    if (captureAnomalies.length > 0) {
      const hasHigh = captureAnomalies.some((a) => a.severity === 'ALTA');
      alerts.push({
        id: 'dev-capture-weight',
        category: 'ANOMALIA_CAPTURA',
        severity: hasHigh && captureAnomalies.length >= 3 ? 'ALTA' : 'MEDIA',
        title: 'Anomalías de peso, cajas o volumen atípico en facturación',
        summary: `${captureAnomalies.length} pedido(s) presentan desviación de peso/bulto o exceden 5.000 kg en un solo documento.`,
        impactLabel: `${captureAnomalies.length} doc. por auditar`,
        count: captureAnomalies.length,
        details: captureAnomalies.slice(0, 8).map((a) => ({
          code: a.order.simOrder.nroPedido,
          label: a.order.simOrder.cliente,
          metric: `${a.order.simOrder.cajas} cj · ${a.order.simOrder.pesoKg.toLocaleString()} kg`,
          subtext: a.reason,
        })),
      });
    }

    // 4) Quiebre o Stock Crítico en Almacén de Repuestos de Flota (`enr_inventario_repuestos`)
    const activeInv = inventoryItems.filter((it) => it.activo !== false);
    const outOfStock = activeInv.filter((it) => Number(it.stock_actual || 0) <= 0);
    const lowStock = activeInv.filter(
      (it) =>
        Number(it.stock_actual || 0) > 0 &&
        Number(it.stock_actual || 0) <= Number(it.stock_minimo || 0)
    );
    const criticalParts = [...outOfStock, ...lowStock];
    if (criticalParts.length > 0) {
      const estReplenishUsd = criticalParts.reduce((sum, it) => {
        const target = Math.max(Number(it.stock_minimo || 1) * 2, 2);
        const deficit = Math.max(1, target - Number(it.stock_actual || 0));
        return sum + deficit * Number(it.costo_unitario_usd || 0);
      }, 0);

      alerts.push({
        id: 'dev-fleet-stock',
        category: 'STOCK_FLOTA_CRITICO',
        severity: outOfStock.length > 0 ? 'CRITICA' : 'ALTA',
        title: 'Quiebre y stock crítico en almacén de repuestos de flota',
        summary: `${outOfStock.length} repuesto(s) agotados (0 und) y ${lowStock.length} en nivel mínimo de reposición.`,
        impactLabel:
          estReplenishUsd > 0
            ? `Reposición est. $${Math.round(estReplenishUsd).toLocaleString()} USD`
            : `${criticalParts.length} SKU(s) críticos`,
        count: criticalParts.length,
        details: criticalParts.slice(0, 8).map((it) => ({
          code: it.codigo,
          label: `${it.nombre} (${it.categoria})`,
          metric: `Stock: ${it.stock_actual} / mín. ${it.stock_minimo} ${it.unidad_medida}`,
          subtext:
            it.stock_actual <= 0
              ? `AGOTADO · Ubicación: ${it.ubicacion_almacen || 'Almacén Flota'}`
              : `Bajo mínimo · Proveedor: ${it.proveedor_habitual || 'Sin proveedor'}`,
        })),
      });
    }

    // 5) Brechas de Cobertura GPS en Pedidos Activos
    const missingGpsOrders = rows.filter((r) => r.simOrder.gpsSource !== 'CLIENT_GPS');
    const missingGpsPct = rows.length > 0 ? Math.round((missingGpsOrders.length / rows.length) * 100) : 0;
    if (rows.length >= 5 && missingGpsPct >= 12) {
      alerts.push({
        id: 'dev-gps-gap',
        category: 'BRECHA_GPS',
        severity: missingGpsPct >= 30 ? 'ALTA' : 'MEDIA',
        title: 'Cobertura GPS incompleta en clientes facturados',
        summary: `${missingGpsOrders.length} de ${rows.length} pedidos (${missingGpsPct}%) usan coordenada aproximada de ciudad o carecen de pin exacto.`,
        impactLabel: `${missingGpsPct}% sin GPS exacto`,
        count: missingGpsOrders.length,
        details: missingGpsOrders.slice(0, 8).map((r) => ({
          code: r.simOrder.nroPedido,
          label: `${r.simOrder.cliente}`,
          metric: r.simOrder.displayCity,
          subtext:
            r.simOrder.gpsSource === 'CITY_FALLBACK'
              ? 'Coordenada aproximada por ciudad (validar 1 vez con App Chofer)'
              : 'Sin coordenadas registradas',
        })),
      });
    }

    // Sort alerts: CRITICA -> ALTA -> MEDIA
    const rank: Record<DeviationSeverity, number> = { CRITICA: 0, ALTA: 1, MEDIA: 2 };
    alerts.sort((a, b) => rank[a.severity] - rank[b.severity]);

    const criticalCount = alerts.filter((a) => a.severity === 'CRITICA').length;
    const highCount = alerts.filter((a) => a.severity === 'ALTA').length;
    const mediumCount = alerts.filter((a) => a.severity === 'MEDIA').length;

    // Integrity score (0..100%) penalizing active real deviations transparently
    const penalty = criticalCount * 18 + highCount * 9 + mediumCount * 4;
    const integrityScore = Math.max(15, Math.min(100, 100 - penalty));

    return {
      alerts,
      criticalCount,
      highCount,
      mediumCount,
      integrityScore,
    };
  }, [incidentItems, inventoryItems, novedades, onRoutePendingOrders, rows]);

  const visibleAlerts = useMemo(
    () =>
      severityFilter === 'ALL'
        ? analysis.alerts
        : analysis.alerts.filter((a) => a.severity === severityFilter),
    [analysis.alerts, severityFilter]
  );

  const categoryIcon = (cat: DeviationCategory) => {
    switch (cat) {
      case 'DESPACHO_REZAGADO':
        return <Snowflake className="w-4 h-4 shrink-0" />;
      case 'MERMA_INVENTARIO':
        return <PackageX className="w-4 h-4 shrink-0" />;
      case 'ANOMALIA_CAPTURA':
        return <Scale className="w-4 h-4 shrink-0" />;
      case 'STOCK_FLOTA_CRITICO':
        return <Wrench className="w-4 h-4 shrink-0" />;
      case 'BRECHA_GPS':
        return <MapPinOff className="w-4 h-4 shrink-0" />;
    }
  };

  const severityStyle = (sev: DeviationSeverity) => {
    if (sev === 'CRITICA') {
      return {
        card: 'border-red-300 bg-red-50/70',
        badge: 'bg-[#C00A14] text-white',
        icon: 'text-[#C00A14]',
        label: 'CRÍTICA',
      };
    }
    if (sev === 'ALTA') {
      return {
        card: 'border-amber-300 bg-amber-50/70',
        badge: 'bg-amber-600 text-white',
        icon: 'text-amber-700',
        label: 'ALTA',
      };
    }
    return {
      card: 'border-sky-200 bg-sky-50/60',
      badge: 'bg-sky-700 text-white',
      icon: 'text-sky-700',
      label: 'MEDIA',
    };
  };

  return (
    <div className="bg-white rounded-2xl border border-neutral-200 shadow-sm overflow-hidden">
      {/* Header Bar */}
      <div className="px-4 py-3 bg-[#0D0F12] text-white flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          {analysis.criticalCount > 0 ? (
            <ShieldAlert className="w-5 h-5 text-[#E53935] shrink-0" />
          ) : (
            <ShieldCheck className="w-5 h-5 text-emerald-400 shrink-0" />
          )}
          <div>
            <h3 className="text-sm font-extrabold tracking-tight flex items-center gap-2">
              Control Automático de Desviaciones de Inventario y Despacho
              <span
                className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold ${
                  analysis.integrityScore >= 85
                    ? 'bg-emerald-500/20 text-emerald-300'
                    : analysis.integrityScore >= 60
                    ? 'bg-amber-500/25 text-amber-200'
                    : 'bg-red-500/30 text-red-200'
                }`}
              >
                Integridad {analysis.integrityScore}%
              </span>
            </h3>
            <p className="text-[11px] text-neutral-400">
              Cruce automático entre Facturación, Rutas Despachadas, Merma/Devoluciones y Almacén de
              Flota
            </p>
          </div>
        </div>

        {/* Severity filter pills */}
        <div className="flex items-center gap-1.5 text-[11px] font-bold">
          <button
            type="button"
            onClick={() => setSeverityFilter('ALL')}
            className={`px-2.5 py-1 rounded-full cursor-pointer transition ${
              severityFilter === 'ALL'
                ? 'bg-white text-[#0D0F12]'
                : 'bg-white/10 text-neutral-300 hover:bg-white/20'
            }`}
          >
            Todas ({analysis.alerts.length})
          </button>
          {analysis.criticalCount > 0 && (
            <button
              type="button"
              onClick={() => setSeverityFilter('CRITICA')}
              className={`px-2.5 py-1 rounded-full cursor-pointer transition ${
                severityFilter === 'CRITICA'
                  ? 'bg-[#C00A14] text-white'
                  : 'bg-red-500/20 text-red-200 hover:bg-red-500/35'
              }`}
            >
              Críticas ({analysis.criticalCount})
            </button>
          )}
          {analysis.highCount > 0 && (
            <button
              type="button"
              onClick={() => setSeverityFilter('ALTA')}
              className={`px-2.5 py-1 rounded-full cursor-pointer transition ${
                severityFilter === 'ALTA'
                  ? 'bg-amber-500 text-white'
                  : 'bg-amber-500/20 text-amber-200 hover:bg-amber-500/35'
              }`}
            >
              Altas ({analysis.highCount})
            </button>
          )}
          {analysis.mediumCount > 0 && (
            <button
              type="button"
              onClick={() => setSeverityFilter('MEDIA')}
              className={`px-2.5 py-1 rounded-full cursor-pointer transition ${
                severityFilter === 'MEDIA'
                  ? 'bg-sky-500 text-white'
                  : 'bg-sky-500/20 text-sky-200 hover:bg-sky-500/35'
              }`}
            >
              Medias ({analysis.mediumCount})
            </button>
          )}
        </div>
      </div>

      {/* Body */}
      <div className="p-4">
        {visibleAlerts.length === 0 ? (
          <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 px-4 py-3 flex items-center gap-3 text-emerald-900">
            <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
            <div className="text-xs">
              <div className="font-extrabold">
                Sin desviaciones detectadas en este filtro ({rows.length} pedidos y{' '}
                {inventoryItems.length} ítems de almacén auditados)
              </div>
              <div className="text-emerald-700 mt-0.5">
                Facturación, inventario de repuestos y cobertura de despacho están alineados.
              </div>
            </div>
          </div>
        ) : (
          <div className="space-y-2.5">
            {visibleAlerts.map((al) => {
              const st = severityStyle(al.severity);
              const isOpen = expandedAlertId === al.id;
              return (
                <div
                  key={al.id}
                  className={`rounded-xl border transition overflow-hidden ${st.card}`}
                >
                  <div className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2.5">
                    <div className="flex items-start gap-2.5 min-w-0 flex-1">
                      <div className={`mt-0.5 ${st.icon}`}>{categoryIcon(al.category)}</div>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className={`px-2 py-0.5 rounded-full text-[9px] font-extrabold tracking-wider ${st.badge}`}
                          >
                            {st.label}
                          </span>
                          <span className="text-xs font-extrabold text-[#0D0F12]">{al.title}</span>
                          <span className="px-2 py-0.5 rounded-md bg-white/80 border border-neutral-200 text-[10px] font-extrabold text-neutral-700">
                            {al.impactLabel}
                          </span>
                        </div>
                        <p className="text-[11px] text-neutral-700 mt-0.5 leading-snug">
                          {al.summary}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {al.actionLabel && al.onAction && (
                        <button
                          type="button"
                          onClick={al.onAction}
                          className="px-2.5 py-1.5 rounded-lg bg-[#C00A14] hover:bg-[#9B070F] text-white text-[11px] font-extrabold inline-flex items-center gap-1 cursor-pointer shadow-xs"
                        >
                          <Route className="w-3.5 h-3.5" />
                          {al.actionLabel}
                        </button>
                      )}
                      {al.details.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setExpandedAlertId(isOpen ? null : al.id)}
                          className="px-2.5 py-1.5 rounded-lg bg-white hover:bg-neutral-100 border border-neutral-300 text-[11px] font-bold text-[#0D0F12] inline-flex items-center gap-1 cursor-pointer"
                        >
                          {isOpen ? 'Ocultar' : `Detalle (${al.count})`}
                          {isOpen ? (
                            <ChevronUp className="w-3.5 h-3.5" />
                          ) : (
                            <ChevronDown className="w-3.5 h-3.5" />
                          )}
                        </button>
                      )}
                    </div>
                  </div>

                  {isOpen && al.details.length > 0 && (
                    <div className="bg-white border-t border-neutral-200/80 px-3.5 py-2.5">
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                        {al.details.map((d, idx) => (
                          <div
                            key={`${al.id}-${d.code}-${idx}`}
                            className="rounded-lg border border-neutral-200 bg-neutral-50/70 px-2.5 py-2 flex items-start justify-between gap-2 text-[11px]"
                          >
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5">
                                {onFilterByOrder &&
                                (al.category === 'DESPACHO_REZAGADO' ||
                                  al.category === 'ANOMALIA_CAPTURA' ||
                                  al.category === 'BRECHA_GPS') ? (
                                  <button
                                    type="button"
                                    onClick={() => onFilterByOrder(d.code)}
                                    className="font-mono font-extrabold text-[#C00A14] hover:underline cursor-pointer"
                                    title="Buscar pedido en la tabla inferior"
                                  >
                                    {d.code}
                                  </button>
                                ) : (
                                  <span className="font-mono font-extrabold text-[#0D0F12]">
                                    {d.code}
                                  </span>
                                )}
                                <span className="font-bold text-[#0D0F12] truncate">{d.label}</span>
                              </div>
                              {d.subtext && (
                                <div className="text-[10px] text-neutral-500 mt-0.5 leading-snug">
                                  {d.subtext}
                                </div>
                              )}
                            </div>
                            <span className="font-extrabold text-[#0D0F12] whitespace-nowrap shrink-0 text-[10px] px-1.5 py-0.5 rounded bg-white border border-neutral-200">
                              {d.metric}
                            </span>
                          </div>
                        ))}
                      </div>
                      {al.count > al.details.length && (
                        <div className="mt-2 text-[10px] font-bold text-neutral-500 flex items-center gap-1">
                          {al.severity === 'CRITICA' ? (
                            <AlertOctagon className="w-3 h-3 text-[#C00A14]" />
                          ) : (
                            <AlertTriangle className="w-3 h-3 text-amber-600" />
                          )}
                          Mostrando los {al.details.length} casos prioritarios de {al.count}{' '}
                          detectados.
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
