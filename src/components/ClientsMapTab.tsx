import React, { useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import {
  MapPin,
  Search,
  Plus,
  Edit3,
  Download,
  Crosshair,
  X,
  ChevronLeft,
  ChevronRight,
  Trash2,
  Filter,
  Building2,
  Compass,
  Check,
  ChevronDown,
  Users,
  UserCheck,
  RotateCcw,
} from 'lucide-react';
import type { EnrClienteUbicacion, EnrZona, UserRole } from '../types';
import { ORIGIN_COORDS } from '../lib/routerEngine';
import { exportClientsExcel } from '../lib/exporter';
import {
  DEFAULT_SELLER_TO_SUPERVISOR,
  DEFAULT_SUPERVISOR_LIST,
  loadSupervisorAssignments,
  loadSupervisorsList,
  normalizeSellerKey,
  OFFICIAL_SELLER_NAMES,
  resolveSellerDisplayName,
  resolveSellerSupervisor,
  saveSupervisorAssignments,
  saveSupervisorsList,
  UNASSIGNED_SUPERVISOR_LABEL,
} from '../lib/sellerDirectory';
import {
  ActiveFilterChips,
  MultiSelectDropdown,
  type FilterChipItem,
} from './MultiSelectDropdown';

function normCitySearch(text: string): string {
  return String(text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .trim();
}

interface ClientsMapTabProps {
  clients: EnrClienteUbicacion[];
  zones: EnrZona[];
  userRole: UserRole;
  onUpdateClient: (
    id: number,
    patch: Partial<EnrClienteUbicacion>
  ) => Promise<EnrClienteUbicacion>;
  onCreateClient: (
    rec: Omit<EnrClienteUbicacion, 'id' | 'cliente_norm' | 'updated_at'>
  ) => Promise<EnrClienteUbicacion>;
  onDeleteClient: (id: number) => Promise<void>;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}

const ZONE_COLOR_MAP: Record<string, string> = {
  'Z-01': '#C00A14',
  'Z-02': '#1D4ED8',
  'Z-03': '#047857',
  'Z-04': '#111827',
  'Z-05': '#B45309',
  'Z-06': '#7E22CE',
  'Z-07': '#0F766E',
  'Z-08': '#6B7280',
  'Z-09': '#BE185D',
  'Z-10': '#4338CA',
  'Z-99': '#EA580C',
};

const PAGE_SIZE = 40;

export const ClientsMapTab: React.FC<ClientsMapTabProps> = ({
  clients,
  zones,
  userRole,
  onUpdateClient,
  onCreateClient,
  onDeleteClient,
  onNotify,
}) => {
  const canEdit = userRole === 'MASTER' || userRole === 'COORDINADOR_RUTAS';
  const isMaster = userRole === 'MASTER';

  const [search, setSearch] = useState('');
  const [selectedClientIds, setSelectedClientIds] = useState<number[]>([]);
  const [clientMenuOpen, setClientMenuOpen] = useState(false);
  const [selectedSupervisors, setSelectedSupervisors] = useState<string[]>([]);
  const [selectedSellers, setSelectedSellers] = useState<string[]>([]);
  const [supervisorMap, setSupervisorMap] = useState<Record<string, string>>(() =>
    loadSupervisorAssignments()
  );
  const [supervisorsList, setSupervisorsList] = useState<string[]>(() =>
    loadSupervisorsList(loadSupervisorAssignments())
  );
  const [showSupervisorModal, setShowSupervisorModal] = useState(false);
  const [newSupervisorInput, setNewSupervisorInput] = useState('');
  const [selectedZones, setSelectedZones] = useState<string[]>([]);
  const [selectedCities, setSelectedCities] = useState<string[]>([]);
  const [page, setPage] = useState(1);

  const clientSearchBoxRef = useRef<HTMLDivElement | null>(null);
  const selectedClientIdSet = useMemo(() => new Set(selectedClientIds), [selectedClientIds]);

  useEffect(() => {
    if (!clientMenuOpen) return;
    const onOutside = (e: MouseEvent) => {
      if (clientSearchBoxRef.current && !clientSearchBoxRef.current.contains(e.target as Node)) {
        setClientMenuOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setClientMenuOpen(false);
    };
    document.addEventListener('mousedown', onOutside);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onOutside);
      document.removeEventListener('keydown', onKey);
    };
  }, [clientMenuOpen]);

  const [editingClient, setEditingClient] = useState<EnrClienteUbicacion | null>(null);
  const [isCreating, setIsCreating] = useState(false);
  const [saving, setSaving] = useState(false);

  // Main map refs
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const markersLayerRef = useRef<L.LayerGroup | null>(null);
  const canvasRendererRef = useRef<L.Canvas | null>(null);

  // Modal picker map refs
  const pickerMapElRef = useRef<HTMLDivElement | null>(null);
  const pickerMapRef = useRef<L.Map | null>(null);
  const pickerMarkerRef = useRef<L.Marker | null>(null);

  const cityOptions = useMemo(() => {
    const map = new Map<string, { label: string; state: string; count: number }>();
    clients.forEach((c) => {
      const rawCity = (c.municipio || '').trim();
      if (!rawCity) return;
      const key = normCitySearch(rawCity);
      const existing = map.get(key);
      if (existing) {
        existing.count += 1;
        if (!existing.state && c.estado_geo) existing.state = c.estado_geo.trim();
      } else {
        map.set(key, {
          label: rawCity,
          state: (c.estado_geo || '').trim(),
          count: 1,
        });
      }
    });
    return Array.from(map.entries())
      .map(([value, info]) => ({
        value,
        label: info.label,
        sublabel: info.state || undefined,
        count: info.count,
      }))
      .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
  }, [clients]);

  const zoneOptions = useMemo(() => {
    const counts = new Map<string, number>();
    clients.forEach((c) => {
      const z = c.zona_codigo || 'Z-99';
      counts.set(z, (counts.get(z) || 0) + 1);
    });
    return zones.map((z) => ({
      value: z.codigo,
      label: `${z.codigo} · ${z.etiqueta_corta}`,
      sublabel: z.nombre,
      count: counts.get(z.codigo) || 0,
    }));
  }, [clients, zones]);

  // All unique sellers present in clients (with display name, client count, and assigned supervisor)
  const sellerDirectoryStats = useMemo(() => {
    const byKey = new Map<
      string,
      { key: string; displayName: string; supervisor: string; clientCount: number }
    >();

    // Ensure official sellers appear in supervisor assignment modal even if 0 clients
    OFFICIAL_SELLER_NAMES.forEach((name) => {
      const key = normalizeSellerKey(name);
      if (!key) return;
      byKey.set(key, {
        key,
        displayName: name,
        supervisor: resolveSellerSupervisor(name, supervisorMap),
        clientCount: 0,
      });
    });

    clients.forEach((c) => {
      const displayName = resolveSellerDisplayName(c.vendedor) || 'Sin vendedor';
      const key = normalizeSellerKey(displayName);
      if (!key || key === 'SIN VENDEDOR') return;
      const existing = byKey.get(key);
      if (existing) {
        existing.clientCount += 1;
      } else {
        byKey.set(key, {
          key,
          displayName,
          supervisor: resolveSellerSupervisor(displayName, supervisorMap),
          clientCount: 1,
        });
      }
    });

    return Array.from(byKey.values()).sort(
      (a, b) => b.clientCount - a.clientCount || a.displayName.localeCompare(b.displayName)
    );
  }, [clients, supervisorMap]);

  const supervisorOptions = useMemo(() => {
    const map = new Map<string, { sellers: number; clients: number }>();
    supervisorsList.forEach((sup) => map.set(sup, { sellers: 0, clients: 0 }));

    sellerDirectoryStats.forEach((s) => {
      if (s.clientCount === 0 && s.supervisor === UNASSIGNED_SUPERVISOR_LABEL) return;
      const cur = map.get(s.supervisor) || { sellers: 0, clients: 0 };
      cur.sellers += 1;
      cur.clients += s.clientCount;
      map.set(s.supervisor, cur);
    });

    return Array.from(map.entries())
      .filter(([sup, st]) => st.clients > 0 || st.sellers > 0 || sup !== UNASSIGNED_SUPERVISOR_LABEL)
      .sort(([a, stA], [b, stB]) => {
        if (a === UNASSIGNED_SUPERVISOR_LABEL) return 1;
        if (b === UNASSIGNED_SUPERVISOR_LABEL) return -1;
        return stB.clients - stA.clients || a.localeCompare(b);
      })
      .map(([sup, st]) => ({
        value: sup,
        label: sup,
        sublabel: `${st.sellers} ${st.sellers === 1 ? 'vendedor' : 'vendedores'}`,
        count: st.clients,
        dotColor:
          sup === UNASSIGNED_SUPERVISOR_LABEL ? 'bg-amber-400' : 'bg-[#C00A14]',
      }));
  }, [sellerDirectoryStats, supervisorsList]);

  // Cascading Sellers options: when Supervisor(s) are selected, shows ONLY that supervisor's salespeople!
  const visibleSellersForFilter = useMemo(() => {
    const list = sellerDirectoryStats.filter((s) => s.clientCount > 0);
    if (selectedSupervisors.length === 0) return list;
    return list.filter((s) => selectedSupervisors.includes(s.supervisor));
  }, [selectedSupervisors, sellerDirectoryStats]);

  const sellerOptions = useMemo(
    () =>
      visibleSellersForFilter.map((s) => ({
        value: s.key,
        label: s.displayName,
        sublabel:
          s.supervisor === UNASSIGNED_SUPERVISOR_LABEL
            ? 'Sin supervisor'
            : `Sup: ${s.supervisor}`,
        count: s.clientCount,
      })),
    [visibleSellersForFilter]
  );

  const handleChangeSupervisors = (nextSupervisors: string[]) => {
    setSelectedSupervisors(nextSupervisors);
    if (nextSupervisors.length > 0 && selectedSellers.length > 0) {
      // Prune any previously selected sellers that don't belong to the newly chosen supervisor(s)
      const allowedKeys = new Set(
        sellerDirectoryStats
          .filter((s) => nextSupervisors.includes(s.supervisor))
          .map((s) => s.key)
      );
      setSelectedSellers((prev) => prev.filter((k) => allowedKeys.has(k)));
    }
    setPage(1);
  };

  const handleAssignSellerSupervisor = (sellerKey: string, nextSupervisor: string) => {
    setSupervisorMap((prev) => {
      const next = { ...prev };
      if (!nextSupervisor || nextSupervisor === UNASSIGNED_SUPERVISOR_LABEL) {
        next[sellerKey] = '';
      } else {
        next[sellerKey] = nextSupervisor;
      }
      saveSupervisorAssignments(next);
      return next;
    });
  };

  const handleAddCustomSupervisor = () => {
    const clean = newSupervisorInput.trim();
    if (!clean) return;
    if (!supervisorsList.some((s) => s.toUpperCase() === clean.toUpperCase())) {
      const nextList = [...supervisorsList, clean].sort((a, b) => a.localeCompare(b));
      setSupervisorsList(nextList);
      saveSupervisorsList(nextList);
      onNotify(`Supervisor "${clean}" agregado al directorio.`);
    }
    setNewSupervisorInput('');
  };

  const stats = useMemo(() => {
    const withGps = clients.filter((c) => c.latitud !== null && c.longitud !== null).length;
    const withCod = clients.filter((c) => Boolean(c.cod_cliente)).length;
    return {
      total: clients.length,
      withGps,
      noGps: clients.length - withGps,
      gpsPct: clients.length > 0 ? ((withGps / clients.length) * 100).toFixed(1) : '0',
      withCod,
    };
  }, [clients]);

  // Candidates inside the Client Search Multi-Select dropdown (respects Supervisor/Seller/City/Zone/GPS filters)
  const clientDropdownMatches = useMemo(() => {
    const q = normCitySearch(search);
    const pool = clients.filter((c) => {
      const sellerName = resolveSellerDisplayName(c.vendedor);
      const sellerKey = normalizeSellerKey(sellerName);
      const sellerSup = resolveSellerSupervisor(c.vendedor, supervisorMap);
      if (selectedSupervisors.length > 0 && !selectedSupervisors.includes(sellerSup)) {
        return false;
      }
      if (selectedSellers.length > 0 && !selectedSellers.includes(sellerKey)) {
        return false;
      }
      if (selectedZones.length > 0 && !selectedZones.includes(c.zona_codigo || 'Z-99')) {
        return false;
      }
      if (selectedCities.length > 0 && !selectedCities.includes(normCitySearch(c.municipio))) {
        return false;
      }
      if (
        q &&
        !(
          normCitySearch(c.cod_cliente).includes(q) ||
          normCitySearch(c.cliente).includes(q) ||
          normCitySearch(c.rif_cedula).includes(q) ||
          normCitySearch(c.municipio).includes(q) ||
          normCitySearch(sellerName).includes(q) ||
          normCitySearch(sellerSup).includes(q) ||
          normCitySearch(c.vendedor).includes(q)
        )
      ) {
        return false;
      }
      return true;
    });
    // Pin already-selected clients to the top so user can quickly review or uncheck them
    const pinned = pool.filter((c) => selectedClientIdSet.has(c.id));
    const rest = pool.filter((c) => !selectedClientIdSet.has(c.id));
    return { total: pool.length, visible: [...pinned, ...rest].slice(0, 80) };
  }, [
    clients,
    search,
    selectedCities,
    selectedClientIdSet,
    selectedSellers,
    selectedSupervisors,
    selectedZones,
    supervisorMap,
  ]);

  const toggleClientSelection = (id: number) => {
    setSelectedClientIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
    setPage(1);
  };

  const filtered = useMemo(() => {
    const q = normCitySearch(search);
    return clients.filter((c) => {
      if (selectedClientIds.length > 0) {
        return selectedClientIdSet.has(c.id);
      }
      const sellerName = resolveSellerDisplayName(c.vendedor);
      const sellerKey = normalizeSellerKey(sellerName);
      const sellerSup = resolveSellerSupervisor(c.vendedor, supervisorMap);
      if (selectedSupervisors.length > 0 && !selectedSupervisors.includes(sellerSup)) {
        return false;
      }
      if (selectedSellers.length > 0 && !selectedSellers.includes(sellerKey)) {
        return false;
      }
      if (selectedZones.length > 0 && !selectedZones.includes(c.zona_codigo || 'Z-99')) {
        return false;
      }
      if (selectedCities.length > 0 && !selectedCities.includes(normCitySearch(c.municipio))) {
        return false;
      }
      if (
        q &&
        !(
          normCitySearch(c.cliente).includes(q) ||
          normCitySearch(c.rif_cedula).includes(q) ||
          normCitySearch(c.cod_cliente).includes(q) ||
          normCitySearch(c.municipio).includes(q) ||
          normCitySearch(c.estado_geo).includes(q) ||
          normCitySearch(sellerName).includes(q) ||
          normCitySearch(sellerSup).includes(q) ||
          normCitySearch(c.vendedor).includes(q)
        )
      ) {
        return false;
      }
      return true;
    });
  }, [
    clients,
    search,
    selectedCities,
    selectedClientIdSet,
    selectedClientIds.length,
    selectedSellers,
    selectedSupervisors,
    selectedZones,
    supervisorMap,
  ]);

  const activeFilterChips = useMemo<FilterChipItem[]>(() => {
    const chips: FilterChipItem[] = [];
    selectedClientIds.forEach((cid) => {
      const cl = clients.find((c) => c.id === cid);
      if (!cl) return;
      chips.push({
        key: `cl-${cid}`,
        group: 'Cliente',
        label: `${cl.cod_cliente || cl.rif_cedula || `#${cl.id}`} · ${cl.cliente}`,
        onRemove: () => {
          setSelectedClientIds((prev) => prev.filter((x) => x !== cid));
          setPage(1);
        },
      });
    });
    if (search.trim() && selectedClientIds.length === 0) {
      chips.push({
        key: 'q',
        group: 'Búsqueda',
        label: search.trim(),
        onRemove: () => {
          setSearch('');
          setPage(1);
        },
      });
    }
    selectedSupervisors.forEach((sup) => {
      chips.push({
        key: `sup-${sup}`,
        group: 'Supervisor',
        label: sup,
        onRemove: () => handleChangeSupervisors(selectedSupervisors.filter((x) => x !== sup)),
      });
    });
    selectedSellers.forEach((sKey) => {
      const found = sellerDirectoryStats.find((s) => s.key === sKey);
      chips.push({
        key: `sel-${sKey}`,
        group: 'Vendedor',
        label: found ? found.displayName : sKey,
        onRemove: () => {
          setSelectedSellers((prev) => prev.filter((x) => x !== sKey));
          setPage(1);
        },
      });
    });
    selectedCities.forEach((cityKey) => {
      const opt = cityOptions.find((o) => o.value === cityKey);
      chips.push({
        key: `city-${cityKey}`,
        group: 'Ciudad',
        label: opt ? opt.label : cityKey,
        onRemove: () => {
          setSelectedCities((prev) => prev.filter((x) => x !== cityKey));
          setPage(1);
        },
      });
    });
    selectedZones.forEach((zCode) => {
      const opt = zoneOptions.find((o) => o.value === zCode);
      chips.push({
        key: `zone-${zCode}`,
        group: 'Zona',
        label: opt ? opt.label : zCode,
        onRemove: () => {
          setSelectedZones((prev) => prev.filter((x) => x !== zCode));
          setPage(1);
        },
      });
    });
    return chips;
  }, [
    cityOptions,
    clients,
    search,
    selectedCities,
    selectedClientIds,
    selectedSellers,
    selectedSupervisors,
    selectedZones,
    sellerDirectoryStats,
    zoneOptions,
  ]);

  const clearAllFilters = () => {
    setSearch('');
    setSelectedClientIds([]);
    setSelectedSupervisors([]);
    setSelectedSellers([]);
    setSelectedCities([]);
    setSelectedZones([]);
    setPage(1);
  };

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageRows = useMemo(
    () => filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE),
    [filtered, safePage]
  );

  // Initialize main canvas-accelerated Leaflet map
  useEffect(() => {
    if (!mapContainerRef.current || mapRef.current) return;
    const canvasRenderer = L.canvas({ padding: 0.5 });
    canvasRendererRef.current = canvasRenderer;

    const map = L.map(mapContainerRef.current, {
      center: [ORIGIN_COORDS.lat, ORIGIN_COORDS.lng],
      zoom: 10,
      preferCanvas: true,
    });

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
      maxZoom: 19,
    }).addTo(map);

    markersLayerRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;

    return () => {
      map.remove();
      mapRef.current = null;
      markersLayerRef.current = null;
    };
  }, []);

  // Re-plot filtered clients smoothly using Canvas CircleMarkers (supports 2,400+ pins at 60fps!)
  useEffect(() => {
    const map = mapRef.current;
    const layer = markersLayerRef.current;
    const renderer = canvasRendererRef.current;
    if (!map || !layer || !renderer) return;

    layer.clearLayers();
    const boundsPts: L.LatLngExpression[] = [];

    // CEDI pin
    L.circleMarker([ORIGIN_COORDS.lat, ORIGIN_COORDS.lng], {
      renderer,
      radius: 8,
      color: '#FFFFFF',
      weight: 2.5,
      fillColor: '#0D0F12',
      fillOpacity: 1,
    })
      .bindPopup('<b>CEDI CODIZULCA</b><br/>Zona Industrial, Maracaibo')
      .addTo(layer);

    filtered.forEach((cl) => {
      if (cl.latitud === null || cl.longitud === null) return;
      const color = ZONE_COLOR_MAP[cl.zona_codigo || 'Z-99'] || '#C00A14';
      const pt: L.LatLngExpression = [cl.latitud, cl.longitud];
      boundsPts.push(pt);

      const cm = L.circleMarker(pt, {
        renderer,
        radius: filtered.length > 600 ? 4.5 : 6,
        color: '#FFFFFF',
        weight: 1,
        fillColor: color,
        fillOpacity: 0.88,
      });

      const popupEl = document.createElement('div');
      popupEl.style.fontSize = '12px';
      popupEl.style.minWidth = '200px';
      popupEl.innerHTML = `
        <div style="font-weight:800;color:#0D0F12;margin-bottom:2px;">${cl.cliente}</div>
        <div style="color:#4B5563;font-size:11px;">${cl.municipio || ''} · ${cl.estado_geo || ''}</div>
        <div style="color:#6B7280;font-size:11px;margin-top:2px;">
          RIF: ${cl.rif_cedula || '-'} · Cód S4us: <b>${cl.cod_cliente || 'N/A'}</b>
        </div>
        <div style="margin-top:4px;font-size:11px;">
          <span style="background:${color};color:#fff;padding:1px 6px;border-radius:99px;font-weight:700;">${
        cl.zona_codigo || 'Z-99'
      }</span>
          <span style="margin-left:6px;color:#374151;font-weight:600;">${
            resolveSellerDisplayName(cl.vendedor) || cl.tipo_cliente || ''
          }</span>
        </div>
      `;

      if (canEdit) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.textContent = 'Editar pin / zona';
        btn.style.cssText =
          'margin-top:8px;width:100%;background:#C00A14;color:#fff;border:none;border-radius:8px;padding:5px 8px;font-size:11px;font-weight:700;cursor:pointer;';
        btn.onclick = () => {
          setIsCreating(false);
          setEditingClient({ ...cl, vendedor: resolveSellerDisplayName(cl.vendedor) });
        };
        popupEl.appendChild(btn);
      }

      cm.bindPopup(popupEl).addTo(layer);
    });

    if (boundsPts.length === 1 && selectedClientIds.length === 1) {
      const single = filtered.find((c) => c.latitud !== null && c.longitud !== null);
      if (single && single.latitud !== null && single.longitud !== null) {
        map.setView([single.latitud, single.longitud], 16, { animate: true });
        L.popup()
          .setLatLng([single.latitud, single.longitud])
          .setContent(
            `<div style="font-size:12px;"><b>${single.cod_cliente ? `${single.cod_cliente} · ` : ''}${
              single.cliente
            }</b><br/>${single.municipio || ''} · ${single.zona_codigo || 'Z-99'}<br/><span style="color:#666">${single.latitud.toFixed(
              5
            )}, ${single.longitud.toFixed(5)}</span></div>`
          )
          .openOn(map);
      }
    } else if (boundsPts.length > 0 && filtered.length < clients.length) {
      map.fitBounds(L.latLngBounds(boundsPts), { padding: [36, 36], maxZoom: 15 });
    }
  }, [filtered, clients.length, canEdit, selectedClientIds.length]);

  // Modal GPS pin picker map
  useEffect(() => {
    if (!editingClient || !pickerMapElRef.current) return;

    const startLat = editingClient.latitud ?? ORIGIN_COORDS.lat;
    const startLng = editingClient.longitud ?? ORIGIN_COORDS.lng;

    const pMap = L.map(pickerMapElRef.current, {
      center: [startLat, startLng],
      zoom: editingClient.latitud !== null ? 15 : 11,
    });
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap',
      maxZoom: 19,
    }).addTo(pMap);

    const pinIcon = L.divIcon({
      className: '',
      html: `<div style="width:20px;height:20px;border-radius:99px;background:#C00A14;border:3px solid #FFFFFF;box-shadow:0 3px 10px rgba(0,0,0,0.4);"></div>`,
      iconSize: [20, 20],
      iconAnchor: [10, 10],
    });

    const mk = L.marker([startLat, startLng], { icon: pinIcon, draggable: true }).addTo(pMap);
    mk.on('dragend', () => {
      const pos = mk.getLatLng();
      setEditingClient((prev) =>
        prev ? { ...prev, latitud: +pos.lat.toFixed(6), longitud: +pos.lng.toFixed(6) } : prev
      );
    });

    pMap.on('click', (ev: L.LeafletMouseEvent) => {
      mk.setLatLng(ev.latlng);
      setEditingClient((prev) =>
        prev
          ? { ...prev, latitud: +ev.latlng.lat.toFixed(6), longitud: +ev.latlng.lng.toFixed(6) }
          : prev
      );
    });

    pickerMapRef.current = pMap;
    pickerMarkerRef.current = mk;
    setTimeout(() => pMap.invalidateSize(), 120);

    return () => {
      pMap.remove();
      pickerMapRef.current = null;
      pickerMarkerRef.current = null;
    };
    // Only re-init when opening/closing modal for a given client ID
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editingClient?.id, isCreating]);

  const focusClientOnMainMap = (cl: EnrClienteUbicacion) => {
    const map = mapRef.current;
    if (!map || cl.latitud === null || cl.longitud === null) return;
    map.setView([cl.latitud, cl.longitud], 16, { animate: true });
    L.popup()
      .setLatLng([cl.latitud, cl.longitud])
      .setContent(
        `<div style="font-size:12px;"><b>${cl.cliente}</b><br/>${cl.municipio} · ${
          cl.zona_codigo || 'Z-99'
        }<br/><span style="color:#666">${cl.latitud.toFixed(5)}, ${cl.longitud.toFixed(5)}</span></div>`
      )
      .openOn(map);
  };

  const handleSaveClient = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingClient || !editingClient.cliente.trim()) return;
    setSaving(true);
    try {
      if (isCreating) {
        await onCreateClient({
          rif_cedula: editingClient.rif_cedula,
          cod_cliente: editingClient.cod_cliente,
          cliente: editingClient.cliente.trim().toUpperCase(),
          tipo_cliente: editingClient.tipo_cliente,
          vendedor: editingClient.vendedor,
          telefono: editingClient.telefono,
          estado_geo: editingClient.estado_geo,
          municipio: editingClient.municipio,
          zona_codigo: editingClient.zona_codigo || 'Z-99',
          latitud: editingClient.latitud,
          longitud: editingClient.longitud,
          max_camion_kg: editingClient.max_camion_kg,
        });
        onNotify(`Cliente ${editingClient.cliente} agregado al mapa GPS.`);
      } else {
        await onUpdateClient(editingClient.id, {
          rif_cedula: editingClient.rif_cedula,
          cod_cliente: editingClient.cod_cliente,
          cliente: editingClient.cliente.trim().toUpperCase(),
          tipo_cliente: editingClient.tipo_cliente,
          vendedor: editingClient.vendedor,
          telefono: editingClient.telefono,
          estado_geo: editingClient.estado_geo,
          municipio: editingClient.municipio,
          zona_codigo: editingClient.zona_codigo || 'Z-99',
          latitud: editingClient.latitud,
          longitud: editingClient.longitud,
          max_camion_kg: editingClient.max_camion_kg,
        });
        onNotify(`Ubicación GPS de ${editingClient.cliente} guardada en Supabase.`);
      }
      setEditingClient(null);
      setIsCreating(false);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Error al guardar cliente.', 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* KPI strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white rounded-2xl border border-neutral-200 p-4">
          <div className="text-[11px] font-bold uppercase text-neutral-500">
            Directorio Clientes
          </div>
          <div className="text-2xl font-extrabold text-[#0D0F12] mt-1">
            {stats.total.toLocaleString()}
          </div>
          <div className="text-xs text-neutral-500">Base maestra en Supabase</div>
        </div>
        <div className="bg-white rounded-2xl border border-emerald-200 p-4">
          <div className="text-[11px] font-bold uppercase text-emerald-700">Con GPS Exacto</div>
          <div className="text-2xl font-extrabold text-emerald-700 mt-1">
            {stats.withGps.toLocaleString()}
          </div>
          <div className="text-xs text-emerald-700 font-semibold">{stats.gpsPct}% precisión</div>
        </div>
        <div className="bg-white rounded-2xl border border-amber-200 p-4">
          <div className="text-[11px] font-bold uppercase text-amber-700">Sin Coordenadas</div>
          <div className="text-2xl font-extrabold text-amber-700 mt-1">{stats.noGps}</div>
          <div className="text-xs text-neutral-500">Editables haciendo clic en el mapa</div>
        </div>
        <div className="bg-[#0D0F12] text-white rounded-2xl p-4">
          <div className="text-[11px] font-bold uppercase text-neutral-400">
            Cruzados con S4us
          </div>
          <div className="text-2xl font-extrabold text-white mt-1">
            {stats.withCod.toLocaleString()}
          </div>
          <div className="text-xs text-[#E53935] font-semibold">
            {stats.total > 0 ? `${((stats.withCod / stats.total) * 100).toFixed(1)}%` : '0%'} con
            código S4us
          </div>
        </div>
      </div>

      {/* Organized Smart Filters Panel */}
      <div className="relative z-[1100] bg-white rounded-2xl border border-neutral-200 p-4 shadow-xs space-y-3.5">
        {/* Top bar: Title + Live Counter | Action Buttons */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 pb-2.5 border-b border-neutral-100">
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center gap-1.5 text-xs font-extrabold text-[#0D0F12]">
              <Filter className="w-4 h-4 text-[#C00A14]" />
              <span>Filtros de Cartera</span>
            </div>
            <span className="px-2.5 py-0.5 rounded-full bg-neutral-100 border border-neutral-200 text-[11px] font-extrabold text-[#0D0F12]">
              {filtered.length.toLocaleString()} de {clients.length.toLocaleString()} clientes
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {canEdit && (
              <button
                type="button"
                onClick={() => setShowSupervisorModal(true)}
                className="px-3 py-1.5 rounded-xl border border-neutral-300 hover:border-[#0D0F12] bg-neutral-50 hover:bg-white text-xs font-bold text-[#0D0F12] inline-flex items-center gap-1.5 cursor-pointer transition"
                title="Asignar vendedores a cada supervisor"
              >
                <UserCheck className="w-3.5 h-3.5 text-[#C00A14]" />
                Supervisores ({supervisorsList.length})
              </button>
            )}
            <button
              type="button"
              onClick={() => exportClientsExcel(filtered)}
              className="px-3 py-1.5 rounded-xl border border-neutral-300 hover:border-[#0D0F12] text-xs font-bold text-neutral-700 inline-flex items-center gap-1.5 cursor-pointer transition"
            >
              <Download className="w-3.5 h-3.5 text-emerald-700" />
              Exportar ({filtered.length.toLocaleString()})
            </button>
            {canEdit && (
              <button
                type="button"
                onClick={() => {
                  setIsCreating(true);
                  setEditingClient({
                    id: -1,
                    rif_cedula: '',
                    cod_cliente: '',
                    cliente: '',
                    cliente_norm: '',
                    tipo_cliente: 'Detal',
                    vendedor: '',
                    telefono: '',
                    estado_geo: 'Zulia',
                    municipio: 'Maracaibo',
                    zona_codigo: 'Z-01',
                    latitud: ORIGIN_COORDS.lat,
                    longitud: ORIGIN_COORDS.lng,
                    max_camion_kg: null,
                  });
                }}
                className="px-3.5 py-1.5 rounded-xl bg-[#C00A14] hover:bg-[#9B070F] text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-sm cursor-pointer transition"
              >
                <Plus className="w-4 h-4" />
                Nuevo Cliente GPS
              </button>
            )}
          </div>
        </div>

        {/* Structured 4-Column Aligned Filter Controls */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-3 items-end">
          {/* 1. Smart Text Search + Multi-Select Client Directory (Código + Nombre) */}
          <div className="lg:col-span-4 relative" ref={clientSearchBoxRef}>
            <div className="flex items-center justify-between mb-1">
              <label className="block text-[10px] font-extrabold uppercase tracking-wider text-neutral-500">
                Clientes · Código y Nombre (Multi)
              </label>
              {selectedClientIds.length > 0 && (
                <span className="text-[10px] font-extrabold text-[#C00A14]">
                  {selectedClientIds.length} selec.
                </span>
              )}
            </div>
            <div className="relative">
              <Search className="w-4 h-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={search}
                onFocus={() => setClientMenuOpen(true)}
                onClick={() => setClientMenuOpen(true)}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setClientMenuOpen(true);
                  setPage(1);
                }}
                placeholder={
                  selectedClientIds.length > 0
                    ? `${selectedClientIds.length} cliente(s) seleccionados — busca para añadir más...`
                    : 'Buscar por código, nombre, RIF o elegir del listado...'
                }
                className={`w-full h-[36px] pl-9 pr-14 rounded-xl border text-xs font-medium text-[#0D0F12] focus:outline-none focus:border-[#C00A14] ${
                  selectedClientIds.length > 0
                    ? 'bg-red-50/50 border-[#C00A14]'
                    : 'bg-white border-neutral-300'
                }`}
              />
              <div className="absolute right-2 top-1/2 -translate-y-1/2 flex items-center gap-1">
                {(search || selectedClientIds.length > 0) && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearch('');
                      setSelectedClientIds([]);
                      setPage(1);
                    }}
                    className="p-0.5 rounded-full text-neutral-400 hover:text-[#C00A14] cursor-pointer"
                    title="Limpiar selección y búsqueda"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setClientMenuOpen((v) => !v)}
                  className="p-0.5 text-neutral-500 hover:text-[#0D0F12] cursor-pointer"
                  title="Desplegar listado de clientes"
                >
                  <ChevronDown
                    className={`w-3.5 h-3.5 transition-transform ${
                      clientMenuOpen ? 'rotate-180' : ''
                    }`}
                  />
                </button>
              </div>
            </div>

            {/* Open Smart Multi-Select Client Directory Dropdown */}
            {clientMenuOpen && (
              <div className="absolute left-0 right-0 mt-1.5 z-50 bg-white rounded-2xl border border-neutral-200 shadow-2xl overflow-hidden">
                <div className="px-3 py-2 bg-[#0D0F12] text-white flex items-center justify-between gap-2 text-[11px]">
                  <span className="font-extrabold">
                    Listado de Clientes ({clientDropdownMatches.total.toLocaleString()})
                  </span>
                  <div className="flex items-center gap-2">
                    {selectedClientIds.length > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedClientIds([]);
                          setPage(1);
                        }}
                        className="text-[10px] font-bold text-[#FF6B6B] hover:underline cursor-pointer"
                      >
                        Limpiar ({selectedClientIds.length})
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setClientMenuOpen(false)}
                      className="text-[10px] font-bold text-neutral-300 hover:text-white cursor-pointer"
                    >
                      Listo
                    </button>
                  </div>
                </div>

                <div className="max-h-72 overflow-y-auto divide-y divide-neutral-100">
                  {clientDropdownMatches.visible.map((cl) => {
                    const checked = selectedClientIdSet.has(cl.id);
                    const hasGps = cl.latitud !== null && cl.longitud !== null;
                    return (
                      <button
                        key={cl.id}
                        type="button"
                        onClick={() => toggleClientSelection(cl.id)}
                        className={`w-full px-3 py-2 text-left flex items-start gap-2.5 transition cursor-pointer ${
                          checked ? 'bg-red-50/80' : 'hover:bg-neutral-50'
                        }`}
                      >
                        <span
                          className={`mt-0.5 w-4 h-4 rounded border flex items-center justify-center shrink-0 transition ${
                            checked
                              ? 'bg-[#C00A14] border-[#C00A14] text-white'
                              : 'border-neutral-300 bg-white'
                          }`}
                        >
                          {checked && <Check className="w-3 h-3 stroke-[3]" />}
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span className="px-1.5 py-0.2 rounded bg-neutral-100 border border-neutral-200 font-mono text-[10px] font-extrabold text-[#0D0F12] shrink-0">
                              {cl.cod_cliente || cl.rif_cedula || `#${cl.id}`}
                            </span>
                            <span className="text-xs font-extrabold text-[#0D0F12] truncate">
                              {cl.cliente}
                            </span>
                          </div>
                          <div className="flex items-center justify-between gap-2 text-[10px] text-neutral-500 mt-0.5">
                            <span className="truncate">
                              {cl.municipio || 'Sin ciudad'} · {cl.zona_codigo || 'Z-99'}
                              {cl.vendedor ? ` · ${resolveSellerDisplayName(cl.vendedor)}` : ''}
                            </span>
                            <span
                              className={`px-1.5 py-0.2 rounded-full font-extrabold shrink-0 ${
                                hasGps
                                  ? 'bg-emerald-50 text-emerald-700'
                                  : 'bg-amber-50 text-amber-700'
                              }`}
                            >
                              {hasGps ? 'GPS' : 'Sin GPS'}
                            </span>
                          </div>
                        </div>
                      </button>
                    );
                  })}
                  {clientDropdownMatches.visible.length === 0 && (
                    <div className="px-4 py-6 text-center text-xs text-neutral-500">
                      No se encontraron clientes con "{search}".
                    </div>
                  )}
                </div>

                {clientDropdownMatches.total > clientDropdownMatches.visible.length && (
                  <div className="px-3 py-1.5 bg-neutral-50 border-t border-neutral-200 text-[10px] text-neutral-500 text-center">
                    Mostrando primeros {clientDropdownMatches.visible.length} de{' '}
                    <b>{clientDropdownMatches.total.toLocaleString()}</b> — escribe código o nombre
                    para ubicar al instante
                  </div>
                )}
              </div>
            )}
          </div>

          {/* 2. Supervisor Filter (Cascades directly into Vendedores!) */}
          <div className="lg:col-span-4">
            <label className="block text-[10px] font-extrabold uppercase tracking-wider text-neutral-500 mb-1">
              Supervisor ({supervisorOptions.length})
            </label>
            <MultiSelectDropdown
              label="Supervisores"
              placeholder={`Todos los supervisores (${supervisorOptions.length})`}
              searchPlaceholder="Buscar supervisor..."
              icon={<UserCheck className="w-3.5 h-3.5 text-[#C00A14]" />}
              options={supervisorOptions}
              selected={selectedSupervisors}
              onChange={handleChangeSupervisors}
              className="w-full"
            />
          </div>

          {/* 3. Cascading Vendedores Filter (Filtered by Selected Supervisor!) */}
          <div className="lg:col-span-4">
            <label className="block text-[10px] font-extrabold uppercase tracking-wider text-neutral-500 mb-1">
              {selectedSupervisors.length > 0
                ? `Vendedores del Supervisor (${sellerOptions.length})`
                : `Vendedores (${sellerOptions.length})`}
            </label>
            <MultiSelectDropdown
              label="Vendedores"
              placeholder={
                selectedSupervisors.length > 0
                  ? `Todos los del supervisor (${sellerOptions.length})`
                  : `Todos los vendedores (${sellerOptions.length})`
              }
              searchPlaceholder="Buscar vendedor..."
              icon={<Users className="w-3.5 h-3.5 text-[#0D0F12]" />}
              options={sellerOptions}
              selected={selectedSellers}
              onChange={(next) => {
                setSelectedSellers(next);
                setPage(1);
              }}
              className="w-full"
            />
          </div>
        </div>

        {/* Row 2: Geographic Filters (Ciudades & Zonas) */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
          <div>
            <label className="block text-[10px] font-extrabold uppercase tracking-wider text-neutral-500 mb-1">
              Ciudades ({cityOptions.length})
            </label>
            <MultiSelectDropdown
              label="Ciudades"
              placeholder={`Todas las ciudades (${cityOptions.length})`}
              searchPlaceholder="Buscar ciudad o municipio..."
              icon={<Building2 className="w-3.5 h-3.5" />}
              options={cityOptions}
              selected={selectedCities}
              onChange={(next) => {
                setSelectedCities(next);
                setPage(1);
              }}
              className="w-full"
            />
          </div>

          <div>
            <label className="block text-[10px] font-extrabold uppercase tracking-wider text-neutral-500 mb-1">
              Zonas de Despacho ({zones.length})
            </label>
            <MultiSelectDropdown
              label="Zonas"
              placeholder={`Todas las zonas (${zones.length})`}
              searchPlaceholder="Buscar zona (Z-01...Z-10)..."
              icon={<Compass className="w-3.5 h-3.5" />}
              options={zoneOptions}
              selected={selectedZones}
              onChange={(next) => {
                setSelectedZones(next);
                setPage(1);
              }}
              className="w-full"
            />
          </div>
        </div>

        {/* Interactive Supervisor -> Vendedores Team Pill Bar (appears automatically when Supervisor(s) are selected!) */}
        {selectedSupervisors.length > 0 && (
          <div className="rounded-xl bg-[#0D0F12] text-white p-3 space-y-2 border-l-4 border-[#C00A14]">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2 font-extrabold">
                <UserCheck className="w-4 h-4 text-[#E53935] shrink-0" />
                <span>
                  Vendedores de {selectedSupervisors.join(' + ')} ({visibleSellersForFilter.length})
                </span>
                <span className="text-[11px] font-semibold text-neutral-400">
                  · Haz clic en un vendedor para ver solo sus clientes en el mapa y tabla
                </span>
              </div>
              {selectedSellers.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setSelectedSellers([]);
                    setPage(1);
                  }}
                  className="text-[11px] font-bold text-amber-300 hover:underline cursor-pointer"
                >
                  Ver todos los vendedores del supervisor
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setSelectedSellers([]);
                  setPage(1);
                }}
                className={`px-2.5 py-1 rounded-full text-[11px] font-extrabold transition cursor-pointer ${
                  selectedSellers.length === 0
                    ? 'bg-[#C00A14] text-white shadow-xs'
                    : 'bg-white/10 text-neutral-200 hover:bg-white/20'
                }`}
              >
                Todos (
                {visibleSellersForFilter.reduce((acc, s) => acc + s.clientCount, 0).toLocaleString()}
                )
              </button>
              {visibleSellersForFilter.map((sel) => {
                const active = selectedSellers.includes(sel.key);
                return (
                  <button
                    key={sel.key}
                    type="button"
                    onClick={() => {
                      setSelectedSellers((prev) =>
                        prev.includes(sel.key)
                          ? prev.filter((k) => k !== sel.key)
                          : [...prev, sel.key]
                      );
                      setPage(1);
                    }}
                    className={`px-2.5 py-1 rounded-full text-[11px] font-bold transition cursor-pointer inline-flex items-center gap-1.5 border ${
                      active
                        ? 'bg-white text-[#0D0F12] border-white shadow-xs'
                        : 'bg-white/10 text-neutral-100 border-white/15 hover:bg-white/20'
                    }`}
                  >
                    <span>{sel.displayName}</span>
                    <span
                      className={`px-1.5 py-0.2 rounded-full text-[10px] font-extrabold ${
                        active ? 'bg-[#C00A14] text-white' : 'bg-black/30 text-neutral-200'
                      }`}
                    >
                      {sel.clientCount}
                    </span>
                  </button>
                );
              })}
              {visibleSellersForFilter.length === 0 && (
                <span className="text-[11px] text-neutral-400">
                  Este supervisor aún no tiene vendedores asignados. Usa el botón{' '}
                  <b>Supervisores</b> arriba para asignarlos.
                </span>
              )}
            </div>
          </div>
        )}

        {/* Active Filter Chips */}
        <ActiveFilterChips chips={activeFilterChips} onClearAll={clearAllFilters} />
      </div>

      {/* Interactive Full Portfolio Map */}
      <div className="relative z-0 bg-white rounded-2xl border border-neutral-200 shadow-sm overflow-hidden">
        <div className="px-4 py-2.5 bg-[#0D0F12] text-white flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <MapPin className="w-4 h-4 text-[#E53935]" />
            <span className="text-sm font-bold">
              Mapa de Cartera Codizulca ({filtered.filter((c) => c.latitud !== null).length}{' '}
              marcadores visibles)
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-[10px]">
            {zones.slice(0, 10).map((z) => (
              <span key={z.codigo} className="inline-flex items-center gap-1 text-neutral-200">
                <span
                  className="w-2.5 h-2.5 rounded-full inline-block"
                  style={{ backgroundColor: ZONE_COLOR_MAP[z.codigo] || '#C00A14' }}
                />
                {z.codigo}
              </span>
            ))}
          </div>
        </div>
        <div ref={mapContainerRef} className="w-full h-[410px]" />
      </div>

      {/* Directory Table */}
      <div className="bg-white rounded-2xl border border-neutral-200 shadow-sm overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs sm:text-sm text-left">
            <thead className="bg-[#0D0F12] text-white text-[11px] uppercase tracking-wider">
              <tr>
                <th className="px-3.5 py-3">Cliente</th>
                <th className="px-3.5 py-3">Cód. S4us / RIF</th>
                <th className="px-3.5 py-3">Estado / Municipio</th>
                <th className="px-3.5 py-3">Zona</th>
                <th className="px-3.5 py-3">Vendedor / Supervisor</th>
                <th className="px-3.5 py-3">Coordenadas GPS</th>
                <th className="px-3.5 py-3 text-right">Acciones</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-200">
              {pageRows.map((cl) => {
                const hasGps = cl.latitud !== null && cl.longitud !== null;
                return (
                  <tr key={cl.id} className="hover:bg-neutral-50 transition">
                    <td className="px-3.5 py-2.5">
                      <div className="font-bold text-[#0D0F12]">{cl.cliente}</div>
                      <div className="text-[11px] text-neutral-500">
                        {cl.tipo_cliente || 'Cliente'}{' '}
                        {cl.telefono ? `· ${cl.telefono}` : ''}
                      </div>
                    </td>
                    <td className="px-3.5 py-2.5 whitespace-nowrap">
                      <div className="font-semibold text-neutral-800">
                        {cl.cod_cliente || <span className="text-neutral-400">Sin código</span>}
                      </div>
                      <div className="text-[11px] text-neutral-500">{cl.rif_cedula || '-'}</div>
                    </td>
                    <td className="px-3.5 py-2.5">
                      <div className="font-medium text-neutral-800">{cl.municipio || '-'}</div>
                      <div className="text-[11px] text-neutral-500">{cl.estado_geo || '-'}</div>
                    </td>
                    <td className="px-3.5 py-2.5 whitespace-nowrap">
                      <span
                        className="inline-flex px-2 py-0.5 rounded-full text-[11px] font-bold text-white"
                        style={{
                          backgroundColor: ZONE_COLOR_MAP[cl.zona_codigo || 'Z-99'] || '#6B7280',
                        }}
                      >
                        {cl.zona_codigo || 'Z-99'}
                      </span>
                    </td>
                    <td className="px-3.5 py-2.5 text-neutral-800 whitespace-nowrap">
                      {(() => {
                        const sellerDisplay = resolveSellerDisplayName(cl.vendedor);
                        const supName = resolveSellerSupervisor(cl.vendedor, supervisorMap);
                        return sellerDisplay ? (
                          <div>
                            <div className="font-semibold text-[#0D0F12]">{sellerDisplay}</div>
                            <button
                              type="button"
                              onClick={() => handleChangeSupervisors([supName])}
                              className={`text-[10px] font-bold hover:underline cursor-pointer ${
                                supName === UNASSIGNED_SUPERVISOR_LABEL
                                  ? 'text-amber-700'
                                  : 'text-[#C00A14]'
                              }`}
                              title="Filtrar por este supervisor"
                            >
                              Sup: {supName}
                            </button>
                          </div>
                        ) : (
                          <span className="text-neutral-400 font-normal">Sin asignar</span>
                        );
                      })()}
                    </td>
                    <td className="px-3.5 py-2.5 whitespace-nowrap">
                      {hasGps ? (
                        <span className="inline-flex items-center gap-1 text-emerald-700 font-semibold text-xs">
                          <MapPin className="w-3.5 h-3.5" />
                          {cl.latitud!.toFixed(4)}, {cl.longitud!.toFixed(4)}
                        </span>
                      ) : (
                        <span className="inline-flex px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200 text-[11px] font-bold">
                          Sin GPS
                        </span>
                      )}
                    </td>
                    <td className="px-3.5 py-2.5 text-right whitespace-nowrap">
                      {hasGps && (
                        <button
                          type="button"
                          onClick={() => focusClientOnMainMap(cl)}
                          className="p-1.5 rounded-lg text-neutral-600 hover:text-[#C00A14] hover:bg-red-50 cursor-pointer"
                          title="Ubicar en mapa"
                        >
                          <Crosshair className="w-4 h-4" />
                        </button>
                      )}
                      {canEdit && (
                        <button
                          type="button"
                          onClick={() => {
                            setIsCreating(false);
                            setEditingClient({
                              ...cl,
                              vendedor: resolveSellerDisplayName(cl.vendedor),
                            });
                          }}
                          className="p-1.5 rounded-lg text-neutral-600 hover:text-[#0D0F12] hover:bg-neutral-100 ml-1 cursor-pointer"
                          title="Editar cliente / GPS"
                        >
                          <Edit3 className="w-4 h-4" />
                        </button>
                      )}
                      {isMaster && (
                        <button
                          type="button"
                          onClick={async () => {
                            if (!window.confirm(`¿Eliminar a ${cl.cliente} del directorio GPS?`))
                              return;
                            try {
                              await onDeleteClient(cl.id);
                              onNotify('Cliente eliminado del directorio.');
                            } catch (err) {
                              onNotify(err instanceof Error ? err.message : 'Error', 'error');
                            }
                          }}
                          className="p-1.5 rounded-lg text-neutral-500 hover:text-[#C00A14] hover:bg-red-50 ml-1 cursor-pointer"
                          title="Eliminar cliente"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        <div className="px-4 py-3 bg-neutral-50 border-t border-neutral-200 flex items-center justify-between text-xs text-neutral-600">
          <span>
            Mostrando <b>{pageRows.length}</b> de <b>{filtered.length.toLocaleString()}</b> clientes
            (Página {safePage} de {totalPages})
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={safePage <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="px-2.5 py-1.5 rounded-lg border border-neutral-300 bg-white disabled:opacity-40 flex items-center gap-1 font-semibold cursor-pointer"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
              Anterior
            </button>
            <button
              type="button"
              disabled={safePage >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="px-2.5 py-1.5 rounded-lg border border-neutral-300 bg-white disabled:opacity-40 flex items-center gap-1 font-semibold cursor-pointer"
            >
              Siguiente
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Edit/Create Modal with Interactive Pin Picker */}
      {editingClient && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4">
          <div className="bg-white rounded-2xl w-full max-w-2xl max-h-[90vh] flex flex-col shadow-2xl overflow-hidden">
            <div className="px-5 py-3.5 bg-[#0D0F12] text-white flex items-center justify-between shrink-0">
              <h3 className="font-bold text-base truncate pr-3">
                {isCreating ? 'Agregar Cliente GPS' : `Editar Ubicación: ${editingClient.cliente}`}
              </h3>
              <button
                type="button"
                onClick={() => {
                  setEditingClient(null);
                  setIsCreating(false);
                }}
                className="text-neutral-400 hover:text-white cursor-pointer shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleSaveClient} className="p-4 sm:p-5 space-y-3 overflow-y-auto flex-1">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-bold text-neutral-600 mb-1">
                    Nombre / Razón Social *
                  </label>
                  <input
                    type="text"
                    required
                    value={editingClient.cliente}
                    onChange={(e) =>
                      setEditingClient({ ...editingClient, cliente: e.target.value })
                    }
                    className="w-full px-3 py-2 rounded-xl border border-neutral-300 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-neutral-600 mb-1">
                    Código S4us
                  </label>
                  <input
                    type="text"
                    value={editingClient.cod_cliente}
                    onChange={(e) =>
                      setEditingClient({ ...editingClient, cod_cliente: e.target.value })
                    }
                    className="w-full px-3 py-2 rounded-xl border border-neutral-300 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-neutral-600 mb-1">
                    RIF / Cédula
                  </label>
                  <input
                    type="text"
                    value={editingClient.rif_cedula}
                    onChange={(e) =>
                      setEditingClient({ ...editingClient, rif_cedula: e.target.value })
                    }
                    className="w-full px-3 py-2 rounded-xl border border-neutral-300 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-neutral-600 mb-1">Estado</label>
                  <input
                    type="text"
                    value={editingClient.estado_geo}
                    onChange={(e) =>
                      setEditingClient({ ...editingClient, estado_geo: e.target.value })
                    }
                    className="w-full px-3 py-2 rounded-xl border border-neutral-300 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-neutral-600 mb-1">
                    Municipio / Ciudad
                  </label>
                  <input
                    type="text"
                    value={editingClient.municipio}
                    onChange={(e) =>
                      setEditingClient({ ...editingClient, municipio: e.target.value })
                    }
                    className="w-full px-3 py-2 rounded-xl border border-neutral-300 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-neutral-600 mb-1">
                    Zona Logística
                  </label>
                  <select
                    value={editingClient.zona_codigo || 'Z-99'}
                    onChange={(e) =>
                      setEditingClient({ ...editingClient, zona_codigo: e.target.value })
                    }
                    className="w-full px-3 py-2 rounded-xl border border-neutral-300 text-sm bg-white"
                  >
                    {zones.map((z) => (
                      <option key={z.codigo} value={z.codigo}>
                        {z.codigo} — {z.nombre}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-bold text-neutral-600 mb-1">
                    Vendedor Asignado
                  </label>
                  <input
                    type="text"
                    list="codizulca-sellers-list"
                    value={editingClient.vendedor}
                    onChange={(e) =>
                      setEditingClient({ ...editingClient, vendedor: e.target.value })
                    }
                    placeholder="Nombre del vendedor"
                    className="w-full px-3 py-2 rounded-xl border border-neutral-300 text-sm"
                  />
                  <datalist id="codizulca-sellers-list">
                    {OFFICIAL_SELLER_NAMES.map((name) => (
                      <option key={name} value={name} />
                    ))}
                  </datalist>
                </div>
                <div>
                  <label className="block text-xs font-bold text-neutral-600 mb-1">
                    Límite Camión (Kg, opcional)
                  </label>
                  <input
                    type="number"
                    placeholder="Ej. 3500 si calle es estrecha"
                    value={editingClient.max_camion_kg ?? ''}
                    onChange={(e) =>
                      setEditingClient({
                        ...editingClient,
                        max_camion_kg: e.target.value ? Number(e.target.value) : null,
                      })
                    }
                    className="w-full px-3 py-2 rounded-xl border border-neutral-300 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-neutral-600 mb-1">Latitud</label>
                  <input
                    type="number"
                    step="0.000001"
                    value={editingClient.latitud ?? ''}
                    onChange={(e) =>
                      setEditingClient({
                        ...editingClient,
                        latitud: e.target.value ? Number(e.target.value) : null,
                      })
                    }
                    className="w-full px-3 py-2 rounded-xl border border-neutral-300 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-neutral-600 mb-1">Longitud</label>
                  <input
                    type="number"
                    step="0.000001"
                    value={editingClient.longitud ?? ''}
                    onChange={(e) =>
                      setEditingClient({
                        ...editingClient,
                        longitud: e.target.value ? Number(e.target.value) : null,
                      })
                    }
                    className="w-full px-3 py-2 rounded-xl border border-neutral-300 text-sm"
                  />
                </div>
              </div>

              <div>
                <div className="text-xs font-bold text-neutral-600 mb-1">
                  Haz clic o arrastra el pin rojo en el mapa para ajustar las coordenadas exactas:
                </div>
                <div
                  ref={pickerMapElRef}
                  className="w-full h-44 rounded-xl border border-neutral-300 overflow-hidden"
                />
              </div>

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setEditingClient(null);
                    setIsCreating(false);
                  }}
                  className="px-4 py-2 rounded-xl border border-neutral-300 text-sm font-semibold text-neutral-700 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-5 py-2 rounded-xl bg-[#C00A14] hover:bg-[#9B070F] text-white text-sm font-bold cursor-pointer disabled:opacity-60"
                >
                  {saving ? 'Guardando...' : 'Guardar en Supabase'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {/* Supervisor -> Vendedores Directory Management Modal */}
      {showSupervisorModal && (
        <div className="fixed inset-0 z-[2000] bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl w-full max-w-2xl shadow-2xl overflow-hidden max-h-[90vh] flex flex-col">
            <div className="px-5 py-3.5 bg-[#0D0F12] text-white flex items-center justify-between border-b-2 border-[#C00A14]">
              <div className="flex items-center gap-2">
                <UserCheck className="w-4 h-4 text-[#E53935]" />
                <div>
                  <h3 className="font-extrabold text-sm">
                    Asignación de Vendedores por Supervisor
                  </h3>
                  <p className="text-[11px] text-neutral-400">
                    Organiza cada vendedor bajo su supervisor para filtrar cartera al instante
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowSupervisorModal(false)}
                className="text-neutral-400 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-4 border-b border-neutral-200 bg-neutral-50 flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={newSupervisorInput}
                onChange={(e) => setNewSupervisorInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAddCustomSupervisor();
                  }
                }}
                placeholder="Agregar nuevo supervisor (ej. Ramón Pérez)..."
                className="flex-1 min-w-[200px] px-3 py-1.5 rounded-xl border border-neutral-300 bg-white text-xs font-semibold text-[#0D0F12] focus:outline-none focus:border-[#C00A14]"
              />
              <button
                type="button"
                onClick={handleAddCustomSupervisor}
                className="px-3 py-1.5 rounded-xl bg-[#C00A14] hover:bg-[#9B070F] text-white text-xs font-extrabold inline-flex items-center gap-1 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Agregar Supervisor
              </button>
              <button
                type="button"
                onClick={() => {
                  const base = { ...DEFAULT_SELLER_TO_SUPERVISOR };
                  setSupervisorMap(base);
                  saveSupervisorAssignments(base);
                  setSupervisorsList([...DEFAULT_SUPERVISOR_LIST]);
                  saveSupervisorsList([...DEFAULT_SUPERVISOR_LIST]);
                  onNotify('Asignaciones de supervisores restauradas al directorio base.');
                }}
                className="px-2.5 py-1.5 rounded-xl border border-neutral-300 bg-white hover:border-[#0D0F12] text-xs font-bold text-neutral-700 inline-flex items-center gap-1 cursor-pointer"
                title="Restaurar directorio base"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Restaurar
              </button>
            </div>

            <div className="overflow-y-auto flex-1 divide-y divide-neutral-100">
              {sellerDirectoryStats.map((sel) => (
                <div
                  key={sel.key}
                  className="px-5 py-2.5 flex flex-wrap items-center justify-between gap-2 hover:bg-neutral-50"
                >
                  <div>
                    <div className="text-xs font-extrabold text-[#0D0F12]">{sel.displayName}</div>
                    <div className="text-[11px] text-neutral-500">
                      {sel.clientCount.toLocaleString()} clientes en cartera GPS
                    </div>
                  </div>
                  <select
                    value={sel.supervisor}
                    onChange={(e) => handleAssignSellerSupervisor(sel.key, e.target.value)}
                    className={`px-2.5 py-1.5 rounded-xl border text-xs font-bold cursor-pointer ${
                      sel.supervisor === UNASSIGNED_SUPERVISOR_LABEL
                        ? 'border-amber-300 bg-amber-50 text-amber-900'
                        : 'border-neutral-300 bg-white text-[#0D0F12]'
                    }`}
                  >
                    <option value={UNASSIGNED_SUPERVISOR_LABEL}>
                      — Sin Supervisor Asignado —
                    </option>
                    {supervisorsList.map((sup) => (
                      <option key={sup} value={sup}>
                        {sup}
                      </option>
                    ))}
                  </select>
                </div>
              ))}
            </div>

            <div className="px-5 py-3 border-t border-neutral-200 bg-neutral-50 flex items-center justify-between text-xs">
              <span className="text-neutral-500 font-semibold">
                Los cambios se guardan automáticamente y actualizan el filtro al instante.
              </span>
              <button
                type="button"
                onClick={() => setShowSupervisorModal(false)}
                className="px-4 py-1.5 rounded-xl bg-[#0D0F12] text-white font-extrabold cursor-pointer"
              >
                Listo
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
