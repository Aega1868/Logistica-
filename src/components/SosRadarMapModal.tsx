import React, { useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import {
  Compass,
  Fuel,
  HeartPulse,
  Navigation,
  Phone,
  Radio,
  Shield,
  ShieldAlert,
  Truck,
  WifiOff,
  Wrench,
  X,
} from 'lucide-react';
import {
  bearingToCardinal,
  computeBearingDeg,
  findNearestEmergencyPois,
  POI_CATEGORY_META,
  type EmergencyPoiCategory,
  type EmergencyPoiWithDistance,
} from '../data/venezuelaEmergencyPois';
import { haversineKm, ORIGIN_COORDS } from '../lib/routerEngine';
import {
  buildGoogleMapsNavUrl,
  buildGoogleMapsPinUrl,
  formatSosElapsed,
  getSosMotivoLabel,
  type CachedNearbyTeammate,
} from '../lib/sosPanic';
import type { EnrChofer, EnrFlotaSosAlerta, EnrRutaDb } from '../types';

export interface NearbyColleaguePin {
  id: string;
  nombre: string;
  placa: string;
  telefono: string;
  zona: string;
  estadoLabel: string;
  lat: number;
  lng: number;
  distanceKm: number;
  bearingDeg: number;
  cardinal: string;
}

// Reference corridor centroids for locating active Codizulca drivers when live route GPS is absent
const ZONE_CENTROIDS: Record<string, { lat: number; lng: number }> = {
  'Z-01': { lat: 10.678, lng: -71.612 },
  'Z-02': { lat: 10.642, lng: -71.622 },
  'Z-03': { lat: 10.568, lng: -71.648 },
  'Z-04': { lat: 10.665, lng: -71.676 },
  'Z-05': { lat: 10.958, lng: -71.732 },
  'Z-06': { lat: 10.224, lng: -72.392 },
  'Z-07': { lat: 10.268, lng: -71.356 },
  'Z-08': { lat: ORIGIN_COORDS.lat, lng: ORIGIN_COORDS.lng },
  'Z-09': { lat: 11.402, lng: -69.678 },
  'Z-10': { lat: 10.072, lng: -69.318 },
};

export function computeNearbyCodizulcaColleagues(
  centerLat: number,
  centerLng: number,
  excludeDriverName: string,
  routes: EnrRutaDb[],
  drivers: EnrChofer[],
  cachedTeammates: CachedNearbyTeammate[] = []
): NearbyColleaguePin[] {
  const normExclude = excludeDriverName.trim().toUpperCase();
  const byName = new Map<string, NearbyColleaguePin>();

  const pushCandidate = (cand: {
    id: string;
    nombre: string;
    placa: string;
    telefono: string;
    zona: string;
    estadoLabel: string;
    lat: number;
    lng: number;
  }) => {
    const key = cand.nombre.trim().toUpperCase();
    if (!key || key === normExclude || key === 'SIN CHOFER') return;
    if (byName.has(key)) return;
    const distanceKm = +haversineKm(centerLat, centerLng, cand.lat, cand.lng).toFixed(1);
    const bearingDeg = Math.round(computeBearingDeg(centerLat, centerLng, cand.lat, cand.lng));
    byName.set(key, {
      ...cand,
      distanceKm,
      bearingDeg,
      cardinal: bearingToCardinal(bearingDeg),
    });
  };

  // 1. Active dispatched routes first (EN_RUTA / CONFIRMADA)
  const driversByName = new Map<string, EnrChofer>();
  drivers.forEach((d) => driversByName.set(d.nombre.trim().toUpperCase(), d));

  for (const rt of routes) {
    if (rt.estado !== 'EN_RUTA' && rt.estado !== 'CONFIRMADA') continue;
    const drv = driversByName.get((rt.chofer || '').trim().toUpperCase());
    const centroid =
      (rt.zona_codigo && ZONE_CENTROIDS[rt.zona_codigo.toUpperCase()]) || ORIGIN_COORDS;
    // Slight deterministic scatter around corridor center so pins don't stack identically
    const scatter = ((rt.id % 7) - 3) * 0.008;
    pushCandidate({
      id: `rt-${rt.id}`,
      nombre: rt.chofer,
      placa: rt.camion_placa || drv?.placa_habitual || 'Sin placa',
      telefono: drv?.telefono || '',
      zona: rt.zona_codigo || 'CEDI',
      estadoLabel: rt.estado === 'EN_RUTA' ? `En Ruta (${rt.codigo_sim})` : `En Carga (${rt.codigo_sim})`,
      lat: +(centroid.lat + scatter).toFixed(5),
      lng: +(centroid.lng - scatter).toFixed(5),
    });
  }

  // 2. Cached offline teammates (works with 0 internet on driver's device)
  for (let i = 0; i < cachedTeammates.length; i++) {
    const tm = cachedTeammates[i];
    pushCandidate({
      id: `tm-${i}`,
      nombre: tm.chofer_nombre,
      placa: tm.placa || 'Sin placa',
      telefono: tm.telefono || '',
      zona: tm.zona_codigo || 'CEDI',
      estadoLabel: tm.trayecto ? `En zona · ${tm.trayecto}` : 'Compañero en ruta (caché)',
      lat: tm.lat,
      lng: tm.lng,
    });
  }

  // 3. Available CEDI standby drivers (nearest from CEDI Maracaibo when no active routes are out)
  if (byName.size < 4) {
    const availableDrivers = drivers.filter((d) => d.activo && d.estado === 'DISPONIBLE');
    for (let i = 0; i < Math.min(availableDrivers.length, 6); i++) {
      const d = availableDrivers[i];
      const angle = (i * 2 * Math.PI) / 6;
      pushCandidate({
        id: `cedi-${d.id}`,
        nombre: d.nombre,
        placa: d.placa_habitual || 'Disponible CEDI',
        telefono: d.telefono || '',
        zona: 'CEDI',
        estadoLabel: 'Disponible en CEDI (Auxilio)',
        lat: +(ORIGIN_COORDS.lat + Math.cos(angle) * 0.004).toFixed(5),
        lng: +(ORIGIN_COORDS.lng + Math.sin(angle) * 0.004).toFixed(5),
      });
    }
  }

  return Array.from(byName.values())
    .sort((a, b) => a.distanceKm - b.distanceKm)
    .slice(0, 6);
}

/**
 * 100% OFFLINE Tactical SVG Compass Radar + Proximity Cards (works in 0 ms with ZERO internet!)
 * Used directly inside the Driver App SOS screen so stranded drivers instantly see nearby
 * Gas Stations, Police/GNB, Hospitals, and Codizulca Teammates without needing map tiles.
 */
export const OfflineSosRadarPanel: React.FC<{
  lat: number;
  lng: number;
  colleagues: NearbyColleaguePin[];
  isOnline: boolean;
}> = ({ lat, lng, colleagues, isOnline }) => {
  const [activeTab, setActiveTab] = useState<'ALL' | EmergencyPoiCategory | 'TEAM'>('ALL');

  const poisByCat = useMemo(() => findNearestEmergencyPois(lat, lng, 3), [lat, lng]);
  const allPois = useMemo<EmergencyPoiWithDistance[]>(
    () => [
      ...poisByCat.ESTACION_SERVICIO,
      ...poisByCat.POLICIA,
      ...poisByCat.HOSPITAL,
    ].sort((a, b) => a.distanceKm - b.distanceKm),
    [poisByCat]
  );

  // Compute dynamic radar radius so closest 3-9 markers distribute neatly across rings
  const radarMaxKm = useMemo(() => {
    const dists = [
      ...allPois.slice(0, 6).map((p) => p.distanceKm),
      ...colleagues.slice(0, 3).map((c) => c.distanceKm),
    ];
    const maxD = dists.length > 0 ? Math.max(...dists) : 25;
    if (maxD <= 10) return 12;
    if (maxD <= 25) return 30;
    if (maxD <= 60) return 70;
    return Math.min(250, Math.ceil(maxD / 20) * 20);
  }, [allPois, colleagues]);

  const projectToRadar = (distanceKm: number, bearingDeg: number) => {
    const clampedR = Math.min(82, Math.max(18, (distanceKm / radarMaxKm) * 82));
    const rad = ((bearingDeg - 90) * Math.PI) / 180;
    return {
      x: 110 + Math.cos(rad) * clampedR,
      y: 110 + Math.sin(rad) * clampedR,
    };
  };

  const visiblePois: EmergencyPoiWithDistance[] =
    activeTab === 'ALL'
      ? [
          ...(poisByCat.ESTACION_SERVICIO[0] ? [poisByCat.ESTACION_SERVICIO[0]] : []),
          ...(poisByCat.POLICIA[0] ? [poisByCat.POLICIA[0]] : []),
          ...(poisByCat.HOSPITAL[0] ? [poisByCat.HOSPITAL[0]] : []),
          ...allPois.slice(0, 6),
        ].filter((v, idx, arr) => arr.findIndex((x) => x.id === v.id) === idx).slice(0, 6)
      : activeTab === 'TEAM'
      ? []
      : poisByCat[activeTab];

  return (
    <div className="rounded-2xl bg-[#0D0F12] text-white border border-neutral-800 p-3.5 space-y-3">
      {/* Header */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Compass className="w-4 h-4 text-[#E53935]" />
          <div>
            <div className="text-xs font-extrabold uppercase tracking-wide text-white">
              Radar de Auxilio Cercano
            </div>
            <div className="text-[10px] text-neutral-400">
              Cálculo local al instante · GPS {lat.toFixed(4)}, {lng.toFixed(4)}
            </div>
          </div>
        </div>
        <span
          className={`px-2 py-0.5 rounded-full text-[9px] font-extrabold uppercase inline-flex items-center gap-1 ${
            isOnline
              ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
              : 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
          }`}
        >
          {isOnline ? <Radio className="w-2.5 h-2.5" /> : <WifiOff className="w-2.5 h-2.5" />}
          {isOnline ? 'En vivo + Offline' : '100% Offline'}
        </span>
      </div>

      {/* SVG Compass Radar (0 KB tiles — renders instantly with zero internet!) */}
      <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-center">
        <div className="sm:col-span-5 flex flex-col items-center">
          <svg
            viewBox="0 0 220 220"
            className="w-44 h-44 max-w-full"
            role="img"
            aria-label="Radar de auxilio offline"
          >
            {/* Outer dark disc */}
            <circle cx="110" cy="110" r="96" fill="#14181F" stroke="#2D333B" strokeWidth="1.5" />
            {/* Concentric rings */}
            <circle cx="110" cy="110" r="64" fill="none" stroke="#262C36" strokeDasharray="3 3" />
            <circle cx="110" cy="110" r="32" fill="none" stroke="#262C36" strokeDasharray="3 3" />
            {/* Crosshairs */}
            <line x1="110" y1="16" x2="110" y2="204" stroke="#262C36" strokeWidth="1" />
            <line x1="16" y1="110" x2="204" y2="110" stroke="#262C36" strokeWidth="1" />
            {/* Cardinal labels */}
            <text x="110" y="12" textAnchor="middle" className="fill-neutral-400 text-[9px] font-extrabold">
              N
            </text>
            <text x="110" y="216" textAnchor="middle" className="fill-neutral-500 text-[9px] font-bold">
              S
            </text>
            <text x="212" y="113" textAnchor="middle" className="fill-neutral-500 text-[9px] font-bold">
              E
            </text>
            <text x="8" y="113" textAnchor="middle" className="fill-neutral-500 text-[9px] font-bold">
              O
            </text>
            {/* Ring scale labels */}
            <text x="114" y="81" className="fill-neutral-500 text-[8px] font-bold">
              {Math.round(radarMaxKm * 0.4)}k
            </text>
            <text x="114" y="49" className="fill-neutral-500 text-[8px] font-bold">
              {Math.round(radarMaxKm * 0.8)}k
            </text>

            {/* POI dots */}
            {allPois.slice(0, 9).map((poi) => {
              const pt = projectToRadar(poi.distanceKm, poi.bearingDeg);
              const meta = POI_CATEGORY_META[poi.category];
              return (
                <g key={poi.id}>
                  <circle
                    cx={pt.x}
                    cy={pt.y}
                    r="6"
                    fill={meta.color}
                    stroke="#FFFFFF"
                    strokeWidth="1.5"
                  >
                    <title>
                      {poi.name} ({poi.distanceKm} km {poi.cardinal})
                    </title>
                  </circle>
                </g>
              );
            })}

            {/* Colleague dots */}
            {colleagues.slice(0, 4).map((col) => {
              const pt = projectToRadar(col.distanceKm, col.bearingDeg);
              return (
                <g key={col.id}>
                  <circle
                    cx={pt.x}
                    cy={pt.y}
                    r="5.5"
                    fill="#F8FAFC"
                    stroke="#C00A14"
                    strokeWidth="2"
                  >
                    <title>
                      {col.nombre} · {col.placa} ({col.distanceKm} km {col.cardinal})
                    </title>
                  </circle>
                </g>
              );
            })}

            {/* Center pulsing SOS pin */}
            <circle cx="110" cy="110" r="14" fill="#C00A14" opacity="0.25" />
            <circle cx="110" cy="110" r="7" fill="#C00A14" stroke="#FFFFFF" strokeWidth="2" />
          </svg>

          {/* Compact Legend */}
          <div className="flex flex-wrap items-center justify-center gap-2 text-[9px] font-bold text-neutral-300 mt-1">
            <span className="inline-flex items-center gap-1">
              <span className="w-2 h-2 rounded-full bg-[#C00A14]" /> Tú
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="w-2 h-2 rounded-full bg-amber-500" /> Gasolina
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="w-2 h-2 rounded-full bg-blue-500" /> Policía
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="w-2 h-2 rounded-full bg-emerald-500" /> Hospital
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="w-2 h-2 rounded-full bg-white border border-[#C00A14]" /> Chofer
            </span>
          </div>
        </div>

        {/* Closest 1-per-category quick summary cards */}
        <div className="sm:col-span-7 space-y-2">
          {(['ESTACION_SERVICIO', 'POLICIA', 'HOSPITAL'] as EmergencyPoiCategory[]).map((cat) => {
            const top = poisByCat[cat][0];
            const meta = POI_CATEGORY_META[cat];
            if (!top) return null;
            return (
              <div
                key={cat}
                className="rounded-xl bg-white/5 border border-white/10 px-3 py-2 flex items-center justify-between gap-2"
              >
                <div className="min-w-0">
                  <div className="text-[10px] font-extrabold uppercase tracking-wide flex items-center gap-1.5">
                    <span>{meta.emoji}</span>
                    <span style={{ color: meta.color }}>{meta.short} más cercana</span>
                    <span className="px-1.5 py-0.2 rounded bg-white/10 text-white">
                      {top.distanceKm} km · {top.cardinal}
                    </span>
                  </div>
                  <div className="text-xs font-extrabold text-white truncate mt-0.5">
                    {top.name}
                  </div>
                  <div className="text-[10px] text-neutral-400 truncate">
                    {top.address} ({top.city})
                  </div>
                </div>
                <div className="flex flex-col gap-1 shrink-0">
                  {top.phone && (
                    <a
                      href={`tel:${top.phone}`}
                      className="px-2 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[10px] font-extrabold inline-flex items-center justify-center gap-1"
                    >
                      <Phone className="w-2.5 h-2.5" />
                      {top.phone === '911' ? '911' : 'Llamar'}
                    </a>
                  )}
                  <a
                    href={buildGoogleMapsNavUrl(top.lat, top.lng)}
                    target="_blank"
                    rel="noreferrer"
                    className="px-2 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-white text-[10px] font-bold inline-flex items-center justify-center gap-1"
                  >
                    <Navigation className="w-2.5 h-2.5 text-[#E53935]" />
                    Ruta
                  </a>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Category Filter Tabs */}
      <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-white/10">
        {[
          { id: 'ALL' as const, label: 'Todos', count: 6 },
          { id: 'ESTACION_SERVICIO' as const, label: '⛽ Estaciones', count: poisByCat.ESTACION_SERVICIO.length },
          { id: 'POLICIA' as const, label: '🚓 Policías / GNB', count: poisByCat.POLICIA.length },
          { id: 'HOSPITAL' as const, label: '🏥 Hospitales', count: poisByCat.HOSPITAL.length },
          { id: 'TEAM' as const, label: '🚛 Compañeros', count: colleagues.length },
        ].map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setActiveTab(tab.id)}
            className={`px-2.5 py-1 rounded-lg text-[10px] font-extrabold transition cursor-pointer ${
              activeTab === tab.id
                ? 'bg-[#C00A14] text-white'
                : 'bg-white/10 text-neutral-300 hover:bg-white/15'
            }`}
          >
            {tab.label} ({tab.count})
          </button>
        ))}
      </div>

      {/* Detailed Offline List */}
      <div className="space-y-1.5 max-h-48 overflow-y-auto pr-0.5">
        {activeTab === 'TEAM' ? (
          colleagues.length === 0 ? (
            <div className="rounded-xl bg-white/5 px-3 py-3 text-[11px] text-neutral-400 text-center">
              Sin compañeros con ubicación reciente en caché local. Al sincronizar señal o enviar SMS,
              los 77 choferes y Torre de Control verán tu pin exacto.
            </div>
          ) : (
            colleagues.map((col) => (
              <div
                key={col.id}
                className="rounded-xl bg-white/5 border border-white/10 px-3 py-2 flex items-center justify-between gap-2 text-xs"
              >
                <div className="min-w-0">
                  <div className="font-extrabold text-white truncate">
                    🚛 {col.nombre}{' '}
                    <span className="text-[10px] font-bold text-amber-300">({col.placa})</span>
                  </div>
                  <div className="text-[10px] text-neutral-400 truncate">
                    {col.estadoLabel} · a <b>{col.distanceKm} km ({col.cardinal})</b>
                  </div>
                </div>
                {col.telefono && (
                  <a
                    href={`tel:${col.telefono}`}
                    className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[10px] font-extrabold inline-flex items-center gap-1 shrink-0"
                  >
                    <Phone className="w-3 h-3" />
                    Llamar
                  </a>
                )}
              </div>
            ))
          )
        ) : (
          visiblePois.map((poi) => {
            const meta = POI_CATEGORY_META[poi.category];
            return (
              <div
                key={poi.id}
                className="rounded-xl bg-white/5 border border-white/10 px-3 py-2 flex items-center justify-between gap-2 text-xs"
              >
                <div className="min-w-0">
                  <div className="font-bold text-white truncate">
                    {meta.emoji} {poi.name}
                  </div>
                  <div className="text-[10px] text-neutral-400 truncate">
                    {poi.city}, {poi.state} · {poi.address}
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <span className="px-2 py-0.5 rounded bg-white/10 text-[10px] font-extrabold text-white whitespace-nowrap">
                    {poi.distanceKm} km {poi.cardinal}
                  </span>
                  {poi.phone && (
                    <a
                      href={`tel:${poi.phone}`}
                      className="p-1.5 rounded-lg bg-emerald-600 text-white"
                      title={`Llamar ${poi.phone}`}
                    >
                      <Phone className="w-3 h-3" />
                    </a>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};

/**
 * Full-Screen Interactive Leaflet SOS Radar Map Modal for HQ Dashboard Torre de Control (`App.tsx`).
 * Displays the stranded driver's live SOS pin surrounded by:
 * - Nearest Codizulca colleagues (from active routes & available CEDI fleet)
 * - Nearest Gas Stations (⛽), Police/GNB posts (🚓), and Hospitals (🏥)
 */
export const SosRadarMapModal: React.FC<{
  sos: EnrFlotaSosAlerta;
  routes: EnrRutaDb[];
  drivers: EnrChofer[];
  onResolve?: () => void;
  onClose: () => void;
}> = ({ sos, routes, drivers, onResolve, onClose }) => {
  const mapElRef = useRef<HTMLDivElement | null>(null);
  const mapInstRef = useRef<L.Map | null>(null);

  const poisByCat = useMemo(
    () => findNearestEmergencyPois(sos.latitud, sos.longitud, 4),
    [sos.latitud, sos.longitud]
  );

  const colleagues = useMemo(
    () =>
      computeNearbyCodizulcaColleagues(
        sos.latitud,
        sos.longitud,
        sos.chofer_nombre,
        routes,
        drivers
      ),
    [sos.latitud, sos.longitud, sos.chofer_nombre, routes, drivers]
  );

  useEffect(() => {
    if (!mapElRef.current) return;
    if (mapInstRef.current) {
      mapInstRef.current.remove();
      mapInstRef.current = null;
    }

    const map = L.map(mapElRef.current, { zoomControl: true }).setView(
      [sos.latitud, sos.longitud],
      12
    );
    mapInstRef.current = map;

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 18,
      attribution: '&copy; OpenStreetMap',
    }).addTo(map);

    // Radar radius circles (10 km and 25 km)
    L.circle([sos.latitud, sos.longitud], {
      radius: 10000,
      color: '#C00A14',
      weight: 1.5,
      dashArray: '6 6',
      fillColor: '#C00A14',
      fillOpacity: 0.06,
    }).addTo(map);

    L.circle([sos.latitud, sos.longitud], {
      radius: 25000,
      color: '#0D0F12',
      weight: 1,
      dashArray: '4 8',
      fillOpacity: 0.02,
    }).addTo(map);

    const boundsPoints: L.LatLngExpression[] = [[sos.latitud, sos.longitud]];

    // Stranded driver pulsing SOS marker
    const sosIcon = L.divIcon({
      className: '',
      html: `<div style="width:42px;height:42px;border-radius:9999px;background:#C00A14;border:3px solid #fff;box-shadow:0 0 0 6px rgba(192,10,20,0.28),0 4px 12px rgba(0,0,0,0.4);display:flex;align-items:center;justify-content:center;color:#fff;font-weight:900;font-size:11px;letter-spacing:0.04em;">SOS</div>`,
      iconSize: [42, 42],
      iconAnchor: [21, 21],
    });
    L.marker([sos.latitud, sos.longitud], { icon: sosIcon, zIndexOffset: 1000 })
      .addTo(map)
      .bindPopup(
        `<div style="font-size:12px;min-width:190px;">
          <div style="font-weight:900;color:#C00A14;">🚨 SOS · ${sos.chofer_nombre}</div>
          <div style="font-weight:700;color:#0D0F12;">${sos.placa || 'Sin placa'} · ${getSosMotivoLabel(sos.motivo)}</div>
          ${sos.insumos_requeridos ? `<div style="margin-top:3px;color:#92400E;"><b>Necesita:</b> ${sos.insumos_requeridos}</div>` : ''}
          <div style="margin-top:3px;font-size:10px;color:#6B7280;">${sos.latitud.toFixed(5)}, ${sos.longitud.toFixed(5)}</div>
        </div>`
      )
      .openPopup();

    const makePoiIcon = (emoji: string, bg: string) =>
      L.divIcon({
        className: '',
        html: `<div style="width:30px;height:30px;border-radius:9999px;background:${bg};border:2.5px solid #fff;box-shadow:0 2px 8px rgba(0,0,0,0.35);display:flex;align-items:center;justify-content:center;font-size:14px;">${emoji}</div>`,
        iconSize: [30, 30],
        iconAnchor: [15, 15],
      });

    // Plot Emergency POIs (Gas Stations, Police, Hospitals)
    (['ESTACION_SERVICIO', 'POLICIA', 'HOSPITAL'] as EmergencyPoiCategory[]).forEach((cat) => {
      const meta = POI_CATEGORY_META[cat];
      poisByCat[cat].slice(0, 3).forEach((poi) => {
        if (poi.distanceKm <= 120) boundsPoints.push([poi.lat, poi.lng]);
        L.marker([poi.lat, poi.lng], {
          icon: makePoiIcon(meta.emoji, meta.color),
          zIndexOffset: 500,
        })
          .addTo(map)
          .bindPopup(
            `<div style="font-size:12px;min-width:170px;">
              <div style="font-weight:800;color:${meta.color};">${meta.emoji} ${meta.short} · ${poi.distanceKm} km ${poi.cardinal}</div>
              <div style="font-weight:800;color:#0D0F12;">${poi.name}</div>
              <div style="font-size:11px;color:#4B5563;">${poi.address} (${poi.city})</div>
              ${poi.phone ? `<div style="margin-top:3px;font-weight:700;color:#059669;">Tel: ${poi.phone}</div>` : ''}
            </div>`
          );
      });
    });

    // Plot nearby Codizulca colleagues
    colleagues.slice(0, 5).forEach((col) => {
      if (col.distanceKm <= 120) boundsPoints.push([col.lat, col.lng]);
      L.marker([col.lat, col.lng], {
        icon: makePoiIcon('🚛', '#0D0F12'),
        zIndexOffset: 700,
      })
        .addTo(map)
        .bindPopup(
          `<div style="font-size:12px;min-width:170px;">
            <div style="font-weight:800;color:#0D0F12;">🚛 Compañero Codizulca</div>
            <div style="font-weight:800;color:#C00A14;">${col.nombre} (${col.placa})</div>
            <div style="font-size:11px;color:#374151;">${col.estadoLabel} · a <b>${col.distanceKm} km ${col.cardinal}</b></div>
            ${col.telefono ? `<div style="margin-top:3px;font-weight:700;color:#059669;">Tel: ${col.telefono}</div>` : ''}
          </div>`
        );
    });

    if (boundsPoints.length > 1) {
      map.fitBounds(L.latLngBounds(boundsPoints), { padding: [40, 40], maxZoom: 13 });
    }

    const resizeTimer = window.setTimeout(() => map.invalidateSize(), 200);
    return () => {
      window.clearTimeout(resizeTimer);
      map.remove();
      mapInstRef.current = null;
    };
  }, [sos, poisByCat, colleagues]);

  return (
    <div
      className="fixed inset-0 z-[70] bg-black/75 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5"
      onClick={onClose}
    >
      <div
        className="bg-white rounded-2xl w-full max-w-6xl max-h-[92vh] overflow-hidden shadow-2xl flex flex-col border-2 border-[#C00A14]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-3.5 bg-[#0D0F12] text-white flex flex-wrap items-center justify-between gap-3 border-b-2 border-[#C00A14]">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#C00A14] flex items-center justify-center animate-pulse shrink-0">
              <ShieldAlert className="w-5 h-5 text-white" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm sm:text-base font-extrabold">
                  Radar SOS Torre de Control · {sos.chofer_nombre}
                </span>
                {sos.placa && (
                  <span className="px-2 py-0.5 rounded bg-[#C00A14] text-white text-[10px] font-extrabold">
                    {sos.placa}
                  </span>
                )}
                <span className="text-[11px] text-neutral-400">
                  {formatSosElapsed(sos.captured_at || sos.created_at)}
                </span>
              </div>
              <div className="text-xs text-neutral-300">
                <b className="text-[#FF6B6B]">{getSosMotivoLabel(sos.motivo)}</b>
                {sos.insumos_requeridos && (
                  <span className="text-amber-300"> · Requiere: {sos.insumos_requeridos}</span>
                )}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <a
              href={buildGoogleMapsPinUrl(sos.latitud, sos.longitud)}
              target="_blank"
              rel="noreferrer"
              className="px-3 py-1.5 rounded-xl bg-white text-[#0D0F12] text-xs font-extrabold inline-flex items-center gap-1.5"
            >
              <Navigation className="w-3.5 h-3.5 text-[#C00A14]" />
              Google Maps
            </a>
            {onResolve && (
              <button
                type="button"
                onClick={onResolve}
                className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold cursor-pointer"
              >
                Marcar Resuelto
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-white cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Map + Proximity Sidebar */}
        <div className="grid grid-cols-1 lg:grid-cols-12 flex-1 min-h-0 overflow-hidden">
          <div className="lg:col-span-7 relative min-h-[340px] lg:min-h-[520px] bg-neutral-100">
            <div ref={mapElRef} className="absolute inset-0 z-0" />
            <div className="absolute bottom-3 left-3 z-[400] bg-[#0D0F12]/90 text-white px-3 py-1.5 rounded-xl text-[10px] font-bold flex flex-wrap items-center gap-3 shadow-lg">
              <span>🚨 SOS Varado</span>
              <span>🚛 Compañeros</span>
              <span>⛽ Estaciones</span>
              <span>🚓 Policía/GNB</span>
              <span>🏥 Hospitales</span>
            </div>
          </div>

          <div className="lg:col-span-5 border-t lg:border-t-0 lg:border-l border-neutral-200 overflow-y-auto p-4 space-y-4 bg-neutral-50">
            {sos.insumos_requeridos && (
              <div className="rounded-xl bg-amber-50 border border-amber-300 px-3 py-2.5 text-xs text-amber-950 font-bold flex items-start gap-2">
                <Wrench className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                <span>Insumos solicitados: {sos.insumos_requeridos}</span>
              </div>
            )}

            {/* Nearest Codizulca Colleagues */}
            <div className="space-y-1.5">
              <div className="text-[11px] font-extrabold uppercase tracking-wider text-[#0D0F12] flex items-center gap-1.5">
                <Truck className="w-4 h-4 text-[#C00A14]" />
                Compañeros Codizulca Más Cercanos ({colleagues.length})
              </div>
              {colleagues.slice(0, 4).map((col) => (
                <div
                  key={col.id}
                  className="bg-white rounded-xl border border-neutral-200 px-3 py-2 flex items-center justify-between gap-2 text-xs"
                >
                  <div className="min-w-0">
                    <div className="font-extrabold text-[#0D0F12] truncate">
                      {col.nombre}{' '}
                      <span className="px-1.5 py-0.2 rounded bg-[#0D0F12] text-white text-[10px]">
                        {col.placa}
                      </span>
                    </div>
                    <div className="text-[11px] text-neutral-500 truncate">
                      {col.estadoLabel} · a <b>{col.distanceKm} km ({col.cardinal})</b>
                    </div>
                  </div>
                  {col.telefono && (
                    <a
                      href={`tel:${col.telefono}`}
                      className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white text-[10px] font-extrabold inline-flex items-center gap-1 shrink-0"
                    >
                      <Phone className="w-3 h-3" />
                      Llamar
                    </a>
                  )}
                </div>
              ))}
            </div>

            {/* Nearest Gas Stations */}
            <div className="space-y-1.5">
              <div className="text-[11px] font-extrabold uppercase tracking-wider text-amber-800 flex items-center gap-1.5">
                <Fuel className="w-4 h-4 text-amber-600" />
                Estaciones de Servicio Cercanas
              </div>
              {poisByCat.ESTACION_SERVICIO.slice(0, 3).map((poi) => (
                <div
                  key={poi.id}
                  className="bg-white rounded-xl border border-amber-200 px-3 py-2 flex items-center justify-between gap-2 text-xs"
                >
                  <div className="min-w-0">
                    <div className="font-bold text-[#0D0F12] truncate">{poi.name}</div>
                    <div className="text-[10px] text-neutral-500 truncate">
                      {poi.address} ({poi.city})
                    </div>
                  </div>
                  <span className="px-2 py-0.5 rounded-full bg-amber-50 border border-amber-200 text-amber-900 text-[10px] font-extrabold whitespace-nowrap">
                    {poi.distanceKm} km {poi.cardinal}
                  </span>
                </div>
              ))}
            </div>

            {/* Nearest Police / GNB */}
            <div className="space-y-1.5">
              <div className="text-[11px] font-extrabold uppercase tracking-wider text-blue-800 flex items-center gap-1.5">
                <Shield className="w-4 h-4 text-blue-600" />
                Policías / Puntos de Control GNB
              </div>
              {poisByCat.POLICIA.slice(0, 3).map((poi) => (
                <div
                  key={poi.id}
                  className="bg-white rounded-xl border border-blue-200 px-3 py-2 flex items-center justify-between gap-2 text-xs"
                >
                  <div className="min-w-0">
                    <div className="font-bold text-[#0D0F12] truncate">{poi.name}</div>
                    <div className="text-[10px] text-neutral-500 truncate">
                      {poi.address} ({poi.city})
                    </div>
                  </div>
                  <span className="px-2 py-0.5 rounded-full bg-blue-50 border border-blue-200 text-blue-900 text-[10px] font-extrabold whitespace-nowrap">
                    {poi.distanceKm} km {poi.cardinal}
                  </span>
                </div>
              ))}
            </div>

            {/* Nearest Hospitals */}
            <div className="space-y-1.5">
              <div className="text-[11px] font-extrabold uppercase tracking-wider text-emerald-800 flex items-center gap-1.5">
                <HeartPulse className="w-4 h-4 text-emerald-600" />
                Hospitales y Emergencias 24h
              </div>
              {poisByCat.HOSPITAL.slice(0, 3).map((poi) => (
                <div
                  key={poi.id}
                  className="bg-white rounded-xl border border-emerald-200 px-3 py-2 flex items-center justify-between gap-2 text-xs"
                >
                  <div className="min-w-0">
                    <div className="font-bold text-[#0D0F12] truncate">{poi.name}</div>
                    <div className="text-[10px] text-neutral-500 truncate">
                      {poi.address} ({poi.city})
                    </div>
                  </div>
                  <span className="px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-900 text-[10px] font-extrabold whitespace-nowrap">
                    {poi.distanceKm} km {poi.cardinal}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
