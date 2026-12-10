import React, { useMemo, useState } from 'react';
import {
  History,
  Search,
  Download,
  Eye,
  Trash2,
  X,
  RefreshCw,
  Smartphone,
  CheckCircle2,
  Clock,
  AlertTriangle,
  TrendingUp,
  Fuel,
  Calculator,
  Camera,
  MapPin,
  ExternalLink,
  Wrench,
  Utensils,
  Ticket,
  ShieldCheck,
  SlidersHorizontal,
  RotateCcw,
  CircleDot,
  Save,
  BookmarkCheck,
  Printer,
} from 'lucide-react';
import type {
  EnrCamion,
  EnrFlotaCaucho,
  EnrFlotaGasoil,
  EnrPedidoDb,
  EnrPedidoItemDb,
  EnrRutaDb,
  EnrRutaNovedadDb,
  EnrTrayectoEstimado,
  EnrZona,
  NovedadTipo,
  RouteStatus,
  UserRole,
} from '../types';
import { exportHistoryExcel } from '../lib/exporter';
import { openS4usHistoryRouteReport } from '../lib/s4usReportGenerator';
import {
  buildCorridorHistorySummary,
  estimateTripExpenseBreakdown,
} from '../lib/fleetTelemetryEngine';
import { CorridorCityPicker } from './CorridorCityPicker';
import {
  ActiveFilterChips,
  MultiSelectDropdown,
  type FilterChipItem,
} from './MultiSelectDropdown';

interface HistoryTabProps {
  routes: EnrRutaDb[];
  novedades: EnrRutaNovedadDb[];
  zones: EnrZona[];
  fleet: EnrCamion[];
  fuelLogs: EnrFlotaGasoil[];
  tireLogs?: EnrFlotaCaucho[];
  tripEstimates?: EnrTrayectoEstimado[];
  onAddTripEstimate?: (
    payload: Omit<EnrTrayectoEstimado, 'id' | 'created_at' | 'creado_por'>
  ) => Promise<EnrTrayectoEstimado>;
  onDeleteTripEstimate?: (id: number) => Promise<void>;
  userRole: UserRole;
  onUpdateStatus: (rutaId: number, status: RouteStatus) => Promise<void>;
  onDeleteRoute: (rutaId: number) => Promise<void>;
  onFetchDetail: (rutaId: number) => Promise<{
    orders: EnrPedidoDb[];
    items: EnrPedidoItemDb[];
    novedades: EnrRutaNovedadDb[];
  }>;
  onFetchAllOrders: () => Promise<EnrPedidoDb[]>;
  onFetchItemsByOrderIds?: (pedidoIds: number[]) => Promise<EnrPedidoItemDb[]>;
  onRefresh: () => Promise<void>;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}

const NOVEDAD_LABELS_MAP: Record<NovedadTipo, string> = {
  CLIENTE_CERRADO: 'Cliente Cerrado',
  DEVOLUCION_PARCIAL: 'Devolución Parcial',
  DEVOLUCION_TOTAL: 'Devolución Total',
  DIRECCION_ERRADA: 'Dirección Errada',
  ESPERA_PROLONGADA: 'Espera Prolongada',
  FALLA_MECANICA: 'Falla Mecánica',
  TRAFICO_VIA: 'Tráfico / Vía',
  OTRA: 'Otra Novedad',
};

const STATUS_STYLE: Record<RouteStatus, string> = {
  CONFIRMADA: 'bg-sky-50 text-sky-800 border-sky-200',
  EN_RUTA: 'bg-amber-50 text-amber-800 border-amber-200',
  ENTREGADA: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  ANULADA: 'bg-red-50 text-red-800 border-red-200',
};

export const HistoryTab: React.FC<HistoryTabProps> = ({
  routes,
  novedades,
  zones,
  fleet,
  fuelLogs,
  tireLogs = [],
  tripEstimates = [],
  onAddTripEstimate,
  onDeleteTripEstimate,
  userRole,
  onUpdateStatus,
  onDeleteRoute,
  onFetchDetail,
  onFetchAllOrders,
  onFetchItemsByOrderIds,
  onRefresh,
  onNotify,
}) => {
  const canUpdate = userRole === 'MASTER' || userRole === 'COORDINADOR_RUTAS';
  const isMaster = userRole === 'MASTER';

  const [histSubTab, setHistSubTab] = useState<'ROUTES' | 'INCIDENCIAS' | 'CORRIDOR_COSTS'>('ROUTES');
  const [incSearch, setIncSearch] = useState('');
  const [incTypeFilter, setIncTypeFilter] = useState<string>('ALL');
  const [incOnlyPhotos, setIncOnlyPhotos] = useState(false);
  const [photoLightbox, setPhotoLightbox] = useState<{
    urls: string[];
    index: number;
    caption: string;
  } | null>(null);

  const routesById = useMemo(() => {
    const m = new Map<number, EnrRutaDb>();
    routes.forEach((r) => m.set(r.id, r));
    return m;
  }, [routes]);

  const filteredNovedades = useMemo(() => {
    const q = incSearch.trim().toUpperCase();
    return novedades.filter((nov) => {
      if (incTypeFilter !== 'ALL' && nov.tipo_novedad !== incTypeFilter) return false;
      const photos = (nov.foto_urls || []).filter(Boolean);
      if (incOnlyPhotos && photos.length === 0) return false;
      if (q) {
        const rt = routesById.get(nov.ruta_id);
        const hay = [
          nov.chofer,
          nov.cliente,
          nov.tipo_novedad,
          nov.descripcion,
          rt?.codigo_sim || '',
          rt?.codigo_registro || '',
          rt?.camion_placa || '',
        ]
          .join(' ')
          .toUpperCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [novedades, incSearch, incTypeFilter, incOnlyPhotos, routesById]);

  const incStats = useMemo(() => {
    const withPhotos = novedades.filter((n) => (n.foto_urls || []).filter(Boolean).length > 0).length;
    const deliveryIssues = novedades.filter((n) =>
      ['CLIENTE_CERRADO', 'DEVOLUCION_PARCIAL', 'DEVOLUCION_TOTAL', 'DIRECCION_ERRADA'].includes(
        n.tipo_novedad
      )
    ).length;
    const offlineCount = novedades.filter((n) => n.registrado_offline).length;
    return { total: novedades.length, withPhotos, deliveryIssues, offlineCount };
  }, [novedades]);

  // Automatic Trip Expense & Feasibility Calculator (Historial -> Costos y Consumo por Trayecto)
  const [evalPlaca, setEvalPlaca] = useState<string>(() => fleet[0]?.placa || '');
  const [evalCorridor, setEvalCorridor] = useState<string>('Maracaibo ↔ Valencia (Ida y Vuelta)');
  const [evalBilledUsd, setEvalBilledUsd] = useState<string>('8500');
  const [showManualRates, setShowManualRates] = useState<boolean>(false);
  const [fuelPriceOverride, setFuelPriceOverride] = useState<string>('');
  const [viaticosOverride, setViaticosOverride] = useState<string>('');
  const [tollsOverride, setTollsOverride] = useState<string>('');
  const [evalNotes, setEvalNotes] = useState<string>('');
  const [savingEstimate, setSavingEstimate] = useState<boolean>(false);
  const [savedEstSearch, setSavedEstSearch] = useState<string>('');
  const [corridorSearch, setCorridorSearch] = useState('');

  const handleSelectCorridor = (nextCorridor: string) => {
    setEvalCorridor(nextCorridor);
    // Reset trip-specific overrides automatically whenever origin/destination changes
    setViaticosOverride('');
    setTollsOverride('');
  };

  const [search, setSearch] = useState('');
  const [selectedStatuses, setSelectedStatuses] = useState<string[]>([]);
  const [selectedZones, setSelectedZones] = useState<string[]>([]);
  const [selectedAcceptance, setSelectedAcceptance] = useState<string[]>([]);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [exporting, setExporting] = useState(false);

  const [detailRoute, setDetailRoute] = useState<EnrRutaDb | null>(null);
  const [detailOrders, setDetailOrders] = useState<EnrPedidoDb[]>([]);
  const [detailItems, setDetailItems] = useState<EnrPedidoItemDb[]>([]);
  const [detailNovedades, setDetailNovedades] = useState<EnrRutaNovedadDb[]>([]);
  const [loadingDetail, setLoadingDetail] = useState(false);

  const stats = useMemo(() => {
    const pendingAccept = routes.filter(
      (r) => r.estado === 'CONFIRMADA' && !r.aceptada_chofer
    ).length;
    const active = routes.filter((r) => r.estado === 'EN_RUTA' || r.estado === 'CONFIRMADA').length;
    const delivered = routes.filter((r) => r.estado === 'ENTREGADA').length;
    const totalKg = routes
      .filter((r) => r.estado !== 'ANULADA')
      .reduce((a, b) => a + Number(b.peso_total_kg || 0), 0);
    return { total: routes.length, pendingAccept, active, delivered, totalKg };
  }, [routes]);

  const filtered = useMemo(() => {
    const q = search.trim().toUpperCase();
    return routes.filter((r) => {
      if (selectedStatuses.length > 0 && !selectedStatuses.includes(r.estado)) return false;
      if (selectedZones.length > 0 && !selectedZones.includes(r.zona_codigo || '')) return false;
      if (selectedAcceptance.length > 0) {
        const isAccepted = Boolean(
          r.aceptada_chofer || r.estado === 'EN_RUTA' || r.estado === 'ENTREGADA'
        );
        const key = isAccepted ? 'ACEPTADA' : 'PENDIENTE';
        if (!selectedAcceptance.includes(key)) return false;
      }
      if (
        q &&
        !(
          r.codigo_registro.toUpperCase().includes(q) ||
          r.codigo_sim.toUpperCase().includes(q) ||
          (r.camion_placa || '').toUpperCase().includes(q) ||
          r.chofer.toUpperCase().includes(q) ||
          r.coordinador.toUpperCase().includes(q)
        )
      ) {
        return false;
      }
      return true;
    });
  }, [routes, search, selectedStatuses, selectedZones, selectedAcceptance]);

  const filterChips = useMemo<FilterChipItem[]>(() => {
    const chips: FilterChipItem[] = [];
    if (search.trim()) {
      chips.push({
        key: 'hq',
        group: 'Buscar',
        label: search.trim(),
        onRemove: () => setSearch(''),
      });
    }
    selectedStatuses.forEach((s) =>
      chips.push({
        key: `hs-${s}`,
        group: 'Estado',
        label: s,
        onRemove: () => setSelectedStatuses((p) => p.filter((x) => x !== s)),
      })
    );
    selectedZones.forEach((z) =>
      chips.push({
        key: `hz-${z}`,
        group: 'Zona',
        label: z,
        onRemove: () => setSelectedZones((p) => p.filter((x) => x !== z)),
      })
    );
    selectedAcceptance.forEach((a) =>
      chips.push({
        key: `ha-${a}`,
        group: 'Chofer',
        label: a === 'ACEPTADA' ? 'Aceptada' : 'Pendiente Aceptar',
        onRemove: () => setSelectedAcceptance((p) => p.filter((x) => x !== a)),
      })
    );
    return chips;
  }, [search, selectedStatuses, selectedZones, selectedAcceptance]);

  const openDetail = async (r: EnrRutaDb) => {
    setDetailRoute(r);
    setLoadingDetail(true);
    try {
      const res = await onFetchDetail(r.id);
      setDetailOrders(res.orders);
      setDetailItems(res.items);
      setDetailNovedades(res.novedades || []);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Error cargando detalle.', 'error');
    } finally {
      setLoadingDetail(false);
    }
  };

  const handleStatusChange = async (r: EnrRutaDb, next: RouteStatus) => {
    setBusyId(r.id);
    try {
      await onUpdateStatus(r.id, next);
      onNotify(
        `Ruta ${r.codigo_registro} marcada como ${next}. Estado del camión sincronizado en Flota.`
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Error al actualizar estado.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleExport = async () => {
    setExporting(true);
    try {
      const allOrders = await onFetchAllOrders();
      const routeIds = new Set(filtered.map((r) => r.id));
      const relevantOrders = allOrders.filter(
        (o) => o.ruta_id !== null && routeIds.has(o.ruta_id)
      );
      const items = onFetchItemsByOrderIds
        ? await onFetchItemsByOrderIds(relevantOrders.map((o) => o.id))
        : [];
      exportHistoryExcel(filtered, relevantOrders, items);
      onNotify(
        `Excel descargado (${filtered.length} rutas · ${relevantOrders.length} pedidos · ${items.length} productos).`
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Error al exportar historial.', 'error');
    } finally {
      setExporting(false);
    }
  };

  const corridorHistory = useMemo(
    () => buildCorridorHistorySummary(fuelLogs, fleet),
    [fuelLogs, fleet]
  );

  const filteredCorridors = useMemo(() => {
    const q = corridorSearch.trim().toUpperCase();
    if (!q) return corridorHistory;
    return corridorHistory.filter(
      (c) =>
        c.placa.toUpperCase().includes(q) ||
        c.vehiculo.toUpperCase().includes(q) ||
        c.trayecto.toUpperCase().includes(q) ||
        c.fuelType.toUpperCase().includes(q)
    );
  }, [corridorHistory, corridorSearch]);

  const feasibility = useMemo(
    () =>
      estimateTripExpenseBreakdown({
        corridorLabel: evalCorridor,
        placa: evalPlaca || fleet[0]?.placa || '',
        fleet,
        corridorHistory,
        fuelLogs,
        tireLogs,
        billedUsd: Math.max(0, Number(evalBilledUsd) || 0),
        overrides: {
          fuelPriceUsd: fuelPriceOverride.trim() !== '' ? Number(fuelPriceOverride) : null,
          viaticosUsd: viaticosOverride.trim() !== '' ? Number(viaticosOverride) : null,
          tollsUsd: tollsOverride.trim() !== '' ? Number(tollsOverride) : null,
        },
      }),
    [
      corridorHistory,
      evalBilledUsd,
      evalCorridor,
      evalPlaca,
      fleet,
      fuelLogs,
      fuelPriceOverride,
      tireLogs,
      tollsOverride,
      viaticosOverride,
    ]
  );

  const hasManualOverride =
    fuelPriceOverride.trim() !== '' ||
    viaticosOverride.trim() !== '' ||
    tollsOverride.trim() !== '';

  const filteredSavedEstimates = useMemo(() => {
    const q = savedEstSearch.trim().toUpperCase();
    if (!q) return tripEstimates;
    return tripEstimates.filter(
      (e) =>
        e.placa.toUpperCase().includes(q) ||
        e.vehiculo.toUpperCase().includes(q) ||
        e.trayecto.toUpperCase().includes(q) ||
        e.origen.toUpperCase().includes(q) ||
        e.destino.toUpperCase().includes(q) ||
        e.notas.toUpperCase().includes(q) ||
        e.creado_por.toUpperCase().includes(q)
    );
  }, [savedEstSearch, tripEstimates]);

  const savedEstimatesTotalUsd = useMemo(
    () => +filteredSavedEstimates.reduce((acc, e) => acc + Number(e.costo_total_usd || 0), 0).toFixed(2),
    [filteredSavedEstimates]
  );

  const handleSaveTripEstimate = async () => {
    if (!onAddTripEstimate || !feasibility.hasDestination) return;
    setSavingEstimate(true);
    try {
      const today = new Date().toISOString().slice(0, 10);
      await onAddTripEstimate({
        fecha: today,
        placa: feasibility.truck?.placa || evalPlaca || 'SIN PLACA',
        vehiculo: feasibility.truck?.vehiculo || 'Unidad Estándar',
        clasificacion: feasibility.truck?.clasificacion || '5TON',
        tipo_combustible: feasibility.fuelType,
        origen: feasibility.origin,
        destino: feasibility.destination,
        trayecto: evalCorridor.trim() || `${feasibility.origin} ↔ ${feasibility.destination}`,
        ida_y_vuelta: feasibility.roundTrip,
        km_total: feasibility.kmTotal,
        horas_est: feasibility.estHours,
        dias_est: feasibility.estimatedDays,
        noches_est: feasibility.overnightNights,
        litros_est: feasibility.estLiters,
        km_por_litro: feasibility.kmPerLiter,
        tarifa_combustible_usd: feasibility.fuelPriceUsd,
        costo_combustible_usd: feasibility.fuelCostUsd,
        costo_cauchos_usd: feasibility.tireCostUsd,
        costo_preventivo_usd: feasibility.maintenanceCostUsd,
        costo_viaticos_usd: feasibility.viaticosUsd,
        costo_peajes_usd: feasibility.tollsUsd,
        peajes_count: feasibility.tollBoothsCount,
        costo_imprevistos_usd: feasibility.contingencyUsd,
        costo_total_usd: feasibility.totalOpCostUsd,
        facturacion_usd: Math.max(0, Number(evalBilledUsd) || 0),
        incidencia_pct: feasibility.freightPct,
        veredicto: feasibility.verdict,
        fuente: feasibility.source,
        notas: evalNotes.trim(),
      });
      setEvalNotes('');
      onNotify(
        `Estimado guardado en el historial: ${feasibility.origin} ${
          feasibility.roundTrip ? '↔' : '→'
        } ${feasibility.destination} ($${feasibility.totalOpCostUsd.toFixed(2)} USD).`
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Error guardando el estimado.', 'error');
    } finally {
      setSavingEstimate(false);
    }
  };

  const handleLoadSavedEstimate = (est: EnrTrayectoEstimado) => {
    setEvalPlaca(est.placa);
    setEvalCorridor(est.trayecto);
    setEvalBilledUsd(String(est.facturacion_usd || 0));
    setFuelPriceOverride('');
    setViaticosOverride('');
    setTollsOverride('');
    setEvalNotes(est.notas || '');
    onNotify(`Estimado cargado en el calculador: ${est.trayecto} (${est.placa}).`);
  };

  return (
    <div className="space-y-5">
      {/* Sub-tab Switcher inside Historial: Registro de Rutas | Costos y Consumo por Trayecto */}
      <div className="bg-white rounded-2xl border border-neutral-200 p-2 flex flex-wrap items-center justify-between gap-2 shadow-xs">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setHistSubTab('ROUTES')}
            className={`px-4 py-2 rounded-xl text-xs sm:text-sm font-extrabold flex items-center gap-2 transition cursor-pointer ${
              histSubTab === 'ROUTES'
                ? 'bg-[#0D0F12] text-white shadow-sm'
                : 'text-neutral-600 hover:bg-neutral-100'
            }`}
          >
            <History
              className={`w-4 h-4 ${histSubTab === 'ROUTES' ? 'text-[#E53935]' : ''}`}
            />
            Registro de Rutas
            <span
              className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold ${
                histSubTab === 'ROUTES'
                  ? 'bg-[#C00A14] text-white'
                  : 'bg-neutral-200 text-neutral-700'
              }`}
            >
              {routes.length}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setHistSubTab('INCIDENCIAS')}
            className={`px-4 py-2 rounded-xl text-xs sm:text-sm font-extrabold flex items-center gap-2 transition cursor-pointer ${
              histSubTab === 'INCIDENCIAS'
                ? 'bg-[#0D0F12] text-white shadow-sm'
                : 'text-neutral-600 hover:bg-neutral-100'
            }`}
          >
            <AlertTriangle
              className={`w-4 h-4 ${histSubTab === 'INCIDENCIAS' ? 'text-[#E53935]' : 'text-[#C00A14]'}`}
            />
            Incidencias en Ruta
            <span
              className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold ${
                histSubTab === 'INCIDENCIAS'
                  ? 'bg-[#C00A14] text-white'
                  : novedades.length > 0
                  ? 'bg-red-100 text-[#C00A14]'
                  : 'bg-neutral-200 text-neutral-700'
              }`}
            >
              {novedades.length}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setHistSubTab('CORRIDOR_COSTS')}
            className={`px-4 py-2 rounded-xl text-xs sm:text-sm font-extrabold flex items-center gap-2 transition cursor-pointer ${
              histSubTab === 'CORRIDOR_COSTS'
                ? 'bg-[#0D0F12] text-white shadow-sm'
                : 'text-neutral-600 hover:bg-neutral-100'
            }`}
          >
            <TrendingUp
              className={`w-4 h-4 ${histSubTab === 'CORRIDOR_COSTS' ? 'text-[#E53935]' : ''}`}
            />
            Costos y Consumo por Trayecto
            <span
              className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold ${
                histSubTab === 'CORRIDOR_COSTS'
                  ? 'bg-[#C00A14] text-white'
                  : 'bg-neutral-200 text-neutral-700'
              }`}
            >
              {corridorHistory.length + tripEstimates.length}
            </span>
          </button>
        </div>

        <div className="text-[11px] text-neutral-500 font-semibold px-2 hidden lg:block">
          {histSubTab === 'CORRIDOR_COSTS'
            ? 'Trazabilidad histórica de tiempo, combustible y factibilidad económica ida y vuelta por unidad'
            : histSubTab === 'INCIDENCIAS'
            ? 'Bandeja central de incidencias y evidencias fotográficas reportadas desde la App de Choferes'
            : 'Historial completo de rutas despachadas, aceptación del chofer y novedades'}
        </div>
      </div>

      {histSubTab === 'CORRIDOR_COSTS' ? (
        <div className="space-y-5">
          {/* Automatic Trip Expense & Economic Feasibility Estimator */}
          <div className="bg-white rounded-2xl border border-neutral-200 shadow-sm">
            <div className="px-5 py-3.5 bg-[#0D0F12] text-white rounded-t-2xl flex flex-wrap items-center justify-between gap-2 border-b-2 border-[#C00A14]">
              <div className="flex items-center gap-2">
                <Calculator className="w-4 h-4 text-[#E53935]" />
                <div>
                  <h3 className="text-sm font-extrabold">
                    Estimador Automático de Gastos por Trayecto (Combustible, Cauchos, Viáticos y
                    Más)
                  </h3>
                  <p className="text-[11px] text-neutral-300">
                    Elige Origen y Destino (o la unidad) para calcular al instante el presupuesto
                    completo del viaje sin llenar tarifas manuales
                  </p>
                </div>
              </div>
              <span className="px-2.5 py-1 rounded-full bg-white/10 text-[10px] font-extrabold text-amber-300">
                {feasibility.source}
              </span>
            </div>

            <div className="p-5 space-y-4">
              {/* Origin <-> Destination Picker + Quick Popular Corridors */}
              <div className="p-3.5 rounded-2xl bg-neutral-50 border border-neutral-200 space-y-3">
                <CorridorCityPicker
                  label="Trayecto · Elige Origen y Destino (Occidente, Centro y Capital) para cálculo automático"
                  value={evalCorridor}
                  onChange={(formatted) => handleSelectCorridor(formatted)}
                />

                <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-neutral-200/80">
                  <span className="text-[10px] font-extrabold uppercase tracking-wider text-neutral-500 mr-1">
                    Trayectos rápidos:
                  </span>
                  {[
                    'Maracaibo ↔ San Francisco (Ida y Vuelta)',
                    'Maracaibo ↔ Cabimas (Ida y Vuelta)',
                    'Maracaibo ↔ Coro (Ida y Vuelta)',
                    'Maracaibo ↔ Barquisimeto (Ida y Vuelta)',
                    'Maracaibo ↔ Valencia (Ida y Vuelta)',
                    'Maracaibo ↔ Caracas (Ida y Vuelta)',
                    'Maracaibo ↔ San Cristóbal (Ida y Vuelta)',
                  ].map((presetLabel) => {
                    const shortLabel = presetLabel
                      .replace('Maracaibo ↔ ', '')
                      .replace(' (Ida y Vuelta)', '');
                    const isActive =
                      evalCorridor.trim().toUpperCase() === presetLabel.toUpperCase();
                    return (
                      <button
                        key={presetLabel}
                        type="button"
                        onClick={() => handleSelectCorridor(presetLabel)}
                        className={`px-2.5 py-1 rounded-full text-[11px] font-bold transition cursor-pointer border ${
                          isActive
                            ? 'bg-[#C00A14] border-[#C00A14] text-white shadow-xs'
                            : 'bg-white border-neutral-300 text-neutral-700 hover:border-[#0D0F12]'
                        }`}
                      >
                        {shortLabel}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Primary Selectors: Unit + Billed Amount + Optional Manual Overrides Toggle */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs items-end">
                <div>
                  <label className="block text-[10px] font-extrabold uppercase text-neutral-500 mb-1">
                    Unidad asignada (Placa · Clase)
                  </label>
                  <select
                    value={evalPlaca || fleet[0]?.placa || ''}
                    onChange={(e) => setEvalPlaca(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-neutral-300 bg-white font-bold text-[#0D0F12]"
                  >
                    {fleet.map((f) => (
                      <option key={f.placa} value={f.placa}>
                        {f.placa} · {f.vehiculo} ({f.clasificacion})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[10px] font-extrabold uppercase text-neutral-500 mb-1">
                    Facturación estimada del envío ($ USD)
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={evalBilledUsd}
                    onChange={(e) => setEvalBilledUsd(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-neutral-300 font-extrabold text-[#0D0F12]"
                  />
                </div>

                <div className="flex flex-wrap items-center justify-end gap-2">
                  {hasManualOverride && (
                    <button
                      type="button"
                      onClick={() => {
                        setFuelPriceOverride('');
                        setViaticosOverride('');
                        setTollsOverride('');
                      }}
                      className="px-3 py-2 rounded-xl border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900 font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      Restaurar automático
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setShowManualRates((v) => !v)}
                    className={`px-3 py-2 rounded-xl border font-bold inline-flex items-center gap-1.5 cursor-pointer transition ${
                      showManualRates
                        ? 'bg-[#0D0F12] border-[#0D0F12] text-white'
                        : 'bg-white border-neutral-300 text-neutral-700 hover:border-[#0D0F12]'
                    }`}
                  >
                    <SlidersHorizontal className="w-3.5 h-3.5" />
                    {showManualRates ? 'Ocultar ajuste fino' : 'Ajuste fino (opcional)'}
                  </button>
                </div>
              </div>

              {/* Optional Fine-Tuning Drawer (collapsed by default — automatic values apply immediately!) */}
              {showManualRates && (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-3.5 rounded-xl bg-neutral-50 border border-dashed border-neutral-300 text-xs">
                  <div>
                    <label className="block text-[10px] font-extrabold uppercase text-neutral-500 mb-1">
                      Precio Combustible ($/L · Auto: ${feasibility.fuelPriceUsd.toFixed(2)})
                    </label>
                    <input
                      type="number"
                      min={0}
                      step="0.05"
                      value={fuelPriceOverride}
                      onChange={(e) => setFuelPriceOverride(e.target.value)}
                      placeholder={`Automático: ${feasibility.fuelPriceUsd.toFixed(2)}`}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-neutral-300 bg-white font-bold"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-extrabold uppercase text-neutral-500 mb-1">
                      Viáticos manuales ($ · Auto: ${feasibility.viaticosUsd.toFixed(2)})
                    </label>
                    <input
                      type="number"
                      min={0}
                      value={viaticosOverride}
                      onChange={(e) => setViaticosOverride(e.target.value)}
                      placeholder={`Automático: ${feasibility.viaticosUsd.toFixed(2)}`}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-neutral-300 bg-white font-bold"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-extrabold uppercase text-neutral-500 mb-1">
                      Peajes manuales ($ · Auto: ${feasibility.tollsUsd.toFixed(2)})
                    </label>
                    <input
                      type="number"
                      min={0}
                      value={tollsOverride}
                      onChange={(e) => setTollsOverride(e.target.value)}
                      placeholder={`Automático: ${feasibility.tollsUsd.toFixed(2)}`}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-neutral-300 bg-white font-bold"
                    />
                  </div>
                </div>
              )}

              {!feasibility.hasDestination ? (
                <div className="rounded-2xl border border-dashed border-neutral-300 bg-neutral-50 p-6 text-center space-y-1.5">
                  <MapPin className="w-6 h-6 text-[#C00A14] mx-auto" />
                  <div className="text-sm font-extrabold text-[#0D0F12]">
                    Elige una ciudad de destino para calcular automáticamente el gasto del viaje
                  </div>
                  <p className="text-xs text-neutral-500">
                    Al seleccionar Origen y Destino se calculan al instante combustible, desgaste de
                    cauchos, mantenimiento preventivo, viáticos, peajes e imprevistos.
                  </p>
                </div>
              ) : (
                <>
                  {/* Executive Grand Total & Economic Feasibility Strip */}
                  <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
                    <div className="lg:col-span-5 rounded-2xl bg-[#0D0F12] text-white p-4 flex flex-col justify-between border-l-4 border-[#C00A14]">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[10px] font-extrabold uppercase tracking-wider text-neutral-400">
                          Gasto Total Estimado del Viaje
                        </span>
                        <span className="px-2 py-0.5 rounded-full bg-white/10 text-[10px] font-bold text-emerald-300">
                          Cálculo automático
                        </span>
                      </div>
                      <div className="flex items-baseline gap-2.5 mt-1">
                        <span className="text-3xl font-extrabold tracking-tight text-white">
                          ${feasibility.totalOpCostUsd.toLocaleString('en-US', {
                            minimumFractionDigits: 2,
                            maximumFractionDigits: 2,
                          })}
                        </span>
                        <span className="text-xs font-bold text-neutral-400">
                          USD (${feasibility.costPerKmUsd.toFixed(2)}/km)
                        </span>
                      </div>
                      <div className="text-[11px] text-neutral-300 mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                        <b className="text-white">
                          {feasibility.origin} {feasibility.roundTrip ? '↔' : '→'}{' '}
                          {feasibility.destination}
                        </b>
                        <span>·</span>
                        <span>{feasibility.kmTotal.toLocaleString()} km</span>
                        <span>·</span>
                        <span>
                          ~{feasibility.estHours} h ({feasibility.estimatedDays}{' '}
                          {feasibility.estimatedDays === 1 ? 'día' : 'días'}
                          {feasibility.overnightNights > 0
                            ? ` / ${feasibility.overnightNights} ${
                                feasibility.overnightNights === 1 ? 'noche' : 'noches'
                              }`
                            : ''}
                          )
                        </span>
                      </div>
                    </div>

                    <div className="lg:col-span-4 rounded-2xl bg-neutral-50 border border-neutral-200 p-4 flex flex-col justify-between">
                      <div className="text-[10px] font-extrabold uppercase tracking-wider text-neutral-500">
                        Composición del Presupuesto de Ruta
                      </div>
                      {(() => {
                        const tot = Math.max(0.01, feasibility.totalOpCostUsd);
                        const segs = [
                          {
                            label: 'Combustible',
                            val: feasibility.fuelCostUsd,
                            color: 'bg-[#C00A14]',
                          },
                          {
                            label: 'Viáticos',
                            val: feasibility.viaticosUsd,
                            color: 'bg-amber-500',
                          },
                          {
                            label: 'Preventivo',
                            val: feasibility.maintenanceCostUsd,
                            color: 'bg-sky-600',
                          },
                          {
                            label: 'Peajes',
                            val: feasibility.tollsUsd,
                            color: 'bg-purple-600',
                          },
                          {
                            label: 'Cauchos',
                            val: feasibility.tireCostUsd,
                            color: 'bg-[#0D0F12]',
                          },
                          {
                            label: 'Otros',
                            val: feasibility.contingencyUsd,
                            color: 'bg-neutral-400',
                          },
                        ];
                        return (
                          <div className="space-y-2 mt-2">
                            <div className="w-full h-3 rounded-full bg-neutral-200 overflow-hidden flex">
                              {segs.map((s) =>
                                s.val > 0 ? (
                                  <div
                                    key={s.label}
                                    style={{ width: `${(s.val / tot) * 100}%` }}
                                    className={`h-full ${s.color}`}
                                    title={`${s.label}: $${s.val.toFixed(2)} (${Math.round(
                                      (s.val / tot) * 100
                                    )}%)`}
                                  />
                                ) : null
                              )}
                            </div>
                            <div className="flex flex-wrap gap-x-3 gap-y-1 text-[10px] font-bold text-neutral-600">
                              {segs.map((s) => (
                                <span key={s.label} className="inline-flex items-center gap-1">
                                  <span className={`w-2 h-2 rounded-full ${s.color}`} />
                                  {s.label} {Math.round((s.val / tot) * 100)}%
                                </span>
                              ))}
                            </div>
                          </div>
                        );
                      })()}
                    </div>

                    <div
                      className={`lg:col-span-3 rounded-2xl border-2 p-4 flex flex-col justify-center ${
                        feasibility.verdict === 'FACTIBLE'
                          ? 'bg-emerald-50 border-emerald-400 text-emerald-900'
                          : feasibility.verdict === 'AJUSTADO'
                          ? 'bg-amber-50 border-amber-400 text-amber-900'
                          : 'bg-red-50 border-[#C00A14] text-[#C00A14]'
                      }`}
                    >
                      <div className="text-[10px] font-extrabold uppercase">
                        Viabilidad vs Facturación
                      </div>
                      <div className="text-base font-extrabold mt-0.5">
                        {feasibility.verdict === 'FACTIBLE'
                          ? '✓ FACTIBLE'
                          : feasibility.verdict === 'AJUSTADO'
                          ? '⚠ MARGEN AJUSTADO'
                          : '⛔ REVISAR VIABILIDAD'}
                      </div>
                      <div className="text-xs font-extrabold mt-1">
                        Incidencia del gasto: {feasibility.freightPct}%
                      </div>
                      <div className="text-[10px] font-semibold opacity-85">
                        {feasibility.verdict === 'FACTIBLE'
                          ? 'Costo operativo óptimo (≤6% de venta)'
                          : feasibility.verdict === 'AJUSTADO'
                          ? 'Sugiere consolidar carga (6%–12%)'
                          : 'Gasto supera el 12% de la facturación'}
                      </div>
                    </div>
                  </div>

                  {/* Detailed Automatic 6-Category Expense Breakdown Grid */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                    {/* 1. Combustible */}
                    <div className="rounded-xl bg-white border border-red-200 p-3.5 space-y-1 shadow-2xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[10px] font-extrabold uppercase text-[#C00A14] flex items-center gap-1">
                          <Fuel className="w-3.5 h-3.5" />
                          1. Combustible ({feasibility.fuelType})
                        </span>
                        <span className="text-[10px] font-extrabold px-1.5 py-0.5 rounded bg-red-50 text-[#C00A14]">
                          {feasibility.estLiters} L
                        </span>
                      </div>
                      <div className="text-xl font-extrabold text-[#0D0F12]">
                        ${feasibility.fuelCostUsd.toFixed(2)}
                      </div>
                      <div className="text-[11px] text-neutral-600 font-medium">
                        Rendimiento est. <b>{feasibility.kmPerLiter} km/L</b> · Tarifa $
                        {feasibility.fuelPriceUsd.toFixed(2)}/L
                      </div>
                    </div>

                    {/* 2. Gasto de Cauchos */}
                    <div className="rounded-xl bg-white border border-neutral-200 p-3.5 space-y-1 shadow-2xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[10px] font-extrabold uppercase text-neutral-700 flex items-center gap-1">
                          <CircleDot className="w-3.5 h-3.5 text-[#0D0F12]" />
                          2. Gasto de Cauchos
                        </span>
                        <span className="text-[10px] font-extrabold px-1.5 py-0.5 rounded bg-neutral-100 text-neutral-700">
                          +{feasibility.tireWearPct}% desgaste
                        </span>
                      </div>
                      <div className="text-xl font-extrabold text-[#0D0F12]">
                        ${feasibility.tireCostUsd.toFixed(2)}
                      </div>
                      <div className="text-[11px] text-neutral-600 font-medium">
                        {feasibility.tireCount} cauchos · Amortización $
                        {feasibility.tirePerKmUsd.toFixed(3)}/km
                      </div>
                    </div>

                    {/* 3. Repuestos y Mantenimiento Preventivo */}
                    <div className="rounded-xl bg-white border border-sky-200 p-3.5 space-y-1 shadow-2xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[10px] font-extrabold uppercase text-sky-800 flex items-center gap-1">
                          <Wrench className="w-3.5 h-3.5" />
                          3. Repuestos y Preventivo
                        </span>
                        <span className="text-[10px] font-extrabold px-1.5 py-0.5 rounded bg-sky-50 text-sky-800">
                          +{feasibility.serviceWearPct}% serv. 10k
                        </span>
                      </div>
                      <div className="text-xl font-extrabold text-[#0D0F12]">
                        ${feasibility.maintenanceCostUsd.toFixed(2)}
                      </div>
                      <div className="text-[11px] text-neutral-600 font-medium">
                        Aceite, filtros, frenos y cava · ${feasibility.maintPerKmUsd.toFixed(3)}/km
                      </div>
                    </div>

                    {/* 4. Viáticos Chofer */}
                    <div className="rounded-xl bg-white border border-amber-200 p-3.5 space-y-1 shadow-2xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[10px] font-extrabold uppercase text-amber-800 flex items-center gap-1">
                          <Utensils className="w-3.5 h-3.5" />
                          4. Viáticos de Ruta
                        </span>
                        <span className="text-[10px] font-extrabold px-1.5 py-0.5 rounded bg-amber-50 text-amber-900">
                          {feasibility.estimatedDays}{' '}
                          {feasibility.estimatedDays === 1 ? 'día' : 'días'}
                        </span>
                      </div>
                      <div className="text-xl font-extrabold text-[#0D0F12]">
                        ${feasibility.viaticosUsd.toFixed(2)}
                      </div>
                      <div className="text-[11px] text-neutral-600 font-medium">
                        {feasibility.viaticosDetail}
                      </div>
                    </div>

                    {/* 5. Peajes y Puente */}
                    <div className="rounded-xl bg-white border border-purple-200 p-3.5 space-y-1 shadow-2xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[10px] font-extrabold uppercase text-purple-800 flex items-center gap-1">
                          <Ticket className="w-3.5 h-3.5" />
                          5. Peajes y Puente
                        </span>
                        <span className="text-[10px] font-extrabold px-1.5 py-0.5 rounded bg-purple-50 text-purple-800">
                          {feasibility.tollBoothsCount}{' '}
                          {feasibility.tollBoothsCount === 1 ? 'peaje' : 'peajes'}
                        </span>
                      </div>
                      <div className="text-xl font-extrabold text-[#0D0F12]">
                        ${feasibility.tollsUsd.toFixed(2)}
                      </div>
                      <div className="text-[11px] text-neutral-600 font-medium">
                        {feasibility.tollsDetail}
                      </div>
                    </div>

                    {/* 6. Imprevistos / Otros Gastos */}
                    <div className="rounded-xl bg-white border border-neutral-200 p-3.5 space-y-1 shadow-2xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[10px] font-extrabold uppercase text-neutral-600 flex items-center gap-1">
                          <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
                          6. Imprevistos y Otros (5%)
                        </span>
                        <span className="text-[10px] font-extrabold px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700">
                          Reserva
                        </span>
                      </div>
                      <div className="text-xl font-extrabold text-[#0D0F12]">
                        ${feasibility.contingencyUsd.toFixed(2)}
                      </div>
                      <div className="text-[11px] text-neutral-600 font-medium">
                        Estacionamiento seguro, caleta, lavado e imprevistos menores
                      </div>
                    </div>
                  </div>

                  {/* Save Estimate into History Action Bar */}
                  {onAddTripEstimate && (
                    <div className="pt-3 border-t border-neutral-200 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2.5">
                      <div className="flex-1 min-w-0">
                        <input
                          type="text"
                          value={evalNotes}
                          onChange={(e) => setEvalNotes(e.target.value)}
                          placeholder="Referencia o nota opcional antes de guardar (ej. Cliente, despacho especial, tipo de carga...)"
                          className="w-full px-3 py-2 rounded-xl border border-neutral-300 bg-neutral-50 focus:bg-white text-xs text-[#0D0F12] focus:outline-none focus:border-[#C00A14]"
                        />
                      </div>
                      <button
                        type="button"
                        disabled={savingEstimate || !feasibility.hasDestination}
                        onClick={() => void handleSaveTripEstimate()}
                        className="px-4 py-2.5 rounded-xl bg-[#C00A14] hover:bg-[#9B070F] disabled:opacity-50 text-white text-xs font-extrabold inline-flex items-center justify-center gap-2 shadow-sm cursor-pointer transition shrink-0"
                      >
                        <Save className="w-4 h-4" />
                        {savingEstimate
                          ? 'Guardando en Historial...'
                          : `Guardar Estimado en Historial ($${feasibility.totalOpCostUsd.toFixed(2)})`}
                      </button>
                    </div>
                  )}
                </>
              )}
            </div>
          </div>

          {/* Saved Trip Estimates History Table */}
          <div className="bg-white rounded-2xl border border-neutral-200 shadow-sm overflow-hidden">
            <div className="p-4 border-b border-neutral-200 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-extrabold text-[#0D0F12] flex items-center gap-2">
                  <BookmarkCheck className="w-4 h-4 text-[#C00A14]" />
                  <span>
                    Historial de Estimados Guardados por Trayecto ({tripEstimates.length})
                  </span>
                  {filteredSavedEstimates.length > 0 && (
                    <span className="px-2 py-0.5 rounded-full bg-neutral-900 text-white text-[10px] font-extrabold">
                      Acumulado: $
                      {savedEstimatesTotalUsd.toLocaleString('en-US', {
                        minimumFractionDigits: 2,
                        maximumFractionDigits: 2,
                      })}
                    </span>
                  )}
                </h3>
                <p className="text-[11px] text-neutral-500">
                  Registro permanente de cotizaciones y presupuestos de ruta guardados con su
                  desglose completo de combustible, cauchos, preventivo, viáticos y peajes.
                </p>
              </div>
              <div className="relative min-w-[220px]">
                <Search className="w-4 h-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={savedEstSearch}
                  onChange={(e) => setSavedEstSearch(e.target.value)}
                  placeholder="Buscar estimado, ciudad, placa..."
                  className="w-full pl-9 pr-3 py-1.5 rounded-xl border border-neutral-300 text-xs focus:outline-none focus:border-[#C00A14]"
                />
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-[#0D0F12] text-white text-[11px] uppercase tracking-wider">
                  <tr>
                    <th className="px-3 py-3">Fecha / Ref.</th>
                    <th className="px-3 py-3">Unidad</th>
                    <th className="px-3 py-3">Trayecto</th>
                    <th className="px-3 py-3 text-right">Combustible</th>
                    <th className="px-3 py-3 text-right">Cauchos / Prev.</th>
                    <th className="px-3 py-3 text-right">Viáticos / Peajes</th>
                    <th className="px-3 py-3 text-right">Total Est.</th>
                    <th className="px-3 py-3">Viabilidad</th>
                    <th className="px-3 py-3 text-right">Acciones</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-200">
                  {filteredSavedEstimates.map((est) => (
                    <tr key={est.id} className="hover:bg-neutral-50">
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <div className="font-extrabold text-[#0D0F12]">{est.fecha}</div>
                        <div className="text-[10px] text-neutral-500 max-w-[160px] truncate">
                          {est.notas || est.creado_por || 'Estimado guardado'}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <div className="font-extrabold text-[#0D0F12]">{est.placa}</div>
                        <div className="text-[10px] text-neutral-500">
                          {est.vehiculo} · {est.tipo_combustible}
                        </div>
                      </td>
                      <td className="px-3 py-2.5">
                        <div className="font-bold text-[#0D0F12]">{est.trayecto}</div>
                        <div className="text-[10px] text-neutral-500">
                          {Number(est.km_total).toLocaleString()} km · ~{est.horas_est} h (
                          {est.dias_est} {est.dias_est === 1 ? 'día' : 'días'}
                          {est.noches_est > 0 ? ` / ${est.noches_est} n` : ''})
                        </div>
                      </td>
                      <td className="px-3 py-2.5 text-right whitespace-nowrap">
                        <div className="font-extrabold text-[#C00A14]">
                          ${Number(est.costo_combustible_usd).toFixed(2)}
                        </div>
                        <div className="text-[10px] text-neutral-500">
                          {est.litros_est} L · {est.km_por_litro} km/L
                        </div>
                      </td>
                      <td className="px-3 py-2.5 text-right whitespace-nowrap">
                        <div className="font-bold text-[#0D0F12]">
                          $
                          {(
                            Number(est.costo_cauchos_usd) + Number(est.costo_preventivo_usd)
                          ).toFixed(2)}
                        </div>
                        <div className="text-[10px] text-neutral-500">
                          Cauc ${Number(est.costo_cauchos_usd).toFixed(2)} · Prev $
                          {Number(est.costo_preventivo_usd).toFixed(2)}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 text-right whitespace-nowrap">
                        <div className="font-bold text-[#0D0F12]">
                          $
                          {(
                            Number(est.costo_viaticos_usd) +
                            Number(est.costo_peajes_usd) +
                            Number(est.costo_imprevistos_usd)
                          ).toFixed(2)}
                        </div>
                        <div className="text-[10px] text-neutral-500">
                          Viát ${Number(est.costo_viaticos_usd).toFixed(0)} · Peaj $
                          {Number(est.costo_peajes_usd).toFixed(0)} · Imp $
                          {Number(est.costo_imprevistos_usd).toFixed(2)}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 text-right whitespace-nowrap">
                        <div className="font-extrabold text-sm text-[#0D0F12]">
                          ${Number(est.costo_total_usd).toFixed(2)}
                        </div>
                        <div className="text-[10px] text-neutral-500">
                          Fact. ${Number(est.facturacion_usd).toLocaleString()}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <span
                          className={`px-2 py-0.5 rounded-full border text-[10px] font-extrabold ${
                            est.veredicto === 'FACTIBLE'
                              ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                              : est.veredicto === 'AJUSTADO'
                              ? 'bg-amber-50 text-amber-800 border-amber-200'
                              : 'bg-red-50 text-[#C00A14] border-red-200'
                          }`}
                        >
                          {est.veredicto === 'FACTIBLE'
                            ? 'FACTIBLE'
                            : est.veredicto === 'AJUSTADO'
                            ? 'AJUSTADO'
                            : 'REVISAR'}{' '}
                          ({est.incidencia_pct}%)
                        </span>
                      </td>
                      <td className="px-3 py-2.5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => handleLoadSavedEstimate(est)}
                            className="px-2 py-1 rounded-lg border border-neutral-300 bg-white hover:border-[#0D0F12] text-[10px] font-bold text-[#0D0F12] cursor-pointer"
                            title="Cargar este estimado en el calculador"
                          >
                            Cargar
                          </button>
                          {onDeleteTripEstimate && (canUpdate || isMaster) && (
                            <button
                              type="button"
                              onClick={async () => {
                                try {
                                  await onDeleteTripEstimate(est.id);
                                  onNotify('Estimado eliminado del historial.');
                                } catch (err) {
                                  onNotify(
                                    err instanceof Error ? err.message : 'Error eliminando estimado.',
                                    'error'
                                  );
                                }
                              }}
                              className="p-1.5 rounded-lg text-neutral-400 hover:text-[#C00A14] hover:bg-red-50 cursor-pointer"
                              title="Eliminar estimado del historial"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                  {filteredSavedEstimates.length === 0 && (
                    <tr>
                      <td colSpan={9} className="px-4 py-8 text-center text-neutral-500">
                        Aún no hay estimados guardados. Selecciona un trayecto arriba y presiona{' '}
                        <b>Guardar Estimado en Historial</b> para conservar el cálculo aquí.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Historical Consumption & Cost Table per Truck + Corridor */}
          <div className="bg-white rounded-2xl border border-neutral-200 shadow-sm overflow-hidden">
            <div className="p-4 border-b border-neutral-200 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-extrabold text-[#0D0F12] flex items-center gap-1.5">
                  <Fuel className="w-4 h-4 text-[#C00A14]" />
                  Historial Acumulado de Consumo y Costo por Unidad + Trayecto
                </h3>
                <p className="text-[11px] text-neutral-500">
                  Haz clic en cualquier fila histórica para cargarla automáticamente en el
                  estimador superior y ver su desglose completo.
                </p>
              </div>
              <div className="relative min-w-[220px]">
                <Search className="w-4 h-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={corridorSearch}
                  onChange={(e) => setCorridorSearch(e.target.value)}
                  placeholder="Filtrar placa o trayecto..."
                  className="w-full pl-9 pr-3 py-1.5 rounded-xl border border-neutral-300 text-xs focus:outline-none focus:border-[#C00A14]"
                />
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-[#0D0F12] text-white text-[11px] uppercase tracking-wider">
                  <tr>
                    <th className="px-3 py-3">Unidad</th>
                    <th className="px-3 py-3">Trayecto</th>
                    <th className="px-3 py-3 text-center">Viajes</th>
                    <th className="px-3 py-3 text-right">Promedio (Min–Max)</th>
                    <th className="px-3 py-3 text-right">Último Viaje</th>
                    <th className="px-3 py-3 text-right">Km / Rend.</th>
                    <th className="px-3 py-3 text-right">Gasto Total Est.</th>
                    <th className="px-3 py-3">Desviación</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-200">
                  {filteredCorridors.map((c) => {
                    const rowEst = estimateTripExpenseBreakdown({
                      corridorLabel: c.trayecto,
                      placa: c.placa,
                      fleet,
                      corridorHistory,
                      fuelLogs,
                      tireLogs,
                    });
                    return (
                      <tr
                        key={c.key}
                        onClick={() => {
                          setEvalPlaca(c.placa);
                          handleSelectCorridor(c.trayecto);
                        }}
                        title="Clic para cargar esta unidad y trayecto en el estimador automático"
                        className="hover:bg-red-50/40 cursor-pointer transition"
                      >
                        <td className="px-3 py-2.5 whitespace-nowrap">
                          <div className="font-extrabold text-[#0D0F12]">{c.placa}</div>
                          <div className="text-[10px] text-neutral-500">
                            {c.vehiculo} · {c.fuelType}
                          </div>
                        </td>
                        <td className="px-3 py-2.5 font-bold text-[#0D0F12]">{c.trayecto}</td>
                        <td className="px-3 py-2.5 text-center font-extrabold">{c.tripsCount}</td>
                        <td className="px-3 py-2.5 text-right whitespace-nowrap">
                          <div className="font-extrabold text-[#C00A14]">{c.avgLiters} L</div>
                          <div className="text-[10px] text-neutral-500">
                            {c.minLiters}–{c.maxLiters} L
                          </div>
                        </td>
                        <td className="px-3 py-2.5 text-right whitespace-nowrap">
                          <div className="font-bold text-[#0D0F12]">{c.lastLiters} L</div>
                          <div className="text-[10px] text-neutral-500">{c.lastDate}</div>
                        </td>
                        <td className="px-3 py-2.5 text-right whitespace-nowrap">
                          <div className="font-bold">
                            {c.avgKm > 0 ? `${c.avgKm.toLocaleString()} km` : '—'}
                          </div>
                          <div className="text-[10px] text-emerald-700 font-bold">
                            {c.avgKmPerLiter ? `${c.avgKmPerLiter} km/L` : ''}
                          </div>
                        </td>
                        <td className="px-3 py-2.5 text-right whitespace-nowrap font-extrabold text-[#0D0F12]">
                          ${rowEst.totalOpCostUsd.toLocaleString('en-US', {
                            minimumFractionDigits: 2,
                            maximumFractionDigits: 2,
                          })}
                        </td>
                        <td className="px-3 py-2.5 whitespace-nowrap">
                          {c.deviationPct !== null ? (
                            <span
                              className={`px-2 py-0.5 rounded-full border text-[10px] font-extrabold ${
                                c.deviationPct >= 15
                                  ? 'bg-red-50 text-[#C00A14] border-red-300'
                                  : c.deviationPct <= -10
                                  ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                  : 'bg-neutral-100 text-neutral-700 border-neutral-300'
                              }`}
                            >
                              {c.deviationPct > 0 ? '+' : ''}
                              {c.deviationPct}%
                            </span>
                          ) : (
                            <span className="text-[10px] text-neutral-400">1 viaje base</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                  {filteredCorridors.length === 0 && (
                    <tr>
                      <td colSpan={8} className="px-4 py-10 text-center text-neutral-500">
                        Aún no hay viajes con combustible registrado. Los viajes reportados desde la{' '}
                        <b>App Choferes</b> o <b>Flota → Gastos Operativos</b> aparecerán aquí
                        automáticamente agrupados por unidad y trayecto.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      ) : histSubTab === 'INCIDENCIAS' ? (
        <div className="space-y-4">
          {/* KPIs Incidencias */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="bg-white rounded-2xl border border-neutral-200 p-4">
              <div className="text-[11px] font-bold uppercase text-neutral-500">
                Incidencias Reportadas
              </div>
              <div className="text-2xl font-extrabold text-[#0D0F12] mt-1">{incStats.total}</div>
            </div>
            <div className="bg-white rounded-2xl border border-emerald-200 p-4">
              <div className="text-[11px] font-bold uppercase text-emerald-700">
                Con Evidencia Fotográfica
              </div>
              <div className="text-2xl font-extrabold text-emerald-700 mt-1">
                {incStats.withPhotos}
              </div>
              <div className="text-[11px] text-neutral-500">Hasta 3 fotos ligeras en nube</div>
            </div>
            <div className="bg-white rounded-2xl border border-red-200 p-4">
              <div className="text-[11px] font-bold uppercase text-[#C00A14]">
                Cerrados / Devoluciones
              </div>
              <div className="text-2xl font-extrabold text-[#C00A14] mt-1">
                {incStats.deliveryIssues}
              </div>
            </div>
            <div className="bg-[#0D0F12] text-white rounded-2xl p-4">
              <div className="text-[11px] font-bold uppercase text-neutral-400">
                Sincronizadas Offline
              </div>
              <div className="text-2xl font-extrabold text-white mt-1">{incStats.offlineCount}</div>
            </div>
          </div>

          {/* Filtros de Incidencias */}
          <div className="bg-white rounded-2xl border border-neutral-200 p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[260px]">
              <div className="relative flex-1 min-w-[220px]">
                <Search className="w-4 h-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={incSearch}
                  onChange={(e) => setIncSearch(e.target.value)}
                  placeholder="Buscar chofer, cliente, ruta, placa o detalle..."
                  className="w-full pl-9 pr-7 py-2 rounded-xl border border-neutral-300 text-xs sm:text-sm focus:outline-none focus:border-[#C00A14]"
                />
                {incSearch && (
                  <button
                    type="button"
                    onClick={() => setIncSearch('')}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-neutral-400 hover:text-neutral-700 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              <select
                value={incTypeFilter}
                onChange={(e) => setIncTypeFilter(e.target.value)}
                className="px-3 py-2 rounded-xl border border-neutral-300 bg-white text-xs font-bold text-[#0D0F12]"
              >
                <option value="ALL">Todos los tipos</option>
                {(Object.keys(NOVEDAD_LABELS_MAP) as NovedadTipo[]).map((k) => (
                  <option key={k} value={k}>
                    {NOVEDAD_LABELS_MAP[k]}
                  </option>
                ))}
              </select>

              <label className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-neutral-300 bg-neutral-50 text-xs font-bold text-[#0D0F12] cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={incOnlyPhotos}
                  onChange={(e) => setIncOnlyPhotos(e.target.checked)}
                  className="accent-[#C00A14]"
                />
                <Camera className="w-3.5 h-3.5 text-[#C00A14]" />
                Solo con fotos
              </label>
            </div>

            <button
              type="button"
              onClick={() => void onRefresh()}
              className="px-3.5 py-2 rounded-xl bg-[#0D0F12] hover:bg-neutral-800 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Actualizar
            </button>
          </div>

          {/* Feed de Incidencias */}
          {filteredNovedades.length === 0 ? (
            <div className="bg-white rounded-2xl border border-neutral-200 p-10 text-center space-y-2">
              <AlertTriangle className="w-8 h-8 text-neutral-300 mx-auto" />
              <div className="text-sm font-extrabold text-[#0D0F12]">
                {novedades.length === 0
                  ? 'Aún no hay incidencias reportadas desde la App de Choferes'
                  : 'Ninguna incidencia coincide con el filtro actual'}
              </div>
              <p className="text-xs text-neutral-500 max-w-md mx-auto">
                Cada vez que un chofer reporte una novedad o incidencia (con hasta 3 fotos ligeras
                en la nube) desde su teléfono, caerá automáticamente aquí y dentro del detalle de su
                ruta.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
              {filteredNovedades.map((nov) => {
                const rt = routesById.get(nov.ruta_id);
                const photos = (nov.foto_urls || []).filter(Boolean).slice(0, 3);
                const label = NOVEDAD_LABELS_MAP[nov.tipo_novedad] || nov.tipo_novedad.replace(/_/g, ' ');
                return (
                  <div
                    key={nov.id}
                    className="bg-white rounded-2xl border border-neutral-200 p-4 shadow-xs space-y-2.5 flex flex-col justify-between"
                  >
                    <div className="space-y-2">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="px-2.5 py-0.5 rounded-full bg-red-50 border border-red-200 text-[#C00A14] text-[11px] font-extrabold">
                            {label}
                          </span>
                          {rt && (
                            <span className="px-2 py-0.5 rounded-md bg-[#0D0F12] text-white text-[10px] font-extrabold">
                              {rt.codigo_sim || rt.codigo_registro}
                            </span>
                          )}
                          {rt?.camion_placa && (
                            <span className="px-2 py-0.5 rounded-md bg-neutral-100 text-neutral-700 text-[10px] font-bold">
                              {rt.camion_placa}
                            </span>
                          )}
                          {nov.registrado_offline && (
                            <span className="px-2 py-0.5 rounded-full bg-amber-50 border border-amber-200 text-amber-800 text-[10px] font-bold">
                              Offline
                            </span>
                          )}
                        </div>
                        <span className="text-[11px] font-semibold text-neutral-500 whitespace-nowrap">
                          {new Date(nov.created_at).toLocaleString('es-VE')}
                        </span>
                      </div>

                      <div className="text-xs text-[#0D0F12]">
                        <span className="font-extrabold">
                          {nov.cliente ? nov.cliente : 'Incidencia de Ruta General'}
                        </span>
                        <span className="text-neutral-500"> · Chofer: </span>
                        <span className="font-bold">{nov.chofer || rt?.chofer || '-'}</span>
                      </div>

                      {nov.descripcion && (
                        <p className="text-xs text-neutral-700 bg-neutral-50 rounded-xl px-3 py-2 border border-neutral-100">
                          {nov.descripcion}
                        </p>
                      )}

                      {photos.length > 0 && (
                        <div className="space-y-1">
                          <div className="text-[10px] font-extrabold uppercase text-neutral-500 flex items-center gap-1">
                            <Camera className="w-3 h-3 text-[#C00A14]" />
                            Evidencia Fotográfica ({photos.length})
                          </div>
                          <div className="grid grid-cols-3 gap-2">
                            {photos.map((url, idx) => (
                              <button
                                key={`${nov.id}-img-${idx}`}
                                type="button"
                                onClick={() =>
                                  setPhotoLightbox({
                                    urls: photos,
                                    index: idx,
                                    caption: `${label}${nov.cliente ? ` · ${nov.cliente}` : ''} · ${nov.chofer}`,
                                  })
                                }
                                className="group relative aspect-video rounded-xl overflow-hidden border border-neutral-200 bg-neutral-100 cursor-pointer"
                              >
                                <img
                                  src={url}
                                  alt={`Foto ${idx + 1} de incidencia`}
                                  loading="lazy"
                                  className="w-full h-full object-cover group-hover:scale-105 transition"
                                />
                                <span className="absolute bottom-1 right-1 px-1.5 py-0.5 rounded bg-black/70 text-white text-[9px] font-bold">
                                  #{idx + 1}
                                </span>
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-neutral-100 text-[11px]">
                      {nov.latitud !== null && nov.longitud !== null ? (
                        <a
                          href={`https://www.google.com/maps/search/?api=1&query=${nov.latitud},${nov.longitud}`}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 font-bold text-emerald-700 hover:underline"
                        >
                          <MapPin className="w-3.5 h-3.5" />
                          Ver GPS ({nov.latitud.toFixed(4)}, {nov.longitud.toFixed(4)})
                        </a>
                      ) : (
                        <span className="text-neutral-400">Sin coordenadas GPS adjuntas</span>
                      )}

                      {rt && (
                        <button
                          type="button"
                          onClick={() => void openDetail(rt)}
                          className="px-2.5 py-1 rounded-lg bg-neutral-100 hover:bg-[#0D0F12] hover:text-white text-[#0D0F12] font-extrabold inline-flex items-center gap-1 transition cursor-pointer"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          Ver Ruta
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : (
        <>
          {/* KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white rounded-2xl border border-neutral-200 p-4">
          <div className="text-[11px] font-bold uppercase text-neutral-500">
            Rutas Registradas
          </div>
          <div className="text-2xl font-extrabold text-[#0D0F12] mt-1">{stats.total}</div>
        </div>
        <div className="bg-white rounded-2xl border border-amber-200 p-4">
          <div className="text-[11px] font-bold uppercase text-amber-700">Activas / En Ruta</div>
          <div className="text-2xl font-extrabold text-amber-700 mt-1">{stats.active}</div>
        </div>
        <div className="bg-white rounded-2xl border border-emerald-200 p-4">
          <div className="text-[11px] font-bold uppercase text-emerald-700">Entregadas</div>
          <div className="text-2xl font-extrabold text-emerald-700 mt-1">{stats.delivered}</div>
        </div>
        <div className="bg-[#0D0F12] text-white rounded-2xl p-4">
          <div className="text-[11px] font-bold uppercase text-neutral-400">
            Volumen Despachado
          </div>
          <div className="text-2xl font-extrabold text-white mt-1">
            {(stats.totalKg / 1000).toFixed(2)} T
          </div>
          <div className="text-xs text-[#E53935] font-semibold">
            {stats.totalKg.toLocaleString()} kg acumulados
          </div>
        </div>
      </div>

      {/* Controls */}
      <div className="bg-white rounded-2xl border border-neutral-200 p-4 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[260px]">
            <div className="relative flex-1 min-w-[200px] max-w-sm">
              <Search className="w-4 h-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Buscar código, placa, chofer, coordinador..."
                className="w-full pl-9 pr-7 py-2 rounded-xl border border-neutral-300 text-xs sm:text-sm focus:outline-none focus:border-[#C00A14]"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-neutral-400 hover:text-neutral-700 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <MultiSelectDropdown
              label="Estados"
              placeholder="Estado (Multi)"
              selected={selectedStatuses}
              onChange={setSelectedStatuses}
              options={[
                {
                  value: 'CONFIRMADA',
                  label: 'CONFIRMADA',
                  count: routes.filter((r) => r.estado === 'CONFIRMADA').length,
                  dotColor: 'bg-sky-500',
                },
                {
                  value: 'EN_RUTA',
                  label: 'EN_RUTA',
                  count: routes.filter((r) => r.estado === 'EN_RUTA').length,
                  dotColor: 'bg-amber-500',
                },
                {
                  value: 'ENTREGADA',
                  label: 'ENTREGADA',
                  count: routes.filter((r) => r.estado === 'ENTREGADA').length,
                  dotColor: 'bg-emerald-500',
                },
                {
                  value: 'ANULADA',
                  label: 'ANULADA',
                  count: routes.filter((r) => r.estado === 'ANULADA').length,
                  dotColor: 'bg-red-500',
                },
              ]}
            />

            <MultiSelectDropdown
              label="Zonas"
              placeholder="Zonas (Multi)"
              selected={selectedZones}
              onChange={setSelectedZones}
              options={zones.map((z) => ({
                value: z.codigo,
                label: `${z.codigo} · ${z.etiqueta_corta}`,
                count: routes.filter((r) => r.zona_codigo === z.codigo).length,
              }))}
            />

            <MultiSelectDropdown
              label="Chofer"
              placeholder="Aceptación (Multi)"
              selected={selectedAcceptance}
              onChange={setSelectedAcceptance}
              options={[
                {
                  value: 'PENDIENTE',
                  label: 'Pendiente por Aceptar',
                  count: stats.pendingAccept,
                  dotColor: 'bg-[#C00A14]',
                },
                {
                  value: 'ACEPTADA',
                  label: 'Aceptada / Iniciada',
                  count: routes.filter(
                    (r) =>
                      r.estado !== 'ANULADA' &&
                      Boolean(
                        r.aceptada_chofer || r.estado === 'EN_RUTA' || r.estado === 'ENTREGADA'
                      )
                  ).length,
                  dotColor: 'bg-emerald-500',
                },
              ]}
            />
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void onRefresh()}
              className="px-3 py-2 rounded-xl border border-neutral-300 hover:border-[#0D0F12] text-xs font-bold text-neutral-700 flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Actualizar
            </button>
            <button
              type="button"
              disabled={exporting || filtered.length === 0}
              onClick={() => void handleExport()}
              className="px-3.5 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              {exporting ? 'Exportando...' : 'Exportar Excel'}
            </button>
          </div>
        </div>

        <ActiveFilterChips
          chips={filterChips}
          onClearAll={() => {
            setSearch('');
            setSelectedStatuses([]);
            setSelectedZones([]);
            setSelectedAcceptance([]);
          }}
        />
      </div>

      {/* Table */}
      <div className="bg-white rounded-2xl border border-neutral-200 shadow-sm overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-[#0D0F12] text-white text-[11px] uppercase tracking-wider">
              <tr>
                <th className="px-3 py-3">Código / Ruta</th>
                <th className="px-3 py-3">Fecha</th>
                <th className="px-3 py-3">Zona</th>
                <th className="px-3 py-3">Camión / Chofer</th>
                <th className="px-3 py-3">Coordinador</th>
                <th className="px-3 py-3 text-right">Pedidos / Kg</th>
                <th className="px-3 py-3">Estado</th>
                <th className="px-3 py-3 text-right">Acciones</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-200">
              {filtered.map((r) => (
                <tr key={r.id} className="hover:bg-neutral-50 transition">
                  <td className="px-3 py-2.5 whitespace-nowrap">
                    <div className="font-extrabold text-[#0D0F12]">{r.codigo_registro}</div>
                    <div className="text-[11px] text-neutral-500">
                      {r.codigo_sim} · {r.perfil_termico}
                    </div>
                  </td>
                  <td className="px-3 py-2.5 whitespace-nowrap font-medium text-neutral-700">
                    {r.fecha_despacho}
                  </td>
                  <td className="px-3 py-2.5 whitespace-nowrap font-bold text-[#0D0F12]">
                    {r.zona_codigo || '-'}
                  </td>
                  <td className="px-3 py-2.5">
                    <div className="font-bold text-[#0D0F12]">
                      {r.camion_placa || 'RETIRO EN PLANTA'}
                    </div>
                    <div className="text-[11px] text-neutral-500">{r.chofer}</div>
                  </td>
                  <td className="px-3 py-2.5 text-neutral-700 max-w-[180px]">
                    <div className="truncate font-medium">{r.coordinador}</div>
                    {r.notas && (
                      <div className="text-[10px] text-neutral-500 truncate" title={r.notas}>
                        {r.notas}
                      </div>
                    )}
                  </td>
                  <td className="px-3 py-2.5 text-right whitespace-nowrap">
                    <div className="font-extrabold text-[#0D0F12]">
                      {Number(r.peso_total_kg).toLocaleString()} kg
                    </div>
                    <div className="text-[11px] text-neutral-500">
                      {r.total_pedidos} ped · {r.total_clientes} cl · {r.ocupacion_pct}%
                    </div>
                    {(r.km_salida || r.litros_salida) && (
                      <div className="text-[10px] font-bold text-emerald-700">
                        {r.litros_salida ? `${r.litros_salida} L` : ''}
                        {r.km_salida && r.km_regreso
                          ? ` · ${(r.km_regreso - r.km_salida).toLocaleString()} km`
                          : r.km_salida
                          ? ` · Sal: ${r.km_salida.toLocaleString()} km`
                          : ''}
                      </div>
                    )}
                  </td>
                  <td className="px-3 py-2.5 whitespace-nowrap">
                    <div className="flex flex-col items-start gap-1">
                      {canUpdate ? (
                        <select
                          disabled={busyId === r.id}
                          value={r.estado}
                          onChange={(e) => void handleStatusChange(r, e.target.value as RouteStatus)}
                          className={`px-2 py-1 rounded-lg border text-xs font-bold cursor-pointer ${
                            STATUS_STYLE[r.estado]
                          }`}
                        >
                          <option value="CONFIRMADA">CONFIRMADA</option>
                          <option value="EN_RUTA">EN_RUTA</option>
                          <option value="ENTREGADA">ENTREGADA</option>
                          <option value="ANULADA">ANULADA</option>
                        </select>
                      ) : (
                        <span
                          className={`px-2 py-0.5 rounded-full border text-xs font-bold ${
                            STATUS_STYLE[r.estado]
                          }`}
                        >
                          {r.estado}
                        </span>
                      )}
                      {r.estado !== 'ANULADA' && (
                        <span
                          className={`inline-flex items-center gap-1 text-[10px] font-bold ${
                            r.aceptada_chofer || r.estado === 'EN_RUTA' || r.estado === 'ENTREGADA'
                              ? 'text-emerald-700'
                              : 'text-[#C00A14]'
                          }`}
                        >
                          {r.aceptada_chofer ||
                          r.estado === 'EN_RUTA' ||
                          r.estado === 'ENTREGADA' ? (
                            <>
                              <CheckCircle2 className="w-3 h-3" />
                              Aceptada
                              {r.aceptada_at
                                ? ` ${new Date(r.aceptada_at).toLocaleTimeString('es-VE', {
                                    hour: '2-digit',
                                    minute: '2-digit',
                                  })}`
                                : ''}
                            </>
                          ) : (
                            <>
                              <Clock className="w-3 h-3" />
                              Pendiente Chofer
                            </>
                          )}
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="px-3 py-2.5 text-right whitespace-nowrap">
                    {r.driver_token && r.estado !== 'ANULADA' && (
                      <button
                        type="button"
                        onClick={async () => {
                          const url = `${window.location.origin}/?chofer=${r.driver_token}`;
                          await navigator.clipboard.writeText(url);
                          onNotify(`Enlace móvil copiado para ${r.chofer} (${r.codigo_sim}).`);
                        }}
                        className="p-1.5 rounded-lg text-[#C00A14] hover:bg-red-50 mr-1 cursor-pointer"
                        title="Copiar link móvil del chofer"
                      >
                        <Smartphone className="w-4 h-4" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void openDetail(r)}
                      className="p-1.5 rounded-lg text-neutral-600 hover:text-[#0D0F12] hover:bg-neutral-100 cursor-pointer"
                      title="Ver detalle de pedidos y LIFO"
                    >
                      <Eye className="w-4 h-4" />
                    </button>
                    {isMaster && (
                      <button
                        type="button"
                        onClick={async () => {
                          if (
                            !window.confirm(
                              `¿Eliminar permanentemente la ruta ${r.codigo_registro}?`
                            )
                          )
                            return;
                          setBusyId(r.id);
                          try {
                            await onDeleteRoute(r.id);
                            onNotify(`Ruta ${r.codigo_registro} eliminada.`);
                          } catch (err) {
                            onNotify(err instanceof Error ? err.message : 'Error', 'error');
                          } finally {
                            setBusyId(null);
                          }
                        }}
                        className="p-1.5 rounded-lg text-neutral-500 hover:text-[#C00A14] hover:bg-red-50 ml-1 cursor-pointer"
                        title="Eliminar ruta (Master)"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </td>
                </tr>
              ))}
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={8} className="px-4 py-12 text-center text-neutral-500">
                    <History className="w-8 h-8 text-neutral-300 mx-auto mb-2" />
                    {routes.length === 0
                      ? 'Aún no hay rutas confirmadas en el historial. Confirma una ruta desde el Simulador para registrarla aquí.'
                      : 'Ninguna ruta coincide con los filtros o la búsqueda aplicada.'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
        </>
      )}

      {/* Detail Modal (accessible from both Registro de Rutas & Incidencias en Ruta) */}
      {detailRoute && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-2xl w-full max-w-3xl shadow-2xl overflow-hidden my-6">
            <div className="px-5 py-4 bg-[#0D0F12] text-white flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="font-bold text-base">
                  Detalle de Ruta {detailRoute.codigo_registro} ({detailRoute.codigo_sim})
                </h3>
                <p className="text-xs text-neutral-400">
                  {detailRoute.fecha_despacho} · Unidad: {detailRoute.camion_placa || 'RETIRO'} ·{' '}
                  {detailRoute.chofer}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={loadingDetail || detailOrders.length === 0}
                  onClick={() => {
                    const ok = openS4usHistoryRouteReport(
                      detailRoute,
                      detailOrders,
                      detailItems,
                      zones
                    );
                    if (!ok) {
                      onNotify(
                        'Permite las ventanas emergentes en tu navegador para abrir el Reporte S4us.',
                        'error'
                      );
                    }
                  }}
                  className="px-3 py-1.5 rounded-xl bg-[#C00A14] hover:bg-[#9B070F] disabled:opacity-50 text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer transition"
                  title="Abrir Reporte de Pedidos formato S4us (PDF horizontal) para Facturación"
                >
                  <Printer className="w-3.5 h-3.5" />
                  Reporte S4us (PDF)
                </button>
                <button
                  type="button"
                  disabled={loadingDetail}
                  onClick={() => {
                    const safeCode = (detailRoute.codigo_registro || `RUTA_${detailRoute.id}`).replace(/[^A-Za-z0-9_-]/g, '_');
                    exportHistoryExcel(
                      [detailRoute],
                      detailOrders,
                      detailItems,
                      `Ruta_${safeCode}_Detalle_Clientes_Productos.xlsx`
                    );
                    onNotify(`Excel detallado de ${detailRoute.codigo_registro} descargado.`);
                  }}
                  className="px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  Exportar Excel
                </button>
                <button
                  type="button"
                  onClick={() => setDetailRoute(null)}
                  className="text-neutral-400 hover:text-white cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>
            <div className="p-5 space-y-4 max-h-[75vh] overflow-y-auto">
              {detailRoute.notas && (
                <div className="p-3 rounded-xl bg-neutral-50 border border-neutral-200 text-xs text-neutral-700">
                  <b>Notas:</b> {detailRoute.notas}
                </div>
              )}

              {loadingDetail ? (
                <div className="py-8 text-center text-sm text-neutral-500">
                  Cargando pedidos y artículos de Supabase...
                </div>
              ) : (
                <>
                  {detailNovedades.length > 0 && (
                    <div className="rounded-xl border border-amber-300 bg-amber-50/70 p-3 space-y-2">
                      <h4 className="font-extrabold text-xs text-amber-950 flex items-center gap-1.5">
                        <AlertTriangle className="w-4 h-4 text-[#C00A14]" />
                        Novedades Reportadas por el Chofer ({detailNovedades.length})
                      </h4>
                      <div className="space-y-1.5">
                        {detailNovedades.map((nov) => (
                          <div
                            key={nov.id}
                            className="bg-white rounded-lg border border-amber-200 px-3 py-2 text-xs space-y-0.5"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="font-extrabold text-[#C00A14]">
                                {nov.tipo_novedad.replace(/_/g, ' ')}
                                {nov.cliente ? ` · ${nov.cliente}` : ' · Ruta General'}
                              </span>
                              <span className="text-[10px] text-neutral-500 font-semibold">
                                {new Date(nov.created_at).toLocaleString('es-VE')}
                                {nov.registrado_offline ? ' (Offline)' : ''}
                              </span>
                            </div>
                            {nov.descripcion && (
                              <div className="text-neutral-700">{nov.descripcion}</div>
                            )}
                            {nov.foto_urls && nov.foto_urls.length > 0 && (
                              <div className="flex flex-wrap items-center gap-2 pt-1.5">
                                {nov.foto_urls.slice(0, 3).map((url, idx) => (
                                  <button
                                    key={`${nov.id}-det-ph-${idx}`}
                                    type="button"
                                    onClick={() =>
                                      setPhotoLightbox({
                                        urls: (nov.foto_urls || []).slice(0, 3),
                                        index: idx,
                                        caption: `${nov.tipo_novedad.replace(/_/g, ' ')}${
                                          nov.cliente ? ` · ${nov.cliente}` : ''
                                        }`,
                                      })
                                    }
                                    className="w-16 h-12 rounded-lg overflow-hidden border border-amber-300 bg-neutral-100 hover:ring-2 hover:ring-[#C00A14] cursor-pointer"
                                    title={`Ver foto ${idx + 1}`}
                                  >
                                    <img
                                      src={url}
                                      alt={`Evidencia ${idx + 1}`}
                                      loading="lazy"
                                      className="w-full h-full object-cover"
                                    />
                                  </button>
                                ))}
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  <h4 className="font-bold text-sm text-[#0D0F12]">
                    Pedidos en Secuencia de Carga LIFO ({detailOrders.length})
                  </h4>
                  <div className="overflow-x-auto border border-neutral-200 rounded-xl">
                    <table className="w-full text-xs text-left">
                      <thead className="bg-neutral-100 text-neutral-700 uppercase">
                        <tr>
                          <th className="px-3 py-2">LIFO</th>
                          <th className="px-3 py-2">Pedido</th>
                          <th className="px-3 py-2">Cliente</th>
                          <th className="px-3 py-2">Ciudad</th>
                          <th className="px-3 py-2 text-right">Cajas</th>
                          <th className="px-3 py-2 text-right">Kg</th>
                          <th className="px-3 py-2">Perfil</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-neutral-200">
                        {detailOrders.map((o) => (
                          <tr key={o.id}>
                            <td className="px-3 py-2 font-bold text-[#C00A14]">
                              #{o.orden_lifo ?? '-'}
                            </td>
                            <td className="px-3 py-2 font-mono">{o.nro_pedido}</td>
                            <td className="px-3 py-2 font-semibold">{o.cliente}</td>
                            <td className="px-3 py-2 text-neutral-600">{o.ciudad}</td>
                            <td className="px-3 py-2 text-right">{o.cajas}</td>
                            <td className="px-3 py-2 text-right font-bold">{o.peso_kg}</td>
                            <td className="px-3 py-2">{o.perfil_termico}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  {detailItems.length > 0 && (
                    <>
                      <h4 className="font-bold text-sm text-[#0D0F12] pt-2">
                        Desglose de Productos ({detailItems.length} líneas)
                      </h4>
                      <div className="overflow-x-auto border border-neutral-200 rounded-xl max-h-52">
                        <table className="w-full text-xs text-left">
                          <thead className="bg-neutral-100 text-neutral-700 uppercase sticky top-0">
                            <tr>
                              <th className="px-3 py-2">Categoría</th>
                              <th className="px-3 py-2">SKU</th>
                              <th className="px-3 py-2">Descripción</th>
                              <th className="px-3 py-2 text-right">Cajas</th>
                              <th className="px-3 py-2 text-right">Kg</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-neutral-200">
                            {detailItems.map((it) => (
                              <tr key={it.id}>
                                <td className="px-3 py-1.5 font-semibold">{it.categoria}</td>
                                <td className="px-3 py-1.5 font-mono">{it.codigo_sku}</td>
                                <td className="px-3 py-1.5">{it.descripcion}</td>
                                <td className="px-3 py-1.5 text-right">{it.cajas}</td>
                                <td className="px-3 py-1.5 text-right font-bold">{it.peso_kg}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Incident Evidence Photo Lightbox */}
      {photoLightbox && (
        <div
          className="fixed inset-0 z-[60] bg-black/85 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setPhotoLightbox(null)}
        >
          <div
            className="bg-[#0D0F12] border border-neutral-700 rounded-2xl max-w-3xl w-full overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 flex items-center justify-between gap-2 border-b border-neutral-800 text-white text-xs">
              <div className="font-bold truncate">
                {photoLightbox.caption} · Foto {photoLightbox.index + 1} de{' '}
                {photoLightbox.urls.length}
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <a
                  href={photoLightbox.urls[photoLightbox.index]}
                  target="_blank"
                  rel="noreferrer"
                  className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-white text-[11px] font-bold inline-flex items-center gap-1"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  Abrir original
                </a>
                <button
                  type="button"
                  onClick={() => setPhotoLightbox(null)}
                  className="p-1 rounded-lg text-neutral-400 hover:text-white cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <div className="bg-black flex items-center justify-center max-h-[72vh] overflow-hidden p-2">
              <img
                src={photoLightbox.urls[photoLightbox.index]}
                alt={photoLightbox.caption}
                className="max-h-[68vh] max-w-full object-contain rounded-lg"
              />
            </div>
            {photoLightbox.urls.length > 1 && (
              <div className="px-4 py-2.5 bg-[#0D0F12] border-t border-neutral-800 flex items-center justify-center gap-2">
                {photoLightbox.urls.map((u, idx) => (
                  <button
                    key={`lb-${idx}`}
                    type="button"
                    onClick={() => setPhotoLightbox({ ...photoLightbox, index: idx })}
                    className={`w-14 h-10 rounded-lg overflow-hidden border-2 cursor-pointer transition ${
                      idx === photoLightbox.index
                        ? 'border-[#C00A14] scale-105'
                        : 'border-neutral-700 opacity-60 hover:opacity-100'
                    }`}
                  >
                    <img src={u} alt={`Miniatura ${idx + 1}`} className="w-full h-full object-cover" />
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
