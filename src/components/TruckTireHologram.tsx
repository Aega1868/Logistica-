import React, { useEffect, useMemo } from 'react';
import {
  Camera,
  CheckCircle2,
  AlertTriangle,
  ShieldAlert,
  Smartphone,
  Monitor,
  Sparkles,
  CircleDot,
  Snowflake,
  Fuel,
} from 'lucide-react';
import type { EnrCamion, EnrFlotaCaucho, TirePosition } from '../types';

export const TIRE_POSITION_META: Record<
  TirePosition,
  { shortLabel: string; fullLabel: string; side: 'IZQ' | 'DER' | 'CENTRO' }
> = {
  DELANTERO_IZQ: { shortLabel: 'Del. Izq', fullLabel: 'Delantero Izquierdo (Piloto)', side: 'IZQ' },
  DELANTERO_DER: { shortLabel: 'Del. Der', fullLabel: 'Delantero Derecho (Copiloto)', side: 'DER' },
  TRASERO_IZQ_EXT: { shortLabel: 'Tras. Izq Ext', fullLabel: 'Trasero Izquierdo Externo', side: 'IZQ' },
  TRASERO_IZQ_INT: { shortLabel: 'Tras. Izq Int', fullLabel: 'Trasero Izquierdo Interno', side: 'IZQ' },
  TRASERO_DER_INT: { shortLabel: 'Tras. Der Int', fullLabel: 'Trasero Derecho Interno', side: 'DER' },
  TRASERO_DER_EXT: { shortLabel: 'Tras. Der Ext', fullLabel: 'Trasero Derecho Externo', side: 'DER' },
  REPUESTO: { shortLabel: 'Repuesto', fullLabel: 'Caucho de Repuesto', side: 'CENTRO' },
};

export type VehicleBlueprintVariant =
  | 'PANEL_4W'
  | 'LIGHT_CAVA_4W'
  | 'HOODED_350_6W'
  | 'CABOVER_CAVA_FRIO_6W'
  | 'CABOVER_FURGON_6W'
  | 'HEAVY_TRUCK_6W';

export interface VehicleChassisSpec {
  variant: VehicleBlueprintVariant;
  badge: string;
  axleSummary: string;
  isDualRear: boolean;
  isRefrigerated: boolean;
  isHoodedCab: boolean;
  isPanel: boolean;
  positions: TirePosition[];
}

export function resolveVehicleChassisSpec(
  truck?: Pick<
    EnrCamion,
    'vehiculo' | 'carroceria' | 'clase' | 'clasificacion' | 'capacidad_kg'
  > | null
): VehicleChassisSpec {
  const model = (truck?.vehiculo || '').toUpperCase();
  const body = (truck?.carroceria || 'CAVA').toUpperCase();
  const cls = (truck?.clase || 'CAMION').toUpperCase();
  const clasif = (truck?.clasificacion || '5TON FRIO').toUpperCase();
  const capKg = Number(truck?.capacidad_kg || 5000);
  const isCold = clasif.includes('FRIO');

  const fourWheelPositions: TirePosition[] = [
    'DELANTERO_IZQ',
    'DELANTERO_DER',
    'TRASERO_IZQ_EXT',
    'TRASERO_DER_EXT',
    'REPUESTO',
  ];
  const sixWheelPositions: TirePosition[] = [
    'DELANTERO_IZQ',
    'DELANTERO_DER',
    'TRASERO_IZQ_EXT',
    'TRASERO_IZQ_INT',
    'TRASERO_DER_INT',
    'TRASERO_DER_EXT',
    'REPUESTO',
  ];

  // 1. Mitsubishi Panel / Camioneta (4 ruedas + repuesto = 5)
  if (body === 'PANEL' || cls === 'CAMIONETA' || model.includes('PANEL')) {
    return {
      variant: 'PANEL_4W',
      badge: 'VAN PANEL · 4×2 SIMPLE',
      axleSummary: '2 ejes · 4 ruedas + 1 repuesto',
      isDualRear: false,
      isRefrigerated: false,
      isHoodedCab: false,
      isPanel: true,
      positions: fourWheelPositions,
    };
  }

  // 2. Chevrolet NHR (3 Ton compacto chato, rueda trasera sencilla)
  if (model.includes('NHR')) {
    return {
      variant: 'LIGHT_CAVA_4W',
      badge: isCold ? 'NHR CAVA FRÍO · 4×2 SIMPLE' : 'NHR LIVIANO · 4×2 SIMPLE',
      axleSummary: '2 ejes · 4 ruedas + 1 repuesto',
      isDualRear: false,
      isRefrigerated: isCold,
      isHoodedCab: false,
      isPanel: false,
      positions: fourWheelPositions,
    };
  }

  // 3. Ford F-350 / Chevrolet Silverado C3500 / C3500 (cabina con trompa/capó + morochas traseras)
  if (model.includes('350') || model.includes('SILVERADO') || model.includes('C3500')) {
    return {
      variant: 'HOODED_350_6W',
      badge: `${body === 'FURGON' ? '350 FURGÓN' : '350 CAVA'} · MOROCHAS 6×2`,
      axleSummary: '2 ejes (morochas traseras) · 6 ruedas + 1 repuesto',
      isDualRear: true,
      isRefrigerated: isCold,
      isHoodedCab: true,
      isPanel: false,
      positions: sixWheelPositions,
    };
  }

  // 4. Camión Pesado 8–10 Ton (HD78 9.8T, Canter FE84D 9.8T, Ford Cargo 815 8T)
  if (capKg >= 7500) {
    return {
      variant: 'HEAVY_TRUCK_6W',
      badge: isCold
        ? `PESADO ${(capKg / 1000).toFixed(1)}T CAVA FRÍO · MOROCHAS`
        : `PESADO ${(capKg / 1000).toFixed(1)}T ${body} · MOROCHAS`,
      axleSummary: 'Chasis largo · 2 ejes (morochas) · 6 ruedas + 1 repuesto',
      isDualRear: true,
      isRefrigerated: isCold,
      isHoodedCab: false,
      isPanel: false,
      positions: sixWheelPositions,
    };
  }

  // 5. Camión Cab-Over Furgón Seco (NPR / NKR / Cargo 815 / Canter Furgón)
  if (body === 'FURGON' || !isCold) {
    return {
      variant: 'CABOVER_FURGON_6W',
      badge: `FURGÓN SECO ${(capKg / 1000).toFixed(1)}T · MOROCHAS`,
      axleSummary: 'Cabina chata · 2 ejes (morochas) · 6 ruedas + 1 repuesto',
      isDualRear: true,
      isRefrigerated: false,
      isHoodedCab: false,
      isPanel: false,
      positions: sixWheelPositions,
    };
  }

  // 6. Camión Cab-Over Cava Refrigerada (Dina, NPR, JAC, Encava, Foton, Canter Frío)
  return {
    variant: 'CABOVER_CAVA_FRIO_6W',
    badge: `CAVA REFRIGERADA ${(capKg / 1000).toFixed(1)}T · MOROCHAS`,
    axleSummary: 'Cabina chata + Thermo · 2 ejes (morochas) · 6 ruedas + 1 repuesto',
    isDualRear: true,
    isRefrigerated: true,
    isHoodedCab: false,
    isPanel: false,
    positions: sixWheelPositions,
  };
}

interface TruckTireHologramProps {
  placa: string;
  vehiculo?: string;
  truck?: Pick<
    EnrCamion,
    'placa' | 'vehiculo' | 'carroceria' | 'clase' | 'clasificacion' | 'capacidad_kg' | 'km_actual'
  > | null;
  kmActual?: number;
  tires: EnrFlotaCaucho[];
  selectedPosition: TirePosition;
  onSelectPosition: (pos: TirePosition) => void;
  onInspectPosition?: (pos: TirePosition, existing?: EnrFlotaCaucho) => void;
  compact?: boolean;
}

function getTireRemainingPct(tire: EnrFlotaCaucho | undefined, truckKm = 0): number | null {
  if (!tire) return null;
  if (tire.vida_restante_pct !== null && tire.vida_restante_pct !== undefined) {
    return Math.max(0, Math.min(100, Math.round(tire.vida_restante_pct)));
  }
  const refKm = Math.max(truckKm, tire.km_actual_ref || 0);
  const used = Math.max(0, refKm - (tire.km_instalacion || 0));
  const life = Math.max(1000, tire.vida_util_km || 60000);
  return Math.max(0, Math.min(100, 100 - Math.round((used / life) * 100)));
}

function getStatusVisual(tire: EnrFlotaCaucho | undefined) {
  if (!tire) {
    return {
      slotCls:
        'border-dashed border-neutral-600 bg-[#12161E]/90 text-neutral-400 hover:border-neutral-300',
      badgeCls: 'bg-neutral-800 text-neutral-300 border-neutral-700',
      label: 'SIN INSPECCIÓN',
    };
  }
  if (
    tire.estado === 'CAMBIO_URGENTE' ||
    (tire.profundidad_mm !== null && tire.profundidad_mm <= 3)
  ) {
    return {
      slotCls:
        'border-[#E53935] bg-[#C00A14]/35 text-white shadow-[0_0_18px_rgba(229,57,53,0.6)] animate-pulse',
      badgeCls: 'bg-red-50 text-[#C00A14] border-red-300',
      label: 'CAMBIO URGENTE',
    };
  }
  if (tire.estado === 'ATENCION' || (tire.profundidad_mm !== null && tire.profundidad_mm <= 5)) {
    return {
      slotCls:
        'border-amber-400 bg-amber-500/25 text-amber-100 shadow-[0_0_14px_rgba(245,158,11,0.45)]',
      badgeCls: 'bg-amber-50 text-amber-900 border-amber-300',
      label: 'ATENCIÓN',
    };
  }
  return {
    slotCls:
      'border-emerald-400 bg-emerald-500/25 text-emerald-100 shadow-[0_0_14px_rgba(16,185,129,0.45)]',
    badgeCls: 'bg-emerald-50 text-emerald-800 border-emerald-300',
    label: 'ÓPTIMO',
  };
}

export const TruckTireHologram: React.FC<TruckTireHologramProps> = ({
  placa,
  vehiculo,
  truck,
  kmActual = 0,
  tires,
  selectedPosition,
  onSelectPosition,
  onInspectPosition,
  compact = false,
}) => {
  const spec = useMemo(
    () =>
      resolveVehicleChassisSpec(
        truck ||
          (vehiculo
            ? {
                vehiculo,
                carroceria: vehiculo.toUpperCase().includes('PANEL') ? 'PANEL' : 'CAVA',
                clase: vehiculo.toUpperCase().includes('PANEL') ? 'CAMIONETA' : 'CAMION',
                clasificacion: '5TON FRIO',
                capacidad_kg: 5000,
              }
            : null)
      ),
    [truck, vehiculo]
  );

  // If switching from a 6-wheel truck to a 4-wheel Panel while an inner dual wheel was selected, snap safely to DELANTERO_IZQ
  useEffect(() => {
    if (!spec.positions.includes(selectedPosition)) {
      onSelectPosition('DELANTERO_IZQ');
    }
  }, [spec.positions, selectedPosition, onSelectPosition]);

  const activeByPos = new Map<TirePosition, EnrFlotaCaucho>();
  tires
    .filter((t) => t.estado !== 'REEMPLAZADO')
    .forEach((t) => {
      if (!activeByPos.has(t.posicion)) {
        activeByPos.set(t.posicion, t);
      }
    });

  const monitoredInSpec = spec.positions.filter((p) => activeByPos.has(p)).length;
  const effectivePos = spec.positions.includes(selectedPosition)
    ? selectedPosition
    : 'DELANTERO_IZQ';
  const selectedTire = activeByPos.get(effectivePos);
  const selectedRemaining = getTireRemainingPct(selectedTire, kmActual || truck?.km_actual || 0);
  const selectedVis = getStatusVisual(selectedTire);

  const getPositionDisplayLabel = (pos: TirePosition, full = false): string => {
    if (!spec.isDualRear) {
      if (pos === 'TRASERO_IZQ_EXT') return full ? 'Trasero Izquierdo' : 'Tras. Izq';
      if (pos === 'TRASERO_DER_EXT') return full ? 'Trasero Derecho' : 'Tras. Der';
    }
    return full ? TIRE_POSITION_META[pos].fullLabel : TIRE_POSITION_META[pos].shortLabel;
  };

  const renderWheelNode = (pos: TirePosition, extraCls = '') => {
    const tire = activeByPos.get(pos);
    const vis = getStatusVisual(tire);
    const remPct = getTireRemainingPct(tire, kmActual || truck?.km_actual || 0);
    const isSel = effectivePos === pos;
    const isSpare = pos === 'REPUESTO';

    return (
      <button
        key={pos}
        type="button"
        onClick={() => onSelectPosition(pos)}
        title={`${getPositionDisplayLabel(pos, true)}${remPct !== null ? ` · ${remPct}% vida` : ''}`}
        className={`relative rounded-xl border-2 transition-all flex flex-col items-center justify-center overflow-hidden cursor-pointer select-none ${
          isSpare
            ? compact
              ? 'w-[96px] h-[48px] p-1'
              : 'w-[112px] h-[54px] p-1'
            : compact
            ? 'w-[54px] h-[74px] p-1'
            : 'w-[62px] h-[86px] p-1'
        } ${vis.slotCls} ${
          isSel ? 'ring-2 ring-white scale-105 z-20' : 'hover:scale-105 z-10'
        } ${extraCls}`}
      >
        {/* Subtle tire tread grooves pattern */}
        {!tire?.foto_thumb && !isSpare && (
          <div
            className="absolute inset-0 opacity-20 pointer-events-none"
            style={{
              backgroundImage:
                'repeating-linear-gradient(0deg, rgba(255,255,255,0.45) 0px, rgba(255,255,255,0.45) 2px, transparent 2px, transparent 8px)',
            }}
          />
        )}
        {tire?.foto_thumb && (
          <img
            src={tire.foto_thumb}
            alt={getPositionDisplayLabel(pos, false)}
            className="absolute inset-0 w-full h-full object-cover opacity-50 pointer-events-none"
          />
        )}
        <div className="relative z-10 flex flex-col items-center text-center leading-tight">
          <span className="text-[8px] font-extrabold uppercase tracking-tight bg-black/70 text-white px-1 py-0.2 rounded">
            {getPositionDisplayLabel(pos, false)}
          </span>
          {remPct !== null ? (
            <span className="text-xs font-black mt-0.5 drop-shadow">{remPct}%</span>
          ) : (
            <CircleDot className="w-3.5 h-3.5 mt-1 opacity-60" />
          )}
          {tire?.profundidad_mm !== null && tire?.profundidad_mm !== undefined && (
            <span className="text-[9px] font-bold opacity-95 bg-black/55 px-1 rounded mt-0.5">
              {tire.profundidad_mm}mm
            </span>
          )}
          {tire?.foto_thumb && (
            <span className="mt-0.5 text-[7.5px] font-extrabold text-white bg-[#C00A14]/90 px-1 rounded">
              FOTO IA
            </span>
          )}
        </div>
      </button>
    );
  };

  const renderChassisSvg = () => {
    const strokeAccent = spec.isRefrigerated
      ? '#38BDF8'
      : spec.isPanel
      ? '#A3A3A3'
      : '#F59E0B';

    if (spec.isPanel) {
      // === MITSUBISHI PANEL / VAN MONOBODY BLUEPRINT ===
      return (
        <svg
          viewBox="0 0 320 350"
          className="absolute inset-0 w-full h-full pointer-events-none opacity-95"
          preserveAspectRatio="xMidYMid meet"
        >
          <defs>
            <linearGradient id="panelBody" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#1E2430" />
              <stop offset="100%" stopColor="#12161E" />
            </linearGradient>
          </defs>
          {/* Headlights */}
          <ellipse cx="116" cy="24" rx="14" ry="5" fill="#E53935" fillOpacity="0.55" />
          <ellipse cx="204" cy="24" rx="14" ry="5" fill="#E53935" fillOpacity="0.55" />
          {/* Side mirrors */}
          <rect x="82" y="54" width="12" height="16" rx="3" fill="#262B36" stroke="#C00A14" strokeWidth="1.2" />
          <rect x="226" y="54" width="12" height="16" rx="3" fill="#262B36" stroke="#C00A14" strokeWidth="1.2" />
          {/* Monobody aerodynamic van hull */}
          <path
            d="M108 24 Q160 14 212 24 L224 58 L224 264 Q224 276 212 276 L108 276 Q96 276 96 264 L96 58 Z"
            fill="url(#panelBody)"
            stroke="#C00A14"
            strokeWidth="2"
          />
          {/* Windshield */}
          <path
            d="M110 42 Q160 32 210 42 L204 68 Q160 60 116 68 Z"
            fill="#38BDF8"
            fillOpacity="0.25"
            stroke="#38BDF8"
            strokeOpacity="0.7"
            strokeWidth="1.3"
          />
          {/* Roof ribs */}
          <line x1="126" y1="92" x2="126" y2="254" stroke="#334155" strokeWidth="1.5" strokeDasharray="4 4" />
          <line x1="160" y1="88" x2="160" y2="258" stroke="#334155" strokeWidth="1.5" strokeDasharray="4 4" />
          <line x1="194" y1="92" x2="194" y2="254" stroke="#334155" strokeWidth="1.5" strokeDasharray="4 4" />
          {/* Front & rear simple axles */}
          <line x1="62" y1="74" x2="258" y2="74" stroke="#525252" strokeWidth="5" strokeLinecap="round" />
          <line x1="62" y1="226" x2="258" y2="226" stroke="#525252" strokeWidth="5" strokeLinecap="round" />
          <circle cx="160" cy="226" r="8" fill="#1F2937" stroke="#64748B" strokeWidth="1.5" />
          {/* Rear bumper */}
          <rect x="116" y="274" width="88" height="6" rx="3" fill="#C00A14" fillOpacity="0.8" />
          <text x="160" y="156" textAnchor="middle" fill="#94A3B8" fontSize="11" fontWeight="800" letterSpacing="2">
            PANEL VAN
          </text>
          <text x="160" y="172" textAnchor="middle" fill="#64748B" fontSize="8.5" fontWeight="700">
            4×2 SENCILLO · GASOLINA
          </text>
        </svg>
      );
    }

    if (spec.isHoodedCab) {
      // === FORD F-350 / CHEVROLET SILVERADO C3500 HOODED CAB + CAVA/FURGÓN ===
      return (
        <svg
          viewBox="0 0 320 360"
          className="absolute inset-0 w-full h-full pointer-events-none opacity-95"
          preserveAspectRatio="xMidYMid meet"
        >
          {/* Headlights */}
          <ellipse cx="122" cy="14" rx="12" ry="4" fill="#E53935" fillOpacity="0.6" />
          <ellipse cx="198" cy="14" rx="12" ry="4" fill="#E53935" fillOpacity="0.6" />
          {/* Extended Hood (Trompa / Motor delantero) */}
          <path
            d="M114 14 Q160 8 206 14 L212 58 L108 58 Z"
            fill="#1B202B"
            stroke="#C00A14"
            strokeWidth="1.8"
          />
          <line x1="136" y1="18" x2="134" y2="54" stroke="#334155" strokeWidth="1.2" />
          <line x1="184" y1="18" x2="186" y2="54" stroke="#334155" strokeWidth="1.2" />
          {/* Front axle */}
          <line x1="58" y1="68" x2="262" y2="68" stroke="#525252" strokeWidth="5" strokeLinecap="round" />
          {/* Cab + Mirrors */}
          <rect x="84" y="66" width="12" height="16" rx="3" fill="#262B36" stroke="#C00A14" strokeWidth="1.2" />
          <rect x="224" y="66" width="12" height="16" rx="3" fill="#262B36" stroke="#C00A14" strokeWidth="1.2" />
          <rect x="102" y="56" width="116" height="50" rx="10" fill="#171C26" stroke="#C00A14" strokeWidth="1.8" />
          {/* Windshield */}
          <path
            d="M112 62 Q160 56 208 62 L203 78 Q160 73 117 78 Z"
            fill="#38BDF8"
            fillOpacity="0.24"
            stroke="#38BDF8"
            strokeOpacity="0.7"
            strokeWidth="1.2"
          />
          {/* Chassis rails */}
          <line x1="136" y1="106" x2="136" y2="276" stroke="#475569" strokeWidth="4" />
          <line x1="184" y1="106" x2="184" y2="276" stroke="#475569" strokeWidth="4" />
          {/* Rear Cargo Box */}
          <rect
            x="94"
            y="114"
            width="132"
            height="158"
            rx="8"
            fill="#141821"
            fillOpacity="0.92"
            stroke={strokeAccent}
            strokeWidth="1.8"
          />
          <rect x="102" y="122" width="116" height="142" rx="4" fill="none" stroke="#334155" strokeWidth="1" strokeDasharray="5 3" />
          {/* Rear dual axle + heavy differential */}
          <line x1="28" y1="226" x2="292" y2="226" stroke="#525252" strokeWidth="6.5" strokeLinecap="round" />
          <circle cx="160" cy="226" r="11" fill="#1F2937" stroke="#94A3B8" strokeWidth="1.6" />
          <text x="160" y="182" textAnchor="middle" fill="#CBD5E1" fontSize="10.5" fontWeight="800" letterSpacing="1.5">
            CHASIS 350
          </text>
          <text x="160" y="198" textAnchor="middle" fill="#64748B" fontSize="8.5" fontWeight="700">
            CABINA CAPÓ · MOROCHAS
          </text>
        </svg>
      );
    }

    // === CAB-OVER TRUCK BLUEPRINT (CAVA REFRIGERADA / FURGÓN SECO / PESADO 8-10T / NHR) ===
    const isHeavy = spec.variant === 'HEAVY_TRUCK_6W';
    const boxY = 96;
    const boxH = isHeavy ? 182 : 170;

    return (
      <svg
        viewBox="0 0 320 360"
        className="absolute inset-0 w-full h-full pointer-events-none opacity-95"
        preserveAspectRatio="xMidYMid meet"
      >
        {/* Headlights glow */}
        <ellipse cx="116" cy="18" rx="14" ry="5" fill="#E53935" fillOpacity="0.55" />
        <ellipse cx="204" cy="18" rx="14" ry="5" fill="#E53935" fillOpacity="0.55" />
        {/* Side Mirrors */}
        <rect x="82" y="34" width="11" height="18" rx="3" fill="#262B36" stroke="#C00A14" strokeWidth="1.2" />
        <rect x="227" y="34" width="11" height="18" rx="3" fill="#262B36" stroke="#C00A14" strokeWidth="1.2" />
        {/* Flat-Nose Cab-Over */}
        <rect
          x="98"
          y="18"
          width="124"
          height="70"
          rx="14"
          fill="#171C26"
          stroke="#C00A14"
          strokeWidth="2"
        />
        {/* Panoramic Windshield */}
        <path
          d="M110 30 Q160 22 210 30 L204 52 Q160 46 116 52 Z"
          fill="#38BDF8"
          fillOpacity="0.25"
          stroke="#38BDF8"
          strokeOpacity="0.7"
          strokeWidth="1.3"
        />
        {/* Front Axle & Steering Tie Rod */}
        <line x1="60" y1="68" x2="260" y2="68" stroke="#525252" strokeWidth="5.5" strokeLinecap="round" />
        {/* Chassis Rails & Side Fuel Tanks */}
        <line x1="136" y1="88" x2="136" y2={boxY + boxH + 6} stroke="#475569" strokeWidth="4.5" />
        <line x1="184" y1="88" x2="184" y2={boxY + boxH + 6} stroke="#475569" strokeWidth="4.5" />
        {isHeavy && (
          <>
            <rect x="82" y="118" width="10" height="44" rx="3" fill="#334155" stroke="#94A3B8" strokeWidth="1" />
            <rect x="228" y="118" width="10" height="44" rx="3" fill="#334155" stroke="#94A3B8" strokeWidth="1" />
          </>
        )}
        {/* Cargo Box (Cava Refrigerada or Dry Furgón) */}
        <rect
          x="90"
          y={boxY}
          width="140"
          height={boxH}
          rx="9"
          fill="#141821"
          fillOpacity="0.92"
          stroke={strokeAccent}
          strokeWidth="2"
        />
        {/* Refrigerated Thermo-King Evaporator Unit mounted at front of Cava */}
        {spec.isRefrigerated && (
          <g>
            <rect
              x="126"
              y={boxY - 6}
              width="68"
              height="20"
              rx="5"
              fill="#0EA5E9"
              fillOpacity="0.25"
              stroke="#38BDF8"
              strokeWidth="1.5"
            />
            <text x="160" y={boxY + 7} textAnchor="middle" fill="#7DD3FC" fontSize="8" fontWeight="800">
              THERMO FRÍO
            </text>
          </g>
        )}
        {/* Corrugated Structural Ribs */}
        <rect
          x="99"
          y={boxY + 18}
          width="122"
          height={boxH - 28}
          rx="4"
          fill="none"
          stroke="#334155"
          strokeWidth="1"
          strokeDasharray="6 3"
        />
        {/* Rear Axle + Heavy Differential */}
        <line
          x1={spec.isDualRear ? 26 : 60}
          y1="226"
          x2={spec.isDualRear ? 294 : 260}
          y2="226"
          stroke="#525252"
          strokeWidth="6.5"
          strokeLinecap="round"
        />
        <circle cx="160" cy="226" r="11" fill="#1F2937" stroke="#94A3B8" strokeWidth="1.6" />
        <text x="160" y="176" textAnchor="middle" fill="#CBD5E1" fontSize="11" fontWeight="800" letterSpacing="2">
          CODIZULCA
        </text>
        <text x="160" y="192" textAnchor="middle" fill={strokeAccent} fontSize="8.5" fontWeight="800">
          {spec.isRefrigerated ? 'CAVA REFRIGERADA' : 'FURGÓN SECO'}
        </text>
      </svg>
    );
  };

  const hologramBlueprint = (
    <div
      className={`relative rounded-2xl bg-[#0D0F12] text-white border border-neutral-800 overflow-hidden ${
        compact ? 'p-3' : 'p-4 sm:p-5'
      }`}
      style={{
        backgroundImage:
          'radial-gradient(circle at 50% 35%, rgba(192,10,20,0.18), transparent 65%), linear-gradient(rgba(255,255,255,0.03) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,0.03) 1px, transparent 1px)',
        backgroundSize: '100% 100%, 22px 22px, 22px 22px',
      }}
    >
      {/* Blueprint Header with Real Vehicle Specs */}
      <div className="flex flex-wrap items-start justify-between gap-2 mb-2.5">
        <div>
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[10px] font-extrabold uppercase tracking-[0.16em] text-[#E53935]">
              Holograma Técnico
            </span>
            <span
              className={`px-1.5 py-0.5 rounded-md text-[9px] font-extrabold inline-flex items-center gap-1 border ${
                spec.isRefrigerated
                  ? 'bg-sky-500/15 text-sky-300 border-sky-400/40'
                  : 'bg-amber-500/15 text-amber-300 border-amber-400/40'
              }`}
            >
              {spec.isRefrigerated ? (
                <Snowflake className="w-2.5 h-2.5" />
              ) : (
                <Fuel className="w-2.5 h-2.5" />
              )}
              {spec.badge}
            </span>
          </div>
          <div className="text-xs sm:text-sm font-extrabold text-white mt-0.5">
            {placa || 'SIN PLACA'}{' '}
            {(truck?.vehiculo || vehiculo) && (
              <span className="text-neutral-300 font-semibold">
                · {truck?.vehiculo || vehiculo}
              </span>
            )}
          </div>
          <div className="text-[10px] text-neutral-400 font-semibold">{spec.axleSummary}</div>
        </div>
        <div className="text-right text-[10px] text-neutral-300 font-bold">
          <div>
            {monitoredInSpec}/{spec.positions.length} cauchos
          </div>
          {(kmActual || truck?.km_actual || 0) > 0 && (
            <div className="text-emerald-400">
              {(kmActual || truck?.km_actual || 0).toLocaleString()} km
            </div>
          )}
        </div>
      </div>

      {/* Orientation Markers */}
      <div className="flex items-center justify-between text-[9px] font-extrabold uppercase tracking-wider text-neutral-400 px-1 mb-1.5">
        <span>← Lado Chofer (Izq)</span>
        <span className="text-[#E53935]">▲ FRENTE / CABINA</span>
        <span>Lado Copiloto (Der) →</span>
      </div>

      {/* Interactive Truck Chassis + Vehicle-Specific Wheel Positions */}
      <div className="relative mx-auto max-w-[360px] py-2">
        {renderChassisSvg()}

        <div className="relative z-10 flex flex-col items-center gap-6 py-3">
          {/* FRONT AXLE: DELANTERO_IZQ | CABIN | DELANTERO_DER */}
          <div className="w-full flex items-center justify-between px-4 sm:px-6 pt-2">
            {renderWheelNode('DELANTERO_IZQ')}
            <div className="text-[9px] font-extrabold text-neutral-400 uppercase tracking-widest text-center px-2">
              Eje
              <br />
              Delantero
            </div>
            {renderWheelNode('DELANTERO_DER')}
          </div>

          {/* REAR AXLE: 4-WHEEL SINGLE vs 6-WHEEL DUAL MOROCHAS */}
          {spec.isDualRear ? (
            <div className="w-full flex items-center justify-between gap-1 pt-9">
              <div className="flex items-center gap-1">
                {renderWheelNode('TRASERO_IZQ_EXT')}
                {renderWheelNode('TRASERO_IZQ_INT')}
              </div>
              <div className="text-[8px] font-extrabold text-neutral-500 uppercase text-center">
                Morochas
                <br />
                Traseras
              </div>
              <div className="flex items-center gap-1">
                {renderWheelNode('TRASERO_DER_INT')}
                {renderWheelNode('TRASERO_DER_EXT')}
              </div>
            </div>
          ) : (
            <div className="w-full flex items-center justify-between px-4 sm:px-6 pt-9">
              {renderWheelNode('TRASERO_IZQ_EXT')}
              <div className="text-[9px] font-extrabold text-neutral-400 uppercase tracking-widest text-center px-2">
                Eje
                <br />
                Trasero Simple
              </div>
              {renderWheelNode('TRASERO_DER_EXT')}
            </div>
          )}

          {/* SPARE TIRE (REPUESTO) */}
          <div className="pt-2 flex flex-col items-center">{renderWheelNode('REPUESTO')}</div>
        </div>
      </div>

      {/* Color Legend */}
      <div className="mt-2 pt-2.5 border-t border-white/10 flex flex-wrap items-center justify-center gap-3 text-[10px] font-bold text-neutral-300">
        <span className="inline-flex items-center gap-1">
          <span className="w-2.5 h-2.5 rounded-full bg-emerald-400" /> Óptimo
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="w-2.5 h-2.5 rounded-full bg-amber-400" /> Atención
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="w-2.5 h-2.5 rounded-full bg-[#E53935]" /> Cambio Urgente
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="w-2.5 h-2.5 rounded-full border border-dashed border-neutral-500" /> Sin
          foto
        </span>
      </div>
    </div>
  );

  if (compact) {
    return hologramBlueprint;
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
      <div className="lg:col-span-6">{hologramBlueprint}</div>

      {/* Right Side: Selected Wheel Photo & AI Diagnosis Inspector */}
      <div className="lg:col-span-6 bg-white rounded-2xl border border-neutral-200 shadow-xs p-4 sm:p-5 flex flex-col justify-between gap-4">
        <div className="space-y-3">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <div className="text-[10px] font-extrabold uppercase tracking-wider text-neutral-500">
                Posición Seleccionada en Holograma
              </div>
              <h4 className="text-base font-extrabold text-[#0D0F12]">
                {getPositionDisplayLabel(effectivePos, true)}
              </h4>
            </div>
            <span
              className={`px-2.5 py-1 rounded-full border text-[10px] font-extrabold ${selectedVis.badgeCls}`}
            >
              {selectedVis.label}
            </span>
          </div>

          {selectedTire ? (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-center">
                <div className="sm:col-span-5">
                  {selectedTire.foto_thumb ? (
                    <div className="relative rounded-xl overflow-hidden border border-neutral-200 bg-neutral-900 aspect-square">
                      <img
                        src={selectedTire.foto_thumb}
                        alt={getPositionDisplayLabel(effectivePos, true)}
                        className="w-full h-full object-cover"
                      />
                      <span className="absolute bottom-1.5 left-1.5 px-2 py-0.5 rounded-md bg-black/75 text-white text-[9px] font-extrabold inline-flex items-center gap-1">
                        {selectedTire.origen === 'CHOFER_APP' ? (
                          <>
                            <Smartphone className="w-2.5 h-2.5 text-emerald-400" />
                            App Chofer
                          </>
                        ) : (
                          <>
                            <Monitor className="w-2.5 h-2.5 text-amber-400" />
                            Oficina / Taller
                          </>
                        )}
                      </span>
                    </div>
                  ) : (
                    <div className="rounded-xl border-2 border-dashed border-neutral-300 bg-neutral-50 aspect-square flex flex-col items-center justify-center text-center p-3 text-neutral-400">
                      <Camera className="w-7 h-7 mb-1 opacity-60" />
                      <span className="text-[11px] font-bold">Sin foto cargada</span>
                      <span className="text-[10px]">Sube una foto para análisis IA</span>
                    </div>
                  )}
                </div>

                <div className="sm:col-span-7 space-y-2.5 text-xs">
                  <div className="grid grid-cols-2 gap-2">
                    <div className="rounded-xl bg-neutral-50 border border-neutral-200 p-2.5">
                      <div className="text-[10px] font-bold uppercase text-neutral-500">
                        Vida Restante
                      </div>
                      <div className="text-xl font-black text-[#0D0F12]">
                        {selectedRemaining !== null ? `${selectedRemaining}%` : '—'}
                      </div>
                    </div>
                    <div className="rounded-xl bg-neutral-50 border border-neutral-200 p-2.5">
                      <div className="text-[10px] font-bold uppercase text-neutral-500">
                        Profundidad
                      </div>
                      <div className="text-xl font-black text-[#C00A14]">
                        {selectedTire.profundidad_mm !== null
                          ? `${selectedTire.profundidad_mm} mm`
                          : '—'}
                      </div>
                    </div>
                  </div>

                  {selectedRemaining !== null && (
                    <div>
                      <div className="flex justify-between text-[10px] font-bold mb-1 text-neutral-600">
                        <span>Durabilidad estimada</span>
                        <span>{selectedRemaining}% restante</span>
                      </div>
                      <div className="w-full h-2.5 rounded-full bg-neutral-200 overflow-hidden">
                        <div
                          className={`h-full rounded-full ${
                            selectedRemaining <= 25
                              ? 'bg-[#C00A14]'
                              : selectedRemaining <= 50
                              ? 'bg-amber-500'
                              : 'bg-emerald-600'
                          }`}
                          style={{ width: `${selectedRemaining}%` }}
                        />
                      </div>
                    </div>
                  )}

                  <div className="text-[11px] text-neutral-600 space-y-0.5">
                    <div>
                      <b>Marca / Medida:</b> {selectedTire.marca_medida || 'Estándar'}
                    </div>
                    {selectedTire.patron_desgaste && (
                      <div>
                        <b>Patrón IA:</b> {selectedTire.patron_desgaste.replace(/_/g, ' ')}
                      </div>
                    )}
                    {selectedTire.riesgo_foranea && (
                      <div>
                        <b>Aptitud Carretera:</b>{' '}
                        <span
                          className={`font-extrabold ${
                            selectedTire.riesgo_foranea === 'NO_RODAR'
                              ? 'text-[#C00A14]'
                              : selectedTire.riesgo_foranea === 'SOLO_URBANO'
                              ? 'text-amber-700'
                              : 'text-emerald-700'
                          }`}
                        >
                          {selectedTire.riesgo_foranea.replace(/_/g, ' ')}
                        </span>
                      </div>
                    )}
                    {selectedTire.inspeccionado_por && (
                      <div>
                        <b>Reportado por:</b> {selectedTire.inspeccionado_por}
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {(selectedTire.diagnostico_ia || selectedTire.notas) && (
                <div className="rounded-xl bg-neutral-900 text-neutral-100 p-3 text-xs space-y-1">
                  <div className="text-[10px] font-extrabold uppercase tracking-wider text-amber-300 flex items-center gap-1">
                    <Sparkles className="w-3.5 h-3.5" />
                    Diagnóstico IA / Observaciones Técnicas
                  </div>
                  <p className="leading-relaxed text-neutral-200">
                    {selectedTire.diagnostico_ia || selectedTire.notas}
                  </p>
                </div>
              )}
            </>
          ) : (
            <div className="rounded-2xl border-2 border-dashed border-neutral-200 bg-neutral-50 p-6 text-center space-y-2">
              <div className="w-11 h-11 rounded-2xl bg-red-50 text-[#C00A14] mx-auto flex items-center justify-center">
                <Camera className="w-6 h-6" />
              </div>
              <div className="font-extrabold text-sm text-[#0D0F12]">
                Posición aún sin foto ni inspección
              </div>
              <p className="text-xs text-neutral-500 max-w-sm mx-auto">
                Cuando el chofer tome una foto de este caucho desde la <b>App Móvil</b> (o desde
                aquí en oficina), la IA calculará automáticamente los <b>mm de banda</b> y la{' '}
                <b>vida útil restante (%)</b> y la ubicará en esta posición exacta del vehículo.
              </p>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-neutral-200">
          <div className="text-[11px] font-semibold text-neutral-500 flex items-center gap-1.5">
            {selectedTire?.estado === 'CAMBIO_URGENTE' ? (
              <>
                <ShieldAlert className="w-4 h-4 text-[#C00A14]" />
                <span className="text-[#C00A14] font-bold">Requiere reemplazo prioritario</span>
              </>
            ) : selectedTire?.estado === 'ATENCION' ? (
              <>
                <AlertTriangle className="w-4 h-4 text-amber-600" />
                <span className="text-amber-800 font-bold">Programar rotación o cambio pronto</span>
              </>
            ) : selectedTire ? (
              <>
                <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                <span className="text-emerald-800 font-bold">Neumático en condición operativa</span>
              </>
            ) : (
              <span>Toca cualquier caucho del holograma para inspeccionar</span>
            )}
          </div>

          {onInspectPosition && (
            <button
              type="button"
              onClick={() => onInspectPosition(effectivePos, selectedTire)}
              className="px-3.5 py-2 rounded-xl bg-[#C00A14] hover:bg-[#9B070F] text-white text-xs font-extrabold flex items-center gap-1.5 shadow-sm cursor-pointer"
            >
              <Camera className="w-3.5 h-3.5" />
              {selectedTire ? 'Actualizar con Foto IA' : 'Subir Foto y Analizar con IA'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
