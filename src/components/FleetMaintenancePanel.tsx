import React, { useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  Fuel,
  CircleDot,
  Wrench,
  Activity,
  Plus,
  Search,
  Trash2,
  X,
  FileSpreadsheet,
  Smartphone,
  Monitor,
  AlertTriangle,
  Edit3,
  Camera,
  Sparkles,
  Truck,
} from 'lucide-react';
import type {
  EnrCamion,
  EnrChofer,
  EnrFlotaCaucho,
  EnrFlotaGasoil,
  EnrFlotaRepuesto,
  EnrRutaDb,
  PartCategory,
  PartStatus,
  TirePosition,
  TireStatus,
  UserRole,
} from '../types';
import {
  computeFleetTelemetry,
  detectFuelType,
} from '../lib/fleetTelemetryEngine';
import { CorridorCityPicker } from './CorridorCityPicker';
import { TruckTireHologram } from './TruckTireHologram';
import { DriverPicker } from './DriverPicker';
import { getSavedGeminiKey, saveSessionGeminiKey } from '../lib/geminiParser';
import {
  createCompactTireThumbnail,
  createTirePreviewAndAnalyze,
  type TireAiAnalysisResult,
} from '../lib/tireVisionAi';
import {
  ActiveFilterChips,
  MultiSelectDropdown,
  type FilterChipItem,
} from './MultiSelectDropdown';

interface FleetMaintenancePanelProps {
  fleet: EnrCamion[];
  drivers: EnrChofer[];
  historyRoutes: EnrRutaDb[];
  fuelLogs: EnrFlotaGasoil[];
  tireLogs: EnrFlotaCaucho[];
  partLogs: EnrFlotaRepuesto[];
  fleetOpsTablesReady: boolean;
  userRole: UserRole;
  onAddFuelLog: (
    entry: Omit<EnrFlotaGasoil, 'id' | 'km_recorridos' | 'rendimiento_km_l' | 'created_at'> & {
      km_recorridos?: number;
    }
  ) => Promise<void>;
  onDeleteFuelLog: (id: number) => Promise<void>;
  onUpsertTireLog: (
    tire: Omit<EnrFlotaCaucho, 'id' | 'updated_at'> & { id?: number }
  ) => Promise<void>;
  onDeleteTireLog: (id: number) => Promise<void>;
  onUpsertPartLog: (
    part: Omit<EnrFlotaRepuesto, 'id' | 'proximo_km' | 'updated_at'> & { id?: number }
  ) => Promise<void>;
  onDeletePartLog: (id: number) => Promise<void>;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}

type InnerView = 'RESUMEN' | 'COMBUSTIBLE' | 'CAUCHOS' | 'REPUESTOS';

const TIRE_POSITIONS: { value: TirePosition; label: string }[] = [
  { value: 'DELANTERO_IZQ', label: 'Delantero Izquierdo' },
  { value: 'DELANTERO_DER', label: 'Delantero Derecho' },
  { value: 'TRASERO_IZQ_EXT', label: 'Trasero Izq. Externo' },
  { value: 'TRASERO_IZQ_INT', label: 'Trasero Izq. Interno' },
  { value: 'TRASERO_DER_EXT', label: 'Trasero Der. Externo' },
  { value: 'TRASERO_DER_INT', label: 'Trasero Der. Interno' },
  { value: 'REPUESTO', label: 'Caucho de Repuesto' },
];

const PART_CATEGORIES: { value: PartCategory; label: string }[] = [
  { value: 'ACEITE_FILTROS', label: 'Aceite y Filtros' },
  { value: 'FRENOS', label: 'Sistema de Frenos' },
  { value: 'TREN_DELANTERO', label: 'Tren Delantero / Ballestas' },
  { value: 'BATERIA', label: 'Batería' },
  { value: 'TRANSMISION', label: 'Transmisión / Caja' },
  { value: 'MOTOR', label: 'Motor' },
  { value: 'CAVA_REFRIGERACION', label: 'Cava / Refrigeración' },
  { value: 'ELECTRICO', label: 'Sistema Eléctrico' },
  { value: 'OTRO', label: 'Otro Repuesto' },
];

function todayIso(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function norm(s: string): string {
  return String(s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .trim();
}

export const FleetMaintenancePanel: React.FC<FleetMaintenancePanelProps> = ({
  fleet,
  drivers,
  historyRoutes,
  fuelLogs,
  tireLogs,
  partLogs,
  fleetOpsTablesReady,
  userRole,
  onAddFuelLog,
  onDeleteFuelLog,
  onUpsertTireLog,
  onDeleteTireLog,
  onUpsertPartLog,
  onDeletePartLog,
  onNotify,
}) => {
  const canEdit =
    userRole === 'MASTER' || userRole === 'SUPERVISOR_FLOTA' || userRole === 'COORDINADOR_RUTAS';
  const isMaster = userRole === 'MASTER';

  const [innerView, setInnerView] = useState<InnerView>('RESUMEN');
  const [search, setSearch] = useState('');
  const [selectedPlacas, setSelectedPlacas] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);

  // Fuel Modal State
  const [fuelModal, setFuelModal] = useState<{
    placa: string;
    chofer: string;
    fecha: string;
    tipo_combustible: 'GASOIL' | 'GASOLINA';
    trayecto: string;
    litros: string;
    km_odometro: string;
    km_recorridos: string;
    costo_usd: string;
    estacion: string;
    notas: string;
  } | null>(null);

  // Tire Modal & Hologram State
  const [hologramPlaca, setHologramPlaca] = useState<string>(() => fleet[0]?.placa || '');
  const [hologramPos, setHologramPos] = useState<TirePosition>('DELANTERO_IZQ');
  const [analyzingTirePhoto, setAnalyzingTirePhoto] = useState(false);
  const [tireAiBanner, setTireAiBanner] = useState<TireAiAnalysisResult | null>(null);
  const [tireAiError, setTireAiError] = useState<string | null>(null);
  const [inlineGeminiKey, setInlineGeminiKey] = useState<string>(() => getSavedGeminiKey());

  const [tireModal, setTireModal] = useState<{
    id?: number;
    placa: string;
    posicion: TirePosition;
    marca_medida: string;
    fecha_instalacion: string;
    km_instalacion: string;
    vida_util_km: string;
    km_actual_ref: string;
    profundidad_mm: string;
    vida_restante_pct: string;
    patron_desgaste: string;
    riesgo_foranea: string;
    diagnostico_ia: string;
    foto_thumb: string | null;
    estado: TireStatus;
    notas: string;
  } | null>(null);

  // Spare Part Modal State
  const [partModal, setPartModal] = useState<{
    id?: number;
    placa: string;
    categoria: PartCategory;
    repuesto: string;
    fecha_cambio: string;
    km_ultimo_cambio: string;
    intervalo_km: string;
    proxima_fecha: string;
    costo_usd: string;
    proveedor_taller: string;
    estado: PartStatus;
    notas: string;
  } | null>(null);

  const telemetry = useMemo(
    () => computeFleetTelemetry(fleet, historyRoutes, fuelLogs, tireLogs, partLogs),
    [fleet, historyRoutes, fuelLogs, tireLogs, partLogs]
  );

  const kpis = useMemo(() => {
    const totalGasoilL = +fuelLogs
      .filter((f) => f.tipo_combustible !== 'GASOLINA')
      .reduce((s, f) => s + Number(f.litros || 0), 0)
      .toFixed(1);
    const totalGasolinaL = +fuelLogs
      .filter((f) => f.tipo_combustible === 'GASOLINA')
      .reduce((s, f) => s + Number(f.litros || 0), 0)
      .toFixed(1);
    const appSyncedCount = fuelLogs.filter((f) => f.origen === 'CHOFER_APP').length;
    const kmlSamples = fuelLogs
      .map((f) => Number(f.rendimiento_km_l || 0))
      .filter((v) => v > 0);
    const avgKml =
      kmlSamples.length > 0
        ? +(kmlSamples.reduce((a, b) => a + b, 0) / kmlSamples.length).toFixed(2)
        : null;
    const cauchosAlerta = tireLogs.filter(
      (t) =>
        t.estado === 'ATENCION' ||
        t.estado === 'CAMBIO_URGENTE' ||
        (t.profundidad_mm !== null && t.profundidad_mm <= 3.5)
    ).length;
    const repuestosAlerta = partLogs.filter(
      (p) => p.estado === 'EN_TALLER' || p.estado === 'VENCIDO' || p.estado === 'PROXIMO'
    ).length;
    const gastoCombUsd = fuelLogs.reduce((s, f) => s + Number(f.costo_usd || 0), 0);
    const gastoRepUsd = partLogs.reduce((s, p) => s + Number(p.costo_usd || 0), 0);
    return {
      totalGasoilL,
      totalGasolinaL,
      appSyncedCount,
      avgKml,
      cauchosAlerta,
      repuestosAlerta,
      gastoTotalUsd: +(gastoCombUsd + gastoRepUsd).toFixed(2),
      gastoCombUsd: +gastoCombUsd.toFixed(2),
      gastoRepUsd: +gastoRepUsd.toFixed(2),
    };
  }, [fuelLogs, tireLogs, partLogs]);

  const placaOptions = useMemo(
    () =>
      fleet.map((t) => ({
        value: t.placa,
        label: `${t.placa} · ${t.vehiculo}`,
      })),
    [fleet]
  );

  const filterChips = useMemo<FilterChipItem[]>(() => {
    const chips: FilterChipItem[] = [];
    if (search.trim()) {
      chips.push({
        key: 'q',
        group: 'Buscar',
        label: search.trim(),
        onRemove: () => setSearch(''),
      });
    }
    selectedPlacas.forEach((p) =>
      chips.push({
        key: `pl-${p}`,
        group: 'Unidad',
        label: p,
        onRemove: () => setSelectedPlacas((prev) => prev.filter((x) => x !== p)),
      })
    );
    return chips;
  }, [search, selectedPlacas]);

  const matchesPlacaAndQuery = (placa: string, fields: string[]): boolean => {
    if (selectedPlacas.length > 0 && !selectedPlacas.includes(placa)) return false;
    const q = norm(search);
    if (!q) return true;
    return [placa, ...fields].some((f) => norm(f).includes(q));
  };

  const filteredTelemetry = useMemo(
    () =>
      telemetry.filter((t) =>
        matchesPlacaAndQuery(t.placa, [t.vehiculo, t.chofer, t.clasificacion, t.saludOperativa])
      ),
    [telemetry, search, selectedPlacas]
  );

  const filteredFuel = useMemo(
    () =>
      fuelLogs.filter((f) =>
        matchesPlacaAndQuery(f.placa, [f.chofer, f.trayecto, f.tipo_combustible, f.estacion, f.notas])
      ),
    [fuelLogs, search, selectedPlacas]
  );

  const filteredTires = useMemo(
    () =>
      tireLogs.filter((t) =>
        matchesPlacaAndQuery(t.placa, [t.posicion, t.marca_medida, t.estado, t.notas])
      ),
    [tireLogs, search, selectedPlacas]
  );

  const filteredParts = useMemo(
    () =>
      partLogs.filter((p) =>
        matchesPlacaAndQuery(p.placa, [
          p.categoria,
          p.repuesto,
          p.proveedor_taller,
          p.estado,
          p.notas,
        ])
      ),
    [partLogs, search, selectedPlacas]
  );

  const handleExportExcel = () => {
    const wb = XLSX.utils.book_new();
    const s1 = XLSX.utils.json_to_sheet(
      filteredTelemetry.map((t) => ({
        Placa: t.placa,
        Vehiculo: t.vehiculo,
        Clasificacion: t.clasificacion,
        Combustible: t.fuelType,
        Chofer: t.chofer,
        Odometro_Km: t.kmActual,
        Salidas: t.salidasTotales,
        Km_Estimados: t.kmEstimadosSalidas,
        Litros_Estimados: t.litrosEstimadosSalidas,
        Litros_Reales: t.litrosRealesRegistrados,
        Rendimiento_KmL: t.rendimientoRealKmL ?? t.rendimientoBaseKmL,
        Desgaste_Cauchos_Pct: t.desgasteCauchosPct,
        Desgaste_Preventivo_Pct: t.desgastePreventivoPct,
        Salud_Operativa: t.saludOperativa,
      }))
    );
    const s2 = XLSX.utils.json_to_sheet(
      filteredFuel.map((f) => ({
        Fecha: f.fecha,
        Origen: f.origen === 'CHOFER_APP' ? 'App Chofer' : 'Supervisor',
        Momento: f.momento || 'CARGA',
        Placa: f.placa,
        Chofer: f.chofer,
        Trayecto: f.trayecto,
        Combustible: f.tipo_combustible,
        Litros: f.litros,
        Odometro_Km: f.km_odometro,
        Km_Recorridos: f.km_recorridos,
        Rendimiento_KmL: f.rendimiento_km_l ?? '',
        Costo_USD: f.costo_usd,
        Estacion: f.estacion,
        Notas: f.notas,
      }))
    );
    const s3 = XLSX.utils.json_to_sheet(
      filteredTires.map((t) => ({
        Placa: t.placa,
        Posicion: t.posicion,
        Marca_Medida: t.marca_medida,
        Fecha_Instalacion: t.fecha_instalacion,
        Km_Instalacion: t.km_instalacion,
        Vida_Util_Km: t.vida_util_km,
        Profundidad_mm: t.profundidad_mm ?? '',
        Estado: t.estado,
        Notas: t.notas,
      }))
    );
    const s4 = XLSX.utils.json_to_sheet(
      filteredParts.map((p) => ({
        Placa: p.placa,
        Categoria: p.categoria,
        Repuesto_Servicio: p.repuesto,
        Fecha: p.fecha_cambio,
        Km_Ultimo_Cambio: p.km_ultimo_cambio,
        Intervalo_Km: p.intervalo_km,
        Proximo_Km: p.proximo_km ?? p.km_ultimo_cambio + p.intervalo_km,
        Proxima_Fecha: p.proxima_fecha ?? '',
        Costo_USD: p.costo_usd,
        Taller: p.proveedor_taller,
        Estado: p.estado,
        Notas: p.notas,
      }))
    );
    XLSX.utils.book_append_sheet(wb, s1, 'Desgaste_Unidades');
    XLSX.utils.book_append_sheet(wb, s2, 'Gasoil_Gasolina');
    XLSX.utils.book_append_sheet(wb, s3, 'Cauchos');
    XLSX.utils.book_append_sheet(wb, s4, 'Repuestos_Taller');
    XLSX.writeFile(wb, `Codizulca_Gastos_Operativos_Flota_${todayIso()}.xlsx`);
    onNotify('Excel de Gastos Operativos (4 hojas) descargado.');
  };

  const openNewFuelModal = (prefillPlaca?: string) => {
    const truck =
      fleet.find((f) => f.placa === prefillPlaca) || fleet[0] || null;
    const rawChofer = (truck?.chofer || '').trim();
    const cleanChofer =
      rawChofer && !['POR ASIGNAR', 'SIN CHOFER', 'SIN ASIGNAR', '-'].includes(rawChofer.toUpperCase())
        ? rawChofer
        : '';
    setFuelModal({
      placa: truck?.placa || '',
      chofer: cleanChofer,
      fecha: todayIso(),
      tipo_combustible: detectFuelType(truck),
      trayecto: 'Maracaibo ↔ ',
      litros: '',
      km_odometro: truck?.km_actual ? String(truck.km_actual) : '',
      km_recorridos: '',
      costo_usd: '0',
      estacion: '',
      notas: '',
    });
  };

  const openNewTireModal = (
    prefillPlaca?: string,
    prefillPos: TirePosition = 'DELANTERO_IZQ',
    existing?: EnrFlotaCaucho
  ) => {
    const truck =
      fleet.find((f) => f.placa === (existing?.placa || prefillPlaca)) || fleet[0] || null;
    setTireAiBanner(null);
    setTireAiError(null);
    if (existing) {
      setTireModal({
        id: existing.id,
        placa: existing.placa,
        posicion: existing.posicion,
        marca_medida: existing.marca_medida,
        fecha_instalacion: existing.fecha_instalacion,
        km_instalacion: String(existing.km_instalacion),
        vida_util_km: String(existing.vida_util_km),
        km_actual_ref: String(existing.km_actual_ref),
        profundidad_mm: existing.profundidad_mm !== null ? String(existing.profundidad_mm) : '',
        vida_restante_pct:
          existing.vida_restante_pct !== null && existing.vida_restante_pct !== undefined
            ? String(existing.vida_restante_pct)
            : '',
        patron_desgaste: existing.patron_desgaste || '',
        riesgo_foranea: existing.riesgo_foranea || '',
        diagnostico_ia: existing.diagnostico_ia || '',
        foto_thumb: existing.foto_thumb || null,
        estado: existing.estado,
        notas: existing.notas,
      });
      return;
    }
    setTireModal({
      placa: truck?.placa || '',
      posicion: prefillPos,
      marca_medida: '7.50 R16 14PR',
      fecha_instalacion: todayIso(),
      km_instalacion: truck?.km_actual ? String(truck.km_actual) : '0',
      vida_util_km: '60000',
      km_actual_ref: truck?.km_actual ? String(truck.km_actual) : '0',
      profundidad_mm: '10.0',
      vida_restante_pct: '',
      patron_desgaste: '',
      riesgo_foranea: '',
      diagnostico_ia: '',
      foto_thumb: null,
      estado: 'OPTIMO',
      notas: '',
    });
  };

  const handleAnalyzeTirePhoto = async (file: File) => {
    if (!tireModal) return;
    setAnalyzingTirePhoto(true);
    setTireAiError(null);
    setTireAiBanner(null);
    try {
      const apiKeyToUse = (inlineGeminiKey || getSavedGeminiKey()).trim();
      if (apiKeyToUse) {
        saveSessionGeminiKey(apiKeyToUse);
        const { result, compactThumbUrl } = await createTirePreviewAndAnalyze(file, {
          placa: tireModal.placa,
          posicion: tireModal.posicion,
          vidaUtilKm: Number(tireModal.vida_util_km) || 60000,
          apiKeyOverride: apiKeyToUse,
        });
        setTireAiBanner(result);
        const truckKm =
          fleet.find((f) => f.placa === tireModal.placa)?.km_actual ||
          Number(tireModal.km_actual_ref) ||
          0;
        const lifeKm = Number(tireModal.vida_util_km) || 60000;
        const estUsedKm = Math.round(((100 - result.vida_util_restante_pct) / 100) * lifeKm);
        setTireModal((prev) =>
          prev
            ? {
                ...prev,
                foto_thumb: compactThumbUrl,
                profundidad_mm: String(result.profundidad_estimada_mm),
                vida_restante_pct: String(result.vida_util_restante_pct),
                patron_desgaste: result.patron_desgaste,
                riesgo_foranea: result.riesgo_foranea,
                diagnostico_ia: `${result.diagnostico_tecnico} ${result.recomendacion_accion}`.trim(),
                estado: result.estado_recomendado,
                km_instalacion:
                  truckKm > 0 ? String(Math.max(0, truckKm - estUsedKm)) : prev.km_instalacion,
                notas:
                  prev.notas ||
                  `IA (${result.vida_util_restante_pct}% vida · ${result.profundidad_estimada_mm}mm): ${result.recomendacion_accion}`,
              }
            : null
        );
        onNotify(
          `IA completó análisis del caucho: ${result.vida_util_restante_pct}% vida útil restante (${result.profundidad_estimada_mm} mm).`
        );
      } else {
        const compactThumbUrl = await createCompactTireThumbnail(file);
        setTireModal((prev) => (prev ? { ...prev, foto_thumb: compactThumbUrl } : null));
        setTireAiError(
          'Foto cargada en el holograma. Para que la IA estime automáticamente % de vida útil y milímetros, ingresa tu API Key de Gemini arriba (o en Reglas).'
        );
      }
    } catch (err) {
      try {
        const compactThumbUrl = await createCompactTireThumbnail(file);
        setTireModal((prev) => (prev ? { ...prev, foto_thumb: compactThumbUrl } : null));
      } catch {
        // ignore
      }
      setTireAiError(err instanceof Error ? err.message : 'Error analizando la foto del caucho.');
    } finally {
      setAnalyzingTirePhoto(false);
    }
  };

  const openNewPartModal = (prefillPlaca?: string) => {
    const truck =
      fleet.find((f) => f.placa === prefillPlaca) || fleet[0] || null;
    setPartModal({
      placa: truck?.placa || '',
      categoria: 'ACEITE_FILTROS',
      repuesto: '',
      fecha_cambio: todayIso(),
      km_ultimo_cambio: truck?.km_actual ? String(truck.km_actual) : '0',
      intervalo_km: '10000',
      proxima_fecha: '',
      costo_usd: '0',
      proveedor_taller: 'Taller Codizulca',
      estado: 'VIGENTE',
      notas: '',
    });
  };

  return (
    <div className="space-y-4">
      {!fleetOpsTablesReady && (
        <div className="rounded-2xl bg-amber-50 border border-amber-300 px-4 py-3 text-xs text-amber-950 flex items-start gap-2.5">
          <AlertTriangle className="w-4 h-4 text-[#C00A14] shrink-0 mt-0.5" />
          <div>
            <b>Modo local activo (Migración 005 pendiente en Supabase):</b> Puedes registrar y
            probar Gasoil/Gasolina, Cauchos, Repuestos y la sincronización con la App Choferes
            ahora mismo en este navegador. Al ejecutar el SQL unificado{' '}
            <code>004_y_005_COMPLETO_SUPABASE.sql</code> todo quedará sincronizado en la nube
            multi-dispositivo.
          </div>
        </div>
      )}

      {/* KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <div className="bg-white rounded-2xl border border-neutral-200 p-4">
          <div className="text-[11px] font-bold uppercase text-neutral-500">
            Combustible Registrado
          </div>
          <div className="text-2xl font-extrabold text-[#0D0F12] mt-1">
            {(kpis.totalGasoilL + kpis.totalGasolinaL).toLocaleString()} L
          </div>
          <div className="text-[11px] text-neutral-500">
            Gasoil: <b>{kpis.totalGasoilL} L</b> · Gasolina: <b>{kpis.totalGasolinaL} L</b>
          </div>
        </div>

        <div className="bg-white rounded-2xl border border-emerald-200 p-4">
          <div className="text-[11px] font-bold uppercase text-emerald-700">
            Rendimiento Real
          </div>
          <div className="text-2xl font-extrabold text-emerald-700 mt-1">
            {kpis.avgKml ? `${kpis.avgKml} km/L` : 'Base motor'}
          </div>
          <div className="text-[11px] text-emerald-700/80 flex items-center gap-1">
            <Smartphone className="w-3 h-3" />
            {kpis.appSyncedCount} sync desde App Choferes
          </div>
        </div>

        <div className="bg-white rounded-2xl border border-amber-200 p-4">
          <div className="text-[11px] font-bold uppercase text-amber-700">Cauchos en Alerta</div>
          <div className="text-2xl font-extrabold text-amber-700 mt-1">{kpis.cauchosAlerta}</div>
          <div className="text-[11px] text-neutral-500">
            {tireLogs.length} llantas monitoreadas
          </div>
        </div>

        <div className="bg-white rounded-2xl border border-red-200 p-4">
          <div className="text-[11px] font-bold uppercase text-[#C00A14]">
            Repuestos / Taller
          </div>
          <div className="text-2xl font-extrabold text-[#C00A14] mt-1">{kpis.repuestosAlerta}</div>
          <div className="text-[11px] text-neutral-500">
            {partLogs.length} registros de servicio
          </div>
        </div>

        <div className="bg-[#0D0F12] text-white rounded-2xl p-4 col-span-2 lg:col-span-1">
          <div className="text-[11px] font-bold uppercase text-neutral-400">
            Gasto Operativo USD
          </div>
          <div className="text-2xl font-extrabold text-white mt-1">
            ${kpis.gastoTotalUsd.toLocaleString()}
          </div>
          <div className="text-[11px] text-[#E53935] font-semibold">
            Comb: ${kpis.gastoCombUsd} · Rep: ${kpis.gastoRepUsd}
          </div>
        </div>
      </div>

      {/* Inner Switcher + Filters + Actions */}
      <div className="bg-white rounded-2xl border border-neutral-200 p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'RESUMEN', label: `Desgaste por Unidad (${fleet.length})`, icon: Activity },
                { id: 'COMBUSTIBLE', label: `Gasoil / Gasolina (${fuelLogs.length})`, icon: Fuel },
                { id: 'CAUCHOS', label: `Cauchos (${tireLogs.length})`, icon: CircleDot },
                { id: 'REPUESTOS', label: `Repuestos y Taller (${partLogs.length})`, icon: Wrench },
              ] as const
            ).map((tab) => {
              const Icon = tab.icon;
              const active = innerView === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setInnerView(tab.id)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-extrabold flex items-center gap-1.5 transition cursor-pointer ${
                    active
                      ? 'bg-[#C00A14] text-white shadow-xs'
                      : 'bg-neutral-100 text-neutral-700 hover:bg-neutral-200'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  {tab.label}
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleExportExcel}
              className="px-3 py-1.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              Excel Flota
            </button>
            {canEdit && (
              <>
                <button
                  type="button"
                  onClick={() => openNewFuelModal()}
                  className="px-3 py-1.5 rounded-xl bg-[#0D0F12] hover:bg-neutral-800 text-white text-xs font-bold flex items-center gap-1 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5 text-[#E53935]" />
                  Combustible
                </button>
                <button
                  type="button"
                  onClick={() => openNewTireModal()}
                  className="px-3 py-1.5 rounded-xl border border-neutral-300 hover:border-[#0D0F12] text-xs font-bold text-[#0D0F12] flex items-center gap-1 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5 text-[#C00A14]" />
                  Caucho
                </button>
                <button
                  type="button"
                  onClick={() => openNewPartModal()}
                  className="px-3 py-1.5 rounded-xl border border-neutral-300 hover:border-[#0D0F12] text-xs font-bold text-[#0D0F12] flex items-center gap-1 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5 text-[#C00A14]" />
                  Repuesto
                </button>
              </>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex-1 min-w-[220px] max-w-sm">
            <Search className="w-4 h-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar placa, chofer, trayecto, repuesto..."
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
            label="Placas"
            placeholder="Unidades / Placas (Multi)"
            selected={selectedPlacas}
            onChange={setSelectedPlacas}
            options={placaOptions}
          />
        </div>

        <ActiveFilterChips
          chips={filterChips}
          onClearAll={() => {
            setSearch('');
            setSelectedPlacas([]);
          }}
        />
      </div>

      {/* ================================================================= */}
      {/* VIEW 1: DESGASTE POR UNIDAD BASADO EN SALIDAS                     */}
      {/* ================================================================= */}
      {innerView === 'RESUMEN' && (
        <div className="bg-white rounded-2xl border border-neutral-200 shadow-sm overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-[#0D0F12] text-white text-[11px] uppercase tracking-wider">
                <tr>
                  <th className="px-3 py-3">Unidad / Tipo</th>
                  <th className="px-3 py-3">Odómetro</th>
                  <th className="px-3 py-3 text-center">Salidas</th>
                  <th className="px-3 py-3 text-right">Combustible (Est. vs Real)</th>
                  <th className="px-3 py-3">Desgaste Cauchos</th>
                  <th className="px-3 py-3">Preventivo Repuestos</th>
                  <th className="px-3 py-3">Salud</th>
                  {canEdit && <th className="px-3 py-3 text-right">Registrar</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-200">
                {filteredTelemetry.map((t) => (
                  <tr key={t.placa} className="hover:bg-neutral-50 transition">
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      <div className="font-extrabold text-[#0D0F12]">{t.placa}</div>
                      <div className="text-[11px] text-neutral-500">
                        {t.vehiculo} · {t.fuelType} · {t.chofer || 'Rotativo'}
                      </div>
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap font-bold text-[#0D0F12]">
                      {t.kmActual > 0 ? `${t.kmActual.toLocaleString()} km` : 'Sin odómetro'}
                      {t.kmEstimadosSalidas > 0 && (
                        <div className="text-[10px] font-normal text-neutral-500">
                          ~{t.kmEstimadosSalidas.toLocaleString()} km salidas
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-center font-extrabold text-[#0D0F12]">
                      {t.salidasTotales}
                    </td>
                    <td className="px-3 py-2.5 text-right whitespace-nowrap">
                      <div className="font-extrabold text-[#0D0F12]">
                        {t.litrosRealesRegistrados > 0
                          ? `${t.litrosRealesRegistrados} L reales`
                          : `~${t.litrosEstimadosSalidas} L est.`}
                      </div>
                      <div className="text-[10px] text-neutral-500">
                        {t.rendimientoRealKmL
                          ? `${t.rendimientoRealKmL} km/L real`
                          : `Base ${t.rendimientoBaseKmL} km/L`}
                      </div>
                    </td>
                    <td className="px-3 py-2.5 min-w-[130px]">
                      <div className="flex justify-between text-[10px] font-bold mb-1">
                        <span>{t.desgasteCauchosPct}%</span>
                        {t.cauchosAlertaCount > 0 && (
                          <span className="text-[#C00A14]">{t.cauchosAlertaCount} alerta</span>
                        )}
                      </div>
                      <div className="w-full h-2 rounded-full bg-neutral-200 overflow-hidden">
                        <div
                          className={`h-full rounded-full ${
                            t.desgasteCauchosPct >= 80
                              ? 'bg-[#C00A14]'
                              : t.desgasteCauchosPct >= 60
                              ? 'bg-amber-500'
                              : 'bg-emerald-600'
                          }`}
                          style={{ width: `${Math.min(100, t.desgasteCauchosPct)}%` }}
                        />
                      </div>
                    </td>
                    <td className="px-3 py-2.5 min-w-[130px]">
                      <div className="flex justify-between text-[10px] font-bold mb-1">
                        <span>{t.desgastePreventivoPct}%</span>
                        {t.enTallerCount > 0 && (
                          <span className="text-[#C00A14]">{t.enTallerCount} taller</span>
                        )}
                      </div>
                      <div className="w-full h-2 rounded-full bg-neutral-200 overflow-hidden">
                        <div
                          className={`h-full rounded-full ${
                            t.enTallerCount > 0 || t.desgastePreventivoPct >= 85
                              ? 'bg-[#C00A14]'
                              : t.desgastePreventivoPct >= 65
                              ? 'bg-amber-500'
                              : 'bg-emerald-600'
                          }`}
                          style={{ width: `${Math.min(100, t.desgastePreventivoPct)}%` }}
                        />
                      </div>
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      <span
                        className={`px-2 py-0.5 rounded-full border text-[10px] font-extrabold ${
                          t.saludOperativa === 'EN_TALLER'
                            ? 'bg-red-50 text-[#C00A14] border-red-200'
                            : t.saludOperativa === 'ATENCION'
                            ? 'bg-amber-50 text-amber-800 border-amber-200'
                            : t.saludOperativa === 'PREVENTIVO'
                            ? 'bg-sky-50 text-sky-800 border-sky-200'
                            : 'bg-emerald-50 text-emerald-800 border-emerald-200'
                        }`}
                      >
                        {t.saludOperativa.replace('_', ' ')}
                      </span>
                    </td>
                    {canEdit && (
                      <td className="px-3 py-2.5 text-right whitespace-nowrap space-x-1">
                        <button
                          type="button"
                          onClick={() => openNewFuelModal(t.placa)}
                          className="p-1.5 rounded-lg text-neutral-600 hover:text-[#C00A14] hover:bg-red-50 cursor-pointer"
                          title="Registrar carga de Gasoil/Gasolina"
                        >
                          <Fuel className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => openNewTireModal(t.placa)}
                          className="p-1.5 rounded-lg text-neutral-600 hover:text-[#0D0F12] hover:bg-neutral-100 cursor-pointer"
                          title="Registrar caucho"
                        >
                          <CircleDot className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => openNewPartModal(t.placa)}
                          className="p-1.5 rounded-lg text-neutral-600 hover:text-[#0D0F12] hover:bg-neutral-100 cursor-pointer"
                          title="Registrar repuesto / servicio"
                        >
                          <Wrench className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* VIEW 2: GASOIL / GASOLINA (INCLUYE SYNC AUTOMÁTICO APP CHOFERES)  */}
      {/* ================================================================= */}
      {innerView === 'COMBUSTIBLE' && (
        <div className="bg-white rounded-2xl border border-neutral-200 shadow-sm overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-[#0D0F12] text-white text-[11px] uppercase tracking-wider">
                <tr>
                  <th className="px-3 py-3">Fecha / Origen</th>
                  <th className="px-3 py-3">Placa / Chofer</th>
                  <th className="px-3 py-3">Trayecto</th>
                  <th className="px-3 py-3 text-right">Litros</th>
                  <th className="px-3 py-3 text-right">Odómetro / Km</th>
                  <th className="px-3 py-3 text-right">Rend.</th>
                  {isMaster && <th className="px-3 py-3 text-right">Borrar</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-200">
                {filteredFuel.map((f) => (
                  <tr key={f.id} className="hover:bg-neutral-50 transition">
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      <div className="font-bold text-[#0D0F12]">{f.fecha}</div>
                      <span
                        className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-extrabold mt-0.5 ${
                          f.origen === 'CHOFER_APP'
                            ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                            : 'bg-neutral-100 text-neutral-700 border border-neutral-200'
                        }`}
                      >
                        {f.origen === 'CHOFER_APP' ? (
                          <>
                            <Smartphone className="w-3 h-3" />
                            App Chofer · {f.momento || 'SALIDA'}
                          </>
                        ) : (
                          <>
                            <Monitor className="w-3 h-3" />
                            Supervisor
                          </>
                        )}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      <div className="font-extrabold text-[#0D0F12]">{f.placa}</div>
                      <div className="text-[11px] text-neutral-500">{f.chofer || '-'}</div>
                    </td>
                    <td className="px-3 py-2.5 max-w-[230px]">
                      <div className="font-semibold text-[#0D0F12] truncate" title={f.trayecto}>
                        {f.trayecto || 'Ruta General'}
                      </div>
                      <div className="text-[10px] text-neutral-500 truncate">
                        {f.estacion}
                        {f.notas ? ` · ${f.notas}` : ''}
                      </div>
                    </td>
                    <td className="px-3 py-2.5 text-right whitespace-nowrap">
                      <div className="font-extrabold text-[#C00A14]">
                        {Number(f.litros).toLocaleString()} L
                      </div>
                      <div className="text-[10px] font-bold text-neutral-500">
                        {f.tipo_combustible}
                      </div>
                    </td>
                    <td className="px-3 py-2.5 text-right whitespace-nowrap">
                      <div className="font-bold text-[#0D0F12]">
                        {f.km_odometro > 0 ? `${Number(f.km_odometro).toLocaleString()} km` : '—'}
                      </div>
                      {f.km_recorridos > 0 && (
                        <div className="text-[10px] text-emerald-700 font-bold">
                          +{Number(f.km_recorridos).toLocaleString()} km recorridos
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-right whitespace-nowrap font-extrabold text-[#0D0F12]">
                      {f.rendimiento_km_l ? `${f.rendimiento_km_l} km/L` : '—'}
                    </td>
                    {isMaster && (
                      <td className="px-3 py-2.5 text-right">
                        <button
                          type="button"
                          onClick={async () => {
                            if (!window.confirm('¿Eliminar este registro de combustible?')) return;
                            try {
                              await onDeleteFuelLog(f.id);
                              onNotify('Registro de combustible eliminado.');
                            } catch (err) {
                              onNotify(err instanceof Error ? err.message : 'Error', 'error');
                            }
                          }}
                          className="p-1.5 rounded-lg text-neutral-400 hover:text-[#C00A14] hover:bg-red-50 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
                {filteredFuel.length === 0 && (
                  <tr>
                    <td colSpan={8} className="px-4 py-12 text-center text-neutral-500">
                      <Fuel className="w-8 h-8 text-neutral-300 mx-auto mb-2" />
                      Aún no hay cargas de Gasoil o Gasolina registradas. Cuando un chofer inicie o
                      cierre su ruta en la App Móvil, o cuando registres una carga con{' '}
                      <b>+ Combustible</b>, aparecerá aquí automáticamente.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* VIEW 3: CAUCHOS (HOLOGRAMA VISUAL + FOTO IA + DETALLE)            */}
      {/* ================================================================= */}
      {innerView === 'CAUCHOS' && (() => {
        const activeHoloPlaca =
          selectedPlacas.length === 1
            ? selectedPlacas[0]
            : hologramPlaca && fleet.some((f) => f.placa === hologramPlaca)
            ? hologramPlaca
            : tireLogs[0]?.placa || fleet[0]?.placa || '';
        const activeHoloTruck = fleet.find((f) => f.placa === activeHoloPlaca);
        const activeHoloTires = tireLogs.filter((t) => t.placa === activeHoloPlaca);
        return (
        <div className="space-y-4">
          {/* Interactive Truck Hologram Header + Selector */}
          <div className="bg-white rounded-2xl border border-neutral-200 p-4 space-y-3 shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex items-center gap-2">
                <div className="w-9 h-9 rounded-xl bg-[#0D0F12] text-white flex items-center justify-center shrink-0">
                  <Truck className="w-4 h-4 text-[#E53935]" />
                </div>
                <div>
                  <h3 className="text-sm font-extrabold text-[#0D0F12]">
                    Mapa Holográfico de Cauchos por Posición (Sincronizado con App Choferes)
                  </h3>
                  <p className="text-[11px] text-neutral-500">
                    Las fotos tomadas desde el celular se ubican automáticamente en la llanta
                    exacta del camión con su porcentaje de vida útil estimado por IA.
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <label className="text-[11px] font-bold text-neutral-600">Unidad:</label>
                <select
                  value={activeHoloPlaca}
                  onChange={(e) => setHologramPlaca(e.target.value)}
                  className="px-3 py-1.5 rounded-xl border border-neutral-300 bg-white text-xs font-extrabold text-[#0D0F12]"
                >
                  {fleet.map((f) => {
                    const cnt = tireLogs.filter(
                      (t) => t.placa === f.placa && t.estado !== 'REEMPLAZADO'
                    ).length;
                    return (
                      <option key={f.placa} value={f.placa}>
                        {f.placa} · {f.vehiculo} {cnt > 0 ? `(${cnt}/7 cauchos)` : ''}
                      </option>
                    );
                  })}
                </select>
              </div>
            </div>

            <TruckTireHologram
              placa={activeHoloPlaca}
              vehiculo={activeHoloTruck?.vehiculo}
              truck={activeHoloTruck}
              kmActual={activeHoloTruck?.km_actual || 0}
              tires={activeHoloTires}
              selectedPosition={hologramPos}
              onSelectPosition={setHologramPos}
              onInspectPosition={
                canEdit
                  ? (pos, existing) => openNewTireModal(activeHoloPlaca, pos, existing)
                  : undefined
              }
            />
          </div>

          <div className="bg-white rounded-2xl border border-neutral-200 shadow-sm overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-[#0D0F12] text-white text-[11px] uppercase tracking-wider">
                <tr>
                  <th className="px-3 py-3">Foto / Placa / Posición</th>
                  <th className="px-3 py-3">Marca / Diagnóstico IA</th>
                  <th className="px-3 py-3">Instalación</th>
                  <th className="px-3 py-3">Vida / Desgaste</th>
                  <th className="px-3 py-3 text-right">Profundidad</th>
                  <th className="px-3 py-3">Estado</th>
                  {canEdit && <th className="px-3 py-3 text-right">Acciones</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-200">
                {filteredTires.map((t) => {
                  const truckKm = fleet.find((f) => f.placa === t.placa)?.km_actual || 0;
                  const refKm = Math.max(truckKm, t.km_actual_ref || 0);
                  const usedKm = Math.max(0, refKm - (t.km_instalacion || 0));
                  const wearPct =
                    t.vida_restante_pct !== null && t.vida_restante_pct !== undefined
                      ? Math.max(0, Math.min(100, 100 - Math.round(t.vida_restante_pct)))
                      : Math.min(
                          100,
                          Math.round((usedKm / Math.max(1, t.vida_util_km || 60000)) * 100)
                        );
                  return (
                    <tr
                      key={t.id}
                      onClick={() => {
                        setHologramPlaca(t.placa);
                        setHologramPos(t.posicion);
                      }}
                      className="hover:bg-neutral-50 transition cursor-pointer"
                    >
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <div className="flex items-center gap-2.5">
                          {t.foto_thumb ? (
                            <img
                              src={t.foto_thumb}
                              alt={t.posicion}
                              className="w-9 h-9 rounded-lg object-cover border border-neutral-300 shrink-0"
                            />
                          ) : (
                            <div className="w-9 h-9 rounded-lg bg-neutral-100 border border-neutral-200 flex items-center justify-center shrink-0 text-neutral-400">
                              <CircleDot className="w-4 h-4" />
                            </div>
                          )}
                          <div>
                            <div className="font-extrabold text-[#0D0F12] flex items-center gap-1">
                              {t.placa}
                              {t.origen === 'CHOFER_APP' && (
                                <span
                                  className="px-1.5 py-0.2 rounded bg-emerald-50 border border-emerald-200 text-emerald-800 text-[9px] font-extrabold inline-flex items-center gap-0.5"
                                  title="Subido desde App Choferes"
                                >
                                  <Smartphone className="w-2.5 h-2.5" /> App
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] text-neutral-500">
                              {t.posicion.replace(/_/g, ' ')}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="px-3 py-2.5 max-w-[260px]">
                        <div className="font-semibold text-[#0D0F12]">
                          {t.marca_medida || 'Estándar'}
                        </div>
                        {(t.diagnostico_ia || t.notas) && (
                          <div className="text-[10px] text-neutral-500 line-clamp-2">
                            {t.diagnostico_ia || t.notas}
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <div className="font-medium">{t.fecha_instalacion}</div>
                        <div className="text-[10px] text-neutral-500">
                          Km inst: {Number(t.km_instalacion).toLocaleString()}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 min-w-[150px]">
                        <div className="flex justify-between text-[10px] font-bold mb-1">
                          <span>{100 - wearPct}% vida útil</span>
                          <span className="text-neutral-500">{wearPct}% desgaste</span>
                        </div>
                        <div className="w-full h-2 rounded-full bg-neutral-200 overflow-hidden">
                          <div
                            className={`h-full rounded-full ${
                              wearPct >= 80
                                ? 'bg-[#C00A14]'
                                : wearPct >= 60
                                ? 'bg-amber-500'
                                : 'bg-emerald-600'
                            }`}
                            style={{ width: `${wearPct}%` }}
                          />
                        </div>
                      </td>
                      <td className="px-3 py-2.5 text-right whitespace-nowrap font-extrabold">
                        {t.profundidad_mm !== null ? `${t.profundidad_mm} mm` : '—'}
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <span
                          className={`px-2 py-0.5 rounded-full border text-[10px] font-extrabold ${
                            t.estado === 'CAMBIO_URGENTE'
                              ? 'bg-red-50 text-[#C00A14] border-red-200'
                              : t.estado === 'ATENCION'
                              ? 'bg-amber-50 text-amber-800 border-amber-200'
                              : t.estado === 'REEMPLAZADO'
                              ? 'bg-neutral-100 text-neutral-600 border-neutral-300'
                              : 'bg-emerald-50 text-emerald-800 border-emerald-200'
                          }`}
                        >
                          {t.estado.replace('_', ' ')}
                        </span>
                      </td>
                      {canEdit && (
                        <td
                          className="px-3 py-2.5 text-right whitespace-nowrap space-x-1"
                          onClick={(ev) => ev.stopPropagation()}
                        >
                          <button
                            type="button"
                            onClick={() => openNewTireModal(t.placa, t.posicion, t)}
                            className="p-1.5 rounded-lg text-neutral-500 hover:text-[#0D0F12] hover:bg-neutral-100 cursor-pointer"
                            title="Editar o analizar con Foto IA"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                          {isMaster && (
                            <button
                              type="button"
                              onClick={async () => {
                                if (!window.confirm('¿Eliminar este registro de caucho?')) return;
                                await onDeleteTireLog(t.id);
                                onNotify('Registro de caucho eliminado.');
                              }}
                              className="p-1.5 rounded-lg text-neutral-400 hover:text-[#C00A14] hover:bg-red-50 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </td>
                      )}
                    </tr>
                  );
                })}
                {filteredTires.length === 0 && (
                  <tr>
                    <td colSpan={7} className="px-4 py-10 text-center text-neutral-500">
                      <CircleDot className="w-8 h-8 text-neutral-300 mx-auto mb-2" />
                      Selecciona cualquier posición en el <b>Holograma del Camión</b> arriba o
                      presiona <b>+ Caucho</b> para subir una foto y analizar la vida útil con IA.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
        </div>
        );
      })()}

      {/* ================================================================= */}
      {/* VIEW 4: REPUESTOS Y TALLER                                        */}
      {/* ================================================================= */}
      {innerView === 'REPUESTOS' && (
        <div className="bg-white rounded-2xl border border-neutral-200 shadow-sm overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-[#0D0F12] text-white text-[11px] uppercase tracking-wider">
                <tr>
                  <th className="px-3 py-3">Placa / Categoría</th>
                  <th className="px-3 py-3">Repuesto / Servicio</th>
                  <th className="px-3 py-3">Fecha / Taller</th>
                  <th className="px-3 py-3 text-right">Próximo Cambio</th>
                  <th className="px-3 py-3 text-right">Costo $</th>
                  <th className="px-3 py-3">Estado</th>
                  {canEdit && <th className="px-3 py-3 text-right">Acciones</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-200">
                {filteredParts.map((p) => (
                  <tr key={p.id} className="hover:bg-neutral-50 transition">
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      <div className="font-extrabold text-[#0D0F12]">{p.placa}</div>
                      <div className="text-[10px] font-bold text-neutral-500">
                        {p.categoria.replace(/_/g, ' ')}
                      </div>
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-bold text-[#0D0F12]">{p.repuesto}</span>
                        {p.cambio_reciente && (
                          <span className="px-1.5 py-0.2 rounded-full bg-amber-100 border border-amber-300 text-amber-950 text-[9px] font-extrabold uppercase">
                            Cambio Reciente · Descarte
                          </span>
                        )}
                        {p.origen === 'CHOFER_APP' && (
                          <span className="px-1.5 py-0.2 rounded-full bg-sky-50 border border-sky-200 text-sky-800 text-[9px] font-bold">
                            App Chofer
                          </span>
                        )}
                      </div>
                      {p.observacion_cambio_reciente && (
                        <div className="text-[10px] font-bold text-amber-900 mt-0.5">
                          Descarte: {p.observacion_cambio_reciente}
                        </div>
                      )}
                      {p.notas && <div className="text-[10px] text-neutral-500">{p.notas}</div>}
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      <div>{p.fecha_cambio}</div>
                      <div className="text-[10px] text-neutral-500">
                        {p.proveedor_taller || 'Taller Codizulca'}
                      </div>
                    </td>
                    <td className="px-3 py-2.5 text-right whitespace-nowrap">
                      <div className="font-bold text-[#0D0F12]">
                        {(p.proximo_km ?? p.km_ultimo_cambio + p.intervalo_km).toLocaleString()} km
                      </div>
                      {p.proxima_fecha && (
                        <div className="text-[10px] text-neutral-500">{p.proxima_fecha}</div>
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-right whitespace-nowrap font-bold">
                      ${Number(p.costo_usd || 0).toFixed(2)}
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      <span
                        className={`px-2 py-0.5 rounded-full border text-[10px] font-extrabold ${
                          p.estado === 'EN_TALLER' || p.estado === 'VENCIDO'
                            ? 'bg-red-50 text-[#C00A14] border-red-200'
                            : p.estado === 'PROXIMO'
                            ? 'bg-amber-50 text-amber-800 border-amber-200'
                            : 'bg-emerald-50 text-emerald-800 border-emerald-200'
                        }`}
                      >
                        {p.estado.replace('_', ' ')}
                      </span>
                    </td>
                    {canEdit && (
                      <td className="px-3 py-2.5 text-right whitespace-nowrap space-x-1">
                        <button
                          type="button"
                          onClick={() =>
                            setPartModal({
                              id: p.id,
                              placa: p.placa,
                              categoria: p.categoria,
                              repuesto: p.repuesto,
                              fecha_cambio: p.fecha_cambio,
                              km_ultimo_cambio: String(p.km_ultimo_cambio),
                              intervalo_km: String(p.intervalo_km),
                              proxima_fecha: p.proxima_fecha || '',
                              costo_usd: String(p.costo_usd || 0),
                              proveedor_taller: p.proveedor_taller,
                              estado: p.estado,
                              notas: p.notas,
                            })
                          }
                          className="p-1.5 rounded-lg text-neutral-500 hover:text-[#0D0F12] hover:bg-neutral-100 cursor-pointer"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        {isMaster && (
                          <button
                            type="button"
                            onClick={async () => {
                              if (!window.confirm('¿Eliminar este registro de repuesto?')) return;
                              await onDeletePartLog(p.id);
                              onNotify('Registro de repuesto eliminado.');
                            }}
                            className="p-1.5 rounded-lg text-neutral-400 hover:text-[#C00A14] hover:bg-red-50 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </td>
                    )}
                  </tr>
                ))}
                {filteredParts.length === 0 && (
                  <tr>
                    <td colSpan={7} className="px-4 py-12 text-center text-neutral-500">
                      No hay repuestos ni registros de taller con este filtro.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* MODAL: REGISTRAR COMBUSTIBLE (GASOIL / GASOLINA)                  */}
      {/* ================================================================= */}
      {fuelModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-2xl w-full max-w-xl shadow-2xl my-6">
            <div className="px-5 py-4 bg-[#0D0F12] text-white rounded-t-2xl flex items-center justify-between">
              <h3 className="font-bold text-base flex items-center gap-2">
                <Fuel className="w-4 h-4 text-[#E53935]" />
                Registrar Carga de Combustible (Gasoil / Gasolina)
              </h3>
              <button
                type="button"
                onClick={() => setFuelModal(null)}
                className="text-neutral-400 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (!fuelModal.placa) return;
                setSaving(true);
                try {
                  await onAddFuelLog({
                    placa: fuelModal.placa,
                    chofer: fuelModal.chofer,
                    fecha: fuelModal.fecha,
                    tipo_combustible: fuelModal.tipo_combustible,
                    origen: 'SUPERVISOR',
                    momento: 'CARGA',
                    trayecto: fuelModal.trayecto,
                    litros: Number(fuelModal.litros) || 0,
                    km_odometro: Number(fuelModal.km_odometro) || 0,
                    km_recorridos: fuelModal.km_recorridos
                      ? Number(fuelModal.km_recorridos)
                      : undefined,
                    costo_usd: Number(fuelModal.costo_usd) || 0,
                    estacion: fuelModal.estacion,
                    notas: fuelModal.notas,
                  });
                  onNotify(
                    `Carga de ${fuelModal.litros} L (${fuelModal.tipo_combustible}) registrada para ${fuelModal.placa}.`
                  );
                  setFuelModal(null);
                } catch (err) {
                  onNotify(err instanceof Error ? err.message : 'Error guardando carga.', 'error');
                } finally {
                  setSaving(false);
                }
              }}
              className="p-5 space-y-3 text-xs"
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-neutral-600 mb-1">Unidad (Placa) *</label>
                  <select
                    required
                    value={fuelModal.placa}
                    onChange={(e) => {
                      const t = fleet.find((f) => f.placa === e.target.value);
                      const rawC = (t?.chofer || '').trim();
                      const cleanC =
                        rawC &&
                        !['POR ASIGNAR', 'SIN CHOFER', 'SIN ASIGNAR', '-'].includes(
                          rawC.toUpperCase()
                        )
                          ? rawC
                          : fuelModal.chofer;
                      setFuelModal({
                        ...fuelModal,
                        placa: e.target.value,
                        chofer: cleanC,
                        tipo_combustible: detectFuelType(t),
                        km_odometro: t?.km_actual ? String(t.km_actual) : fuelModal.km_odometro,
                      });
                    }}
                    className="w-full px-3 py-2 rounded-xl border border-neutral-300 bg-white font-bold"
                  >
                    {fleet.map((f) => (
                      <option key={f.placa} value={f.placa}>
                        {f.placa} · {f.vehiculo} ({f.clasificacion})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-bold text-neutral-600 mb-1">
                    Chofer Disponible (Búsqueda Inteligente)
                  </label>
                  <DriverPicker
                    drivers={drivers}
                    selectedDriverName={fuelModal.chofer || 'SIN CHOFER'}
                    assignedDriversInSim={new Map()}
                    currentRouteId="FUEL-MODAL"
                    truckHabitualDriver={
                      fleet.find((f) => f.placa === fuelModal.placa)?.chofer
                    }
                    defaultOnlyAvailable
                    onSelect={(sel) =>
                      setFuelModal({
                        ...fuelModal,
                        chofer: sel.nombre === 'SIN CHOFER' ? '' : sel.nombre,
                      })
                    }
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block font-bold text-neutral-600 mb-1">Fecha *</label>
                  <input
                    type="date"
                    required
                    value={fuelModal.fecha}
                    onChange={(e) => setFuelModal({ ...fuelModal, fecha: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl border border-neutral-300"
                  />
                </div>
                <div>
                  <label className="block font-bold text-neutral-600 mb-1">Combustible *</label>
                  <select
                    value={fuelModal.tipo_combustible}
                    onChange={(e) =>
                      setFuelModal({
                        ...fuelModal,
                        tipo_combustible: e.target.value as 'GASOIL' | 'GASOLINA',
                      })
                    }
                    className="w-full px-3 py-2 rounded-xl border border-neutral-300 bg-white font-bold"
                  >
                    <option value="GASOIL">GASOIL</option>
                    <option value="GASOLINA">GASOLINA</option>
                  </select>
                </div>
                <div>
                  <label className="block font-bold text-neutral-600 mb-1">Litros *</label>
                  <input
                    type="number"
                    required
                    min={0.5}
                    step="0.5"
                    value={fuelModal.litros}
                    onChange={(e) => setFuelModal({ ...fuelModal, litros: e.target.value })}
                    placeholder="Ej. 180"
                    className="w-full px-3 py-2 rounded-xl border border-neutral-300 font-extrabold"
                  />
                </div>
              </div>

              <div className="p-3 rounded-xl bg-neutral-50 border border-neutral-200">
                <CorridorCityPicker
                  compact
                  label="Trayecto (Occidente · Centro · Capital o texto libre)"
                  value={fuelModal.trayecto}
                  onChange={(formatted, meta) =>
                    setFuelModal({
                      ...fuelModal,
                      trayecto: formatted,
                      km_recorridos:
                        !fuelModal.km_recorridos && meta && meta.approxKm > 0
                          ? String(meta.approxKm)
                          : fuelModal.km_recorridos,
                    })
                  }
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-neutral-600 mb-1">Odómetro (km)</label>
                  <input
                    type="number"
                    min={0}
                    value={fuelModal.km_odometro}
                    onChange={(e) => setFuelModal({ ...fuelModal, km_odometro: e.target.value })}
                    placeholder="Ej. 125580"
                    className="w-full px-3 py-2 rounded-xl border border-neutral-300"
                  />
                </div>
                <div>
                  <label className="block font-bold text-neutral-600 mb-1">Km viaje (opc.)</label>
                  <input
                    type="number"
                    min={0}
                    value={fuelModal.km_recorridos}
                    onChange={(e) => setFuelModal({ ...fuelModal, km_recorridos: e.target.value })}
                    placeholder="Auto por odómetro"
                    className="w-full px-3 py-2 rounded-xl border border-neutral-300"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-neutral-600 mb-1">Estación</label>
                  <input
                    type="text"
                    value={fuelModal.estacion}
                    onChange={(e) => setFuelModal({ ...fuelModal, estacion: e.target.value })}
                    placeholder="Ej. E/S Zona Industrial"
                    className="w-full px-3 py-2 rounded-xl border border-neutral-300"
                  />
                </div>
                <div>
                  <label className="block font-bold text-neutral-600 mb-1">Notas</label>
                  <input
                    type="text"
                    value={fuelModal.notas}
                    onChange={(e) => setFuelModal({ ...fuelModal, notas: e.target.value })}
                    placeholder="Ej. Full tanque ida y vuelta"
                    className="w-full px-3 py-2 rounded-xl border border-neutral-300"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setFuelModal(null)}
                  className="px-4 py-2 rounded-xl border border-neutral-300 font-bold text-neutral-700 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-5 py-2 rounded-xl bg-[#C00A14] hover:bg-[#9B070F] text-white font-extrabold cursor-pointer disabled:opacity-60"
                >
                  {saving ? 'Guardando...' : 'Guardar Carga'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* MODAL: REGISTRAR / EDITAR CAUCHO + ANÁLISIS DE FOTO CON IA        */}
      {/* ================================================================= */}
      {tireModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-2xl w-full max-w-xl shadow-2xl overflow-hidden my-6">
            <div className="px-5 py-4 bg-[#0D0F12] text-white flex items-center justify-between">
              <h3 className="font-bold text-base flex items-center gap-2">
                <Camera className="w-4 h-4 text-[#E53935]" />
                {tireModal.id
                  ? 'Inspección / Edición de Caucho (Foto IA)'
                  : 'Registrar Caucho con Análisis IA'}
              </h3>
              <button
                type="button"
                onClick={() => setTireModal(null)}
                className="text-neutral-400 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setSaving(true);
                try {
                  await onUpsertTireLog({
                    id: tireModal.id,
                    placa: tireModal.placa,
                    posicion: tireModal.posicion,
                    marca_medida: tireModal.marca_medida,
                    fecha_instalacion: tireModal.fecha_instalacion,
                    km_instalacion: Number(tireModal.km_instalacion) || 0,
                    vida_util_km: Number(tireModal.vida_util_km) || 60000,
                    km_actual_ref: Number(tireModal.km_actual_ref) || 0,
                    profundidad_mm: tireModal.profundidad_mm
                      ? Number(tireModal.profundidad_mm)
                      : null,
                    vida_restante_pct: tireModal.vida_restante_pct
                      ? Number(tireModal.vida_restante_pct)
                      : null,
                    patron_desgaste: tireModal.patron_desgaste,
                    riesgo_foranea: tireModal.riesgo_foranea,
                    diagnostico_ia: tireModal.diagnostico_ia,
                    foto_thumb: tireModal.foto_thumb,
                    origen: 'SUPERVISOR',
                    estado: tireModal.estado,
                    notas: tireModal.notas,
                  });
                  setHologramPlaca(tireModal.placa);
                  setHologramPos(tireModal.posicion);
                  onNotify(
                    `Caucho (${tireModal.posicion.replace(/_/g, ' ')}) guardado en el holograma de ${tireModal.placa}.`
                  );
                  setTireModal(null);
                } catch (err) {
                  onNotify(err instanceof Error ? err.message : 'Error guardando caucho.', 'error');
                } finally {
                  setSaving(false);
                }
              }}
              className="p-5 space-y-3 text-xs max-h-[82vh] overflow-y-auto"
            >
              {/* AI Vision Tire Photo Upload Card */}
              <div className="rounded-2xl bg-[#0D0F12] text-white p-3.5 space-y-2.5 border border-neutral-800">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-extrabold text-xs flex items-center gap-1.5 text-amber-300">
                    <Sparkles className="w-4 h-4 text-[#E53935]" />
                    Análisis de Desgaste por Foto con IA (Gemini Vision)
                  </div>
                  <label className="px-3 py-1.5 rounded-xl bg-[#C00A14] hover:bg-[#9B070F] text-white text-[11px] font-extrabold inline-flex items-center gap-1.5 cursor-pointer">
                    <Camera className="w-3.5 h-3.5" />
                    {analyzingTirePhoto
                      ? 'Analizando foto...'
                      : tireModal.foto_thumb
                      ? 'Cambiar Foto'
                      : 'Tomar / Subir Foto'}
                    <input
                      type="file"
                      accept="image/*"
                      capture="environment"
                      disabled={analyzingTirePhoto}
                      className="hidden"
                      onChange={(ev) => {
                        const f = ev.target.files?.[0];
                        if (f) void handleAnalyzeTirePhoto(f);
                        ev.target.value = '';
                      }}
                    />
                  </label>
                </div>

                {!getSavedGeminiKey() && (
                  <div className="flex items-center gap-2">
                    <input
                      type="password"
                      value={inlineGeminiKey}
                      onChange={(e) => setInlineGeminiKey(e.target.value)}
                      placeholder="API Key Gemini opcional (si aún no la guardaste en Reglas)"
                      className="flex-1 px-2.5 py-1.5 rounded-lg bg-white/10 border border-white/20 text-[11px] text-white placeholder:text-neutral-400 focus:outline-none focus:border-[#E53935]"
                    />
                  </div>
                )}

                <div className="flex items-start gap-3">
                  {tireModal.foto_thumb && (
                    <img
                      src={tireModal.foto_thumb}
                      alt="Vista previa caucho"
                      className="w-16 h-16 rounded-xl object-cover border border-white/20 shrink-0"
                    />
                  )}
                  <div className="text-[11px] text-neutral-300 leading-relaxed flex-1">
                    {analyzingTirePhoto ? (
                      <span className="text-amber-300 font-bold">
                        Inspeccionando profundidad de surcos, indicadores de desgaste y flanco con
                        IA...
                      </span>
                    ) : tireAiBanner ? (
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 font-extrabold">
                            Vida útil: {tireAiBanner.vida_util_restante_pct}%
                          </span>
                          <span className="px-2 py-0.5 rounded-full bg-white/10 text-white font-bold">
                            ~{tireAiBanner.profundidad_estimada_mm} mm
                          </span>
                          <span className="px-2 py-0.5 rounded-full bg-[#C00A14]/40 text-red-100 font-bold">
                            {tireAiBanner.riesgo_foranea.replace(/_/g, ' ')}
                          </span>
                        </div>
                        <div className="text-neutral-200">{tireAiBanner.diagnostico_tecnico}</div>
                        <div className="text-amber-300 font-bold">
                          → {tireAiBanner.recomendacion_accion}
                        </div>
                      </div>
                    ) : (
                      <span>
                        Toma una foto cercana de la banda de rodamiento del caucho. La IA estimará{' '}
                        <b>% de vida útil restante</b>, <b>mm de banda</b> y la ubicará en la
                        posición exacta del holograma.
                      </span>
                    )}
                  </div>
                </div>

                {tireAiError && (
                  <div className="rounded-lg bg-amber-500/15 border border-amber-400/40 px-2.5 py-1.5 text-[11px] text-amber-200 font-semibold">
                    {tireAiError}
                  </div>
                )}
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-neutral-600 mb-1">Unidad (Placa) *</label>
                  <select
                    required
                    value={tireModal.placa}
                    onChange={(e) => setTireModal({ ...tireModal, placa: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl border border-neutral-300 bg-white font-bold"
                  >
                    {fleet.map((f) => (
                      <option key={f.placa} value={f.placa}>
                        {f.placa} · {f.vehiculo}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-bold text-neutral-600 mb-1">Posición *</label>
                  <select
                    value={tireModal.posicion}
                    onChange={(e) =>
                      setTireModal({ ...tireModal, posicion: e.target.value as TirePosition })
                    }
                    className="w-full px-3 py-2 rounded-xl border border-neutral-300 bg-white font-bold"
                  >
                    {TIRE_POSITIONS.map((p) => (
                      <option key={p.value} value={p.value}>
                        {p.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-neutral-600 mb-1">Marca / Medida</label>
                  <input
                    type="text"
                    value={tireModal.marca_medida}
                    onChange={(e) => setTireModal({ ...tireModal, marca_medida: e.target.value })}
                    placeholder="Ej. Pirelli 7.50 R16"
                    className="w-full px-3 py-2 rounded-xl border border-neutral-300"
                  />
                </div>
                <div>
                  <label className="block font-bold text-neutral-600 mb-1">
                    Fecha Instalación / Inspección
                  </label>
                  <input
                    type="date"
                    value={tireModal.fecha_instalacion}
                    onChange={(e) =>
                      setTireModal({ ...tireModal, fecha_instalacion: e.target.value })
                    }
                    className="w-full px-3 py-2 rounded-xl border border-neutral-300"
                  />
                </div>
              </div>

              <div className="grid grid-cols-4 gap-2.5">
                <div>
                  <label className="block font-bold text-neutral-600 mb-1">Km Inst.</label>
                  <input
                    type="number"
                    min={0}
                    value={tireModal.km_instalacion}
                    onChange={(e) => setTireModal({ ...tireModal, km_instalacion: e.target.value })}
                    className="w-full px-2.5 py-2 rounded-xl border border-neutral-300"
                  />
                </div>
                <div>
                  <label className="block font-bold text-neutral-600 mb-1">Vida (km)</label>
                  <input
                    type="number"
                    min={1000}
                    value={tireModal.vida_util_km}
                    onChange={(e) => setTireModal({ ...tireModal, vida_util_km: e.target.value })}
                    className="w-full px-2.5 py-2 rounded-xl border border-neutral-300"
                  />
                </div>
                <div>
                  <label className="block font-bold text-neutral-600 mb-1">Banda (mm)</label>
                  <input
                    type="number"
                    min={0}
                    step="0.5"
                    value={tireModal.profundidad_mm}
                    onChange={(e) => setTireModal({ ...tireModal, profundidad_mm: e.target.value })}
                    placeholder="Ej. 8.5"
                    className="w-full px-2.5 py-2 rounded-xl border border-neutral-300 font-bold"
                  />
                </div>
                <div>
                  <label className="block font-bold text-neutral-600 mb-1">Vida (%)</label>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={tireModal.vida_restante_pct}
                    onChange={(e) =>
                      setTireModal({ ...tireModal, vida_restante_pct: e.target.value })
                    }
                    placeholder="IA auto"
                    className="w-full px-2.5 py-2 rounded-xl border border-neutral-300 font-extrabold text-[#C00A14]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-neutral-600 mb-1">Estado</label>
                  <select
                    value={tireModal.estado}
                    onChange={(e) =>
                      setTireModal({ ...tireModal, estado: e.target.value as TireStatus })
                    }
                    className="w-full px-3 py-2 rounded-xl border border-neutral-300 bg-white font-bold"
                  >
                    <option value="OPTIMO">ÓPTIMO</option>
                    <option value="ATENCION">ATENCIÓN</option>
                    <option value="CAMBIO_URGENTE">CAMBIO URGENTE</option>
                    <option value="REEMPLAZADO">REEMPLAZADO</option>
                  </select>
                </div>
                <div>
                  <label className="block font-bold text-neutral-600 mb-1">Notas</label>
                  <input
                    type="text"
                    value={tireModal.notas}
                    onChange={(e) => setTireModal({ ...tireModal, notas: e.target.value })}
                    placeholder="Ej. Rotación realizada"
                    className="w-full px-3 py-2 rounded-xl border border-neutral-300"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setTireModal(null)}
                  className="px-4 py-2 rounded-xl border border-neutral-300 font-bold text-neutral-700 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={saving || analyzingTirePhoto}
                  className="px-5 py-2 rounded-xl bg-[#C00A14] hover:bg-[#9B070F] text-white font-extrabold cursor-pointer disabled:opacity-60"
                >
                  {saving ? 'Guardando...' : 'Guardar en Holograma'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* MODAL: REGISTRAR / EDITAR REPUESTO O SERVICIO                     */}
      {/* ================================================================= */}
      {partModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-2xl w-full max-w-lg shadow-2xl overflow-hidden my-6">
            <div className="px-5 py-4 bg-[#0D0F12] text-white flex items-center justify-between">
              <h3 className="font-bold text-base flex items-center gap-2">
                <Wrench className="w-4 h-4 text-[#E53935]" />
                {partModal.id ? 'Editar Repuesto / Servicio' : 'Registrar Repuesto / Mantenimiento'}
              </h3>
              <button
                type="button"
                onClick={() => setPartModal(null)}
                className="text-neutral-400 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (!partModal.repuesto.trim()) return;
                setSaving(true);
                try {
                  await onUpsertPartLog({
                    id: partModal.id,
                    placa: partModal.placa,
                    categoria: partModal.categoria,
                    repuesto: partModal.repuesto,
                    fecha_cambio: partModal.fecha_cambio,
                    km_ultimo_cambio: Number(partModal.km_ultimo_cambio) || 0,
                    intervalo_km: Number(partModal.intervalo_km) || 10000,
                    proxima_fecha: partModal.proxima_fecha || null,
                    costo_usd: Number(partModal.costo_usd) || 0,
                    proveedor_taller: partModal.proveedor_taller,
                    estado: partModal.estado,
                    notas: partModal.notas,
                  });
                  onNotify(`Repuesto/servicio guardado para ${partModal.placa}.`);
                  setPartModal(null);
                } catch (err) {
                  onNotify(
                    err instanceof Error ? err.message : 'Error guardando repuesto.',
                    'error'
                  );
                } finally {
                  setSaving(false);
                }
              }}
              className="p-5 space-y-3 text-xs"
            >
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-neutral-600 mb-1">Unidad (Placa) *</label>
                  <select
                    required
                    value={partModal.placa}
                    onChange={(e) => setPartModal({ ...partModal, placa: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl border border-neutral-300 bg-white font-bold"
                  >
                    {fleet.map((f) => (
                      <option key={f.placa} value={f.placa}>
                        {f.placa} · {f.vehiculo}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-bold text-neutral-600 mb-1">Categoría *</label>
                  <select
                    value={partModal.categoria}
                    onChange={(e) =>
                      setPartModal({ ...partModal, categoria: e.target.value as PartCategory })
                    }
                    className="w-full px-3 py-2 rounded-xl border border-neutral-300 bg-white font-bold"
                  >
                    {PART_CATEGORIES.map((c) => (
                      <option key={c.value} value={c.value}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block font-bold text-neutral-600 mb-1">
                  Descripción del Repuesto o Servicio *
                </label>
                <input
                  type="text"
                  required
                  value={partModal.repuesto}
                  onChange={(e) => setPartModal({ ...partModal, repuesto: e.target.value })}
                  placeholder="Ej. Cambio de aceite 15W40 + filtro de gasoil / Bandas de freno"
                  className="w-full px-3 py-2 rounded-xl border border-neutral-300 font-semibold"
                />
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block font-bold text-neutral-600 mb-1">Fecha Servicio</label>
                  <input
                    type="date"
                    value={partModal.fecha_cambio}
                    onChange={(e) => setPartModal({ ...partModal, fecha_cambio: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl border border-neutral-300"
                  />
                </div>
                <div>
                  <label className="block font-bold text-neutral-600 mb-1">Km Cambio</label>
                  <input
                    type="number"
                    min={0}
                    value={partModal.km_ultimo_cambio}
                    onChange={(e) =>
                      setPartModal({ ...partModal, km_ultimo_cambio: e.target.value })
                    }
                    className="w-full px-3 py-2 rounded-xl border border-neutral-300"
                  />
                </div>
                <div>
                  <label className="block font-bold text-neutral-600 mb-1">Intervalo (km)</label>
                  <input
                    type="number"
                    min={0}
                    value={partModal.intervalo_km}
                    onChange={(e) => setPartModal({ ...partModal, intervalo_km: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl border border-neutral-300"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block font-bold text-neutral-600 mb-1">Costo USD</label>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    value={partModal.costo_usd}
                    onChange={(e) => setPartModal({ ...partModal, costo_usd: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl border border-neutral-300"
                  />
                </div>
                <div>
                  <label className="block font-bold text-neutral-600 mb-1">Taller / Prov.</label>
                  <input
                    type="text"
                    value={partModal.proveedor_taller}
                    onChange={(e) =>
                      setPartModal({ ...partModal, proveedor_taller: e.target.value })
                    }
                    className="w-full px-3 py-2 rounded-xl border border-neutral-300"
                  />
                </div>
                <div>
                  <label className="block font-bold text-neutral-600 mb-1">Estado</label>
                  <select
                    value={partModal.estado}
                    onChange={(e) =>
                      setPartModal({ ...partModal, estado: e.target.value as PartStatus })
                    }
                    className="w-full px-3 py-2 rounded-xl border border-neutral-300 bg-white font-bold"
                  >
                    <option value="VIGENTE">VIGENTE</option>
                    <option value="PROXIMO">PRÓXIMO</option>
                    <option value="VENCIDO">VENCIDO</option>
                    <option value="EN_TALLER">EN TALLER</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block font-bold text-neutral-600 mb-1">Notas</label>
                <input
                  type="text"
                  value={partModal.notas}
                  onChange={(e) => setPartModal({ ...partModal, notas: e.target.value })}
                  placeholder="Observaciones técnicas"
                  className="w-full px-3 py-2 rounded-xl border border-neutral-300"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setPartModal(null)}
                  className="px-4 py-2 rounded-xl border border-neutral-300 font-bold text-neutral-700 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-5 py-2 rounded-xl bg-[#C00A14] hover:bg-[#9B070F] text-white font-extrabold cursor-pointer disabled:opacity-60"
                >
                  {saving ? 'Guardando...' : 'Guardar Repuesto'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
