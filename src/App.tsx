import React, { lazy, Suspense, useCallback, useState } from 'react';
import {
  Route,
  FileCheck2,
  History,
  Truck,
  MapPin,
  Users,
  LogOut,
  RefreshCw,
  CheckCircle2,
  AlertCircle,
  AlertTriangle,
  Phone,
  Navigation,
  Wrench,
  KeyRound,
} from 'lucide-react';
import { useCodizulcaData } from './hooks/useCodizulcaData';
import {
  buildGoogleMapsPinUrl,
  formatSosElapsed,
  getSosMotivoLabel,
} from './lib/sosPanic';
import { LoginScreen } from './components/LoginScreen';
import { ChangePasswordModal } from './components/ChangePasswordModal';
import { generateOptimalRoutes } from './lib/routerEngine';
import { trainPredictiveRoutingModel } from './lib/predictiveRoutingEngine';
import { resolveAllowedModules } from './lib/modulePermissions';
import type { AppModuleId, EnrFlotaSosAlerta, LoadedBatch, SimOrder, SimRoute } from './types';

const DriverPortal = lazy(() =>
  import('./components/DriverPortal').then((m) => ({ default: m.DriverPortal }))
);
const SimulatorTab = lazy(() =>
  import('./components/SimulatorTab').then((m) => ({ default: m.SimulatorTab }))
);
const AuditoriaFacturacionTab = lazy(() =>
  import('./components/AuditoriaFacturacionTab').then((m) => ({
    default: m.AuditoriaFacturacionTab,
  }))
);
const HistoryTab = lazy(() =>
  import('./components/HistoryTab').then((m) => ({ default: m.HistoryTab }))
);
const FleetTab = lazy(() =>
  import('./components/FleetTab').then((m) => ({ default: m.FleetTab }))
);
const ClientsMapTab = lazy(() =>
  import('./components/ClientsMapTab').then((m) => ({ default: m.ClientsMapTab }))
);
const UsersTab = lazy(() =>
  import('./components/UsersTab').then((m) => ({ default: m.UsersTab }))
);
const SosRadarMapModal = lazy(() =>
  import('./components/SosRadarMapModal').then((m) => ({ default: m.SosRadarMapModal }))
);

const ModuleLoaderFallback: React.FC<{ label?: string }> = ({ label = 'Cargando módulo...' }) => (
  <div className="bg-white rounded-2xl border border-neutral-200 p-10 text-center space-y-3 shadow-sm">
    <div className="w-8 h-8 mx-auto rounded-full border-4 border-[#C00A14] border-t-transparent animate-spin" />
    <div className="text-xs font-semibold text-neutral-600">{label}</div>
  </div>
);

type TabId = AppModuleId;

interface ToastMessage {
  id: number;
  text: string;
  type: 'success' | 'error';
}

export const App: React.FC = () => {
  // Intercept external mobile Driver App URLs (?chofer=app, ?chofer=<token>, ?chofer_preview=<key>, ?chofer_demo=1)
  const urlParams = new URLSearchParams(window.location.search);
  const driverToken = urlParams.get('chofer');
  const isDriverDemoParam =
    urlParams.get('chofer_demo') === '1' ||
    urlParams.get('chofer_demo') === 'true' ||
    (driverToken === 'app' && urlParams.get('demo') === '1');
  const driverPreviewKey = urlParams.get('chofer_preview') || (isDriverDemoParam ? 'DEMO' : null);
  if (driverToken || driverPreviewKey) {
    return (
      <Suspense
        fallback={
          <div className="min-h-screen bg-[#0D0F12] flex flex-col items-center justify-center text-white gap-3 p-6">
            <div className="w-14 h-14 rounded-2xl bg-white p-1.5 shadow-lg animate-pulse">
              <img
                src="/logo-codizulca.png"
                alt="Codizulca"
                className="w-full h-full object-contain"
              />
            </div>
            <div className="text-sm font-bold">Abriendo App de Choferes Codizulca...</div>
          </div>
        }
      >
        <DriverPortal token={driverToken} previewKey={driverPreviewKey} />
      </Suspense>
    );
  }

  return <AdminApp />;
};

const AdminApp: React.FC = () => {
  const data = useCodizulcaData();
  const [activeTab, setActiveTab] = useState<TabId>('SIMULATOR');
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [activeSosRadar, setActiveSosRadar] = useState<EnrFlotaSosAlerta | null>(null);
  const [showPasswordModal, setShowPasswordModal] = useState(false);
  const [snoozedFirstLoginPrompt, setSnoozedFirstLoginPrompt] = useState(false);

  // Simulation state lifted so switching tabs preserves active work, and cleared 100% on logout
  const [batches, setBatches] = useState<LoadedBatch[]>([]);
  const [routes, setRoutes] = useState<SimRoute[]>([]);
  const [orders, setOrders] = useState<SimOrder[]>([]);

  const notify = useCallback((text: string, type: 'success' | 'error' = 'success') => {
    const id = Date.now() + Math.random();
    setToasts((prev) => [...prev.slice(-3), { id, text, type }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 5200);
  }, []);

  const handleFullLogout = async () => {
    // Wipe ALL in-memory simulation state immediately to prevent any session leak
    setBatches([]);
    setRoutes([]);
    setOrders([]);
    setShowPasswordModal(false);
    setSnoozedFirstLoginPrompt(false);
    setActiveTab('SIMULATOR');
    await data.signOut();
  };

  const handleImportAuditoriaBatch = useCallback(
    (batch: LoadedBatch) => {
      // Combine with any existing batches deduplicating by nroPedido (replaces older PM batches if desired or merges cleanly)
      const nextBatches = [...batches.filter((b) => b.mode !== 'PEDIDOS_MANUALES'), batch];
      const seen = new Set<string>();
      const combinedOrders: SimOrder[] = [];
      for (const b of nextBatches) {
        for (const o of b.orders) {
          if (seen.has(o.nroPedido)) continue;
          seen.add(o.nroPedido);
          combinedOrders.push({ ...o });
        }
      }
      const predictiveModel = trainPredictiveRoutingModel(data.historyRoutes, [], data.zones);
      const { routes: simRoutes, orders: simOrders } = generateOptimalRoutes(
        combinedOrders,
        data.fleet,
        data.zones,
        data.routingSettings,
        predictiveModel
      );
      setBatches(nextBatches);
      setRoutes(simRoutes);
      setOrders(simOrders);
      setActiveTab('SIMULATOR');
      notify(
        `${batch.orderCount} pedidos facturados importados desde Auditoría PM → ${simRoutes.length} rutas trazadas con ETA predictivo.`
      );
    },
    [batches, data.fleet, data.historyRoutes, data.routingSettings, data.zones, notify]
  );

  if (data.authLoading) {
    return (
      <div className="min-h-screen bg-[#0D0F12] flex flex-col items-center justify-center text-white gap-4">
        <div className="w-16 h-16 rounded-2xl bg-white p-2 shadow-lg animate-pulse">
          <img
            src="/logo-codizulca.png"
            alt="Codizulca"
            className="w-full h-full object-contain"
          />
        </div>
        <div className="text-sm font-bold tracking-wide text-neutral-300">
          Conectando con Enrutador Codizulca...
        </div>
      </div>
    );
  }

  if (!data.session || !data.profile) {
    return (
      <LoginScreen
        onSignIn={data.signIn}
        profileError={data.profileError}
        hasSessionWithoutProfile={Boolean(data.session && !data.profile)}
        onSignOut={handleFullLogout}
      />
    );
  }

  const profile = data.profile;
  const allowedModules = resolveAllowedModules(profile);
  const allNavItems: {
    id: TabId;
    label: string;
    badge?: string;
    icon: React.FC<{ className?: string }>;
  }[] = [
    {
      id: 'SIMULATOR',
      label: 'Simulador',
      badge: routes.length > 0 ? String(routes.length) : undefined,
      icon: Route,
    },
    {
      id: 'HISTORY',
      label: 'Historial',
      badge: data.historyRoutes.length > 0 ? String(data.historyRoutes.length) : undefined,
      icon: History,
    },
    {
      id: 'FLEET',
      label: 'Flota',
      badge: String(data.fleet.length),
      icon: Truck,
    },
    {
      id: 'CLIENTS',
      label: 'Clientes',
      badge: data.clients.length.toLocaleString(),
      icon: MapPin,
    },
    {
      id: 'USERS',
      label: 'Usuarios',
      icon: Users,
    },
    {
      id: 'AUDITORIA',
      label: 'Auditoría',
      icon: FileCheck2,
    },
  ];
  const navItems = allNavItems.filter((item) => allowedModules.includes(item.id));
  const effectiveActiveTab: TabId = allowedModules.includes(activeTab)
    ? activeTab
    : navItems[0]?.id || 'SIMULATOR';

  return (
    <div className="min-h-screen flex flex-col bg-[#F4F5F7]">
      {/* Corporate Black/Red/White Top Navbar */}
      <header className="sticky top-0 z-40 bg-[#0D0F12] text-white border-b-2 border-[#C00A14] shadow-md no-print">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6">
          <div className="h-16 flex items-center justify-between gap-4">
            {/* Brand */}
            <div className="flex items-center gap-3 shrink-0">
              <div className="w-10 h-10 rounded-xl bg-white p-1 flex items-center justify-center shadow-sm">
                <img
                  src="/logo-codizulca.png"
                  alt="Logo Codizulca"
                  className="w-full h-full object-contain"
                />
              </div>
              <div className="leading-tight">
                <div className="text-sm font-extrabold tracking-tight text-white">
                  ENRUTADOR <span className="text-[#E53935]">CODIZULCA</span>
                </div>
                <div className="text-[10px] font-semibold uppercase tracking-widest text-neutral-400">
                  Control Logístico & GPS
                </div>
              </div>
            </div>

            {/* Desktop Nav (>= 1280px) */}
            <nav className="hidden xl:flex items-center gap-1 min-w-0 overflow-x-auto">
              {navItems.map((item) => {
                const Icon = item.icon;
                const active = effectiveActiveTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setActiveTab(item.id)}
                    className={`px-2.5 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 whitespace-nowrap shrink-0 transition cursor-pointer ${
                      active
                        ? 'bg-[#C00A14] text-white shadow-sm'
                        : 'text-neutral-300 hover:text-white hover:bg-white/10'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5 shrink-0" />
                    <span>{item.label}</span>
                    {item.badge && (
                      <span
                        className={`px-1.5 py-0.2 rounded-full text-[10px] font-extrabold ${
                          active ? 'bg-black/25 text-white' : 'bg-white/10 text-neutral-300'
                        }`}
                      >
                        {item.badge}
                      </span>
                    )}
                  </button>
                );
              })}
            </nav>

            {/* User Pill & Actions */}
            <div className="flex items-center gap-1.5 shrink-0">
              <span
                className={`hidden md:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl text-[10px] font-extrabold border whitespace-nowrap ${
                  data.liveSyncConnected
                    ? 'bg-emerald-500/15 border-emerald-400/35 text-emerald-300'
                    : 'bg-white/10 border-white/15 text-neutral-300'
                }`}
                title={
                  data.lastLiveSyncAt
                    ? `Sincronización bidireccional activa · Último pulso ${data.lastLiveSyncAt}`
                    : 'Sincronización automática en segundo plano'
                }
              >
                <span
                  className={`w-2 h-2 rounded-full ${
                    data.liveSyncConnected ? 'bg-emerald-400 animate-pulse' : 'bg-amber-400'
                  }`}
                />
                {data.liveSyncConnected
                  ? data.lastLiveSyncAt
                    ? `En vivo · ${data.lastLiveSyncAt}`
                    : 'En vivo'
                  : 'Sync auto'}
              </span>

              <button
                type="button"
                onClick={async () => {
                  try {
                    await data.refreshAll();
                    notify('Datos sincronizados en tiempo real.');
                  } catch {
                    notify('Error sincronizando datos.', 'error');
                  }
                }}
                className="p-1.5 xl:p-2 rounded-xl bg-white/10 hover:bg-white/20 text-neutral-200 transition cursor-pointer"
                title="Sincronizar datos ahora"
              >
                <RefreshCw className={`w-4 h-4 ${data.loadingData ? 'animate-spin' : ''}`} />
              </button>

              <div className="hidden 2xl:flex flex-col items-end leading-tight px-1.5 max-w-[140px]">
                <span className="text-xs font-bold text-white truncate max-w-full">
                  {profile.nombre}
                </span>
                <span className="text-[10px] font-bold uppercase tracking-wider text-[#E53935]">
                  {profile.rol}
                </span>
              </div>
              <span
                className="hidden sm:inline-flex 2xl:hidden px-2 py-1 rounded-lg bg-[#C00A14]/20 border border-[#C00A14]/40 text-[10px] font-extrabold uppercase tracking-wider text-red-200 whitespace-nowrap"
                title={`${profile.nombre} (${profile.rol})`}
              >
                {profile.rol}
              </span>

              <button
                type="button"
                onClick={() => setShowPasswordModal(true)}
                className="p-1.5 xl:px-2.5 xl:py-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-neutral-200 hover:text-white text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap transition cursor-pointer"
                title="Cambiar mi contraseña"
              >
                <KeyRound className="w-3.5 h-3.5 text-[#E53935]" />
                <span className="hidden xl:inline">Mi Clave</span>
              </button>

              <button
                type="button"
                onClick={() => void handleFullLogout()}
                className="px-2.5 xl:px-3 py-1.5 xl:py-2 rounded-xl bg-white/10 hover:bg-[#C00A14] text-white text-xs font-bold flex items-center gap-1.5 whitespace-nowrap transition cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Salir</span>
              </button>
            </div>
          </div>

          {/* Mobile/Tablet Scrollable Nav (< 1280px) */}
          <div className="flex xl:hidden items-center gap-1 pb-2.5 overflow-x-auto">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = effectiveActiveTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 whitespace-nowrap transition cursor-pointer ${
                    active ? 'bg-[#C00A14] text-white' : 'bg-white/10 text-neutral-300'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  {item.label}
                  {item.badge && <span className="text-[10px] opacity-80">({item.badge})</span>}
                </button>
              );
            })}
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-[1440px] w-full mx-auto px-4 sm:px-6 py-5">
        {/* Torre de Control: Alertas SOS Activas en la Red Nacional de Choferes */}
        {data.sosAlerts.length > 0 && (
          <div className="mb-4 space-y-2 no-print">
            {data.sosAlerts.map((sos) => (
              <div
                key={sos.id}
                className="rounded-2xl bg-[#0D0F12] border-2 border-[#C00A14] text-white px-4 py-3 shadow-lg flex flex-wrap items-center justify-between gap-3"
              >
                <div className="flex items-start gap-3">
                  <div className="w-10 h-10 rounded-xl bg-[#C00A14] flex items-center justify-center shrink-0 animate-pulse">
                    <AlertTriangle className="w-5 h-5 text-white" />
                  </div>
                  <div className="text-xs space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="px-2 py-0.5 rounded-full bg-[#C00A14] text-white text-[10px] font-extrabold uppercase tracking-wider">
                        SOS AUXILIO EN RUTA
                      </span>
                      <span className="font-extrabold text-sm text-white">
                        {sos.chofer_nombre}
                        {sos.placa ? ` · ${sos.placa}` : ''}
                      </span>
                      {sos.zona_codigo && (
                        <span className="px-2 py-0.5 rounded bg-white/10 text-neutral-200 text-[10px] font-bold">
                          {sos.zona_codigo}
                        </span>
                      )}
                      <span className="text-[11px] text-neutral-400">
                        {formatSosElapsed(sos.captured_at || sos.created_at)}
                      </span>
                    </div>
                    <div className="text-neutral-200">
                      <b className="text-[#FF6B6B]">{getSosMotivoLabel(sos.motivo)}</b>
                      {sos.insumos_requeridos && (
                        <>
                          {' · '}
                          <span className="inline-flex items-center gap-1 text-amber-300 font-bold">
                            <Wrench className="w-3 h-3" />
                            Requiere: {sos.insumos_requeridos}
                          </span>
                        </>
                      )}
                    </div>
                    {(sos.detalle || sos.trayecto_label) && (
                      <div className="text-[11px] text-neutral-400">
                        {sos.trayecto_label && <span>Trayecto: {sos.trayecto_label} · </span>}
                        {sos.detalle}
                      </div>
                    )}
                    {sos.estado === 'EN_AUXILIO' && sos.auxilio_por_chofer && (
                      <div className="text-[11px] font-extrabold text-emerald-400 pt-0.5">
                        ✓ {sos.auxilio_por_chofer}
                        {sos.auxilio_por_placa ? ` (${sos.auxilio_por_placa})` : ''} va en camino a
                        auxiliarlo
                      </div>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => setActiveSosRadar(sos)}
                    className="px-3 py-1.5 rounded-xl bg-[#C00A14] hover:bg-[#9B070F] text-white text-xs font-extrabold inline-flex items-center gap-1.5 shadow-sm cursor-pointer"
                  >
                    <MapPin className="w-3.5 h-3.5" />
                    Mapa Radar Auxilio
                  </button>
                  <a
                    href={buildGoogleMapsPinUrl(sos.latitud, sos.longitud)}
                    target="_blank"
                    rel="noreferrer"
                    className="px-3 py-1.5 rounded-xl bg-white text-[#0D0F12] hover:bg-neutral-200 text-xs font-extrabold inline-flex items-center gap-1.5"
                  >
                    <Navigation className="w-3.5 h-3.5 text-[#C00A14]" />
                    Ver GPS ({sos.latitud.toFixed(4)}, {sos.longitud.toFixed(4)})
                  </a>
                  {sos.chofer_telefono && (
                    <a
                      href={`tel:${sos.chofer_telefono}`}
                      className="px-3 py-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-bold inline-flex items-center gap-1.5"
                    >
                      <Phone className="w-3.5 h-3.5 text-emerald-400" />
                      Llamar
                    </a>
                  )}
                  {(profile.rol === 'MASTER' ||
                    profile.rol === 'SUPERVISOR_FLOTA' ||
                    profile.rol === 'COORDINADOR_RUTAS') && (
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          await data.resolveSosAlert(sos.id, 'RESUELTA');
                          notify(`Alerta SOS de ${sos.chofer_nombre} marcada como resuelta.`);
                        } catch (err) {
                          notify(
                            err instanceof Error ? err.message : 'Error cerrando alerta SOS.',
                            'error'
                          );
                        }
                      }}
                      className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold cursor-pointer"
                    >
                      Marcar Resuelto
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}

        {data.loadingData && data.fleet.length === 0 ? (
          <div className="py-20 text-center space-y-3">
            <RefreshCw className="w-8 h-8 text-[#C00A14] animate-spin mx-auto" />
            <div className="text-sm font-bold text-[#0D0F12]">
              Cargando flota, zonas y 2,430 clientes GPS desde Supabase...
            </div>
          </div>
        ) : (
          <Suspense fallback={<ModuleLoaderFallback />}>
            {effectiveActiveTab === 'SIMULATOR' && (
              <SimulatorTab
                fleet={data.fleet}
                drivers={data.drivers}
                fuelLogs={data.fuelLogs}
                historyRoutes={data.historyRoutes}
                zones={data.zones}
                clients={data.clients}
                catalogIndex={data.catalogIndex}
                routingSettings={data.routingSettings}
                userRole={profile.rol}
                userName={profile.nombre}
                batches={batches}
                setBatches={setBatches}
                routes={routes}
                setRoutes={setRoutes}
                orders={orders}
                setOrders={setOrders}
                onConfirmRoute={data.confirmRouteToDb}
                onFetchDispatchedOrderNumbers={data.fetchActiveDispatchedOrderNumbers}
                onNotify={notify}
              />
            )}

            {effectiveActiveTab === 'AUDITORIA' && (
              <AuditoriaFacturacionTab
                catalogIndex={data.catalogIndex}
                fleet={data.fleet}
                drivers={data.drivers}
                historyRoutes={data.historyRoutes}
                novedades={data.novedades}
                fuelLogs={data.fuelLogs}
                tireLogs={data.tireLogs}
                partLogs={data.partLogs}
                inventoryItems={data.inventoryItems}
                onFetchDispatchedOrderNumbers={data.fetchActiveDispatchedOrderNumbers}
                onFetchAllHistoryOrders={data.fetchAllHistoryOrders}
                onFetchIncidentOrderItems={data.fetchIncidentOrderItems}
                onSendToSimulator={handleImportAuditoriaBatch}
                onNotify={notify}
              />
            )}

            {effectiveActiveTab === 'HISTORY' && (
              <HistoryTab
                routes={data.historyRoutes}
                novedades={data.novedades}
                zones={data.zones}
                fleet={data.fleet}
                fuelLogs={data.fuelLogs}
                tireLogs={data.tireLogs}
                tripEstimates={data.tripEstimates}
                onAddTripEstimate={data.addTripEstimate}
                onDeleteTripEstimate={data.deleteTripEstimate}
                userRole={profile.rol}
                onUpdateStatus={data.updateRouteStatus}
                onDeleteRoute={data.deleteRouteFromDb}
                onFetchDetail={data.fetchRouteDetail}
                onFetchAllOrders={data.fetchAllHistoryOrders}
                onFetchItemsByOrderIds={data.fetchHistoryItemsByOrderIds}
                onRefresh={data.refreshHistory}
                onNotify={notify}
              />
            )}

            {effectiveActiveTab === 'FLEET' && (
              <FleetTab
                fleet={data.fleet}
                drivers={data.drivers}
                driversTableReady={data.driversTableReady}
                historyRoutes={data.historyRoutes}
                fuelLogs={data.fuelLogs}
                tireLogs={data.tireLogs}
                partLogs={data.partLogs}
                fleetOpsTablesReady={data.fleetOpsTablesReady}
                inventoryItems={data.inventoryItems}
                inventoryMovements={data.inventoryMovements}
                inventoryTablesReady={data.inventoryTablesReady}
                userRole={profile.rol}
                onUpsertTruck={data.upsertTruck}
                onDeleteTruck={data.deleteTruck}
                onMarkAllAvailable={data.markAllTrucksAvailable}
                onUpsertDriver={data.upsertDriver}
                onBulkUpsertDrivers={data.bulkUpsertDrivers}
                onDeleteDriver={data.deleteDriver}
                onMarkAllDriversAvailable={data.markAllDriversAvailable}
                onSetGeneralDriverPassword={data.setGeneralDriverPassword}
                onAddFuelLog={data.addFuelLog}
                onDeleteFuelLog={data.deleteFuelLog}
                onUpsertTireLog={data.upsertTireLog}
                onDeleteTireLog={data.deleteTireLog}
                onUpsertPartLog={data.upsertPartLog}
                onDeletePartLog={data.deletePartLog}
                onUpsertInventoryItem={data.upsertInventoryItem}
                onDeleteInventoryItem={data.deleteInventoryItem}
                onRegisterInventoryEntry={data.registerInventoryEntry}
                onInstallInventoryPartOnTruck={data.installInventoryPartOnTruck}
                onNotify={notify}
              />
            )}

            {effectiveActiveTab === 'CLIENTS' && (
              <ClientsMapTab
                clients={data.clients}
                zones={data.zones}
                userRole={profile.rol}
                onUpdateClient={data.updateClientLocation}
                onCreateClient={data.createClientLocation}
                onDeleteClient={data.deleteClientLocation}
                onNotify={notify}
              />
            )}

            {effectiveActiveTab === 'USERS' && allowedModules.includes('USERS') && (
              <UsersTab
                users={data.usersList}
                onUpsertUser={data.upsertEnrUsuario}
                onSetProvisionalPassword={data.setUserProvisionalPassword}
                onNotify={notify}
              />
            )}
          </Suspense>
        )}
      </main>

      {/* HQ Tactical SOS Radar Map Modal */}
      {activeSosRadar && (
        <Suspense fallback={null}>
          <SosRadarMapModal
          sos={activeSosRadar}
          routes={data.historyRoutes}
          drivers={data.drivers}
          onResolve={
            profile.rol === 'MASTER' ||
            profile.rol === 'SUPERVISOR_FLOTA' ||
            profile.rol === 'COORDINADOR_RUTAS'
              ? async () => {
                  try {
                    await data.resolveSosAlert(activeSosRadar.id, 'RESUELTA');
                    notify(`Alerta SOS de ${activeSosRadar.chofer_nombre} marcada como resuelta.`);
                    setActiveSosRadar(null);
                  } catch (err) {
                    notify(
                      err instanceof Error ? err.message : 'Error cerrando alerta SOS.',
                      'error'
                    );
                  }
                }
              : undefined
          }
          onClose={() => setActiveSosRadar(null)}
        />
        </Suspense>
      )}

      {/* Optional First-Login / Manual Change Password Modal */}
      {(showPasswordModal || (Boolean(profile.debe_cambiar_clave) && !snoozedFirstLoginPrompt)) && (
        <ChangePasswordModal
          userName={profile.nombre}
          userEmail={profile.email}
          isFirstLoginPrompt={!showPasswordModal && Boolean(profile.debe_cambiar_clave)}
          onChangePassword={data.changeOwnPassword}
          onKeepProvisional={data.dismissProvisionalPasswordPrompt}
          onClose={() => {
            if (!showPasswordModal && profile.debe_cambiar_clave) {
              setSnoozedFirstLoginPrompt(true);
            }
            setShowPasswordModal(false);
          }}
          onNotify={notify}
        />
      )}

      {/* Footer */}
      <footer className="border-t border-neutral-200 bg-white py-3 px-4 text-center text-[11px] text-neutral-500 no-print">
        Enrutador Logístico <b>Codizulca</b> · Control de Rutas, Flota y GPS
      </footer>

      {/* Toast Stack */}
      <div className="fixed bottom-4 right-4 z-50 flex flex-col gap-2 max-w-sm no-print">
        {toasts.map((t) => (
          <div
            key={t.id}
            className={`px-4 py-3 rounded-xl shadow-xl border text-xs font-bold flex items-start gap-2.5 ${
              t.type === 'error'
                ? 'bg-[#C00A14] border-[#9B070F] text-white'
                : 'bg-[#0D0F12] border-neutral-700 text-white'
            }`}
          >
            {t.type === 'error' ? (
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            ) : (
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
            )}
            <span>{t.text}</span>
          </div>
        ))}
      </div>
    </div>
  );
};

export default App;
