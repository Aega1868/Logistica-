import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  UploadCloud,
  Sparkles,
  FileSpreadsheet,
  Copy,
  Printer,
  Plus,
  RefreshCw,
  Trash2,
  MapPin,
  Navigation,
  ChevronDown,
  ChevronUp,
  CheckCircle2,
  AlertTriangle,
  Package,
  ClipboardPaste,
  X,
  Search,
  Send,
  Clock,
  UserCheck,
  Smartphone,
  Share2,
  ExternalLink,
  Filter,
  Users,
  Fuel,
  Gauge,
  
  Route,

} from 'lucide-react';
import type {
  EnrCamion,
  EnrChofer,
  EnrClienteUbicacion,
  EnrFlotaGasoil,
  EnrRutaDb,
  EnrZona,
  LoadedBatch,
  RoutingSettings,
  SimOrder,
  SimRoute,
  UserRole,
} from '../types';
import { estimateRouteOperationalCost } from '../lib/fleetTelemetryEngine';
import { trainPredictiveRoutingModel } from '../lib/predictiveRoutingEngine';
import {
  ActiveFilterChips,
  MultiSelectDropdown,
  type FilterChipItem,
} from './MultiSelectDropdown';
import { DriverPicker } from './DriverPicker';
import {
  extractTextFromPdfFile,
  parsePastedText,
  parseS4usText,
  parseSpreadsheetFile,
  type CatalogIndex,
} from '../lib/parser';
import {
  getSavedGeminiKey,
  parsePdfOrImageWithGemini,
  parseReportWithGemini,
  type GeminiModelId,
} from '../lib/geminiParser';
import type { DriverPreviewPayload } from './DriverPortal';
import {
  applyRedistributionSuggestion,
  buildGoogleMapsUrl,
  computeRedistributionSuggestions,
  formatDurationMin,
  generateOptimalRoutes,
  getClientKey,
  getNextSequentialRouteId,
  recalculateRouteStats,
} from '../lib/routerEngine';
import { computeSixSigmaKPIsForRoutes, VRP_CONFIG } from '../lib/vrpLeanEngine';
import {
  fetchPedidosManualesAuditoria,
  isPedidosManualesConfigured,
} from '../lib/pedidosManualesBridge';
import {
  aggregateProductsByRoute,
  copyOrdersForExcel,
  exportFullSimulationExcel,
  exportPedidosOnlyAI,
  exportProductReportExcel,
  
  exportSimRouteDetailExcel,

} from '../lib/exporter';
import {
  exportS4usRoutesExcel,
  openS4usRouteReportPrintWindow,
} from '../lib/s4usReportGenerator';

import {
  buildSellerUsualZoneMap,
  evaluatePmOrderZoning,
  exportPmBySellerExcel,
  openPmBySellerPrintReport,
} from '../lib/pmSellerReportGenerator';
import {
  normalizeSellerKey,
  resolveSellerDisplayName,
  resolveSellerSupervisor,
} from '../lib/sellerDirectory';


import { RouteMap } from './RouteMap';

interface SimulatorTabProps {
  fleet: EnrCamion[];
  drivers: EnrChofer[];
  fuelLogs?: EnrFlotaGasoil[];
  historyRoutes?: EnrRutaDb[];
  zones: EnrZona[];
  clients: EnrClienteUbicacion[];
  catalogIndex: CatalogIndex;
  routingSettings: RoutingSettings;
  userRole: UserRole;
  userName: string;
  batches: LoadedBatch[];
  setBatches: React.Dispatch<React.SetStateAction<LoadedBatch[]>>;
  routes: SimRoute[];
  setRoutes: React.Dispatch<React.SetStateAction<SimRoute[]>>;
  orders: SimOrder[];
  setOrders: React.Dispatch<React.SetStateAction<SimOrder[]>>;
  onConfirmRoute: (
    route: SimRoute,
    coordinador: string,
    fechaDespacho: string,
    notas: string
  ) => Promise<EnrRutaDb>;
  onFetchDispatchedOrderNumbers: () => Promise<Set<string>>;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}

const THERMAL_BADGE: Record<string, string> = {
  FRIO: 'bg-sky-50 text-sky-800 border-sky-200',
  CONGELADO: 'bg-indigo-50 text-indigo-800 border-indigo-200',
  MIXTO: 'bg-purple-50 text-purple-800 border-purple-200',
  SECO: 'bg-amber-50 text-amber-800 border-amber-200',
};

const ALERT_BADGE: Record<SimRoute['alertaCapacidad'], { label: string; cls: string }> = {
  OK: { label: 'ÓPTIMA', cls: 'bg-emerald-500/20 text-emerald-200 border-emerald-400/30' },
  BAJA: { label: 'OCUP. BAJA', cls: 'bg-amber-500/20 text-amber-200 border-amber-400/30' },
  SOBREPESO: { label: 'SOBREPESO', cls: 'bg-red-500/30 text-red-100 border-red-400/50' },
  SIN_CAMION: { label: 'SIN CAMIÓN', cls: 'bg-red-500/30 text-red-100 border-red-400/50' },
  RETIRO: { label: 'RETIRO PLANTA', cls: 'bg-neutral-500/30 text-neutral-200 border-neutral-400/40' },
};

function normSearch(text: string): string {
  return String(text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .trim();
}

export const SimulatorTab: React.FC<SimulatorTabProps> = ({
  fleet,
  drivers,
  fuelLogs = [],
  historyRoutes = [],
  zones,
  
  clients,

  catalogIndex,
  routingSettings,
  userRole,
  userName,
  batches,
  setBatches,
  routes,
  setRoutes,
  orders,
  setOrders,
  onConfirmRoute,
  onFetchDispatchedOrderNumbers,
  onNotify,
}) => {
  const canOperate = userRole === 'MASTER' || userRole === 'COORDINADOR_RUTAS';
  const pmConfigured = isPedidosManualesConfigured();

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [parsing, setParsing] = useState(false);

  // Direct Pedidos Manuales Sync + Scheduled End-of-Day Auto-Route (default 21:00 / 9:00 PM)
  const [syncingPm, setSyncingPm] = useState(false);
  const [autoCutoffEnabled, setAutoCutoffEnabled] = useState<boolean>(
    () => localStorage.getItem('codi_auto_cutoff_enabled') !== 'false'
  );
  const [autoCutoffTime, setAutoCutoffTime] = useState<string>(
    () => localStorage.getItem('codi_auto_cutoff_time') || '21:00'
  );
  const [lastAutoCutoffDate, setLastAutoCutoffDate] = useState<string>(
    () => localStorage.getItem('codi_last_auto_cutoff_date') || ''
  );
  
  const sellerZoneMap = useMemo(() => buildSellerUsualZoneMap(clients), [clients]);

  // Pre-routing Seller Review & Filter Modal for Pedidos Manuales
  const [pmPreviewData, setPmPreviewData] = useState<{
    today: string;
    items: Array<{ order: SimOrder; fecha: string; statusRaw: string; isBacklog: boolean }>;
  } | null>(null);
  const [pmSelectedSellers, setPmSelectedSellers] = useState<Set<string>>(new Set());
  const [pmSellerSearch, setPmSellerSearch] = useState('');
  const [pmOnlyZoneAlerts, setPmOnlyZoneAlerts] = useState(false);
  const [expandedPmSeller, setExpandedPmSeller] = useState<string | null>(null);


  // Silent Auto-Hybrid Gemini fallback (configured in Reglas -> Parámetros)
  const geminiModel: GeminiModelId =
    (localStorage.getItem('codi_gemini_model') as GeminiModelId) || 'gemini-2.5-flash-lite';
  const geminiKey = getSavedGeminiKey();

  // Confirmed route driver link modal
  const [sharedConfirmedRoute, setSharedConfirmedRoute] = useState<EnrRutaDb | null>(null);

  // Paste modal
  const [showPasteModal, setShowPasteModal] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const [pasteLabel, setPasteLabel] = useState('Reporte_Pegado_S4us');

  // Simulation controls
  const [consolidateUrban, setConsolidateUrban] = useState(routingSettings.consolidateAdjacentUrban);
  const [showAllSuggestions, setShowAllSuggestions] = useState(false);
  const [selectedMapRoute, setSelectedMapRoute] = useState<string | 'ALL'>('ALL');
  const [showPickingPanel, setShowPickingPanel] = useState(false);

  // Smart Search + Multi-Select Filters (Routes & Map)
  const [simSearch, setSimSearch] = useState('');
  const [simZones, setSimZones] = useState<string[]>([]);
  const [simVendors, setSimVendors] = useState<string[]>([]);
  const [simDrivers, setSimDrivers] = useState<string[]>([]);
  const [simThermals, setSimThermals] = useState<string[]>([]);
  const [simAlerts, setSimAlerts] = useState<string[]>([]);

  // Detail table smart search + multi-select filters
  const [detailSearch, setDetailSearch] = useState('');
  const [detailZones, setDetailZones] = useState<string[]>([]);
  const [detailVendors, setDetailVendors] = useState<string[]>([]);
  const [detailThermals, setDetailThermals] = useState<string[]>([]);
  const [detailRoutes, setDetailRoutes] = useState<string[]>([]);
  const [detailGpsSources, setDetailGpsSources] = useState<string[]>([]);
  const [collapsedRouteOrders, setCollapsedRouteOrders] = useState<Record<string, boolean>>({});
  const [routeOrderView, setRouteOrderView] = useState<Record<string, 'DELIVERY' | 'LIFO'>>({});
  const [detailGroupByRoute, setDetailGroupByRoute] = useState(true);
  const [routeCardsPage, setRouteCardsPage] = useState(1);
  const [detailTablePage, setDetailTablePage] = useState(1);
  const [movingOrderNro, setMovingOrderNro] = useState<string | null>(null);
  const [editingTruckRouteId, setEditingTruckRouteId] = useState<string | null>(null);
  const ROUTES_PER_PAGE = 6;
  const DETAIL_ORDERS_PER_PAGE = 50;

  // Confirm route modal
  const [confirmModalRoute, setConfirmModalRoute] = useState<SimRoute | null>(null);
  const [confirmCoord, setConfirmCoord] = useState(userName);
  const [confirmDate, setConfirmDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [confirmNotes, setConfirmNotes] = useState('');
  const [confirming, setConfirming] = useState(false);
  

  
  // Manual order add/remove modal & unassigned orders staging pool
  const [addOrderTargetRouteId, setAddOrderTargetRouteId] = useState<string | null>(null);
  const [addOrderSearch, setAddOrderSearch] = useState('');
  const [addOrderFilter, setAddOrderFilter] = useState<'ALL' | 'UNASSIGNED' | 'OTHER_ROUTES'>('ALL');
  const [selectedOrderNrosToAdd, setSelectedOrderNrosToAdd] = useState<Set<string>>(new Set());
  const [showUnassignedPanel, setShowUnassignedPanel] = useState(true);

  const unassignedOrders = useMemo(
    () => orders.filter((o) => o.rutaAsignada === 'SIN_RUTA'),
    [orders]
  );



  const zonesByCode = useMemo(() => {
    const m = new Map<string, EnrZona>();
    zones.forEach((z) => m.set(z.codigo, z));
    return m;
  }, [zones]);

  const effectiveSettings = useMemo<RoutingSettings>(
    () => ({
      ...routingSettings,
      consolidateAdjacentUrban: consolidateUrban,
    }),
    [routingSettings, consolidateUrban]
  );

  const predictiveModel = useMemo(
    () => trainPredictiveRoutingModel(historyRoutes, [], zones),
    [historyRoutes, zones]
  );

  const runSimulation = useCallback(
    (nextBatches: LoadedBatch[], customSettings?: RoutingSettings) => {
      const seen = new Set<string>();
      const combinedOrders: SimOrder[] = [];
      for (const b of nextBatches) {
        for (const o of b.orders) {
          if (seen.has(o.nroPedido)) continue;
          seen.add(o.nroPedido);
          combinedOrders.push({ ...o });
        }
      }
      const { routes: simRoutes, orders: simOrders } = generateOptimalRoutes(
        combinedOrders,
        fleet,
        zones,
        customSettings || effectiveSettings,
        predictiveModel
      );
      setBatches(nextBatches);
      setRoutes(simRoutes);
      setOrders(simOrders);
      setSelectedMapRoute('ALL');
      return simRoutes.length;
    },
    [effectiveSettings, fleet, predictiveModel, setBatches, setOrders, setRoutes, zones]
  );

  // Direct sync of TODAY's invoiced orders from Pedidos Manuales -> immediate routing in Simulador
  const syncTodayInvoicedFromPm = useCallback(
    async (triggeredBySchedule = false) => {
      if (!pmConfigured) {
        onNotify('Enlace a Pedidos Manuales no configurado en .env.local.', 'error');
        return;
      }
      setSyncingPm(true);
      try {
        const d = new Date();
        const pad = (n: number) => String(n).padStart(2, '0');
        const today = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

        const dispatchedSet = await onFetchDispatchedOrderNumbers();
        const fetched = await fetchPedidosManualesAuditoria({
          dateFrom: today,
          dateTo: today,
          statusScope: 'APROBADOS',
          
          includeAllPendingFacturacion: true,

          catalog: catalogIndex,
          dispatchedOrderNumbers: dispatchedSet,
        });

        const pendingItems = fetched
          .filter((r) => !r.alreadyRouted)
          .map((r) => ({
            order: r.simOrder,
            fecha: r.fecha,
            statusRaw: r.statusRaw,
            isBacklog: r.fecha < today,
          }));
        if (pendingItems.length > 0 && !triggeredBySchedule) {
          const allSellers = new Set(
            pendingItems.map(
              (x) => normalizeSellerKey(resolveSellerDisplayName(x.order.vendedor)) || 'SIN VENDEDOR'
            )
          );
          setPmSelectedSellers(allSellers);
          setPmSellerSearch('');
          setPmOnlyZoneAlerts(false);
          setExpandedPmSeller(null);
          setPmPreviewData({ today, items: pendingItems });
          return;
        }
        const pendingOrders = fetched
          .filter((r) => !r.alreadyRouted)
          .map((r) => r.simOrder);
        
        const backlogCount = fetched.filter((r) => !r.alreadyRouted && r.fecha < today).length;


        if (pendingOrders.length === 0) {
          onNotify(
            triggeredBySchedule
              ? `Cierre automático (${autoCutoffTime}): no hay pedidos facturados pendientes hoy (${today}).`
              : `No hay pedidos facturados pendientes hoy (${today}) en Pedidos Manuales. Puedes revisar días anteriores en "Auditoría PM".`,
            'error'
          );
          return;
        }

        const pmBatch: LoadedBatch = {
          id: `pm-today-${Date.now()}`,
          fileName: triggeredBySchedule
            ? `Cierre Auto ${autoCutoffTime} PM (${today})`
                        : backlogCount > 0
              ? `Por Facturar + Hoy PM (${today} · +${backlogCount} días ant.)`
              : `Por Facturar + Hoy PM (${today})`,
          mode: 'PEDIDOS_MANUALES',
          orderCount: pendingOrders.length,
          totalKg: +pendingOrders.reduce((a, b) => a + b.pesoKg, 0).toFixed(2),
          warnings: [],
          orders: pendingOrders,
        };

        const nextBatches = [...batches.filter((b) => b.mode !== 'PEDIDOS_MANUALES'), pmBatch];
        const routeCount = runSimulation(nextBatches);
        onNotify(
          triggeredBySchedule
                        ? `Cierre automático ${autoCutoffTime}: ${pendingOrders.length} pedidos enrutados en ${routeCount} rutas.`
            : backlogCount > 0
              ? `${pendingOrders.length} pedidos cargados (${backlogCount} por facturar de días anteriores + ${pendingOrders.length - backlogCount} de hoy) → ${routeCount} rutas trazadas.`
              : `${pendingOrders.length} pedidos de hoy cargados desde Pedidos Manuales → ${routeCount} rutas trazadas.`
        );
      } catch (err) {
        onNotify(
          err instanceof Error ? err.message : 'Error sincronizando Pedidos Manuales.',
          'error'
        );
      } finally {
        setSyncingPm(false);
      }
    },
    [
      autoCutoffTime,
      batches,
      catalogIndex,
      onFetchDispatchedOrderNumbers,
      onNotify,
      pmConfigured,
      runSimulation,
    ]
  );

  const confirmImportPmFromPreview = () => {
    if (!pmPreviewData) return;
    const selectedItems = pmPreviewData.items.filter((x) => {
      const k = normalizeSellerKey(resolveSellerDisplayName(x.order.vendedor)) || 'SIN VENDEDOR';
      return pmSelectedSellers.has(k);
    });
    if (selectedItems.length === 0) {
      onNotify('Selecciona al menos un vendedor para enrutar sus pedidos.', 'error');
      return;
    }
    const selectedOrders = selectedItems.map((x) => x.order);
    const backlogCount = selectedItems.filter((x) => x.isBacklog).length;
    const today = pmPreviewData.today;

    const pmBatch: LoadedBatch = {
      id: `pm-today-${Date.now()}`,
      fileName:
        backlogCount > 0
          ? `Por Facturar + Hoy PM (${today} · +${backlogCount} días ant.)`
          : `Por Facturar + Hoy PM (${today})`,
      mode: 'PEDIDOS_MANUALES',
      orderCount: selectedOrders.length,
      totalKg: +selectedOrders.reduce((a, b) => a + b.pesoKg, 0).toFixed(2),
      warnings: [],
      orders: selectedOrders,
    };

    const nextBatches = [...batches.filter((b) => b.mode !== 'PEDIDOS_MANUALES'), pmBatch];
    const routeCount = runSimulation(nextBatches);
    setPmPreviewData(null);
    onNotify(
      backlogCount > 0
        ? `${selectedOrders.length} pedidos (${pmSelectedSellers.size} vendedores: ${backlogCount} días ant. + ${selectedOrders.length - backlogCount} hoy) → ${routeCount} rutas trazadas.`
        : `${selectedOrders.length} pedidos de hoy (${pmSelectedSellers.size} vendedores) cargados desde Pedidos Manuales → ${routeCount} rutas trazadas.`
    );
  };

  // Automatic daily cutoff scheduler (default 21:00 / 9:00 PM)
  useEffect(() => {
    if (!autoCutoffEnabled || !pmConfigured || !canOperate) return;
    const checkClock = () => {
      const now = new Date();
      const pad = (n: number) => String(n).padStart(2, '0');
      const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
      const currentHHMM = `${pad(now.getHours())}:${pad(now.getMinutes())}`;

      if (currentHHMM >= autoCutoffTime && lastAutoCutoffDate !== today && !syncingPm) {
        localStorage.setItem('codi_last_auto_cutoff_date', today);
        setLastAutoCutoffDate(today);
        void syncTodayInvoicedFromPm(true);
      }
    };

    checkClock();
    const timer = setInterval(checkClock, 30000);
    return () => clearInterval(timer);
  }, [
    autoCutoffEnabled,
    autoCutoffTime,
    canOperate,
    lastAutoCutoffDate,
    pmConfigured,
    syncTodayInvoicedFromPm,
    syncingPm,
  ]);

  const processFiles = async (fileList: FileList | File[]) => {
    const files = Array.from(fileList);
    if (files.length === 0) return;

    setParsing(true);
    const added: LoadedBatch[] = [];
    try {
      for (const file of files) {
        const lower = file.name.toLowerCase();
        const isExcel = lower.endsWith('.xlsx') || lower.endsWith('.xls');
        const isPdf = lower.endsWith('.pdf');
        const isImage =
          lower.endsWith('.png') ||
          lower.endsWith('.jpg') ||
          lower.endsWith('.jpeg') ||
          lower.endsWith('.webp');

        if (isExcel) {
          const res = await parseSpreadsheetFile(file, catalogIndex);
          if (res.orders.length > 0) {
            added.push({
              id: `b-${Date.now()}-${Math.random()}`,
              fileName: file.name,
              mode: 'EXCEL_LOCAL',
              orderCount: res.orders.length,
              totalKg: +res.orders.reduce((a, b) => a + b.pesoKg, 0).toFixed(2),
              warnings: res.warnings,
              orders: res.orders,
            });
            continue;
          }
        }

        // Direct native image extraction via Gemini multimodal
        if (isImage) {
          try {
            const aiImg = await parsePdfOrImageWithGemini(file, catalogIndex, geminiModel, geminiKey);
            if (aiImg.orders.length > 0) {
              added.push({
                id: `b-${Date.now()}-${Math.random()}`,
                fileName: file.name,
                mode: 'GEMINI_AI',
                orderCount: aiImg.orders.length,
                totalKg: +aiImg.orders.reduce((a, b) => a + b.pesoKg, 0).toFixed(2),
                tokensUsed: aiImg.tokensUsed,
                warnings: aiImg.warnings,
                orders: aiImg.orders,
              });
              continue;
            }
          } catch (imgErr) {
            onNotify(
              imgErr instanceof Error ? imgErr.message : `Error Gemini leyendo ${file.name}`,
              'error'
            );
            continue;
          }
        }

        // Extract text from PDF (pdfjs-dist) or text/csv safely
        let rawText = '';
        if (isPdf) {
          try {
            rawText = await extractTextFromPdfFile(file);
          } catch {
            rawText = '';
          }
        } else if (!isExcel) {
          rawText = await file.text();
        }

        // 1. Try 0-token local deterministic parser first
        if (rawText.trim().length > 0) {
          let localRes = isPdf
            ? parseS4usText(rawText, file.name, catalogIndex)
            : parsePastedText(rawText, file.name, catalogIndex);

          // If a PDF contains delimited/tabular rows rather than S4us headers, try table parser locally too
          if (isPdf && localRes.orders.length === 0) {
            localRes = parsePastedText(rawText, file.name, catalogIndex);
          }

          if (localRes.orders.length > 0) {
            added.push({
              id: `b-${Date.now()}-${Math.random()}`,
              fileName: file.name,
              mode: 'S4US_LOCAL',
              orderCount: localRes.orders.length,
              totalKg: +localRes.orders.reduce((a, b) => a + b.pesoKg, 0).toFixed(2),
              warnings: localRes.warnings,
              orders: localRes.orders,
            });
            continue;
          }
        }

        // 2. Fallback to Gemini Flash-Lite/Flash when API key is configured in Reglas:
        //    - Uses compacted text if PDF has text (>= 80 chars), else sends native PDF directly!
        if (geminiKey.trim()) {
          try {
            let aiRes =
              rawText.trim().length >= 80
                ? await parseReportWithGemini(rawText, file.name, catalogIndex, geminiModel, geminiKey)
                : null;

            if ((!aiRes || aiRes.orders.length === 0) && isPdf) {
              aiRes = await parsePdfOrImageWithGemini(file, catalogIndex, geminiModel, geminiKey);
            }

            if (aiRes && aiRes.orders.length > 0) {
              added.push({
                id: `b-${Date.now()}-${Math.random()}`,
                fileName: file.name,
                mode: 'GEMINI_AI',
                orderCount: aiRes.orders.length,
                totalKg: +aiRes.orders.reduce((a, b) => a + b.pesoKg, 0).toFixed(2),
                tokensUsed: aiRes.tokensUsed,
                warnings: aiRes.warnings,
                orders: aiRes.orders,
              });
              continue;
            }
          } catch (aiErr) {
            onNotify(
              aiErr instanceof Error ? aiErr.message : `Error Gemini leyendo ${file.name}`,
              'error'
            );
            continue;
          }
        }

        onNotify(
          isPdf && rawText.trim().length < 80
            ? `"${file.name}" parece un PDF escaneado (imagen). Configura tu API Key en "Configurar IA Gemini" para leerlo automáticamente.`
            : `No se detectaron pedidos en "${file.name}". Si es un formato no estándar, configura tu API Key en "Configurar IA Gemini" para lectura inteligente.`,
          'error'
        );
      }

      if (added.length > 0) {
        const nextBatches = [...batches, ...added];
        runSimulation(nextBatches);
        const totalLoaded = added.reduce((a, b) => a + b.orderCount, 0);
        const aiTokens = added.reduce((a, b) => a + (b.tokensUsed || 0), 0);
        onNotify(
          aiTokens > 0
            ? `${totalLoaded} pedidos procesados con Gemini (${aiTokens.toLocaleString()} tokens).`
            : `${totalLoaded} pedidos cargados localmente (0 tokens).`
        );
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Error al procesar archivo.', 'error');
    } finally {
      setParsing(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handlePasteSubmit = async (useGeminiDirectly: boolean) => {
    if (!pasteText.trim()) return;
    setParsing(true);
    try {
      let batch: LoadedBatch | null = null;
      if (!useGeminiDirectly) {
        const local = parsePastedText(pasteText, pasteLabel || 'Texto_Pegado', catalogIndex);
        if (local.orders.length > 0) {
          batch = {
            id: `paste-${Date.now()}`,
            fileName: pasteLabel || 'Texto_Pegado',
            mode: 'S4US_LOCAL',
            orderCount: local.orders.length,
            totalKg: +local.orders.reduce((a, b) => a + b.pesoKg, 0).toFixed(2),
            warnings: local.warnings,
            orders: local.orders,
          };
        }
      }

      if (!batch && (useGeminiDirectly || geminiKey.trim())) {
        const ai = await parseReportWithGemini(
          pasteText,
          pasteLabel || 'Texto_Pegado',
          catalogIndex,
          geminiModel,
          geminiKey
        );
        if (ai.orders.length > 0) {
          batch = {
            id: `paste-ai-${Date.now()}`,
            fileName: pasteLabel || 'Texto_Pegado',
            mode: 'GEMINI_AI',
            orderCount: ai.orders.length,
            totalKg: +ai.orders.reduce((a, b) => a + b.pesoKg, 0).toFixed(2),
            tokensUsed: ai.tokensUsed,
            warnings: ai.warnings,
            orders: ai.orders,
          };
        }
      }

      if (batch) {
        runSimulation([...batches, batch]);
        setShowPasteModal(false);
        setPasteText('');
        onNotify(
          batch.tokensUsed
            ? `${batch.orderCount} pedidos extraídos con Gemini (${batch.tokensUsed.toLocaleString()} tokens).`
            : `${batch.orderCount} pedidos leídos localmente (0 tokens).`
        );
      } else {
        onNotify(
          'No se detectaron pedidos en el texto pegado. Prueba activar Gemini IA o verifica el formato.',
          'error'
        );
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Error leyendo texto.', 'error');
    } finally {
      setParsing(false);
    }
  };

  // Manual route reassignment — recalculates BOTH source & target routes cleanly (fixes stale title bug!)
  const handleMoveOrderToRoute = (nroPedido: string, targetRouteId: string) => {
    const order = orders.find((o) => o.nroPedido === nroPedido);
    if (!order || order.rutaAsignada === targetRouteId) return;

    const nextRoutes = routes.map((r) => {
      if (r.id === order.rutaAsignada) {
        const remaining = r.orders.filter((o) => o.nroPedido !== nroPedido);
        return recalculateRouteStats(
          { ...r, orders: remaining },
          fleet,
          zonesByCode,
          effectiveSettings,
          predictiveModel
        );
      }
      if (r.id === targetRouteId) {
        const added = [...r.orders, { ...order, rutaAsignada: targetRouteId }];
        return recalculateRouteStats(
          { ...r, orders: added },
          fleet,
          zonesByCode,
          effectiveSettings,
          predictiveModel
        );
      }
      return r;
    });

    const nextOrders = orders.map((o) =>
      o.nroPedido === nroPedido ? { ...o, rutaAsignada: targetRouteId } : o
    );
    setRoutes(nextRoutes);
    setOrders(nextOrders);
    onNotify(`Pedido ${nroPedido} reasignado a ${targetRouteId} (métricas y LIFO actualizados).`);
  };

  const handleRemoveOrderFromRoute = (nroPedido: string) => {
    const order = orders.find((o) => o.nroPedido === nroPedido);
    if (!order || order.rutaAsignada === 'SIN_RUTA') return;
    const prevRouteId = order.rutaAsignada;

    const nextRoutes = routes.map((r) => {
      if (r.id !== prevRouteId) return r;
      const remaining = r.orders.filter((o) => o.nroPedido !== nroPedido);
      return recalculateRouteStats(
        { ...r, orders: remaining },
        fleet,
        zonesByCode,
        effectiveSettings,
        predictiveModel
      );
    });
    const nextOrders = orders.map((o) =>
      o.nroPedido === nroPedido ? { ...o, rutaAsignada: 'SIN_RUTA' } : o
    );
    setRoutes(nextRoutes);
    setOrders(nextOrders);
    onNotify(`Pedido ${nroPedido} quitado de ${prevRouteId} (enviado a Pedidos Sin Ruta).`);
  };

  const handleAddOrdersToRoute = (nroPedidos: string[], targetRouteId: string) => {
    const uniqueNros = new Set(nroPedidos);
    const ordersToAdd = orders.filter(
      (o) => uniqueNros.has(o.nroPedido) && o.rutaAsignada !== targetRouteId
    );
    if (ordersToAdd.length === 0) return;

    const affectedSourceRoutes = new Set(
      ordersToAdd.map((o) => o.rutaAsignada).filter((id) => id && id !== 'SIN_RUTA')
    );

    const nextRoutes = routes.map((r) => {
      if (r.id === targetRouteId) {
        const existingNros = new Set(r.orders.map((o) => o.nroPedido));
        const toAppend = ordersToAdd
          .filter((o) => !existingNros.has(o.nroPedido))
          .map((o) => ({ ...o, rutaAsignada: targetRouteId }));
        return recalculateRouteStats(
          { ...r, orders: [...r.orders, ...toAppend] },
          fleet,
          zonesByCode,
          effectiveSettings,
          predictiveModel
        );
      }
      if (affectedSourceRoutes.has(r.id)) {
        const remaining = r.orders.filter((o) => !uniqueNros.has(o.nroPedido));
        return recalculateRouteStats(
          { ...r, orders: remaining },
          fleet,
          zonesByCode,
          effectiveSettings,
          predictiveModel
        );
      }
      return r;
    });

    const nextOrders = orders.map((o) =>
      uniqueNros.has(o.nroPedido) ? { ...o, rutaAsignada: targetRouteId } : o
    );
    setRoutes(nextRoutes);
    setOrders(nextOrders);
    onNotify(
      ordersToAdd.length === 1
        ? `Pedido ${ordersToAdd[0].nroPedido} agregado a ${targetRouteId}.`
        : `${ordersToAdd.length} pedidos agregados a ${targetRouteId} (métricas y LIFO actualizados).`
    );
  };

  const handleChangeRouteTruck = (routeId: string, nextPlaca: string) => {
    const nextRoutes = routes.map((r) => {
      if (r.id !== routeId) return r;
      const recalculated = recalculateRouteStats(
        { ...r, camionPlaca: nextPlaca || null },
        fleet,
        zonesByCode,
        effectiveSettings,
        predictiveModel
      );
      const matched = drivers.find(
        (d) => normSearch(d.nombre) === normSearch(recalculated.chofer)
      );
      return { ...recalculated, choferId: matched && matched.id > 0 ? matched.id : null };
    });
    setRoutes(nextRoutes);
  };

  const handleChangeRouteDriver = (
    routeId: string,
    selection: { id: number | null; nombre: string }
  ) => {
    setRoutes((prev) =>
      prev.map((r) =>
        r.id === routeId ? { ...r, choferId: selection.id, chofer: selection.nombre } : r
      )
    );
    if (confirmModalRoute && confirmModalRoute.id === routeId) {
      setConfirmModalRoute((prev) =>
        prev ? { ...prev, choferId: selection.id, chofer: selection.nombre } : null
      );
    }
  };

  const assignedDriversInSim = useMemo(() => {
    const m = new Map<string, string>();
    routes.forEach((r) => {
      const k = normSearch(r.chofer);
      if (k && k !== 'SIN CHOFER' && k !== 'RETIRO EN PLANTA') {
        m.set(k, r.id);
      }
    });
    return m;
  }, [routes]);

  const handleCreateManualRoute = () => {
    const newId = getNextSequentialRouteId(routes);
    const blank: SimRoute = {
      id: newId,
      zonaCodigo: 'Z-01',
      zonaLabel: 'Ruta Manual',
      corredor: 'Sin pedidos asignados',
      perfilTermico: 'SECO',
      camionPlaca: null,
      vehiculo: 'SIN ASIGNAR',
      carroceria: '-',
      clasificacion: '-',
      chofer: 'SIN CHOFER',
      capacidadKg: 0,
      orders: [],
      lifoLoadSequence: [],
      unloadSequence: [],
      totalPedidos: 0,
      totalClientes: 0,
      totalCajas: 0,
      pesoTotalKg: 0,
      totalMonto: 0,
      ocupacionPct: 0,
      alertaCapacidad: 'SIN_CAMION',
      justificacion: 'Ruta creada manualmente. Asigna pedidos desde el Cuadro de Detalle.',
      esManual: true,
      estimatedDistanceKm: 0,
      estimatedDrivingMin: 0,
      estimatedServiceMin: 0,
      estimatedTotalMin: 0,
      estimatedFinishLabel: '-',
      workdayAlert: 'OK',
    };
    setRoutes((prev) => [...prev, blank]);
    onNotify(`Ruta manual ${newId} creada. Reasigna pedidos desde el Cuadro de Detalle.`);
  };

  const handleConfirmSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!confirmModalRoute) return;
    setConfirming(true);
    try {
      const saved = await onConfirmRoute(
        confirmModalRoute,
        confirmCoord,
        confirmDate,
        confirmNotes
      );
      // Remove confirmed orders & route from active simulation queue
      const confirmedSet = new Set(confirmModalRoute.orders.map((o) => o.nroPedido));
      const remainingRoutes = routes.filter((r) => r.id !== confirmModalRoute.id);
      const remainingOrders = orders.filter((o) => !confirmedSet.has(o.nroPedido));
      setRoutes(remainingRoutes);
      setOrders(remainingOrders);
      setConfirmModalRoute(null);
      setConfirmNotes('');
      setSharedConfirmedRoute(saved);
      onNotify(
        `Ruta ${saved.codigo_registro} confirmada en Supabase. Camión ${
          saved.camion_placa || 'Retiro'
        } sincronizado automáticamente.`
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Error al confirmar ruta.', 'error');
    } finally {
      setConfirming(false);
    }
  };

  // KPI metrics
  const kpis = useMemo(() => {
    const totalPedidos = orders.length;
    const totalCajas = orders.reduce((a, b) => a + b.cajas, 0);
    const totalKg = orders.reduce((a, b) => a + b.pesoKg, 0);
    const gpsExact = orders.filter((o) => o.gpsSource === 'CLIENT_GPS').length;
    const outliers = orders.filter((o) => o.esOutlier).length;
    return {
      totalPedidos,
      totalCajas,
      totalKg,
      gpsPct: totalPedidos > 0 ? Math.round((gpsExact / totalPedidos) * 100) : 0,
      outliers,
    };
  }, [orders]);

  const sixSigmaKPIs = useMemo(
    () => computeSixSigmaKPIsForRoutes(routes, zones),
    [routes, zones]
  );

  const assignedPlacasMap = useMemo(() => {
    const m = new Map<string, string>();
    routes.forEach((r) => {
      if (r.camionPlaca) m.set(r.camionPlaca, r.id);
    });
    return m;
  }, [routes]);

  // Options for Smart Multi-Select Filters (Routes & Detail Table)
  const simZoneOptions = useMemo(() => {
    const counts = new Map<string, number>();
    routes.forEach((r) => counts.set(r.zonaCodigo, (counts.get(r.zonaCodigo) || 0) + 1));
    return zones
      .filter((z) => counts.has(z.codigo))
      .map((z) => ({
        value: z.codigo,
        label: `${z.codigo} · ${z.etiqueta_corta}`,
        count: counts.get(z.codigo) || 0,
      }));
  }, [routes, zones]);

  const simVendorOptions = useMemo(() => {
    const counts = new Map<string, number>();
    orders.forEach((o) => {
      const v = (o.vendedor || 'SIN VENDEDOR').trim();
      counts.set(v, (counts.get(v) || 0) + 1);
    });
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([value, count]) => ({ value, label: value, count }));
  }, [orders]);

  const simDriverOptions = useMemo(() => {
    const counts = new Map<string, number>();
    routes.forEach((r) => {
      const drv = (r.chofer || 'SIN CHOFER').trim();
      counts.set(drv, (counts.get(drv) || 0) + 1);
    });
    return Array.from(counts.entries())
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([value, count]) => ({ value, label: value, count }));
  }, [routes]);

  const filteredRoutes = useMemo(() => {
    const q = normSearch(simSearch);
    return routes.filter((r) => {
      if (simZones.length > 0 && !simZones.includes(r.zonaCodigo)) return false;
      if (simThermals.length > 0 && !simThermals.includes(r.perfilTermico)) return false;
      if (simAlerts.length > 0 && !simAlerts.includes(r.alertaCapacidad)) return false;
      if (simDrivers.length > 0 && !simDrivers.includes((r.chofer || 'SIN CHOFER').trim())) {
        return false;
      }
      if (
        simVendors.length > 0 &&
        !r.orders.some((o) => simVendors.includes((o.vendedor || 'SIN VENDEDOR').trim()))
      ) {
        return false;
      }
      if (q) {
        const hitRoute =
          normSearch(r.id).includes(q) ||
          normSearch(r.zonaCodigo).includes(q) ||
          normSearch(r.zonaLabel).includes(q) ||
          normSearch(r.corredor).includes(q) ||
          normSearch(r.chofer).includes(q) ||
          normSearch(r.camionPlaca || '').includes(q) ||
          normSearch(r.vehiculo).includes(q);
        const hitOrder = r.orders.some(
          (o) =>
            normSearch(o.nroPedido).includes(q) ||
            normSearch(o.cliente).includes(q) ||
            normSearch(o.vendedor).includes(q) ||
            normSearch(o.displayCity).includes(q) ||
            normSearch(o.codCliente).includes(q)
        );
        if (!hitRoute && !hitOrder) return false;
      }
      return true;
    });
  }, [routes, simSearch, simZones, simThermals, simAlerts, simDrivers, simVendors]);

  const simFilterChips = useMemo<FilterChipItem[]>(() => {
    const chips: FilterChipItem[] = [];
    if (simSearch.trim()) {
      chips.push({
        key: 'sim-q',
        group: 'Buscar',
        label: simSearch.trim(),
        onRemove: () => setSimSearch(''),
      });
    }
    simZones.forEach((z) =>
      chips.push({
        key: `sz-${z}`,
        group: 'Zona',
        label: z,
        onRemove: () => setSimZones((p) => p.filter((x) => x !== z)),
      })
    );
    simVendors.forEach((v) =>
      chips.push({
        key: `sv-${v}`,
        group: 'Vendedor',
        label: v,
        onRemove: () => setSimVendors((p) => p.filter((x) => x !== v)),
      })
    );
    simDrivers.forEach((d) =>
      chips.push({
        key: `sd-${d}`,
        group: 'Chofer',
        label: d,
        onRemove: () => setSimDrivers((p) => p.filter((x) => x !== d)),
      })
    );
    simThermals.forEach((t) =>
      chips.push({
        key: `st-${t}`,
        group: 'Térmico',
        label: t,
        onRemove: () => setSimThermals((p) => p.filter((x) => x !== t)),
      })
    );
    simAlerts.forEach((a) =>
      chips.push({
        key: `sa-${a}`,
        group: 'Alerta',
        label: ALERT_BADGE[a as SimRoute['alertaCapacidad']]?.label || a,
        onRemove: () => setSimAlerts((p) => p.filter((x) => x !== a)),
      })
    );
    return chips;
  }, [simSearch, simZones, simVendors, simDrivers, simThermals, simAlerts]);

  const filteredDetailOrders = useMemo(() => {
    const q = normSearch(detailSearch);
    return orders.filter((o) => {
      if (detailZones.length > 0 && !detailZones.includes(o.zonaCodigo)) return false;
      if (
        detailVendors.length > 0 &&
        !detailVendors.includes((o.vendedor || 'SIN VENDEDOR').trim())
      ) {
        return false;
      }
      if (detailThermals.length > 0 && !detailThermals.includes(o.perfilTermico)) return false;
      if (detailRoutes.length > 0 && !detailRoutes.includes(o.rutaAsignada)) return false;
      if (detailGpsSources.length > 0 && !detailGpsSources.includes(o.gpsSource)) return false;
      if (
        q &&
        !(
          normSearch(o.nroPedido).includes(q) ||
          normSearch(o.cliente).includes(q) ||
          normSearch(o.codCliente).includes(q) ||
          normSearch(o.vendedor).includes(q) ||
          normSearch(o.displayCity).includes(q) ||
          normSearch(o.rutaAsignada).includes(q) ||
          normSearch(o.archivoOrigen).includes(q)
        )
      ) {
        return false;
      }
      return true;
    });
  }, [
    orders,
    detailSearch,
    detailZones,
    detailVendors,
    detailThermals,
    detailRoutes,
    detailGpsSources,
  ]);

  const detailFilterChips = useMemo<FilterChipItem[]>(() => {
    const chips: FilterChipItem[] = [];
    if (detailSearch.trim()) {
      chips.push({
        key: 'dq',
        group: 'Buscar',
        label: detailSearch.trim(),
        onRemove: () => setDetailSearch(''),
      });
    }
    detailZones.forEach((z) =>
      chips.push({
        key: `dz-${z}`,
        group: 'Zona',
        label: z,
        onRemove: () => setDetailZones((p) => p.filter((x) => x !== z)),
      })
    );
    detailVendors.forEach((v) =>
      chips.push({
        key: `dv-${v}`,
        group: 'Vendedor',
        label: v,
        onRemove: () => setDetailVendors((p) => p.filter((x) => x !== v)),
      })
    );
    detailThermals.forEach((t) =>
      chips.push({
        key: `dt-${t}`,
        group: 'Térmico',
        label: t,
        onRemove: () => setDetailThermals((p) => p.filter((x) => x !== t)),
      })
    );
    detailRoutes.forEach((r) =>
      chips.push({
        key: `dr-${r}`,
        group: 'Ruta',
        label: r,
        onRemove: () => setDetailRoutes((p) => p.filter((x) => x !== r)),
      })
    );
    detailGpsSources.forEach((g) =>
      chips.push({
        key: `dg-${g}`,
        group: 'GPS',
        label: g === 'CLIENT_GPS' ? 'GPS Exacto' : g === 'CITY_FALLBACK' ? 'Ciudad' : 'Sin GPS',
        onRemove: () => setDetailGpsSources((p) => p.filter((x) => x !== g)),
      })
    );
    return chips;
  }, [detailSearch, detailZones, detailVendors, detailThermals, detailRoutes, detailGpsSources]);

  const pickingSummary = useMemo(() => aggregateProductsByRoute(routes), [routes]);

  // High-speed virtualization/pagination for Route Cards & Detail Table so switching routes
  // (e.g. RUTA 1 -> RUTA 2 -> RUTA 3 with 200+ routes) responds instantaneously (< 10 ms!)
  const routesByIdMap = useMemo(() => {
    const m = new Map<string, SimRoute>();
    routes.forEach((r) => m.set(r.id, r));
    return m;
  }, [routes]);

  const focusedRoutesList = useMemo(() => {
    if (selectedMapRoute !== 'ALL') {
      const exact = filteredRoutes.find((r) => r.id === selectedMapRoute) || routesByIdMap.get(selectedMapRoute);
      return exact ? [exact] : filteredRoutes;
    }
    return filteredRoutes;
  }, [filteredRoutes, routesByIdMap, selectedMapRoute]);
  

  const activePmOrders = useMemo(() => {
    const pmOrderNros = new Set(
      batches
        .filter((b) => b.mode === 'PEDIDOS_MANUALES')
        .flatMap((b) => b.orders.map((o) => o.nroPedido))
    );
    if (pmOrderNros.size === 0) return [];
    return filteredRoutes.flatMap((r) =>
      r.orders.filter((o) => pmOrderNros.has(o.nroPedido))
    );
  }, [batches, filteredRoutes]);


  const totalRoutePages = Math.max(1, Math.ceil(focusedRoutesList.length / ROUTES_PER_PAGE));
  const safeRoutePage = Math.min(routeCardsPage, totalRoutePages);
  const visibleCardRoutes = useMemo(() => {
    if (selectedMapRoute !== 'ALL') return focusedRoutesList;
    const start = (safeRoutePage - 1) * ROUTES_PER_PAGE;
    return focusedRoutesList.slice(start, start + ROUTES_PER_PAGE);
  }, [focusedRoutesList, safeRoutePage, selectedMapRoute]);

  const effectiveDetailOrders = useMemo(() => {
    if (selectedMapRoute !== 'ALL' && detailRoutes.length === 0) {
      return filteredDetailOrders.filter((o) => o.rutaAsignada === selectedMapRoute);
    }
    return filteredDetailOrders;
  }, [detailRoutes.length, filteredDetailOrders, selectedMapRoute]);

  const totalDetailPages = Math.max(1, Math.ceil(effectiveDetailOrders.length / DETAIL_ORDERS_PER_PAGE));
  const safeDetailPage = Math.min(detailTablePage, totalDetailPages);
  const paginatedDetailOrders = useMemo(() => {
    const start = (safeDetailPage - 1) * DETAIL_ORDERS_PER_PAGE;
    return effectiveDetailOrders.slice(start, start + DETAIL_ORDERS_PER_PAGE);
  }, [effectiveDetailOrders, safeDetailPage]);

  const groupedPaginatedOrders = useMemo(() => {
    const map = new Map<string, SimOrder[]>();
    for (const o of paginatedDetailOrders) {
      const arr = map.get(o.rutaAsignada) || [];
      arr.push(o);
      map.set(o.rutaAsignada, arr);
    }
    const out: Array<{ route: SimRoute; items: SimOrder[] }> = [];
    map.forEach((items, rId) => {
      const rt = routesByIdMap.get(rId);
      if (rt) out.push({ route: rt, items });
    });
    return out;
  }, [paginatedDetailOrders, routesByIdMap]);

  useEffect(() => {
    setRouteCardsPage(1);
    setDetailTablePage(1);
    setMovingOrderNro(null);
    setEditingTruckRouteId(null);
  }, [selectedMapRoute, simSearch, simZones, simVendors, simDrivers, simThermals, simAlerts]);

  useEffect(() => {
    setDetailTablePage(1);
  }, [detailSearch, detailZones, detailVendors, detailThermals, detailRoutes, detailGpsSources]);

  const redistributionSuggestions = useMemo(
    () => computeRedistributionSuggestions(routes, fleet, zones, effectiveSettings),
    [routes, fleet, zones, effectiveSettings]
  );

  const handleApplySuggestion = (sug: (typeof redistributionSuggestions)[number]) => {
    const res = applyRedistributionSuggestion(
      sug,
      routes,
      orders,
      fleet,
      zones,
      effectiveSettings
    );
    setRoutes(res.routes);
    setOrders(res.orders);
    onNotify(res.summary);
  };

  const driverAppUrl = `${window.location.origin}/?chofer=app`;

  const handleCopyDriverAppLink = async () => {
    try {
      await navigator.clipboard.writeText(driverAppUrl);
      onNotify('Link de la App Offline de Choferes copiado al portapapeles.');
    } catch {
      onNotify(`Copia este link: ${driverAppUrl}`);
    }
  };

  const handleOpenRouteDriverPreview = (r: SimRoute) => {
    const key = `${r.id}-${Date.now()}`;
    const windowByKey = new Map(
      (r.stopWindows || []).map((w) => [w.clientKey, `${w.etaStartLabel}–${w.etaEndLabel}`])
    );
    const payload: DriverPreviewPayload = {
      route: {
        codigo_registro: `PREV-${r.id}`,
        codigo_sim: r.id,
        fecha_despacho: new Date().toISOString().slice(0, 10),
        zona_codigo: r.zonaCodigo,
        camion_placa: r.camionPlaca,
        chofer: r.chofer,
        coordinador: userName,
        perfil_termico: r.perfilTermico,
        total_pedidos: r.totalPedidos,
        total_clientes: r.totalClientes,
        total_cajas: r.totalCajas,
        peso_total_kg: r.pesoTotalKg,
        estado: 'CONFIRMADA',
        aceptada_chofer: false,
      },
      stops: r.unloadSequence.map((o, idx) => ({
        pedido_id: idx + 1,
        nro_pedido: o.nroPedido,
        cod_cliente: o.codCliente,
        cliente: o.cliente,
        ciudad: o.displayCity,
        zona_codigo: o.zonaCodigo,
        cajas: o.cajas,
        peso_kg: o.pesoKg,
        perfil_termico: o.perfilTermico,
        orden_lifo: r.unloadSequence.length - idx,
        estado: 'EN_RUTA',
        gps_estado: 'PENDIENTE',
        gps_verificado_chofer: false,
        gps_lat_llegada: null,
        gps_lng_llegada: null,
        gps_distancia_m: null,
        gps_validado_at: null,
        telefono: o.telefono,
        rif_cedula: o.rifCedula,
        latitud: o.latitud,
        longitud: o.longitud,
        gps_source: o.gpsSource,
        ventana_eta: windowByKey.get(getClientKey(o)) || null,
      })),
    };
    localStorage.setItem(`codi_driver_preview_${key}`, JSON.stringify(payload));
    window.open(`${window.location.origin}/?chofer_preview=${encodeURIComponent(key)}`, '_blank');
  };

  const whatsappDriverAppHref = `https://wa.me/?text=${encodeURIComponent(
    `🚚 *App Offline de Choferes — Codizulca*\nAbre este enlace en tu celular e instálala en tu pantalla de inicio para ver tu ruta diaria, el croquis GPS y trabajar sin internet:\n${driverAppUrl}`
  )}`;

  return (
    <div className="space-y-5">
      {/* Top Dropzone + Driver Offline App Share Bar */}
      <div className="bg-white rounded-2xl border border-neutral-200 shadow-sm overflow-hidden no-print">
        <div className="px-4 py-3 bg-[#0D0F12] text-white flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-2">
            <UploadCloud className="w-4 h-4 text-[#E53935] shrink-0" />
            <h2 className="font-bold text-sm">
              Carga de Reportes (PDF S4us / Pedidos Manuales / Excel)
            </h2>
          </div>

          {/* Direct External Link for Drivers Offline PWA */}
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => void handleCopyDriverAppLink()}
              className="px-3 py-1.5 rounded-xl bg-[#C00A14] hover:bg-[#9B070F] text-white text-xs font-extrabold flex items-center gap-1.5 shadow-sm cursor-pointer transition whitespace-nowrap"
              title={driverAppUrl}
            >
              <Smartphone className="w-3.5 h-3.5" />
              Copiar Link App Choferes (Offline)
            </button>
            <a
              href={whatsappDriverAppHref}
              target="_blank"
              rel="noreferrer"
              className="px-2.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1 whitespace-nowrap transition"
            >
              <Share2 className="w-3.5 h-3.5" />
              WhatsApp
            </a>
            <a
              href={driverAppUrl}
              target="_blank"
              rel="noreferrer"
              className="px-2.5 py-1.5 rounded-xl bg-white/10 hover:bg-white/20 border border-white/20 text-white text-xs font-bold flex items-center gap-1 whitespace-nowrap transition"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              Abrir App
            </a>
          </div>
        </div>

        {/* Drag & Drop Area */}
        <div className="p-4">
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragging(false);
              if (e.dataTransfer.files?.length) void processFiles(e.dataTransfer.files);
            }}
            onClick={() => fileInputRef.current?.click()}
            className={`rounded-2xl border-2 border-dashed p-6 text-center transition cursor-pointer ${
              isDragging
                ? 'border-[#C00A14] bg-red-50/70'
                : 'border-neutral-300 hover:border-[#C00A14] hover:bg-neutral-50'
            }`}
          >
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept=".pdf,.xlsx,.xls,.csv,.txt,.png,.jpg,.jpeg,.webp"
              onChange={(e) => {
                if (e.target.files?.length) void processFiles(e.target.files);
              }}
              className="hidden"
            />
            <div className="w-11 h-11 rounded-2xl bg-[#0D0F12] text-white mx-auto flex items-center justify-center mb-2.5">
              <UploadCloud className="w-5 h-5 text-[#E53935]" />
            </div>
            <div className="text-sm font-extrabold text-[#0D0F12]">
              {parsing
                ? 'Procesando PDF/Excel y cruzando con base GPS de 2,430 clientes...'
                : 'Arrastra aquí tus archivos PDF (S4us, Zeus o escaneados), Excel (.xlsx), CSV o fotos'}
            </div>
            <p className="text-xs text-neutral-500 mt-1">
              Soporte PDF nativo (texto local 0 tokens + PDF escaneado con Gemini Flash) · Múltiples
              archivos a la vez
            </p>
          </div>

          {/* Quick Actions & Pedidos Manuales Auto-Cutoff Bar */}
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={syncingPm}
                onClick={() => void syncTodayInvoicedFromPm(false)}
                className="px-3.5 py-2 rounded-xl bg-[#C00A14] hover:bg-[#9B070F] disabled:opacity-60 text-white text-xs font-extrabold flex items-center gap-1.5 shadow-sm cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${syncingPm ? 'animate-spin' : ''}`} />
                {syncingPm
                                    ? 'Importando pedidos...'
                  : 'Enrutar Aprobados CxC (Pedidos Manuales)'}
              </button>
              <button
                type="button"
                onClick={() => setShowPasteModal(true)}
                className="px-3 py-2 rounded-xl border border-neutral-300 hover:border-[#0D0F12] text-xs font-bold text-neutral-700 flex items-center gap-1.5 cursor-pointer"
              >
                <ClipboardPaste className="w-3.5 h-3.5 text-[#C00A14]" />
                Pegar Reporte / Tabla
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {pmConfigured && canOperate && (
                <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-neutral-100 border border-neutral-200 text-xs">
                  <Clock className="w-3.5 h-3.5 text-[#C00A14] shrink-0" />
                  <label className="inline-flex items-center gap-1.5 font-bold text-[#0D0F12] cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={autoCutoffEnabled}
                      onChange={(e) => {
                        setAutoCutoffEnabled(e.target.checked);
                        localStorage.setItem('codi_auto_cutoff_enabled', String(e.target.checked));
                      }}
                      className="accent-[#C00A14]"
                    />
                    Cierre auto:
                  </label>
                  <input
                    type="time"
                    value={autoCutoffTime}
                    onChange={(e) => {
                      setAutoCutoffTime(e.target.value);
                      localStorage.setItem('codi_auto_cutoff_time', e.target.value);
                    }}
                    className="px-1.5 py-0.5 rounded-lg border border-neutral-300 bg-white font-bold text-[#0D0F12] text-xs"
                    title="Hora de generación automática diaria desde Pedidos Manuales (ej. 21:00 = 9:00 PM)"
                  />
                </div>
              )}

              {batches.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setBatches([]);
                    setRoutes([]);
                    setOrders([]);
                  }}
                  className="px-3 py-1.5 rounded-xl text-xs font-bold text-red-700 hover:bg-red-50 flex items-center gap-1 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Limpiar Simulación
                </button>
              )}
            </div>
          </div>

          {/* Loaded Batch Chips */}
          {batches.length > 0 && (
            <div className="mt-3 pt-3 border-t border-neutral-200 flex flex-wrap gap-2">
              {batches.map((b) => (
                <div
                  key={b.id}
                  className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-neutral-100 border border-neutral-200 text-xs"
                >
                  <span className="font-bold text-[#0D0F12]">{b.fileName}</span>
                  <span className="text-neutral-600">
                    {b.orderCount} ped · {b.totalKg.toLocaleString()} kg
                  </span>
                  <span
                    className={`px-1.5 py-0.5 rounded-md text-[10px] font-bold ${
                      b.mode === 'GEMINI_AI'
                        ? 'bg-purple-100 text-purple-800'
                        : b.mode === 'PEDIDOS_MANUALES'
                        ? 'bg-red-100 text-[#C00A14]'
                        : 'bg-emerald-100 text-emerald-800'
                    }`}
                  >
                    {b.mode === 'GEMINI_AI'
                      ? `Gemini ${b.tokensUsed?.toLocaleString() || 0} tok`
                      : b.mode === 'PEDIDOS_MANUALES'
                      ? 'Pedidos Manuales'
                      : b.mode === 'SAMPLE'
                      ? 'GPS Real'
                      : 'Local 0 tok'}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      const next = batches.filter((x) => x.id !== b.id);
                      runSimulation(next);
                    }}
                    className="text-neutral-400 hover:text-[#C00A14] cursor-pointer"
                    title="Quitar lote"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Empty State */}
      {orders.length === 0 && (
        <div className="bg-white rounded-2xl border border-neutral-200 p-10 text-center">
          <div className="w-14 h-14 rounded-2xl bg-red-50 text-[#C00A14] mx-auto flex items-center justify-center mb-3">
            <Package className="w-7 h-7" />
          </div>
          <h3 className="text-lg font-extrabold text-[#0D0F12]">
            Listo para enrutar tus pedidos facturados del día
          </h3>
          <p className="text-sm text-neutral-500 max-w-lg mx-auto mt-1">
            Haz clic en <b>Enrutar Facturados de Hoy (Pedidos Manuales)</b>, abre <b>Auditoría</b>{' '}
            para consultar fechas anteriores, o arrastra tus reportes PDF/Excel de S4us/Zeus. Con el{' '}
            <b>Cierre auto ({autoCutoffTime})</b> activo, las rutas del día se generan
            automáticamente al terminar facturación.
          </p>
        </div>
      )}

      {/* Active Simulation Dashboard */}
      {orders.length > 0 && (
        <>
          {/* KPI Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
            <div className="bg-white rounded-2xl border border-neutral-200 p-3.5">
              <div className="text-[11px] font-bold uppercase text-neutral-500">Pedidos</div>
              <div className="text-2xl font-extrabold text-[#0D0F12] mt-0.5">
                {kpis.totalPedidos}
              </div>
            </div>
            <div className="bg-white rounded-2xl border border-neutral-200 p-3.5">
              <div className="text-[11px] font-bold uppercase text-neutral-500">Rutas</div>
              <div className="text-2xl font-extrabold text-[#C00A14] mt-0.5">{routes.length}</div>
            </div>
            <div className="bg-white rounded-2xl border border-neutral-200 p-3.5">
              <div className="text-[11px] font-bold uppercase text-neutral-500">Cajas</div>
              <div className="text-2xl font-extrabold text-[#0D0F12] mt-0.5">
                {kpis.totalCajas.toLocaleString()}
              </div>
            </div>
            <div className="bg-white rounded-2xl border border-neutral-200 p-3.5">
              <div className="text-[11px] font-bold uppercase text-neutral-500">Peso Total</div>
              <div className="text-2xl font-extrabold text-[#0D0F12] mt-0.5">
                {(kpis.totalKg / 1000).toFixed(2)} T
              </div>
              <div className="text-[11px] text-neutral-500">
                {kpis.totalKg.toLocaleString()} kg
              </div>
            </div>
            <div className="bg-white rounded-2xl border border-emerald-200 p-3.5">
              <div className="text-[11px] font-bold uppercase text-emerald-700">GPS Exacto</div>
              <div className="text-2xl font-extrabold text-emerald-700 mt-0.5">{kpis.gpsPct}%</div>
              <div className="text-[11px] text-neutral-500">Base 2,430 clientes</div>
            </div>
            <div className="bg-[#0D0F12] text-white rounded-2xl p-3.5">
              <div className="text-[11px] font-bold uppercase text-neutral-400">
                Tope Paradas
              </div>
              <div className="text-2xl font-extrabold text-white mt-0.5">
                {routingSettings.maxStopsPerTruck}
              </div>
              <div className="text-[11px] text-[#E53935] font-semibold">
                {kpis.outliers > 0 ? `${kpis.outliers} outliers detect.` : 'Límite estricto activo'}
              </div>
            </div>
          </div>

          {/* Motor VRP Lean Six Sigma · Heijunka & Poka-Yoke KPIs */}
          {sixSigmaKPIs.totalRoutes > 0 && (
            <div className="bg-white rounded-2xl border border-neutral-200 px-4 py-3 shadow-xs flex flex-wrap items-center justify-between gap-3 no-print">
              <div className="flex items-center gap-2">
                <span className="px-2 py-0.5 rounded-full bg-[#0D0F12] text-white text-[10px] font-extrabold uppercase tracking-wider">
                  VRP Lean · Heijunka
                </span>
                <span className="text-xs font-bold text-neutral-600">
                  Sweep Angular + Clarke-Wright + 2-opt/Or-opt + LIFO
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2 sm:gap-3 text-xs">
                <div className="px-2.5 py-1 rounded-xl bg-neutral-50 border border-neutral-200">
                  <span className="text-[10px] font-bold uppercase text-neutral-500 mr-1.5">
                    Utilización Prom.
                  </span>
                  <span
                    className={`font-extrabold ${
                      sixSigmaKPIs.avgUtilizationPct >= 75 && sixSigmaKPIs.avgUtilizationPct <= 95
                        ? 'text-emerald-700'
                        : 'text-[#0D0F12]'
                    }`}
                  >
                    {sixSigmaKPIs.avgUtilizationPct}%
                  </span>
                  <span className="text-[10px] text-neutral-400 ml-1">(piso 65% · meta 80%)</span>
                </div>
                <div className="px-2.5 py-1 rounded-xl bg-neutral-50 border border-neutral-200">
                  <span className="text-[10px] font-bold uppercase text-neutral-500 mr-1.5">
                    Balanceo Heijunka σ
                  </span>
                  <span
                    className={`font-extrabold ${
                      sixSigmaKPIs.stdDevUtilizationPct <= 15
                        ? 'text-emerald-700'
                        : 'text-amber-700'
                    }`}
                  >
                    {sixSigmaKPIs.stdDevUtilizationPct}%
                  </span>
                </div>
                <div
                  className={`px-2.5 py-1 rounded-xl border ${
                    sixSigmaKPIs.maxUrbanAngularSpreadDeg <= VRP_CONFIG.MAX_ANGULAR_SPREAD_DEG
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                      : 'bg-amber-50 border-amber-300 text-amber-900'
                  }`}
                >
                  <span className="text-[10px] font-bold uppercase mr-1.5">Arco Urbano CEDI</span>
                  <span className="font-extrabold">
                    {sixSigmaKPIs.maxUrbanAngularSpreadDeg}°
                  </span>
                  <span className="text-[10px] opacity-80 ml-1">
                    (máx. {VRP_CONFIG.MAX_ANGULAR_SPREAD_DEG}°)
                  </span>
                </div>
                <div className="px-2.5 py-1 rounded-xl bg-neutral-50 border border-neutral-200">
                  <span className="text-[10px] font-bold uppercase text-neutral-500 mr-1.5">
                    Recorrido Est.
                  </span>
                  <span className="font-extrabold text-[#0D0F12]">
                    {sixSigmaKPIs.totalEstimatedKm.toLocaleString()} km
                  </span>
                </div>
              </div>
            </div>
          )}

          {/* Smart Search & Multi-Select Filter Bar (Routes, Drivers & Map) */}
          <div className="bg-white rounded-2xl border border-neutral-200 p-3.5 shadow-xs space-y-2.5 no-print">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-extrabold text-[#0D0F12]">
                <Filter className="w-4 h-4 text-[#C00A14]" />
                <span>Búsqueda Inteligente y Filtros Multiselección</span>
                <span className="px-2 py-0.5 rounded-full bg-neutral-100 border border-neutral-200 text-[11px] font-extrabold text-[#0D0F12]">
                  {filteredRoutes.length} de {routes.length} rutas
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {filteredRoutes.some((r) => r.orders.length > 0) && (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        const ok = openS4usRouteReportPrintWindow(filteredRoutes, {
                          coordinator: userName,
                        });
                        if (!ok) {
                          onNotify(
                            'Permite las ventanas emergentes en tu navegador para abrir el Reporte S4us.',
                            'error'
                          );
                        }
                      }}
                      className="px-2.5 py-1.5 rounded-xl bg-[#0D0F12] hover:bg-[#C00A14] text-white text-[11px] font-extrabold inline-flex items-center gap-1.5 shadow-xs cursor-pointer transition"
                      title="Abrir Reporte de Pedidos formato S4us (PDF horizontal, 1 ruta por hoja) para Facturación"
                    >
                      <Printer className="w-3.5 h-3.5" />
                      Reportes S4us ({filteredRoutes.filter((r) => r.orders.length > 0).length})
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        exportS4usRoutesExcel(filteredRoutes, { coordinator: userName })
                      }
                      className="px-2.5 py-1.5 rounded-xl border border-neutral-300 bg-white hover:border-[#0D0F12] text-[#0D0F12] text-[11px] font-extrabold inline-flex items-center gap-1.5 cursor-pointer transition"
                      title="Descargar Excel formato S4us (1 pestaña por ruta) para analistas de Facturación"
                    >
                      <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-700" />
                      Excel S4us
                    </button>
                    
                    {activePmOrders.length > 0 && (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            const ok = openPmBySellerPrintReport(activePmOrders, {
                              coordinator: userName,
                              sellerZones: sellerZoneMap,
                              zonesByCode,
                              subtitle: `Pedidos Manuales en rutas visibles (${activePmOrders.length} pedidos)`,
                            });
                            if (!ok) {
                              onNotify(
                                'Permite las ventanas emergentes en tu navegador para abrir el Reporte PM por Vendedor.',
                                'error'
                              );
                            }
                          }}
                          className="px-2.5 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-extrabold inline-flex items-center gap-1.5 shadow-xs cursor-pointer transition"
                          title="Abrir Reporte de Pedidos Manuales por Vendedor (PDF horizontal) con alertas de zonificación"
                        >
                          <Printer className="w-3.5 h-3.5" />
                          Reporte PM ({activePmOrders.length})
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            exportPmBySellerExcel(activePmOrders, {
                              coordinator: userName,
                              sellerZones: sellerZoneMap,
                              zonesByCode,
                            })
                          }
                          className="px-2.5 py-1.5 rounded-xl border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900 text-[11px] font-extrabold inline-flex items-center gap-1.5 cursor-pointer transition"
                          title="Descargar Excel de Pedidos Manuales por Vendedor (con validación de zona habitual)"
                        >
                          <FileSpreadsheet className="w-3.5 h-3.5 text-amber-700" />
                          Excel PM
                        </button>
                      </>
                    )}

                    
                    {canOperate && (
                      <button
                        type="button"
                        onClick={handleCreateManualRoute}
                        className="px-2.5 py-1.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-[11px] font-extrabold inline-flex items-center gap-1 shadow-xs cursor-pointer transition"
                        title="Abrir una nueva ruta manual vacía para conciliar carga"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        Nueva Ruta
                      </button>
                    )}

                  </>
                )}
                <div className="text-[11px] font-semibold text-neutral-500 flex items-center gap-1.5">
                  <Users className="w-3.5 h-3.5 text-[#C00A14]" />
                  Plantilla activa:{' '}
                  <b>
                    {drivers.filter((d) => d.activo !== false && d.estado === 'DISPONIBLE').length}/
                    {drivers.length} choferes disponibles
                  </b>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="relative flex-1 min-w-[230px]">
                <Search className="w-4 h-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={simSearch}
                  onChange={(e) => setSimSearch(e.target.value)}
                  placeholder="Buscar ruta, chofer, placa, cliente, pedido, vendedor o ciudad..."
                  className="w-full pl-9 pr-8 py-1.5 rounded-xl border border-neutral-300 bg-white text-xs text-[#0D0F12] focus:outline-none focus:border-[#C00A14]"
                />
                {simSearch && (
                  <button
                    type="button"
                    onClick={() => setSimSearch('')}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-neutral-400 hover:text-neutral-700 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              <MultiSelectDropdown
                label="Zonas"
                placeholder="Zonas (Multi)"
                selected={simZones}
                onChange={setSimZones}
                options={simZoneOptions}
              />

              <MultiSelectDropdown
                label="Vendedores"
                placeholder="Vendedores (Multi)"
                selected={simVendors}
                onChange={setSimVendors}
                options={simVendorOptions}
              />

              <MultiSelectDropdown
                label="Choferes"
                placeholder="Choferes (Multi)"
                selected={simDrivers}
                onChange={setSimDrivers}
                options={simDriverOptions}
              />

              <MultiSelectDropdown
                label="Térmico"
                placeholder="Térmico (Multi)"
                selected={simThermals}
                onChange={setSimThermals}
                options={[
                  {
                    value: 'FRIO',
                    label: 'FRIO',
                    count: routes.filter((r) => r.perfilTermico === 'FRIO').length,
                    dotColor: 'bg-sky-500',
                  },
                  {
                    value: 'SECO',
                    label: 'SECO',
                    count: routes.filter((r) => r.perfilTermico === 'SECO').length,
                    dotColor: 'bg-amber-500',
                  },
                  {
                    value: 'MIXTO',
                    label: 'MIXTO',
                    count: routes.filter((r) => r.perfilTermico === 'MIXTO').length,
                    dotColor: 'bg-purple-500',
                  },
                  {
                    value: 'CONGELADO',
                    label: 'CONGELADO',
                    count: routes.filter((r) => r.perfilTermico === 'CONGELADO').length,
                    dotColor: 'bg-indigo-500',
                  },
                ]}
              />

              <MultiSelectDropdown
                label="Capacidad"
                placeholder="Estado (Multi)"
                align="right"
                selected={simAlerts}
                onChange={setSimAlerts}
                options={[
                  {
                    value: 'OK',
                    label: 'ÓPTIMA',
                    count: routes.filter((r) => r.alertaCapacidad === 'OK').length,
                    dotColor: 'bg-emerald-500',
                  },
                  {
                    value: 'BAJA',
                    label: 'OCUP. BAJA',
                    count: routes.filter((r) => r.alertaCapacidad === 'BAJA').length,
                    dotColor: 'bg-amber-500',
                  },
                  {
                    value: 'SOBREPESO',
                    label: 'SOBREPESO',
                    count: routes.filter((r) => r.alertaCapacidad === 'SOBREPESO').length,
                    dotColor: 'bg-red-600',
                  },
                  {
                    value: 'SIN_CAMION',
                    label: 'SIN CAMIÓN',
                    count: routes.filter((r) => r.alertaCapacidad === 'SIN_CAMION').length,
                    dotColor: 'bg-red-500',
                  },
                  {
                    value: 'RETIRO',
                    label: 'RETIRO PLANTA',
                    count: routes.filter((r) => r.alertaCapacidad === 'RETIRO').length,
                    dotColor: 'bg-neutral-500',
                  },
                ]}
              />
            </div>

            <ActiveFilterChips
              chips={simFilterChips}
              onClearAll={() => {
                setSimSearch('');
                setSimZones([]);
                setSimVendors([]);
                setSimDrivers([]);
                setSimThermals([]);
                setSimAlerts([]);
              }}
            />
          </div>

          {/* Interactive GPS Route Map */}
          <RouteMap
            routes={filteredRoutes}
            selectedRouteId={selectedMapRoute}
            onSelectRoute={setSelectedMapRoute}
          />

          {/* Panel Inteligente de Sugerencias de Redistribución */}
          {redistributionSuggestions.length > 0 && (
            <div className="bg-white rounded-2xl border border-amber-300 shadow-sm overflow-hidden no-print">
              <div className="px-4 py-2.5 bg-[#0D0F12] text-white flex flex-wrap items-center justify-between gap-2 border-b-2 border-[#C00A14]">
                <div className="flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-[#E53935]" />
                  <h3 className="font-bold text-sm">
                    Sugerencias de Redistribución de Choferes y Rutas (
                    {redistributionSuggestions.length})
                  </h3>
                </div>
                <span className="text-[11px] text-neutral-300">
                  Basado en paradas por chofer, peso y tiempo seguro de jornada
                </span>
              </div>
              <div className="divide-y divide-neutral-200">
                {(showAllSuggestions
                  ? redistributionSuggestions
                  : redistributionSuggestions.slice(0, 5)
                ).map((sug) => (
                  <div
                    key={sug.id}
                    className="px-4 py-3 flex flex-wrap items-center justify-between gap-3 hover:bg-neutral-50"
                  >
                    <div className="space-y-0.5 max-w-2xl">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold ${
                            sug.severity === 'ALTA'
                              ? 'bg-red-100 text-[#C00A14]'
                              : sug.severity === 'MEDIA'
                              ? 'bg-amber-100 text-amber-800'
                              : 'bg-emerald-100 text-emerald-800'
                          }`}
                        >
                          {sug.severity === 'ALTA'
                            ? 'PRIORIDAD ALTA'
                            : sug.severity === 'MEDIA'
                            ? 'BALANCEO'
                            : 'AHORRO FLOTA'}
                        </span>
                        <span className="text-xs sm:text-sm font-extrabold text-[#0D0F12]">
                          {sug.title}
                        </span>
                      </div>
                      <p className="text-xs text-neutral-600">{sug.description}</p>
                    </div>
                    {canOperate && (
                      <button
                        type="button"
                        onClick={() => handleApplySuggestion(sug)}
                        className="px-3.5 py-2 rounded-xl bg-[#C00A14] hover:bg-[#9B070F] text-white text-xs font-extrabold shrink-0 shadow-sm cursor-pointer transition"
                      >
                        {sug.actionLabel}
                      </button>
                    )}
                  </div>
                ))}
              </div>
              {redistributionSuggestions.length > 5 && (
                <div className="px-4 py-2 bg-neutral-50 border-t border-neutral-200 flex justify-center">
                  <button
                    type="button"
                    onClick={() => setShowAllSuggestions((v) => !v)}
                    className="text-xs font-extrabold text-[#C00A14] hover:underline cursor-pointer"
                  >
                    {showAllSuggestions
                      ? 'Mostrar solo las 5 sugerencias prioritarias'
                      : `Ver las ${redistributionSuggestions.length - 5} sugerencias restantes`}
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Picking Panel (optional toggle) */}
          {showPickingPanel && (
            <div className="bg-white rounded-2xl border border-neutral-200 shadow-sm overflow-hidden">
              <div className="px-4 py-3 bg-[#0D0F12] text-white flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Package className="w-4 h-4 text-[#E53935]" />
                  <h3 className="font-bold text-sm">
                    Reporte de Picking por Categoría y SKU ({pickingSummary.consolidated.length}{' '}
                    productos)
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => exportProductReportExcel(routes)}
                  className="px-3 py-1 rounded-lg bg-[#C00A14] hover:bg-[#9B070F] text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5" />
                  Descargar Excel Picking
                </button>
              </div>
              <div className="overflow-x-auto max-h-80">
                <table className="w-full text-xs text-left">
                  <thead className="bg-neutral-100 text-neutral-700 uppercase sticky top-0">
                    <tr>
                      <th className="px-3.5 py-2.5">Categoría</th>
                      <th className="px-3.5 py-2.5">Perfil</th>
                      <th className="px-3.5 py-2.5">SKU</th>
                      <th className="px-3.5 py-2.5">Descripción</th>
                      <th className="px-3.5 py-2.5 text-right">Cajas</th>
                      <th className="px-3.5 py-2.5 text-right">Peso (Kg)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-200">
                    {pickingSummary.consolidated.map((p) => (
                      <tr key={`${p.codigo}-${p.descripcion}`} className="hover:bg-neutral-50">
                        <td className="px-3.5 py-2 font-bold text-[#0D0F12]">{p.categoria}</td>
                        <td className="px-3.5 py-2">
                          <span
                            className={`px-2 py-0.5 rounded-full border text-[10px] font-bold ${
                              THERMAL_BADGE[p.perfil] || ''
                            }`}
                          >
                            {p.perfil}
                          </span>
                        </td>
                        <td className="px-3.5 py-2 font-mono text-neutral-600">{p.codigo}</td>
                        <td className="px-3.5 py-2 font-medium text-neutral-800">
                          {p.descripcion}
                        </td>
                        <td className="px-3.5 py-2 text-right font-bold">{p.cajas}</td>
                        <td className="px-3.5 py-2 text-right font-bold">
                          {p.pesoKg.toLocaleString()} kg
                        </td>
                      </tr>
                    ))}
                    {pickingSummary.consolidated.length === 0 && (
                      <tr>
                        <td colSpan={6} className="px-4 py-6 text-center text-neutral-500">
                          Los pedidos cargados no incluían desglose de líneas SKU.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Active Single-Route Focus Bar (instant switch when user clicks RUTA 2, RUTA 3, etc.) */}
          {selectedMapRoute !== 'ALL' && (
            <div className="bg-[#0D0F12] text-white rounded-2xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 border-l-4 border-[#C00A14] no-print">
              <div className="text-xs font-bold flex items-center gap-2">
                <MapPin className="w-4 h-4 text-[#E53935]" />
                <span>
                  Enfocando <b className="text-white">{selectedMapRoute}</b> (respuesta instantánea)
                </span>
              </div>
              <button
                type="button"
                onClick={() => setSelectedMapRoute('ALL')}
                className="px-3 py-1 rounded-xl bg-white/15 hover:bg-[#C00A14] text-white text-xs font-extrabold transition cursor-pointer"
              >
                Ver todas las rutas ({filteredRoutes.length})
              </button>
            </div>
          )}

          {/* Pedidos Sin Ruta / En Espera Staging Bar */}
          {unassignedOrders.length > 0 && (
            <div className="bg-amber-50 border border-amber-300 rounded-2xl p-3 space-y-2 no-print">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-extrabold text-amber-950">
                  <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                  <span>
                    Pedidos Sin Ruta / En Espera ({unassignedOrders.length}) ·{' '}
                    {unassignedOrders.reduce((s, o) => s + o.cajas, 0)} cj ·{' '}
                    {unassignedOrders.reduce((s, o) => s + o.pesoKg, 0).toLocaleString()} kg
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setShowUnassignedPanel((v) => !v)}
                  className="px-2.5 py-1 rounded-lg bg-white border border-amber-300 hover:border-amber-500 text-[11px] font-bold text-amber-950 flex items-center gap-1 cursor-pointer"
                >
                  {showUnassignedPanel ? (
                    <>
                      <ChevronUp className="w-3.5 h-3.5" />
                      Ocultar
                    </>
                  ) : (
                    <>
                      <ChevronDown className="w-3.5 h-3.5" />
                      Ver lista
                    </>
                  )}
                </button>
              </div>
              {showUnassignedPanel && (
                <div className="max-h-52 overflow-y-auto bg-white rounded-xl border border-amber-200 divide-y divide-amber-100">
                  {unassignedOrders.map((o) => (
                    <div
                      key={o.nroPedido}
                      className="px-3 py-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px]"
                    >
                      <div className="min-w-0 flex-1">
                        <span className="font-mono font-extrabold text-[#0D0F12] mr-2">
                          {o.nroPedido}
                        </span>
                        <span className="font-bold text-[#0D0F12]">{o.cliente}</span>
                        <span className="text-neutral-500 ml-1.5">
                          · {o.displayCity} · {o.cajas} cj · {o.pesoKg.toLocaleString()} kg ·{' '}
                          <span className="font-semibold">{o.perfilTermico}</span>
                        </span>
                      </div>
                      {canOperate && routes.length > 0 && (
                        <select
                          value=""
                          onChange={(e) => {
                            if (e.target.value) handleMoveOrderToRoute(o.nroPedido, e.target.value);
                          }}
                          className="px-2 py-0.5 rounded-lg border border-amber-300 bg-amber-50 text-[11px] font-bold text-[#0D0F12] cursor-pointer"
                          title="Asignar pedido a una ruta"
                        >
                          <option value="">Asignar a ruta...</option>
                          {routes.map((rOpt) => (
                            <option key={rOpt.id} value={rOpt.id}>
                              {rOpt.id} ({rOpt.zonaCodigo} · {rOpt.ocupacionPct}%)
                            </option>
                          ))}
                        </select>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Route Cards Grid (Paginated to 12/page for zero lag even with 200+ routes) */}
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
            {visibleCardRoutes.map((route) => {
              const alertMeta = ALERT_BADGE[route.alertaCapacidad];
              const pctWidth = Math.min(100, Math.max(0, route.ocupacionPct));
              const truckHabitualDriver = route.camionPlaca
                ? fleet.find((f) => f.placa === route.camionPlaca)?.chofer
                : undefined;
              const fuelEst = estimateRouteOperationalCost(
                route,
                fleet,
                fuelLogs,
                zonesByCode.get(route.zonaCodigo)?.es_urbana ?? true
              );
              const barColor =
                route.ocupacionPct > 100
                  ? 'bg-[#C00A14]'
                  : route.ocupacionPct < 65
                  ? 'bg-amber-500'
                  : 'bg-emerald-600';

              return (
                <div
                  key={route.id}
                  className={`bg-white rounded-2xl border shadow-sm print-break-avoid transition ${
                    selectedMapRoute === route.id
                      ? 'border-[#C00A14] ring-2 ring-[#C00A14]/20'
                      : 'border-neutral-200'
                  }`}
                >
                  {/* Card Header */}
                  <div className="px-4 py-3 bg-[#0D0F12] text-white rounded-t-2xl flex items-start justify-between gap-2">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="px-2.5 py-0.5 rounded-lg bg-[#C00A14] text-white font-extrabold text-sm tracking-wide shadow-xs">
                          {route.id}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${alertMeta.cls}`}
                        >
                          {alertMeta.label}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                            THERMAL_BADGE[route.perfilTermico] || ''
                          }`}
                        >
                          {route.perfilTermico}
                        </span>
                      </div>
                      <div className="text-xs font-semibold text-neutral-200 mt-1">
                        {route.zonaCodigo} · {route.zonaLabel}
                      </div>
                      <div className="text-[11px] text-neutral-400">{route.corredor}</div>
                    </div>

                    <button
                      type="button"
                      onClick={() =>
                        setSelectedMapRoute(selectedMapRoute === route.id ? 'ALL' : route.id)
                      }
                      className="no-print px-2.5 py-1 rounded-lg bg-white/10 hover:bg-[#C00A14] text-white text-[11px] font-bold flex items-center gap-1 transition cursor-pointer shrink-0"
                    >
                      <MapPin className="w-3 h-3" />
                      {selectedMapRoute === route.id ? 'Ver Todas' : 'Mapa'}
                    </button>
                  </div>

                  {/* Body */}
                  <div className="p-4 space-y-3">
                    {/* Truck selector & driver */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 items-center">
                      <div>
                        <label className="block text-[10px] font-bold uppercase text-neutral-500 mb-1">
                          Unidad Asignada
                        </label>
                        {route.zonaCodigo === 'Z-08' ? (
                          <div className="px-3 py-2 rounded-xl bg-neutral-100 text-xs font-bold text-neutral-700">
                            RETIRO EN PLANTA (SIN CAMIÓN)
                          </div>
                        ) : !canOperate ? (
                          <div className="px-3 py-2 rounded-xl bg-neutral-50 border border-neutral-200 text-xs font-bold text-[#0D0F12] truncate">
                            {route.camionPlaca
                              ? `${route.camionPlaca} · ${route.vehiculo} (${route.clasificacion} · ${route.capacidadKg}kg)`
                              : '-- Sin camión asignado --'}
                          </div>
                        ) : editingTruckRouteId === route.id ? (
                          <select
                            autoFocus
                            value={route.camionPlaca || ''}
                            onBlur={() => setEditingTruckRouteId(null)}
                            onChange={(e) => {
                              handleChangeRouteTruck(route.id, e.target.value);
                              setEditingTruckRouteId(null);
                            }}
                            className="w-full px-2.5 py-2 rounded-xl border border-[#C00A14] text-xs font-bold bg-white text-[#0D0F12]"
                          >
                            <option value="">-- Sin camión asignado --</option>
                            {fleet
                              .filter(
                                (t) =>
                                  t.estado === 'DISPONIBLE' || t.placa === route.camionPlaca
                              )
                              .map((t) => {
                                const usedBy = assignedPlacasMap.get(t.placa);
                                const inUseOther = usedBy && usedBy !== route.id;
                                return (
                                  <option key={t.placa} value={t.placa}>
                                    {t.placa} · {t.vehiculo} ({t.clasificacion} ·{' '}
                                    {t.capacidad_kg}kg){inUseOther ? ` [En ${usedBy}]` : ''}
                                  </option>
                                );
                              })}
                          </select>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setEditingTruckRouteId(route.id)}
                            title="Haz clic para cambiar la unidad asignada"
                            className="w-full px-2.5 py-2 rounded-xl border border-neutral-300 hover:border-[#0D0F12] text-xs font-bold bg-white text-[#0D0F12] flex items-center justify-between gap-2 text-left cursor-pointer transition"
                          >
                            <span className="truncate">
                              {route.camionPlaca
                                ? `${route.camionPlaca} · ${route.vehiculo} (${route.clasificacion} · ${route.capacidadKg}kg)`
                                : '-- Sin camión asignado --'}
                            </span>
                            <ChevronDown className="w-3.5 h-3.5 text-neutral-500 shrink-0" />
                          </button>
                        )}
                      </div>

                      <div className="bg-neutral-50 rounded-xl p-2 border border-neutral-200">
                        <label className="flex items-center justify-between text-[10px] font-bold uppercase text-neutral-500 mb-1">
                          <span className="inline-flex items-center gap-1">
                            <UserCheck className="w-3 h-3 text-[#C00A14]" />
                            Chofer Asignado (Plantilla)
                          </span>
                          <span>
                            {route.capacidadKg > 0
                              ? `${route.capacidadKg.toLocaleString()} kg`
                              : 'Sin unidad'}
                          </span>
                        </label>
                        {canOperate && route.zonaCodigo !== 'Z-08' ? (
                          <DriverPicker
                            drivers={drivers}
                            selectedDriverId={route.choferId}
                            selectedDriverName={route.chofer}
                            assignedDriversInSim={assignedDriversInSim}
                            currentRouteId={route.id}
                            truckHabitualDriver={truckHabitualDriver}
                            onSelect={(sel) => handleChangeRouteDriver(route.id, sel)}
                          />
                        ) : (
                          <div className="text-xs font-extrabold text-[#0D0F12] truncate">
                            {route.chofer}
                          </div>
                        )}
                      </div>
                    </div>

                    {/* KPI row + occupancy bar */}
                    <div className="grid grid-cols-4 gap-2 text-center bg-neutral-50 rounded-xl p-2.5 border border-neutral-200">
                      <div>
                        <div className="text-[10px] uppercase font-bold text-neutral-500">
                          Paradas Exactas
                        </div>
                        <div
                          className={`text-sm font-extrabold ${
                            route.totalClientes > routingSettings.maxStopsPerTruck
                              ? 'text-[#C00A14]'
                              : 'text-[#0D0F12]'
                          }`}
                        >
                          {route.totalClientes}
                        </div>
                        <div className="text-[9px] font-semibold text-neutral-400 leading-none">
                          máx. {routingSettings.maxStopsPerTruck}
                        </div>
                      </div>
                      <div>
                        <div className="text-[10px] uppercase font-bold text-neutral-500">
                          Pedidos
                        </div>
                        <div className="text-sm font-extrabold text-[#0D0F12]">
                          {route.totalPedidos}
                        </div>
                      </div>
                      <div>
                        <div className="text-[10px] uppercase font-bold text-neutral-500">
                          Cajas
                        </div>
                        <div className="text-sm font-extrabold text-[#0D0F12]">
                          {route.totalCajas}
                        </div>
                      </div>
                      <div>
                        <div className="text-[10px] uppercase font-bold text-neutral-500">
                          Peso
                        </div>
                        <div className="text-sm font-extrabold text-[#0D0F12]">
                          {route.pesoTotalKg.toLocaleString()} kg
                        </div>
                      </div>
                    </div>

                    {route.capacidadKg > 0 && (
                      <div>
                        <div className="flex justify-between text-[11px] font-bold mb-1">
                          <span className="text-neutral-600">Ocupación de carga</span>
                          <span
                            className={
                              route.ocupacionPct > 100 ? 'text-[#C00A14]' : 'text-[#0D0F12]'
                            }
                          >
                            {route.ocupacionPct}%
                          </span>
                        </div>
                        <div className="w-full h-2 rounded-full bg-neutral-200 overflow-hidden">
                          <div
                            className={`h-full rounded-full transition-all ${barColor}`}
                            style={{ width: `${pctWidth}%` }}
                          />
                        </div>
                      </div>
                    )}

                    {/* Safe Completion Time (ETA) & Predictive AI Traffic / Unload Banner */}
                    {route.orders.length > 0 && route.zonaCodigo !== 'Z-08' && (
                      <div
                        className={`rounded-xl px-3 py-2 border space-y-1 text-xs ${
                          route.workdayAlert === 'EXCEDIDA'
                            ? 'bg-red-50 border-red-200 text-red-900'
                            : route.workdayAlert === 'LARGA'
                            ? 'bg-amber-50 border-amber-200 text-amber-900'
                            : 'bg-neutral-900 border-neutral-800 text-white'
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <Clock
                              className={`w-4 h-4 shrink-0 ${
                                route.workdayAlert === 'OK' ? 'text-[#E53935]' : 'text-current'
                              }`}
                            />
                            <div>
                              <span className="font-extrabold">
                                ETA Predictivo IA: ~{formatDurationMin(route.estimatedTotalMin)}
                              </span>
                              <span
                                className={`ml-2 text-[11px] ${
                                  route.workdayAlert === 'OK' ? 'text-neutral-300' : 'opacity-80'
                                }`}
                              >
                                ({route.estimatedDistanceKm} km · Fin est.{' '}
                                {route.estimatedFinishLabel} saliendo 7:00 AM)
                              </span>
                            </div>
                          </div>
                          <div
                            className={`text-[10px] font-semibold ${
                              route.workdayAlert === 'OK' ? 'text-neutral-400' : 'opacity-80'
                            }`}
                          >
                            Ruta: {formatDurationMin(route.estimatedDrivingMin)} · Descarga:{' '}
                            {formatDurationMin(route.estimatedServiceMin)}
                          </div>
                        </div>

                        {route.predictiveMeta && (
                          <div
                            className={`flex flex-wrap items-center justify-between gap-2 pt-1 border-t text-[10px] ${
                              route.workdayAlert === 'OK'
                                ? 'border-white/10 text-neutral-300'
                                : 'border-current/15 opacity-90'
                            }`}
                          >
                            <span className="inline-flex items-center gap-1.5 font-bold">
                              <Sparkles className="w-3 h-3 text-amber-400 shrink-0" />
                              Ventanas dinámicas: <b>{route.predictiveMeta.windowRangeLabel}</b>
                              <span>·</span>
                              <span>
                                {route.predictiveMeta.learnedSpeedKmh} km/h · ~
                                {route.predictiveMeta.avgUnloadMinPerStop} min/parada
                              </span>
                              {route.predictiveMeta.trafficImpactMin > 2 && (
                                <span className="text-amber-300 font-extrabold">
                                  (+{route.predictiveMeta.trafficImpactMin} min tráfico pico)
                                </span>
                              )}
                            </span>
                            <span className="px-1.5 py-0.5 rounded bg-white/10 font-bold">
                              {route.predictiveMeta.mode === 'APRENDIDO'
                                ? `IA Calibrada (${route.predictiveMeta.sampleRoutes} rutas · ${route.predictiveMeta.confidencePct}%)`
                                : route.predictiveMeta.mode === 'HIBRIDO'
                                ? `Aprendizaje Híbrido (${route.predictiveMeta.sampleRoutes} rutas · ${route.predictiveMeta.confidencePct}%)`
                                : `Perfil Tráfico Activo (${route.predictiveMeta.confidencePct}%)`}
                            </span>
                          </div>
                        )}
                      </div>
                    )}

                    {/* Live Fuel & Wear Estimate Strip (CEDI -> Stops -> CEDI, prioritizing truck history!) */}
                    {route.orders.length > 0 && route.zonaCodigo !== 'Z-08' && fuelEst.estimatedLiters > 0 && (
                      <div className="rounded-xl px-3 py-2 bg-neutral-50 border border-neutral-200 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                        <div className="flex items-center gap-1.5 font-extrabold text-[#0D0F12]">
                          <Fuel className="w-3.5 h-3.5 text-[#C00A14] shrink-0" />
                          <span>
                            ~{fuelEst.estimatedLiters} L {fuelEst.fuelType}
                          </span>
                          <span className="font-semibold text-neutral-500">
                            ({fuelEst.kmPerLiter} km/L ·{' '}
                            {fuelEst.source === 'HISTORICO_CAMION'
                              ? `Histórico unidad: ${fuelEst.historicalTripsCount} viaje(s)`
                              : fuelEst.source === 'HISTORICO_CLASE'
                              ? `Histórico clase: ${fuelEst.historicalTripsCount} viaje(s)`
                              : 'Estimado CEDI↔Ruta'}
                            )
                          </span>
                        </div>
                        <div className="flex items-center gap-2 text-[10px] font-bold text-neutral-600">
                          <span className="inline-flex items-center gap-0.5">
                            <Gauge className="w-3 h-3 text-amber-600" />
                            Cauchos +{fuelEst.tireWearPctTrip}%
                          </span>
                          <span>·</span>
                          <span>Servicio 10k +{fuelEst.serviceWearPctTrip}%</span>
                        </div>
                      </div>
                    )}

                    {/* Justification */}
                    <div
                      className={`text-xs rounded-xl p-2.5 border flex items-start gap-2 ${
                        route.alertaCapacidad === 'SOBREPESO' ||
                        route.alertaCapacidad === 'SIN_CAMION'
                          ? 'bg-red-50 border-red-200 text-red-900'
                          : 'bg-neutral-50 border-neutral-200 text-neutral-700'
                      }`}
                    >
                      {route.alertaCapacidad === 'SOBREPESO' ||
                      route.alertaCapacidad === 'SIN_CAMION' ? (
                        <AlertTriangle className="w-4 h-4 text-[#C00A14] shrink-0 mt-0.5" />
                      ) : (
                        <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                      )}
                      <span>{route.justificacion}</span>
                    </div>

                    {/* In-Site Route Orders, Invoices, Boxes & Kilos Breakdown
                        (Always open when focusing 1 route or <= 12 routes; collapsed by default in heavy ALL mode for instant 0ms scroll/switch!) */}
                    {(() => {
                      const defaultCollapsed =
                        selectedMapRoute === 'ALL' && filteredRoutes.length > 12;
                      const isOrdersCollapsed =
                        collapsedRouteOrders[route.id] !== undefined
                          ? collapsedRouteOrders[route.id]
                          : defaultCollapsed;
                      const mode = routeOrderView[route.id] || 'DELIVERY';
                      const orderedList =
                        mode === 'LIFO' ? route.lifoLoadSequence : route.unloadSequence;

                      // Map each order's exact physical stop number (P1..PN) + dynamic ETA window
                      const stopNumByClientKey = new Map<string, number>();
                      let nextStopNum = 1;
                      for (const ord of route.unloadSequence) {
                        const ck = getClientKey(ord);
                        if (!stopNumByClientKey.has(ck)) {
                          stopNumByClientKey.set(ck, nextStopNum++);
                        }
                      }
                      const stopWindowByClientKey = new Map(
                        (route.stopWindows || []).map((w) => [w.clientKey, w])
                      );

                      return (
                        <div className="border border-neutral-200 rounded-xl overflow-hidden">
                          <div className="no-print px-3 py-2 bg-neutral-100 border-b border-neutral-200 flex flex-wrap items-center justify-between gap-2">
                            <button
                              type="button"
                              onClick={() =>
                                setCollapsedRouteOrders((prev) => ({
                                  ...prev,
                                  [route.id]: !isOrdersCollapsed,
                                }))
                              }
                              className="text-xs font-extrabold text-[#0D0F12] flex items-center gap-1.5 cursor-pointer"
                            >
                              <span>
                                Paradas y Pedidos en {route.id} ({route.totalClientes}{' '}
                                {route.totalClientes === 1 ? 'parada' : 'paradas'} ·{' '}
                                {route.totalPedidos} ped. · {route.totalCajas} cj ·{' '}
                                {route.pesoTotalKg.toLocaleString()} kg)
                              </span>
                              {isOrdersCollapsed ? (
                                <ChevronDown className="w-4 h-4 text-neutral-500" />
                              ) : (
                                <ChevronUp className="w-4 h-4 text-neutral-500" />
                              )}
                            </button>

                            <div className="flex items-center gap-1 bg-white rounded-lg p-0.5 border border-neutral-200 text-[10px] font-extrabold">
                              <button
                                type="button"
                                onClick={() =>
                                  setRouteOrderView((prev) => ({ ...prev, [route.id]: 'DELIVERY' }))
                                }
                                className={`px-2 py-0.5 rounded-md cursor-pointer transition ${
                                  mode === 'DELIVERY'
                                    ? 'bg-[#0D0F12] text-white'
                                    : 'text-neutral-600 hover:text-[#0D0F12]'
                                }`}
                              >
                                Entregas
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  setRouteOrderView((prev) => ({ ...prev, [route.id]: 'LIFO' }))
                                }
                                className={`px-2 py-0.5 rounded-md cursor-pointer transition ${
                                  mode === 'LIFO'
                                    ? 'bg-[#C00A14] text-white'
                                    : 'text-neutral-600 hover:text-[#C00A14]'
                                }`}
                              >
                                Carga LIFO
                              </button>
                            </div>
                            
                            
                            
                            {canOperate && (
                              <button
                                type="button"
                                onClick={() => {
                                  setAddOrderTargetRouteId(route.id);
                                  setAddOrderSearch('');
                                  setAddOrderFilter(unassignedOrders.length > 0 ? 'UNASSIGNED' : 'ALL');
                                  setSelectedOrderNrosToAdd(new Set());
                                }}
                                className="px-2.5 py-1 rounded-lg bg-[#0D0F12] hover:bg-neutral-800 text-white text-[11px] font-bold flex items-center gap-1 cursor-pointer no-print"
                                title={`Agregar pedidos a ${route.id} desde Sin Ruta u otras rutas`}
                              >
                                <Plus className="w-3 h-3" />
                                Agregar Pedido
                              </button>
                            )}

                          </div>

                          {/* Quick Invoice / Order Number Pills Strip */}
                          {!isOrdersCollapsed && route.orders.length > 0 && (
                            <div className="px-3 py-1.5 bg-neutral-50/80 border-b border-neutral-200 flex flex-wrap items-center gap-1 text-[10px]">
                              <span className="font-extrabold text-neutral-500 uppercase mr-1">
                                Facturas:
                              </span>
                              {orderedList.slice(0, 12).map((o) => (
                                <span
                                  key={o.nroPedido}
                                  className="px-1.5 py-0.2 rounded bg-white border border-neutral-300 font-mono font-bold text-[#0D0F12]"
                                >
                                  {o.nroPedido}
                                </span>
                              ))}
                              {orderedList.length > 12 && (
                                <span className="text-neutral-500 font-bold">
                                  +{orderedList.length - 12} más
                                </span>
                              )}
                            </div>
                          )}

                          {!isOrdersCollapsed && (
                            <div className="lifo-print-expand">
                              <div className="overflow-x-auto max-h-64">
                              <table className="w-full text-[11px] text-left">
                                <thead className="bg-neutral-50 text-neutral-600 uppercase border-b border-neutral-200 sticky top-0">
                                  <tr>
                                    <th className="px-2 py-1.5">
                                      {mode === 'LIFO' ? 'Carga' : 'Parada'}
                                    </th>
                                    {mode === 'DELIVERY' && route.zonaCodigo !== 'Z-08' && (
                                      <th className="px-2 py-1.5">Ventana ETA</th>
                                    )}
                                    <th className="px-2 py-1.5">Factura / Pedido</th>
                                    <th className="px-2 py-1.5">Cliente · Productos</th>
                                    <th className="px-2 py-1.5 text-right">Cajas</th>
                                    <th className="px-2 py-1.5 text-right">Kg</th>
                                    {canOperate && (
                                      <th className="px-2 py-1.5 text-right no-print">Mover / Quitar</th>
                                    )}
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-neutral-100">
                                  {orderedList.map((o, i) => {
                                    const ck = getClientKey(o);
                                    const stopNum = stopNumByClientKey.get(ck) || i + 1;
                                    const win = stopWindowByClientKey.get(ck);
                                    return (
                                    <tr key={o.nroPedido} className="hover:bg-neutral-50/80">
                                      <td className="px-2 py-1.5 font-extrabold text-[#C00A14] whitespace-nowrap">
                                        {mode === 'LIFO' ? `#${i + 1}` : `P${stopNum}`}
                                      </td>
                                      {mode === 'DELIVERY' && route.zonaCodigo !== 'Z-08' && (
                                        <td
                                          className="px-2 py-1.5 whitespace-nowrap"
                                          title={
                                            win
                                              ? `Descarga est. ${win.expectedUnloadMin} min · Tráfico ${win.trafficLevel} (${Math.round(
                                                  win.trafficFactor * 100
                                                )}%)`
                                              : undefined
                                          }
                                        >
                                          {win ? (
                                            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-neutral-100 border border-neutral-200 font-mono text-[10px] font-bold text-[#0D0F12]">
                                              <span
                                                className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                                                  win.trafficLevel === 'PICO'
                                                    ? 'bg-[#C00A14]'
                                                    : win.trafficLevel === 'MODERADO'
                                                    ? 'bg-amber-500'
                                                    : 'bg-emerald-500'
                                                }`}
                                              />
                                              {win.etaStartLabel}–{win.etaEndLabel}
                                            </span>
                                          ) : (
                                            <span className="text-neutral-400 text-[10px]">—</span>
                                          )}
                                        </td>
                                      )}
                                      <td className="px-2 py-1.5 font-mono font-extrabold text-[#0D0F12] whitespace-nowrap">
                                        {o.nroPedido}
                                      </td>
                                      <td className="px-2 py-1.5">
                                        <div className="font-bold text-[#0D0F12] leading-snug">
                                          {o.cliente}
                                        </div>
                                        <div className="text-[10px] text-neutral-500">
                                          {o.displayCity}
                                          {o.items.length > 0 && (
                                            <span className="text-neutral-600">
                                              {' · '}
                                              {o.items
                                                .slice(0, 2)
                                                .map(
                                                  (it) =>
                                                    `${it.descripcion} (${it.cajas}cj · ${it.pesoKg}kg)`
                                                )
                                                .join(', ')}
                                              {o.items.length > 2
                                                ? ` +${o.items.length - 2} prod.`
                                                : ''}
                                            </span>
                                          )}
                                        </div>
                                      </td>
                                      <td className="px-2 py-1.5 text-right font-extrabold text-[#0D0F12] whitespace-nowrap">
                                        {o.cajas}
                                      </td>
                                      <td className="px-2 py-1.5 text-right font-extrabold text-[#0D0F12] whitespace-nowrap">
                                        {o.pesoKg.toLocaleString()}
                                      </td>
                                      {canOperate && (
                                        <td className="px-2 py-1.5 text-right whitespace-nowrap no-print">
                                          {routes.length <= 20 || movingOrderNro === o.nroPedido ? (
                                            <select
                                              autoFocus={routes.length > 20}
                                              value={route.id}
                                              onBlur={() => {
                                                if (routes.length > 20) setMovingOrderNro(null);
                                              }}
                                              onChange={(e) => {
                                                handleMoveOrderToRoute(o.nroPedido, e.target.value);
                                                setMovingOrderNro(null);
                                              }}
                                              className="px-1.5 py-0.5 rounded border border-neutral-300 bg-white text-[10px] font-bold text-[#0D0F12] cursor-pointer"
                                              title="Mover pedido a otra ruta"
                                            >
                                              {routes.map((rOpt) => (
                                                <option key={rOpt.id} value={rOpt.id}>
                                                  {rOpt.id}
                                                </option>
                                              ))}
                                            </select>
                                          ) : (
                                            <button
                                              type="button"
                                              onClick={() => setMovingOrderNro(o.nroPedido)}
                                              className="px-2 py-0.5 rounded border border-neutral-300 hover:border-[#0D0F12] bg-white text-[10px] font-bold text-[#0D0F12] cursor-pointer"
                                            >
                                              Mover
                                            </button>
                                          )}
                                          
                                          <button
                                            type="button"
                                            onClick={() => handleRemoveOrderFromRoute(o.nroPedido)}
                                            className="ml-1 px-1.5 py-0.5 rounded border border-red-200 bg-red-50 hover:bg-red-600 hover:text-white text-red-700 text-[10px] font-bold cursor-pointer"
                                            title={`Quitar pedido ${o.nroPedido} de ${route.id}`}
                                          >
                                            ✕
                                          </button>

                                        </td>
                                      )}
                                    </tr>
                                    );
                                  })}
                                  {orderedList.length === 0 && (
                                    <tr>
                                      <td
                                        colSpan={6}
                                        className="px-3 py-4 text-center text-neutral-400"
                                      >
                                        Sin pedidos asignados aún. Mueve pedidos hacia {route.id}{' '}
                                        desde otra ruta.
                                        
                                        {canOperate && (
                                          <div className="mt-2">
                                            <button
                                              type="button"
                                              onClick={() => {
                                                setAddOrderTargetRouteId(route.id);
                                                setAddOrderSearch('');
                                                setAddOrderFilter(unassignedOrders.length > 0 ? 'UNASSIGNED' : 'ALL');
                                                setSelectedOrderNrosToAdd(new Set());
                                              }}
                                              className="px-3 py-1 rounded-lg bg-[#0D0F12] hover:bg-neutral-800 text-white text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                                            >
                                              <Plus className="w-3 h-3" />
                                              Agregar Pedido a {route.id}
                                            </button>
                                          </div>
                                        )}

                                      </td>
                                    </tr>
                                  )}
                                </tbody>
                              </table>
                            </div>
                          </div>
                          )}
                        </div>
                      );
                    })()}

                    {/* Footer Buttons */}
                    <div className="pt-1 flex flex-wrap items-center justify-between gap-2 no-print">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <a
                          href={buildGoogleMapsUrl(route)}
                          target="_blank"
                          rel="noreferrer"
                          className="px-2.5 py-1.5 rounded-xl border border-neutral-300 hover:border-[#0D0F12] text-xs font-bold text-[#0D0F12] inline-flex items-center gap-1"
                        >
                          <Navigation className="w-3.5 h-3.5 text-emerald-700" />
                          Maps
                        </a>
                        {route.orders.length > 0 && (
                          <>
                            <button
                              type="button"
                              onClick={() => handleOpenRouteDriverPreview(route)}
                              className="px-2.5 py-1.5 rounded-xl bg-neutral-100 hover:bg-neutral-200 text-xs font-bold text-[#0D0F12] inline-flex items-center gap-1 cursor-pointer"
                              title="Previsualizar vista móvil de chofer con croquis GPS"
                            >
                              <Smartphone className="w-3.5 h-3.5 text-[#C00A14]" />
                              Vista Chofer
                            </button>
                            
                            <button
                              type="button"
                              onClick={() => {
                                exportSimRouteDetailExcel(route);
                                onNotify(`Excel detallado de ${route.id} descargado.`);
                              }}
                              className="px-3 py-1.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                              title="Descargar Excel con detalle por cliente, pedidos, cajas, kilos y productos"
                            >
                              <FileSpreadsheet className="w-3.5 h-3.5" />
                              Excel Ruta
                            </button>

                            <button
                              type="button"
                              onClick={() => {
                                const ok = openS4usRouteReportPrintWindow([route], {
                                  coordinator: userName,
                                });
                                if (!ok) {
                                  onNotify(
                                    'Permite ventanas emergentes para abrir el Reporte S4us.',
                                    'error'
                                  );
                                }
                              }}
                              className="px-2.5 py-1.5 rounded-xl bg-[#0D0F12] hover:bg-neutral-800 text-xs font-bold text-white inline-flex items-center gap-1 cursor-pointer"
                              title="Imprimir / Guardar PDF formato S4us de esta ruta para Facturación"
                            >
                              <Printer className="w-3.5 h-3.5 text-[#E53935]" />
                              Reporte S4us
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                exportS4usRoutesExcel([route], { coordinator: userName })
                              }
                              className="px-2 py-1.5 rounded-xl border border-neutral-300 bg-white hover:border-[#0D0F12] text-xs font-bold text-[#0D0F12] inline-flex items-center gap-1 cursor-pointer"
                              title="Descargar Excel formato S4us de esta ruta"
                            >
                              <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-700" />
                              XLS
                            </button>
                          </>
                        )}
                      </div>

                      {canOperate && route.orders.length > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            setConfirmCoord(userName);
                            setConfirmDate(new Date().toISOString().slice(0, 10));
                            setConfirmNotes('');
                            setConfirmModalRoute(route);
                          }}
                          className="px-3.5 py-1.5 rounded-xl bg-[#C00A14] hover:bg-[#9B070F] text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-sm cursor-pointer"
                        >
                          <Send className="w-3.5 h-3.5" />
                          Asignar y Enviar a App
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
            {filteredRoutes.length === 0 && (
              <div className="xl:col-span-2 bg-white rounded-2xl border border-neutral-200 p-10 text-center text-xs text-neutral-500">
                Ninguna ruta coincide con los filtros multiselección aplicados.
              </div>
            )}
          </div>

          {/* Route Cards Pagination (when viewing ALL routes with > 12 routes) */}
          {selectedMapRoute === 'ALL' && totalRoutePages > 1 && (
            <div className="bg-white rounded-2xl border border-neutral-200 px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs no-print">
              <span className="text-neutral-600 font-semibold">
                Mostrando rutas {(safeRoutePage - 1) * ROUTES_PER_PAGE + 1}–
                {Math.min(safeRoutePage * ROUTES_PER_PAGE, focusedRoutesList.length)} de{' '}
                <b>{focusedRoutesList.length}</b> (haz clic en cualquier ruta del mapa arriba para
                saltar al instante)
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={safeRoutePage <= 1}
                  onClick={() => setRouteCardsPage((p) => Math.max(1, p - 1))}
                  className="px-3 py-1.5 rounded-lg border border-neutral-300 bg-white hover:bg-neutral-100 disabled:opacity-40 font-bold text-[#0D0F12] cursor-pointer"
                >
                  Anterior
                </button>
                <span className="px-2.5 py-1 font-extrabold text-[#0D0F12]">
                  Pág. {safeRoutePage} / {totalRoutePages}
                </span>
                <button
                  type="button"
                  disabled={safeRoutePage >= totalRoutePages}
                  onClick={() => setRouteCardsPage((p) => Math.min(totalRoutePages, p + 1))}
                  className="px-3 py-1.5 rounded-lg border border-neutral-300 bg-white hover:bg-neutral-100 disabled:opacity-40 font-bold text-[#0D0F12] cursor-pointer"
                >
                  Siguiente
                </button>
              </div>
            </div>
          )}

          {/* CUADRO DE DETALLE COMPLETO (10 columnas exactas) */}
          <div className="bg-white rounded-2xl border border-neutral-200 shadow-sm no-print">
            <div className="px-4 py-3 bg-[#0D0F12] text-white rounded-t-2xl flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="font-bold text-sm">
                  Cuadro de Detalle de Pedidos por Ruta ({effectiveDetailOrders.length} de{' '}
                  {orders.length})
                </h3>
                <p className="text-[11px] text-neutral-400">
                  Organizado sistemáticamente por Ruta 1, Ruta 2, Ruta 3… Cambia la ruta en
                  cualquier fila para reasignar en vivo.
                </p>
              </div>
              <div className="flex items-center gap-1 bg-white/10 rounded-xl p-0.5 text-[11px] font-bold">
                <button
                  type="button"
                  onClick={() => setDetailGroupByRoute(true)}
                  className={`px-2.5 py-1 rounded-lg cursor-pointer transition ${
                    detailGroupByRoute
                      ? 'bg-[#C00A14] text-white'
                      : 'text-neutral-300 hover:text-white'
                  }`}
                >
                  Por Ruta
                </button>
                <button
                  type="button"
                  onClick={() => setDetailGroupByRoute(false)}
                  className={`px-2.5 py-1 rounded-lg cursor-pointer transition ${
                    !detailGroupByRoute
                      ? 'bg-white text-[#0D0F12]'
                      : 'text-neutral-300 hover:text-white'
                  }`}
                >
                  Tabla Plana
                </button>
              </div>
            </div>

            <div className="p-3 bg-neutral-50 border-b border-neutral-200 space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative flex-1 min-w-[210px] max-w-sm">
                  <Search className="w-4 h-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={detailSearch}
                    onChange={(e) => setDetailSearch(e.target.value)}
                    placeholder="Buscar pedido, cliente, código, vendedor, ciudad..."
                    className="w-full pl-9 pr-7 py-1.5 rounded-xl border border-neutral-300 bg-white text-xs focus:outline-none focus:border-[#C00A14]"
                  />
                  {detailSearch && (
                    <button
                      type="button"
                      onClick={() => setDetailSearch('')}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-neutral-400 hover:text-neutral-700 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                <MultiSelectDropdown
                  label="Zonas"
                  placeholder="Zonas (Multi)"
                  selected={detailZones}
                  onChange={setDetailZones}
                  options={zones
                    .filter((z) => orders.some((o) => o.zonaCodigo === z.codigo))
                    .map((z) => ({
                      value: z.codigo,
                      label: `${z.codigo} · ${z.etiqueta_corta}`,
                      count: orders.filter((o) => o.zonaCodigo === z.codigo).length,
                    }))}
                />

                <MultiSelectDropdown
                  label="Vendedores"
                  placeholder="Vendedores (Multi)"
                  selected={detailVendors}
                  onChange={setDetailVendors}
                  options={simVendorOptions}
                />

                <MultiSelectDropdown
                  label="Perfiles"
                  placeholder="Térmico (Multi)"
                  selected={detailThermals}
                  onChange={setDetailThermals}
                  options={[
                    {
                      value: 'FRIO',
                      label: 'FRIO',
                      count: orders.filter((o) => o.perfilTermico === 'FRIO').length,
                      dotColor: 'bg-sky-500',
                    },
                    {
                      value: 'SECO',
                      label: 'SECO',
                      count: orders.filter((o) => o.perfilTermico === 'SECO').length,
                      dotColor: 'bg-amber-500',
                    },
                    {
                      value: 'MIXTO',
                      label: 'MIXTO',
                      count: orders.filter((o) => o.perfilTermico === 'MIXTO').length,
                      dotColor: 'bg-purple-500',
                    },
                    {
                      value: 'CONGELADO',
                      label: 'CONGELADO',
                      count: orders.filter((o) => o.perfilTermico === 'CONGELADO').length,
                      dotColor: 'bg-indigo-500',
                    },
                  ]}
                />

                <MultiSelectDropdown
                  label="Rutas"
                  placeholder="Rutas (Multi)"
                  selected={detailRoutes}
                  onChange={setDetailRoutes}
                  options={routes.map((r) => ({
                    value: r.id,
                    label: r.id,
                    sublabel: r.chofer,
                    count: r.totalPedidos,
                  }))}
                />

                <MultiSelectDropdown
                  label="GPS"
                  placeholder="GPS (Multi)"
                  align="right"
                  selected={detailGpsSources}
                  onChange={setDetailGpsSources}
                  options={[
                    {
                      value: 'CLIENT_GPS',
                      label: 'GPS Exacto',
                      count: orders.filter((o) => o.gpsSource === 'CLIENT_GPS').length,
                      dotColor: 'bg-emerald-500',
                    },
                    {
                      value: 'CITY_FALLBACK',
                      label: 'GPS Ciudad',
                      count: orders.filter((o) => o.gpsSource === 'CITY_FALLBACK').length,
                      dotColor: 'bg-amber-400',
                    },
                    {
                      value: 'NONE',
                      label: 'Sin GPS',
                      count: orders.filter((o) => o.gpsSource === 'NONE').length,
                      dotColor: 'bg-red-500',
                    },
                  ]}
                />
              </div>

              <ActiveFilterChips
                chips={detailFilterChips}
                onClearAll={() => {
                  setDetailSearch('');
                  setDetailZones([]);
                  setDetailVendors([]);
                  setDetailThermals([]);
                  setDetailRoutes([]);
                  setDetailGpsSources([]);
                }}
              />
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-neutral-100 text-neutral-700 text-[11px] uppercase border-b border-neutral-200">
                  <tr>
                    <th className="px-3 py-2.5">Pedido</th>
                    <th className="px-3 py-2.5">Archivo</th>
                    <th className="px-3 py-2.5">Vendedor</th>
                    <th className="px-3 py-2.5">Cliente</th>
                    <th className="px-3 py-2.5">Ciudad</th>
                    <th className="px-3 py-2.5">Zona</th>
                    <th className="px-3 py-2.5 text-right">Cajas</th>
                    <th className="px-3 py-2.5 text-right">Peso (Kg)</th>
                    <th className="px-3 py-2.5">Perfil Térmico</th>
                    <th className="px-3 py-2.5">Ruta Asignada</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-200">
                  {detailGroupByRoute
                    ? groupedPaginatedOrders.map(({ route: rt, items: rOrders }) => {
                        const grpCajas = rOrders.reduce((s, x) => s + x.cajas, 0);
                        const grpKg = +rOrders.reduce((s, x) => s + x.pesoKg, 0).toFixed(1);
                        return (
                          <React.Fragment key={rt.id}>
                            <tr className="bg-neutral-900 text-white">
                              <td colSpan={10} className="px-3.5 py-2">
                                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span className="px-2 py-0.5 rounded-md bg-[#C00A14] text-white font-extrabold">
                                      {rt.id}
                                    </span>
                                    <span className="font-bold text-neutral-200">
                                      {rt.zonaCodigo} · {rt.zonaLabel}
                                    </span>
                                    <span className="text-[11px] text-neutral-400">
                                      {rt.camionPlaca || 'Sin unidad'} · {rt.chofer} ·{' '}
                                      {rt.totalClientes} paradas
                                    </span>
                                  </div>
                                  <div className="flex items-center gap-3 text-[11px] font-extrabold">
                                    <span>{rOrders.length} pedidos/facturas</span>
                                    <span className="text-amber-300">{grpCajas} cajas</span>
                                    <span className="text-emerald-300">
                                      {grpKg.toLocaleString()} kg
                                    </span>
                                  </div>
                                </div>
                              </td>
                            </tr>
                            {rOrders.map((o) => (
                              <tr
                                key={o.nroPedido}
                                className={`hover:bg-neutral-50 ${
                                  o.esOutlier ? 'bg-amber-50/60' : ''
                                }`}
                              >
                                <td className="px-3 py-2 font-mono font-bold text-[#0D0F12] whitespace-nowrap">
                                  {o.nroPedido}
                                </td>
                                <td
                                  className="px-3 py-2 text-neutral-500 max-w-[140px] truncate"
                                  title={o.archivoOrigen}
                                >
                                  {o.archivoOrigen}
                                </td>
                                <td className="px-3 py-2 text-neutral-700 whitespace-nowrap">
                                  {o.vendedor}
                                </td>
                                <td className="px-3 py-2">
                                  <div className="font-bold text-[#0D0F12] flex items-center gap-1.5">
                                    <span>{o.cliente}</span>
                                    {o.gpsSource === 'CLIENT_GPS' && (
                                      <span
                                        title="Coordenada GPS exacta verificada"
                                        className="inline-block w-2 h-2 rounded-full bg-emerald-500 shrink-0"
                                      />
                                    )}
                                    {o.gpsSource === 'CITY_FALLBACK' && (
                                      <span
                                        title="Coordenada aproximada de ciudad"
                                        className="inline-block w-2 h-2 rounded-full bg-amber-400 shrink-0"
                                      />
                                    )}
                                  </div>
                                  {o.esOutlier && (
                                    <div className="text-[10px] font-semibold text-amber-800">
                                      ⚠ {o.motivoOutlier}
                                    </div>
                                  )}
                                </td>
                                <td className="px-3 py-2 text-neutral-700 whitespace-nowrap">
                                  {o.displayCity}
                                </td>
                                <td className="px-3 py-2 whitespace-nowrap font-semibold text-neutral-800">
                                  {o.zonaAuto}
                                </td>
                                <td className="px-3 py-2 text-right font-semibold">{o.cajas}</td>
                                <td className="px-3 py-2 text-right font-bold text-[#0D0F12] whitespace-nowrap">
                                  {o.pesoKg.toLocaleString()}
                                </td>
                                <td className="px-3 py-2 whitespace-nowrap">
                                  <span
                                    className={`px-2 py-0.5 rounded-full border text-[10px] font-bold ${
                                      THERMAL_BADGE[o.perfilTermico] || ''
                                    }`}
                                  >
                                    {o.perfilTermico}
                                  </span>
                                </td>
                                <td className="px-3 py-2 whitespace-nowrap">
                                  {canOperate ? (
                                    routes.length <= 20 || movingOrderNro === `tbl-${o.nroPedido}` ? (
                                      <select
                                        autoFocus={routes.length > 20}
                                        value={o.rutaAsignada}
                                        onBlur={() => {
                                          if (routes.length > 20) setMovingOrderNro(null);
                                        }}
                                        onChange={(e) => {
                                          handleMoveOrderToRoute(o.nroPedido, e.target.value);
                                          setMovingOrderNro(null);
                                        }}
                                        className="px-2 py-1 rounded-lg border border-neutral-300 bg-white text-xs font-bold text-[#0D0F12] cursor-pointer"
                                      >
                                        {routes.map((r) => (
                                          <option key={r.id} value={r.id}>
                                            {r.id}
                                          </option>
                                        ))}
                                      </select>
                                    ) : (
                                      <button
                                        type="button"
                                        onClick={() => setMovingOrderNro(`tbl-${o.nroPedido}`)}
                                        className="px-2 py-1 rounded-lg border border-neutral-300 hover:border-[#0D0F12] bg-white text-xs font-bold text-[#0D0F12] cursor-pointer"
                                      >
                                        {o.rutaAsignada} ▾
                                      </button>
                                    )
                                  ) : (
                                    <span className="font-bold text-[#0D0F12]">
                                      {o.rutaAsignada}
                                    </span>
                                  )}
                                </td>
                              </tr>
                            ))}
                          </React.Fragment>
                        );
                      })
                    : paginatedDetailOrders.map((o) => (
                        <tr
                          key={o.nroPedido}
                          className={`hover:bg-neutral-50 ${o.esOutlier ? 'bg-amber-50/60' : ''}`}
                        >
                          <td className="px-3 py-2 font-mono font-bold text-[#0D0F12] whitespace-nowrap">
                            {o.nroPedido}
                          </td>
                          <td
                            className="px-3 py-2 text-neutral-500 max-w-[140px] truncate"
                            title={o.archivoOrigen}
                          >
                            {o.archivoOrigen}
                          </td>
                          <td className="px-3 py-2 text-neutral-700 whitespace-nowrap">
                            {o.vendedor}
                          </td>
                          <td className="px-3 py-2">
                            <div className="font-bold text-[#0D0F12] flex items-center gap-1.5">
                              <span>{o.cliente}</span>
                              {o.gpsSource === 'CLIENT_GPS' && (
                                <span
                                  title="Coordenada GPS exacta verificada"
                                  className="inline-block w-2 h-2 rounded-full bg-emerald-500 shrink-0"
                                />
                              )}
                              {o.gpsSource === 'CITY_FALLBACK' && (
                                <span
                                  title="Coordenada aproximada de ciudad"
                                  className="inline-block w-2 h-2 rounded-full bg-amber-400 shrink-0"
                                />
                              )}
                            </div>
                            {o.esOutlier && (
                              <div className="text-[10px] font-semibold text-amber-800">
                                ⚠ {o.motivoOutlier}
                              </div>
                            )}
                          </td>
                          <td className="px-3 py-2 text-neutral-700 whitespace-nowrap">
                            {o.displayCity}
                          </td>
                          <td className="px-3 py-2 whitespace-nowrap font-semibold text-neutral-800">
                            {o.zonaAuto}
                          </td>
                          <td className="px-3 py-2 text-right font-semibold">{o.cajas}</td>
                          <td className="px-3 py-2 text-right font-bold text-[#0D0F12] whitespace-nowrap">
                            {o.pesoKg.toLocaleString()}
                          </td>
                          <td className="px-3 py-2 whitespace-nowrap">
                            <span
                              className={`px-2 py-0.5 rounded-full border text-[10px] font-bold ${
                                THERMAL_BADGE[o.perfilTermico] || ''
                              }`}
                            >
                              {o.perfilTermico}
                            </span>
                          </td>
                          <td className="px-3 py-2 whitespace-nowrap">
                            {canOperate ? (
                              routes.length <= 20 || movingOrderNro === `flat-${o.nroPedido}` ? (
                                <select
                                  autoFocus={routes.length > 20}
                                  value={o.rutaAsignada}
                                  onBlur={() => {
                                    if (routes.length > 20) setMovingOrderNro(null);
                                  }}
                                  onChange={(e) => {
                                    handleMoveOrderToRoute(o.nroPedido, e.target.value);
                                    setMovingOrderNro(null);
                                  }}
                                  className="px-2 py-1 rounded-lg border border-neutral-300 bg-white text-xs font-bold text-[#0D0F12] cursor-pointer"
                                >
                                  {routes.map((r) => (
                                    <option key={r.id} value={r.id}>
                                      {r.id}
                                    </option>
                                  ))}
                                </select>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setMovingOrderNro(`flat-${o.nroPedido}`)}
                                  className="px-2 py-1 rounded-lg border border-neutral-300 hover:border-[#0D0F12] bg-white text-xs font-bold text-[#0D0F12] cursor-pointer"
                                >
                                  {o.rutaAsignada} ▾
                                </button>
                              )
                            ) : (
                              <span className="font-bold text-[#0D0F12]">{o.rutaAsignada}</span>
                            )}
                          </td>
                        </tr>
                      ))}
                </tbody>
              </table>
            </div>

            {effectiveDetailOrders.length > DETAIL_ORDERS_PER_PAGE && (
              <div className="px-4 py-3 border-t border-neutral-200 bg-neutral-50 rounded-b-2xl flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="text-neutral-600 font-semibold">
                  Mostrando {(safeDetailPage - 1) * DETAIL_ORDERS_PER_PAGE + 1}–
                  {Math.min(safeDetailPage * DETAIL_ORDERS_PER_PAGE, effectiveDetailOrders.length)}{' '}
                  de <b>{effectiveDetailOrders.length}</b> pedidos
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={safeDetailPage <= 1}
                    onClick={() => setDetailTablePage((p) => Math.max(1, p - 1))}
                    className="px-3 py-1.5 rounded-lg border border-neutral-300 bg-white hover:bg-neutral-100 disabled:opacity-40 font-bold text-[#0D0F12] cursor-pointer"
                  >
                    Anterior
                  </button>
                  <span className="px-2.5 py-1 font-extrabold text-[#0D0F12]">
                    Pág. {safeDetailPage} / {totalDetailPages}
                  </span>
                  <button
                    type="button"
                    disabled={safeDetailPage >= totalDetailPages}
                    onClick={() => setDetailTablePage((p) => Math.min(totalDetailPages, p + 1))}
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

      {/* Paste Report Modal */}
      {showPasteModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl w-full max-w-2xl shadow-2xl overflow-hidden">
            <div className="px-5 py-4 bg-[#0D0F12] text-white flex items-center justify-between">
              <h3 className="font-bold text-base">Pegar Reporte de S4us / Zeus / Excel</h3>
              <button
                type="button"
                onClick={() => setShowPasteModal(false)}
                className="text-neutral-400 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-5 space-y-3">
              <div>
                <label className="block text-xs font-bold text-neutral-600 mb-1">
                  Etiqueta del lote (si incluye Sur/Oeste/Norte ayuda a clasificar Maracaibo)
                </label>
                <input
                  type="text"
                  value={pasteLabel}
                  onChange={(e) => setPasteLabel(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-neutral-300 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-neutral-600 mb-1">
                  Contenido del reporte o filas copiadas
                </label>
                <textarea
                  rows={9}
                  value={pasteText}
                  onChange={(e) => setPasteText(e.target.value)}
                  placeholder="Pega aquí el texto del reporte S4us, Zeus o celdas de Excel (CSV/TSV)..."
                  className="w-full p-3 rounded-xl border border-neutral-300 text-xs font-mono"
                />
              </div>
              <div className="flex flex-wrap justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setShowPasteModal(false)}
                  className="px-4 py-2 rounded-xl border border-neutral-300 text-xs font-bold text-neutral-700 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  disabled={parsing || !pasteText.trim()}
                  onClick={() => void handlePasteSubmit(false)}
                  className="px-4 py-2 rounded-xl bg-[#0D0F12] hover:bg-neutral-800 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                >
                  Leer Local (0 tokens)
                </button>
                <button
                  type="button"
                  disabled={parsing || !pasteText.trim()}
                  onClick={() => void handlePasteSubmit(true)}
                  className="px-4 py-2 rounded-xl bg-[#C00A14] hover:bg-[#9B070F] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  Leer con Gemini IA
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Confirm & Dispatch Route Modal */}
      {confirmModalRoute && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl w-full max-w-md shadow-2xl">
            <div className="px-5 py-4 bg-[#0D0F12] text-white rounded-t-2xl flex items-center justify-between">
              <h3 className="font-bold text-base">
                Asignar y Enviar {confirmModalRoute.id} a App Choferes
              </h3>
              <button
                type="button"
                onClick={() => setConfirmModalRoute(null)}
                className="text-neutral-400 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleConfirmSubmit} className="p-5 space-y-3.5">
              <div className="rounded-xl bg-neutral-50 border border-neutral-200 p-3 text-xs space-y-1">
                <div className="flex justify-between">
                  <span className="text-neutral-500">Zona:</span>
                  <span className="font-bold text-[#0D0F12]">{confirmModalRoute.zonaLabel}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-neutral-500">Unidad:</span>
                  <span className="font-bold text-[#0D0F12]">
                    {confirmModalRoute.camionPlaca || 'RETIRO EN PLANTA'}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-neutral-500">Carga:</span>
                  <span className="font-bold text-[#0D0F12]">
                    {confirmModalRoute.totalPedidos} pedidos · {confirmModalRoute.totalClientes}{' '}
                    clientes · {confirmModalRoute.pesoTotalKg.toLocaleString()} kg (
                    {confirmModalRoute.ocupacionPct}%)
                  </span>
                </div>
              </div>

              {confirmModalRoute.zonaCodigo !== 'Z-08' && (
                <div>
                  <label className="block text-xs font-bold text-neutral-600 mb-1">
                    Chofer Asignado (Plantilla Codizulca) *
                  </label>
                  <DriverPicker
                    drivers={drivers}
                    selectedDriverId={confirmModalRoute.choferId}
                    selectedDriverName={confirmModalRoute.chofer}
                    assignedDriversInSim={assignedDriversInSim}
                    currentRouteId={confirmModalRoute.id}
                    truckHabitualDriver={
                      confirmModalRoute.camionPlaca
                        ? fleet.find((f) => f.placa === confirmModalRoute.camionPlaca)?.chofer
                        : undefined
                    }
                    onSelect={(sel) => handleChangeRouteDriver(confirmModalRoute.id, sel)}
                  />
                </div>
              )}

              <div className="rounded-xl bg-amber-50 border border-amber-200 px-3 py-2 text-[11px] text-amber-950 font-semibold">
                La ruta aparecerá de inmediato en la <b>App de Choferes</b> como{' '}
                <b>Pendiente por Aceptar</b>. El trazado de entregas iniciará cuando el chofer la
                acepte en su celular.
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-neutral-600 mb-1">
                    Coordinador *
                  </label>
                  <input
                    type="text"
                    required
                    value={confirmCoord}
                    onChange={(e) => setConfirmCoord(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-neutral-300 text-xs font-semibold"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-neutral-600 mb-1">
                    Fecha Despacho *
                  </label>
                  <input
                    type="date"
                    required
                    value={confirmDate}
                    onChange={(e) => setConfirmDate(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-neutral-300 text-xs font-semibold"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-bold text-neutral-600 mb-1">
                  Observaciones para el chofer (opcional)
                </label>
                <textarea
                  rows={2}
                  value={confirmNotes}
                  onChange={(e) => setConfirmNotes(e.target.value)}
                  placeholder="Ej. Salida 6:30 AM, prioridad cadena de frío..."
                  className="w-full px-3 py-2 rounded-xl border border-neutral-300 text-xs"
                />
              </div>

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setConfirmModalRoute(null)}
                  className="px-4 py-2 rounded-xl border border-neutral-300 text-xs font-bold text-neutral-700 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={confirming}
                  className="px-5 py-2 rounded-xl bg-[#C00A14] hover:bg-[#9B070F] text-white text-xs font-extrabold cursor-pointer disabled:opacity-60"
                >
                  {confirming ? 'Enviando a App Choferes...' : 'Asignar y Enviar Ruta'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {/* Share Driver Link Modal right after Route Confirmation */}
      {/* Modal: Agregar Pedidos a Ruta (Manual Load Reconciliation) */}
      {addOrderTargetRouteId && (() => {
        const targetRoute = routes.find((r) => r.id === addOrderTargetRouteId);
        if (!targetRoute) return null;
        const q = addOrderSearch.trim().toLowerCase();
        const candidates = orders
          .filter((o) => o.rutaAsignada !== targetRoute.id)
          .filter((o) => {
            if (addOrderFilter === 'UNASSIGNED') return o.rutaAsignada === 'SIN_RUTA';
            if (addOrderFilter === 'OTHER_ROUTES') return o.rutaAsignada !== 'SIN_RUTA';
            return true;
          })
          .filter((o) => {
            if (!q) return true;
            return (
              o.nroPedido.toLowerCase().includes(q) ||
              o.cliente.toLowerCase().includes(q) ||
              (o.displayCity || '').toLowerCase().includes(q) ||
              (o.zonaCodigo || o.zonaAuto || '').toLowerCase().includes(q) ||
              (o.vendedor || '').toLowerCase().includes(q) ||
              o.items.some((it) => it.descripcion.toLowerCase().includes(q))
            );
          })
          .sort((a, b) => {
            if (a.rutaAsignada === 'SIN_RUTA' && b.rutaAsignada !== 'SIN_RUTA') return -1;
            if (a.rutaAsignada !== 'SIN_RUTA' && b.rutaAsignada === 'SIN_RUTA') return 1;
            return a.rutaAsignada.localeCompare(b.rutaAsignada);
          });

        const selectedOrders = candidates.filter((o) => selectedOrderNrosToAdd.has(o.nroPedido));
        const addedKg = selectedOrders.reduce((s, o) => s + o.pesoKg, 0);
        const addedBoxes = selectedOrders.reduce((s, o) => s + o.cajas, 0);
        const projKg = targetRoute.pesoTotalKg + addedKg;
        const projPct =
          targetRoute.capacidadKg > 0 ? Math.round((projKg / targetRoute.capacidadKg) * 100) : 0;

        return (
          <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
            <div className="bg-white rounded-2xl max-w-3xl w-full max-h-[88vh] flex flex-col overflow-hidden shadow-2xl border border-neutral-200">
              <div className="bg-[#0D0F12] text-white px-5 py-3.5 flex items-center justify-between gap-3">
                <div>
                  <h4 className="font-black text-sm flex items-center gap-2">
                    <Package className="w-4 h-4 text-[#E53935]" />
                    Agregar Pedidos a {targetRoute.id} ({targetRoute.zonaCodigo})
                  </h4>
                  <div className="text-[11px] text-neutral-300 mt-0.5">
                    Actual: <b>{targetRoute.totalPedidos} ped.</b> ·{' '}
                    <b>{targetRoute.pesoTotalKg.toLocaleString()} kg</b> /{' '}
                    {targetRoute.capacidadKg > 0 ? `${targetRoute.capacidadKg.toLocaleString()} kg` : 'Sin unidad'} ({targetRoute.ocupacionPct}%)
                    {selectedOrders.length > 0 && (
                      <span className={`ml-2 font-extrabold ${projPct > 100 ? 'text-red-400' : projPct >= 65 ? 'text-emerald-400' : 'text-amber-300'}`}>
                        → Proyectado (+{selectedOrders.length} ped. · +{addedBoxes} cj · +{addedKg.toLocaleString()} kg):{' '}
                        {projKg.toLocaleString()} kg ({projPct}%)
                      </span>
                    )}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setAddOrderTargetRouteId(null)}
                  className="text-neutral-400 hover:text-white cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="p-3 border-b border-neutral-200 bg-neutral-50 flex flex-wrap items-center gap-2">
                <div className="relative flex-1 min-w-[200px]">
                  <Search className="w-3.5 h-3.5 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={addOrderSearch}
                    onChange={(e) => setAddOrderSearch(e.target.value)}
                    placeholder="Buscar por pedido, cliente, ciudad, vendedor o producto..."
                    className="w-full pl-8 pr-3 py-1.5 rounded-xl border border-neutral-300 bg-white text-xs"
                  />
                </div>
                <div className="flex items-center gap-1 text-[11px] font-bold">
                  <button
                    type="button"
                    onClick={() => setAddOrderFilter('ALL')}
                    className={`px-2.5 py-1 rounded-lg border cursor-pointer ${addOrderFilter === 'ALL' ? 'bg-[#0D0F12] text-white border-[#0D0F12]' : 'bg-white text-neutral-700 border-neutral-300'}`}
                  >
                    Todos
                  </button>
                  <button
                    type="button"
                    onClick={() => setAddOrderFilter('UNASSIGNED')}
                    className={`px-2.5 py-1 rounded-lg border cursor-pointer ${addOrderFilter === 'UNASSIGNED' ? 'bg-amber-600 text-white border-amber-600' : 'bg-white text-amber-800 border-amber-300'}`}
                  >
                    Sin Ruta ({unassignedOrders.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setAddOrderFilter('OTHER_ROUTES')}
                    className={`px-2.5 py-1 rounded-lg border cursor-pointer ${addOrderFilter === 'OTHER_ROUTES' ? 'bg-[#0D0F12] text-white border-[#0D0F12]' : 'bg-white text-neutral-700 border-neutral-300'}`}
                  >
                    Otras Rutas
                  </button>
                </div>
              </div>

              <div className="flex-1 overflow-y-auto divide-y divide-neutral-100">
                {candidates.length === 0 ? (
                  <div className="p-8 text-center text-xs text-neutral-400">
                    No hay pedidos disponibles con este filtro.
                  </div>
                ) : (
                  candidates.map((o) => {
                    const checked = selectedOrderNrosToAdd.has(o.nroPedido);
                    return (
                      <div
                        key={o.nroPedido}
                        className={`px-4 py-2 flex items-center justify-between gap-2 text-xs hover:bg-neutral-50 ${checked ? 'bg-emerald-50/60' : ''}`}
                      >
                        <label className="flex items-center gap-2.5 min-w-0 flex-1 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) => {
                              setSelectedOrderNrosToAdd((prev) => {
                                const next = new Set(prev);
                                if (e.target.checked) next.add(o.nroPedido);
                                else next.delete(o.nroPedido);
                                return next;
                              });
                            }}
                            className="rounded border-neutral-300"
                          />
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] font-extrabold shrink-0 ${o.rutaAsignada === 'SIN_RUTA' ? 'bg-amber-100 text-amber-900 border border-amber-300' : 'bg-neutral-100 text-neutral-700 border border-neutral-300'}`}
                          >
                            {o.rutaAsignada === 'SIN_RUTA' ? 'SIN RUTA' : o.rutaAsignada}
                          </span>
                          <span className="font-mono font-extrabold text-[#0D0F12] shrink-0">
                            {o.nroPedido}
                          </span>
                          <div className="min-w-0 truncate">
                            <span className="font-bold text-[#0D0F12]">{o.cliente}</span>
                            <span className="text-neutral-500 ml-1.5">
                              · {o.displayCity} · {o.cajas} cj · {o.pesoKg.toLocaleString()} kg · {o.perfilTermico}
                            </span>
                          </div>
                        </label>
                        <button
                          type="button"
                          onClick={() => {
                            handleAddOrdersToRoute([o.nroPedido], targetRoute.id);
                            setSelectedOrderNrosToAdd((prev) => {
                              const next = new Set(prev);
                              next.delete(o.nroPedido);
                              return next;
                            });
                          }}
                          className="px-2.5 py-1 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-[11px] font-bold shrink-0 inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Plus className="w-3 h-3" />
                          Agregar
                        </button>
                      </div>
                    );
                  })
                )}
              </div>

              <div className="px-5 py-3 border-t border-neutral-200 bg-neutral-50 flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => setAddOrderTargetRouteId(null)}
                  className="px-4 py-1.5 rounded-xl border border-neutral-300 bg-white text-xs font-bold text-neutral-700 cursor-pointer"
                >
                  Cerrar
                </button>
                <button
                  type="button"
                  disabled={selectedOrders.length === 0}
                  onClick={() => {
                    handleAddOrdersToRoute(
                      selectedOrders.map((o) => o.nroPedido),
                      targetRoute.id
                    );
                    setSelectedOrderNrosToAdd(new Set());
                    setAddOrderTargetRouteId(null);
                  }}
                  className="px-4 py-1.5 rounded-xl bg-[#0D0F12] hover:bg-[#C00A14] disabled:opacity-40 text-white text-xs font-extrabold cursor-pointer transition"
                >
                  Agregar seleccionados ({selectedOrders.length})
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Modal: Cotejo Previo de Pedidos Manuales por Vendedor */}
      {pmPreviewData && (() => {
        type SellerGroup = {
          sellerKey: string;
          display: string;
          supervisor: string;
          usualLabel: string;
          items: Array<{
            order: SimOrder;
            fecha: string;
            statusRaw: string;
            isBacklog: boolean;
            check: { alert: boolean; reason: string; usualLabel: string };
          }>;
          totalCajas: number;
          totalKg: number;
          backlogCount: number;
          alertCount: number;
          zonesDetected: string[];
        };

        const gMap = new Map<string, SellerGroup>();
        for (const it of pmPreviewData.items) {
          const display = resolveSellerDisplayName(it.order.vendedor) || 'SIN VENDEDOR';
          const sellerKey = normalizeSellerKey(display) || 'SIN VENDEDOR';
          const check = evaluatePmOrderZoning(it.order, sellerZoneMap);
          let grp = gMap.get(sellerKey);
          if (!grp) {
            grp = {
              sellerKey,
              display,
              supervisor: resolveSellerSupervisor(display),
              usualLabel: check.usualLabel,
              items: [],
              totalCajas: 0,
              totalKg: 0,
              backlogCount: 0,
              alertCount: 0,
              zonesDetected: [],
            };
            gMap.set(sellerKey, grp);
          }
          grp.items.push({ ...it, check });
          grp.totalCajas += Number(it.order.cajas) || 0;
          grp.totalKg += Number(it.order.pesoKg) || 0;
          if (it.isBacklog) grp.backlogCount += 1;
          if (check.alert) grp.alertCount += 1;
          if (it.order.zonaCodigo && !grp.zonesDetected.includes(it.order.zonaCodigo)) {
            grp.zonesDetected.push(it.order.zonaCodigo);
          }
        }

        const allGroups = Array.from(gMap.values()).sort(
          (a, b) => b.alertCount - a.alertCount || a.display.localeCompare(b.display)
        );
        const totalAlerts = allGroups.reduce((s, g) => s + g.alertCount, 0);
        const totalBacklog = pmPreviewData.items.filter((x) => x.isBacklog).length;
        const totalBoxesAll = pmPreviewData.items.reduce((s, x) => s + (Number(x.order.cajas) || 0), 0);
        const totalKgAll = pmPreviewData.items.reduce((s, x) => s + (Number(x.order.pesoKg) || 0), 0);

        const q = normSearch(pmSellerSearch);
        const visibleGroups = allGroups.filter((g) => {
          if (pmOnlyZoneAlerts && g.alertCount === 0) return false;
          if (!q) return true;
          return (
            normSearch(g.display).includes(q) ||
            normSearch(g.supervisor).includes(q) ||
            g.zonesDetected.some((z) => normSearch(z).includes(q)) ||
            g.items.some(
              (x) =>
                normSearch(x.order.nroPedido).includes(q) ||
                normSearch(x.order.cliente).includes(q) ||
                normSearch(x.order.displayCity).includes(q)
            )
          );
        });

        const selectedOrders = pmPreviewData.items
          .filter((x) => {
            const k = normalizeSellerKey(resolveSellerDisplayName(x.order.vendedor)) || 'SIN VENDEDOR';
            return pmSelectedSellers.has(k);
          })
          .map((x) => x.order);

        return (
          <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4">
            <div className="bg-white rounded-2xl border border-neutral-200 max-w-5xl w-full max-h-[90vh] flex flex-col overflow-hidden shadow-2xl">
              <div className="bg-[#0D0F12] text-white px-5 py-3.5 flex items-center justify-between border-b-2 border-[#C00A14]">
                <div>
                  <div className="flex items-center gap-2">
                    <Users className="w-4 h-4 text-[#E53935]" />
                    <h3 className="font-extrabold text-sm sm:text-base">
                      Cotejo de Pedidos Manuales por Vendedor ({pmPreviewData.today})
                    </h3>
                  </div>
                  <p className="text-[11px] text-neutral-300 mt-0.5">
                    ✓ Solo pedidos aprobados por CxC (Por Facturar + Facturados · excluye Pendiente CxC y Rechazados). Revisa vendedores y alertas de zonificación antes de enrutar junto con S4us.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setPmPreviewData(null)}
                  className="text-neutral-400 hover:text-white cursor-pointer p-1"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* KPI Summary Strip */}
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 px-5 py-3 bg-neutral-50 border-b border-neutral-200 text-xs">
                <div className="bg-white rounded-xl border border-neutral-200 px-3 py-2">
                  <div className="text-[10px] font-bold uppercase text-neutral-500">Pedidos PM</div>
                  <div className="font-extrabold text-[#0D0F12]">
                    {pmPreviewData.items.length}
                    {totalBacklog > 0 && (
                      <span className="text-[10px] font-semibold text-amber-700 ml-1">
                        ({totalBacklog} ant. + {pmPreviewData.items.length - totalBacklog} hoy)
                      </span>
                    )}
                  </div>
                </div>
                <div className="bg-white rounded-xl border border-neutral-200 px-3 py-2">
                  <div className="text-[10px] font-bold uppercase text-neutral-500">Vendedores</div>
                  <div className="font-extrabold text-[#0D0F12]">
                    {pmSelectedSellers.size} / {allGroups.length} sel.
                  </div>
                </div>
                <div className="bg-white rounded-xl border border-neutral-200 px-3 py-2">
                  <div className="text-[10px] font-bold uppercase text-neutral-500">Total Cajas</div>
                  <div className="font-extrabold text-[#0D0F12]">{totalBoxesAll.toFixed(1)} cj</div>
                </div>
                <div className="bg-white rounded-xl border border-neutral-200 px-3 py-2">
                  <div className="text-[10px] font-bold uppercase text-neutral-500">Total Kilos</div>
                  <div className="font-extrabold text-[#0D0F12]">{totalKgAll.toFixed(1)} kg</div>
                </div>
                <div
                  className={`rounded-xl border px-3 py-2 ${
                    totalAlerts > 0
                      ? 'bg-amber-50 border-amber-300 text-amber-900'
                      : 'bg-emerald-50 border-emerald-200 text-emerald-800'
                  }`}
                >
                  <div className="text-[10px] font-bold uppercase">Alertas Zona</div>
                  <div className="font-extrabold">
                    {totalAlerts > 0 ? `⚠️ ${totalAlerts} revisar` : '0 (Todo OK)'}
                  </div>
                </div>
              </div>

              {/* Controls Bar */}
              <div className="px-5 py-2.5 border-b border-neutral-200 flex flex-wrap items-center justify-between gap-2 bg-white">
                <div className="relative flex-1 min-w-[220px]">
                  <Search className="w-3.5 h-3.5 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={pmSellerSearch}
                    onChange={(e) => setPmSellerSearch(e.target.value)}
                    placeholder="Buscar vendedor, supervisor, cliente, pedido o zona..."
                    className="w-full pl-8 pr-3 py-1.5 rounded-xl border border-neutral-300 text-xs focus:outline-none focus:border-[#C00A14]"
                  />
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setPmSelectedSellers(new Set(allGroups.map((g) => g.sellerKey)))}
                    className="px-2.5 py-1.5 rounded-lg border border-neutral-300 bg-white hover:bg-neutral-100 text-[11px] font-bold text-[#0D0F12] cursor-pointer"
                  >
                    Todos
                  </button>
                  <button
                    type="button"
                    onClick={() => setPmSelectedSellers(new Set())}
                    className="px-2.5 py-1.5 rounded-lg border border-neutral-300 bg-white hover:bg-neutral-100 text-[11px] font-bold text-neutral-700 cursor-pointer"
                  >
                    Ninguno
                  </button>
                  <button
                    type="button"
                    onClick={() => setPmOnlyZoneAlerts((v) => !v)}
                    className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer ${
                      pmOnlyZoneAlerts
                        ? 'bg-amber-600 text-white border-amber-700'
                        : 'bg-amber-50 text-amber-900 border-amber-300 hover:bg-amber-100'
                    }`}
                  >
                    <AlertTriangle className="w-3.5 h-3.5" />
                    Solo con alerta de zona ({totalAlerts})
                  </button>
                </div>
              </div>

              {/* Seller Groups List */}
              <div className="flex-1 overflow-y-auto p-4 space-y-2.5 bg-neutral-50">
                {visibleGroups.map((g) => {
                  const isChecked = pmSelectedSellers.has(g.sellerKey);
                  const isExpanded = expandedPmSeller === g.sellerKey;
                  return (
                    <div
                      key={g.sellerKey}
                      className={`rounded-xl border bg-white overflow-hidden transition ${
                        g.alertCount > 0 ? 'border-amber-300' : 'border-neutral-200'
                      }`}
                    >
                      <div className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
                        <label className="flex items-center gap-2.5 cursor-pointer flex-1 min-w-[240px]">
                          <input
                            type="checkbox"
                            checked={isChecked}
                            onChange={() => {
                              setPmSelectedSellers((prev) => {
                                const next = new Set(prev);
                                if (next.has(g.sellerKey)) next.delete(g.sellerKey);
                                else next.add(g.sellerKey);
                                return next;
                              });
                            }}
                            className="w-4 h-4 accent-[#C00A14]"
                          />
                          <div>
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-extrabold text-xs sm:text-sm text-[#0D0F12]">
                                {g.display}
                              </span>
                              <span className="px-1.5 py-0.5 rounded bg-neutral-100 text-[10px] font-bold text-neutral-700">
                                Sup: {g.supervisor}
                              </span>
                              <span className="px-1.5 py-0.5 rounded bg-sky-50 border border-sky-200 text-[10px] font-bold text-sky-800">
                                Habitual: {g.usualLabel}
                              </span>
                            </div>
                            <div className="text-[11px] text-neutral-600 mt-0.5 flex flex-wrap items-center gap-2">
                              <span>
                                <b>{g.items.length}</b> ped.
                              </span>
                              <span>·</span>
                              <span>
                                <b>{g.totalCajas.toFixed(1)}</b> cj
                              </span>
                              <span>·</span>
                              <span>
                                <b>{g.totalKg.toFixed(1)}</b> kg
                              </span>
                              <span>·</span>
                              <span>Zonas: {g.zonesDetected.sort().join(', ') || 'N/A'}</span>
                              {g.backlogCount > 0 && (
                                <span className="text-amber-700 font-semibold">
                                  ({g.backlogCount} días ant.)
                                </span>
                              )}
                            </div>
                          </div>
                        </label>

                        <div className="flex items-center gap-2">
                          {g.alertCount > 0 ? (
                            <span className="px-2 py-0.5 rounded-full bg-amber-100 border border-amber-300 text-amber-900 text-[11px] font-extrabold inline-flex items-center gap-1">
                              <AlertTriangle className="w-3 h-3" />
                              {g.alertCount} alerta{g.alertCount === 1 ? '' : 's'}
                            </span>
                          ) : (
                            <span className="px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-700 text-[11px] font-bold inline-flex items-center gap-1">
                              <CheckCircle2 className="w-3 h-3" />
                              Zona OK
                            </span>
                          )}
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedPmSeller((prev) =>
                                prev === g.sellerKey ? null : g.sellerKey
                              )
                            }
                            className="px-2 py-1 rounded-lg border border-neutral-200 hover:bg-neutral-100 text-[11px] font-bold text-neutral-700 inline-flex items-center gap-1 cursor-pointer"
                          >
                            {isExpanded ? (
                              <>
                                Ocultar <ChevronUp className="w-3.5 h-3.5" />
                              </>
                            ) : (
                              <>
                                Ver pedidos <ChevronDown className="w-3.5 h-3.5" />
                              </>
                            )}
                          </button>
                        </div>
                      </div>

                      {isExpanded && (
                        <div className="border-t border-neutral-200 overflow-x-auto bg-neutral-50/70">
                          <table className="w-full text-left text-[11px]">
                            <thead className="bg-neutral-100 text-neutral-600 uppercase text-[10px]">
                              <tr>
                                <th className="px-3 py-1.5">Pedido</th>
                                <th className="px-3 py-1.5">Fecha</th>
                                <th className="px-3 py-1.5">Cliente</th>
                                <th className="px-3 py-1.5">Ciudad</th>
                                <th className="px-3 py-1.5">Zona</th>
                                <th className="px-3 py-1.5 text-right">Cajas</th>
                                <th className="px-3 py-1.5 text-right">Kg</th>
                                <th className="px-3 py-1.5">Validación Zona</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-neutral-200">
                              {g.items.map((x) => (
                                <tr
                                  key={x.order.nroPedido}
                                  className={x.check.alert ? 'bg-amber-50/80' : 'bg-white'}
                                >
                                  <td className="px-3 py-1.5 font-mono font-bold">
                                    {x.order.nroPedido}
                                  </td>
                                  <td className="px-3 py-1.5 whitespace-nowrap">
                                    {x.fecha}
                                    {x.isBacklog && (
                                      <span className="ml-1 px-1 rounded bg-amber-100 text-amber-800 text-[9px] font-bold">
                                        ANT
                                      </span>
                                    )}
                                  </td>
                                  <td className="px-3 py-1.5">{x.order.cliente}</td>
                                  <td className="px-3 py-1.5">{x.order.displayCity}</td>
                                  <td className="px-3 py-1.5 font-bold">
                                    {x.order.zonaCodigo || 'Z-99'}
                                  </td>
                                  <td className="px-3 py-1.5 text-right">{x.order.cajas}</td>
                                  <td className="px-3 py-1.5 text-right font-bold">
                                    {x.order.pesoKg.toFixed(1)}
                                  </td>
                                  <td
                                    className={`px-3 py-1.5 font-semibold ${
                                      x.check.alert ? 'text-amber-800' : 'text-emerald-700'
                                    }`}
                                  >
                                    {x.check.alert ? `⚠️ ${x.check.reason}` : '✓ OK'}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  );
                })}
                {visibleGroups.length === 0 && (
                  <div className="text-center py-8 text-xs text-neutral-500">
                    No hay vendedores que coincidan con el filtro actual.
                  </div>
                )}
              </div>

              {/* Modal Footer */}
              <div className="px-5 py-3 bg-white border-t border-neutral-200 flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs text-neutral-600">
                  Seleccionados: <b>{selectedOrders.length}</b> pedidos de{' '}
                  <b>{pmSelectedSellers.size}</b> vendedores
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={selectedOrders.length === 0}
                    onClick={() => {
                      const ok = openPmBySellerPrintReport(selectedOrders, {
                        coordinator: userName,
                        sellerZones: sellerZoneMap,
                        zonesByCode,
                        subtitle: `Pre-cotejo Pedidos Manuales (${pmPreviewData.today} · ${selectedOrders.length} pedidos)`,
                      });
                      if (!ok) {
                        onNotify(
                          'Permite las ventanas emergentes en tu navegador para abrir el Reporte PM.',
                          'error'
                        );
                      }
                    }}
                    className="px-3 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    Reporte PM (PDF)
                  </button>
                  <button
                    type="button"
                    disabled={selectedOrders.length === 0}
                    onClick={() =>
                      exportPmBySellerExcel(selectedOrders, {
                        coordinator: userName,
                        sellerZones: sellerZoneMap,
                        zonesByCode,
                      })
                    }
                    className="px-3 py-2 rounded-xl border border-amber-300 bg-amber-50 hover:bg-amber-100 disabled:opacity-50 text-amber-900 text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <FileSpreadsheet className="w-3.5 h-3.5 text-amber-700" />
                    Excel PM (Vendedor)
                  </button>
                  <button
                    type="button"
                    disabled={selectedOrders.length === 0}
                    onClick={confirmImportPmFromPreview}
                    className="px-4 py-2 rounded-xl bg-[#C00A14] hover:bg-[#9B070F] disabled:opacity-50 text-white text-xs font-extrabold inline-flex items-center gap-1.5 shadow-md cursor-pointer"
                  >
                    <Route className="w-3.5 h-3.5" />
                    Enrutar Seleccionados con S4us ({selectedOrders.length} ped.)
                  </button>
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {sharedConfirmedRoute && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl w-full max-w-md shadow-2xl overflow-hidden">
            <div className="px-5 py-4 bg-[#0D0F12] text-white flex items-center justify-between">
              <h3 className="font-bold text-base flex items-center gap-2">
                <CheckCircle2 className="w-5 h-5 text-emerald-400" />
                Ruta {sharedConfirmedRoute.codigo_registro} Enviada al Chofer
              </h3>
              <button
                type="button"
                onClick={() => setSharedConfirmedRoute(null)}
                className="text-neutral-400 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-5 space-y-4 text-xs">
              <div className="rounded-xl bg-amber-50 border border-amber-300 px-3 py-2 text-[11px] font-bold text-amber-950">
                🔔 Estado actual: <b>PENDIENTE POR ACEPTAR</b>. El chofer debe presionar{' '}
                <b>&ldquo;Aceptar Ruta e Iniciar Entregas&rdquo;</b> en su celular para comenzar el
                trazado.
              </div>
              <div className="rounded-xl bg-neutral-50 border border-neutral-200 p-3 space-y-1">
                <div>
                  <b>Chofer:</b> {sharedConfirmedRoute.chofer} ·{' '}
                  <b>Unidad:</b> {sharedConfirmedRoute.camion_placa || 'RETIRO'}
                </div>
                <div>
                  <b>Carga:</b> {sharedConfirmedRoute.total_pedidos} pedidos ·{' '}
                  {sharedConfirmedRoute.total_cajas} cajas ·{' '}
                  {Number(sharedConfirmedRoute.peso_total_kg).toLocaleString()} kg
                </div>
              </div>

              {(() => {
                const routeLink = sharedConfirmedRoute.driver_token
                  ? `${window.location.origin}/?chofer=${sharedConfirmedRoute.driver_token}`
                  : driverAppUrl;
                const waText = encodeURIComponent(
                  `🚚 *Ruta Codizulca Asignada (${sharedConfirmedRoute.codigo_sim})*\nChofer: ${sharedConfirmedRoute.chofer}\nUnidad: ${sharedConfirmedRoute.camion_placa || 'RETIRO'}\nPedidos: ${sharedConfirmedRoute.total_pedidos} (${sharedConfirmedRoute.total_cajas} cj)\n\nAbre este link en el CEDI con Wi-Fi para descargar el croquis offline y validar entregas/GPS:\n${routeLink}`
                );
                return (
                  <div className="space-y-2.5">
                    <label className="block font-bold text-neutral-700">
                      Enlace directo para el celular del chofer (App Offline):
                    </label>
                    <input
                      type="text"
                      readOnly
                      value={routeLink}
                      className="w-full px-3 py-2 rounded-xl border border-neutral-300 bg-neutral-50 font-mono text-[11px]"
                    />
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={async () => {
                          await navigator.clipboard.writeText(routeLink);
                          onNotify('Enlace del chofer copiado al portapapeles.');
                        }}
                        className="py-2.5 px-3 rounded-xl bg-[#0D0F12] hover:bg-neutral-800 text-white font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <Copy className="w-3.5 h-3.5" />
                        Copiar Enlace
                      </button>
                      <a
                        href={`https://wa.me/?text=${waText}`}
                        target="_blank"
                        rel="noreferrer"
                        className="py-2.5 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold flex items-center justify-center gap-1.5"
                      >
                        <Share2 className="w-3.5 h-3.5" />
                        Enviar WhatsApp
                      </a>
                    </div>
                  </div>
                );
              })()}

              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => setSharedConfirmedRoute(null)}
                  className="px-4 py-1.5 rounded-xl border border-neutral-300 font-bold text-neutral-700 cursor-pointer"
                >
                  Cerrar
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
