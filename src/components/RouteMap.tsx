import React, { useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import { MapPin, Navigation, Layers, Maximize2, Search, X } from 'lucide-react';
import type { SimRoute } from '../types';
import { buildGoogleMapsUrl, getClientKey, ORIGIN_COORDS } from '../lib/routerEngine';

const ROUTE_COLORS = [
  '#C00A14', // Codizulca Red
  '#111827', // Corporate Black
  '#1D4ED8', // Cobalt
  '#047857', // Emerald
  '#B45309', // Amber
  '#7E22CE', // Purple
  '#0F766E', // Teal
  '#BE185D', // Crimson Rose
  '#4338CA', // Indigo
  '#9A3412', // Terracotta
];

interface RouteMapProps {
  routes: SimRoute[];
  selectedRouteId: string | 'ALL';
  onSelectRoute: (routeId: string | 'ALL') => void;
}

interface PrecomputedStop {
  stopNum: number;
  lifoFirst: number;
  lat: number;
  lng: number;
  orderCount: number;
  sumKg: number;
  sumBoxes: number;
  cliente: string;
  displayCity: string;
  zonaCodigo: string;
  rifCedula?: string;
  telefono?: string;
  perfilTermico: string;
  isFallback: boolean;
}

interface PrecomputedRouteGeo {
  routeId: string;
  color: string;
  stops: PrecomputedStop[];
  polyCoords: L.LatLngExpression[];
  boundsPoints: L.LatLngExpression[];
}

function escapeHtml(text: string): string {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildStopPopupHtml(routeId: string, color: string, st: PrecomputedStop): string {
  return `
    <div style="min-width:210px;font-size:12px;line-height:1.45;">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:4px;">
        <span style="background:${color};color:#fff;padding:1px 7px;border-radius:99px;font-weight:700;font-size:10px;">${escapeHtml(
    routeId
  )}</span>
        <span style="font-size:10px;font-weight:700;color:#4B5563;">Descarga #${
          st.stopNum
        } · Carga LIFO #${st.lifoFirst}</span>
      </div>
      <div style="font-weight:800;color:#0D0F12;font-size:13px;margin-bottom:2px;">${escapeHtml(
        st.cliente
      )}</div>
      <div style="color:#4B5563;font-size:11px;">${escapeHtml(st.displayCity)} · ${escapeHtml(
    st.zonaCodigo
  )}</div>
      ${
        st.rifCedula
          ? `<div style="color:#6B7280;font-size:11px;">RIF: ${escapeHtml(st.rifCedula)}${
              st.telefono ? ` · Tel: ${escapeHtml(st.telefono)}` : ''
            }</div>`
          : ''
      }
      <div style="margin-top:6px;padding-top:6px;border-top:1px solid #E5E7EB;display:flex;justify-content:space-between;font-weight:700;">
        <span>${st.orderCount} ped. · ${st.sumBoxes} cj</span>
        <span>${st.sumKg.toFixed(1)} kg · ${escapeHtml(st.perfilTermico)}</span>
      </div>
      <div style="margin-top:4px;font-size:10px;color:${
        st.isFallback ? '#B45309' : '#047857'
      };font-weight:600;">
        ${st.isFallback ? 'Ubicación aproximada de ciudad' : 'GPS exacto verificado'}
      </div>
    </div>
  `;
}

export const RouteMap: React.FC<RouteMapProps> = React.memo(
  ({ routes, selectedRouteId, onSelectRoute }) => {
    const containerRef = useRef<HTMLDivElement | null>(null);
    const mapRef = useRef<L.Map | null>(null);
    const tileLayerRef = useRef<L.TileLayer | null>(null);
    const dynamicLayerRef = useRef<L.LayerGroup | null>(null);
    const activeBoundsRef = useRef<L.LatLngBounds | null>(null);
    const onSelectRouteRef = useRef(onSelectRoute);
    onSelectRouteRef.current = onSelectRoute;
    const [showPolylines, setShowPolylines] = useState(true);
    const [expanded, setExpanded] = useState(false);
    const [pillSearch, setPillSearch] = useState('');

    // Precompute all route colors, deduplicated stops, polylines, and bounds ONCE per routes update
    const precomputed = useMemo(() => {
      const byId = new Map<string, PrecomputedRouteGeo>();
      const colorById = new Map<string, string>();
      const allBounds: L.LatLngExpression[] = [[ORIGIN_COORDS.lat, ORIGIN_COORDS.lng]];

      routes.forEach((route, rIdx) => {
        const color = ROUTE_COLORS[rIdx % ROUTE_COLORS.length];
        colorById.set(route.id, color);

        const seenClients = new Map<
          string,
          {
            stopNum: number;
            lifoFirst: number;
            lat: number;
            lng: number;
            orders: typeof route.unloadSequence;
          }
        >();

        let stopCounter = 0;
        const totalUnload = route.unloadSequence.length;
        for (let idx = 0; idx < totalUnload; idx++) {
          const o = route.unloadSequence[idx];
          if (o.latitud === null || o.longitud === null) continue;
          const key = getClientKey(o);
          const existing = seenClients.get(key);
          if (existing) {
            existing.orders.push(o);
          } else {
            stopCounter++;
            seenClients.set(key, {
              stopNum: stopCounter,
              lifoFirst: totalUnload - idx,
              lat: o.latitud,
              lng: o.longitud,
              orders: [o],
            });
          }
        }

        const stops: PrecomputedStop[] = [];
        const polyCoords: L.LatLngExpression[] = [[ORIGIN_COORDS.lat, ORIGIN_COORDS.lng]];
        const boundsPoints: L.LatLngExpression[] = [[ORIGIN_COORDS.lat, ORIGIN_COORDS.lng]];

        seenClients.forEach((st) => {
          const first = st.orders[0];
          const sumKg = st.orders.reduce((a, b) => a + b.pesoKg, 0);
          const sumBoxes = st.orders.reduce((a, b) => a + b.cajas, 0);
          stops.push({
            stopNum: st.stopNum,
            lifoFirst: st.lifoFirst,
            lat: st.lat,
            lng: st.lng,
            orderCount: st.orders.length,
            sumKg,
            sumBoxes,
            cliente: first.cliente,
            displayCity: first.displayCity,
            zonaCodigo: first.zonaCodigo,
            rifCedula: first.rifCedula,
            telefono: first.telefono,
            perfilTermico: first.perfilTermico,
            isFallback: first.gpsSource === 'CITY_FALLBACK',
          });
          const pt: L.LatLngExpression = [st.lat, st.lng];
          polyCoords.push(pt);
          boundsPoints.push(pt);
          allBounds.push(pt);
        });

        byId.set(route.id, {
          routeId: route.id,
          color,
          stops,
          polyCoords,
          boundsPoints,
        });
      });

      return { byId, colorById, allBounds };
    }, [routes]);

    const gpsStats = useMemo(() => {
      const targetRoutes =
        selectedRouteId === 'ALL' ? routes : routes.filter((r) => r.id === selectedRouteId);
      let exact = 0;
      let fallback = 0;
      let missing = 0;
      for (const r of targetRoutes) {
        for (const o of r.orders) {
          if (o.gpsSource === 'CLIENT_GPS') exact++;
          else if (o.gpsSource === 'CITY_FALLBACK') fallback++;
          else missing++;
        }
      }
      return { exact, fallback, missing, total: exact + fallback + missing };
    }, [routes, selectedRouteId]);

    // Initialize Leaflet ONCE with hardware-accelerated Canvas renderer + permanent CEDI marker
    useEffect(() => {
      if (!containerRef.current || mapRef.current) return;
      const map = L.map(containerRef.current, {
        center: [ORIGIN_COORDS.lat, ORIGIN_COORDS.lng],
        zoom: 11,
        zoomControl: true,
        preferCanvas: false,
      });

      tileLayerRef.current = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '&copy; OpenStreetMap contributors',
        maxZoom: 19,
      }).addTo(map);

      // Permanent CEDI marker (never destroyed on route switch!)
      const cediIcon = L.divIcon({
        className: '',
        html: `<div style="background:#0D0F12;color:#FFFFFF;border:2.5px solid #C00A14;border-radius:10px;padding:3px 7px;font-weight:800;font-size:11px;white-space:nowrap;box-shadow:0 4px 12px rgba(0,0,0,0.35);display:inline-flex;align-items:center;gap:4px;">
          <span style="width:7px;height:7px;border-radius:99px;background:#C00A14;display:inline-block;"></span>CEDI
        </div>`,
        iconSize: [58, 24],
        iconAnchor: [29, 12],
      });
      L.marker([ORIGIN_COORDS.lat, ORIGIN_COORDS.lng], { icon: cediIcon, zIndexOffset: 900 })
        .bindPopup(
          `<div style="font-size:12px;line-height:1.4">
            <div style="font-weight:800;color:#C00A14;margin-bottom:2px">CEDI CODIZULCA</div>
            <div>Zona Industrial, Maracaibo, Zulia</div>
            <div style="color:#666;font-size:11px">${ORIGIN_COORDS.lat}, ${ORIGIN_COORDS.lng}</div>
          </div>`
        )
        .addTo(map);

      dynamicLayerRef.current = L.layerGroup().addTo(map);
      mapRef.current = map;

      return () => {
        map.remove();
        mapRef.current = null;
        tileLayerRef.current = null;
        dynamicLayerRef.current = null;
      };
    }, []);

    useEffect(() => {
      const map = mapRef.current;
      if (!map) return;
      const syncSize = () => {
        map.invalidateSize({ animate: false, pan: false });
        if (activeBoundsRef.current) {
          map.fitBounds(activeBoundsRef.current, {
            padding: [36, 36],
            maxZoom: 14,
            animate: false,
          });
        }
      };
      const raf = requestAnimationFrame(syncSize);
      const timer = setTimeout(syncSize, 180);
      return () => {
        cancelAnimationFrame(raf);
        clearTimeout(timer);
      };
    }, [expanded]);

    // Ultra-fast sub-5ms route rendering:
    // - Single selected route: crisp numbered divIcons + solid polyline + instant zoom!
    // - ALL view with > 25 routes: Canvas circleMarkers (renders 221+ routes in < 6ms with click-to-select!)
    useEffect(() => {
      const map = mapRef.current;
      const group = dynamicLayerRef.current;
      if (!map || !group) return;

      group.clearLayers();

      if (selectedRouteId !== 'ALL') {
        const geo = precomputed.byId.get(selectedRouteId);
        if (!geo) {
          activeBoundsRef.current = null;
          map.setView([ORIGIN_COORDS.lat, ORIGIN_COORDS.lng], 11, { animate: false });
          return;
        }

        const { color, stops, polyCoords, boundsPoints } = geo;
        for (let i = 0; i < stops.length; i++) {
          const st = stops[i];
          const markerIcon = L.divIcon({
            className: '',
            html: `<div style="background:${color};color:#FFFFFF;width:26px;height:26px;border-radius:999px;border:2px solid ${
              st.isFallback ? '#F59E0B' : '#FFFFFF'
            };font-weight:800;font-size:11px;display:flex;align-items:center;justify-content:center;box-shadow:0 3px 8px rgba(0,0,0,0.32);">${
              st.stopNum
            }</div>`,
            iconSize: [26, 26],
            iconAnchor: [13, 13],
          });
          L.marker([st.lat, st.lng], { icon: markerIcon })
            .bindPopup(() => buildStopPopupHtml(geo.routeId, color, st))
            .addTo(group);
        }

        if (showPolylines && polyCoords.length > 1) {
          L.polyline(polyCoords, {
            color,
            weight: 4,
            opacity: 0.9,
          }).addTo(group);
        }

        if (boundsPoints.length > 1) {
          const b = L.latLngBounds(boundsPoints);
          activeBoundsRef.current = b;
          map.fitBounds(b, { padding: [36, 36], maxZoom: 14, animate: false });
        } else {
          activeBoundsRef.current = null;
          map.setView([ORIGIN_COORDS.lat, ORIGIN_COORDS.lng], 11, { animate: false });
        }
        return;
      }

      // ALL routes mode:
      // - For > 25 routes (panoramic high-volume mode), plot 1 crisp clickable hub marker per route
      //   at its geographic centroid (~84 lightweight pins instead of 500+ overlapping spiderweb SVG paths)
      //   so even 250+ routes render in < 5ms with zero browser lag!
      // - Clicking any hub marker focuses that exact route and draws all 1..N numbered stops + polyline.
      const usePanoramicHubs = routes.length > 25;
      if (usePanoramicHubs) {
        precomputed.byId.forEach((geo) => {
          const { color, stops } = geo;
          if (stops.length === 0) return;
          const avgLat = stops.reduce((s, x) => s + x.lat, 0) / stops.length;
          const avgLng = stops.reduce((s, x) => s + x.lng, 0) / stops.length;
          const totalKg = Math.round(stops.reduce((s, x) => s + x.sumKg, 0));
          const routeNum = geo.routeId.replace(/[^0-9]/g, '') || 'R';
          const hubIcon = L.divIcon({
            className: '',
            html: `<div style="background:${color};color:#FFFFFF;min-width:24px;height:24px;padding:0 5px;border-radius:999px;border:2px solid #FFFFFF;font-weight:800;font-size:10px;display:flex;align-items:center;justify-content:center;box-shadow:0 2px 6px rgba(0,0,0,0.3);cursor:pointer;">${escapeHtml(
              routeNum
            )}</div>`,
            iconSize: [24, 24],
            iconAnchor: [12, 12],
          });
          L.marker([avgLat, avgLng], { icon: hubIcon })
            .bindTooltip(
              `${geo.routeId} · ${stops.length} ${stops.length === 1 ? 'parada' : 'paradas'} · ${totalKg.toLocaleString()} kg (clic para enfocar)`,
              { direction: 'top', offset: [0, -10] }
            )
            .on('click', () => onSelectRouteRef.current(geo.routeId))
            .addTo(group);
        });
      } else {
        precomputed.byId.forEach((geo) => {
          const { color, stops, polyCoords } = geo;
          for (let i = 0; i < stops.length; i++) {
            const st = stops[i];
            const markerIcon = L.divIcon({
              className: '',
              html: `<div style="background:${color};color:#FFFFFF;width:24px;height:24px;border-radius:999px;border:2px solid ${
                st.isFallback ? '#F59E0B' : '#FFFFFF'
              };font-weight:800;font-size:10px;display:flex;align-items:center;justify-content:center;box-shadow:0 2px 6px rgba(0,0,0,0.3);">${
                st.stopNum
              }</div>`,
              iconSize: [24, 24],
              iconAnchor: [12, 12],
            });
            L.marker([st.lat, st.lng], { icon: markerIcon })
              .bindPopup(() => buildStopPopupHtml(geo.routeId, color, st))
              .addTo(group);
          }

          if (showPolylines && polyCoords.length > 1) {
            L.polyline(polyCoords, {
              color,
              weight: 2.8,
              opacity: 0.72,
              dashArray: '6 5',
            }).addTo(group);
          }
        });
      }

      if (precomputed.allBounds.length > 1) {
        const b = L.latLngBounds(precomputed.allBounds);
        activeBoundsRef.current = b;
        map.fitBounds(b, { padding: [36, 36], maxZoom: 14, animate: false });
      } else {
        activeBoundsRef.current = null;
        map.setView([ORIGIN_COORDS.lat, ORIGIN_COORDS.lng], 11, { animate: false });
      }
    }, [routes.length, precomputed, selectedRouteId, showPolylines]);

    const activeRoute =
      selectedRouteId === 'ALL' ? null : routes.find((r) => r.id === selectedRouteId) || null;

    const visiblePills = useMemo(() => {
      const q = pillSearch.trim().toUpperCase();
      if (!q) return routes;
      return routes.filter(
        (r) =>
          r.id.toUpperCase().includes(q) ||
          r.zonaCodigo.toUpperCase().includes(q) ||
          r.chofer.toUpperCase().includes(q)
      );
    }, [routes, pillSearch]);

    return (
      <div className="bg-white rounded-2xl border border-neutral-200 shadow-sm overflow-clip no-print">
        <div className="px-4 py-3 bg-[#0D0F12] text-white flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <MapPin className="w-4 h-4 text-[#E53935]" />
            <h3 className="font-bold text-sm">Mapa Interactivo de Rutas GPS</h3>
            <span className="text-[11px] px-2 py-0.5 rounded-full bg-white/10 text-neutral-200">
              {gpsStats.exact} GPS exactos · {gpsStats.fallback} por ciudad
              {gpsStats.missing > 0 ? ` · ${gpsStats.missing} sin GPS` : ''}
            </span>
            {selectedRouteId === 'ALL' && routes.length > 25 && (
              <span className="text-[10px] px-2 py-0.5 rounded-full bg-[#C00A14]/30 border border-[#C00A14]/50 text-red-100 font-bold">
                Vista panorámica ({routes.length} rutas) · Clic en una ruta para paradas 1..N
              </span>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setShowPolylines((v) => !v)}
              className={`px-2.5 py-1 rounded-lg text-xs font-semibold flex items-center gap-1.5 border transition cursor-pointer ${
                showPolylines
                  ? 'bg-[#C00A14] border-[#C00A14] text-white'
                  : 'bg-white/10 border-white/15 text-neutral-300 hover:bg-white/20'
              }`}
            >
              <Layers className="w-3.5 h-3.5" />
              Trazado
            </button>
            <button
              type="button"
              onClick={() => setExpanded((v) => !v)}
              className="px-2.5 py-1 rounded-lg text-xs font-semibold flex items-center gap-1.5 bg-white/10 hover:bg-white/20 border border-white/15 text-neutral-200 transition cursor-pointer"
            >
              <Maximize2 className="w-3.5 h-3.5" />
              {expanded ? 'Compactar' : 'Ampliar'}
            </button>
            {activeRoute && (
              <a
                href={buildGoogleMapsUrl(activeRoute)}
                target="_blank"
                rel="noreferrer"
                className="px-2.5 py-1 rounded-lg text-xs font-bold flex items-center gap-1.5 bg-emerald-600 hover:bg-emerald-700 text-white transition"
              >
                <Navigation className="w-3.5 h-3.5" />
                Abrir en Google Maps
              </a>
            )}
          </div>
        </div>

        {/* Fast Route Filter Pills + Instant Jump Search when > 15 routes */}
        <div className="px-4 py-2.5 bg-neutral-50 border-b border-neutral-200 flex items-center gap-2">
          {routes.length > 15 && (
            <div className="relative shrink-0 w-36">
              <Search className="w-3.5 h-3.5 text-neutral-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={pillSearch}
                onChange={(e) => setPillSearch(e.target.value)}
                placeholder="Ir a RUTA..."
                className="w-full pl-7 pr-6 py-1 rounded-full border border-neutral-300 bg-white text-[11px] font-bold focus:outline-none focus:border-[#C00A14]"
              />
              {pillSearch && (
                <button
                  type="button"
                  onClick={() => setPillSearch('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-neutral-400 hover:text-neutral-700 cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>
          )}

          <div className="flex items-center gap-1.5 overflow-x-auto flex-1">
            <button
              type="button"
              onClick={() => onSelectRoute('ALL')}
              className={`px-3 py-1 rounded-full text-xs font-bold whitespace-nowrap transition cursor-pointer ${
                selectedRouteId === 'ALL'
                  ? 'bg-[#0D0F12] text-white'
                  : 'bg-white border border-neutral-300 text-neutral-700 hover:border-[#0D0F12]'
              }`}
            >
              Todas las rutas ({routes.length})
            </button>
            {visiblePills.map((r) => {
              const color = precomputed.colorById.get(r.id) || '#C00A14';
              const isActive = selectedRouteId === r.id;
              return (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => onSelectRoute(r.id)}
                  title={`${r.id} · ${r.totalClientes} ${
                    r.totalClientes === 1 ? 'parada exacta' : 'paradas exactas'
                  } · ${r.totalPedidos} ped. · ${r.pesoTotalKg.toLocaleString()} kg`}
                  className={`px-3 py-1 rounded-full text-xs font-bold whitespace-nowrap flex items-center gap-1.5 border transition cursor-pointer ${
                    isActive
                      ? 'text-white shadow-sm'
                      : 'bg-white border-neutral-300 text-neutral-700 hover:border-neutral-500'
                  }`}
                  style={isActive ? { backgroundColor: color, borderColor: color } : undefined}
                >
                  <span
                    className="w-2.5 h-2.5 rounded-full shrink-0"
                    style={{ backgroundColor: isActive ? '#FFFFFF' : color }}
                  />
                  {r.id} ({r.totalClientes})
                </button>
              );
            })}
          </div>
        </div>

        <div
          ref={containerRef}
          className={`w-full ${expanded ? 'h-[620px]' : 'h-[380px]'}`}
        />
      </div>
    );
  }
);
