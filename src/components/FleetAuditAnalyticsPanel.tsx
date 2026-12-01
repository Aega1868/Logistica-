import React, { useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  GitCompare,
  ShieldAlert,
  Fuel,
  Wrench,
  Search,
  X,
  FileSpreadsheet,
  Smartphone,
  AlertTriangle,
  CheckCircle2,
  Gauge,
  Calendar,
  SlidersHorizontal,
  Users,
} from 'lucide-react';
import type {
  EnrCamion,
  EnrChofer,
  EnrFlotaCaucho,
  EnrFlotaGasoil,
  EnrFlotaRepuesto,
  EnrRutaDb,
} from '../types';
import {
  buildDriverCorridorComparison,
  buildPredictivePreventiveAnalytics,
  type PreventiveBreakdownAlert,
} from '../lib/fleetTelemetryEngine';
import {
  REGION_LABELS,
  VENEZUELA_CITIES,
  type VenezuelaRegion,
} from '../data/venezuelaCities';
import {
  ActiveFilterChips,
  MultiSelectDropdown,
  type FilterChipItem,
} from './MultiSelectDropdown';

interface FleetAuditAnalyticsPanelProps {
  fleet: EnrCamion[];
  drivers: EnrChofer[];
  historyRoutes: EnrRutaDb[];
  fuelLogs: EnrFlotaGasoil[];
  tireLogs: EnrFlotaCaucho[];
  partLogs: EnrFlotaRepuesto[];
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}

const RISK_STYLE: Record<
  PreventiveBreakdownAlert['riesgo'],
  { label: string; cls: string; bar: string }
> = {
  CRITICO_NO_FORANEA: {
    label: 'CRÍTICO · NO FORÁNEA',
    cls: 'bg-red-50 text-[#C00A14] border-red-300',
    bar: 'bg-[#C00A14]',
  },
  PROGRAMAR_SEMANA: {
    label: 'PROGRAMAR ESTA SEMANA',
    cls: 'bg-amber-50 text-amber-900 border-amber-300',
    bar: 'bg-amber-500',
  },
  PREVENTIVO: {
    label: 'PREVENTIVO',
    cls: 'bg-sky-50 text-sky-900 border-sky-200',
    bar: 'bg-sky-500',
  },
  OPTIMO: {
    label: 'ÓPTIMO',
    cls: 'bg-emerald-50 text-emerald-800 border-emerald-200',
    bar: 'bg-emerald-600',
  },
};

const VERDICT_BADGE = {
  DISCREPANCIA: 'bg-red-50 text-[#C00A14] border-red-300',
  REVISAR: 'bg-amber-50 text-amber-900 border-amber-300',
  NORMAL: 'bg-neutral-100 text-neutral-700 border-neutral-300',
  EFICIENTE: 'bg-emerald-50 text-emerald-800 border-emerald-200',
};

function norm(s: string): string {
  return String(s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .trim();
}

function daysAgoIso(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() - days);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export const FleetAuditAnalyticsPanel: React.FC<FleetAuditAnalyticsPanelProps> = ({
  fleet,
  drivers,
  historyRoutes,
  fuelLogs,
  tireLogs,
  partLogs,
  onNotify,
}) => {
  const [section, setSection] = useState<'COMPARATIVA' | 'PREVENTIVO'>('COMPARATIVA');

  // Rich Selection Menu state for Comparativa de Choferes
  const [compSearch, setCompSearch] = useState('');
  const [selectedRegion, setSelectedRegion] = useState<'ALL' | VenezuelaRegion>('ALL');
  const [selectedCityOrCorridor, setSelectedCityOrCorridor] = useState<string>('ALL');
  const [selectedDrivers, setSelectedDrivers] = useState<string[]>([]);
  const [selectedPlacas, setSelectedPlacas] = useState<string[]>([]);
  const [selectedVerdicts, setSelectedVerdicts] = useState<string[]>([]);
  const [dateFrom, setDateFrom] = useState<string>('');
  const [dateTo, setDateTo] = useState<string>('');

  // Head-to-Head 1 vs 1 Driver Comparator Menu
  const [compareDriverA, setCompareDriverA] = useState<string>('');
  const [compareDriverB, setCompareDriverB] = useState<string>('');
  const [compareCity, setCompareCity] = useState<string>('');

  // Preventive filters
  const [prevSearch, setPrevSearch] = useState('');
  const [selectedRisks, setSelectedRisks] = useState<string[]>([]);
  const [selectedCats, setSelectedCats] = useState<string[]>([]);

  // Filter fuel logs by date/driver/placa/region before grouping so corridor averages reflect selected window cleanly
  const dateFilteredFuelLogs = useMemo(() => {
    return fuelLogs.filter((f) => {
      if (dateFrom && f.fecha < dateFrom) return false;
      if (dateTo && f.fecha > dateTo) return false;
      if (selectedPlacas.length > 0 && !selectedPlacas.includes(f.placa)) return false;
      return true;
    });
  }, [fuelLogs, dateFrom, dateTo, selectedPlacas]);

  const corridorGroups = useMemo(
    () => buildDriverCorridorComparison(dateFilteredFuelLogs, fleet),
    [dateFilteredFuelLogs, fleet]
  );

  const preventiveAlerts = useMemo(
    () => buildPredictivePreventiveAnalytics(fleet, historyRoutes, fuelLogs, tireLogs, partLogs),
    [fleet, historyRoutes, fuelLogs, tireLogs, partLogs]
  );

  // Build unified driver menu options (77 real Codizulca drivers + any driver in fuel logs)
  const driverMenuOptions = useMemo(() => {
    const tripCountByName = new Map<string, number>();
    fuelLogs.forEach((f) => {
      const n = norm(f.chofer);
      if (n) tripCountByName.set(n, (tripCountByName.get(n) || 0) + 1);
    });
    const seen = new Set<string>();
    const list: { value: string; label: string; count?: number }[] = [];
    drivers.forEach((d) => {
      const upper = d.nombre.trim().toUpperCase();
      if (!upper || seen.has(upper)) return;
      seen.add(upper);
      const cnt = tripCountByName.get(norm(upper)) || 0;
      list.push({ value: upper, label: `${d.codigo} · ${upper}`, count: cnt > 0 ? cnt : undefined });
    });
    fuelLogs.forEach((f) => {
      const upper = (f.chofer || '').trim().toUpperCase();
      if (!upper || seen.has(upper)) return;
      seen.add(upper);
      list.push({ value: upper, label: upper, count: tripCountByName.get(norm(upper)) });
    });
    return list.sort((a, b) => (b.count || 0) - (a.count || 0) || a.label.localeCompare(b.label));
  }, [drivers, fuelLogs]);

  const placaMenuOptions = useMemo(
    () =>
      fleet.map((f) => ({
        value: f.placa,
        label: `${f.placa} · ${f.vehiculo}`,
        count: fuelLogs.filter((l) => l.placa === f.placa).length || undefined,
      })),
    [fleet, fuelLogs]
  );

  const cityRegionFilterNames = useMemo(() => {
    if (selectedRegion === 'ALL') return null;
    return VENEZUELA_CITIES.filter((c) => c.region === selectedRegion).map((c) => norm(c.name));
  }, [selectedRegion]);

  const auditKpis = useMemo(() => {
    const discrepancias = corridorGroups.reduce(
      (s, g) => s + g.trips.filter((t) => t.verdict === 'DISCREPANCIA').length,
      0
    );
    const revisar = corridorGroups.reduce(
      (s, g) => s + g.trips.filter((t) => t.verdict === 'REVISAR').length,
      0
    );
    const criticosPrev = preventiveAlerts.filter((a) => a.riesgo === 'CRITICO_NO_FORANEA').length;
    const programarSem = preventiveAlerts.filter((a) => a.riesgo === 'PROGRAMAR_SEMANA').length;
    const comparables = corridorGroups.filter((g) => g.uniqueDriversCount >= 2).length;
    return {
      corridors: corridorGroups.length,
      comparables,
      discrepancias,
      revisar,
      criticosPrev,
      programarSem,
    };
  }, [corridorGroups, preventiveAlerts]);

  const visibleCorridors = useMemo(() => {
    const q = norm(compSearch);
    return corridorGroups
      .map((g) => {
        // Filter trips inside corridor by selected drivers & verdicts
        const filteredTrips = g.trips.filter((t) => {
          if (selectedDrivers.length > 0 && !selectedDrivers.includes(t.chofer)) return false;
          if (selectedVerdicts.length > 0 && !selectedVerdicts.includes(t.verdict)) return false;
          return true;
        });
        const filteredByDriver = g.byDriver.filter((d) =>
          selectedDrivers.length > 0 ? selectedDrivers.includes(d.chofer) : true
        );
        return { ...g, trips: filteredTrips, byDriver: filteredByDriver };
      })
      .filter((g) => {
        if (g.trips.length === 0) return false;
        if (cityRegionFilterNames) {
          const tn = norm(g.trayecto);
          if (!cityRegionFilterNames.some((cn) => tn.includes(cn))) return false;
        }
        if (selectedCityOrCorridor !== 'ALL') {
          const target = norm(selectedCityOrCorridor);
          if (!norm(g.trayecto).includes(target) && g.corridorKey !== selectedCityOrCorridor) {
            return false;
          }
        }
        if (!q) return true;
        return (
          norm(g.trayecto).includes(q) ||
          g.trips.some(
            (t) =>
              norm(t.chofer).includes(q) ||
              norm(t.placa).includes(q) ||
              norm(t.vehiculo).includes(q)
          )
        );
      });
  }, [
    corridorGroups,
    compSearch,
    cityRegionFilterNames,
    selectedCityOrCorridor,
    selectedDrivers,
    selectedVerdicts,
  ]);

  const compFilterChips = useMemo<FilterChipItem[]>(() => {
    const chips: FilterChipItem[] = [];
    if (compSearch.trim()) {
      chips.push({
        key: 'cq',
        group: 'Buscar',
        label: compSearch.trim(),
        onRemove: () => setCompSearch(''),
      });
    }
    if (selectedRegion !== 'ALL') {
      chips.push({
        key: 'creg',
        group: 'Región',
        label: selectedRegion,
        onRemove: () => setSelectedRegion('ALL'),
      });
    }
    if (selectedCityOrCorridor !== 'ALL') {
      chips.push({
        key: 'ccit',
        group: 'Ciudad/Trayecto',
        label: selectedCityOrCorridor,
        onRemove: () => setSelectedCityOrCorridor('ALL'),
      });
    }
    selectedDrivers.forEach((d) =>
      chips.push({
        key: `cdrv-${d}`,
        group: 'Chofer',
        label: d,
        onRemove: () => setSelectedDrivers((p) => p.filter((x) => x !== d)),
      })
    );
    selectedPlacas.forEach((pl) =>
      chips.push({
        key: `cpl-${pl}`,
        group: 'Unidad',
        label: pl,
        onRemove: () => setSelectedPlacas((p) => p.filter((x) => x !== pl)),
      })
    );
    selectedVerdicts.forEach((v) =>
      chips.push({
        key: `cv-${v}`,
        group: 'Dictamen',
        label: v,
        onRemove: () => setSelectedVerdicts((p) => p.filter((x) => x !== v)),
      })
    );
    if (dateFrom || dateTo) {
      chips.push({
        key: 'cdates',
        group: 'Fechas',
        label: `${dateFrom || '...'} → ${dateTo || '...'}`,
        onRemove: () => {
          setDateFrom('');
          setDateTo('');
        },
      });
    }
    return chips;
  }, [
    compSearch,
    selectedRegion,
    selectedCityOrCorridor,
    selectedDrivers,
    selectedPlacas,
    selectedVerdicts,
    dateFrom,
    dateTo,
  ]);

  // Head-to-head 1 vs 1 comparison calculation
  const headToHead = useMemo(() => {
    if (!compareDriverA && !compareDriverB) return null;
    const cityNorm = norm(compareCity);
    const matchCity = (trayecto: string) => !cityNorm || norm(trayecto).includes(cityNorm);
    const calcStats = (drvName: string) => {
      if (!drvName) return null;
      const dn = norm(drvName);
      const logs = dateFilteredFuelLogs.filter(
        (l) => Number(l.litros || 0) > 0 && norm(l.chofer) === dn && matchCity(l.trayecto)
      );
      if (logs.length === 0) {
        return { chofer: drvName, trips: 0, avgLiters: 0, avgKml: null as number | null, totalUsd: 0 };
      }
      const avgLiters = +(
        logs.reduce((s, x) => s + Number(x.litros || 0), 0) / logs.length
      ).toFixed(1);
      const kml = logs.map((x) => Number(x.rendimiento_km_l || 0)).filter((v) => v > 0);
      const avgKml = kml.length > 0 ? +(kml.reduce((a, b) => a + b, 0) / kml.length).toFixed(2) : null;
      const totalUsd = +logs.reduce((s, x) => s + Number(x.costo_usd || 0), 0).toFixed(2);
      return { chofer: drvName, trips: logs.length, avgLiters, avgKml, totalUsd };
    };
    const a = calcStats(compareDriverA);
    const b = calcStats(compareDriverB);
    const diffL =
      a && b && a.trips > 0 && b.trips > 0 ? +(b.avgLiters - a.avgLiters).toFixed(1) : null;
    const diffPct =
      a && b && a.trips > 0 && b.trips > 0 && Math.min(a.avgLiters, b.avgLiters) > 0
        ? Math.round(
            (Math.abs(b.avgLiters - a.avgLiters) / Math.min(a.avgLiters, b.avgLiters)) * 100
          )
        : null;
    return { a, b, diffL, diffPct };
  }, [compareDriverA, compareDriverB, compareCity, dateFilteredFuelLogs]);

  const categoryOptions = useMemo(() => {
    const m = new Map<string, number>();
    preventiveAlerts.forEach((a) => m.set(a.categoria, (m.get(a.categoria) || 0) + 1));
    return Array.from(m.entries())
      .sort((a, b) => b[1] - a[1])
      .map(([value, count]) => ({ value, label: value.replace(/_/g, ' '), count }));
  }, [preventiveAlerts]);

  const filteredPreventive = useMemo(() => {
    const q = norm(prevSearch);
    return preventiveAlerts.filter((a) => {
      if (selectedRisks.length > 0 && !selectedRisks.includes(a.riesgo)) return false;
      if (selectedCats.length > 0 && !selectedCats.includes(a.categoria)) return false;
      if (
        q &&
        !(
          norm(a.placa).includes(q) ||
          norm(a.vehiculo).includes(q) ||
          norm(a.chofer).includes(q) ||
          norm(a.componente).includes(q) ||
          norm(a.recomendacion).includes(q)
        )
      ) {
        return false;
      }
      return true;
    });
  }, [preventiveAlerts, prevSearch, selectedRisks, selectedCats]);

  const preventiveChips = useMemo<FilterChipItem[]>(() => {
    const chips: FilterChipItem[] = [];
    if (prevSearch.trim()) {
      chips.push({
        key: 'pq',
        group: 'Buscar',
        label: prevSearch.trim(),
        onRemove: () => setPrevSearch(''),
      });
    }
    selectedRisks.forEach((r) =>
      chips.push({
        key: `pr-${r}`,
        group: 'Riesgo',
        label: RISK_STYLE[r as PreventiveBreakdownAlert['riesgo']]?.label || r,
        onRemove: () => setSelectedRisks((p) => p.filter((x) => x !== r)),
      })
    );
    selectedCats.forEach((c) =>
      chips.push({
        key: `pc-${c}`,
        group: 'Pieza',
        label: c.replace(/_/g, ' '),
        onRemove: () => setSelectedCats((p) => p.filter((x) => x !== c)),
      })
    );
    return chips;
  }, [prevSearch, selectedRisks, selectedCats]);

  const handleExportAuditExcel = () => {
    const wb = XLSX.utils.book_new();
    const s1 = XLSX.utils.json_to_sheet(
      visibleCorridors.flatMap((g) =>
        g.trips.map((t) => ({
          Trayecto: g.trayecto,
          Fecha: t.fecha,
          Chofer: t.chofer,
          Placa: t.placa,
          Vehiculo: t.vehiculo,
          Origen: t.origen === 'CHOFER_APP' ? 'App Chofer' : 'Supervisor',
          Combustible: t.fuelType,
          Litros: t.litros,
          Promedio_Trayecto_L: t.corridorAvgLiters,
          Diferencia_L: t.diffLiters,
          Diferencia_Pct: `${t.diffPct}%`,
          Km_Recorridos: t.kmRecorridos,
          Rendimiento_KmL: t.kmPerLiter ?? '',
          Dictamen: t.verdict,
        }))
      )
    );
    const s2 = XLSX.utils.json_to_sheet(
      filteredPreventive.map((a) => ({
        Placa: a.placa,
        Vehiculo: a.vehiculo,
        Chofer: a.chofer,
        Categoria: a.categoria,
        Pieza_Fundamental: a.componente,
        Km_Actual: a.kmActual,
        Intervalo_Km: a.intervaloKm,
        Km_Restantes: a.kmRestantes,
        Desgaste_Pct: `${a.desgastePct}%`,
        Salidas_Restantes_Est: a.salidasRestantesEst,
        Nivel_Riesgo: RISK_STYLE[a.riesgo].label,
        Recomendacion: a.recomendacion,
      }))
    );
    XLSX.utils.book_append_sheet(wb, s1, 'Comparativa_Choferes');
    XLSX.utils.book_append_sheet(wb, s2, 'Analitica_Preventiva');
    XLSX.writeFile(
      wb,
      `Codizulca_Auditoria_Combustible_Preventivo_${new Date().toISOString().slice(0, 10)}.xlsx`
    );
    onNotify('Excel de Auditoría Operativa y Preventivo (2 hojas) descargado.');
  };

  return (
    <div className="space-y-4">
      {/* Header Banner */}
      <div className="bg-[#0D0F12] text-white rounded-2xl p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4 border-l-4 border-[#C00A14]">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <GitCompare className="w-5 h-5 text-[#E53935]" />
            <h2 className="text-base sm:text-lg font-extrabold tracking-tight">
              Auditoría Operativa: Comparativa de Choferes y Mantenimiento Preventivo
            </h2>
          </div>
          <p className="text-xs text-neutral-300">
            Audita discrepancias de combustible entre distintos choferes sobre la misma ciudad /
            trayecto (Occidente, Centro y Capital) y anticipa cambios de piezas fundamentales para
            evitar varadas en carretera.
          </p>
        </div>

        <button
          type="button"
          onClick={handleExportAuditExcel}
          className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold flex items-center gap-1.5 cursor-pointer"
        >
          <FileSpreadsheet className="w-4 h-4" />
          Exportar Auditoría Excel
        </button>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white rounded-2xl border border-neutral-200 p-4">
          <div className="text-[11px] font-bold uppercase text-neutral-500">
            Trayectos Auditados
          </div>
          <div className="text-2xl font-extrabold text-[#0D0F12] mt-1">{auditKpis.corridors}</div>
          <div className="text-[11px] text-neutral-500">
            {auditKpis.comparables} con 2+ choferes comparados
          </div>
        </div>

        <div className="bg-white rounded-2xl border border-red-200 p-4">
          <div className="text-[11px] font-bold uppercase text-[#C00A14]">
            Discrepancias Combustible
          </div>
          <div className="text-2xl font-extrabold text-[#C00A14] mt-1">
            {auditKpis.discrepancias}
          </div>
          <div className="text-[11px] text-neutral-500">
            ≥+15% sobre promedio · {auditKpis.revisar} en revisión (+8%)
          </div>
        </div>

        <div className="bg-white rounded-2xl border border-red-300 p-4">
          <div className="text-[11px] font-bold uppercase text-[#C00A14]">
            Crítico Anti-Varada
          </div>
          <div className="text-2xl font-extrabold text-[#C00A14] mt-1">
            {auditKpis.criticosPrev}
          </div>
          <div className="text-[11px] text-neutral-500">
            Piezas críticas / En taller — evitar foráneas
          </div>
        </div>

        <div className="bg-white rounded-2xl border border-amber-200 p-4">
          <div className="text-[11px] font-bold uppercase text-amber-800">
            Programar Esta Semana
          </div>
          <div className="text-2xl font-extrabold text-amber-700 mt-1">
            {auditKpis.programarSem}
          </div>
          <div className="text-[11px] text-neutral-500">Cambios preventivos próximos por km</div>
        </div>
      </div>

      {/* Inner Section Switcher */}
      <div className="bg-white rounded-2xl border border-neutral-200 p-2 flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          onClick={() => setSection('COMPARATIVA')}
          className={`px-4 py-2 rounded-xl text-xs font-extrabold flex items-center gap-1.5 transition cursor-pointer ${
            section === 'COMPARATIVA'
              ? 'bg-[#C00A14] text-white shadow-xs'
              : 'text-neutral-700 hover:bg-neutral-100'
          }`}
        >
          <Fuel className="w-3.5 h-3.5" />
          Comparativa Choferes por Trayecto ({corridorGroups.length})
        </button>
        <button
          type="button"
          onClick={() => setSection('PREVENTIVO')}
          className={`px-4 py-2 rounded-xl text-xs font-extrabold flex items-center gap-1.5 transition cursor-pointer ${
            section === 'PREVENTIVO'
              ? 'bg-[#C00A14] text-white shadow-xs'
              : 'text-neutral-700 hover:bg-neutral-100'
          }`}
        >
          <ShieldAlert className="w-3.5 h-3.5" />
          Analítica Preventiva Anti-Varadas ({preventiveAlerts.length})
        </button>
      </div>

      {/* ================================================================= */}
      {/* SECTION A: COMPARATIVA DE CHOFERES EN EL MISMO TRAYECTO           */}
      {/* ================================================================= */}
      {section === 'COMPARATIVA' && (
        <div className="space-y-4">
          {/* MENÚ DE SELECCIÓN Y FILTROS DE COMPARATIVA */}
          <div className="bg-white rounded-2xl border border-neutral-200 p-4 space-y-3 shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-extrabold text-[#0D0F12] flex items-center gap-1.5">
                <SlidersHorizontal className="w-4 h-4 text-[#C00A14]" />
                Menú de Selección — Comparativa de Choferes
              </div>
              <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-bold">
                <Calendar className="w-3.5 h-3.5 text-neutral-500" />
                <input
                  type="date"
                  value={dateFrom}
                  onChange={(e) => setDateFrom(e.target.value)}
                  className="px-2 py-1 rounded-lg border border-neutral-300 text-[11px]"
                  title="Fecha desde"
                />
                <span className="text-neutral-400">a</span>
                <input
                  type="date"
                  value={dateTo}
                  onChange={(e) => setDateTo(e.target.value)}
                  className="px-2 py-1 rounded-lg border border-neutral-300 text-[11px]"
                  title="Fecha hasta"
                />
                <button
                  type="button"
                  onClick={() => {
                    setDateFrom(daysAgoIso(7));
                    setDateTo(daysAgoIso(0));
                  }}
                  className="px-2 py-1 rounded-lg bg-neutral-100 hover:bg-neutral-200 text-neutral-700 cursor-pointer"
                >
                  7 días
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setDateFrom(daysAgoIso(30));
                    setDateTo(daysAgoIso(0));
                  }}
                  className="px-2 py-1 rounded-lg bg-neutral-100 hover:bg-neutral-200 text-neutral-700 cursor-pointer"
                >
                  30 días
                </button>
                {(dateFrom || dateTo) && (
                  <button
                    type="button"
                    onClick={() => {
                      setDateFrom('');
                      setDateTo('');
                    }}
                    className="px-2 py-1 rounded-lg bg-red-50 text-[#C00A14] cursor-pointer"
                  >
                    Todo
                  </button>
                )}
              </div>
            </div>

            {/* Region Tabs + City/Corridor + Drivers + Placas + Verdict Multi-Select Menu */}
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative flex-1 min-w-[200px] max-w-xs">
                <Search className="w-4 h-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={compSearch}
                  onChange={(e) => setCompSearch(e.target.value)}
                  placeholder="Buscar ciudad, chofer o placa..."
                  className="w-full pl-9 pr-8 py-2 rounded-xl border border-neutral-300 text-xs focus:outline-none focus:border-[#C00A14]"
                />
                {compSearch && (
                  <button
                    type="button"
                    onClick={() => setCompSearch('')}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-neutral-400 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              <select
                value={selectedRegion}
                onChange={(e) => {
                  setSelectedRegion(e.target.value as 'ALL' | VenezuelaRegion);
                  setSelectedCityOrCorridor('ALL');
                }}
                className="px-2.5 py-2 rounded-xl border border-neutral-300 text-xs font-bold bg-white"
              >
                <option value="ALL">Región: Todas</option>
                <option value="OCCIDENTE">Occidente</option>
                <option value="CENTRO">Centro</option>
                <option value="CAPITAL">Capital</option>
              </select>

              <select
                value={selectedCityOrCorridor}
                onChange={(e) => setSelectedCityOrCorridor(e.target.value)}
                className="px-2.5 py-2 rounded-xl border border-neutral-300 text-xs font-bold bg-white max-w-[240px]"
              >
                <option value="ALL">Ciudad / Trayecto: Todos</option>
                {corridorGroups.length > 0 && (
                  <optgroup label="Trayectos con viajes registrados">
                    {corridorGroups.map((g) => (
                      <option key={g.corridorKey} value={g.corridorKey}>
                        {g.trayecto} ({g.tripsCount} viajes)
                      </option>
                    ))}
                  </optgroup>
                )}
                {(['OCCIDENTE', 'CENTRO', 'CAPITAL'] as VenezuelaRegion[])
                  .filter((r) => selectedRegion === 'ALL' || selectedRegion === r)
                  .map((reg) => (
                    <optgroup key={reg} label={REGION_LABELS[reg]}>
                      {VENEZUELA_CITIES.filter((c) => c.region === reg).map((c) => (
                        <option key={c.code} value={c.name}>
                          {c.name} ({c.code}) — {c.state}
                        </option>
                      ))}
                    </optgroup>
                  ))}
              </select>

              <MultiSelectDropdown
                label="Choferes"
                placeholder="Choferes (Multi)"
                selected={selectedDrivers}
                onChange={setSelectedDrivers}
                options={driverMenuOptions}
              />

              <MultiSelectDropdown
                label="Unidades"
                placeholder="Unidades / Placas"
                selected={selectedPlacas}
                onChange={setSelectedPlacas}
                options={placaMenuOptions}
              />

              <MultiSelectDropdown
                label="Dictamen"
                placeholder="Discrepancia (Multi)"
                selected={selectedVerdicts}
                onChange={setSelectedVerdicts}
                options={[
                  { value: 'DISCREPANCIA', label: 'DISCREPANCIA (≥+15%)', dotColor: 'bg-[#C00A14]' },
                  { value: 'REVISAR', label: 'REVISAR (+8% a +14%)', dotColor: 'bg-amber-500' },
                  { value: 'NORMAL', label: 'NORMAL', dotColor: 'bg-neutral-500' },
                  { value: 'EFICIENTE', label: 'EFICIENTE (≤-8%)', dotColor: 'bg-emerald-500' },
                ]}
              />
            </div>

            <ActiveFilterChips
              chips={compFilterChips}
              onClearAll={() => {
                setCompSearch('');
                setSelectedRegion('ALL');
                setSelectedCityOrCorridor('ALL');
                setSelectedDrivers([]);
                setSelectedPlacas([]);
                setSelectedVerdicts([]);
                setDateFrom('');
                setDateTo('');
              }}
            />

            {/* COMPARADOR DIRECTO 1 VS 1 (MENÚ CHOFER A VS CHOFER B) */}
            <div className="pt-3 border-t border-neutral-200 space-y-2.5">
              <div className="text-[11px] font-extrabold uppercase tracking-wider text-neutral-600 flex items-center gap-1.5">
                <Users className="w-3.5 h-3.5 text-[#C00A14]" />
                Comparador Directo 1 vs 1 (Chofer A vs Chofer B en Mismo Trayecto)
              </div>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 text-xs">
                <select
                  value={compareDriverA}
                  onChange={(e) => setCompareDriverA(e.target.value)}
                  className="px-3 py-2 rounded-xl border border-neutral-300 bg-white font-bold"
                >
                  <option value="">-- Seleccionar Chofer A --</option>
                  {driverMenuOptions.map((d) => (
                    <option key={`a-${d.value}`} value={d.value}>
                      {d.label}
                      {d.count ? ` (${d.count} viajes)` : ''}
                    </option>
                  ))}
                </select>

                <select
                  value={compareDriverB}
                  onChange={(e) => setCompareDriverB(e.target.value)}
                  className="px-3 py-2 rounded-xl border border-neutral-300 bg-white font-bold"
                >
                  <option value="">-- Seleccionar Chofer B --</option>
                  {driverMenuOptions.map((d) => (
                    <option key={`b-${d.value}`} value={d.value}>
                      {d.label}
                      {d.count ? ` (${d.count} viajes)` : ''}
                    </option>
                  ))}
                </select>

                <select
                  value={compareCity}
                  onChange={(e) => setCompareCity(e.target.value)}
                  className="px-3 py-2 rounded-xl border border-neutral-300 bg-white font-bold"
                >
                  <option value="">-- Todas las Ciudades / Trayectos --</option>
                  {(['OCCIDENTE', 'CENTRO', 'CAPITAL'] as VenezuelaRegion[]).map((reg) => (
                    <optgroup key={`cmp-${reg}`} label={REGION_LABELS[reg]}>
                      {VENEZUELA_CITIES.filter((c) => c.region === reg).map((c) => (
                        <option key={`cmp-${c.code}`} value={c.name}>
                          {c.name} ({c.code}) — {c.state}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </select>
              </div>

              {headToHead && (headToHead.a || headToHead.b) && (
                <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 pt-1">
                  {[
                    { label: 'Chofer A', stat: headToHead.a },
                    { label: 'Chofer B', stat: headToHead.b },
                  ].map(({ label, stat }) => (
                    <div
                      key={label}
                      className="rounded-xl bg-neutral-50 border border-neutral-200 p-3 text-xs"
                    >
                      <div className="text-[10px] font-bold uppercase text-neutral-500">
                        {label}
                      </div>
                      <div className="font-extrabold text-[#0D0F12] truncate mt-0.5">
                        {stat?.chofer || 'Sin seleccionar'}
                      </div>
                      {stat && stat.trips > 0 ? (
                        <div className="text-[11px] text-neutral-700 mt-1">
                          Prom: <b className="text-[#C00A14]">{stat.avgLiters} L</b> ·{' '}
                          <b>{stat.trips}</b> viaje(s)
                          {stat.avgKml ? ` · ${stat.avgKml} km/L` : ''}
                        </div>
                      ) : (
                        <div className="text-[11px] text-neutral-400 mt-1">
                          Sin viajes registrados{compareCity ? ` hacia ${compareCity}` : ''}
                        </div>
                      )}
                    </div>
                  ))}

                  <div className="rounded-xl bg-[#0D0F12] text-white p-3 text-xs flex flex-col justify-center">
                    <div className="text-[10px] font-bold uppercase text-neutral-400">
                      Brecha Directa {compareCity ? `(${compareCity})` : ''}
                    </div>
                    {headToHead.diffL !== null && headToHead.diffPct !== null ? (
                      <>
                        <div className="text-base font-extrabold text-amber-300 mt-0.5">
                          {Math.abs(headToHead.diffL)} L ({headToHead.diffPct}% diferencia)
                        </div>
                        <div className="text-[10px] text-neutral-300">
                          {headToHead.diffPct >= 15
                            ? '⚠ Discrepancia significativa — auditar ruta y odómetro'
                            : 'Consumo dentro de margen operativo normal'}
                        </div>
                      </>
                    ) : (
                      <div className="text-[11px] text-neutral-400 mt-0.5">
                        Selecciona 2 choferes con viajes en el mismo trayecto
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>

          {visibleCorridors.length === 0 ? (
            <div className="bg-white rounded-2xl border border-neutral-200 p-10 text-center space-y-2">
              <GitCompare className="w-9 h-9 text-neutral-300 mx-auto" />
              <h3 className="font-extrabold text-sm text-[#0D0F12]">
                {corridorGroups.length === 0
                  ? 'Aún no hay viajes con combustible registrado para comparar'
                  : 'Ningún trayecto coincide con los filtros seleccionados en el menú'}
              </h3>
              <p className="text-xs text-neutral-500 max-w-lg mx-auto">
                Cuando los choferes registren su salida y regreso desde la <b>App Choferes</b> o el
                supervisor cargue viajes en <b>Flota → Gastos Operativos</b> hacia ciudades de{' '}
                <b>Occidente, Centro o Capital</b>, este tablero comparará automáticamente a cada
                chofer y señalará cualquier discrepancia de combustible.
              </p>
            </div>
          ) : (
            visibleCorridors.map((group) => (
              <div
                key={group.corridorKey}
                className={`bg-white rounded-2xl border shadow-sm overflow-hidden ${
                  group.hasDiscrepancy ? 'border-red-300' : 'border-neutral-200'
                }`}
              >
                {/* Corridor Header */}
                <div className="px-4 py-3 bg-[#0D0F12] text-white flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="font-extrabold text-sm flex items-center gap-2">
                      <span>{group.trayecto}</span>
                      {group.hasDiscrepancy && (
                        <span className="px-2 py-0.5 rounded-full bg-[#C00A14] text-white text-[10px] font-extrabold inline-flex items-center gap-1">
                          <AlertTriangle className="w-3 h-3" />
                          DISCREPANCIA DETECTADA
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-neutral-300 mt-0.5">
                      {group.tripsCount} viaje(s) · {group.uniqueDriversCount} chofer(es) · Prom:{' '}
                      <b>{group.avgLiters} L</b> (Min {group.minLiters} L — Max {group.maxLiters} L)
                      {group.avgKmPerLiter ? ` · Rend. prom: ${group.avgKmPerLiter} km/L` : ''}
                    </div>
                  </div>
                  {group.spreadLiters > 0 && (
                    <div className="text-right text-xs">
                      <div className="text-[10px] uppercase text-neutral-400 font-bold">
                        Brecha entre choferes
                      </div>
                      <div className="font-extrabold text-amber-300">
                        +{group.spreadLiters} L (+{group.spreadPct}%)
                      </div>
                    </div>
                  )}
                </div>

                {/* Driver-by-Driver Visual Comparison Bars */}
                <div className="p-4 bg-neutral-50 border-b border-neutral-200 space-y-2.5">
                  <div className="text-[11px] font-extrabold uppercase tracking-wider text-neutral-600">
                    Comparativa Directa por Chofer en este Trayecto
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                    {group.byDriver.map((drv) => {
                      const barPct =
                        group.maxLiters > 0
                          ? Math.min(100, Math.round((drv.avgLiters / group.maxLiters) * 100))
                          : 0;
                      const isHigh = drv.diffVsCorridorPct >= 15;
                      const isWarn = drv.diffVsCorridorPct >= 8 && drv.diffVsCorridorPct < 15;
                      const isLow = drv.diffVsCorridorPct <= -8;
                      return (
                        <div
                          key={drv.chofer}
                          className="bg-white rounded-xl border border-neutral-200 p-3 space-y-1.5"
                        >
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <div className="font-extrabold text-[#0D0F12] truncate">
                              {drv.chofer}
                              <span className="ml-1.5 text-[10px] font-semibold text-neutral-500">
                                ({drv.placas.join(', ')})
                              </span>
                            </div>
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold border shrink-0 ${
                                isHigh
                                  ? VERDICT_BADGE.DISCREPANCIA
                                  : isWarn
                                  ? VERDICT_BADGE.REVISAR
                                  : isLow
                                  ? VERDICT_BADGE.EFICIENTE
                                  : VERDICT_BADGE.NORMAL
                              }`}
                            >
                              {drv.avgLiters} L ({drv.diffVsCorridorPct > 0 ? '+' : ''}
                              {drv.diffVsCorridorPct}%)
                            </span>
                          </div>
                          <div className="w-full h-2.5 rounded-full bg-neutral-200 overflow-hidden">
                            <div
                              className={`h-full rounded-full ${
                                isHigh
                                  ? 'bg-[#C00A14]'
                                  : isWarn
                                  ? 'bg-amber-500'
                                  : isLow
                                  ? 'bg-emerald-600'
                                  : 'bg-[#0D0F12]'
                              }`}
                              style={{ width: `${barPct}%` }}
                            />
                          </div>
                          <div className="flex justify-between text-[10px] text-neutral-500 font-semibold">
                            <span>{drv.tripsCount} viaje(s) en este trayecto</span>
                            <span>
                              {drv.avgKmPerLiter ? `${drv.avgKmPerLiter} km/L` : 'Sin odómetro'}
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Trip-by-trip audit table */}
                <div className="overflow-x-auto">
                  <table className="w-full text-xs text-left">
                    <thead className="bg-neutral-100 text-neutral-700 text-[10px] uppercase">
                      <tr>
                        <th className="px-3 py-2">Fecha</th>
                        <th className="px-3 py-2">Chofer</th>
                        <th className="px-3 py-2">Unidad</th>
                        <th className="px-3 py-2 text-right">Litros</th>
                        <th className="px-3 py-2 text-right">Km / Rend.</th>
                        <th className="px-3 py-2 text-right">Desviación vs Prom.</th>
                        <th className="px-3 py-2">Dictamen</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-neutral-200">
                      {group.trips.map((t) => (
                        <tr key={t.id} className="hover:bg-neutral-50">
                          <td className="px-3 py-2 whitespace-nowrap font-medium">
                            {t.fecha}
                            {t.origen === 'CHOFER_APP' && (
                              <span
                                className="ml-1.5 inline-flex items-center text-emerald-700"
                                title="Sincronizado desde App Choferes"
                              >
                                <Smartphone className="w-3 h-3" />
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-2 font-extrabold text-[#0D0F12]">{t.chofer}</td>
                          <td className="px-3 py-2 whitespace-nowrap">
                            <b>{t.placa}</b> · {t.vehiculo}
                          </td>
                          <td className="px-3 py-2 text-right whitespace-nowrap font-extrabold text-[#0D0F12]">
                            {t.litros} L{' '}
                            <span className="text-[10px] font-normal text-neutral-500">
                              {t.fuelType}
                            </span>
                          </td>
                          <td className="px-3 py-2 text-right whitespace-nowrap text-neutral-700">
                            {t.kmRecorridos > 0 ? `${t.kmRecorridos.toLocaleString()} km` : '—'}
                            {t.kmPerLiter ? ` · ${t.kmPerLiter} km/L` : ''}
                          </td>
                          <td className="px-3 py-2 text-right whitespace-nowrap font-extrabold">
                            <span
                              className={
                                t.diffPct >= 15
                                  ? 'text-[#C00A14]'
                                  : t.diffPct >= 8
                                  ? 'text-amber-700'
                                  : t.diffPct <= -8
                                  ? 'text-emerald-700'
                                  : 'text-neutral-600'
                              }
                            >
                              {t.diffLiters > 0 ? '+' : ''}
                              {t.diffLiters} L ({t.diffPct > 0 ? '+' : ''}
                              {t.diffPct}%)
                            </span>
                          </td>
                          <td className="px-3 py-2 whitespace-nowrap">
                            <span
                              className={`px-2 py-0.5 rounded-full border text-[10px] font-extrabold ${
                                VERDICT_BADGE[t.verdict]
                              }`}
                            >
                              {t.verdict}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {/* ================================================================= */}
      {/* SECTION B: ANALÍTICA PREVENTIVA ANTI-VARADAS EN CARRETERA         */}
      {/* ================================================================= */}
      {section === 'PREVENTIVO' && (
        <div className="space-y-4">
          <div className="bg-white rounded-2xl border border-neutral-200 p-4 space-y-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative flex-1 min-w-[220px] max-w-sm">
                <Search className="w-4 h-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={prevSearch}
                  onChange={(e) => setPrevSearch(e.target.value)}
                  placeholder="Buscar placa, pieza, chofer o recomendación..."
                  className="w-full pl-9 pr-8 py-2 rounded-xl border border-neutral-300 text-xs sm:text-sm focus:outline-none focus:border-[#C00A14]"
                />
                {prevSearch && (
                  <button
                    type="button"
                    onClick={() => setPrevSearch('')}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-neutral-400 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              <MultiSelectDropdown
                label="Riesgo"
                placeholder="Nivel de Riesgo (Multi)"
                selected={selectedRisks}
                onChange={setSelectedRisks}
                options={[
                  {
                    value: 'CRITICO_NO_FORANEA',
                    label: 'CRÍTICO · NO FORÁNEA',
                    count: preventiveAlerts.filter((a) => a.riesgo === 'CRITICO_NO_FORANEA').length,
                    dotColor: 'bg-[#C00A14]',
                  },
                  {
                    value: 'PROGRAMAR_SEMANA',
                    label: 'PROGRAMAR ESTA SEMANA',
                    count: preventiveAlerts.filter((a) => a.riesgo === 'PROGRAMAR_SEMANA').length,
                    dotColor: 'bg-amber-500',
                  },
                  {
                    value: 'PREVENTIVO',
                    label: 'PREVENTIVO',
                    count: preventiveAlerts.filter((a) => a.riesgo === 'PREVENTIVO').length,
                    dotColor: 'bg-sky-500',
                  },
                  {
                    value: 'OPTIMO',
                    label: 'ÓPTIMO',
                    count: preventiveAlerts.filter((a) => a.riesgo === 'OPTIMO').length,
                    dotColor: 'bg-emerald-500',
                  },
                ]}
              />

              <MultiSelectDropdown
                label="Pieza"
                placeholder="Pieza Fundamental (Multi)"
                selected={selectedCats}
                onChange={setSelectedCats}
                options={categoryOptions}
              />
            </div>

            <ActiveFilterChips
              chips={preventiveChips}
              onClearAll={() => {
                setPrevSearch('');
                setSelectedRisks([]);
                setSelectedCats([]);
              }}
            />
          </div>

          <div className="bg-white rounded-2xl border border-neutral-200 shadow-sm overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-[#0D0F12] text-white text-[11px] uppercase tracking-wider">
                  <tr>
                    <th className="px-3 py-3">Unidad / Chofer</th>
                    <th className="px-3 py-3">Pieza Fundamental</th>
                    <th className="px-3 py-3">Desgaste Ciclo</th>
                    <th className="px-3 py-3 text-right">Km / Salidas Rest.</th>
                    <th className="px-3 py-3">Riesgo Varada</th>
                    <th className="px-3 py-3">Recomendación Preventiva</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-200">
                  {filteredPreventive.map((a) => {
                    const meta = RISK_STYLE[a.riesgo];
                    return (
                      <tr key={a.id} className="hover:bg-neutral-50 transition">
                        <td className="px-3 py-2.5 whitespace-nowrap">
                          <div className="font-extrabold text-[#0D0F12]">{a.placa}</div>
                          <div className="text-[11px] text-neutral-500">
                            {a.vehiculo} · {a.chofer || 'Rotativo'}
                          </div>
                        </td>
                        <td className="px-3 py-2.5">
                          <div className="font-bold text-[#0D0F12] flex items-center gap-1.5">
                            <Wrench className="w-3.5 h-3.5 text-[#C00A14] shrink-0" />
                            {a.componente}
                          </div>
                          <div className="text-[10px] text-neutral-500">
                            Ciclo: {a.intervaloKm.toLocaleString()} km · Odómetro:{' '}
                            {a.kmActual.toLocaleString()} km
                          </div>
                        </td>
                        <td className="px-3 py-2.5 min-w-[130px]">
                          <div className="flex justify-between text-[10px] font-bold mb-1">
                            <span>{a.desgastePct}%</span>
                            <span className="text-neutral-500">
                              {a.kmRecorridosCiclo.toLocaleString()} km
                            </span>
                          </div>
                          <div className="w-full h-2 rounded-full bg-neutral-200 overflow-hidden">
                            <div
                              className={`h-full rounded-full ${meta.bar}`}
                              style={{ width: `${Math.min(100, a.desgastePct)}%` }}
                            />
                          </div>
                        </td>
                        <td className="px-3 py-2.5 text-right whitespace-nowrap">
                          <div className="font-extrabold text-[#0D0F12]">
                            {a.kmRestantes.toLocaleString()} km
                          </div>
                          <div className="text-[10px] text-neutral-500 inline-flex items-center gap-1">
                            <Gauge className="w-3 h-3" />~{a.salidasRestantesEst} salida(s)
                          </div>
                        </td>
                        <td className="px-3 py-2.5 whitespace-nowrap">
                          <span
                            className={`px-2 py-0.5 rounded-full border text-[10px] font-extrabold ${meta.cls}`}
                          >
                            {meta.label}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 text-neutral-700 max-w-xs leading-snug">
                          {a.recomendacion}
                        </td>
                      </tr>
                    );
                  })}
                  {filteredPreventive.length === 0 && (
                    <tr>
                      <td colSpan={6} className="px-4 py-12 text-center text-neutral-500">
                        <CheckCircle2 className="w-8 h-8 text-emerald-500 mx-auto mb-2" />
                        No se detectaron alertas preventivas con los filtros actuales.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
