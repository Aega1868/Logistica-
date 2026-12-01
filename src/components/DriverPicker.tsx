import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Search, UserCheck, UserPlus, X } from 'lucide-react';
import type { EnrChofer } from '../types';

interface DriverPickerProps {
  drivers: EnrChofer[];
  selectedDriverId?: number | null;
  selectedDriverName: string;
  assignedDriversInSim: Map<string, string>; // UPPER(nombre) -> RUTA-ID
  currentRouteId: string;
  truckHabitualDriver?: string;
  disabled?: boolean;
  defaultOnlyAvailable?: boolean;
  onSelect: (driver: { id: number | null; nombre: string }) => void;
}

function normSearch(text: string): string {
  return String(text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .trim();
}

const STATUS_DOT: Record<EnrChofer['estado'], string> = {
  DISPONIBLE: 'bg-emerald-500',
  EN_RUTA: 'bg-blue-500',
  PERMISO: 'bg-amber-500',
  INACTIVO: 'bg-neutral-400',
};

const STATUS_BADGE: Record<EnrChofer['estado'], string> = {
  DISPONIBLE: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  EN_RUTA: 'bg-blue-50 text-blue-800 border-blue-200',
  PERMISO: 'bg-amber-50 text-amber-800 border-amber-200',
  INACTIVO: 'bg-neutral-100 text-neutral-600 border-neutral-200',
};

export const DriverPicker: React.FC<DriverPickerProps> = ({
  drivers,
  selectedDriverId,
  selectedDriverName,
  assignedDriversInSim,
  currentRouteId,
  truckHabitualDriver,
  disabled = false,
  defaultOnlyAvailable = false,
  onSelect,
}) => {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [onlyAvailable, setOnlyAvailable] = useState(defaultOnlyAvailable);
  const ref = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onOutside = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onOutside);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onOutside);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  useEffect(() => {
    if (open) {
      setTimeout(() => inputRef.current?.focus(), 20);
    } else {
      setQuery('');
    }
  }, [open]);

  const activeDrivers = useMemo(() => drivers.filter((d) => d.activo !== false), [drivers]);

  const selectedObj = useMemo(() => {
    if (selectedDriverId) {
      const byId = activeDrivers.find((d) => d.id === selectedDriverId);
      if (byId) return byId;
    }
    const target = normSearch(selectedDriverName);
    if (!target) return null;
    return activeDrivers.find((d) => normSearch(d.nombre) === target) || null;
  }, [activeDrivers, selectedDriverId, selectedDriverName]);

  const conflictRoute = useMemo(() => {
    const key = normSearch(selectedDriverName);
    if (!key || key === 'SIN CHOFER') return null;
    const usedBy = assignedDriversInSim.get(key);
    return usedBy && usedBy !== currentRouteId ? usedBy : null;
  }, [assignedDriversInSim, currentRouteId, selectedDriverName]);

  const filteredDrivers = useMemo(() => {
    const q = normSearch(query);
    const habNorm = normSearch(truckHabitualDriver || '');
    return activeDrivers
      .filter((d) => {
        if (onlyAvailable) {
          const usedBy = assignedDriversInSim.get(normSearch(d.nombre));
          const usedByOther = usedBy && usedBy !== currentRouteId;
          if (d.estado !== 'DISPONIBLE' || usedByOther) return false;
        }
        if (!q) return true;
        return (
          normSearch(d.nombre).includes(q) ||
          normSearch(d.codigo).includes(q) ||
          normSearch(d.cedula).includes(q) ||
          normSearch(d.telefono).includes(q) ||
          normSearch(d.placa_habitual || '').includes(q)
        );
      })
      .sort((a, b) => {
        // Put habitual driver of the truck first, then DISPONIBLE, then alphabetical
        const aHab = habNorm && normSearch(a.nombre) === habNorm ? 1 : 0;
        const bHab = habNorm && normSearch(b.nombre) === habNorm ? 1 : 0;
        if (aHab !== bHab) return bHab - aHab;
        const aDisp = a.estado === 'DISPONIBLE' ? 1 : 0;
        const bDisp = b.estado === 'DISPONIBLE' ? 1 : 0;
        if (aDisp !== bDisp) return bDisp - aDisp;
        return a.nombre.localeCompare(b.nombre);
      });
  }, [activeDrivers, assignedDriversInSim, currentRouteId, onlyAvailable, query, truckHabitualDriver]);

  const cleanDisplay =
    selectedDriverName && selectedDriverName !== 'SIN CHOFER'
      ? selectedDriverName
      : 'Asignar chofer de plantilla...';

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        disabled={disabled}
        onClick={() => setOpen((v) => !v)}
        className={`w-full px-2.5 py-1.5 rounded-lg border bg-white text-left flex items-center justify-between gap-1.5 transition cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed ${
          conflictRoute
            ? 'border-amber-400 bg-amber-50/40'
            : selectedObj
            ? 'border-neutral-300 hover:border-[#C00A14]'
            : 'border-dashed border-neutral-400 hover:border-[#C00A14]'
        }`}
      >
        <div className="flex items-center gap-1.5 min-w-0">
          <span
            className={`w-2 h-2 rounded-full shrink-0 ${
              selectedObj ? STATUS_DOT[selectedObj.estado] : 'bg-neutral-300'
            }`}
          />
          <span className="text-xs font-extrabold text-[#0D0F12] truncate">
            {selectedObj ? `${selectedObj.codigo} · ${selectedObj.nombre}` : cleanDisplay}
          </span>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          {conflictRoute && (
            <span
              className="px-1.5 py-0.2 rounded bg-amber-100 text-amber-900 text-[9px] font-extrabold"
              title={`También asignado en ${conflictRoute}`}
            >
              Dup. {conflictRoute}
            </span>
          )}
          <ChevronDown
            className={`w-3.5 h-3.5 text-neutral-500 transition-transform ${
              open ? 'rotate-180' : ''
            }`}
          />
        </div>
      </button>

      {open && (
        <div className="absolute z-50 mt-1.5 right-0 w-80 max-w-[90vw] bg-white rounded-2xl border border-neutral-200 shadow-2xl overflow-hidden">
          <div className="p-2.5 bg-[#0D0F12] text-white flex items-center justify-between">
            <span className="text-[11px] font-extrabold flex items-center gap-1.5">
              <UserCheck className="w-3.5 h-3.5 text-[#E53935]" />
              Plantilla Choferes Codizulca (
              {activeDrivers.length >= 70 ? activeDrivers.length : `${activeDrivers.length}/70`})
            </span>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="text-neutral-400 hover:text-white cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="p-2 border-b border-neutral-200 bg-neutral-50 space-y-1.5">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-neutral-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                ref={inputRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Buscar nombre, CHF-001, cédula o placa..."
                className="w-full pl-8 pr-7 py-1.5 rounded-xl border border-neutral-300 bg-white text-xs text-[#0D0F12] focus:outline-none focus:border-[#C00A14]"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-neutral-400 hover:text-neutral-700 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <div className="flex items-center justify-between gap-2 text-[11px]">
              <label className="inline-flex items-center gap-1.5 font-bold text-neutral-700 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={onlyAvailable}
                  onChange={(e) => setOnlyAvailable(e.target.checked)}
                  className="accent-[#C00A14]"
                />
                Solo disponibles y libres hoy
              </label>
              <span className="text-neutral-500 font-semibold">{filteredDrivers.length} visibles</span>
            </div>
          </div>

          <div className="max-h-64 overflow-y-auto divide-y divide-neutral-100">
            {filteredDrivers.map((d) => {
              const isSelected =
                (selectedObj && selectedObj.id === d.id) ||
                normSearch(d.nombre) === normSearch(selectedDriverName);
              const usedBy = assignedDriversInSim.get(normSearch(d.nombre));
              const usedByOther = usedBy && usedBy !== currentRouteId ? usedBy : null;
              const isHabitual =
                Boolean(truckHabitualDriver) &&
                normSearch(d.nombre) === normSearch(truckHabitualDriver || '');

              return (
                <button
                  key={`${d.id}-${d.codigo}`}
                  type="button"
                  onClick={() => {
                    onSelect({ id: d.id > 0 ? d.id : null, nombre: d.nombre });
                    setOpen(false);
                  }}
                  className={`w-full px-3 py-2 text-left text-xs flex items-center justify-between gap-2 transition cursor-pointer ${
                    isSelected ? 'bg-red-50/70' : 'hover:bg-neutral-50'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="font-mono text-[10px] font-bold text-neutral-500">
                        {d.codigo}
                      </span>
                      <span className="font-extrabold text-[#0D0F12] truncate">{d.nombre}</span>
                      {isHabitual && (
                        <span className="px-1.5 py-0.2 rounded bg-neutral-900 text-white text-[9px] font-bold shrink-0">
                          Habitual
                        </span>
                      )}
                    </div>
                    <div className="text-[10px] text-neutral-500 flex items-center gap-1.5 mt-0.5">
                      {d.placa_habitual && <span>Placa: {d.placa_habitual}</span>}
                      {d.telefono && <span>· {d.telefono}</span>}
                      {usedByOther && (
                        <span className="text-amber-800 font-bold">· Ya en {usedByOther}</span>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <span
                      className={`px-1.5 py-0.5 rounded-full border text-[9px] font-extrabold ${
                        STATUS_BADGE[d.estado]
                      }`}
                    >
                      {d.estado}
                    </span>
                    {isSelected && <Check className="w-3.5 h-3.5 text-[#C00A14]" />}
                  </div>
                </button>
              );
            })}

            {query.trim().length >= 3 && (
              <button
                type="button"
                onClick={() => {
                  onSelect({ id: null, nombre: query.trim().toUpperCase() });
                  setOpen(false);
                }}
                className="w-full px-3 py-2.5 text-left text-xs bg-neutral-50 hover:bg-red-50 text-[#C00A14] font-extrabold flex items-center gap-1.5 cursor-pointer"
              >
                <UserPlus className="w-3.5 h-3.5 shrink-0" />
                Asignar chofer eventual: &ldquo;{query.trim().toUpperCase()}&rdquo;
              </button>
            )}

            {filteredDrivers.length === 0 && query.trim().length < 3 && (
              <div className="px-3 py-6 text-center text-xs text-neutral-500">
                No hay choferes disponibles con ese criterio.
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
