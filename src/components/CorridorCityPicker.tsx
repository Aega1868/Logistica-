import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeftRight, ChevronDown, MapPin, Navigation, Search, X } from 'lucide-react';
import {
  estimateCityPairRoadKm,
  formatCorridorLabel,
  parseCorridorLabel,
  REGION_LABELS,
  VENEZUELA_CITIES,
  type VenezuelaCityOption,
  type VenezuelaRegion,
} from '../data/venezuelaCities';

interface CorridorCityPickerProps {
  value: string;
  onChange: (formattedCorridor: string, meta?: { origin: string; destination: string; roundTrip: boolean; approxKm: number }) => void;
  compact?: boolean;
  dark?: boolean;
  label?: string;
}

const REGION_BADGE: Record<VenezuelaRegion, string> = {
  OCCIDENTE: 'bg-red-50 text-[#C00A14] border-red-200',
  CENTRO: 'bg-sky-50 text-sky-800 border-sky-200',
  CAPITAL: 'bg-amber-50 text-amber-900 border-amber-200',
};

function norm(s: string): string {
  return String(s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .trim();
}

interface CityComboProps {
  placeholder: string;
  value: string;
  onSelect: (cityName: string) => void;
  compact?: boolean;
  dark?: boolean;
  fieldLabel: string;
}

const CityComboInput: React.FC<CityComboProps> = ({
  placeholder,
  value,
  onSelect,
  compact = false,
  dark = false,
  fieldLabel,
}) => {
  const [open, setOpen] = useState(false);
  const [regionTab, setRegionTab] = useState<'ALL' | VenezuelaRegion>('ALL');
  const [filterQuery, setFilterQuery] = useState('');
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onOutside = (ev: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(ev.target as Node)) {
        setOpen(false);
        setFilterQuery('');
      }
    };
    document.addEventListener('mousedown', onOutside);
    return () => document.removeEventListener('mousedown', onOutside);
  }, [open]);

  const filteredByRegion = useMemo(() => {
    const q = norm(filterQuery);
    const list = VENEZUELA_CITIES.filter((c) => {
      if (regionTab !== 'ALL' && c.region !== regionTab) return false;
      if (!q) return true;
      return (
        norm(c.name).includes(q) ||
        norm(c.state).includes(q) ||
        norm(c.code).includes(q) ||
        norm(c.region).includes(q)
      );
    });
    const grouped: Record<VenezuelaRegion, VenezuelaCityOption[]> = {
      OCCIDENTE: [],
      CENTRO: [],
      CAPITAL: [],
    };
    list.forEach((c) => grouped[c.region].push(c));
    return grouped;
  }, [filterQuery, regionTab]);

  const totalMatches =
    filteredByRegion.OCCIDENTE.length +
    filteredByRegion.CENTRO.length +
    filteredByRegion.CAPITAL.length;

  return (
    <div ref={containerRef} className="relative flex-1 min-w-0">
      <label
        className={`block text-[10px] font-extrabold uppercase mb-1 ${
          dark ? 'text-neutral-300' : 'text-neutral-500'
        }`}
      >
        {fieldLabel}
      </label>
      <div className="relative">
        <MapPin
          className={`w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none ${
            dark ? 'text-[#E53935]' : 'text-[#C00A14]'
          }`}
        />
        <input
          type="text"
          value={value}
          onFocus={() => {
            setFilterQuery('');
            setOpen(true);
          }}
          onChange={(e) => {
            onSelect(e.target.value);
            setFilterQuery(e.target.value);
            if (!open) setOpen(true);
          }}
          placeholder={placeholder}
          className={`w-full pl-8 pr-12 rounded-xl border font-bold focus:outline-none focus:border-[#C00A14] ${
            compact ? 'py-1.5 text-xs' : 'py-2 text-xs sm:text-sm'
          } bg-white text-[#0D0F12] border-neutral-300`}
        />
        <div className="absolute right-2 top-1/2 -translate-y-1/2 flex items-center gap-0.5">
          {value && (
            <button
              type="button"
              onClick={() => {
                onSelect('');
                setFilterQuery('');
                setOpen(true);
              }}
              className="p-0.5 text-neutral-400 hover:text-[#C00A14] cursor-pointer"
              title="Limpiar ciudad"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              setFilterQuery('');
              setOpen((v) => !v);
            }}
            className="p-0.5 text-neutral-500 hover:text-[#0D0F12] cursor-pointer"
            title="Ver ciudades por región"
          >
            <ChevronDown className={`w-3.5 h-3.5 transition ${open ? 'rotate-180' : ''}`} />
          </button>
        </div>
      </div>

      {open && (
        <div className="absolute left-0 right-0 mt-1.5 z-50 bg-white rounded-2xl border border-neutral-200 shadow-2xl overflow-hidden min-w-[280px]">
          {/* Region Filter Pills (Todas / Occidente / Centro / Capital) */}
          <div className="p-2 bg-[#0D0F12] text-white space-y-2">
            <div className="flex flex-wrap items-center gap-1">
              {(
                [
                  { id: 'ALL', label: `Todas (${VENEZUELA_CITIES.length})` },
                  {
                    id: 'OCCIDENTE',
                    label: `Occidente (${VENEZUELA_CITIES.filter((c) => c.region === 'OCCIDENTE').length})`,
                  },
                  {
                    id: 'CENTRO',
                    label: `Centro (${VENEZUELA_CITIES.filter((c) => c.region === 'CENTRO').length})`,
                  },
                  {
                    id: 'CAPITAL',
                    label: `Capital (${VENEZUELA_CITIES.filter((c) => c.region === 'CAPITAL').length})`,
                  },
                ] as const
              ).map((r) => (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => {
                    setRegionTab(r.id);
                    setFilterQuery('');
                  }}
                  className={`px-2 py-1 rounded-lg text-[10px] font-extrabold transition cursor-pointer ${
                    regionTab === r.id
                      ? 'bg-[#C00A14] text-white shadow-xs'
                      : 'bg-white/10 text-neutral-300 hover:bg-white/20'
                  }`}
                >
                  {r.label}
                </button>
              ))}
            </div>

            {/* Dedicated Smart Search Bar INSIDE the city menu */}
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-neutral-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={filterQuery}
                onChange={(e) => setFilterQuery(e.target.value)}
                placeholder="Buscar ciudad, estado o código (ej. Caracas, Barquisimeto, VLN)..."
                className="w-full pl-8 pr-7 py-1.5 rounded-lg bg-white text-[#0D0F12] text-xs font-semibold placeholder:text-neutral-400 focus:outline-none focus:ring-2 focus:ring-[#C00A14]"
              />
              {filterQuery && (
                <button
                  type="button"
                  onClick={() => setFilterQuery('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-neutral-400 hover:text-[#0D0F12] cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          <div className="max-h-64 overflow-y-auto divide-y divide-neutral-100">
            {(['OCCIDENTE', 'CENTRO', 'CAPITAL'] as VenezuelaRegion[]).map((reg) => {
              const items = filteredByRegion[reg];
              if (items.length === 0) return null;
              return (
                <div key={reg} className="py-1">
                  <div className="px-3 py-1 text-[10px] font-extrabold uppercase tracking-wider text-neutral-500 bg-neutral-50">
                    {REGION_LABELS[reg]}
                  </div>
                  {items.map((city) => {
                    const isSelected = norm(city.name) === norm(value);
                    return (
                      <button
                        key={city.code}
                        type="button"
                        onClick={() => {
                          onSelect(city.name);
                          setFilterQuery('');
                          setOpen(false);
                        }}
                        className={`w-full px-3 py-1.5 text-left flex items-center justify-between gap-2 text-xs hover:bg-red-50/70 transition cursor-pointer ${
                          isSelected ? 'bg-red-50 font-extrabold text-[#C00A14]' : 'text-[#0D0F12]'
                        }`}
                      >
                        <div className="min-w-0 truncate">
                          <span className="font-bold">{city.name}</span>
                          <span className="text-[10px] text-neutral-500 ml-1.5">{city.state}</span>
                        </div>
                        <span
                          className={`px-1.5 py-0.5 rounded-md border text-[9px] font-extrabold shrink-0 ${
                            REGION_BADGE[city.region]
                          }`}
                        >
                          {city.code}
                        </span>
                      </button>
                    );
                  })}
                </div>
              );
            })}

            {totalMatches === 0 && (filterQuery.trim() || value.trim()) && (
              <button
                type="button"
                onClick={() => {
                  const customVal = (filterQuery || value).trim();
                  if (customVal) onSelect(customVal);
                  setFilterQuery('');
                  setOpen(false);
                }}
                className="w-full p-3 text-left text-xs text-[#0D0F12] hover:bg-neutral-50 flex items-center gap-2 cursor-pointer"
              >
                <Search className="w-3.5 h-3.5 text-[#C00A14]" />
                <span>
                  Usar ciudad/destino personalizado: <b>"{(filterQuery || value).trim()}"</b>
                </span>
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export const CorridorCityPicker: React.FC<CorridorCityPickerProps> = ({
  value,
  onChange,
  compact = false,
  dark = false,
  label,
}) => {
  const parsed = useMemo(() => parseCorridorLabel(value), [value]);
  const [origin, setOrigin] = useState(parsed.origin || 'Maracaibo');
  const [destination, setDestination] = useState(parsed.destination || '');
  const [roundTrip, setRoundTrip] = useState(parsed.roundTrip);

  // Sync external changes cleanly
  useEffect(() => {
    const p = parseCorridorLabel(value);
    if (p.isStructured) {
      setOrigin(p.origin);
      setDestination(p.destination);
      setRoundTrip(p.roundTrip);
    }
  }, [value]);

  const emit = (nextOrigin: string, nextDest: string, nextRound: boolean) => {
    const formatted = formatCorridorLabel(nextOrigin, nextDest, nextRound);
    const approxKm = estimateCityPairRoadKm(nextOrigin, nextDest, nextRound);
    onChange(formatted, {
      origin: nextOrigin,
      destination: nextDest,
      roundTrip: nextRound,
      approxKm,
    });
  };

  const approxKm = useMemo(
    () => (origin && destination ? estimateCityPairRoadKm(origin, destination, roundTrip) : 0),
    [origin, destination, roundTrip]
  );

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        {label && (
          <span
            className={`text-[10px] font-extrabold uppercase tracking-wider flex items-center gap-1 ${
              dark ? 'text-neutral-300' : 'text-neutral-600'
            }`}
          >
            <Navigation className="w-3 h-3 text-[#C00A14]" />
            {label}
          </span>
        )}
        <div className="flex items-center gap-1.5 ml-auto">
          <div
            className={`inline-flex rounded-lg p-0.5 border text-[10px] font-extrabold ${
              dark
                ? 'bg-white/10 border-white/20 text-neutral-300'
                : 'bg-neutral-100 border-neutral-200 text-neutral-600'
            }`}
          >
            <button
              type="button"
              onClick={() => {
                setRoundTrip(true);
                emit(origin, destination, true);
              }}
              className={`px-2 py-0.5 rounded-md transition cursor-pointer ${
                roundTrip ? 'bg-[#C00A14] text-white shadow-xs' : ''
              }`}
            >
              Ida y Vuelta
            </button>
            <button
              type="button"
              onClick={() => {
                setRoundTrip(false);
                emit(origin, destination, false);
              }}
              className={`px-2 py-0.5 rounded-md transition cursor-pointer ${
                !roundTrip ? 'bg-[#0D0F12] text-white shadow-xs' : ''
              }`}
            >
              Solo Ida
            </button>
          </div>
          {approxKm > 0 && (
            <span
              className={`px-2 py-0.5 rounded-lg text-[10px] font-extrabold ${
                dark
                  ? 'bg-emerald-500/20 text-emerald-300'
                  : 'bg-emerald-50 text-emerald-800 border border-emerald-200'
              }`}
            >
              ~{approxKm.toLocaleString()} km
            </span>
          )}
        </div>
      </div>

      {/* Airline-style Origin ⇄ Destination Row */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-end gap-2">
        <CityComboInput
          fieldLabel="Origen (Texto libre o lista)"
          placeholder="Ej. Maracaibo"
          value={origin}
          onSelect={(val) => {
            setOrigin(val);
            emit(val, destination, roundTrip);
          }}
          compact={compact}
          dark={dark}
        />

        <button
          type="button"
          onClick={() => {
            const nextO = destination || 'Valencia';
            const nextD = origin || 'Maracaibo';
            setOrigin(nextO);
            setDestination(nextD);
            emit(nextO, nextD, roundTrip);
          }}
          className={`self-center sm:self-end mb-0.5 p-2 rounded-xl border transition cursor-pointer shrink-0 ${
            dark
              ? 'bg-white/10 border-white/20 text-white hover:bg-[#C00A14]'
              : 'bg-neutral-100 border-neutral-300 text-[#0D0F12] hover:bg-[#0D0F12] hover:text-white'
          }`}
          title="Intercambiar Origen y Destino"
        >
          <ArrowLeftRight className="w-4 h-4" />
        </button>

        <CityComboInput
          fieldLabel="Destino (Occidente · Centro · Capital)"
          placeholder="Ej. Valencia, Caracas, Barquisimeto..."
          value={destination}
          onSelect={(val) => {
            setDestination(val);
            emit(origin, val, roundTrip);
          }}
          compact={compact}
          dark={dark}
        />
      </div>
    </div>
  );
};
