import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Search, X } from 'lucide-react';

export interface MultiSelectOption {
  value: string;
  label: string;
  sublabel?: string;
  count?: number;
  dotColor?: string;
}

interface MultiSelectDropdownProps {
  label: string;
  options: MultiSelectOption[];
  selected: string[];
  onChange: (next: string[]) => void;
  placeholder?: string;
  searchPlaceholder?: string;
  icon?: React.ReactNode;
  align?: 'left' | 'right';
  className?: string;
}

function normSearch(text: string): string {
  return String(text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .trim();
}

export const MultiSelectDropdown: React.FC<MultiSelectDropdownProps> = ({
  label,
  options,
  selected,
  onChange,
  placeholder,
  searchPlaceholder = 'Buscar opción...',
  icon,
  align = 'left',
  className = '',
}) => {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const containerRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const selectedSet = useMemo(() => new Set(selected), [selected]);

  useEffect(() => {
    if (!open) return;
    const onOutsideClick = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onOutsideClick);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onOutsideClick);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  useEffect(() => {
    if (open) {
      setTimeout(() => inputRef.current?.focus(), 20);
    } else {
      setQuery('');
    }
  }, [open]);

  const filteredOptions = useMemo(() => {
    const q = normSearch(query);
    if (!q) return options;
    return options.filter(
      (opt) =>
        normSearch(opt.label).includes(q) ||
        normSearch(opt.value).includes(q) ||
        (opt.sublabel && normSearch(opt.sublabel).includes(q))
    );
  }, [options, query]);

  const toggleValue = (val: string) => {
    if (selectedSet.has(val)) {
      onChange(selected.filter((x) => x !== val));
    } else {
      onChange([...selected, val]);
    }
  };

  const selectAllFiltered = () => {
    const next = new Set(selected);
    filteredOptions.forEach((o) => next.add(o.value));
    onChange(Array.from(next));
  };

  const clearSelection = (e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    onChange([]);
  };

  const triggerText = useMemo(() => {
    if (selected.length === 0) return placeholder || label;
    if (selected.length === 1) {
      const found = options.find((o) => o.value === selected[0]);
      return found ? found.label : selected[0];
    }
    return `${label}: ${selected.length} selec.`;
  }, [label, options, placeholder, selected]);

  const isActive = selected.length > 0;

  return (
    <div ref={containerRef} className={`relative inline-block ${className}`}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className={`w-full min-h-[36px] px-2.5 py-1.5 rounded-xl border text-xs font-bold flex items-center justify-between gap-1.5 transition cursor-pointer select-none ${
          isActive
            ? 'bg-red-50/90 border-[#C00A14] text-[#0D0F12] shadow-xs'
            : 'bg-white border-neutral-300 text-neutral-700 hover:border-[#0D0F12]'
        }`}
      >
        <span className="flex items-center gap-1.5 min-w-0 truncate">
          {icon && <span className="shrink-0 text-[#C00A14]">{icon}</span>}
          <span className="truncate">{triggerText}</span>
        </span>
        <span className="flex items-center gap-1 shrink-0">
          {isActive && (
            <span
              role="button"
              tabIndex={-1}
              onClick={clearSelection}
              title="Limpiar filtro"
              className="p-0.5 rounded-full bg-[#C00A14] text-white hover:bg-[#9B070F]"
            >
              <X className="w-2.5 h-2.5" />
            </span>
          )}
          <ChevronDown
            className={`w-3.5 h-3.5 text-neutral-500 transition-transform ${
              open ? 'rotate-180' : ''
            }`}
          />
        </span>
      </button>

      {open && (
        <div
          className={`absolute z-50 mt-1.5 w-64 sm:w-72 bg-white rounded-2xl border border-neutral-200 shadow-2xl overflow-hidden ${
            align === 'right' ? 'right-0' : 'left-0'
          }`}
        >
          {/* Search box inside dropdown */}
          <div className="p-2 border-b border-neutral-200 bg-neutral-50 space-y-1.5">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-neutral-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                ref={inputRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={searchPlaceholder}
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

            <div className="flex items-center justify-between text-[11px] px-0.5">
              <button
                type="button"
                onClick={selectAllFiltered}
                className="font-bold text-[#C00A14] hover:underline cursor-pointer"
              >
                Seleccionar {query ? 'visibles' : 'todos'} ({filteredOptions.length})
              </button>
              {selected.length > 0 && (
                <button
                  type="button"
                  onClick={() => onChange([])}
                  className="font-bold text-neutral-500 hover:text-[#0D0F12] hover:underline cursor-pointer"
                >
                  Limpiar ({selected.length})
                </button>
              )}
            </div>
          </div>

          {/* Options list */}
          <div className="max-h-60 overflow-y-auto divide-y divide-neutral-100">
            {filteredOptions.map((opt) => {
              const checked = selectedSet.has(opt.value);
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => toggleValue(opt.value)}
                  className={`w-full px-3 py-2 text-left text-xs flex items-center justify-between gap-2 transition cursor-pointer ${
                    checked ? 'bg-red-50/60 hover:bg-red-50' : 'hover:bg-neutral-50'
                  }`}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className={`w-4 h-4 rounded-md border flex items-center justify-center shrink-0 transition ${
                        checked
                          ? 'bg-[#C00A14] border-[#C00A14] text-white'
                          : 'border-neutral-300 bg-white'
                      }`}
                    >
                      {checked && <Check className="w-3 h-3 stroke-[3]" />}
                    </span>
                    {opt.dotColor && (
                      <span className={`w-2 h-2 rounded-full shrink-0 ${opt.dotColor}`} />
                    )}
                    <div className="min-w-0">
                      <div className="font-bold text-[#0D0F12] truncate">{opt.label}</div>
                      {opt.sublabel && (
                        <div className="text-[10px] text-neutral-500 truncate">{opt.sublabel}</div>
                      )}
                    </div>
                  </div>
                  {opt.count !== undefined && (
                    <span className="px-1.5 py-0.5 rounded-full bg-neutral-100 text-neutral-600 text-[10px] font-bold shrink-0">
                      {opt.count}
                    </span>
                  )}
                </button>
              );
            })}

            {filteredOptions.length === 0 && (
              <div className="px-3 py-6 text-center text-xs text-neutral-500">
                Sin coincidencias para &ldquo;{query}&rdquo;
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export interface FilterChipItem {
  key: string;
  group: string;
  label: string;
  onRemove: () => void;
}

export const ActiveFilterChips: React.FC<{
  chips: FilterChipItem[];
  onClearAll: () => void;
}> = ({ chips, onClearAll }) => {
  if (chips.length === 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-neutral-200/80">
      <span className="text-[10px] font-extrabold uppercase tracking-wider text-neutral-500 mr-1">
        Filtros activos:
      </span>
      {chips.map((c) => (
        <span
          key={c.key}
          className="inline-flex items-center gap-1 pl-2 pr-1 py-0.5 rounded-full bg-[#0D0F12] text-white text-[11px] font-bold"
        >
          <span className="text-neutral-400 font-semibold">{c.group}:</span>
          <span className="max-w-[160px] truncate">{c.label}</span>
          <button
            type="button"
            onClick={c.onRemove}
            className="p-0.5 rounded-full hover:bg-[#C00A14] transition cursor-pointer"
            title={`Quitar filtro ${c.label}`}
          >
            <X className="w-3 h-3" />
          </button>
        </span>
      ))}
      <button
        type="button"
        onClick={onClearAll}
        className="ml-1 text-[11px] font-extrabold text-[#C00A14] hover:underline cursor-pointer"
      >
        Limpiar todo ({chips.length})
      </button>
    </div>
  );
};
