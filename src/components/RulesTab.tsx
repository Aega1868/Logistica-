import React, { useMemo, useState } from 'react';
import {
  Sliders,
  Map,
  Snowflake,
  Plus,
  Trash2,
  Save,
  Search,
  KeyRound,
} from 'lucide-react';
import {
  getSavedGeminiKey,
  saveSessionGeminiKey,
  type GeminiModelId,
} from '../lib/geminiParser';
import type {
  EnrCiudadZona,
  EnrPalabraFrio,
  EnrReglaConfig,
  EnrZona,
  UserRole,
} from '../types';

interface RulesTabProps {
  rules: EnrReglaConfig[];
  zones: EnrZona[];
  cities: EnrCiudadZona[];
  coldKeywords: EnrPalabraFrio[];
  userRole: UserRole;
  onUpdateRule: (clave: string, valor: string) => Promise<void>;
  onUpsertZone: (zone: EnrZona) => Promise<void>;
  onUpsertCity: (city: EnrCiudadZona) => Promise<void>;
  onDeleteCity: (claveCiudad: string) => Promise<void>;
  onAddColdKeyword: (keyword: string) => Promise<void>;
  onDeleteColdKeyword: (keyword: string) => Promise<void>;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}

export const RulesTab: React.FC<RulesTabProps> = ({
  rules,
  zones,
  cities,
  coldKeywords,
  userRole,
  onUpdateRule,
  onUpsertZone,
  onUpsertCity,
  onDeleteCity,
  onAddColdKeyword,
  onDeleteColdKeyword,
  onNotify,
}) => {
  const isMaster = userRole === 'MASTER';
  const [section, setSection] = useState<'PARAMS' | 'ZONES' | 'CITIES' | 'COLD'>('PARAMS');

  // Local drafts for rule values
  const [ruleDrafts, setRuleDrafts] = useState<Record<string, string>>({});
  const [savingKey, setSavingKey] = useState<string | null>(null);
  const [geminiKeyDraft, setGeminiKeyDraft] = useState<string>(() => getSavedGeminiKey());
  const [geminiModelDraft, setGeminiModelDraft] = useState<GeminiModelId>(
    () => (localStorage.getItem('codi_gemini_model') as GeminiModelId) || 'gemini-2.5-flash-lite'
  );

  // Cities state
  const [citySearch, setCitySearch] = useState('');
  const [newCity, setNewCity] = useState<EnrCiudadZona>({
    clave_ciudad: '',
    ciudad_mostrar: '',
    zona_codigo: 'Z-01',
    zona_corta: 'Z-01 (Urbano Sur)',
    orden_corredor: 1,
    es_personalizada: true,
    latitud: null,
    longitud: null,
  });

  // Cold keyword input
  const [newKw, setNewKw] = useState('');

  // Zone inline edit
  const [editingZone, setEditingZone] = useState<EnrZona | null>(null);

  const filteredCities = useMemo(() => {
    const q = citySearch.trim().toUpperCase();
    return cities.filter(
      (c) =>
        !q ||
        c.ciudad_mostrar.toUpperCase().includes(q) ||
        c.zona_codigo.toUpperCase().includes(q) ||
        c.zona_corta.toUpperCase().includes(q)
    );
  }, [cities, citySearch]);

  const handleSaveRule = async (r: EnrReglaConfig) => {
    const nextVal = ruleDrafts[r.clave] ?? r.valor;
    setSavingKey(r.clave);
    try {
      await onUpdateRule(r.clave, nextVal);
      onNotify(`Regla "${r.clave}" actualizada en Supabase.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Error guardando regla.', 'error');
    } finally {
      setSavingKey(null);
    }
  };

  const handleAddCity = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCity.ciudad_mostrar.trim()) return;
    const zObj = zones.find((z) => z.codigo === newCity.zona_codigo);
    try {
      await onUpsertCity({
        ...newCity,
        clave_ciudad: newCity.ciudad_mostrar.trim().toUpperCase(),
        zona_corta: zObj ? `${zObj.codigo} (${zObj.etiqueta_corta})` : newCity.zona_codigo,
      });
      onNotify(`Ciudad "${newCity.ciudad_mostrar.toUpperCase()}" guardada en Supabase.`);
      setNewCity({
        clave_ciudad: '',
        ciudad_mostrar: '',
        zona_codigo: 'Z-01',
        zona_corta: 'Z-01 (Urbano Sur)',
        orden_corredor: 1,
        es_personalizada: true,
        latitud: null,
        longitud: null,
      });
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Error guardando ciudad.', 'error');
    }
  };

  return (
    <div className="space-y-4">
      {!isMaster && (
        <div className="rounded-xl bg-amber-50 border border-amber-200 px-4 py-3 text-xs font-semibold text-amber-900">
          Modo solo lectura: únicamente el rol <b>MASTER</b> puede modificar parámetros, zonas,
          ciudades y palabras clave de frío.
        </div>
      )}

      {/* Sub-navigation */}
      <div className="flex flex-wrap gap-2">
        {[
          { id: 'PARAMS', label: `Parámetros (${rules.length})`, icon: Sliders },
          { id: 'ZONES', label: `Zonas Logísticas (${zones.length})`, icon: Map },
          { id: 'CITIES', label: `Ciudades y Corredores (${cities.length})`, icon: Map },
          { id: 'COLD', label: `Cadena de Frío (${coldKeywords.length})`, icon: Snowflake },
        ].map((tab) => {
          const Icon = tab.icon;
          const active = section === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSection(tab.id as typeof section)}
              className={`px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 border transition cursor-pointer ${
                active
                  ? 'bg-[#C00A14] border-[#C00A14] text-white shadow-sm'
                  : 'bg-white border-neutral-300 text-neutral-700 hover:border-[#0D0F12]'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* PARAMS */}
      {section === 'PARAMS' && (
        <div className="bg-white rounded-2xl border border-neutral-200 shadow-sm overflow-hidden">
          <div className="px-4 py-3 bg-[#0D0F12] text-white font-bold text-sm">
            Reglas de Optimización de Rutas
          </div>
          <div className="divide-y divide-neutral-200">
            {rules.map((r) => {
              const val = ruleDrafts[r.clave] ?? r.valor;
              return (
                <div
                  key={r.clave}
                  className="p-4 flex flex-wrap items-center justify-between gap-4"
                >
                  <div className="max-w-xl">
                    <div className="font-mono text-xs font-extrabold text-[#C00A14]">
                      {r.clave}
                    </div>
                    <div className="text-sm font-semibold text-[#0D0F12] mt-0.5">
                      {r.descripcion}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    {r.tipo === 'boolean' ? (
                      <select
                        disabled={!isMaster}
                        value={val}
                        onChange={(e) =>
                          setRuleDrafts((p) => ({ ...p, [r.clave]: e.target.value }))
                        }
                        className="px-3 py-2 rounded-xl border border-neutral-300 text-sm bg-white font-bold"
                      >
                        <option value="true">Activado (true)</option>
                        <option value="false">Desactivado (false)</option>
                      </select>
                    ) : (
                      <input
                        type={r.tipo === 'integer' || r.tipo === 'decimal' ? 'number' : 'text'}
                        disabled={!isMaster}
                        value={val}
                        onChange={(e) =>
                          setRuleDrafts((p) => ({ ...p, [r.clave]: e.target.value }))
                        }
                        className="px-3 py-2 rounded-xl border border-neutral-300 text-sm font-bold min-w-[200px]"
                      />
                    )}
                    {isMaster && (
                      <button
                        type="button"
                        disabled={savingKey === r.clave}
                        onClick={() => void handleSaveRule(r)}
                        className="px-3 py-2 rounded-xl bg-[#0D0F12] hover:bg-[#C00A14] text-white text-xs font-bold flex items-center gap-1 cursor-pointer transition"
                      >
                        <Save className="w-3.5 h-3.5" />
                        Guardar
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* ZONES */}
      {section === 'ZONES' && (
        <div className="bg-white rounded-2xl border border-neutral-200 shadow-sm overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-xs sm:text-sm text-left">
              <thead className="bg-[#0D0F12] text-white text-[11px] uppercase">
                <tr>
                  <th className="px-3.5 py-3">Código</th>
                  <th className="px-3.5 py-3">Nombre</th>
                  <th className="px-3.5 py-3">Tipo</th>
                  <th className="px-3.5 py-3">Capacidad Camión</th>
                  <th className="px-3.5 py-3 text-right">Máx. Paradas</th>
                  <th className="px-3.5 py-3">Adyacentes</th>
                  {isMaster && <th className="px-3.5 py-3 text-right">Editar</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-200">
                {zones.map((z) => (
                  <tr key={z.codigo} className="hover:bg-neutral-50">
                    <td className="px-3.5 py-2.5 font-extrabold text-[#C00A14] whitespace-nowrap">
                      {z.codigo} ({z.prefijo})
                    </td>
                    <td className="px-3.5 py-2.5">
                      <div className="font-bold text-[#0D0F12]">{z.nombre}</div>
                      <div className="text-[11px] text-neutral-500">{z.frecuencia}</div>
                    </td>
                    <td className="px-3.5 py-2.5">
                      <span
                        className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${
                          z.es_urbana
                            ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                            : 'bg-neutral-100 text-neutral-700 border border-neutral-200'
                        }`}
                      >
                        {z.es_urbana ? 'URBANA' : 'FORÁNEA'}
                      </span>
                    </td>
                    <td className="px-3.5 py-2.5 text-neutral-700 whitespace-nowrap">
                      {z.min_camion_kg.toLocaleString()} – {z.max_camion_kg.toLocaleString()} kg
                    </td>
                    <td className="px-3.5 py-2.5 text-right font-bold">{z.max_paradas}</td>
                    <td className="px-3.5 py-2.5 font-mono text-xs text-neutral-600">
                      {z.zonas_adyacentes || '-'}
                    </td>
                    {isMaster && (
                      <td className="px-3.5 py-2.5 text-right">
                        <button
                          type="button"
                          onClick={() => setEditingZone({ ...z })}
                          className="px-2.5 py-1 rounded-lg border border-neutral-300 hover:border-[#0D0F12] text-xs font-bold cursor-pointer"
                        >
                          Ajustar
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

      {/* CITIES */}
      {section === 'CITIES' && (
        <div className="space-y-4">
          {isMaster && (
            <form
              onSubmit={handleAddCity}
              className="bg-white rounded-2xl border border-neutral-200 p-4 grid grid-cols-1 sm:grid-cols-6 gap-2.5 items-end"
            >
              <div className="sm:col-span-2">
                <label className="block text-[11px] font-bold text-neutral-600 mb-1">
                  Ciudad / Sector *
                </label>
                <input
                  type="text"
                  required
                  value={newCity.ciudad_mostrar}
                  onChange={(e) => setNewCity({ ...newCity, ciudad_mostrar: e.target.value })}
                  placeholder="Ej. LOS PUERTOS DE ALTAGRACIA"
                  className="w-full px-3 py-2 rounded-xl border border-neutral-300 text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-neutral-600 mb-1">Zona</label>
                <select
                  value={newCity.zona_codigo}
                  onChange={(e) => setNewCity({ ...newCity, zona_codigo: e.target.value })}
                  className="w-full px-2.5 py-2 rounded-xl border border-neutral-300 text-xs bg-white"
                >
                  {zones.map((z) => (
                    <option key={z.codigo} value={z.codigo}>
                      {z.codigo} · {z.etiqueta_corta}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-bold text-neutral-600 mb-1">
                  Orden LIFO
                </label>
                <input
                  type="number"
                  min={1}
                  value={newCity.orden_corredor}
                  onChange={(e) =>
                    setNewCity({ ...newCity, orden_corredor: Number(e.target.value) })
                  }
                  className="w-full px-3 py-2 rounded-xl border border-neutral-300 text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-neutral-600 mb-1">
                  Lat, Lng (opc.)
                </label>
                <div className="flex gap-1">
                  <input
                    type="number"
                    step="0.0001"
                    placeholder="Lat"
                    value={newCity.latitud ?? ''}
                    onChange={(e) =>
                      setNewCity({
                        ...newCity,
                        latitud: e.target.value ? Number(e.target.value) : null,
                      })
                    }
                    className="w-1/2 px-2 py-2 rounded-xl border border-neutral-300 text-xs"
                  />
                  <input
                    type="number"
                    step="0.0001"
                    placeholder="Lng"
                    value={newCity.longitud ?? ''}
                    onChange={(e) =>
                      setNewCity({
                        ...newCity,
                        longitud: e.target.value ? Number(e.target.value) : null,
                      })
                    }
                    className="w-1/2 px-2 py-2 rounded-xl border border-neutral-300 text-xs"
                  />
                </div>
              </div>
              <button
                type="submit"
                className="px-3 py-2 rounded-xl bg-[#C00A14] hover:bg-[#9B070F] text-white text-xs font-bold flex items-center justify-center gap-1 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Agregar
              </button>
            </form>
          )}

          <div className="bg-white rounded-2xl border border-neutral-200 shadow-sm overflow-hidden">
            <div className="p-3 bg-neutral-50 border-b border-neutral-200">
              <div className="relative max-w-sm">
                <Search className="w-4 h-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={citySearch}
                  onChange={(e) => setCitySearch(e.target.value)}
                  placeholder="Filtrar 77 ciudades o zonas..."
                  className="w-full pl-9 pr-3 py-1.5 rounded-xl border border-neutral-300 bg-white text-xs"
                />
              </div>
            </div>
            <div className="overflow-x-auto max-h-[450px]">
              <table className="w-full text-xs text-left">
                <thead className="bg-[#0D0F12] text-white uppercase sticky top-0">
                  <tr>
                    <th className="px-3.5 py-2.5">Ciudad</th>
                    <th className="px-3.5 py-2.5">Zona</th>
                    <th className="px-3.5 py-2.5 text-right">Orden Corredor</th>
                    <th className="px-3.5 py-2.5">GPS Respaldo</th>
                    {isMaster && <th className="px-3.5 py-2.5 text-right">Acción</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-200">
                  {filteredCities.map((c) => (
                    <tr key={c.clave_ciudad} className="hover:bg-neutral-50">
                      <td className="px-3.5 py-2 font-bold text-[#0D0F12]">{c.ciudad_mostrar}</td>
                      <td className="px-3.5 py-2 font-semibold">{c.zona_corta}</td>
                      <td className="px-3.5 py-2 text-right font-mono">{c.orden_corredor}</td>
                      <td className="px-3.5 py-2 text-neutral-600 font-mono">
                        {c.latitud !== null && c.longitud !== null
                          ? `${c.latitud.toFixed(4)}, ${c.longitud.toFixed(4)}`
                          : '-'}
                      </td>
                      {isMaster && (
                        <td className="px-3.5 py-2 text-right">
                          <button
                            type="button"
                            onClick={async () => {
                              if (!window.confirm(`¿Eliminar ciudad ${c.ciudad_mostrar}?`)) return;
                              try {
                                await onDeleteCity(c.clave_ciudad);
                                onNotify('Ciudad eliminada.');
                              } catch (err) {
                                onNotify(err instanceof Error ? err.message : 'Error', 'error');
                              }
                            }}
                            className="p-1 text-neutral-400 hover:text-[#C00A14] cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* COLD KEYWORDS */}
      {section === 'COLD' && (
        <div className="bg-white rounded-2xl border border-neutral-200 shadow-sm p-5 space-y-4">
          {isMaster && (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (!newKw.trim()) return;
                try {
                  await onAddColdKeyword(newKw);
                  setNewKw('');
                  onNotify('Palabra clave de cadena de frío agregada.');
                } catch (err) {
                  onNotify(err instanceof Error ? err.message : 'Error', 'error');
                }
              }}
              className="flex gap-2 max-w-md"
            >
              <input
                type="text"
                value={newKw}
                onChange={(e) => setNewKw(e.target.value)}
                placeholder="Ej. TOCINETA, YOGURT, HELADO..."
                className="flex-1 px-3 py-2 rounded-xl border border-neutral-300 text-sm"
              />
              <button
                type="submit"
                className="px-4 py-2 rounded-xl bg-[#C00A14] hover:bg-[#9B070F] text-white text-xs font-bold flex items-center gap-1 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                Agregar
              </button>
            </form>
          )}

          <div className="flex flex-wrap gap-2">
            {coldKeywords.map((kw) => (
              <span
                key={kw.palabra_clave}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-sky-50 border border-sky-200 text-sky-900 text-xs font-bold"
              >
                <Snowflake className="w-3 h-3 text-sky-600" />
                {kw.palabra_clave}
                {isMaster && (
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        await onDeleteColdKeyword(kw.palabra_clave);
                        onNotify(`Palabra "${kw.palabra_clave}" eliminada.`);
                      } catch (err) {
                        onNotify(err instanceof Error ? err.message : 'Error', 'error');
                      }
                    }}
                    className="text-sky-400 hover:text-[#C00A14] ml-0.5 cursor-pointer"
                  >
                    ×
                  </button>
                )}
              </span>
            ))}
          </div>

          {/* Optional Gemini Scanned-PDF Fallback Config (kept cleanly here instead of Simulador bar) */}
          <div className="p-4 bg-neutral-50 border-t border-neutral-200 space-y-3">
            <div className="flex items-center gap-2 text-xs font-extrabold text-[#0D0F12]">
              <KeyRound className="w-4 h-4 text-[#C00A14]" />
              Respaldo IA Gemini para PDFs Escaneados (Opcional — solo cuando un PDF es imagen)
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block font-bold text-neutral-600 mb-1">
                  API Key de Google Gemini (sesión local)
                </label>
                <input
                  type="password"
                  value={geminiKeyDraft}
                  onChange={(e) => {
                    setGeminiKeyDraft(e.target.value);
                    saveSessionGeminiKey(e.target.value);
                  }}
                  placeholder="AIzaSy..."
                  className="w-full px-3 py-2 rounded-xl border border-neutral-300 bg-white text-xs"
                />
              </div>
              <div>
                <label className="block font-bold text-neutral-600 mb-1">
                  Modelo de bajo consumo
                </label>
                <select
                  value={geminiModelDraft}
                  onChange={(e) => {
                    const v = e.target.value as GeminiModelId;
                    setGeminiModelDraft(v);
                    localStorage.setItem('codi_gemini_model', v);
                    onNotify(`Modelo Gemini actualizado a ${v}.`);
                  }}
                  className="w-full px-3 py-2 rounded-xl border border-neutral-300 bg-white text-xs font-semibold"
                >
                  <option value="gemini-2.5-flash-lite">
                    gemini-2.5-flash-lite (Ultra económico · 0 thinking)
                  </option>
                  <option value="gemini-2.5-flash">
                    gemini-2.5-flash (Alta precisión · 0 thinking)
                  </option>
                </select>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Edit Zone Modal */}
      {editingZone && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl w-full max-w-lg shadow-2xl overflow-hidden">
            <div className="px-5 py-4 bg-[#0D0F12] text-white font-bold">
              Editar Zona {editingZone.codigo}
            </div>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                try {
                  await onUpsertZone(editingZone);
                  onNotify(`Zona ${editingZone.codigo} actualizada.`);
                  setEditingZone(null);
                } catch (err) {
                  onNotify(err instanceof Error ? err.message : 'Error', 'error');
                }
              }}
              className="p-5 space-y-3"
            >
              <div>
                <label className="block text-xs font-bold text-neutral-600 mb-1">Nombre</label>
                <input
                  type="text"
                  value={editingZone.nombre}
                  onChange={(e) => setEditingZone({ ...editingZone, nombre: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-neutral-300 text-sm"
                />
              </div>
              <div className="grid grid-cols-3 gap-2.5">
                <div>
                  <label className="block text-xs font-bold text-neutral-600 mb-1">
                    Min Camión (kg)
                  </label>
                  <input
                    type="number"
                    value={editingZone.min_camion_kg}
                    onChange={(e) =>
                      setEditingZone({ ...editingZone, min_camion_kg: Number(e.target.value) })
                    }
                    className="w-full px-3 py-2 rounded-xl border border-neutral-300 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-neutral-600 mb-1">
                    Max Camión (kg)
                  </label>
                  <input
                    type="number"
                    value={editingZone.max_camion_kg}
                    onChange={(e) =>
                      setEditingZone({ ...editingZone, max_camion_kg: Number(e.target.value) })
                    }
                    className="w-full px-3 py-2 rounded-xl border border-neutral-300 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-neutral-600 mb-1">
                    Máx. Paradas
                  </label>
                  <input
                    type="number"
                    value={editingZone.max_paradas}
                    onChange={(e) =>
                      setEditingZone({ ...editingZone, max_paradas: Number(e.target.value) })
                    }
                    className="w-full px-3 py-2 rounded-xl border border-neutral-300 text-sm"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-bold text-neutral-600 mb-1">
                  Zonas Adyacentes (separadas por coma, ej. Z-01,Z-03)
                </label>
                <input
                  type="text"
                  value={editingZone.zonas_adyacentes}
                  onChange={(e) =>
                    setEditingZone({ ...editingZone, zonas_adyacentes: e.target.value })
                  }
                  className="w-full px-3 py-2 rounded-xl border border-neutral-300 text-sm"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditingZone(null)}
                  className="px-4 py-2 rounded-xl border border-neutral-300 text-sm font-semibold cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 rounded-xl bg-[#C00A14] text-white text-sm font-bold cursor-pointer"
                >
                  Guardar Zona
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
