import React, { useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  AlertTriangle,
  ArrowDownCircle,
  ArrowUpCircle,
  Boxes,
  CalendarClock,
  CheckCircle2,
  ClipboardList,
  Edit3,
  FileSpreadsheet,
  History,
  Package,
  Plus,
  Search,
  ShoppingCart,
  Trash2,
  Truck,
  Wrench,
  X,
} from 'lucide-react';
import type {
  EnrCamion,
  EnrFlotaGasoil,
  EnrFlotaRepuesto,
  EnrInventarioMovimiento,
  EnrInventarioRepuesto,
  InventoryUnit,
  PartCategory,
  UserRole,
} from '../types';
import { evaluatePartLifespan } from '../lib/fleetTelemetryEngine';
import {
  ActiveFilterChips,
  MultiSelectDropdown,
  type FilterChipItem,
} from './MultiSelectDropdown';

interface FleetInventoryPanelProps {
  fleet: EnrCamion[];
  fuelLogs: EnrFlotaGasoil[];
  partLogs: EnrFlotaRepuesto[];
  inventoryItems: EnrInventarioRepuesto[];
  inventoryMovements: EnrInventarioMovimiento[];
  inventoryTablesReady: boolean;
  userRole: UserRole;
  onUpsertInventoryItem: (
    item: Omit<EnrInventarioRepuesto, 'id' | 'created_at' | 'updated_at'> & { id?: number }
  ) => Promise<EnrInventarioRepuesto>;
  onDeleteInventoryItem: (id: number) => Promise<void>;
  onRegisterInventoryEntry: (input: {
    inventario_id: number;
    cantidad: number;
    costo_unitario_usd?: number | null;
    proveedor?: string;
    referencia?: string;
    notas?: string;
  }) => Promise<{ stockAnterior: number; stockNuevo: number; itemNombre: string }>;
  onInstallInventoryPartOnTruck: (input: {
    inventario_id: number;
    placa: string;
    cantidad: number;
    fecha: string;
    km_camion: number;
    vida_util_km: number;
    vida_util_dias: number;
    proveedor_taller: string;
    notas: string;
  }) => Promise<{
    stockAnterior: number;
    stockNuevo: number;
    lowStock: boolean;
    proximaFecha: string | null;
    itemNombre: string;
    placa: string;
  }>;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}

const PART_CATEGORIES: {
  value: PartCategory;
  label: string;
  defaultKm: number;
  defaultDays: number;
}[] = [
  { value: 'TREN_DELANTERO', label: 'Tren Delantero / Amortiguadores', defaultKm: 40000, defaultDays: 365 },
  { value: 'ACEITE_FILTROS', label: 'Aceite y Filtros', defaultKm: 10000, defaultDays: 90 },
  { value: 'FRENOS', label: 'Sistema de Frenos', defaultKm: 25000, defaultDays: 180 },
  { value: 'BATERIA', label: 'Baterías y Carga', defaultKm: 50000, defaultDays: 365 },
  { value: 'CAVA_REFRIGERACION', label: 'Cava / Thermo Frío', defaultKm: 20000, defaultDays: 180 },
  { value: 'MOTOR', label: 'Motor / Correas', defaultKm: 45000, defaultDays: 365 },
  { value: 'TRANSMISION', label: 'Transmisión / Embrague', defaultKm: 60000, defaultDays: 365 },
  { value: 'ELECTRICO', label: 'Sistema Eléctrico', defaultKm: 35000, defaultDays: 270 },
  { value: 'OTRO', label: 'Otros Repuestos', defaultKm: 25000, defaultDays: 180 },
];

const CATEGORY_LABEL_MAP = Object.fromEntries(
  PART_CATEGORIES.map((c) => [c.value, c.label])
) as Record<PartCategory, string>;

const UNITS: InventoryUnit[] = ['UND', 'JUEGO', 'PAR', 'KIT', 'LITRO', 'GALON', 'CAJA'];

function normSearch(text: string): string {
  return String(text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .trim();
}

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function addDaysIso(baseIso: string, days: number): string {
  const ms = Date.parse(`${baseIso}T00:00:00Z`);
  if (!Number.isFinite(ms) || days <= 0) return '';
  return new Date(ms + days * 86400000).toISOString().slice(0, 10);
}

function formatQty(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/\.?0+$/, '');
}

function getStockLevel(item: EnrInventarioRepuesto): 'AGOTADO' | 'BAJO' | 'OPTIMO' {
  const cur = Number(item.stock_actual || 0);
  const min = Number(item.stock_minimo || 0);
  if (cur <= 0) return 'AGOTADO';
  if (cur <= min) return 'BAJO';
  return 'OPTIMO';
}

interface PurchaseRequestRow {
  key: string;
  priority: 'URGENTE' | 'ALTA' | 'PREVENTIVA';
  inventarioId: number | null;
  codigo: string;
  nombre: string;
  categoria: PartCategory;
  stockActual: number;
  stockMinimo: number;
  unidad: string;
  suggestedQty: number;
  unitCostUsd: number;
  estimatedTotalUsd: number;
  proveedor: string;
  motivo: string;
  affectedPlacas: string[];
}

export const FleetInventoryPanel: React.FC<FleetInventoryPanelProps> = ({
  fleet,
  fuelLogs,
  partLogs,
  inventoryItems,
  inventoryMovements,
  inventoryTablesReady,
  userRole,
  onUpsertInventoryItem,
  onDeleteInventoryItem,
  onRegisterInventoryEntry,
  onInstallInventoryPartOnTruck,
  onNotify,
}) => {
  const canManage =
    userRole === 'MASTER' || userRole === 'SUPERVISOR_FLOTA' || userRole === 'COORDINADOR_RUTAS';
  const isMaster = userRole === 'MASTER';

  const [innerView, setInnerView] = useState<'STOCK' | 'LIFESPAN' | 'PURCHASES'>('STOCK');

  // Stock filters
  const [search, setSearch] = useState('');
  const [selectedCategories, setSelectedCategories] = useState<string[]>([]);
  const [selectedStockLevels, setSelectedStockLevels] = useState<string[]>([]);

  // Lifespan filters
  const [lifeSearch, setLifeSearch] = useState('');
  const [lifeStatusFilter, setLifeStatusFilter] = useState<'ALL' | 'ALERT' | 'VIGENTE'>('ALL');

  // Modals
  const [itemModal, setItemModal] = useState<{
    id?: number;
    codigo: string;
    nombre: string;
    categoria: PartCategory;
    marca: string;
    compatibilidad: string;
    unidad_medida: InventoryUnit;
    stock_actual: string;
    stock_minimo: string;
    vida_util_km_default: string;
    vida_util_dias_default: string;
    costo_unitario_usd: string;
    proveedor_habitual: string;
    ubicacion_almacen: string;
    notas: string;
  } | null>(null);

  const [entryModal, setEntryModal] = useState<{
    item: EnrInventarioRepuesto;
    cantidad: string;
    costo_unitario_usd: string;
    proveedor: string;
    referencia: string;
    notas: string;
  } | null>(null);

  const [installModal, setInstallModal] = useState<{
    item: EnrInventarioRepuesto;
    placa: string;
    cantidad: string;
    fecha: string;
    km_camion: string;
    vida_util_km: string;
    vida_util_dias: string;
    proveedor_taller: string;
    notas: string;
  } | null>(null);

  const [saving, setSaving] = useState(false);

  // Current effective odometer per truck (fleet.km_actual + latest fuel odometer)
  const truckKmMap = useMemo(() => {
    const m = new Map<string, number>();
    fleet.forEach((t) => m.set(t.placa, Number(t.km_actual || 0)));
    fuelLogs.forEach((l) => {
      const prev = m.get(l.placa) || 0;
      if (Number(l.km_odometro || 0) > prev) {
        m.set(l.placa, Number(l.km_odometro));
      }
    });
    return m;
  }, [fleet, fuelLogs]);

  const truckByPlaca = useMemo(() => {
    const m = new Map<string, EnrCamion>();
    fleet.forEach((t) => m.set(t.placa, t));
    return m;
  }, [fleet]);

  const itemById = useMemo(() => {
    const m = new Map<number, EnrInventarioRepuesto>();
    inventoryItems.forEach((i) => m.set(i.id, i));
    return m;
  }, [inventoryItems]);

  // Evaluate durability / lifespan for every installed part on every truck
  const installedWithLifespan = useMemo(() => {
    const today = todayIso();
    return partLogs
      .map((part) => {
        const truck = truckByPlaca.get(part.placa);
        const currentKm = truckKmMap.get(part.placa) || 0;
        const life = evaluatePartLifespan(part, currentKm, today);
        const linkedItem =
          (part.inventario_id ? itemById.get(part.inventario_id) : undefined) ||
          inventoryItems.find(
            (inv) =>
              inv.categoria === part.categoria &&
              normSearch(part.repuesto).includes(normSearch(inv.nombre))
          );
        return { part, truck, currentKm, life, linkedItem };
      })
      .sort((a, b) => {
        const rank = { VENCIDO: 0, PROXIMO: 1, PREVENTIVO: 2, VIGENTE: 3 };
        return (
          rank[a.life.status] - rank[b.life.status] ||
          b.life.effectiveWearPct - a.life.effectiveWearPct ||
          a.part.placa.localeCompare(b.part.placa)
        );
      });
  }, [inventoryItems, itemById, partLogs, truckByPlaca, truckKmMap]);

  // Real-time Purchase Requisition Engine (Low stock + Installed parts expiring soon)
  const purchaseRequests = useMemo<PurchaseRequestRow[]>(() => {
    const rows: PurchaseRequestRow[] = [];
    const upcomingByInvId = new Map<number, { count: number; placas: string[] }>();

    installedWithLifespan.forEach(({ part, life, linkedItem }) => {
      if (life.status !== 'VENCIDO' && life.status !== 'PROXIMO') return;
      if (linkedItem) {
        const cur = upcomingByInvId.get(linkedItem.id) || { count: 0, placas: [] };
        cur.count += Number(part.cantidad_instalada || 1);
        if (!cur.placas.includes(part.placa)) cur.placas.push(part.placa);
        upcomingByInvId.set(linkedItem.id, cur);
      } else {
        // Installed part nearing expiration with no warehouse SKU yet -> flag purchase
        rows.push({
          key: `part-${part.id}`,
          priority: life.status === 'VENCIDO' ? 'URGENTE' : 'PREVENTIVA',
          inventarioId: null,
          codigo: 'SIN-SKU',
          nombre: part.repuesto,
          categoria: part.categoria,
          stockActual: 0,
          stockMinimo: 1,
          unidad: 'UND',
          suggestedQty: Math.max(1, Math.ceil(Number(part.cantidad_instalada || 1))),
          unitCostUsd: Number(part.costo_usd || 0),
          estimatedTotalUsd: Number(part.costo_usd || 0),
          proveedor: part.proveedor_taller || 'Por cotizar',
          motivo:
            life.status === 'VENCIDO'
              ? `Repuesto VENCIDO en unidad ${part.placa} sin stock en almacén (${life.effectiveWearPct}% desgaste).`
              : `Próximo vencimiento en unidad ${part.placa} (${
                  life.daysRemaining !== null ? `${life.daysRemaining} días` : `${life.kmRemaining.toLocaleString()} km`
                } restantes) sin stock en almacén.`,
          affectedPlacas: [part.placa],
        });
      }
    });

    inventoryItems
      .filter((i) => i.activo !== false)
      .forEach((item) => {
        const level = getStockLevel(item);
        const upcoming = upcomingByInvId.get(item.id);
        const upcomingQty = upcoming?.count || 0;
        const cur = Number(item.stock_actual || 0);
        const min = Number(item.stock_minimo || 0);
        const needsForUpcoming = upcomingQty > 0 && cur - upcomingQty < min;

        if (level === 'AGOTADO' || level === 'BAJO' || needsForUpcoming) {
          const targetStock = Math.max(min * 2, min + upcomingQty + 1);
          const suggestedQty = Math.max(1, Math.ceil(targetStock - cur));
          const priority: PurchaseRequestRow['priority'] =
            level === 'AGOTADO' || (upcomingQty > 0 && cur < upcomingQty)
              ? 'URGENTE'
              : level === 'BAJO'
              ? 'ALTA'
              : 'PREVENTIVA';

          const reasons: string[] = [];
          if (level === 'AGOTADO') {
            reasons.push(`Agotado en almacén (mín. ${formatQty(min)} ${item.unidad_medida})`);
          } else if (level === 'BAJO') {
            reasons.push(`Stock bajo: ${formatQty(cur)} ≤ mínimo ${formatQty(min)} ${item.unidad_medida}`);
          }
          if (upcoming && upcoming.placas.length > 0) {
            reasons.push(
              `Cambio próximo en ${upcoming.placas.length} unidad(es): ${upcoming.placas.join(', ')}`
            );
          }

          rows.push({
            key: `inv-${item.id}`,
            priority,
            inventarioId: item.id,
            codigo: item.codigo,
            nombre: item.nombre,
            categoria: item.categoria,
            stockActual: cur,
            stockMinimo: min,
            unidad: item.unidad_medida,
            suggestedQty,
            unitCostUsd: Number(item.costo_unitario_usd || 0),
            estimatedTotalUsd: +(suggestedQty * Number(item.costo_unitario_usd || 0)).toFixed(2),
            proveedor: item.proveedor_habitual || 'Por cotizar',
            motivo: reasons.join(' · '),
            affectedPlacas: upcoming?.placas || [],
          });
        }
      });

    const pRank = { URGENTE: 0, ALTA: 1, PREVENTIVA: 2 };
    return rows.sort(
      (a, b) =>
        pRank[a.priority] - pRank[b.priority] ||
        a.stockActual - b.stockActual ||
        a.nombre.localeCompare(b.nombre)
    );
  }, [installedWithLifespan, inventoryItems]);

  // KPI metrics
  const kpis = useMemo(() => {
    const totalSkus = inventoryItems.length;
    const totalUnits = inventoryItems.reduce((s, i) => s + Number(i.stock_actual || 0), 0);
    const totalValuation = inventoryItems.reduce(
      (s, i) => s + Number(i.stock_actual || 0) * Number(i.costo_unitario_usd || 0),
      0
    );
    const optimalCount = inventoryItems.filter((i) => getStockLevel(i) === 'OPTIMO').length;
    const lowOrEmptyCount = inventoryItems.filter((i) => getStockLevel(i) !== 'OPTIMO').length;
    const lifespanAlertsCount = installedWithLifespan.filter(
      (x) => x.life.status === 'VENCIDO' || x.life.status === 'PROXIMO'
    ).length;
    const expiredCount = installedWithLifespan.filter((x) => x.life.status === 'VENCIDO').length;
    const purchaseTotalUsd = purchaseRequests.reduce((s, r) => s + r.estimatedTotalUsd, 0);
    return {
      totalSkus,
      totalUnits,
      totalValuation,
      optimalCount,
      lowOrEmptyCount,
      lifespanAlertsCount,
      expiredCount,
      purchaseCount: purchaseRequests.length,
      purchaseTotalUsd,
    };
  }, [installedWithLifespan, inventoryItems, purchaseRequests]);

  // Filtered Stock
  const filteredItems = useMemo(() => {
    const q = normSearch(search);
    return inventoryItems.filter((item) => {
      if (selectedCategories.length > 0 && !selectedCategories.includes(item.categoria)) {
        return false;
      }
      const lvl = getStockLevel(item);
      if (selectedStockLevels.length > 0 && !selectedStockLevels.includes(lvl)) {
        return false;
      }
      if (
        q &&
        !(
          normSearch(item.codigo).includes(q) ||
          normSearch(item.nombre).includes(q) ||
          normSearch(item.marca).includes(q) ||
          normSearch(item.compatibilidad).includes(q) ||
          normSearch(item.proveedor_habitual).includes(q) ||
          normSearch(item.ubicacion_almacen).includes(q) ||
          normSearch(CATEGORY_LABEL_MAP[item.categoria] || item.categoria).includes(q)
        )
      ) {
        return false;
      }
      return true;
    });
  }, [inventoryItems, search, selectedCategories, selectedStockLevels]);

  const stockChips = useMemo<FilterChipItem[]>(() => {
    const chips: FilterChipItem[] = [];
    if (search.trim()) {
      chips.push({
        key: 'q',
        group: 'Búsqueda',
        label: search.trim(),
        onRemove: () => setSearch(''),
      });
    }
    selectedCategories.forEach((cat) =>
      chips.push({
        key: `cat-${cat}`,
        group: 'Categoría',
        label: CATEGORY_LABEL_MAP[cat as PartCategory] || cat,
        onRemove: () => setSelectedCategories((prev) => prev.filter((x) => x !== cat)),
      })
    );
    selectedStockLevels.forEach((lvl) =>
      chips.push({
        key: `lvl-${lvl}`,
        group: 'Nivel Stock',
        label: lvl,
        onRemove: () => setSelectedStockLevels((prev) => prev.filter((x) => x !== lvl)),
      })
    );
    return chips;
  }, [search, selectedCategories, selectedStockLevels]);

  // Filtered Lifespan rows
  const filteredLifespan = useMemo(() => {
    const q = normSearch(lifeSearch);
    return installedWithLifespan.filter(({ part, truck, life }) => {
      if (lifeStatusFilter === 'ALERT' && life.status !== 'VENCIDO' && life.status !== 'PROXIMO') {
        return false;
      }
      if (lifeStatusFilter === 'VIGENTE' && (life.status === 'VENCIDO' || life.status === 'PROXIMO')) {
        return false;
      }
      if (
        q &&
        !(
          normSearch(part.placa).includes(q) ||
          normSearch(part.repuesto).includes(q) ||
          normSearch(part.categoria).includes(q) ||
          normSearch(part.proveedor_taller).includes(q) ||
          normSearch(truck?.vehiculo || '').includes(q)
        )
      ) {
        return false;
      }
      return true;
    });
  }, [installedWithLifespan, lifeSearch, lifeStatusFilter]);

  const suggestNextSku = (): string => {
    const used = new Set<number>();
    inventoryItems.forEach((i) => {
      const m = i.codigo.match(/(\d+)$/);
      if (m) used.add(Number(m[1]));
    });
    for (let n = 1; n <= 9999; n++) {
      if (!used.has(n)) return `REP-${String(n).padStart(3, '0')}`;
    }
    return `REP-${String(inventoryItems.length + 1).padStart(3, '0')}`;
  };

  const openNewItemModal = () => {
    const defaultCat = PART_CATEGORIES[0];
    setItemModal({
      codigo: suggestNextSku(),
      nombre: '',
      categoria: defaultCat.value,
      marca: '',
      compatibilidad: 'ISUZU NKR / NPR',
      unidad_medida: 'UND',
      stock_actual: '4',
      stock_minimo: '2',
      vida_util_km_default: String(defaultCat.defaultKm),
      vida_util_dias_default: String(defaultCat.defaultDays),
      costo_unitario_usd: '0',
      proveedor_habitual: '',
      ubicacion_almacen: '',
      notas: '',
    });
  };

  const openInstallModal = (item: EnrInventarioRepuesto, defaultPlaca = '') => {
    const firstPlaca = defaultPlaca || fleet[0]?.placa || '';
    const truckKm = firstPlaca ? truckKmMap.get(firstPlaca) || 0 : 0;
    setInstallModal({
      item,
      placa: firstPlaca,
      cantidad: '1',
      fecha: todayIso(),
      km_camion: String(truckKm),
      vida_util_km: String(item.vida_util_km_default || 25000),
      vida_util_dias: String(item.vida_util_dias_default || 180),
      proveedor_taller: 'Taller Codizulca',
      notas: '',
    });
  };

  const handleSaveItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!itemModal || !itemModal.codigo.trim() || !itemModal.nombre.trim()) return;
    setSaving(true);
    try {
      const saved = await onUpsertInventoryItem({
        id: itemModal.id,
        codigo: itemModal.codigo,
        nombre: itemModal.nombre,
        categoria: itemModal.categoria,
        marca: itemModal.marca,
        compatibilidad: itemModal.compatibilidad,
        unidad_medida: itemModal.unidad_medida,
        stock_actual: Number(itemModal.stock_actual) || 0,
        stock_minimo: Number(itemModal.stock_minimo) || 0,
        vida_util_km_default: Number(itemModal.vida_util_km_default) || 25000,
        vida_util_dias_default: Number(itemModal.vida_util_dias_default) || 180,
        costo_unitario_usd: Number(itemModal.costo_unitario_usd) || 0,
        proveedor_habitual: itemModal.proveedor_habitual,
        ubicacion_almacen: itemModal.ubicacion_almacen,
        notas: itemModal.notas,
        activo: true,
      });
      onNotify(
        itemModal.id
          ? `Repuesto ${saved.codigo} · ${saved.nombre} actualizado.`
          : `Repuesto ${saved.codigo} · ${saved.nombre} agregado al inventario (${formatQty(saved.stock_actual)} ${saved.unidad_medida}).`
      );
      setItemModal(null);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Error guardando repuesto.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmEntry = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!entryModal) return;
    setSaving(true);
    try {
      const res = await onRegisterInventoryEntry({
        inventario_id: entryModal.item.id,
        cantidad: Number(entryModal.cantidad) || 0,
        costo_unitario_usd: Number(entryModal.costo_unitario_usd) || null,
        proveedor: entryModal.proveedor,
        referencia: entryModal.referencia,
        notas: entryModal.notas,
      });
      onNotify(
        `Entrada registrada para ${res.itemNombre}: stock ${formatQty(res.stockAnterior)} → ${formatQty(res.stockNuevo)} ${entryModal.item.unidad_medida}.`
      );
      setEntryModal(null);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Error registrando entrada.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmInstall = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!installModal) return;
    setSaving(true);
    try {
      const res = await onInstallInventoryPartOnTruck({
        inventario_id: installModal.item.id,
        placa: installModal.placa,
        cantidad: Number(installModal.cantidad) || 1,
        fecha: installModal.fecha,
        km_camion: Number(installModal.km_camion) || 0,
        vida_util_km: Number(installModal.vida_util_km) || 0,
        vida_util_dias: Number(installModal.vida_util_dias) || 0,
        proveedor_taller: installModal.proveedor_taller,
        notas: installModal.notas,
      });
      const stockMsg = `Stock ${formatQty(res.stockAnterior)} → ${formatQty(res.stockNuevo)} ${installModal.item.unidad_medida}`;
      const nextMsg = res.proximaFecha ? ` · Próximo cambio: ${res.proximaFecha}` : '';
      if (res.lowStock) {
        onNotify(
          `Instalado ${res.itemNombre} en ${res.placa}. ${stockMsg}${nextMsg}. ALERTA: stock en mínimo — revisar Solicitudes de Compra.`
        );
      } else {
        onNotify(
          `Instalado ${res.itemNombre} en ${res.placa}. ${stockMsg}${nextMsg}.`
        );
      }
      setInstallModal(null);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Error instalando repuesto.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleExportExcel = () => {
    const wb = XLSX.utils.book_new();

    const stockRows = inventoryItems.map((i) => ({
      Codigo: i.codigo,
      Repuesto: i.nombre,
      Categoria: CATEGORY_LABEL_MAP[i.categoria] || i.categoria,
      Marca: i.marca || '',
      Compatibilidad: i.compatibilidad || '',
      Stock_Actual: Number(i.stock_actual || 0),
      Stock_Minimo: Number(i.stock_minimo || 0),
      Unidad: i.unidad_medida,
      Nivel: getStockLevel(i),
      Vida_Util_Km: i.vida_util_km_default,
      Vida_Util_Dias: i.vida_util_dias_default,
      Costo_Unit_USD: Number(i.costo_unitario_usd || 0),
      Valor_Stock_USD: +(Number(i.stock_actual || 0) * Number(i.costo_unitario_usd || 0)).toFixed(2),
      Proveedor: i.proveedor_habitual || '',
      Ubicacion: i.ubicacion_almacen || '',
    }));

    const purchaseRows = purchaseRequests.map((r) => ({
      Prioridad: r.priority,
      Codigo: r.codigo,
      Repuesto: r.nombre,
      Categoria: CATEGORY_LABEL_MAP[r.categoria] || r.categoria,
      Stock_Actual: r.stockActual,
      Stock_Minimo: r.stockMinimo,
      Cant_Sugerida_Comprar: r.suggestedQty,
      Unidad: r.unidad,
      Costo_Unit_USD: r.unitCostUsd,
      Total_Estimado_USD: r.estimatedTotalUsd,
      Proveedor: r.proveedor,
      Unidades_Afectadas: r.affectedPlacas.join(', '),
      Motivo: r.motivo,
    }));

    const kardexRows = inventoryMovements.map((m) => {
      const it = itemById.get(m.inventario_id);
      return {
        Fecha: m.fecha,
        Tipo: m.tipo,
        Codigo: it?.codigo || `#${m.inventario_id}`,
        Repuesto: it?.nombre || 'Repuesto',
        Placa_Camion: m.placa || '',
        Cantidad: m.cantidad,
        Stock_Anterior: m.stock_anterior,
        Stock_Nuevo: m.stock_nuevo,
        Km_Camion: m.km_camion,
        Vida_Util_Km: m.vida_util_km,
        Vida_Util_Dias: m.vida_util_dias,
        Costo_Total_USD: m.costo_total_usd,
        Referencia_Taller: m.referencia,
        Responsable: m.responsable,
        Notas: m.notas,
      };
    });

    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.json_to_sheet(
        stockRows.length > 0 ? stockRows : [{ Aviso: 'Sin repuestos cargados en inventario' }]
      ),
      'Stock_Almacen'
    );
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.json_to_sheet(
        purchaseRows.length > 0
          ? purchaseRows
          : [{ Aviso: 'Sin solicitudes de compra pendientes' }]
      ),
      'Solicitud_Compra'
    );
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.json_to_sheet(
        kardexRows.length > 0 ? kardexRows : [{ Aviso: 'Sin movimientos registrados' }]
      ),
      'Kardex_Movimientos'
    );

    XLSX.writeFile(wb, `Codizulca_Inventario_Repuestos_${todayIso()}.xlsx`);
    onNotify('Excel de Inventario, Solicitudes de Compra y Kardex descargado.');
  };

  return (
    <div className="space-y-4">
      {!inventoryTablesReady && (
        <div className="rounded-2xl bg-amber-50 border border-amber-300 px-4 py-3 flex items-start gap-2.5 text-xs text-amber-950">
          <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
          <div>
            <b>Modo local activo para el Stock de Almacén:</b> las instalaciones a camiones ya se
            guardan en Supabase (<code>enr_flota_repuestos</code>). Para sincronizar el almacén y
            kardex entre múltiples equipos en la nube, ejecuta{' '}
            <code className="px-1.5 py-0.5 rounded bg-amber-100 font-bold">
              supabase/migrations/007_enr_inventario_repuestos.sql
            </code>{' '}
            en Supabase SQL Editor.
          </div>
        </div>
      )}

      {/* 5 Executive Inventory & Anti-Varadas KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <div className="bg-[#0D0F12] text-white rounded-2xl p-4 col-span-2 lg:col-span-1">
          <div className="flex items-center justify-between gap-2">
            <div className="text-[11px] font-bold uppercase text-neutral-400">Stock Almacén</div>
            <Boxes className="w-4 h-4 text-[#E53935]" />
          </div>
          <div className="text-2xl font-extrabold text-white mt-1">
            {kpis.totalSkus}{' '}
            <span className="text-xs font-bold text-neutral-400">
              ítems · {formatQty(kpis.totalUnits)} uds
            </span>
          </div>
          <div className="text-[11px] text-neutral-400 mt-1">
            Valor aprox: <b className="text-white">${kpis.totalValuation.toFixed(2)}</b>
          </div>
        </div>

        <div className="bg-white rounded-2xl border border-emerald-200 p-4">
          <div className="text-[11px] font-bold uppercase text-emerald-700">Stock Óptimo</div>
          <div className="text-2xl font-extrabold text-emerald-700 mt-1">{kpis.optimalCount}</div>
          <div className="text-xs text-emerald-700/80">Por encima del mínimo</div>
        </div>

        <button
          type="button"
          onClick={() => setInnerView('PURCHASES')}
          className={`text-left rounded-2xl border p-4 transition cursor-pointer ${
            kpis.purchaseCount > 0
              ? 'bg-red-50/70 border-red-300 hover:border-[#C00A14]'
              : 'bg-white border-neutral-200 hover:border-neutral-400'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase text-[#C00A14]">
              Solicitar Compra
            </span>
            <ShoppingCart className="w-3.5 h-3.5 text-[#C00A14]" />
          </div>
          <div className="text-2xl font-extrabold text-[#C00A14] mt-1">{kpis.purchaseCount}</div>
          <div className="text-xs text-neutral-600">
            {kpis.purchaseCount === 0
              ? 'Stock y reposición al día'
              : `Est. $${kpis.purchaseTotalUsd.toFixed(2)} · Ver lista`}
          </div>
        </button>

        <button
          type="button"
          onClick={() => setInnerView('LIFESPAN')}
          className="text-left bg-white rounded-2xl border border-blue-200 hover:border-blue-400 p-4 transition cursor-pointer"
        >
          <div className="text-[11px] font-bold uppercase text-blue-700">
            Instalados en Flota
          </div>
          <div className="text-2xl font-extrabold text-blue-700 mt-1">{partLogs.length}</div>
          <div className="text-xs text-neutral-500">Con control de vida útil</div>
        </button>

        <button
          type="button"
          onClick={() => {
            setInnerView('LIFESPAN');
            setLifeStatusFilter('ALERT');
          }}
          className={`text-left rounded-2xl border p-4 transition cursor-pointer ${
            kpis.lifespanAlertsCount > 0
              ? 'bg-amber-50 border-amber-300 hover:border-amber-500'
              : 'bg-white border-neutral-200 hover:border-neutral-400'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase text-amber-800">
              Alertas Vida Útil
            </span>
            <CalendarClock className="w-3.5 h-3.5 text-amber-700" />
          </div>
          <div className="text-2xl font-extrabold text-amber-700 mt-1">
            {kpis.lifespanAlertsCount}
          </div>
          <div className="text-xs text-neutral-600">
            {kpis.expiredCount > 0
              ? `${kpis.expiredCount} vencido(s) · Cambio inmediato`
              : 'Próximos a reemplazo'}
          </div>
        </button>
      </div>

      {/* Inner View Tabs + Primary Actions */}
      <div className="bg-white rounded-2xl border border-neutral-200 p-3 flex flex-wrap items-center justify-between gap-2.5 shadow-xs">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setInnerView('STOCK')}
            className={`px-3.5 py-2 rounded-xl text-xs font-extrabold flex items-center gap-1.5 transition cursor-pointer ${
              innerView === 'STOCK'
                ? 'bg-[#0D0F12] text-white'
                : 'text-neutral-600 hover:bg-neutral-100'
            }`}
          >
            <Package className={`w-3.5 h-3.5 ${innerView === 'STOCK' ? 'text-[#E53935]' : ''}`} />
            Stock de Almacén ({inventoryItems.length})
          </button>

          <button
            type="button"
            onClick={() => setInnerView('LIFESPAN')}
            className={`px-3.5 py-2 rounded-xl text-xs font-extrabold flex items-center gap-1.5 transition cursor-pointer ${
              innerView === 'LIFESPAN'
                ? 'bg-[#0D0F12] text-white'
                : 'text-neutral-600 hover:bg-neutral-100'
            }`}
          >
            <CalendarClock
              className={`w-3.5 h-3.5 ${innerView === 'LIFESPAN' ? 'text-[#E53935]' : ''}`}
            />
            Vida Útil por Camión ({partLogs.length})
            {kpis.lifespanAlertsCount > 0 && (
              <span className="px-1.5 py-0.2 rounded-full bg-amber-500 text-white text-[10px]">
                {kpis.lifespanAlertsCount}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setInnerView('PURCHASES')}
            className={`px-3.5 py-2 rounded-xl text-xs font-extrabold flex items-center gap-1.5 transition cursor-pointer ${
              innerView === 'PURCHASES'
                ? 'bg-[#0D0F12] text-white'
                : 'text-neutral-600 hover:bg-neutral-100'
            }`}
          >
            <ShoppingCart
              className={`w-3.5 h-3.5 ${innerView === 'PURCHASES' ? 'text-[#E53935]' : ''}`}
            />
            Solicitudes de Compra & Kardex
            {kpis.purchaseCount > 0 && (
              <span className="px-1.5 py-0.2 rounded-full bg-[#C00A14] text-white text-[10px]">
                {kpis.purchaseCount}
              </span>
            )}
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleExportExcel}
            className="px-3 py-2 rounded-xl border border-neutral-300 hover:border-[#0D0F12] text-xs font-bold text-neutral-700 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-700" />
            Exportar Excel
          </button>
          {canManage && (
            <button
              type="button"
              onClick={openNewItemModal}
              className="px-3.5 py-2 rounded-xl bg-[#C00A14] hover:bg-[#9B070F] text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-sm cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              Nuevo Repuesto
            </button>
          )}
        </div>
      </div>

      {/* ================================================================= */}
      {/* VIEW 1: STOCK DE ALMACÉN                                          */}
      {/* ================================================================= */}
      {innerView === 'STOCK' && (
        <>
          <div className="bg-white rounded-2xl border border-neutral-200 p-4 space-y-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative flex-1 min-w-[220px] max-w-md">
                <Search className="w-4 h-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Buscar SKU, amortiguador, filtro, marca, camión compatible o estante..."
                  className="w-full pl-9 pr-8 py-2 rounded-xl border border-neutral-300 text-xs sm:text-sm focus:outline-none focus:border-[#C00A14]"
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
                label="Categoría"
                placeholder="Categoría (Multi)"
                selected={selectedCategories}
                onChange={setSelectedCategories}
                options={PART_CATEGORIES.map((c) => ({
                  value: c.value,
                  label: c.label,
                  count: inventoryItems.filter((i) => i.categoria === c.value).length,
                }))}
              />

              <MultiSelectDropdown
                label="Stock"
                placeholder="Nivel Stock (Multi)"
                selected={selectedStockLevels}
                onChange={setSelectedStockLevels}
                options={[
                  {
                    value: 'OPTIMO',
                    label: 'ÓPTIMO',
                    count: inventoryItems.filter((i) => getStockLevel(i) === 'OPTIMO').length,
                    dotColor: 'bg-emerald-500',
                  },
                  {
                    value: 'BAJO',
                    label: 'STOCK BAJO',
                    count: inventoryItems.filter((i) => getStockLevel(i) === 'BAJO').length,
                    dotColor: 'bg-amber-500',
                  },
                  {
                    value: 'AGOTADO',
                    label: 'AGOTADO',
                    count: inventoryItems.filter((i) => getStockLevel(i) === 'AGOTADO').length,
                    dotColor: 'bg-[#C00A14]',
                  },
                ]}
              />
            </div>

            <ActiveFilterChips
              chips={stockChips}
              onClearAll={() => {
                setSearch('');
                setSelectedCategories([]);
                setSelectedStockLevels([]);
              }}
            />
          </div>

          <div className="bg-white rounded-2xl border border-neutral-200 shadow-sm overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-[#0D0F12] text-white text-[11px] uppercase tracking-wider">
                  <tr>
                    <th className="px-3 py-3">SKU / Repuesto</th>
                    <th className="px-3 py-3">Categoría / Aplicación</th>
                    <th className="px-3 py-3 text-center">Stock / Mínimo</th>
                    <th className="px-3 py-3">Vida Útil Estándar</th>
                    <th className="px-3 py-3 text-right">Costo Unit.</th>
                    {canManage && <th className="px-3 py-3 text-right">Acciones</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-200">
                  {filteredItems.map((item) => {
                    const lvl = getStockLevel(item);
                    const ratio =
                      item.stock_minimo > 0
                        ? Math.min(100, Math.round((item.stock_actual / (item.stock_minimo * 2)) * 100))
                        : item.stock_actual > 0
                        ? 100
                        : 0;
                    return (
                      <tr key={item.id} className="hover:bg-neutral-50 transition">
                        <td className="px-3 py-2.5">
                          <div className="flex items-center gap-2">
                            <span className="px-1.5 py-0.5 rounded bg-neutral-100 border border-neutral-200 font-mono text-[10px] font-extrabold text-[#0D0F12]">
                              {item.codigo}
                            </span>
                            <span className="font-extrabold text-[#0D0F12]">{item.nombre}</span>
                          </div>
                          <div className="text-[11px] text-neutral-500 mt-0.5 flex flex-wrap gap-x-2">
                            {item.marca && <span>Marca: <b>{item.marca}</b></span>}
                            {item.ubicacion_almacen && <span>Estante: <b>{item.ubicacion_almacen}</b></span>}
                            {item.proveedor_habitual && <span>Prov: {item.proveedor_habitual}</span>}
                          </div>
                        </td>
                        <td className="px-3 py-2.5 whitespace-nowrap">
                          <div className="font-bold text-neutral-800">
                            {CATEGORY_LABEL_MAP[item.categoria] || item.categoria}
                          </div>
                          <span className="inline-flex mt-0.5 px-2 py-0.2 rounded-full bg-neutral-100 border border-neutral-200 text-[10px] font-bold text-neutral-700">
                            {item.compatibilidad || 'UNIVERSAL'}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 min-w-[155px]">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-sm font-extrabold text-[#0D0F12]">
                              {formatQty(item.stock_actual)}{' '}
                              <span className="text-[10px] font-bold text-neutral-500">
                                {item.unidad_medida}
                              </span>
                            </span>
                            <span
                              className={`px-2 py-0.5 rounded-full border text-[10px] font-extrabold ${
                                lvl === 'AGOTADO'
                                  ? 'bg-red-50 text-[#C00A14] border-red-200'
                                  : lvl === 'BAJO'
                                  ? 'bg-amber-50 text-amber-800 border-amber-200'
                                  : 'bg-emerald-50 text-emerald-800 border-emerald-200'
                              }`}
                            >
                              {lvl === 'AGOTADO'
                                ? 'AGOTADO'
                                : lvl === 'BAJO'
                                ? 'SOLICITAR COMPRA'
                                : 'ÓPTIMO'}
                            </span>
                          </div>
                          <div className="w-full h-1.5 rounded-full bg-neutral-200 overflow-hidden mt-1.5">
                            <div
                              className={`h-full rounded-full transition-all ${
                                lvl === 'AGOTADO'
                                  ? 'bg-[#C00A14]'
                                  : lvl === 'BAJO'
                                  ? 'bg-amber-500'
                                  : 'bg-emerald-600'
                              }`}
                              style={{ width: `${ratio}%` }}
                            />
                          </div>
                          <div className="text-[10px] text-neutral-500 mt-0.5">
                            Mínimo alerta: {formatQty(item.stock_minimo)} {item.unidad_medida}
                          </div>
                        </td>
                        <td className="px-3 py-2.5 whitespace-nowrap">
                          <div className="font-bold text-[#0D0F12]">
                            {item.vida_util_km_default.toLocaleString()} km
                          </div>
                          <div className="text-[10px] text-neutral-500">
                            {item.vida_util_dias_default} días (
                            {Math.max(1, Math.round(item.vida_util_dias_default / 30))} meses aprox.)
                          </div>
                        </td>
                        <td className="px-3 py-2.5 text-right whitespace-nowrap">
                          <div className="font-extrabold text-[#0D0F12]">
                            ${Number(item.costo_unitario_usd || 0).toFixed(2)}
                          </div>
                          <div className="text-[10px] text-neutral-500">
                            Total: ${(Number(item.stock_actual || 0) * Number(item.costo_unitario_usd || 0)).toFixed(2)}
                          </div>
                        </td>
                        {canManage && (
                          <td className="px-3 py-2.5 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={item.stock_actual <= 0}
                                onClick={() => openInstallModal(item)}
                                title={
                                  item.stock_actual <= 0
                                    ? 'Sin existencias: registra una entrada primero'
                                    : 'Asignar e instalar en un camión (descuenta stock automáticamente)'
                                }
                                className="px-2.5 py-1.5 rounded-lg bg-[#C00A14] hover:bg-[#9B070F] disabled:opacity-40 disabled:cursor-not-allowed text-white text-[11px] font-extrabold inline-flex items-center gap-1 cursor-pointer"
                              >
                                <Wrench className="w-3 h-3" />
                                Instalar
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  setEntryModal({
                                    item,
                                    cantidad: String(Math.max(1, item.stock_minimo || 2)),
                                    costo_unitario_usd: String(item.costo_unitario_usd || 0),
                                    proveedor: item.proveedor_habitual || '',
                                    referencia: '',
                                    notas: '',
                                  })
                                }
                                title="Registrar entrada / compra de stock"
                                className="px-2 py-1.5 rounded-lg bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-800 text-[11px] font-extrabold inline-flex items-center gap-1 cursor-pointer"
                              >
                                <ArrowDownCircle className="w-3 h-3" />
                                Entrada
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  setItemModal({
                                    id: item.id,
                                    codigo: item.codigo,
                                    nombre: item.nombre,
                                    categoria: item.categoria,
                                    marca: item.marca,
                                    compatibilidad: item.compatibilidad,
                                    unidad_medida: item.unidad_medida,
                                    stock_actual: String(item.stock_actual),
                                    stock_minimo: String(item.stock_minimo),
                                    vida_util_km_default: String(item.vida_util_km_default),
                                    vida_util_dias_default: String(item.vida_util_dias_default),
                                    costo_unitario_usd: String(item.costo_unitario_usd),
                                    proveedor_habitual: item.proveedor_habitual,
                                    ubicacion_almacen: item.ubicacion_almacen,
                                    notas: item.notas,
                                  })
                                }
                                className="p-1.5 rounded-lg text-neutral-500 hover:text-[#0D0F12] hover:bg-neutral-100 cursor-pointer"
                                title="Editar repuesto"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                              </button>
                              {isMaster && (
                                <button
                                  type="button"
                                  onClick={async () => {
                                    if (
                                      !window.confirm(
                                        `¿Eliminar ${item.codigo} · ${item.nombre} del inventario?`
                                      )
                                    )
                                      return;
                                    try {
                                      await onDeleteInventoryItem(item.id);
                                      onNotify(`Repuesto ${item.nombre} eliminado del inventario.`);
                                    } catch (err) {
                                      onNotify(
                                        err instanceof Error ? err.message : 'Error eliminando.',
                                        'error'
                                      );
                                    }
                                  }}
                                  className="p-1.5 rounded-lg text-neutral-400 hover:text-[#C00A14] hover:bg-red-50 cursor-pointer"
                                  title="Eliminar repuesto (Master)"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </td>
                        )}
                      </tr>
                    );
                  })}
                  {filteredItems.length === 0 && (
                    <tr>
                      <td colSpan={6} className="px-4 py-12 text-center text-neutral-500">
                        <Boxes className="w-9 h-9 text-neutral-300 mx-auto mb-2" />
                        {inventoryItems.length === 0 ? (
                          <div>
                            <div className="font-bold text-[#0D0F12]">
                              Tu Inventario de Repuestos está limpio y listo para cargar
                            </div>
                            <p className="text-xs mt-1 max-w-md mx-auto">
                              Presiona <b>+ Nuevo Repuesto</b> para registrar tus existencias (ej.
                              amortiguadores, filtros, bandas de freno, baterías) y descontarlas
                              automáticamente al instalarlas en cada camión.
                            </p>
                          </div>
                        ) : (
                          'No se encontraron repuestos con los filtros actuales.'
                        )}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {/* ================================================================= */}
      {/* VIEW 2: VIDA ÚTIL INSTALADA POR CAMIÓN (CONTROL ANTI-VARADAS)      */}
      {/* ================================================================= */}
      {innerView === 'LIFESPAN' && (
        <div className="space-y-3">
          <div className="bg-white rounded-2xl border border-neutral-200 p-3.5 flex flex-wrap items-center justify-between gap-2.5">
            <div className="relative flex-1 min-w-[220px] max-w-md">
              <Search className="w-4 h-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={lifeSearch}
                onChange={(e) => setLifeSearch(e.target.value)}
                placeholder="Buscar placa, camión, repuesto o taller..."
                className="w-full pl-9 pr-8 py-2 rounded-xl border border-neutral-300 text-xs sm:text-sm focus:outline-none focus:border-[#C00A14]"
              />
              {lifeSearch && (
                <button
                  type="button"
                  onClick={() => setLifeSearch('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-neutral-400 hover:text-neutral-700 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <div className="flex items-center gap-1.5">
              {(['ALL', 'ALERT', 'VIGENTE'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setLifeStatusFilter(st)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold cursor-pointer transition ${
                    lifeStatusFilter === st
                      ? 'bg-[#0D0F12] text-white'
                      : 'bg-neutral-100 text-neutral-600 hover:bg-neutral-200'
                  }`}
                >
                  {st === 'ALL'
                    ? `Todos (${installedWithLifespan.length})`
                    : st === 'ALERT'
                    ? `En Alerta (${kpis.lifespanAlertsCount})`
                    : `Vigentes (${installedWithLifespan.length - kpis.lifespanAlertsCount})`}
                </button>
              ))}
            </div>
          </div>

          <div className="bg-white rounded-2xl border border-neutral-200 shadow-sm overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-[#0D0F12] text-white text-[11px] uppercase tracking-wider">
                  <tr>
                    <th className="px-3 py-3">Unidad / Placa</th>
                    <th className="px-3 py-3">Repuesto Instalado</th>
                    <th className="px-3 py-3">Vida Útil Restante (Km + Tiempo)</th>
                    <th className="px-3 py-3">Próximo Cambio</th>
                    <th className="px-3 py-3">Stock Almacén</th>
                    <th className="px-3 py-3 text-right">Estado / Acción</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-200">
                  {filteredLifespan.map(({ part, truck, life, linkedItem }) => (
                    <tr key={part.id} className="hover:bg-neutral-50 transition">
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <div className="font-extrabold text-[#0D0F12] inline-flex items-center gap-1.5">
                          <Truck className="w-3.5 h-3.5 text-[#C00A14]" />
                          {part.placa}
                        </div>
                        <div className="text-[10px] text-neutral-500">
                          {truck ? `${truck.vehiculo} · ${truck.clasificacion}` : 'Unidad de flota'}
                        </div>
                      </td>
                      <td className="px-3 py-2.5">
                        <div className="font-bold text-[#0D0F12]">{part.repuesto}</div>
                        <div className="text-[10px] text-neutral-500">
                          {CATEGORY_LABEL_MAP[part.categoria] || part.categoria} · Inst:{' '}
                          {part.fecha_cambio} · {part.proveedor_taller || 'Taller Codizulca'}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 min-w-[210px]">
                        <div className="flex items-center justify-between text-[11px] font-extrabold mb-1">
                          <span
                            className={
                              life.status === 'VENCIDO'
                                ? 'text-[#C00A14]'
                                : life.status === 'PROXIMO'
                                ? 'text-amber-700'
                                : 'text-emerald-700'
                            }
                          >
                            {life.remainingLifePct}% vida útil restante
                          </span>
                          <span className="text-neutral-500 font-semibold">
                            {life.effectiveWearPct}% usado
                          </span>
                        </div>
                        <div className="w-full h-2 rounded-full bg-neutral-200 overflow-hidden">
                          <div
                            className={`h-full rounded-full ${
                              life.status === 'VENCIDO'
                                ? 'bg-[#C00A14]'
                                : life.status === 'PROXIMO'
                                ? 'bg-amber-500'
                                : 'bg-emerald-600'
                            }`}
                            style={{ width: `${life.remainingLifePct}%` }}
                          />
                        </div>
                        <div className="text-[10px] text-neutral-500 mt-1 flex flex-wrap gap-x-2">
                          <span>
                            Km: <b>{life.kmRemaining.toLocaleString()}</b> rest. de{' '}
                            {(part.intervalo_km || 0).toLocaleString()}
                          </span>
                          {life.daysRemaining !== null && (
                            <span>
                              · Tiempo:{' '}
                              <b className={life.daysRemaining <= 15 ? 'text-[#C00A14]' : ''}>
                                {life.daysRemaining <= 0
                                  ? `Vencido (${Math.abs(life.daysRemaining)}d)`
                                  : `${life.daysRemaining} días rest.`}
                              </b>
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <div className="font-bold text-[#0D0F12]">
                          {(part.proximo_km ?? part.km_ultimo_cambio + part.intervalo_km).toLocaleString()}{' '}
                          km
                        </div>
                        <div className="text-[10px] text-neutral-500">
                          {part.proxima_fecha ? `Fecha límite: ${part.proxima_fecha}` : 'Por kilometraje'}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        {linkedItem ? (
                          <span
                            className={`inline-flex px-2 py-0.5 rounded-full border text-[10px] font-extrabold ${
                              linkedItem.stock_actual <= 0
                                ? 'bg-red-50 text-[#C00A14] border-red-200'
                                : linkedItem.stock_actual <= linkedItem.stock_minimo
                                ? 'bg-amber-50 text-amber-800 border-amber-200'
                                : 'bg-emerald-50 text-emerald-800 border-emerald-200'
                            }`}
                          >
                            {formatQty(linkedItem.stock_actual)} {linkedItem.unidad_medida} disp.
                          </span>
                        ) : (
                          <span className="text-[10px] text-neutral-400">Sin enlace SKU</span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <span
                            className={`px-2 py-0.5 rounded-full border text-[10px] font-extrabold ${
                              life.status === 'VENCIDO'
                                ? 'bg-red-50 text-[#C00A14] border-red-200'
                                : life.status === 'PROXIMO'
                                ? 'bg-amber-50 text-amber-800 border-amber-200'
                                : 'bg-emerald-50 text-emerald-800 border-emerald-200'
                            }`}
                          >
                            {life.status === 'VENCIDO'
                              ? 'CAMBIO INMEDIATO'
                              : life.status === 'PROXIMO'
                              ? 'PRÓXIMO CAMBIO'
                              : 'VIGENTE'}
                          </span>
                          {canManage && linkedItem && linkedItem.stock_actual > 0 && (
                            <button
                              type="button"
                              onClick={() => openInstallModal(linkedItem, part.placa)}
                              className="px-2 py-1 rounded-lg bg-[#0D0F12] hover:bg-neutral-800 text-white text-[10px] font-bold cursor-pointer"
                              title="Instalar repuesto nuevo desde el stock de almacén"
                            >
                              Reemplazar
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                  {filteredLifespan.length === 0 && (
                    <tr>
                      <td colSpan={6} className="px-4 py-10 text-center text-neutral-500">
                        <CalendarClock className="w-8 h-8 text-neutral-300 mx-auto mb-2" />
                        No hay repuestos instalados registrados aún. Usa <b>Instalar</b> desde el
                        Stock de Almacén para asignar un repuesto a una placa y activar su control
                        de vida útil.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* VIEW 3: SOLICITUDES DE COMPRA EN TIEMPO REAL + KARDEX             */}
      {/* ================================================================= */}
      {innerView === 'PURCHASES' && (
        <div className="space-y-4">
          {/* Purchase Requisitions */}
          <div className="bg-white rounded-2xl border border-neutral-200 shadow-sm overflow-hidden">
            <div className="px-4 py-3 bg-[#0D0F12] text-white flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <ShoppingCart className="w-4 h-4 text-[#E53935]" />
                <div>
                  <div className="text-xs font-extrabold uppercase tracking-wide">
                    Solicitudes de Compra Sugeridas en Tiempo Real ({purchaseRequests.length})
                  </div>
                  <div className="text-[11px] text-neutral-400">
                    Combina stock por debajo del mínimo + repuestos próximos a vencer en camiones
                    para evitar varadas en ruta.
                  </div>
                </div>
              </div>
              {purchaseRequests.length > 0 && (
                <button
                  type="button"
                  onClick={handleExportExcel}
                  className="px-3 py-1.5 rounded-xl bg-[#C00A14] hover:bg-[#9B070F] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <ClipboardList className="w-3.5 h-3.5" />
                  Exportar Solicitud de Compra
                </button>
              )}
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-neutral-50 border-b border-neutral-200 text-neutral-600 text-[11px] uppercase">
                  <tr>
                    <th className="px-3 py-2.5">Prioridad</th>
                    <th className="px-3 py-2.5">Repuesto / SKU</th>
                    <th className="px-3 py-2.5">Motivo en Tiempo Real</th>
                    <th className="px-3 py-2.5 text-center">Stock Actual</th>
                    <th className="px-3 py-2.5 text-center">Sugerido Comprar</th>
                    <th className="px-3 py-2.5 text-right">Estimado USD</th>
                    {canManage && <th className="px-3 py-2.5 text-right">Recepción</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-200">
                  {purchaseRequests.map((req) => {
                    const invItem = req.inventarioId ? itemById.get(req.inventarioId) : undefined;
                    return (
                      <tr key={req.key} className="hover:bg-neutral-50">
                        <td className="px-3 py-2.5 whitespace-nowrap">
                          <span
                            className={`px-2 py-0.5 rounded-full border text-[10px] font-extrabold ${
                              req.priority === 'URGENTE'
                                ? 'bg-red-50 text-[#C00A14] border-red-200'
                                : req.priority === 'ALTA'
                                ? 'bg-amber-50 text-amber-800 border-amber-200'
                                : 'bg-blue-50 text-blue-800 border-blue-200'
                            }`}
                          >
                            {req.priority}
                          </span>
                        </td>
                        <td className="px-3 py-2.5">
                          <div className="font-extrabold text-[#0D0F12]">{req.nombre}</div>
                          <div className="text-[10px] text-neutral-500">
                            {req.codigo} · Prov: {req.proveedor}
                          </div>
                        </td>
                        <td className="px-3 py-2.5 text-neutral-700 max-w-sm">{req.motivo}</td>
                        <td className="px-3 py-2.5 text-center font-extrabold text-[#C00A14]">
                          {formatQty(req.stockActual)} / {formatQty(req.stockMinimo)} {req.unidad}
                        </td>
                        <td className="px-3 py-2.5 text-center">
                          <span className="px-2.5 py-0.5 rounded-lg bg-[#0D0F12] text-white font-extrabold">
                            +{req.suggestedQty} {req.unidad}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 text-right font-bold text-[#0D0F12]">
                          ${req.estimatedTotalUsd.toFixed(2)}
                        </td>
                        {canManage && (
                          <td className="px-3 py-2.5 text-right whitespace-nowrap">
                            {invItem ? (
                              <button
                                type="button"
                                onClick={() =>
                                  setEntryModal({
                                    item: invItem,
                                    cantidad: String(req.suggestedQty),
                                    costo_unitario_usd: String(invItem.costo_unitario_usd || 0),
                                    proveedor: invItem.proveedor_habitual || '',
                                    referencia: 'Reposición de compra',
                                    notas: '',
                                  })
                                }
                                className="px-2.5 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                              >
                                <ArrowDownCircle className="w-3 h-3" />
                                Recibir Compra
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() =>
                                  setItemModal({
                                    codigo: suggestNextSku(),
                                    nombre: req.nombre,
                                    categoria: req.categoria,
                                    marca: '',
                                    compatibilidad: 'UNIVERSAL',
                                    unidad_medida: 'UND',
                                    stock_actual: String(req.suggestedQty),
                                    stock_minimo: '2',
                                    vida_util_km_default: '25000',
                                    vida_util_dias_default: '180',
                                    costo_unitario_usd: String(req.unitCostUsd || 0),
                                    proveedor_habitual: req.proveedor === 'Por cotizar' ? '' : req.proveedor,
                                    ubicacion_almacen: '',
                                    notas: '',
                                  })
                                }
                                className="px-2.5 py-1.5 rounded-lg bg-[#0D0F12] hover:bg-neutral-800 text-white text-[11px] font-bold cursor-pointer"
                              >
                                + Crear en Stock
                              </button>
                            )}
                          </td>
                        )}
                      </tr>
                    );
                  })}
                  {purchaseRequests.length === 0 && (
                    <tr>
                      <td colSpan={7} className="px-4 py-8 text-center text-neutral-500">
                        <CheckCircle2 className="w-7 h-7 text-emerald-500 mx-auto mb-1.5" />
                        No hay alertas de compra pendientes: todo tu inventario está por encima del
                        stock mínimo.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Kardex / Movements Log */}
          <div className="bg-white rounded-2xl border border-neutral-200 shadow-sm overflow-hidden">
            <div className="px-4 py-3 border-b border-neutral-200 flex items-center gap-2">
              <History className="w-4 h-4 text-[#C00A14]" />
              <div className="text-xs font-extrabold uppercase tracking-wide text-[#0D0F12]">
                Kardex de Movimientos ({inventoryMovements.length})
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-neutral-50 border-b border-neutral-200 text-neutral-600 text-[11px] uppercase">
                  <tr>
                    <th className="px-3 py-2.5">Fecha</th>
                    <th className="px-3 py-2.5">Tipo</th>
                    <th className="px-3 py-2.5">Repuesto</th>
                    <th className="px-3 py-2.5">Camión / Ref.</th>
                    <th className="px-3 py-2.5 text-center">Cant.</th>
                    <th className="px-3 py-2.5 text-center">Stock Ant → Nuevo</th>
                    <th className="px-3 py-2.5">Vida Útil / Resp.</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-200">
                  {inventoryMovements.slice(0, 100).map((mov) => {
                    const it = itemById.get(mov.inventario_id);
                    const isEntry =
                      mov.tipo === 'ENTRADA_COMPRA' ||
                      mov.tipo === 'AJUSTE_POSITIVO' ||
                      mov.tipo === 'DEVOLUCION';
                    return (
                      <tr key={mov.id} className="hover:bg-neutral-50">
                        <td className="px-3 py-2 whitespace-nowrap font-medium">{mov.fecha}</td>
                        <td className="px-3 py-2 whitespace-nowrap">
                          <span
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[10px] font-extrabold ${
                              isEntry
                                ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                : 'bg-red-50 text-[#C00A14] border-red-200'
                            }`}
                          >
                            {isEntry ? (
                              <ArrowDownCircle className="w-3 h-3" />
                            ) : (
                              <ArrowUpCircle className="w-3 h-3" />
                            )}
                            {mov.tipo === 'SALIDA_INSTALACION'
                              ? 'INSTALADO CAMIÓN'
                              : mov.tipo === 'ENTRADA_COMPRA'
                              ? 'ENTRADA COMPRA'
                              : mov.tipo.replace(/_/g, ' ')}
                          </span>
                        </td>
                        <td className="px-3 py-2 font-bold text-[#0D0F12]">
                          {it ? `${it.codigo} · ${it.nombre}` : `Repuesto #${mov.inventario_id}`}
                        </td>
                        <td className="px-3 py-2 whitespace-nowrap">
                          {mov.placa ? (
                            <span className="font-extrabold text-[#0D0F12]">{mov.placa}</span>
                          ) : (
                            <span className="text-neutral-600">{mov.referencia || 'Almacén'}</span>
                          )}
                          {mov.placa && mov.referencia && (
                            <div className="text-[10px] text-neutral-500">{mov.referencia}</div>
                          )}
                        </td>
                        <td className="px-3 py-2 text-center font-extrabold">
                          <span className={isEntry ? 'text-emerald-700' : 'text-[#C00A14]'}>
                            {isEntry ? '+' : '-'}
                            {formatQty(mov.cantidad)}
                          </span>
                        </td>
                        <td className="px-3 py-2 text-center font-mono text-[11px] font-bold text-neutral-700">
                          {formatQty(mov.stock_anterior)} → {formatQty(mov.stock_nuevo)}
                        </td>
                        <td className="px-3 py-2 text-[11px] text-neutral-600">
                          {mov.tipo === 'SALIDA_INSTALACION'
                            ? `${mov.vida_util_km.toLocaleString()} km / ${mov.vida_util_dias}d`
                            : mov.responsable || 'Flota'}
                        </td>
                      </tr>
                    );
                  })}
                  {inventoryMovements.length === 0 && (
                    <tr>
                      <td colSpan={7} className="px-4 py-8 text-center text-neutral-500">
                        Aún no hay entradas ni salidas registradas en el Kardex.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* MODAL 1: NUEVO / EDITAR REPUESTO EN INVENTARIO                    */}
      {/* ================================================================= */}
      {itemModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl w-full max-w-xl shadow-2xl overflow-hidden max-h-[92vh] flex flex-col">
            <div className="px-5 py-4 bg-[#0D0F12] text-white flex items-center justify-between shrink-0">
              <h3 className="font-bold text-base flex items-center gap-2">
                <Boxes className="w-4 h-4 text-[#E53935]" />
                {itemModal.id ? `Editar Repuesto ${itemModal.codigo}` : 'Agregar Repuesto al Inventario'}
              </h3>
              <button
                type="button"
                onClick={() => setItemModal(null)}
                className="text-neutral-400 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleSaveItem} className="p-5 space-y-3.5 overflow-y-auto text-xs">
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block font-bold text-neutral-600 mb-1">Código / SKU *</label>
                  <input
                    type="text"
                    required
                    value={itemModal.codigo}
                    onChange={(e) =>
                      setItemModal({ ...itemModal, codigo: e.target.value.toUpperCase() })
                    }
                    placeholder="REP-001"
                    className="w-full px-3 py-2 rounded-xl border border-neutral-300 font-mono font-bold"
                  />
                </div>
                <div className="col-span-2">
                  <label className="block font-bold text-neutral-600 mb-1">
                    Nombre del Repuesto *
                  </label>
                  <input
                    type="text"
                    required
                    value={itemModal.nombre}
                    onChange={(e) =>
                      setItemModal({ ...itemModal, nombre: e.target.value.toUpperCase() })
                    }
                    placeholder="EJ. AMORTIGUADOR DELANTERO NKR / NPR"
                    className="w-full px-3 py-2 rounded-xl border border-neutral-300 font-bold"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-neutral-600 mb-1">Categoría *</label>
                  <select
                    value={itemModal.categoria}
                    onChange={(e) => {
                      const nextCat = e.target.value as PartCategory;
                      const preset = PART_CATEGORIES.find((c) => c.value === nextCat);
                      setItemModal({
                        ...itemModal,
                        categoria: nextCat,
                        vida_util_km_default:
                          !itemModal.id && preset
                            ? String(preset.defaultKm)
                            : itemModal.vida_util_km_default,
                        vida_util_dias_default:
                          !itemModal.id && preset
                            ? String(preset.defaultDays)
                            : itemModal.vida_util_dias_default,
                      });
                    }}
                    className="w-full px-3 py-2 rounded-xl border border-neutral-300 bg-white font-semibold"
                  >
                    {PART_CATEGORIES.map((c) => (
                      <option key={c.value} value={c.value}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-bold text-neutral-600 mb-1">Marca / Referencia</label>
                  <input
                    type="text"
                    value={itemModal.marca}
                    onChange={(e) =>
                      setItemModal({ ...itemModal, marca: e.target.value.toUpperCase() })
                    }
                    placeholder="EJ. MONROE / GABRIEL / ISUZU"
                    className="w-full px-3 py-2 rounded-xl border border-neutral-300"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-neutral-600 mb-1">
                    Aplicación / Camiones Compatibles
                  </label>
                  <input
                    type="text"
                    value={itemModal.compatibilidad}
                    onChange={(e) =>
                      setItemModal({ ...itemModal, compatibilidad: e.target.value.toUpperCase() })
                    }
                    placeholder="EJ. ISUZU NKR/NPR, FORD F-350, PANEL"
                    className="w-full px-3 py-2 rounded-xl border border-neutral-300"
                  />
                </div>
                <div>
                  <label className="block font-bold text-neutral-600 mb-1">Unidad de Medida</label>
                  <select
                    value={itemModal.unidad_medida}
                    onChange={(e) =>
                      setItemModal({ ...itemModal, unidad_medida: e.target.value as InventoryUnit })
                    }
                    className="w-full px-3 py-2 rounded-xl border border-neutral-300 bg-white font-semibold"
                  >
                    {UNITS.map((u) => (
                      <option key={u} value={u}>
                        {u}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3 bg-neutral-50 border border-neutral-200 rounded-xl p-3">
                <div>
                  <label className="block font-bold text-neutral-700 mb-1">Stock Actual *</label>
                  <input
                    type="number"
                    min="0"
                    step="0.5"
                    required
                    value={itemModal.stock_actual}
                    onChange={(e) => setItemModal({ ...itemModal, stock_actual: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl border border-neutral-300 bg-white font-extrabold"
                  />
                </div>
                <div>
                  <label className="block font-bold text-[#C00A14] mb-1">Stock Mínimo *</label>
                  <input
                    type="number"
                    min="0"
                    step="0.5"
                    required
                    value={itemModal.stock_minimo}
                    onChange={(e) => setItemModal({ ...itemModal, stock_minimo: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl border border-neutral-300 bg-white font-extrabold"
                  />
                </div>
                <div>
                  <label className="block font-bold text-neutral-700 mb-1">Costo Unit. ($)</label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={itemModal.costo_unitario_usd}
                    onChange={(e) =>
                      setItemModal({ ...itemModal, costo_unitario_usd: e.target.value })
                    }
                    className="w-full px-3 py-2 rounded-xl border border-neutral-300 bg-white font-bold"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3 bg-blue-50/60 border border-blue-200 rounded-xl p-3">
                <div>
                  <label className="block font-bold text-blue-900 mb-1">
                    Vida Útil Estándar (Km)
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="1"
                    value={itemModal.vida_util_km_default}
                    onChange={(e) =>
                      setItemModal({ ...itemModal, vida_util_km_default: e.target.value })
                    }
                    className="w-full px-3 py-2 rounded-xl border border-blue-300 bg-white font-bold"
                  />
                </div>
                <div>
                  <label className="block font-bold text-blue-900 mb-1">
                    Vida Útil Estándar (Días)
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="1"
                    value={itemModal.vida_util_dias_default}
                    onChange={(e) =>
                      setItemModal({ ...itemModal, vida_util_dias_default: e.target.value })
                    }
                    className="w-full px-3 py-2 rounded-xl border border-blue-300 bg-white font-bold"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-neutral-600 mb-1">Proveedor Habitual</label>
                  <input
                    type="text"
                    value={itemModal.proveedor_habitual}
                    onChange={(e) =>
                      setItemModal({ ...itemModal, proveedor_habitual: e.target.value })
                    }
                    placeholder="Ej. Repuestos Zulia C.A."
                    className="w-full px-3 py-2 rounded-xl border border-neutral-300"
                  />
                </div>
                <div>
                  <label className="block font-bold text-neutral-600 mb-1">Ubicación Almacén</label>
                  <input
                    type="text"
                    value={itemModal.ubicacion_almacen}
                    onChange={(e) =>
                      setItemModal({
                        ...itemModal,
                        ubicacion_almacen: e.target.value.toUpperCase(),
                      })
                    }
                    placeholder="Ej. ESTANTE A-2"
                    className="w-full px-3 py-2 rounded-xl border border-neutral-300"
                  />
                </div>
              </div>

              <div>
                <label className="block font-bold text-neutral-600 mb-1">Notas</label>
                <input
                  type="text"
                  value={itemModal.notas}
                  onChange={(e) => setItemModal({ ...itemModal, notas: e.target.value })}
                  placeholder="Observaciones técnicas o referencia OEM"
                  className="w-full px-3 py-2 rounded-xl border border-neutral-300"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setItemModal(null)}
                  className="px-4 py-2 rounded-xl border border-neutral-300 font-semibold text-neutral-700 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-5 py-2 rounded-xl bg-[#C00A14] hover:bg-[#9B070F] text-white font-bold cursor-pointer disabled:opacity-60"
                >
                  {saving ? 'Guardando...' : 'Guardar en Inventario'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* MODAL 2: INSTALAR REPUESTO EN CAMIÓN (DESCUENTO AUTOMÁTICO)       */}
      {/* ================================================================= */}
      {installModal && (() => {
        const qtyNum = Math.max(0, Number(installModal.cantidad) || 0);
        const remainingAfter = +(Number(installModal.item.stock_actual || 0) - qtyNum).toFixed(2);
        const willBeLow = remainingAfter <= Number(installModal.item.stock_minimo || 0);
        const kmStart = Number(installModal.km_camion) || 0;
        const lifeKm = Number(installModal.vida_util_km) || 0;
        const lifeDays = Number(installModal.vida_util_dias) || 0;
        const previewNextDate = addDaysIso(installModal.fecha, lifeDays);

        return (
          <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
            <div className="bg-white rounded-2xl w-full max-w-lg shadow-2xl overflow-hidden max-h-[92vh] flex flex-col">
              <div className="px-5 py-4 bg-[#0D0F12] text-white flex items-center justify-between shrink-0">
                <div>
                  <h3 className="font-bold text-base flex items-center gap-2">
                    <Wrench className="w-4 h-4 text-[#E53935]" />
                    Instalar Repuesto en Camión
                  </h3>
                  <div className="text-[11px] text-neutral-400">
                    {installModal.item.codigo} · {installModal.item.nombre}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setInstallModal(null)}
                  className="text-neutral-400 hover:text-white cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <form onSubmit={handleConfirmInstall} className="p-5 space-y-3.5 overflow-y-auto text-xs">
                {/* Live Stock Deduction Preview */}
                <div
                  className={`rounded-xl border p-3 flex items-center justify-between gap-3 ${
                    remainingAfter < 0
                      ? 'bg-red-50 border-red-300 text-[#C00A14]'
                      : willBeLow
                      ? 'bg-amber-50 border-amber-300 text-amber-950'
                      : 'bg-emerald-50 border-emerald-200 text-emerald-950'
                  }`}
                >
                  <div>
                    <div className="font-extrabold">Descuento automático del inventario</div>
                    <div className="text-[11px] mt-0.5">
                      Stock actual: <b>{formatQty(installModal.item.stock_actual)}</b> → quedará en{' '}
                      <b>{formatQty(Math.max(0, remainingAfter))} {installModal.item.unidad_medida}</b>
                      {willBeLow && remainingAfter >= 0 && ' · Generará alerta de compra'}
                    </div>
                  </div>
                  <span className="px-2.5 py-1 rounded-lg bg-white border border-current/20 font-extrabold text-sm">
                    -{formatQty(qtyNum)}
                  </span>
                </div>

                <div>
                  <label className="block font-bold text-neutral-600 mb-1">
                    Camión / Placa Destino *
                  </label>
                  <select
                    required
                    value={installModal.placa}
                    onChange={(e) => {
                      const nextPlaca = e.target.value;
                      const nextKm = truckKmMap.get(nextPlaca) || 0;
                      setInstallModal({
                        ...installModal,
                        placa: nextPlaca,
                        km_camion: String(nextKm),
                      });
                    }}
                    className="w-full px-3 py-2 rounded-xl border border-neutral-300 bg-white font-bold"
                  >
                    {fleet.map((t) => (
                      <option key={t.placa} value={t.placa}>
                        {t.placa} · {t.vehiculo} ({t.clasificacion})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="grid grid-cols-3 gap-3">
                  <div>
                    <label className="block font-bold text-neutral-600 mb-1">
                      Cantidad ({installModal.item.unidad_medida}) *
                    </label>
                    <input
                      type="number"
                      min="0.5"
                      max={installModal.item.stock_actual}
                      step="0.5"
                      required
                      value={installModal.cantidad}
                      onChange={(e) =>
                        setInstallModal({ ...installModal, cantidad: e.target.value })
                      }
                      className="w-full px-3 py-2 rounded-xl border border-neutral-300 font-extrabold"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-neutral-600 mb-1">Fecha Cambio *</label>
                    <input
                      type="date"
                      required
                      value={installModal.fecha}
                      onChange={(e) => setInstallModal({ ...installModal, fecha: e.target.value })}
                      className="w-full px-3 py-2 rounded-xl border border-neutral-300 font-semibold"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-neutral-600 mb-1">Km Camión</label>
                    <input
                      type="number"
                      min="0"
                      value={installModal.km_camion}
                      onChange={(e) =>
                        setInstallModal({ ...installModal, km_camion: e.target.value })
                      }
                      className="w-full px-3 py-2 rounded-xl border border-neutral-300 font-bold"
                    />
                  </div>
                </div>

                {/* Lifespan settings (KM + Calendar Days) */}
                <div className="rounded-xl bg-neutral-50 border border-neutral-200 p-3 space-y-2">
                  <div className="font-extrabold text-[#0D0F12] flex items-center gap-1.5">
                    <CalendarClock className="w-3.5 h-3.5 text-[#C00A14]" />
                    Tiempo de Vida Útil del Repuesto (Control Anti-Varadas)
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block font-bold text-neutral-600 mb-1">
                        Durabilidad en Km
                      </label>
                      <input
                        type="number"
                        min="0"
                        step="1"
                        value={installModal.vida_util_km}
                        onChange={(e) =>
                          setInstallModal({ ...installModal, vida_util_km: e.target.value })
                        }
                        className="w-full px-3 py-2 rounded-xl border border-neutral-300 bg-white font-bold"
                      />
                    </div>
                    <div>
                      <label className="block font-bold text-neutral-600 mb-1">
                        Durabilidad en Días
                      </label>
                      <input
                        type="number"
                        min="0"
                        step="1"
                        value={installModal.vida_util_dias}
                        onChange={(e) =>
                          setInstallModal({ ...installModal, vida_util_dias: e.target.value })
                        }
                        className="w-full px-3 py-2 rounded-xl border border-neutral-300 bg-white font-bold"
                      />
                    </div>
                  </div>
                  <div className="text-[11px] text-neutral-600 pt-1 flex flex-wrap justify-between gap-2">
                    <span>
                      Próximo cambio por Km: <b>{(kmStart + lifeKm).toLocaleString()} km</b>
                    </span>
                    {previewNextDate && (
                      <span>
                        Fecha límite: <b className="text-[#C00A14]">{previewNextDate}</b>
                      </span>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block font-bold text-neutral-600 mb-1">Taller / Mecánico</label>
                    <input
                      type="text"
                      value={installModal.proveedor_taller}
                      onChange={(e) =>
                        setInstallModal({ ...installModal, proveedor_taller: e.target.value })
                      }
                      className="w-full px-3 py-2 rounded-xl border border-neutral-300"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-neutral-600 mb-1">Notas / Posición</label>
                    <input
                      type="text"
                      value={installModal.notas}
                      onChange={(e) => setInstallModal({ ...installModal, notas: e.target.value })}
                      placeholder="Ej. Delantero derecho / par delantero"
                      className="w-full px-3 py-2 rounded-xl border border-neutral-300"
                    />
                  </div>
                </div>

                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setInstallModal(null)}
                    className="px-4 py-2 rounded-xl border border-neutral-300 font-semibold text-neutral-700 cursor-pointer"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    disabled={saving || qtyNum <= 0 || remainingAfter < 0}
                    className="px-5 py-2 rounded-xl bg-[#C00A14] hover:bg-[#9B070F] text-white font-bold cursor-pointer disabled:opacity-50"
                  >
                    {saving ? 'Instalando...' : 'Confirmar Instalación y Descontar Stock'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        );
      })()}

      {/* ================================================================= */}
      {/* MODAL 3: REGISTRAR ENTRADA / COMPRA DE INVENTARIO                 */}
      {/* ================================================================= */}
      {entryModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl w-full max-w-md shadow-2xl overflow-hidden">
            <div className="px-5 py-4 bg-[#0D0F12] text-white flex items-center justify-between">
              <div>
                <h3 className="font-bold text-base flex items-center gap-2">
                  <ArrowDownCircle className="w-4 h-4 text-emerald-400" />
                  Registrar Entrada de Stock
                </h3>
                <div className="text-[11px] text-neutral-400">
                  {entryModal.item.codigo} · {entryModal.item.nombre} (actual:{' '}
                  {formatQty(entryModal.item.stock_actual)} {entryModal.item.unidad_medida})
                </div>
              </div>
              <button
                type="button"
                onClick={() => setEntryModal(null)}
                className="text-neutral-400 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleConfirmEntry} className="p-5 space-y-3.5 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-neutral-600 mb-1">
                    Cantidad a Ingresar ({entryModal.item.unidad_medida}) *
                  </label>
                  <input
                    type="number"
                    min="0.5"
                    step="0.5"
                    required
                    value={entryModal.cantidad}
                    onChange={(e) => setEntryModal({ ...entryModal, cantidad: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl border border-neutral-300 font-extrabold"
                  />
                </div>
                <div>
                  <label className="block font-bold text-neutral-600 mb-1">
                    Nuevo Costo Unit. ($)
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={entryModal.costo_unitario_usd}
                    onChange={(e) =>
                      setEntryModal({ ...entryModal, costo_unitario_usd: e.target.value })
                    }
                    className="w-full px-3 py-2 rounded-xl border border-neutral-300 font-bold"
                  />
                </div>
              </div>
              <div>
                <label className="block font-bold text-neutral-600 mb-1">Proveedor</label>
                <input
                  type="text"
                  value={entryModal.proveedor}
                  onChange={(e) => setEntryModal({ ...entryModal, proveedor: e.target.value })}
                  placeholder="Ej. Repuestos Zulia C.A."
                  className="w-full px-3 py-2 rounded-xl border border-neutral-300"
                />
              </div>
              <div>
                <label className="block font-bold text-neutral-600 mb-1">
                  Nro. Factura / Orden de Compra
                </label>
                <input
                  type="text"
                  value={entryModal.referencia}
                  onChange={(e) => setEntryModal({ ...entryModal, referencia: e.target.value })}
                  placeholder="Ej. FAC-004821 / OC-112"
                  className="w-full px-3 py-2 rounded-xl border border-neutral-300"
                />
              </div>
              <div>
                <label className="block font-bold text-neutral-600 mb-1">Notas</label>
                <input
                  type="text"
                  value={entryModal.notas}
                  onChange={(e) => setEntryModal({ ...entryModal, notas: e.target.value })}
                  placeholder="Observaciones de recepción"
                  className="w-full px-3 py-2 rounded-xl border border-neutral-300"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEntryModal(null)}
                  className="px-4 py-2 rounded-xl border border-neutral-300 font-semibold text-neutral-700 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-5 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white font-bold cursor-pointer disabled:opacity-60"
                >
                  {saving ? 'Guardando...' : 'Sumar al Stock'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
