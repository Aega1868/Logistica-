import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  FileCheck2,
  RefreshCw,
  Route,
  MapPin,
  Search,
  Calendar,
  CheckCircle2,
  Clock,
  FileSpreadsheet,
  AlertCircle,
  X,
  GitCompare,
  Truck,
  Table2,
} from 'lucide-react';
import type {
  EnrCamion,
  EnrChofer,
  EnrFlotaCaucho,
  EnrFlotaGasoil,
  EnrFlotaRepuesto,
  EnrInventarioRepuesto,
  EnrPedidoDb,
  EnrPedidoItemDb,
  EnrRutaDb,
  EnrRutaNovedadDb,
  LoadedBatch,
  SimOrder,
} from '../types';
import type { CatalogIndex } from '../lib/parser';
import {
  fetchPedidosManualesAuditoria,
  isPedidosManualesConfigured,
  type AuditBillingOrder,
  type AuditStatusScope,
} from '../lib/pedidosManualesBridge';
import { exportPedidosOnlyAI } from '../lib/exporter';
import { FleetAuditAnalyticsPanel } from './FleetAuditAnalyticsPanel';
import {
  AuditTraceabilityCharts,
  buildOrderTraceMap,
} from './AuditTraceabilityCharts';
import { AuditDeviationAlertsPanel } from './AuditDeviationAlertsPanel';
import {
  ActiveFilterChips,
  MultiSelectDropdown,
  type FilterChipItem,
} from './MultiSelectDropdown';

interface AuditoriaFacturacionTabProps {
  catalogIndex: CatalogIndex;
  fleet: EnrCamion[];
  drivers: EnrChofer[];
  historyRoutes: EnrRutaDb[];
  novedades: EnrRutaNovedadDb[];
  fuelLogs: EnrFlotaGasoil[];
  tireLogs: EnrFlotaCaucho[];
  partLogs: EnrFlotaRepuesto[];
  inventoryItems?: EnrInventarioRepuesto[];
  onFetchDispatchedOrderNumbers: () => Promise<Set<string>>;
  onFetchAllHistoryOrders: () => Promise<EnrPedidoDb[]>;
  onFetchIncidentOrderItems: (pedidoIds: number[]) => Promise<EnrPedidoItemDb[]>;
  onSendToSimulator: (batch: LoadedBatch) => void;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}

function todayIso(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function daysAgoIso(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() - days);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

const THERMAL_STYLE: Record<string, string> = {
  FRIO: 'bg-sky-50 text-sky-800 border-sky-200',
  CONGELADO: 'bg-indigo-50 text-indigo-800 border-indigo-200',
  MIXTO: 'bg-purple-50 text-purple-800 border-purple-200',
  SECO: 'bg-amber-50 text-amber-800 border-amber-200',
};

export const AuditoriaFacturacionTab: React.FC<AuditoriaFacturacionTabProps> = ({
  catalogIndex,
  fleet,
  drivers,
  historyRoutes,
  novedades,
  fuelLogs,
  tireLogs,
  partLogs,
  inventoryItems = [],
  onFetchDispatchedOrderNumbers,
  onFetchAllHistoryOrders,
  onFetchIncidentOrderItems,
  onSendToSimulator,
  onNotify,
}) => {
  const [auditSubTab, setAuditSubTab] = useState<'FACTURACION' | 'FLOTA_PREVENTIVO'>('FACTURACION');
  const configured = isPedidosManualesConfigured();
  const [dateFrom, setDateFrom] = useState<string>(todayIso);
  const [dateTo, setDateTo] = useState<string>(todayIso);
  const [statusScope, setStatusScope] = useState<AuditStatusScope>('APROBADOS');
  const [search, setSearch] = useState('');
  const [selectedSucursales, setSelectedSucursales] = useState<string[]>([]);
  const [selectedVendors, setSelectedVendors] = useState<string[]>([]);
  const [selectedZones, setSelectedZones] = useState<string[]>([]);
  const [selectedThermals, setSelectedThermals] = useState<string[]>([]);
  const [selectedRouted, setSelectedRouted] = useState<string[]>([]);
  const [autoRefresh, setAutoRefresh] = useState(false);

  const [rows, setRows] = useState<AuditBillingOrder[]>([]);
  const [historyOrders, setHistoryOrders] = useState<EnrPedidoDb[]>([]);
  const [incidentItems, setIncidentItems] = useState<EnrPedidoItemDb[]>([]);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastSync, setLastSync] = useState<string | null>(null);
  const [tablePage, setTablePage] = useState(1);
  const TABLE_PAGE_SIZE = 50;

  const loadBillingReport = useCallback(async () => {
    if (!configured) return;
    setLoading(true);
    setError(null);
    try {
      const [dispatchedSet, histOrds] = await Promise.all([
        onFetchDispatchedOrderNumbers(),
        onFetchAllHistoryOrders().catch(() => [] as EnrPedidoDb[]),
      ]);
      setHistoryOrders(histOrds);
      const fetched = await fetchPedidosManualesAuditoria({
        dateFrom,
        dateTo,
        statusScope,
        catalog: catalogIndex,
        dispatchedOrderNumbers: dispatchedSet,
      });
      setRows(fetched);
      // Pre-select all pending (not yet dispatched) orders automatically
      setSelectedIds(
        new Set(fetched.filter((r) => !r.alreadyRouted).map((r) => r.simOrder.nroPedido))
      );
      setLastSync(new Date().toLocaleTimeString('es-VE'));
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Error consultando Pedidos Manuales.';
      setError(msg);
      onNotify(msg, 'error');
    } finally {
      setLoading(false);
    }
  }, [
    catalogIndex,
    configured,
    dateFrom,
    dateTo,
    onFetchAllHistoryOrders,
    onFetchDispatchedOrderNumbers,
    onNotify,
    statusScope,
  ]);

  const traceMap = useMemo(
    () => buildOrderTraceMap(historyOrders, historyRoutes),
    [historyOrders, historyRoutes]
  );

  const toggleFilterItem = useCallback(
    (setter: React.Dispatch<React.SetStateAction<string[]>>, value: string) => {
      setter((prev) => (prev.includes(value) ? prev.filter((x) => x !== value) : [...prev, value]));
    },
    []
  );

  useEffect(() => {
    void loadBillingReport();
  }, [loadBillingReport]);

  // Lightweight fetch: ONLY load enr_pedido_items for orders that actually had an incident
  useEffect(() => {
    const ids = Array.from(
      new Set(
        novedades
          .map((n) => n.pedido_id)
          .filter((id): id is number => typeof id === 'number' && id > 0)
      )
    );
    if (ids.length === 0) {
      setIncidentItems([]);
      return;
    }
    let active = true;
    void onFetchIncidentOrderItems(ids)
      .then((items) => {
        if (active) setIncidentItems(items);
      })
      .catch(() => {
        if (active) setIncidentItems([]);
      });
    return () => {
      active = false;
    };
  }, [novedades, onFetchIncidentOrderItems]);

  useEffect(() => {
    if (!autoRefresh) return;
    const timer = setInterval(() => {
      void loadBillingReport();
    }, 5 * 60 * 1000);
    return () => clearInterval(timer);
  }, [autoRefresh, loadBillingReport]);

  const sucursales = useMemo(() => {
    const m = new Map<string, number>();
    rows.forEach((r) => {
      if (r.sucursal) m.set(r.sucursal, (m.get(r.sucursal) || 0) + 1);
    });
    return Array.from(m.entries())
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([value, count]) => ({ value, label: value, count }));
  }, [rows]);

  const vendorOptions = useMemo(() => {
    const m = new Map<string, number>();
    rows.forEach((r) => {
      const v = (r.simOrder.vendedor || 'SIN VENDEDOR').trim();
      m.set(v, (m.get(v) || 0) + 1);
    });
    return Array.from(m.entries())
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([value, count]) => ({ value, label: value, count }));
  }, [rows]);

  const zoneOptions = useMemo(() => {
    const m = new Map<string, { label: string; count: number }>();
    rows.forEach((r) => {
      const z = r.simOrder.zonaCodigo || 'Z-99';
      const prev = m.get(z);
      m.set(z, { label: r.simOrder.zonaAuto || z, count: (prev?.count || 0) + 1 });
    });
    return Array.from(m.entries())
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([value, meta]) => ({ value, label: meta.label, count: meta.count }));
  }, [rows]);

  const filtered = useMemo(() => {
    const q = search.trim().toUpperCase();
    return rows.filter((r) => {
      if (selectedSucursales.length > 0 && !selectedSucursales.includes(r.sucursal)) return false;
      if (
        selectedVendors.length > 0 &&
        !selectedVendors.includes((r.simOrder.vendedor || 'SIN VENDEDOR').trim())
      ) {
        return false;
      }
      if (selectedZones.length > 0 && !selectedZones.includes(r.simOrder.zonaCodigo || 'Z-99')) {
        return false;
      }
      if (selectedThermals.length > 0 && !selectedThermals.includes(r.simOrder.perfilTermico)) {
        return false;
      }
      if (selectedRouted.length > 0) {
        const key = r.alreadyRouted ? 'ENRUTADO' : 'PENDIENTE';
        if (!selectedRouted.includes(key)) return false;
      }
      if (
        q &&
        !(
          r.simOrder.nroPedido.toUpperCase().includes(q) ||
          r.simOrder.cliente.toUpperCase().includes(q) ||
          r.simOrder.vendedor.toUpperCase().includes(q) ||
          r.simOrder.displayCity.toUpperCase().includes(q) ||
          r.simOrder.zonaCodigo.toUpperCase().includes(q)
        )
      ) {
        return false;
      }
      return true;
    });
  }, [
    rows,
    search,
    selectedSucursales,
    selectedVendors,
    selectedZones,
    selectedThermals,
    selectedRouted,
  ]);

  const auditFilterChips = useMemo<FilterChipItem[]>(() => {
    const chips: FilterChipItem[] = [];
    if (search.trim()) {
      chips.push({
        key: 'aq',
        group: 'Buscar',
        label: search.trim(),
        onRemove: () => setSearch(''),
      });
    }
    selectedSucursales.forEach((s) =>
      chips.push({
        key: `as-${s}`,
        group: 'Sucursal',
        label: s,
        onRemove: () => setSelectedSucursales((p) => p.filter((x) => x !== s)),
      })
    );
    selectedVendors.forEach((v) =>
      chips.push({
        key: `av-${v}`,
        group: 'Vendedor',
        label: v,
        onRemove: () => setSelectedVendors((p) => p.filter((x) => x !== v)),
      })
    );
    selectedZones.forEach((z) =>
      chips.push({
        key: `az-${z}`,
        group: 'Zona',
        label: z,
        onRemove: () => setSelectedZones((p) => p.filter((x) => x !== z)),
      })
    );
    selectedThermals.forEach((t) =>
      chips.push({
        key: `at-${t}`,
        group: 'Térmico',
        label: t,
        onRemove: () => setSelectedThermals((p) => p.filter((x) => x !== t)),
      })
    );
    selectedRouted.forEach((e) =>
      chips.push({
        key: `ar-${e}`,
        group: 'Estado',
        label: e === 'ENRUTADO' ? 'Ya Enrutado' : 'Listo para Ruta',
        onRemove: () => setSelectedRouted((p) => p.filter((x) => x !== e)),
      })
    );
    return chips;
  }, [
    search,
    selectedSucursales,
    selectedVendors,
    selectedZones,
    selectedThermals,
    selectedRouted,
  ]);

  const stats = useMemo(() => {
    const pendingCount = filtered.filter((r) => !r.alreadyRouted).length;
    const routedCount = filtered.filter((r) => r.alreadyRouted).length;
    const totalKg = filtered.reduce((a, b) => a + b.simOrder.pesoKg, 0);
    const totalBoxes = filtered.reduce((a, b) => a + b.simOrder.cajas, 0);
    const totalUsd = filtered.reduce((a, b) => a + b.simOrder.totalPedido, 0);
    const gpsExact = filtered.filter((r) => r.simOrder.gpsSource === 'CLIENT_GPS').length;
    return {
      total: filtered.length,
      pendingCount,
      routedCount,
      totalKg,
      totalBoxes,
      totalUsd,
      gpsPct: filtered.length > 0 ? Math.round((gpsExact / filtered.length) * 100) : 0,
    };
  }, [filtered]);

  const selectedOrders = useMemo<SimOrder[]>(
    () =>
      filtered
        .filter((r) => selectedIds.has(r.simOrder.nroPedido))
        .map((r) => r.simOrder),
    [filtered, selectedIds]
  );

  const totalTablePages = Math.max(1, Math.ceil(filtered.length / TABLE_PAGE_SIZE));
  const safeTablePage = Math.min(tablePage, totalTablePages);
  const paginatedRows = useMemo(() => {
    const start = (safeTablePage - 1) * TABLE_PAGE_SIZE;
    return filtered.slice(start, start + TABLE_PAGE_SIZE);
  }, [filtered, safeTablePage]);

  useEffect(() => {
    setTablePage(1);
  }, [
    dateFrom,
    dateTo,
    statusScope,
    search,
    selectedSucursales,
    selectedVendors,
    selectedZones,
    selectedThermals,
    selectedRouted,
  ]);

  const toggleOne = (nro: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(nro)) next.delete(nro);
      else next.add(nro);
      return next;
    });
  };

  const handleRouteSelected = () => {
    if (selectedOrders.length === 0) {
      onNotify('Selecciona al menos un pedido facturado para trazar la ruta.', 'error');
      return;
    }
    const labelRange = !dateFrom && !dateTo ? 'Por Facturar (Acumulado)' : dateFrom === dateTo ? dateFrom : `${dateFrom} a ${dateTo}`;
    const batch: LoadedBatch = {
      id: `pm-audit-${Date.now()}`,
      fileName: `Auditoría Facturación PM (${labelRange})`,
      mode: 'PEDIDOS_MANUALES',
      orderCount: selectedOrders.length,
      totalKg: +selectedOrders.reduce((a, b) => a + b.pesoKg, 0).toFixed(2),
      warnings: [],
      orders: selectedOrders,
    };
    onSendToSimulator(batch);
  };

  return (
    <div className="space-y-4">
      {/* Sub-tab Switcher inside Auditoría: Facturación PM | Comparativa Choferes & Preventivo */}
      <div className="bg-white rounded-2xl border border-neutral-200 p-2 flex flex-wrap items-center justify-between gap-2 shadow-xs">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setAuditSubTab('FACTURACION')}
            className={`px-4 py-2 rounded-xl text-xs sm:text-sm font-extrabold flex items-center gap-2 transition cursor-pointer ${
              auditSubTab === 'FACTURACION'
                ? 'bg-[#0D0F12] text-white shadow-sm'
                : 'text-neutral-600 hover:bg-neutral-100'
            }`}
          >
            <FileCheck2
              className={`w-4 h-4 ${auditSubTab === 'FACTURACION' ? 'text-[#E53935]' : ''}`}
            />
            Facturación Pedidos Manuales
          </button>

          <button
            type="button"
            onClick={() => setAuditSubTab('FLOTA_PREVENTIVO')}
            className={`px-4 py-2 rounded-xl text-xs sm:text-sm font-extrabold flex items-center gap-2 transition cursor-pointer ${
              auditSubTab === 'FLOTA_PREVENTIVO'
                ? 'bg-[#0D0F12] text-white shadow-sm'
                : 'text-neutral-600 hover:bg-neutral-100'
            }`}
          >
            <GitCompare
              className={`w-4 h-4 ${auditSubTab === 'FLOTA_PREVENTIVO' ? 'text-[#E53935]' : ''}`}
            />
            Comparativa Choferes & Preventivo
            <span
              className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold ${
                auditSubTab === 'FLOTA_PREVENTIVO'
                  ? 'bg-[#C00A14] text-white'
                  : 'bg-neutral-200 text-neutral-700'
              }`}
            >
              {fuelLogs.length + partLogs.length}
            </span>
          </button>
        </div>

        <div className="text-[11px] text-neutral-500 font-semibold px-2 hidden lg:block">
          {auditSubTab === 'FLOTA_PREVENTIVO'
            ? 'Auditoría de discrepancias de combustible entre choferes y cambios preventivos anti-varadas'
            : 'Cruce en vivo de pedidos facturados en Pedidos Manuales vs rutas despachadas'}
        </div>
      </div>

      {auditSubTab === 'FLOTA_PREVENTIVO' ? (
        <FleetAuditAnalyticsPanel
          fleet={fleet}
          drivers={drivers}
          historyRoutes={historyRoutes}
          fuelLogs={fuelLogs}
          tireLogs={tireLogs}
          partLogs={partLogs}
          onNotify={onNotify}
        />
      ) : !configured ? (
        <div className="bg-white rounded-2xl border border-red-200 p-8 text-center space-y-2">
          <AlertCircle className="w-8 h-8 text-[#C00A14] mx-auto" />
          <h3 className="font-extrabold text-[#0D0F12]">Enlace a Pedidos Manuales no configurado</h3>
          <p className="text-xs text-neutral-600 max-w-md mx-auto">
            Configura <code>VITE_PEDIDOS_MANUALES_URL</code> y{' '}
            <code>VITE_PEDIDOS_MANUALES_ANON_KEY</code> en <code>.env.local</code> y reinicia el
            servidor para consultar el Reporte de Facturación en tiempo real.
          </p>
        </div>
      ) : (
        <>
          {/* Header Banner */}
      <div className="bg-[#0D0F12] text-white rounded-2xl p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4 border-l-4 border-[#C00A14]">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <FileCheck2 className="w-5 h-5 text-[#E53935]" />
            <h2 className="text-base sm:text-lg font-extrabold tracking-tight">
              Enlace Directo: Pedidos Manuales → Auditoría (Reporte de Facturación)
            </h2>
            <span className="px-2 py-0.5 rounded-full bg-emerald-500/20 border border-emerald-400/40 text-emerald-200 text-[10px] font-bold">
              SOLO LECTURA · EN VIVO
            </span>
          </div>
          <p className="text-xs text-neutral-300">
            Consulta los pedidos facturados al cierre del día, calcula kilos exactos por catálogo
            Codizulca, cruza GPS con tus 2,430 clientes y traza las rutas automáticamente.
            {lastSync ? ` Última sincronización: ${lastSync}.` : ''}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white/10 text-xs font-semibold cursor-pointer select-none">
            <input
              type="checkbox"
              checked={autoRefresh}
              onChange={(e) => setAutoRefresh(e.target.checked)}
              className="accent-[#C00A14]"
            />
            Auto-sync (5 min)
          </label>
          <button
            type="button"
            disabled={loading}
            onClick={() => void loadBillingReport()}
            className="px-3.5 py-2 rounded-xl bg-white/15 hover:bg-white/25 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Sincronizar Ahora
          </button>
          <button
            type="button"
            disabled={selectedOrders.length === 0}
            onClick={handleRouteSelected}
            className="px-4 py-2 rounded-xl bg-[#C00A14] hover:bg-[#9B070F] disabled:opacity-50 text-white text-xs font-extrabold flex items-center gap-1.5 shadow-md shadow-[#C00A14]/30 cursor-pointer"
          >
            <Route className="w-4 h-4" />
            Trazar Rutas y Mapa ({selectedOrders.length})
          </button>
        </div>
      </div>

      {/* Filters */}
      <div className="bg-white rounded-2xl border border-neutral-200 p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-bold uppercase text-neutral-500 flex items-center gap-1 mr-1">
              <Calendar className="w-3.5 h-3.5 text-[#C00A14]" /> Período rápido:
            </span>
                        <button
              type="button"
              onClick={() => {
                setDateFrom('');
                setDateTo('');
                setStatusScope('PENDIENTE_FACTURACION');
              }}
              className={`px-2.5 py-1 rounded-lg text-xs font-bold transition cursor-pointer ${
                dateFrom === '' && dateTo === '' && statusScope === 'PENDIENTE_FACTURACION'
                  ? 'bg-[#C00A14] text-white shadow-xs'
                  : 'bg-amber-50 text-amber-800 border border-amber-200 hover:bg-amber-100'
              }`}
            >
              Todos Por Facturar (Acum.)
            </button>
{[
              { label: `Hoy (${todayIso()})`, from: todayIso(), to: todayIso() },
              { label: 'Ayer', from: daysAgoIso(1), to: daysAgoIso(1) },
              { label: 'Últimos 3 días', from: daysAgoIso(2), to: todayIso() },
              { label: 'Últimos 7 días', from: daysAgoIso(6), to: todayIso() },
              { label: 'Últimos 15 días', from: daysAgoIso(14), to: todayIso() },
            ].map((preset) => {
              const isActive = dateFrom === preset.from && dateTo === preset.to;
              return (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => {
                    setDateFrom(preset.from);
                    setDateTo(preset.to);
                  }}
                  className={`px-2.5 py-1 rounded-lg text-xs font-bold transition cursor-pointer ${
                    isActive
                      ? 'bg-[#C00A14] text-white shadow-xs'
                      : 'bg-neutral-100 text-neutral-700 hover:bg-neutral-200'
                  }`}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={filtered.length === 0}
              onClick={() => exportPedidosOnlyAI(filtered.map((r) => r.simOrder))}
              className="px-2.5 py-1 rounded-lg border border-neutral-300 hover:border-[#0D0F12] text-xs font-bold text-neutral-700 inline-flex items-center gap-1 cursor-pointer"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-700" />
              Excel A–I
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
          <div>
            <label className="block text-[10px] font-bold uppercase text-neutral-500 mb-1">
              Fecha Desde
            </label>
            <input
              type="date"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
              className="w-full px-3 py-1.5 rounded-xl border border-neutral-300 text-xs font-semibold"
            />
          </div>
          <div>
            <label className="block text-[10px] font-bold uppercase text-neutral-500 mb-1">
              Fecha Hasta
            </label>
            <input
              type="date"
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
              className="w-full px-3 py-1.5 rounded-xl border border-neutral-300 text-xs font-semibold"
            />
          </div>
          <div>
            <label className="block text-[10px] font-bold uppercase text-neutral-500 mb-1">
              Estatus Auditoría
            </label>
            <select
              value={statusScope}
              onChange={(e) => setStatusScope(e.target.value as AuditStatusScope)}
              className="w-full px-2.5 py-1.5 rounded-xl border border-neutral-300 bg-white text-xs font-bold"
            >
              <option value="APROBADOS">Solo Aprobados CxC (Por Facturar + Facturados)</option>
              <option value="PENDIENTE_FACTURACION">Solo Pendiente por Facturar (Aprobados CxC)</option>
              <option value="COMPLETADO">Solo Facturados (Cierre Diario)</option>              
              <option value="TODOS_VALIDOS">Incluir Pendiente CxC (Sin Aprobar)</option>
            </select>
          </div>
          <div>
            <label className="block text-[10px] font-bold uppercase text-neutral-500 mb-1">
              Búsqueda Inteligente
            </label>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Pedido, cliente, vendedor, ciudad..."
                className="w-full pl-8 pr-7 py-1.5 rounded-xl border border-neutral-300 text-xs focus:outline-none focus:border-[#C00A14]"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-neutral-400 hover:text-neutral-700 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Multi-Select Filter Row */}
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <MultiSelectDropdown
            label="Sucursal"
            placeholder="Sucursales (Multi)"
            selected={selectedSucursales}
            onChange={setSelectedSucursales}
            options={sucursales}
          />
          <MultiSelectDropdown
            label="Vendedores"
            placeholder="Vendedores (Multi)"
            selected={selectedVendors}
            onChange={setSelectedVendors}
            options={vendorOptions}
          />
          <MultiSelectDropdown
            label="Zonas"
            placeholder="Zonas (Multi)"
            selected={selectedZones}
            onChange={setSelectedZones}
            options={zoneOptions}
          />
          <MultiSelectDropdown
            label="Térmico"
            placeholder="Térmico (Multi)"
            selected={selectedThermals}
            onChange={setSelectedThermals}
            options={[
              {
                value: 'FRIO',
                label: 'FRIO',
                count: rows.filter((r) => r.simOrder.perfilTermico === 'FRIO').length,
                dotColor: 'bg-sky-500',
              },
              {
                value: 'SECO',
                label: 'SECO',
                count: rows.filter((r) => r.simOrder.perfilTermico === 'SECO').length,
                dotColor: 'bg-amber-500',
              },
              {
                value: 'MIXTO',
                label: 'MIXTO',
                count: rows.filter((r) => r.simOrder.perfilTermico === 'MIXTO').length,
                dotColor: 'bg-purple-500',
              },
              {
                value: 'CONGELADO',
                label: 'CONGELADO',
                count: rows.filter((r) => r.simOrder.perfilTermico === 'CONGELADO').length,
                dotColor: 'bg-indigo-500',
              },
            ]}
          />
          <MultiSelectDropdown
            label="Enrutamiento"
            placeholder="Estado Ruta (Multi)"
            align="right"
            selected={selectedRouted}
            onChange={setSelectedRouted}
            options={[
              {
                value: 'PENDIENTE',
                label: 'Listo para Ruta',
                count: rows.filter((r) => !r.alreadyRouted).length,
                dotColor: 'bg-[#C00A14]',
              },
              {
                value: 'ENRUTADO',
                label: 'Ya Enrutado',
                count: rows.filter((r) => r.alreadyRouted).length,
                dotColor: 'bg-emerald-500',
              },
            ]}
          />
        </div>

        <ActiveFilterChips
          chips={auditFilterChips}
          onClearAll={() => {
            setSearch('');
            setSelectedSucursales([]);
            setSelectedVendors([]);
            setSelectedZones([]);
            setSelectedThermals([]);
            setSelectedRouted([]);
          }}
        />
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        <div className="bg-white rounded-2xl border border-neutral-200 p-3.5">
          <div className="text-[10px] font-bold uppercase text-neutral-500">Pedidos Período</div>
          <div className="text-2xl font-extrabold text-[#0D0F12] mt-0.5">{stats.total}</div>
          <div className="text-[11px] text-neutral-500">
            Prom. {stats.total > 0 ? Math.round(stats.totalBoxes / stats.total) : 0} cj/ped
          </div>
        </div>
        <div className="bg-white rounded-2xl border border-red-200 p-3.5">
          <div className="text-[10px] font-bold uppercase text-[#C00A14]">Por Enrutar</div>
          <div className="text-2xl font-extrabold text-[#C00A14] mt-0.5">{stats.pendingCount}</div>
          <div className="text-[11px] text-neutral-500">
            {stats.total > 0 ? Math.round((stats.pendingCount / stats.total) * 100) : 0}% pendiente
          </div>
        </div>
        <div className="bg-white rounded-2xl border border-emerald-200 p-3.5">
          <div className="text-[10px] font-bold uppercase text-emerald-700">Ya Enrutados</div>
          <div className="text-2xl font-extrabold text-emerald-700 mt-0.5">{stats.routedCount}</div>
          <div className="mt-1 h-1.5 w-full rounded-full bg-emerald-100 overflow-hidden">
            <div
              style={{
                width: `${stats.total > 0 ? Math.round((stats.routedCount / stats.total) * 100) : 0}%`,
              }}
              className="h-full bg-emerald-600 rounded-full"
            />
          </div>
        </div>
        <div className="bg-white rounded-2xl border border-neutral-200 p-3.5">
          <div className="text-[10px] font-bold uppercase text-neutral-500">Peso y Cajas</div>
          <div className="text-2xl font-extrabold text-[#0D0F12] mt-0.5">
            {(stats.totalKg / 1000).toFixed(2)} T
          </div>
          <div className="text-[11px] text-neutral-500">
            {Math.round(stats.totalKg).toLocaleString()} kg · {stats.totalBoxes.toLocaleString()} cj
          </div>
        </div>
        <div className="bg-white rounded-2xl border border-emerald-200 p-3.5">
          <div className="text-[10px] font-bold uppercase text-emerald-700">GPS Exacto</div>
          <div className="text-2xl font-extrabold text-emerald-700 mt-0.5">{stats.gpsPct}%</div>
          <div className="text-[11px] text-neutral-500">Cruce cartera 2,430</div>
        </div>
        <div className="bg-[#0D0F12] text-white rounded-2xl p-3.5">
          <div className="text-[10px] font-bold uppercase text-neutral-400">Facturado ($)</div>
          <div className="text-xl font-extrabold text-white mt-0.5">
            ${stats.totalUsd.toLocaleString('en-US', { maximumFractionDigits: 0 })}
          </div>
          <div className="text-[11px] text-neutral-400">
            Prom. $
            {stats.total > 0
              ? Math.round(stats.totalUsd / stats.total).toLocaleString('en-US')
              : 0}
            /ped
          </div>
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-bold text-red-800">
          {error}
        </div>
      )}

      {/* Automated Inventory & Dispatch Deviation Alerts Engine */}
      <AuditDeviationAlertsPanel
        rows={filtered}
        novedades={novedades}
        incidentItems={incidentItems}
        inventoryItems={inventoryItems}
        onRoutePendingOrders={(pendingRows) => {
          const ordersToRoute: SimOrder[] = pendingRows.map((r) => ({ ...r.simOrder }));
          if (ordersToRoute.length === 0) return;
          const totalKg = +ordersToRoute.reduce((a, o) => a + o.pesoKg, 0).toFixed(2);
          onSendToSimulator({
            id: `pm-rezago-${Date.now()}`,
            fileName: `Rezago Facturado (${dateFrom} → ${dateTo})`,
            mode: 'PEDIDOS_MANUALES',
            orderCount: ordersToRoute.length,
            totalKg,
            warnings: [],
            orders: ordersToRoute,
          });
        }}
        onFilterByOrder={(nro) => {
          setSearch(nro);
          setTablePage(1);
        }}
      />

      {/* Graphical Metrics & End-to-End Dispatch Traceability Dashboard */}
      <AuditTraceabilityCharts
        rows={filtered}
        traceMap={traceMap}
        historyRoutes={historyRoutes}
        novedades={novedades}
        incidentItems={incidentItems}
        dateFrom={dateFrom}
        dateTo={dateTo}
        selectedZones={selectedZones}
        selectedVendors={selectedVendors}
        selectedThermals={selectedThermals}
        selectedRouted={selectedRouted}
        onToggleZone={(z) => toggleFilterItem(setSelectedZones, z)}
        onToggleVendor={(v) => toggleFilterItem(setSelectedVendors, v)}
        onToggleThermal={(t) => toggleFilterItem(setSelectedThermals, t)}
        onToggleRouted={(r) => toggleFilterItem(setSelectedRouted, r)}
      />

      {/* BOTTOM SECTION: Detailed Orders Table */}
      <div className="bg-white rounded-2xl border border-neutral-200 shadow-sm overflow-hidden">
        <div className="px-4 py-3 border-b border-neutral-200 bg-neutral-50 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Table2 className="w-4 h-4 text-[#C00A14]" />
            <h3 className="text-xs sm:text-sm font-extrabold text-[#0D0F12]">
              Cuadro Desglosado de Pedidos y Trazabilidad ({filtered.length})
            </h3>
            <span className="text-[11px] font-bold text-neutral-500 hidden sm:inline">
              · {selectedOrders.length} seleccionados para enrutar
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() =>
                setSelectedIds(
                  new Set(filtered.filter((r) => !r.alreadyRouted).map((r) => r.simOrder.nroPedido))
                )
              }
              className="text-xs font-bold text-[#C00A14] hover:underline cursor-pointer"
            >
              Seleccionar pendientes ({stats.pendingCount})
            </button>
            <span className="text-neutral-300">|</span>
            <button
              type="button"
              onClick={() =>
                setSelectedIds(new Set(filtered.map((r) => r.simOrder.nroPedido)))
              }
              className="text-xs font-bold text-neutral-700 hover:underline cursor-pointer"
            >
              Todos ({filtered.length})
            </button>
            <span className="text-neutral-300">|</span>
            <button
              type="button"
              onClick={() => setSelectedIds(new Set())}
              className="text-xs font-bold text-neutral-500 hover:underline cursor-pointer"
            >
              Ninguno
            </button>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-[#0D0F12] text-white text-[11px] uppercase">
              <tr>
                <th className="px-3 py-3 w-8">Sel</th>
                <th className="px-3 py-3">Pedido</th>
                <th className="px-3 py-3">Fecha</th>
                <th className="px-3 py-3">Vendedor</th>
                <th className="px-3 py-3">Cliente (GPS)</th>
                <th className="px-3 py-3">Zona Auto</th>
                <th className="px-3 py-3 text-right">Cajas</th>
                <th className="px-3 py-3 text-right">Peso (Kg)</th>
                <th className="px-3 py-3">Perfil</th>
                <th className="px-3 py-3 text-right">Monto ($)</th>
                <th className="px-3 py-3">Trazabilidad / Ruta</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-200">
              {paginatedRows.map((row) => {
                const o = row.simOrder;
                const checked = selectedIds.has(o.nroPedido);
                const traced = traceMap.get(o.nroPedido);
                return (
                  <tr
                    key={row.pmId}
                    onClick={() => toggleOne(o.nroPedido)}
                    className={`cursor-pointer transition ${
                      checked ? 'bg-red-50/40 hover:bg-red-50/70' : 'hover:bg-neutral-50'
                    }`}
                  >
                    <td className="px-3 py-2.5" onClick={(e) => e.stopPropagation()}>
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleOne(o.nroPedido)}
                        className="w-4 h-4 accent-[#C00A14] cursor-pointer"
                      />
                    </td>
                    <td className="px-3 py-2.5 font-mono font-extrabold text-[#0D0F12] whitespace-nowrap">
                      {o.nroPedido}
                    </td>
                    <td className="px-3 py-2.5 text-neutral-600 whitespace-nowrap">{row.fecha}</td>
                    <td className="px-3 py-2.5 text-neutral-700 whitespace-nowrap">{o.vendedor}</td>
                    <td className="px-3 py-2.5">
                      <div className="font-bold text-[#0D0F12] flex items-center gap-1.5">
                        <span>{o.cliente}</span>
                        {o.gpsSource === 'CLIENT_GPS' ? (
                          <span
                            title="GPS exacto en cartera Codizulca"
                            className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded-full bg-emerald-50 text-emerald-700 text-[10px] font-bold"
                          >
                            <MapPin className="w-2.5 h-2.5" /> GPS
                          </span>
                        ) : (
                          <span className="px-1.5 py-0.2 rounded-full bg-amber-50 text-amber-700 text-[10px] font-bold">
                            Ciudad
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-neutral-500">
                        Cód: {o.codCliente || '-'} · {o.displayCity} · {o.items.length} SKUs
                      </div>
                    </td>
                    <td className="px-3 py-2.5 font-semibold text-neutral-800 whitespace-nowrap">
                      {o.zonaAuto}
                    </td>
                    <td className="px-3 py-2.5 text-right font-semibold">{o.cajas}</td>
                    <td className="px-3 py-2.5 text-right font-extrabold text-[#0D0F12] whitespace-nowrap">
                      {o.pesoKg.toLocaleString()} kg
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      <span
                        className={`px-2 py-0.5 rounded-full border text-[10px] font-bold ${
                          THERMAL_STYLE[o.perfilTermico] || ''
                        }`}
                      >
                        {o.perfilTermico}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 text-right font-bold text-emerald-700 whitespace-nowrap">
                      ${o.totalPedido.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      {traced?.stage === 'ENTREGADO' ? (
                        <div className="space-y-0.5">
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200 text-[10px] font-bold">
                            <CheckCircle2 className="w-3 h-3" />
                            Entregado · {traced.rutaLabel}
                          </span>
                          {traced.placa && (
                            <div className="text-[10px] text-neutral-500 font-semibold">
                              {traced.placa} · {traced.chofer}
                            </div>
                          )}
                        </div>
                      ) : traced?.stage === 'EN_RUTA' ? (
                        <div className="space-y-0.5">
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-sky-50 text-sky-800 border border-sky-200 text-[10px] font-bold">
                            <Truck className="w-3 h-3" />
                            En Ruta · {traced.rutaLabel}
                          </span>
                          {traced.placa && (
                            <div className="text-[10px] text-neutral-500 font-semibold">
                              {traced.placa} · {traced.chofer}
                            </div>
                          )}
                        </div>
                      ) : traced?.stage === 'CONFIRMADA' || row.alreadyRouted ? (
                        <div className="space-y-0.5">
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200 text-[10px] font-bold">
                            <CheckCircle2 className="w-3 h-3" />
                            Confirmada{traced?.rutaLabel ? ` · ${traced.rutaLabel}` : ''}
                          </span>
                          {traced?.placa && (
                            <div className="text-[10px] text-neutral-500 font-semibold">
                              {traced.placa} · {traced.chofer}
                            </div>
                          )}
                        </div>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-red-50 text-[#C00A14] border border-red-200 text-[10px] font-bold">
                          <Clock className="w-3 h-3" />
                          Listo para Ruta
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
              {!loading && filtered.length === 0 && (
                <tr>
                  <td colSpan={11} className="px-4 py-12 text-center text-neutral-500">
                    No hay pedidos con estatus <b>{statusScope}</b> para el rango {dateFrom} al{' '}
                    {dateTo}. Prueba ampliar el rango de fechas o presionar <b>Ayer</b>.
                  </td>
                </tr>
              )}
              {loading && (
                <tr>
                  <td colSpan={11} className="px-4 py-12 text-center text-neutral-500">
                    Consultando Reporte de Facturación en Pedidos Manuales y cruzando GPS...
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {/* Clean Table Pagination (keeps 7-day / 15-day ranges ultra-fast with zero DOM freeze) */}
        {filtered.length > TABLE_PAGE_SIZE && (
          <div className="px-4 py-3 border-t border-neutral-200 bg-neutral-50 flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="text-neutral-600 font-semibold">
              Mostrando {(safeTablePage - 1) * TABLE_PAGE_SIZE + 1}–
              {Math.min(safeTablePage * TABLE_PAGE_SIZE, filtered.length)} de{' '}
              <b>{filtered.length}</b> pedidos (las gráficas y totales superiores incluyen el 100%)
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={safeTablePage <= 1}
                onClick={() => setTablePage((p) => Math.max(1, p - 1))}
                className="px-3 py-1.5 rounded-lg border border-neutral-300 bg-white hover:bg-neutral-100 disabled:opacity-40 font-bold text-[#0D0F12] cursor-pointer"
              >
                Anterior
              </button>
              <span className="px-2.5 py-1 font-extrabold text-[#0D0F12]">
                Pág. {safeTablePage} / {totalTablePages}
              </span>
              <button
                type="button"
                disabled={safeTablePage >= totalTablePages}
                onClick={() => setTablePage((p) => Math.min(totalTablePages, p + 1))}
                className="px-3 py-1.5 rounded-lg border border-neutral-300 bg-white hover:bg-neutral-100 disabled:opacity-40 font-bold text-[#0D0F12] cursor-pointer"
              >
                Siguiente
              </button>
            </div>
          </div>
        )}
      </div>
        </>
      )}
    </div>
  );
};
