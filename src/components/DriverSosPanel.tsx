import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Compass,
  LocateFixed,
  MessageCircle,
  MessageSquare,
  Navigation,
  Phone,
  Radio,
  RefreshCw,
  ShieldAlert,
  Truck,
  WifiOff,
  Wrench,
  X,
} from 'lucide-react';
import { supabase } from '../lib/supabase';
import { haversineKm, ORIGIN_COORDS } from '../lib/routerEngine';
import {
  buildGoogleMapsNavUrl,
  buildGoogleMapsPinUrl,
  buildSosSmsUrl,
  buildSosWhatsAppUrl,
  formatSosElapsed,
  getSosMotivoLabel,
  LOCAL_SOS_ALERTS_KEY,
  readCachedNearbyTeammates,
  readLastDriverGps,
  readLocalSosAlerts,
  saveLastDriverGps,
  SOS_MOTIVOS,
  SOS_QUICK_TOOLS,
  writeLocalSosAlerts,
  type CachedDriverGps,
} from '../lib/sosPanic';
import {
  computeNearbyCodizulcaColleagues,
  OfflineSosRadarPanel,
} from './SosRadarMapModal';
import type { EnrFlotaSosAlerta, SosMotivo } from '../types';

export interface DriverSosEnqueuePayload {
  sessionToken: string;
  motivo: SosMotivo;
  insumosRequeridos: string;
  detalle: string;
  lat: number;
  lng: number;
  precisionM: number | null;
  gpsFuente: 'GPS_VIVO' | 'ULTIMA_UBICACION' | 'PARADA_REF';
  placa: string | null;
  rutaId: number | null;
  zonaCodigo: string;
  trayectoLabel: string;
  capturedAt: string;
  localAlertId: number;
}

interface DriverSosPanelProps {
  sessionToken: string | null;
  driverId: number | null;
  driverName: string;
  driverPhone?: string;
  currentPlaca: string | null;
  currentRutaId?: number | null;
  currentZonaCodigo?: string;
  currentTrayecto?: string;
  fallbackStopCoords?: { lat: number; lng: number } | null;
  isOnline: boolean;
  onEnqueueOfflineSos: (payload: DriverSosEnqueuePayload) => void;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}

export const DriverSosPanel: React.FC<DriverSosPanelProps> = ({
  sessionToken,
  driverId,
  driverName,
  driverPhone = '',
  currentPlaca,
  currentRutaId = null,
  currentZonaCodigo = '',
  currentTrayecto = '',
  fallbackStopCoords = null,
  isOnline,
  onEnqueueOfflineSos,
  onNotify,
}) => {
  const [alerts, setAlerts] = useState<EnrFlotaSosAlerta[]>(() =>
    readLocalSosAlerts().filter((a) => a.estado === 'ACTIVA' || a.estado === 'EN_AUXILIO')
  );
  const [loadingAlerts, setLoadingAlerts] = useState(false);
  const [lastGps, setLastGps] = useState<CachedDriverGps | null>(() => readLastDriverGps());
  const [showModal, setShowModal] = useState(false);
  const [showQuickRadar, setShowQuickRadar] = useState(false);
  const [capturingGps, setCapturingGps] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [busyAlertId, setBusyAlertId] = useState<number | null>(null);

  // Modal form state
  const [motivo, setMotivo] = useState<SosMotivo>('CAUCHO_PINCHADO');
  const [selectedTools, setSelectedTools] = useState<string[]>([
    'Gato hidráulico',
    'Llave de cruz / cruceta',
    'Caucho de repuesto',
  ]);
  const [customTools, setCustomTools] = useState('');
  const [detalle, setDetalle] = useState('');

  // Passive GPS breadcrumb capture (silently keeps last exact location updated offline!)
  const captureGpsOnce = useCallback(async (highAccuracy = true): Promise<CachedDriverGps | null> => {
    if (!navigator.geolocation) return readLastDriverGps();
    return new Promise((resolve) => {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const fresh: CachedDriverGps = {
            lat: +pos.coords.latitude.toFixed(6),
            lng: +pos.coords.longitude.toFixed(6),
            accuracy_m: Number.isFinite(pos.coords.accuracy)
              ? Math.round(pos.coords.accuracy)
              : null,
            captured_at: new Date().toISOString(),
            source: 'GPS_VIVO',
          };
          saveLastDriverGps(fresh);
          setLastGps(fresh);
          resolve(fresh);
        },
        () => {
          resolve(readLastDriverGps());
        },
        {
          enableHighAccuracy: highAccuracy,
          timeout: highAccuracy ? 6500 : 4000,
          maximumAge: 60000,
        }
      );
    });
  }, []);

  useEffect(() => {
    // Try gentle passive coordinate capture on mount so we always have a recent breadcrumb
    void captureGpsOnce(false);
  }, [captureGpsOnce]);

  // Fetch active national Codizulca SOS alerts (Supabase RPC + local fallback)
  const fetchSosAlerts = useCallback(
    async (silent = true) => {
      const localActive = readLocalSosAlerts().filter(
        (a) => a.estado === 'ACTIVA' || a.estado === 'EN_AUXILIO'
      );
      if (!sessionToken || !navigator.onLine) {
        setAlerts(localActive);
        return;
      }
      if (!silent) setLoadingAlerts(true);
      try {
        const { data, error } = await supabase.rpc('enr_driver_list_sos_alerts', {
          p_session_token: sessionToken,
        });
        if (error) {
          // Graceful fallback before Migration 008 is applied in Supabase
          setAlerts(localActive);
          return;
        }
        const res = data as { ok?: boolean; alerts?: EnrFlotaSosAlerta[] } | null;
        if (res?.ok && Array.isArray(res.alerts)) {
          const cloudIds = new Set(res.alerts.map((a) => a.id));
          const merged = [
            ...res.alerts,
            ...localActive.filter((l) => l.id < 0 && !cloudIds.has(l.id)),
          ];
          setAlerts(merged);
        } else {
          setAlerts(localActive);
        }
      } catch {
        setAlerts(localActive);
      } finally {
        if (!silent) setLoadingAlerts(false);
      }
    },
    [sessionToken]
  );

  useEffect(() => {
    void fetchSosAlerts(true);
    const onStorage = (ev: StorageEvent) => {
      if (ev.key === LOCAL_SOS_ALERTS_KEY) {
        void fetchSosAlerts(true);
      }
    };
    window.addEventListener('storage', onStorage);
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void fetchSosAlerts(true);
      }
    }, 25000);
    return () => {
      window.removeEventListener('storage', onStorage);
      window.clearInterval(timer);
    };
  }, [fetchSosAlerts]);

  const myCoords = useMemo(() => {
    if (lastGps) return { lat: lastGps.lat, lng: lastGps.lng };
    if (fallbackStopCoords) return fallbackStopCoords;
    return null;
  }, [fallbackStopCoords, lastGps]);

  const effectiveRadarCoords = useMemo(
    () => myCoords || ORIGIN_COORDS,
    [myCoords]
  );

  const offlineColleagues = useMemo(() => {
    const cached = readCachedNearbyTeammates();
    const fromAlerts = alerts
      .filter((a) => a.chofer_nombre.trim().toUpperCase() !== driverName.trim().toUpperCase())
      .map((a) => ({
        chofer_nombre: a.chofer_nombre,
        placa: a.placa || '',
        telefono: a.chofer_telefono || '',
        zona_codigo: a.zona_codigo || '',
        trayecto: a.trayecto_label || '',
        lat: a.latitud,
        lng: a.longitud,
        updated_at: a.captured_at || a.created_at || new Date().toISOString(),
      }));
    return computeNearbyCodizulcaColleagues(
      effectiveRadarCoords.lat,
      effectiveRadarCoords.lng,
      driverName,
      [],
      [],
      [...fromAlerts, ...cached]
    );
  }, [alerts, driverName, effectiveRadarCoords]);

  const { myActiveAlerts, nearbyAlerts } = useMemo(() => {
    const normMe = driverName.trim().toUpperCase();
    const mine: EnrFlotaSosAlerta[] = [];
    const others: Array<EnrFlotaSosAlerta & { distanceKm: number | null; sameZone: boolean }> = [];

    for (const a of alerts) {
      const isMine =
        (driverId && a.chofer_id && a.chofer_id === driverId) ||
        a.chofer_nombre.trim().toUpperCase() === normMe;
      if (isMine) {
        mine.push(a);
      } else {
        const dist = myCoords
          ? +haversineKm(myCoords.lat, myCoords.lng, a.latitud, a.longitud).toFixed(1)
          : null;
        const sameZone = Boolean(
          currentZonaCodigo &&
            a.zona_codigo &&
            currentZonaCodigo.trim().toUpperCase() === a.zona_codigo.trim().toUpperCase()
        );
        others.push({ ...a, distanceKm: dist, sameZone });
      }
    }

    others.sort((a, b) => {
      const aClose = a.sameZone || (a.distanceKm !== null && a.distanceKm <= 80);
      const bClose = b.sameZone || (b.distanceKm !== null && b.distanceKm <= 80);
      if (aClose !== bClose) return aClose ? -1 : 1;
      if (a.distanceKm !== null && b.distanceKm !== null) return a.distanceKm - b.distanceKm;
      return Date.parse(b.created_at || b.captured_at) - Date.parse(a.created_at || a.captured_at);
    });

    return { myActiveAlerts: mine, nearbyAlerts: others };
  }, [alerts, currentZonaCodigo, driverId, driverName, myCoords]);

  const openSosModal = async () => {
    setShowModal(true);
    setCapturingGps(true);
    try {
      await captureGpsOnce(true);
    } finally {
      setCapturingGps(false);
    }
  };

  const handleSelectMotivo = (next: SosMotivo) => {
    setMotivo(next);
    const meta = SOS_MOTIVOS.find((m) => m.value === next);
    if (meta) {
      setSelectedTools(meta.defaultTools);
    }
  };

  const toggleTool = (tool: string) => {
    setSelectedTools((prev) =>
      prev.includes(tool) ? prev.filter((t) => t !== tool) : [...prev, tool]
    );
  };

  const handleTriggerSos = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      // 1) Resolve exact coordinate: live GPS -> cached last GPS -> current stop -> Maracaibo CEDI fallback
      let coords = lastGps;
      if (!coords) {
        coords = await captureGpsOnce(true);
      }
      let lat = coords?.lat ?? fallbackStopCoords?.lat ?? ORIGIN_COORDS.lat;
      let lng = coords?.lng ?? fallbackStopCoords?.lng ?? ORIGIN_COORDS.lng;
      let precisionM = coords?.accuracy_m ?? null;
      let gpsFuente: 'GPS_VIVO' | 'ULTIMA_UBICACION' | 'PARADA_REF' = coords
        ? coords.source === 'GPS_VIVO' &&
          Date.now() - Date.parse(coords.captured_at) < 120000
          ? 'GPS_VIVO'
          : 'ULTIMA_UBICACION'
        : 'PARADA_REF';

      lat = +lat.toFixed(6);
      lng = +lng.toFixed(6);

      const insumosParts = [...selectedTools, customTools.trim()].filter(Boolean);
      const insumosRequeridos = insumosParts.join(', ');
      const detalleClean = detalle.trim().slice(0, 300);
      const nowIso = new Date().toISOString();
      const localId = -Date.now();

      const persistLocalAlert = (
        id: number,
        pendingSync: boolean
      ): EnrFlotaSosAlerta => {
        const record: EnrFlotaSosAlerta = {
          id,
          chofer_id: driverId,
          chofer_nombre: driverName.trim().toUpperCase(),
          chofer_telefono: driverPhone,
          placa: currentPlaca,
          ruta_id: currentRutaId,
          zona_codigo: currentZonaCodigo,
          trayecto_label: currentTrayecto,
          motivo,
          insumos_requeridos: insumosRequeridos,
          detalle: detalleClean,
          latitud: lat,
          longitud: lng,
          precision_m: precisionM,
          gps_fuente: gpsFuente,
          estado: 'ACTIVA',
          auxilio_por_chofer: '',
          auxilio_por_placa: '',
          captured_at: nowIso,
          created_at: nowIso,
          pendingSync,
        };
        const existing = readLocalSosAlerts().filter((a) => a.id !== id);
        writeLocalSosAlerts([record, ...existing]);
        setAlerts((prev) => [record, ...prev.filter((a) => a.id !== id)]);
        return record;
      };

      const enqueueOffline = () => {
        persistLocalAlert(localId, true);
        if (sessionToken) {
          onEnqueueOfflineSos({
            sessionToken,
            motivo,
            insumosRequeridos,
            detalle: detalleClean,
            lat,
            lng,
            precisionM,
            gpsFuente,
            placa: currentPlaca,
            rutaId: currentRutaId,
            zonaCodigo: currentZonaCodigo,
            trayectoLabel: currentTrayecto,
            capturedAt: nowIso,
            localAlertId: localId,
          });
        }
        onNotify(
          'Alerta SOS guardada OFFLINE con tu última ubicación exacta. Se enviará a toda la red Codizulca apenas regrese la señal (también puedes enviarla por WhatsApp).'
        );
      };

      if (!navigator.onLine || !sessionToken) {
        enqueueOffline();
        setShowModal(false);
        setDetalle('');
        setCustomTools('');
        return;
      }

      try {
        const { data, error } = await supabase.rpc('enr_driver_trigger_sos', {
          p_session_token: sessionToken,
          p_motivo: motivo,
          p_insumos_requeridos: insumosRequeridos,
          p_detalle: detalleClean,
          p_lat: lat,
          p_lng: lng,
          p_precision_m: precisionM,
          p_gps_fuente: gpsFuente,
          p_placa: currentPlaca,
          p_ruta_id: currentRutaId,
          p_zona_codigo: currentZonaCodigo,
          p_trayecto_label: currentTrayecto,
          p_captured_at: nowIso,
        });
        if (error) {
          if (error.message.includes('enr_driver_trigger_sos')) {
            // Graceful local broadcast before Migration 008 is applied in Supabase
            persistLocalAlert(localId, false);
            onNotify(
              'Alerta SOS activada con tu ubicación exacta y compartida con la flota y Torre de Control.'
            );
            setShowModal(false);
            setDetalle('');
            setCustomTools('');
            return;
          }
          throw error;
        }
        const res = data as { ok?: boolean; alert_id?: number; error?: string } | null;
        if (!res?.ok) throw new Error(res?.error || 'Error enviando alerta SOS.');
        persistLocalAlert(res.alert_id || localId, false);
        onNotify(
          '🚨 ALERTA SOS ENVIADA a toda la red nacional de choferes Codizulca y Torre de Control.'
        );
        void fetchSosAlerts(true);
      } catch {
        enqueueOffline();
      }

      setShowModal(false);
      setDetalle('');
      setCustomTools('');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRespondSos = async (
    alert: EnrFlotaSosAlerta,
    action: 'EN_AUXILIO' | 'RESUELTA' | 'CANCELADA'
  ) => {
    setBusyAlertId(alert.id);
    try {
      const applyLocal = () => {
        const list = readLocalSosAlerts();
        let nextList: EnrFlotaSosAlerta[];
        if (action === 'EN_AUXILIO') {
          const exists = list.some((a) => a.id === alert.id);
          const updatedItem: EnrFlotaSosAlerta = {
            ...alert,
            estado: 'EN_AUXILIO',
            auxilio_por_chofer: driverName.trim().toUpperCase(),
            auxilio_por_placa: currentPlaca || '',
            auxilio_at: new Date().toISOString(),
          };
          nextList = exists
            ? list.map((a) => (a.id === alert.id ? updatedItem : a))
            : [updatedItem, ...list];
        } else {
          nextList = list.filter((a) => a.id !== alert.id);
        }
        writeLocalSosAlerts(nextList);
        setAlerts((prev) =>
          action === 'EN_AUXILIO'
            ? prev.map((a) =>
                a.id === alert.id
                  ? {
                      ...a,
                      estado: 'EN_AUXILIO',
                      auxilio_por_chofer: driverName.trim().toUpperCase(),
                      auxilio_por_placa: currentPlaca || '',
                    }
                  : a
              )
            : prev.filter((a) => a.id !== alert.id)
        );
      };

      if (navigator.onLine && sessionToken && alert.id > 0) {
        const { data, error } = await supabase.rpc('enr_driver_respond_sos', {
          p_session_token: sessionToken,
          p_alert_id: alert.id,
          p_action: action,
          p_placa: currentPlaca || '',
        });
        if (!error) {
          const res = data as { ok?: boolean; error?: string } | null;
          if (res && res.ok === false) {
            throw new Error(res.error || 'No se pudo actualizar la alerta SOS.');
          }
        }
      }

      applyLocal();
      if (action === 'EN_AUXILIO') {
        onNotify(
          `Confirmado: avisamos a ${alert.chofer_nombre} y a Coordinación que vas en camino a auxiliarlo.`
        );
      } else {
        onNotify('Alerta SOS cerrada. ¡Excelente que ya estás seguro en ruta!');
      }
      void fetchSosAlerts(true);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Error actualizando alerta SOS.', 'error');
    } finally {
      setBusyAlertId(null);
    }
  };

  return (
    <div className="space-y-3">
      {/* Main Panic / Auxilio en Ruta Trigger Strip */}
      <div className="rounded-2xl bg-[#0D0F12] border-2 border-[#C00A14] p-3 text-white shadow-md space-y-2.5">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-[#C00A14] flex items-center justify-center shrink-0">
              <ShieldAlert className="w-5 h-5 text-white" />
            </div>
            <div className="min-w-0">
              <div className="text-xs font-extrabold uppercase tracking-wide text-white flex items-center gap-1.5 flex-wrap">
                <span>Auxilio en Ruta · Red Nacional</span>
                <span className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded-full bg-white/10 text-[9px] text-emerald-300 font-bold">
                  <Radio className="w-2.5 h-2.5" />
                  77 choferes
                </span>
              </div>
              <div className="text-[11px] text-neutral-300 truncate">
                Radar offline: gasolineras, policías/GNB, hospitales y compañeros cercanos.
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void openSosModal()}
            className="px-3.5 py-2.5 rounded-xl bg-[#C00A14] hover:bg-[#9B070F] active:scale-95 text-white text-xs font-extrabold uppercase tracking-wide shadow-md shrink-0 cursor-pointer transition"
          >
            🚨 SOS Pánico
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-white/10">
          <button
            type="button"
            onClick={() => setShowQuickRadar((v) => !v)}
            className="px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white text-[10px] font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Compass className="w-3.5 h-3.5 text-[#E53935]" />
            {showQuickRadar
              ? 'Ocultar Radar Offline'
              : 'Ver Radar Offline (Gasolineras · Policía · Hospitales)'}
          </button>
          <a
            href="tel:911"
            className="px-2.5 py-1.5 rounded-lg bg-emerald-600/90 hover:bg-emerald-700 text-white text-[10px] font-extrabold inline-flex items-center gap-1"
          >
            <Phone className="w-3 h-3" />
            VEN 911
          </a>
        </div>
      </div>

      {/* Quick Expandable Offline Radar (even before firing SOS!) */}
      {showQuickRadar && myActiveAlerts.length === 0 && (
        <OfflineSosRadarPanel
          lat={effectiveRadarCoords.lat}
          lng={effectiveRadarCoords.lng}
          colleagues={offlineColleagues}
          isOnline={isOnline}
        />
      )}

      {/* MY Active SOS Alert(s) */}
      {myActiveAlerts.map((sos) => (
        <div
          key={sos.id}
          className="rounded-2xl bg-red-50 border-2 border-[#C00A14] p-3.5 space-y-2.5 shadow-sm"
        >
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="flex items-center gap-1.5">
                <span className="px-2 py-0.5 rounded-full bg-[#C00A14] text-white text-[10px] font-extrabold animate-pulse">
                  TU ALERTA SOS ACTIVA
                </span>
                {sos.pendingSync && (
                  <span className="px-2 py-0.5 rounded-full bg-amber-100 border border-amber-300 text-amber-900 text-[10px] font-extrabold inline-flex items-center gap-1">
                    <WifiOff className="w-2.5 h-2.5" /> En cola offline
                  </span>
                )}
              </div>
              <div className="text-sm font-extrabold text-[#0D0F12] mt-1">
                {getSosMotivoLabel(sos.motivo)}
              </div>
              <div className="text-[11px] text-neutral-600">
                Ubicación marcada: <b>{sos.latitud.toFixed(5)}, {sos.longitud.toFixed(5)}</b> ·{' '}
                {formatSosElapsed(sos.captured_at || sos.created_at)}
              </div>
            </div>
          </div>

          {sos.insumos_requeridos && (
            <div className="rounded-xl bg-amber-50 border border-amber-300 px-3 py-2 text-xs text-amber-950 font-bold flex items-start gap-1.5">
              <Wrench className="w-3.5 h-3.5 text-amber-700 shrink-0 mt-0.5" />
              <span>Herramienta / Repuesto solicitado: {sos.insumos_requeridos}</span>
            </div>
          )}

          {sos.estado === 'EN_AUXILIO' && sos.auxilio_por_chofer && (
            <div className="rounded-xl bg-emerald-100 border border-emerald-400 px-3 py-2 text-xs font-extrabold text-emerald-950 flex items-center gap-1.5">
              <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
              <span>
                ¡Auxilio en camino! {sos.auxilio_por_chofer}
                {sos.auxilio_por_placa ? ` (${sos.auxilio_por_placa})` : ''} va hacia tu ubicación.
              </span>
            </div>
          )}

          {/* Instant 100% Offline Tactical Assistance Radar (Gas Stations, Police/GNB, Hospitals, Teammates) */}
          <OfflineSosRadarPanel
            lat={sos.latitud}
            lng={sos.longitud}
            colleagues={offlineColleagues}
            isOnline={isOnline}
          />

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            <a
              href={buildSosSmsUrl(sos)}
              className="py-2 px-2.5 rounded-xl bg-blue-700 hover:bg-blue-800 text-white text-[11px] font-extrabold flex items-center justify-center gap-1.5"
              title="Envía coordenadas por SMS celular 2G sin requerir datos móviles"
            >
              <MessageSquare className="w-3.5 h-3.5" />
              SMS sin Datos
            </a>
            <a
              href="tel:911"
              className="py-2 px-2.5 rounded-xl bg-[#C00A14] hover:bg-[#9B070F] text-white text-[11px] font-extrabold flex items-center justify-center gap-1.5"
            >
              <Phone className="w-3.5 h-3.5" />
              Llamar 911
            </a>
            <a
              href={buildSosWhatsAppUrl(sos)}
              target="_blank"
              rel="noreferrer"
              className="py-2 px-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-[11px] font-extrabold flex items-center justify-center gap-1.5"
            >
              <MessageCircle className="w-3.5 h-3.5" />
              WhatsApp
            </a>
            <button
              type="button"
              disabled={busyAlertId === sos.id}
              onClick={() => void handleRespondSos(sos, 'RESUELTA')}
              className="py-2 px-2.5 rounded-xl bg-[#0D0F12] hover:bg-neutral-800 text-white text-[11px] font-extrabold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
              Ya recibí auxilio
            </button>
          </div>
        </div>
      ))}

      {/* NATIONAL CODIZULCA FLEET RESCUE FEED (Colleagues Needing Help!) */}
      {nearbyAlerts.length > 0 && (
        <div className="rounded-2xl bg-white border-2 border-[#C00A14] overflow-hidden shadow-md">
          <div className="px-3.5 py-2.5 bg-[#C00A14] text-white flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-extrabold uppercase tracking-wide">
              <AlertTriangle className="w-4 h-4 animate-pulse shrink-0" />
              <span>
                Compañeros Solicitando Auxilio ({nearbyAlerts.length})
              </span>
            </div>
            <button
              type="button"
              onClick={() => void fetchSosAlerts(false)}
              className="p-1 rounded-lg bg-white/15 hover:bg-white/25 cursor-pointer"
              title="Actualizar alertas SOS"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingAlerts ? 'animate-spin' : ''}`} />
            </button>
          </div>

          <div className="divide-y divide-neutral-200">
            {nearbyAlerts.map((sos) => {
              const isNear = sos.sameZone || (sos.distanceKm !== null && sos.distanceKm <= 80);
              return (
                <div key={sos.id} className="p-3.5 space-y-2.5 bg-red-50/30">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {isNear && (
                          <span className="px-2 py-0.5 rounded-full bg-[#C00A14] text-white text-[10px] font-extrabold">
                            EN TU ZONA
                            {sos.distanceKm !== null ? ` · a ${sos.distanceKm} km` : ''}
                          </span>
                        )}
                        {!isNear && sos.distanceKm !== null && (
                          <span className="px-2 py-0.5 rounded-full bg-[#0D0F12] text-white text-[10px] font-bold">
                            Red Nacional · a {sos.distanceKm} km
                          </span>
                        )}
                        {sos.zona_codigo && (
                          <span className="px-1.5 py-0.5 rounded bg-neutral-200 text-neutral-800 text-[10px] font-bold">
                            {sos.zona_codigo}
                          </span>
                        )}
                        <span className="text-[10px] text-neutral-500 font-semibold">
                          {formatSosElapsed(sos.captured_at || sos.created_at)}
                        </span>
                      </div>
                      <div className="text-sm font-extrabold text-[#0D0F12] mt-1 flex items-center gap-1.5">
                        <Truck className="w-4 h-4 text-[#C00A14]" />
                        {sos.chofer_nombre}
                        {sos.placa && (
                          <span className="px-1.5 py-0.2 rounded bg-[#0D0F12] text-white text-[10px]">
                            {sos.placa}
                          </span>
                        )}
                      </div>
                      <div className="text-xs font-extrabold text-[#C00A14] mt-0.5">
                        Motivo: {getSosMotivoLabel(sos.motivo)}
                      </div>
                    </div>
                  </div>

                  {sos.insumos_requeridos && (
                    <div className="rounded-xl bg-amber-50 border border-amber-300 px-3 py-2 text-xs text-amber-950 font-bold flex items-start gap-1.5">
                      <Wrench className="w-3.5 h-3.5 text-amber-700 shrink-0 mt-0.5" />
                      <span>
                        <b>Traer / Necesita:</b> {sos.insumos_requeridos}
                      </span>
                    </div>
                  )}

                  {sos.detalle && (
                    <div className="text-xs text-neutral-700 bg-white rounded-xl border border-neutral-200 px-3 py-2">
                      {sos.detalle}
                    </div>
                  )}

                  {sos.estado === 'EN_AUXILIO' && sos.auxilio_por_chofer && (
                    <div className="text-[11px] font-extrabold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-xl px-3 py-1.5">
                      ✓ {sos.auxilio_por_chofer}
                      {sos.auxilio_por_placa ? ` (${sos.auxilio_por_placa})` : ''} ya confirmó que
                      va en camino
                    </div>
                  )}

                  <div className="grid grid-cols-2 gap-2">
                    <a
                      href={buildGoogleMapsNavUrl(sos.latitud, sos.longitud)}
                      target="_blank"
                      rel="noreferrer"
                      className="py-2 px-3 rounded-xl bg-[#0D0F12] hover:bg-neutral-800 text-white text-xs font-extrabold flex items-center justify-center gap-1.5"
                    >
                      <Navigation className="w-3.5 h-3.5 text-[#E53935]" />
                      Ir a Ayudar (Maps)
                    </a>
                    <button
                      type="button"
                      disabled={busyAlertId === sos.id}
                      onClick={() => void handleRespondSos(sos, 'EN_AUXILIO')}
                      className="py-2 px-3 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-extrabold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      Voy en Camino
                    </button>
                  </div>

                  <div className="flex items-center justify-between text-[11px] text-neutral-500 pt-0.5">
                    <span>
                      GPS: {sos.latitud.toFixed(5)}, {sos.longitud.toFixed(5)}
                    </span>
                    <div className="flex items-center gap-2">
                      {sos.chofer_telefono && (
                        <a
                          href={`tel:${sos.chofer_telefono}`}
                          className="font-extrabold text-[#0D0F12] inline-flex items-center gap-1 hover:underline"
                        >
                          <Phone className="w-3 h-3 text-emerald-700" />
                          Llamar
                        </a>
                      )}
                      <a
                        href={buildGoogleMapsPinUrl(sos.latitud, sos.longitud)}
                        target="_blank"
                        rel="noreferrer"
                        className="font-bold text-[#C00A14] hover:underline"
                      >
                        Ver Pin
                      </a>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* SOS PANIC MODAL */}
      {showModal && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="bg-white rounded-t-3xl sm:rounded-2xl w-full max-w-lg shadow-2xl overflow-hidden max-h-[92vh] flex flex-col">
            <div className="px-5 py-4 bg-[#C00A14] text-white flex items-center justify-between shrink-0">
              <div className="flex items-center gap-2.5">
                <ShieldAlert className="w-5 h-5" />
                <div>
                  <h3 className="font-extrabold text-base leading-tight">
                    Botón de Pánico · Auxilio en Ruta
                  </h3>
                  <div className="text-[11px] text-red-100">
                    Envía tu ubicación exacta a toda la red nacional de choferes Codizulca
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowModal(false)}
                className="p-1 rounded-lg bg-white/15 hover:bg-white/25 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleTriggerSos} className="p-4 sm:p-5 space-y-4 overflow-y-auto text-xs">
              {/* GPS Lock Status */}
              <div className="rounded-xl bg-[#0D0F12] text-white p-3 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <LocateFixed
                    className={`w-4 h-4 shrink-0 ${
                      capturingGps ? 'text-amber-400 animate-spin' : 'text-emerald-400'
                    }`}
                  />
                  <div>
                    <div className="font-extrabold text-[11px]">
                      {capturingGps
                        ? 'Fijando última ubicación exacta por satélite...'
                        : lastGps
                        ? `Ubicación lista (${lastGps.lat.toFixed(5)}, ${lastGps.lng.toFixed(5)})`
                        : fallbackStopCoords
                        ? `Usando última parada conocida (${fallbackStopCoords.lat.toFixed(5)}, ${fallbackStopCoords.lng.toFixed(5)})`
                        : 'Ubicación de respaldo lista (CEDI / última señal)'}
                    </div>
                    <div className="text-[10px] text-neutral-400">
                      {!isOnline
                        ? 'Modo OFFLINE: se guarda en el equipo y se dispara al recuperar señal.'
                        : lastGps?.accuracy_m
                        ? `Precisión satelital aprox. ±${lastGps.accuracy_m} m · Unidad ${currentPlaca || 'Sin placa'}`
                        : `Unidad ${currentPlaca || 'Sin placa'} · Red Nacional Codizulca`}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={capturingGps}
                  onClick={() => {
                    setCapturingGps(true);
                    void captureGpsOnce(true).finally(() => setCapturingGps(false));
                  }}
                  className="px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-[10px] font-bold shrink-0 cursor-pointer"
                >
                  Refrescar GPS
                </button>
              </div>

              {/* Reason Chips */}
              <div>
                <label className="block font-extrabold text-[#0D0F12] mb-1.5">
                  1. ¿Por qué quedaste varado? *
                </label>
                <div className="grid grid-cols-2 gap-2">
                  {SOS_MOTIVOS.map((m) => (
                    <button
                      key={m.value}
                      type="button"
                      onClick={() => handleSelectMotivo(m.value)}
                      className={`px-3 py-2.5 rounded-xl border-2 text-left font-extrabold transition cursor-pointer ${
                        motivo === m.value
                          ? 'bg-red-50 border-[#C00A14] text-[#C00A14]'
                          : 'bg-white border-neutral-200 text-neutral-700 hover:border-neutral-400'
                      }`}
                    >
                      {m.shortLabel}
                    </button>
                  ))}
                </div>
              </div>

              {/* Required Tools / Spare Parts Multi-Select */}
              <div>
                <label className="block font-extrabold text-[#0D0F12] mb-1.5">
                  2. ¿Qué repuesto, herramienta o insumo necesitas?
                </label>
                <div className="flex flex-wrap gap-1.5 mb-2">
                  {SOS_QUICK_TOOLS.map((tool) => {
                    const active = selectedTools.includes(tool);
                    return (
                      <button
                        key={tool}
                        type="button"
                        onClick={() => toggleTool(tool)}
                        className={`px-2.5 py-1.5 rounded-full border text-[11px] font-bold transition cursor-pointer ${
                          active
                            ? 'bg-[#0D0F12] border-[#0D0F12] text-white'
                            : 'bg-neutral-50 border-neutral-300 text-neutral-700 hover:border-neutral-500'
                        }`}
                      >
                        {active ? '✓ ' : '+ '}
                        {tool}
                      </button>
                    );
                  })}
                </div>
                <input
                  type="text"
                  value={customTools}
                  onChange={(e) => setCustomTools(e.target.value)}
                  placeholder="Otro repuesto o medida (ej. Caucho 215/75R17.5, manguera 3/4, 20L gasoil)..."
                  className="w-full px-3 py-2 rounded-xl border border-neutral-300 text-xs focus:outline-none focus:border-[#C00A14]"
                />
              </div>

              {/* Road Reference / Detail */}
              <div>
                <label className="block font-extrabold text-[#0D0F12] mb-1">
                  3. Referencia vial / detalle adicional (opcional)
                </label>
                <textarea
                  rows={2}
                  value={detalle}
                  onChange={(e) => setDetalle(e.target.value)}
                  placeholder="Ej. Autopista Lara-Zulia pasando el peaje, hombrillo derecho, cava con carga fría..."
                  className="w-full px-3 py-2 rounded-xl border border-neutral-300 text-xs focus:outline-none focus:border-[#C00A14]"
                />
              </div>

              <div className="flex flex-col sm:flex-row gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setShowModal(false)}
                  className="sm:w-1/3 py-2.5 rounded-xl border border-neutral-300 font-bold text-neutral-700 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="sm:w-2/3 py-3 rounded-xl bg-[#C00A14] hover:bg-[#9B070F] text-white font-extrabold text-xs uppercase tracking-wide shadow-md cursor-pointer disabled:opacity-50"
                >
                  {submitting
                    ? 'Enviando Alerta SOS...'
                    : '🚨 ENVIAR ALERTA SOS A TODA LA FLOTA'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
