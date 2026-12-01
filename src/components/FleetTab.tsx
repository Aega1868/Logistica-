import React, { useMemo, useRef, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  Truck,
  Plus,
  Search,
  CheckCircle2,
  Wrench,
  Edit3,
  Trash2,
  X,
  RefreshCw,
  Users,
  UploadCloud,
  FileSpreadsheet,
  AlertCircle,
  Phone,
  IdCard,
  ShieldCheck,
  KeyRound,
  Copy,
  Fuel,
  Power,
  Boxes,
} from 'lucide-react';
import type {
  DriverStatus,
  EnrCamion,
  EnrChofer,
  EnrFlotaCaucho,
  EnrFlotaGasoil,
  EnrFlotaRepuesto,
  EnrInventarioMovimiento,
  EnrInventarioRepuesto,
  EnrRutaDb,
  FleetStatus,
  UserRole,
} from '../types';
import { buildDriverUsername } from '../hooks/useCodizulcaData';
import { FleetMaintenancePanel } from './FleetMaintenancePanel';
import { FleetInventoryPanel } from './FleetInventoryPanel';
import {
  ActiveFilterChips,
  MultiSelectDropdown,
  type FilterChipItem,
} from './MultiSelectDropdown';

interface FleetTabProps {
  fleet: EnrCamion[];
  drivers: EnrChofer[];
  driversTableReady: boolean;
  historyRoutes: EnrRutaDb[];
  fuelLogs: EnrFlotaGasoil[];
  tireLogs: EnrFlotaCaucho[];
  partLogs: EnrFlotaRepuesto[];
  fleetOpsTablesReady: boolean;
  inventoryItems: EnrInventarioRepuesto[];
  inventoryMovements: EnrInventarioMovimiento[];
  inventoryTablesReady: boolean;
  userRole: UserRole;
  onUpsertTruck: (truck: Omit<EnrCamion, 'disponible' | 'updated_at'>) => Promise<void>;
  onDeleteTruck: (placa: string) => Promise<void>;
  onMarkAllAvailable: () => Promise<void>;
  onUpsertDriver: (
    driver: Omit<EnrChofer, 'id' | 'disponible' | 'created_at' | 'updated_at'> & {
      id?: number;
      individualPassword?: string;
      resetToGeneralPassword?: boolean;
    }
  ) => Promise<{
    id: number | null;
    codigo: string;
    nombre: string;
    usuario: string;
    activo: boolean;
    hasIndividualPassword: boolean;
  }>;
  onBulkUpsertDrivers: (
    rows: Array<{
      codigo: string;
      nombre: string;
      usuario?: string;
      cedula?: string;
      telefono?: string;
      licencia?: string;
      placa_habitual?: string | null;
      estado?: DriverStatus;
      notas?: string;
    }>
  ) => Promise<number>;
  onDeleteDriver: (id: number) => Promise<void>;
  onMarkAllDriversAvailable: () => Promise<void>;
  onSetGeneralDriverPassword: (newPassword: string) => Promise<void>;
  onAddFuelLog: (
    entry: Omit<EnrFlotaGasoil, 'id' | 'km_recorridos' | 'rendimiento_km_l' | 'created_at'> & {
      km_recorridos?: number;
    }
  ) => Promise<void>;
  onDeleteFuelLog: (id: number) => Promise<void>;
  onUpsertTireLog: (
    tire: Omit<EnrFlotaCaucho, 'id' | 'updated_at'> & { id?: number }
  ) => Promise<void>;
  onDeleteTireLog: (id: number) => Promise<void>;
  onUpsertPartLog: (
    part: Omit<EnrFlotaRepuesto, 'id' | 'proximo_km' | 'updated_at'> & { id?: number }
  ) => Promise<void>;
  onDeletePartLog: (id: number) => Promise<void>;
  onUpsertInventoryItem: (
    item: Omit<EnrInventarioRepuesto, 'id' | 'created_at' | 'updated_at'> & { id?: number }
  ) => Promise<EnrInventarioRepuesto>;
  onDeleteInventoryItem: (id: number) => Promise<void>;
  onRegisterInventoryEntry: (input: {
    inventario_id: number;
    cantidad: number;
    costo_unitario_usd?: number | null;
    proveedor?: string;
    referencia?: string;
    notas?: string;
  }) => Promise<{ stockAnterior: number; stockNuevo: number; itemNombre: string }>;
  onInstallInventoryPartOnTruck: (input: {
    inventario_id: number;
    placa: string;
    cantidad: number;
    fecha: string;
    km_camion: number;
    vida_util_km: number;
    vida_util_dias: number;
    proveedor_taller: string;
    notas: string;
  }) => Promise<{
    stockAnterior: number;
    stockNuevo: number;
    lowStock: boolean;
    proximaFecha: string | null;
    itemNombre: string;
    placa: string;
  }>;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}

const STATUS_BADGE: Record<FleetStatus, string> = {
  DISPONIBLE: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  EN_RUTA: 'bg-blue-50 text-blue-800 border-blue-200',
  REPARACION: 'bg-amber-50 text-amber-800 border-amber-200',
  DANADO: 'bg-red-50 text-red-800 border-red-200',
};

const DRIVER_STATUS_BADGE: Record<DriverStatus, string> = {
  DISPONIBLE: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  EN_RUTA: 'bg-blue-50 text-blue-800 border-blue-200',
  PERMISO: 'bg-amber-50 text-amber-800 border-amber-200',
  INACTIVO: 'bg-neutral-100 text-neutral-600 border-neutral-300',
};

const EMPTY_TRUCK: Omit<EnrCamion, 'disponible' | 'updated_at'> = {
  placa: '',
  vehiculo: 'NKR',
  carroceria: 'CAVA',
  clase: 'CAMION',
  clasificacion: '5TON FRIO',
  capacidad_kg: 4500,
  capacidad_ton: 4.5,
  chofer: '',
  estado: 'DISPONIBLE',
};

type DriverFormState = Omit<EnrChofer, 'id' | 'disponible' | 'created_at' | 'updated_at'> & {
  id?: number;
  individualPassword?: string;
  resetToGeneralPassword?: boolean;
};

function normSearch(text: string): string {
  return String(text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .trim();
}

export const FleetTab: React.FC<FleetTabProps> = ({
  fleet,
  drivers,
  driversTableReady,
  historyRoutes,
  fuelLogs,
  tireLogs,
  partLogs,
  fleetOpsTablesReady,
  inventoryItems,
  inventoryMovements,
  inventoryTablesReady,
  userRole,
  onUpsertTruck,
  onDeleteTruck,
  onMarkAllAvailable,
  onUpsertDriver,
  onBulkUpsertDrivers,
  onDeleteDriver,
  onMarkAllDriversAvailable,
  onSetGeneralDriverPassword,
  onAddFuelLog,
  onDeleteFuelLog,
  onUpsertTireLog,
  onDeleteTireLog,
  onUpsertPartLog,
  onDeletePartLog,
  onUpsertInventoryItem,
  onDeleteInventoryItem,
  onRegisterInventoryEntry,
  onInstallInventoryPartOnTruck,
  onNotify,
}) => {
  const canManageFleet = userRole === 'MASTER' || userRole === 'SUPERVISOR_FLOTA';
  const canManageDrivers =
    userRole === 'MASTER' || userRole === 'SUPERVISOR_FLOTA' || userRole === 'COORDINADOR_RUTAS';
  const isMaster = userRole === 'MASTER';

  const [subTab, setSubTab] = useState<'TRUCKS' | 'DRIVERS' | 'OPS' | 'INVENTORY'>('TRUCKS');

  // --- TRUCKS STATE ---
  const [search, setSearch] = useState('');
  const [selectedClasses, setSelectedClasses] = useState<string[]>([]);
  const [selectedStatuses, setSelectedStatuses] = useState<string[]>([]);
  const [modalTruck, setModalTruck] = useState<Omit<EnrCamion, 'disponible' | 'updated_at'> | null>(
    null
  );
  const [isEditingExisting, setIsEditingExisting] = useState(false);
  const [busyPlaca, setBusyPlaca] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // --- DRIVERS (70-ROSTER) STATE ---
  const driverImportRef = useRef<HTMLInputElement | null>(null);
  const [driverSearch, setDriverSearch] = useState('');
  const [selectedDriverStatuses, setSelectedDriverStatuses] = useState<string[]>([]);
  const [selectedDriverLicenses, setSelectedDriverLicenses] = useState<string[]>([]);
  const [modalDriver, setModalDriver] = useState<DriverFormState | null>(null);
  const [busyDriverId, setBusyDriverId] = useState<number | null>(null);
  const [savingDriver, setSavingDriver] = useState(false);
  const [importingDrivers, setImportingDrivers] = useState(false);
  const [showGeneralPwdModal, setShowGeneralPwdModal] = useState(false);
  const [generalPwdInput, setGeneralPwdInput] = useState('');
  const [savingGeneralPwd, setSavingGeneralPwd] = useState(false);
  const [lastCreatedDriver, setLastCreatedDriver] = useState<{
    codigo: string;
    nombre: string;
    usuario: string;
    activo: boolean;
    hasIndividualPassword: boolean;
  } | null>(null);

  // --- TRUCKS COMPUTED ---
  const stats = useMemo(() => {
    const disp = fleet.filter((t) => t.estado === 'DISPONIBLE');
    const enRuta = fleet.filter((t) => t.estado === 'EN_RUTA');
    const taller = fleet.filter((t) => t.estado === 'REPARACION' || t.estado === 'DANADO');
    const capDispKg = disp.reduce((a, b) => a + b.capacidad_kg, 0);
    const capTotalKg = fleet.reduce((a, b) => a + b.capacidad_kg, 0);
    return {
      total: fleet.length,
      dispCount: disp.length,
      enRutaCount: enRuta.length,
      tallerCount: taller.length,
      capDispKg,
      capTotalKg,
    };
  }, [fleet]);

  const filtered = useMemo(() => {
    const q = normSearch(search);
    return fleet.filter((t) => {
      if (selectedClasses.length > 0 && !selectedClasses.includes(t.clasificacion)) return false;
      if (selectedStatuses.length > 0 && !selectedStatuses.includes(t.estado)) return false;
      if (
        q &&
        !(
          normSearch(t.placa).includes(q) ||
          normSearch(t.vehiculo).includes(q) ||
          normSearch(t.chofer).includes(q) ||
          normSearch(t.clasificacion).includes(q) ||
          normSearch(t.carroceria).includes(q)
        )
      ) {
        return false;
      }
      return true;
    });
  }, [fleet, search, selectedClasses, selectedStatuses]);

  const truckFilterChips = useMemo<FilterChipItem[]>(() => {
    const chips: FilterChipItem[] = [];
    if (search.trim()) {
      chips.push({
        key: 'q',
        group: 'Búsqueda',
        label: search.trim(),
        onRemove: () => setSearch(''),
      });
    }
    selectedClasses.forEach((cls) =>
      chips.push({
        key: `cls-${cls}`,
        group: 'Clasificación',
        label: cls,
        onRemove: () => setSelectedClasses((prev) => prev.filter((x) => x !== cls)),
      })
    );
    selectedStatuses.forEach((st) =>
      chips.push({
        key: `st-${st}`,
        group: 'Estado',
        label: st,
        onRemove: () => setSelectedStatuses((prev) => prev.filter((x) => x !== st)),
      })
    );
    return chips;
  }, [search, selectedClasses, selectedStatuses]);

  // --- DRIVERS COMPUTED ---
  const driverStats = useMemo(() => {
    const total = drivers.length;
    const disp = drivers.filter((d) => d.activo !== false && d.estado === 'DISPONIBLE').length;
    const enRuta = drivers.filter((d) => d.activo !== false && d.estado === 'EN_RUTA').length;
    const permiso = drivers.filter(
      (d) => d.activo === false || d.estado === 'PERMISO' || d.estado === 'INACTIVO'
    ).length;
    const appActivos = drivers.filter((d) => d.activo !== false && d.estado !== 'INACTIVO').length;
    const pctAvailable = total > 0 ? Math.min(100, Math.round((disp / total) * 100)) : 0;
    const enUsoOFuera = Math.max(0, total - disp);
    return { total, disp, enRuta, permiso, appActivos, pctAvailable, enUsoOFuera };
  }, [drivers]);

  const licenseOptions = useMemo(() => {
    const map = new Map<string, number>();
    drivers.forEach((d) => {
      const lic = (d.licencia || '5TO GRADO').trim().toUpperCase();
      map.set(lic, (map.get(lic) || 0) + 1);
    });
    return Array.from(map.entries())
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([value, count]) => ({ value, label: value, count }));
  }, [drivers]);

  const filteredDrivers = useMemo(() => {
    const q = normSearch(driverSearch);
    return drivers.filter((d) => {
      if (selectedDriverStatuses.length > 0 && !selectedDriverStatuses.includes(d.estado)) {
        return false;
      }
      if (
        selectedDriverLicenses.length > 0 &&
        !selectedDriverLicenses.includes((d.licencia || '5TO GRADO').trim().toUpperCase())
      ) {
        return false;
      }
      if (
        q &&
        !(
          normSearch(d.codigo).includes(q) ||
          normSearch(d.nombre).includes(q) ||
          normSearch(d.usuario || '').includes(q) ||
          normSearch(d.cedula).includes(q) ||
          normSearch(d.telefono).includes(q) ||
          normSearch(d.placa_habitual || '').includes(q) ||
          normSearch(d.notas).includes(q)
        )
      ) {
        return false;
      }
      return true;
    });
  }, [drivers, driverSearch, selectedDriverStatuses, selectedDriverLicenses]);

  const driverFilterChips = useMemo<FilterChipItem[]>(() => {
    const chips: FilterChipItem[] = [];
    if (driverSearch.trim()) {
      chips.push({
        key: 'dq',
        group: 'Búsqueda',
        label: driverSearch.trim(),
        onRemove: () => setDriverSearch(''),
      });
    }
    selectedDriverStatuses.forEach((st) =>
      chips.push({
        key: `dst-${st}`,
        group: 'Estado',
        label: st,
        onRemove: () => setSelectedDriverStatuses((prev) => prev.filter((x) => x !== st)),
      })
    );
    selectedDriverLicenses.forEach((lic) =>
      chips.push({
        key: `dlic-${lic}`,
        group: 'Licencia',
        label: lic,
        onRemove: () => setSelectedDriverLicenses((prev) => prev.filter((x) => x !== lic)),
      })
    );
    return chips;
  }, [driverSearch, selectedDriverStatuses, selectedDriverLicenses]);

  const suggestNextDriverCode = (): string => {
    const usedNums = new Set<number>();
    drivers.forEach((d) => {
      const m = d.codigo.match(/(\d+)$/);
      if (m) usedNums.add(Number(m[1]));
    });
    for (let i = 1; i <= 999; i++) {
      if (!usedNums.has(i)) return `CHF-${String(i).padStart(3, '0')}`;
    }
    return `CHF-${String(drivers.length + 1).padStart(3, '0')}`;
  };

  // --- HANDLERS: TRUCKS ---
  const handleQuickStatusChange = async (truck: EnrCamion, nextStatus: FleetStatus) => {
    if (!canManageFleet) return;
    setBusyPlaca(truck.placa);
    try {
      await onUpsertTruck({
        placa: truck.placa,
        vehiculo: truck.vehiculo,
        carroceria: truck.carroceria,
        clase: truck.clase,
        clasificacion: truck.clasificacion,
        capacidad_kg: truck.capacidad_kg,
        capacidad_ton: truck.capacidad_ton,
        chofer: truck.chofer,
        estado: nextStatus,
      });
      onNotify(`Unidad ${truck.placa} actualizada a ${nextStatus}.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Error al actualizar estado.', 'error');
    } finally {
      setBusyPlaca(null);
    }
  };

  const handleSaveModal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!modalTruck || !modalTruck.placa.trim()) return;
    setSaving(true);
    try {
      await onUpsertTruck({
        ...modalTruck,
        capacidad_kg: Math.max(100, Number(modalTruck.capacidad_kg) || 0),
        capacidad_ton: +((Number(modalTruck.capacidad_kg) || 0) / 1000).toFixed(3),
      });
      onNotify(
        isEditingExisting
          ? `Camión ${modalTruck.placa.toUpperCase()} actualizado.`
          : `Camión ${modalTruck.placa.toUpperCase()} registrado en Supabase.`
      );
      setModalTruck(null);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Error al guardar unidad.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (placa: string) => {
    if (!isMaster) return;
    if (!window.confirm(`¿Eliminar permanentemente la unidad ${placa} de la flota?`)) return;
    setBusyPlaca(placa);
    try {
      await onDeleteTruck(placa);
      onNotify(`Unidad ${placa} eliminada.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'No se pudo eliminar.', 'error');
    } finally {
      setBusyPlaca(null);
    }
  };

  // --- HANDLERS: DRIVERS ---
  const handleQuickDriverStatus = async (drv: EnrChofer, nextStatus: DriverStatus) => {
    if (!canManageDrivers) return;
    setBusyDriverId(drv.id);
    try {
      await onUpsertDriver({
        id: drv.id > 0 ? drv.id : undefined,
        codigo: drv.codigo,
        nombre: drv.nombre,
        usuario: drv.usuario || buildDriverUsername(drv.nombre, drv.codigo),
        cedula: drv.cedula,
        telefono: drv.telefono,
        licencia: drv.licencia,
        placa_habitual: drv.placa_habitual,
        estado: nextStatus,
        activo: nextStatus !== 'INACTIVO',
        notas: drv.notas,
      });
      onNotify(`Chofer ${drv.nombre} actualizado a ${nextStatus}.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Error actualizando chofer.', 'error');
    } finally {
      setBusyDriverId(null);
    }
  };

  const handleToggleDriverAccess = async (drv: EnrChofer) => {
    if (!canManageDrivers || !driversTableReady) return;
    const isCurrentlyActive = drv.activo !== false && drv.estado !== 'INACTIVO';
    const nextActive = !isCurrentlyActive;
    const nextStatus: DriverStatus = nextActive ? 'DISPONIBLE' : 'INACTIVO';
    setBusyDriverId(drv.id);
    try {
      await onUpsertDriver({
        id: drv.id > 0 ? drv.id : undefined,
        codigo: drv.codigo,
        nombre: drv.nombre,
        usuario: drv.usuario || buildDriverUsername(drv.nombre, drv.codigo),
        cedula: drv.cedula,
        telefono: drv.telefono,
        licencia: drv.licencia,
        placa_habitual: drv.placa_habitual,
        estado: nextStatus,
        activo: nextActive,
        notas: drv.notas,
      });
      onNotify(
        nextActive
          ? `Acceso a la App ACTIVADO para ${drv.nombre} (${drv.usuario || drv.codigo}).`
          : `Acceso a la App APAGADO para ${drv.nombre}. Ya no puede ingresar a la aplicación.`
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Error cambiando acceso del chofer.', 'error');
    } finally {
      setBusyDriverId(null);
    }
  };

  const handleSaveDriverModal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!modalDriver || !modalDriver.nombre.trim() || !modalDriver.codigo.trim()) return;
    setSavingDriver(true);
    try {
      const saved = await onUpsertDriver(modalDriver);
      if (modalDriver.id) {
        onNotify(
          `Chofer ${saved.nombre} actualizado en Supabase (usuario App: ${saved.usuario}).`
        );
      } else {
        setLastCreatedDriver({
          codigo: saved.codigo,
          nombre: saved.nombre,
          usuario: saved.usuario,
          activo: saved.activo,
          hasIndividualPassword: saved.hasIndividualPassword,
        });
        onNotify(
          saved.activo
            ? `Chofer ${saved.codigo} · ${saved.nombre} guardado en Supabase con acceso inmediato (usuario: ${saved.usuario}).`
            : `Chofer ${saved.codigo} · ${saved.nombre} guardado en Supabase (INACTIVO).`
        );
      }
      setModalDriver(null);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Error al guardar chofer.', 'error');
    } finally {
      setSavingDriver(false);
    }
  };

  const handleDownloadDriversTemplate = () => {
    const rows: Record<string, string>[] = drivers.map((d) => ({
      Codigo: d.codigo,
      Nombre: d.nombre,
      Usuario_App: d.usuario || buildDriverUsername(d.nombre, d.codigo),
      Cedula: d.cedula || '',
      Telefono: d.telefono || '',
      Licencia: d.licencia || '5TO GRADO',
      Placa_Habitual: d.placa_habitual || '',
      Estado: d.estado,
      Notas: d.notas || '',
    }));

    const ws = XLSX.utils.json_to_sheet(rows);
    ws['!cols'] = [
      { wch: 11 },
      { wch: 30 },
      { wch: 16 },
      { wch: 15 },
      { wch: 16 },
      { wch: 14 },
      { wch: 15 },
      { wch: 13 },
      { wch: 28 },
    ];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Plantilla_Choferes');
    XLSX.writeFile(wb, `Codizulca_Plantilla_Choferes.xlsx`);
    onNotify('Plantilla Excel de choferes (con usuarios App) descargada.');
  };

  const handleImportDriversFile = async (file: File) => {
    setImportingDrivers(true);
    try {
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf, { type: 'array' });
      const firstSheet = wb.Sheets[wb.SheetNames[0]];
      const rawRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(firstSheet, { defval: '' });

      const parsed: Array<{
        codigo: string;
        nombre: string;
        usuario?: string;
        cedula?: string;
        telefono?: string;
        licencia?: string;
        placa_habitual?: string | null;
        estado?: DriverStatus;
        notas?: string;
      }> = [];

      let autoIdx = drivers.length + 1;
      for (const row of rawRows) {
        const getVal = (keys: string[]): string => {
          for (const k of Object.keys(row)) {
            const nk = normSearch(k).replace(/[^A-Z0-9]/g, '');
            if (keys.some((target) => nk.includes(target))) {
              return String(row[k] ?? '').trim();
            }
          }
          return '';
        };

        const nombre = getVal(['NOMBRE', 'CHOFER', 'CONDUCTOR', 'APELLIDO']);
        if (!nombre) continue;
        const codigo =
          getVal(['CODIGO', 'COD', 'ID']) || `CHF-${String(autoIdx++).padStart(3, '0')}`;
        const usuario =
          getVal(['USUARIO', 'USER', 'LOGIN']) || buildDriverUsername(nombre, codigo, autoIdx);
        const cedula = getVal(['CEDULA', 'CI', 'RIF', 'DOC']);
        const telefono = getVal(['TELEFONO', 'TELF', 'CELULAR', 'WHATSAPP', 'MOVIL']);
        const licencia = getVal(['LICENCIA', 'GRADO']) || '5TO GRADO';
        const placa = getVal(['PLACA', 'CAMION', 'UNIDAD']) || null;
        const rawEstado = normSearch(getVal(['ESTADO', 'STATUS']));
        const estado: DriverStatus =
          rawEstado === 'EN_RUTA' || rawEstado === 'EN RUTA'
            ? 'EN_RUTA'
            : rawEstado === 'PERMISO' || rawEstado === 'VACACIONES'
            ? 'PERMISO'
            : rawEstado === 'INACTIVO'
            ? 'INACTIVO'
            : 'DISPONIBLE';
        const notas = getVal(['NOTA', 'OBS']);

        parsed.push({
          codigo,
          nombre,
          usuario,
          cedula,
          telefono,
          licencia,
          placa_habitual: placa,
          estado,
          notas,
        });
      }

      if (parsed.length === 0) {
        onNotify(
          'No se detectaron filas con nombre de chofer. Usa la plantilla Excel descargable.',
          'error'
        );
        return;
      }

      const count = await onBulkUpsertDrivers(parsed);
      onNotify(`${count} choferes importados/actualizados en la plantilla de Supabase.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Error importando choferes.', 'error');
    } finally {
      setImportingDrivers(false);
      if (driverImportRef.current) driverImportRef.current.value = '';
    }
  };

  return (
    <div className="space-y-5">
      {/* Sub-tab Switcher: Flota | Plantilla Choferes | Gastos Operativos | Inventario */}
      <div className="bg-white rounded-2xl border border-neutral-200 p-2 flex flex-wrap items-center justify-between gap-2 shadow-xs">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setSubTab('TRUCKS')}
            className={`px-4 py-2 rounded-xl text-xs sm:text-sm font-extrabold flex items-center gap-2 transition cursor-pointer ${
              subTab === 'TRUCKS'
                ? 'bg-[#0D0F12] text-white shadow-sm'
                : 'text-neutral-600 hover:bg-neutral-100'
            }`}
          >
            <Truck className={`w-4 h-4 ${subTab === 'TRUCKS' ? 'text-[#E53935]' : ''}`} />
            Unidades de Flota
            <span
              className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold ${
                subTab === 'TRUCKS' ? 'bg-[#C00A14] text-white' : 'bg-neutral-200 text-neutral-700'
              }`}
            >
              {fleet.length}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setSubTab('DRIVERS')}
            className={`px-4 py-2 rounded-xl text-xs sm:text-sm font-extrabold flex items-center gap-2 transition cursor-pointer ${
              subTab === 'DRIVERS'
                ? 'bg-[#0D0F12] text-white shadow-sm'
                : 'text-neutral-600 hover:bg-neutral-100'
            }`}
          >
            <Users className={`w-4 h-4 ${subTab === 'DRIVERS' ? 'text-[#E53935]' : ''}`} />
            Plantilla de Choferes
            <span
              className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold ${
                subTab === 'DRIVERS'
                  ? 'bg-[#C00A14] text-white'
                  : 'bg-neutral-200 text-neutral-700'
              }`}
            >
              {driverStats.disp}/{driverStats.total}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setSubTab('OPS')}
            className={`px-4 py-2 rounded-xl text-xs sm:text-sm font-extrabold flex items-center gap-2 transition cursor-pointer ${
              subTab === 'OPS'
                ? 'bg-[#0D0F12] text-white shadow-sm'
                : 'text-neutral-600 hover:bg-neutral-100'
            }`}
          >
            <Fuel className={`w-4 h-4 ${subTab === 'OPS' ? 'text-[#E53935]' : ''}`} />
            Gastos Operativos
            <span
              className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold ${
                subTab === 'OPS' ? 'bg-[#C00A14] text-white' : 'bg-neutral-200 text-neutral-700'
              }`}
            >
              {fuelLogs.length + tireLogs.length + partLogs.length}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setSubTab('INVENTORY')}
            className={`px-4 py-2 rounded-xl text-xs sm:text-sm font-extrabold flex items-center gap-2 transition cursor-pointer ${
              subTab === 'INVENTORY'
                ? 'bg-[#0D0F12] text-white shadow-sm'
                : 'text-neutral-600 hover:bg-neutral-100'
            }`}
          >
            <Boxes className={`w-4 h-4 ${subTab === 'INVENTORY' ? 'text-[#E53935]' : ''}`} />
            Inventario
            <span
              className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold ${
                subTab === 'INVENTORY'
                  ? 'bg-[#C00A14] text-white'
                  : inventoryItems.some((i) => Number(i.stock_actual || 0) <= Number(i.stock_minimo || 0))
                  ? 'bg-red-100 text-[#C00A14]'
                  : 'bg-neutral-200 text-neutral-700'
              }`}
            >
              {inventoryItems.length}
            </span>
          </button>
        </div>

        <div className="text-[11px] text-neutral-500 font-semibold px-2 hidden lg:block">
          {subTab === 'INVENTORY'
            ? 'Stock de repuestos con descuento automático por camión, vida útil (km/días) y solicitudes de compra'
            : subTab === 'OPS'
            ? 'Combustible (Gasoil/Gasolina sincronizado con App Choferes), Cauchos y Repuestos'
            : `Cualquiera de los ${drivers.length} choferes fijos puede asignarse a cualquier unidad en el Simulador`}
        </div>
      </div>

      {/* =================================================================== */}
      {/* SUB-TAB 4: INVENTARIO DE REPUESTOS Y SOLICITUDES DE COMPRA          */}
      {/* =================================================================== */}
      {subTab === 'INVENTORY' && (
        <FleetInventoryPanel
          fleet={fleet}
          fuelLogs={fuelLogs}
          partLogs={partLogs}
          inventoryItems={inventoryItems}
          inventoryMovements={inventoryMovements}
          inventoryTablesReady={inventoryTablesReady}
          userRole={userRole}
          onUpsertInventoryItem={onUpsertInventoryItem}
          onDeleteInventoryItem={onDeleteInventoryItem}
          onRegisterInventoryEntry={onRegisterInventoryEntry}
          onInstallInventoryPartOnTruck={onInstallInventoryPartOnTruck}
          onNotify={onNotify}
        />
      )}

      {/* =================================================================== */}
      {/* SUB-TAB 3: GASTOS OPERATIVOS (COMBUSTIBLE, CAUCHOS Y REPUESTOS)     */}
      {/* =================================================================== */}
      {subTab === 'OPS' && (
        <FleetMaintenancePanel
          fleet={fleet}
          drivers={drivers}
          historyRoutes={historyRoutes}
          fuelLogs={fuelLogs}
          tireLogs={tireLogs}
          partLogs={partLogs}
          fleetOpsTablesReady={fleetOpsTablesReady}
          userRole={userRole}
          onAddFuelLog={onAddFuelLog}
          onDeleteFuelLog={onDeleteFuelLog}
          onUpsertTireLog={onUpsertTireLog}
          onDeleteTireLog={onDeleteTireLog}
          onUpsertPartLog={onUpsertPartLog}
          onDeletePartLog={onDeletePartLog}
          onNotify={onNotify}
        />
      )}

      {/* =================================================================== */}
      {/* SUB-TAB 1: UNIDADES DE FLOTA                                        */}
      {/* =================================================================== */}
      {subTab === 'TRUCKS' && (
        <>
          {/* KPI Cards */}
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
            <div className="bg-white rounded-2xl border border-neutral-200 p-4">
              <div className="text-[11px] font-bold uppercase text-neutral-500">Flota Total</div>
              <div className="text-2xl font-extrabold text-[#0D0F12] mt-1">{stats.total}</div>
              <div className="text-xs text-neutral-500">
                {(stats.capTotalKg / 1000).toFixed(1)} Ton totales
              </div>
            </div>
            <div className="bg-white rounded-2xl border border-emerald-200 p-4">
              <div className="text-[11px] font-bold uppercase text-emerald-700">Disponibles</div>
              <div className="text-2xl font-extrabold text-emerald-700 mt-1">
                {stats.dispCount}
              </div>
              <div className="text-xs text-emerald-700/80">
                {stats.capDispKg.toLocaleString()} kg listos
              </div>
            </div>
            <div className="bg-white rounded-2xl border border-blue-200 p-4">
              <div className="text-[11px] font-bold uppercase text-blue-700">En Ruta</div>
              <div className="text-2xl font-extrabold text-blue-700 mt-1">{stats.enRutaCount}</div>
              <div className="text-xs text-neutral-500">Sincronizado con rutas</div>
            </div>
            <div className="bg-white rounded-2xl border border-amber-200 p-4">
              <div className="text-[11px] font-bold uppercase text-amber-700">Taller / Dañados</div>
              <div className="text-2xl font-extrabold text-amber-700 mt-1">
                {stats.tallerCount}
              </div>
              <div className="text-xs text-neutral-500">Fuera de despacho</div>
            </div>
            <div className="bg-[#0D0F12] text-white rounded-2xl p-4 col-span-2 lg:col-span-1">
              <div className="text-[11px] font-bold uppercase text-neutral-400">Capacidad Activa</div>
              <div className="text-2xl font-extrabold text-white mt-1">
                {(stats.capDispKg / 1000).toFixed(2)} T
              </div>
              <div className="text-xs text-[#E53935] font-semibold">
                {stats.capTotalKg > 0
                  ? `${Math.round((stats.capDispKg / stats.capTotalKg) * 100)}% operativa`
                  : '0%'}
              </div>
            </div>
          </div>

          {/* Smart Search + Multi-Select Controls */}
          <div className="bg-white rounded-2xl border border-neutral-200 p-4 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[260px]">
                <div className="relative flex-1 min-w-[220px] max-w-sm">
                  <Search className="w-4 h-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Buscar placa, vehículo, carrocería o chofer..."
                    className="w-full pl-9 pr-8 py-2 rounded-xl border border-neutral-300 text-xs sm:text-sm focus:outline-none focus:border-[#C00A14]"
                  />
                  {search && (
                    <button
                      type="button"
                      onClick={() => setSearch('')}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-neutral-400 hover:text-neutral-700 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                <MultiSelectDropdown
                  label="Clasificación"
                  placeholder="Clasificación (Multi)"
                  selected={selectedClasses}
                  onChange={setSelectedClasses}
                  options={[
                    {
                      value: '5TON FRIO',
                      label: '5TON FRIO (Cava)',
                      count: fleet.filter((f) => f.clasificacion === '5TON FRIO').length,
                      dotColor: 'bg-sky-500',
                    },
                    {
                      value: '5TON SECO',
                      label: '5TON SECO',
                      count: fleet.filter((f) => f.clasificacion === '5TON SECO').length,
                      dotColor: 'bg-amber-500',
                    },
                    {
                      value: 'GASOLINA',
                      label: 'GASOLINA',
                      count: fleet.filter((f) => f.clasificacion === 'GASOLINA').length,
                      dotColor: 'bg-neutral-500',
                    },
                    {
                      value: 'OTRO',
                      label: 'OTRO',
                      count: fleet.filter((f) => f.clasificacion === 'OTRO').length,
                    },
                  ]}
                />

                <MultiSelectDropdown
                  label="Estado"
                  placeholder="Estado (Multi)"
                  selected={selectedStatuses}
                  onChange={setSelectedStatuses}
                  options={[
                    {
                      value: 'DISPONIBLE',
                      label: 'DISPONIBLE',
                      count: stats.dispCount,
                      dotColor: 'bg-emerald-500',
                    },
                    {
                      value: 'EN_RUTA',
                      label: 'EN_RUTA',
                      count: stats.enRutaCount,
                      dotColor: 'bg-blue-500',
                    },
                    {
                      value: 'REPARACION',
                      label: 'REPARACION',
                      count: fleet.filter((f) => f.estado === 'REPARACION').length,
                      dotColor: 'bg-amber-500',
                    },
                    {
                      value: 'DANADO',
                      label: 'DANADO',
                      count: fleet.filter((f) => f.estado === 'DANADO').length,
                      dotColor: 'bg-red-500',
                    },
                  ]}
                />
              </div>

              {canManageFleet && (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={async () => {
                      if (!window.confirm('¿Marcar todas las unidades de flota como DISPONIBLE?'))
                        return;
                      try {
                        await onMarkAllAvailable();
                        onNotify('Toda la flota fue marcada como DISPONIBLE.');
                      } catch (err) {
                        onNotify(err instanceof Error ? err.message : 'Error', 'error');
                      }
                    }}
                    className="px-3 py-2 rounded-xl border border-neutral-300 hover:border-[#0D0F12] text-xs font-bold text-neutral-700 flex items-center gap-1.5 cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    Liberar Flota
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setIsEditingExisting(false);
                      setModalTruck({ ...EMPTY_TRUCK });
                    }}
                    className="px-3.5 py-2 rounded-xl bg-[#C00A14] hover:bg-[#9B070F] text-white text-xs font-bold flex items-center gap-1.5 shadow-sm cursor-pointer"
                  >
                    <Plus className="w-4 h-4" />
                    Nueva Unidad
                  </button>
                </div>
              )}
            </div>

            <ActiveFilterChips
              chips={truckFilterChips}
              onClearAll={() => {
                setSearch('');
                setSelectedClasses([]);
                setSelectedStatuses([]);
              }}
            />
          </div>

          {/* Trucks Table */}
          <div className="bg-white rounded-2xl border border-neutral-200 shadow-sm overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-xs sm:text-sm text-left">
                <thead className="bg-[#0D0F12] text-white text-[11px] uppercase tracking-wider">
                  <tr>
                    <th className="px-3 py-3">Placa</th>
                    <th className="px-3 py-3">Vehículo</th>
                    <th className="px-3 py-3">Carrocería</th>
                    <th className="px-3 py-3">Clasificación</th>
                    <th className="px-3 py-3 text-right">Capacidad</th>
                    <th className="px-3 py-3">Chofer Habitual</th>
                    <th className="px-3 py-3">Estado</th>
                    {canManageFleet && <th className="px-3 py-3 text-right">Acciones</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-200">
                  {filtered.map((t) => (
                    <tr key={t.placa} className="hover:bg-neutral-50 transition">
                      <td className="px-3 py-2.5 font-extrabold text-[#0D0F12] whitespace-nowrap">
                        <span className="inline-flex items-center gap-1.5">
                          <Truck className="w-3.5 h-3.5 text-[#C00A14]" />
                          {t.placa}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 font-medium text-neutral-800">{t.vehiculo}</td>
                      <td className="px-3 py-2.5 text-neutral-600">{t.carroceria}</td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <span
                          className={`inline-flex px-2 py-0.5 rounded-full text-[11px] font-bold ${
                            t.clasificacion === '5TON FRIO'
                              ? 'bg-sky-50 text-sky-800 border border-sky-200'
                              : 'bg-neutral-100 text-neutral-700 border border-neutral-200'
                          }`}
                        >
                          {t.clasificacion}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 text-right font-bold text-[#0D0F12] whitespace-nowrap">
                        {t.capacidad_kg.toLocaleString()} kg
                      </td>
                      <td className="px-3 py-2.5 text-neutral-700">{t.chofer || 'Sin asignar'}</td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        {canManageFleet ? (
                          <select
                            value={t.estado}
                            disabled={busyPlaca === t.placa}
                            onChange={(e) =>
                              void handleQuickStatusChange(t, e.target.value as FleetStatus)
                            }
                            className={`px-2 py-1 rounded-lg border text-xs font-bold cursor-pointer ${
                              STATUS_BADGE[t.estado]
                            }`}
                          >
                            <option value="DISPONIBLE">DISPONIBLE</option>
                            <option value="EN_RUTA">EN_RUTA</option>
                            <option value="REPARACION">REPARACION</option>
                            <option value="DANADO">DANADO</option>
                          </select>
                        ) : (
                          <span
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-xs font-bold ${
                              STATUS_BADGE[t.estado]
                            }`}
                          >
                            {t.estado === 'DISPONIBLE' ? (
                              <CheckCircle2 className="w-3 h-3" />
                            ) : (
                              <Wrench className="w-3 h-3" />
                            )}
                            {t.estado}
                          </span>
                        )}
                      </td>
                      {canManageFleet && (
                        <td className="px-3 py-2.5 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => {
                              setIsEditingExisting(true);
                              setModalTruck({
                                placa: t.placa,
                                vehiculo: t.vehiculo,
                                carroceria: t.carroceria,
                                clase: t.clase,
                                clasificacion: t.clasificacion,
                                capacidad_kg: t.capacidad_kg,
                                capacidad_ton: t.capacidad_ton,
                                chofer: t.chofer,
                                estado: t.estado,
                              });
                            }}
                            className="p-1.5 rounded-lg text-neutral-600 hover:text-[#0D0F12] hover:bg-neutral-100 cursor-pointer"
                            title="Editar camión"
                          >
                            <Edit3 className="w-4 h-4" />
                          </button>
                          {isMaster && (
                            <button
                              type="button"
                              onClick={() => void handleDelete(t.placa)}
                              className="p-1.5 rounded-lg text-neutral-500 hover:text-[#C00A14] hover:bg-red-50 ml-1 cursor-pointer"
                              title="Eliminar camión"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          )}
                        </td>
                      )}
                    </tr>
                  ))}
                  {filtered.length === 0 && (
                    <tr>
                      <td colSpan={8} className="px-4 py-10 text-center text-neutral-500">
                        No se encontraron camiones con los filtros actuales.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {/* =================================================================== */}
      {/* SUB-TAB 2: PLANTILLA FIJA DE CHOFERES CODIZULCA                     */}
      {/* =================================================================== */}
      {subTab === 'DRIVERS' && (
        <>
          {!driversTableReady && (
            <div className="rounded-2xl bg-amber-50 border-2 border-amber-300 p-4 flex items-start gap-3 text-xs text-amber-950">
              <AlertCircle className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <div className="font-extrabold text-sm">
                  Pendiente ejecutar Migración 004 en Supabase SQL Editor
                </div>
                <p>
                  Mostrando temporalmente los <b>{drivers.length}</b> choferes extraídos de la
                  flota. Ejecuta el archivo{' '}
                  <code className="px-1.5 py-0.5 rounded bg-amber-100 font-bold">
                    supabase/migrations/004_enr_choferes_y_aceptacion.sql
                  </code>{' '}
                  en el SQL Editor de <b>Incidencias Codizulca</b> para guardar la{' '}
                  <b>plantilla fija de choferes</b> y activar el botón de aceptación en la App
                  Choferes.
                </p>
              </div>
            </div>
          )}

          {/* Dynamic Driver Roster KPI Cards */}
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
            <div className="bg-[#0D0F12] text-white rounded-2xl p-4 col-span-2 lg:col-span-1">
              <div className="flex items-center justify-between gap-2">
                <div className="text-[11px] font-bold uppercase text-neutral-400">
                  Plantilla Fija
                </div>
                <span className="text-[10px] font-extrabold text-[#E53935]">
                  {driverStats.pctAvailable}%
                </span>
              </div>
              <div className="text-2xl font-extrabold text-white mt-1">
                {driverStats.disp}{' '}
                <span className="text-sm font-bold text-neutral-400">
                  / {driverStats.total}
                </span>
              </div>
              <div className="w-full h-1.5 rounded-full bg-white/15 overflow-hidden mt-2">
                <div
                  className="h-full bg-[#C00A14] rounded-full transition-all duration-300"
                  style={{ width: `${driverStats.pctAvailable}%` }}
                />
              </div>
              <div className="text-[10px] text-neutral-400 mt-1.5">
                {driverStats.enUsoOFuera === 0
                  ? 'Todos disponibles'
                  : `${driverStats.enUsoOFuera} en ruta / fuera`}
              </div>
            </div>

            <div className="bg-white rounded-2xl border border-emerald-200 p-4">
              <div className="text-[11px] font-bold uppercase text-emerald-700">Disponibles</div>
              <div className="text-2xl font-extrabold text-emerald-700 mt-1">
                {driverStats.disp}
              </div>
              <div className="text-xs text-emerald-700/80">Listos para asignar</div>
            </div>

            <div className="bg-white rounded-2xl border border-blue-200 p-4">
              <div className="text-[11px] font-bold uppercase text-blue-700">En Ruta</div>
              <div className="text-2xl font-extrabold text-blue-700 mt-1">
                {driverStats.enRuta}
              </div>
              <div className="text-xs text-neutral-500">Sincronizado con despachos</div>
            </div>

            <div className="bg-white rounded-2xl border border-amber-200 p-4">
              <div className="text-[11px] font-bold uppercase text-amber-700">
                Permiso / Inactivos
              </div>
              <div className="text-2xl font-extrabold text-amber-700 mt-1">
                {driverStats.permiso}
              </div>
              <div className="text-xs text-neutral-500">Fuera de rotación</div>
            </div>

            <div className="bg-white rounded-2xl border border-neutral-200 p-4">
              <div className="text-[11px] font-bold uppercase text-neutral-500">
                Accesos App ON
              </div>
              <div className="text-2xl font-extrabold text-[#0D0F12] mt-1">
                {driverStats.appActivos}{' '}
                <span className="text-sm font-bold text-neutral-400">
                  / {driverStats.total}
                </span>
              </div>
              <div className="text-xs text-neutral-500">
                {driverStats.total - driverStats.appActivos === 0
                  ? 'Todos con acceso móvil'
                  : `${driverStats.total - driverStats.appActivos} acceso${
                      driverStats.total - driverStats.appActivos === 1 ? '' : 's'
                    } apagado${driverStats.total - driverStats.appActivos === 1 ? '' : 's'}`}
              </div>
            </div>
          </div>

          {/* Instant Access Confirmation Banner right after adding a driver */}
          {lastCreatedDriver && (
            <div className="rounded-2xl bg-emerald-50 border-2 border-emerald-300 px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs text-emerald-950 shadow-xs">
              <div className="flex items-start gap-2.5">
                <CheckCircle2 className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5" />
                <div>
                  <div className="font-extrabold text-sm text-emerald-950">
                    {lastCreatedDriver.codigo} · {lastCreatedDriver.nombre} guardado en Supabase con{' '}
                    {lastCreatedDriver.activo ? 'acceso inmediato a la App' : 'estado INACTIVO'}
                  </div>
                  <div className="text-[11px] text-emerald-900 mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span>
                      Usuario App:{' '}
                      <code className="px-1.5 py-0.5 rounded bg-white border border-emerald-300 font-extrabold text-[#0D0F12]">
                        {lastCreatedDriver.usuario}
                      </code>
                    </span>
                    <span>·</span>
                    <span>
                      Clave:{' '}
                      <b>
                        {lastCreatedDriver.hasIndividualPassword
                          ? 'Individual configurada'
                          : 'Contraseña general activa'}
                      </b>
                    </span>
                    <span>·</span>
                    <span>Sin permisos ni pasos adicionales.</span>
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard?.writeText(lastCreatedDriver.usuario);
                    onNotify(`Usuario "${lastCreatedDriver.usuario}" copiado al portapapeles.`);
                  }}
                  className="px-3 py-1.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Copy className="w-3.5 h-3.5" />
                  Copiar usuario
                </button>
                <button
                  type="button"
                  onClick={() => setLastCreatedDriver(null)}
                  className="p-1.5 rounded-lg text-emerald-800 hover:bg-emerald-100 cursor-pointer"
                  title="Cerrar aviso"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}

          {/* Driver Portal Access & General Password Banner */}
          <div className="bg-white rounded-2xl border border-neutral-200 p-3.5 flex flex-wrap items-center justify-between gap-3 shadow-xs">
            <div className="flex items-center gap-2.5 text-xs">
              <div className="w-9 h-9 rounded-xl bg-[#0D0F12] text-white flex items-center justify-center shrink-0">
                <KeyRound className="w-4 h-4 text-[#E53935]" />
              </div>
              <div>
                <div className="font-extrabold text-[#0D0F12]">
                  Acceso Privado al Portal de Choferes (Inicio de Sesión por Conductor)
                </div>
                <div className="text-[11px] text-neutral-600">
                  Cada chofer entra con su usuario (<b>nombre + número</b>, ej.{' '}
                  <code>adolfo01</code>, <code>alejandro02</code>) y la{' '}
                  <b>contraseña general protegida en Supabase</b>; al ingresar solo ve su ruta
                  asignada del día.
                </div>
              </div>
            </div>
            {(userRole === 'MASTER' || userRole === 'SUPERVISOR_FLOTA') && (
              <button
                type="button"
                disabled={!driversTableReady}
                onClick={() => {
                  setGeneralPwdInput('');
                  setShowGeneralPwdModal(true);
                }}
                className="px-3.5 py-2 rounded-xl bg-[#0D0F12] hover:bg-neutral-800 disabled:opacity-50 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer shrink-0"
              >
                <KeyRound className="w-3.5 h-3.5 text-[#E53935]" />
                Cambiar Contraseña General
              </button>
            )}
          </div>

          {/* Smart Search + Multi-Select + 70-Driver Import Controls */}
          <div className="bg-white rounded-2xl border border-neutral-200 p-4 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[260px]">
                <div className="relative flex-1 min-w-[220px] max-w-sm">
                  <Search className="w-4 h-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={driverSearch}
                    onChange={(e) => setDriverSearch(e.target.value)}
                    placeholder="Buscar chofer, CHF-001, cédula, teléfono o placa..."
                    className="w-full pl-9 pr-8 py-2 rounded-xl border border-neutral-300 text-xs sm:text-sm focus:outline-none focus:border-[#C00A14]"
                  />
                  {driverSearch && (
                    <button
                      type="button"
                      onClick={() => setDriverSearch('')}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-neutral-400 hover:text-neutral-700 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                <MultiSelectDropdown
                  label="Estado"
                  placeholder="Estado Chofer (Multi)"
                  selected={selectedDriverStatuses}
                  onChange={setSelectedDriverStatuses}
                  options={[
                    {
                      value: 'DISPONIBLE',
                      label: 'DISPONIBLE',
                      count: driverStats.disp,
                      dotColor: 'bg-emerald-500',
                    },
                    {
                      value: 'EN_RUTA',
                      label: 'EN_RUTA',
                      count: driverStats.enRuta,
                      dotColor: 'bg-blue-500',
                    },
                    {
                      value: 'PERMISO',
                      label: 'PERMISO',
                      count: drivers.filter((d) => d.estado === 'PERMISO').length,
                      dotColor: 'bg-amber-500',
                    },
                    {
                      value: 'INACTIVO',
                      label: 'INACTIVO',
                      count: drivers.filter((d) => d.estado === 'INACTIVO').length,
                      dotColor: 'bg-neutral-400',
                    },
                  ]}
                />

                <MultiSelectDropdown
                  label="Licencia"
                  placeholder="Licencia (Multi)"
                  selected={selectedDriverLicenses}
                  onChange={setSelectedDriverLicenses}
                  options={licenseOptions}
                />
              </div>

              {canManageDrivers && (
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    ref={driverImportRef}
                    type="file"
                    accept=".xlsx,.xls,.csv"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) void handleImportDriversFile(f);
                    }}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={handleDownloadDriversTemplate}
                    className="px-3 py-2 rounded-xl border border-neutral-300 hover:border-[#0D0F12] text-xs font-bold text-neutral-700 flex items-center gap-1.5 cursor-pointer"
                    title="Descargar hoja Excel con la plantilla actual de choferes"
                  >
                    <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-700" />
                    Plantilla Excel
                  </button>
                  <button
                    type="button"
                    disabled={importingDrivers || !driversTableReady}
                    onClick={() => driverImportRef.current?.click()}
                    className="px-3 py-2 rounded-xl bg-[#0D0F12] hover:bg-neutral-800 disabled:opacity-50 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                  >
                    <UploadCloud className="w-3.5 h-3.5 text-[#E53935]" />
                    {importingDrivers ? 'Importando...' : 'Importar Excel/CSV'}
                  </button>
                  {driverStats.enRuta > 0 && (
                    <button
                      type="button"
                      onClick={async () => {
                        if (!window.confirm('¿Liberar todos los choferes EN_RUTA a DISPONIBLE?'))
                          return;
                        try {
                          await onMarkAllDriversAvailable();
                          onNotify('Todos los choferes EN_RUTA fueron liberados a DISPONIBLE.');
                        } catch (err) {
                          onNotify(err instanceof Error ? err.message : 'Error', 'error');
                        }
                      }}
                      className="px-3 py-2 rounded-xl border border-neutral-300 hover:border-[#0D0F12] text-xs font-bold text-neutral-700 flex items-center gap-1.5 cursor-pointer"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      Liberar
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={!driversTableReady}
                    onClick={() => {
                      const nextCode = suggestNextDriverCode();
                      setModalDriver({
                        codigo: nextCode,
                        nombre: '',
                        usuario: '',
                        cedula: '',
                        telefono: '',
                        licencia: '5TO GRADO',
                        placa_habitual: null,
                        estado: 'DISPONIBLE',
                        activo: true,
                        notas: '',
                        individualPassword: '',
                      });
                    }}
                    className="px-3.5 py-2 rounded-xl bg-[#C00A14] hover:bg-[#9B070F] disabled:opacity-50 text-white text-xs font-bold flex items-center gap-1.5 shadow-sm cursor-pointer"
                  >
                    <Plus className="w-4 h-4" />
                    Nuevo Chofer
                  </button>
                </div>
              )}
            </div>

            <ActiveFilterChips
              chips={driverFilterChips}
              onClearAll={() => {
                setDriverSearch('');
                setSelectedDriverStatuses([]);
                setSelectedDriverLicenses([]);
              }}
            />
          </div>

          {/* 70-Driver Roster Table */}
          <div className="bg-white rounded-2xl border border-neutral-200 shadow-sm overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-xs sm:text-sm text-left">
                <thead className="bg-[#0D0F12] text-white text-[11px] uppercase tracking-wider">
                  <tr>
                    <th className="px-3 py-3">Código</th>
                    <th className="px-3 py-3">Chofer</th>
                    <th className="px-3 py-3">Usuario App</th>
                    <th className="px-3 py-3">Cédula</th>
                    <th className="px-3 py-3">Teléfono</th>
                    <th className="px-3 py-3">Licencia</th>
                    <th className="px-3 py-3">Unidad Habitual</th>
                    <th className="px-3 py-3">Estado</th>
                    {canManageDrivers && <th className="px-3 py-3 text-right">Acciones</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-200">
                  {filteredDrivers.map((d) => {
                    const loginUser = d.usuario || buildDriverUsername(d.nombre, d.codigo);
                    return (
                      <tr key={`${d.id}-${d.codigo}`} className="hover:bg-neutral-50 transition">
                        <td className="px-3 py-2.5 font-mono font-extrabold text-[#C00A14] whitespace-nowrap">
                          {d.codigo}
                        </td>
                        <td className="px-3 py-2.5">
                          <div className="font-extrabold text-[#0D0F12]">{d.nombre}</div>
                          {d.notas && (
                            <div className="text-[11px] text-neutral-500 truncate max-w-[220px]">
                              {d.notas}
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-2.5 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={async () => {
                              await navigator.clipboard.writeText(loginUser);
                              onNotify(`Usuario "${loginUser}" copiado para ${d.nombre}.`);
                            }}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-neutral-100 hover:bg-red-50 border border-neutral-200 hover:border-[#C00A14]/40 font-mono text-xs font-extrabold text-[#0D0F12] cursor-pointer"
                            title="Copiar usuario de acceso App Choferes"
                          >
                            {loginUser}
                            <Copy className="w-3 h-3 text-neutral-400" />
                          </button>
                        </td>
                        <td className="px-3 py-2.5 text-neutral-700 whitespace-nowrap">
                          {d.cedula ? (
                            <span className="inline-flex items-center gap-1">
                              <IdCard className="w-3.5 h-3.5 text-neutral-400" />
                              {d.cedula}
                            </span>
                          ) : (
                            <span className="text-neutral-400">—</span>
                          )}
                        </td>
                        <td className="px-3 py-2.5 text-neutral-700 whitespace-nowrap">
                          {d.telefono ? (
                            <span className="inline-flex items-center gap-1">
                              <Phone className="w-3.5 h-3.5 text-neutral-400" />
                              {d.telefono}
                            </span>
                          ) : (
                            <span className="text-neutral-400">—</span>
                          )}
                        </td>
                        <td className="px-3 py-2.5 whitespace-nowrap">
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-neutral-100 border border-neutral-200 text-[11px] font-bold text-neutral-700">
                            <ShieldCheck className="w-3 h-3 text-[#C00A14]" />
                            {d.licencia || '5TO GRADO'}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 font-bold text-[#0D0F12] whitespace-nowrap">
                          {d.placa_habitual || (
                            <span className="text-neutral-400 font-normal">Rotativo</span>
                          )}
                        </td>
                        <td className="px-3 py-2.5 whitespace-nowrap">
                          {canManageDrivers && driversTableReady ? (
                            <select
                              value={d.estado}
                              disabled={busyDriverId === d.id}
                              onChange={(e) =>
                                void handleQuickDriverStatus(d, e.target.value as DriverStatus)
                              }
                              className={`px-2 py-1 rounded-lg border text-xs font-bold cursor-pointer ${
                                DRIVER_STATUS_BADGE[d.estado]
                              }`}
                            >
                              <option value="DISPONIBLE">DISPONIBLE</option>
                              <option value="EN_RUTA">EN_RUTA</option>
                              <option value="PERMISO">PERMISO</option>
                              <option value="INACTIVO">INACTIVO</option>
                            </select>
                          ) : (
                            <span
                              className={`inline-flex px-2 py-0.5 rounded-full border text-xs font-bold ${
                                DRIVER_STATUS_BADGE[d.estado]
                              }`}
                            >
                              {d.estado}
                            </span>
                          )}
                        </td>
                        {canManageDrivers && (
                          <td className="px-3 py-2.5 text-right whitespace-nowrap">
                            <div className="inline-flex items-center justify-end gap-1.5">
                              {(() => {
                                const isOn = d.activo !== false && d.estado !== 'INACTIVO';
                                return (
                                  <button
                                    type="button"
                                    disabled={!driversTableReady || busyDriverId === d.id}
                                    onClick={() => void handleToggleDriverAccess(d)}
                                    className={`inline-flex items-center gap-1 px-2 py-1 rounded-full border text-[10px] font-extrabold transition cursor-pointer disabled:opacity-40 ${
                                      isOn
                                        ? 'bg-emerald-50 border-emerald-300 text-emerald-800 hover:bg-red-50 hover:border-red-300 hover:text-[#C00A14]'
                                        : 'bg-neutral-100 border-neutral-300 text-neutral-600 hover:bg-emerald-50 hover:border-emerald-300 hover:text-emerald-800'
                                    }`}
                                    title={
                                      isOn
                                        ? 'Apagar acceso: el chofer perderá acceso inmediato a la App'
                                        : 'Encender acceso: restaurar ingreso del chofer a la App'
                                    }
                                  >
                                    <Power className="w-3 h-3" />
                                    {isOn ? 'ON' : 'OFF'}
                                  </button>
                                );
                              })()}
                              <button
                                type="button"
                                disabled={!driversTableReady}
                                onClick={() =>
                                  setModalDriver({
                                    id: d.id > 0 ? d.id : undefined,
                                    codigo: d.codigo,
                                    nombre: d.nombre,
                                    usuario: loginUser,
                                    cedula: d.cedula,
                                    telefono: d.telefono,
                                    licencia: d.licencia,
                                    placa_habitual: d.placa_habitual,
                                    estado: d.estado,
                                    activo: d.activo,
                                    notas: d.notas,
                                    individualPassword: '',
                                  })
                                }
                                className="p-1.5 rounded-lg text-neutral-600 hover:text-[#0D0F12] hover:bg-neutral-100 disabled:opacity-40 cursor-pointer"
                                title="Editar chofer"
                              >
                                <Edit3 className="w-4 h-4" />
                              </button>
                              {isMaster && driversTableReady && d.id > 0 && (
                                <button
                                  type="button"
                                  onClick={async () => {
                                    if (
                                      !window.confirm(
                                        `¿Eliminar al chofer ${d.nombre} de la plantilla?`
                                      )
                                    )
                                      return;
                                    setBusyDriverId(d.id);
                                    try {
                                      await onDeleteDriver(d.id);
                                      onNotify(`Chofer ${d.nombre} eliminado.`);
                                    } catch (err) {
                                      onNotify(
                                        err instanceof Error ? err.message : 'Error al eliminar',
                                        'error'
                                      );
                                    } finally {
                                      setBusyDriverId(null);
                                    }
                                  }}
                                  className="p-1.5 rounded-lg text-neutral-500 hover:text-[#C00A14] hover:bg-red-50 cursor-pointer"
                                  title="Eliminar chofer (Master)"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              )}
                            </div>
                          </td>
                        )}
                      </tr>
                    );
                  })}
                  {filteredDrivers.length === 0 && (
                    <tr>
                      <td colSpan={9} className="px-4 py-10 text-center text-neutral-500">
                        No se encontraron choferes con los filtros aplicados.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {/* Add/Edit Truck Modal */}
      {modalTruck && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl w-full max-w-lg shadow-2xl overflow-hidden">
            <div className="px-5 py-4 bg-[#0D0F12] text-white flex items-center justify-between">
              <h3 className="font-bold text-base">
                {isEditingExisting ? `Editar Unidad ${modalTruck.placa}` : 'Registrar Nueva Unidad'}
              </h3>
              <button
                type="button"
                onClick={() => setModalTruck(null)}
                className="text-neutral-400 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleSaveModal} className="p-5 space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-neutral-600 mb-1">Placa *</label>
                  <input
                    type="text"
                    required
                    disabled={isEditingExisting}
                    value={modalTruck.placa}
                    onChange={(e) =>
                      setModalTruck({ ...modalTruck, placa: e.target.value.toUpperCase() })
                    }
                    placeholder="A12BC3D"
                    className="w-full px-3 py-2 rounded-xl border border-neutral-300 text-sm disabled:bg-neutral-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-neutral-600 mb-1">Vehículo</label>
                  <input
                    type="text"
                    required
                    value={modalTruck.vehiculo}
                    onChange={(e) => setModalTruck({ ...modalTruck, vehiculo: e.target.value })}
                    placeholder="NPR / NKR / CARGO 815"
                    className="w-full px-3 py-2 rounded-xl border border-neutral-300 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-neutral-600 mb-1">
                    Carrocería
                  </label>
                  <select
                    value={modalTruck.carroceria}
                    onChange={(e) =>
                      setModalTruck({
                        ...modalTruck,
                        carroceria: e.target.value as EnrCamion['carroceria'],
                      })
                    }
                    className="w-full px-3 py-2 rounded-xl border border-neutral-300 text-sm bg-white"
                  >
                    <option value="CAVA">CAVA</option>
                    <option value="FURGON">FURGON</option>
                    <option value="PANEL">PANEL</option>
                    <option value="OTRO">OTRO</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-bold text-neutral-600 mb-1">
                    Clasificación
                  </label>
                  <select
                    value={modalTruck.clasificacion}
                    onChange={(e) =>
                      setModalTruck({
                        ...modalTruck,
                        clasificacion: e.target.value as EnrCamion['clasificacion'],
                      })
                    }
                    className="w-full px-3 py-2 rounded-xl border border-neutral-300 text-sm bg-white"
                  >
                    <option value="5TON FRIO">5TON FRIO</option>
                    <option value="5TON SECO">5TON SECO</option>
                    <option value="GASOLINA">GASOLINA</option>
                    <option value="OTRO">OTRO</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-bold text-neutral-600 mb-1">
                    Capacidad (Kg) *
                  </label>
                  <input
                    type="number"
                    min={100}
                    max={30000}
                    required
                    value={modalTruck.capacidad_kg}
                    onChange={(e) =>
                      setModalTruck({ ...modalTruck, capacidad_kg: Number(e.target.value) })
                    }
                    className="w-full px-3 py-2 rounded-xl border border-neutral-300 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-neutral-600 mb-1">Estado</label>
                  <select
                    value={modalTruck.estado}
                    onChange={(e) =>
                      setModalTruck({
                        ...modalTruck,
                        estado: e.target.value as FleetStatus,
                      })
                    }
                    className="w-full px-3 py-2 rounded-xl border border-neutral-300 text-sm bg-white"
                  >
                    <option value="DISPONIBLE">DISPONIBLE</option>
                    <option value="EN_RUTA">EN_RUTA</option>
                    <option value="REPARACION">REPARACION</option>
                    <option value="DANADO">DANADO</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-neutral-600 mb-1">
                  Chofer Habitual
                </label>
                <input
                  type="text"
                  list="fleet-drivers-datalist"
                  value={modalTruck.chofer}
                  onChange={(e) => setModalTruck({ ...modalTruck, chofer: e.target.value })}
                  placeholder="Nombre del chofer habitual"
                  className="w-full px-3 py-2 rounded-xl border border-neutral-300 text-sm"
                />
                <datalist id="fleet-drivers-datalist">
                  {drivers.map((d) => (
                    <option key={d.codigo} value={d.nombre} />
                  ))}
                </datalist>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setModalTruck(null)}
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

      {/* Add/Edit Driver Modal (70-Driver Fixed Roster) */}
      {modalDriver && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl w-full max-w-lg shadow-2xl overflow-hidden">
            <div className="px-5 py-4 bg-[#0D0F12] text-white flex items-center justify-between">
              <h3 className="font-bold text-base">
                {modalDriver.id
                  ? `Editar Chofer ${modalDriver.codigo}`
                  : 'Registrar Chofer en Plantilla'}
              </h3>
              <button
                type="button"
                onClick={() => setModalDriver(null)}
                className="text-neutral-400 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleSaveDriverModal} className="p-5 space-y-3.5">
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-bold text-neutral-600 mb-1">Código *</label>
                  <input
                    type="text"
                    required
                    value={modalDriver.codigo}
                    onChange={(e) =>
                      setModalDriver({ ...modalDriver, codigo: e.target.value.toUpperCase() })
                    }
                    placeholder="CHF-001"
                    className="w-full px-3 py-2 rounded-xl border border-neutral-300 text-sm font-mono font-bold"
                  />
                </div>
                <div className="col-span-2">
                  <label className="block text-xs font-bold text-neutral-600 mb-1">
                    Nombre Completo *
                  </label>
                  <input
                    type="text"
                    required
                    value={modalDriver.nombre}
                    onChange={(e) =>
                      setModalDriver({ ...modalDriver, nombre: e.target.value.toUpperCase() })
                    }
                    placeholder="EJ. CARLOS ENRIQUE PEREZ"
                    className="w-full px-3 py-2 rounded-xl border border-neutral-300 text-sm font-bold"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-neutral-600 mb-1">
                    Usuario App (ej. adolfo01)
                  </label>
                  <input
                    type="text"
                    value={modalDriver.usuario || ''}
                    onChange={(e) =>
                      setModalDriver({ ...modalDriver, usuario: e.target.value.toLowerCase() })
                    }
                    placeholder={buildDriverUsername(
                      modalDriver.nombre || 'nombre',
                      modalDriver.codigo || 'CHF-001'
                    )}
                    className="w-full px-3 py-2 rounded-xl border border-neutral-300 text-sm font-mono font-bold"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-neutral-600 mb-1">
                    Clave individual (opcional)
                  </label>
                  <input
                    type="password"
                    value={modalDriver.individualPassword || ''}
                    disabled={Boolean(modalDriver.resetToGeneralPassword)}
                    onChange={(e) =>
                      setModalDriver({
                        ...modalDriver,
                        individualPassword: e.target.value,
                        resetToGeneralPassword: false,
                      })
                    }
                    placeholder={
                      modalDriver.id
                        ? 'Vacío = mantener clave actual'
                        : 'Vacío = usa clave general'
                    }
                    className="w-full px-3 py-2 rounded-xl border border-neutral-300 text-sm disabled:bg-neutral-100"
                  />
                  {modalDriver.id && (
                    <label className="mt-1 inline-flex items-center gap-1.5 text-[11px] text-neutral-600 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={Boolean(modalDriver.resetToGeneralPassword)}
                        onChange={(e) =>
                          setModalDriver({
                            ...modalDriver,
                            resetToGeneralPassword: e.target.checked,
                            individualPassword: e.target.checked
                              ? ''
                              : modalDriver.individualPassword,
                          })
                        }
                        className="rounded border-neutral-300 accent-[#C00A14]"
                      />
                      Restablecer a contraseña general
                    </label>
                  )}
                </div>
              </div>

              {!modalDriver.id && (
                <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-3 py-2.5 flex items-start gap-2 text-[11px] text-emerald-950">
                  <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
                  <div>
                    <span className="font-extrabold">
                      Sincronización y acceso inmediato a la App Choferes:
                    </span>{' '}
                    al guardar se registra directo en Supabase y queda habilitado al instante con el
                    usuario{' '}
                    <code className="px-1 py-0.5 rounded bg-white border border-emerald-200 font-bold text-[#0D0F12]">
                      {(modalDriver.usuario || '').trim() ||
                        buildDriverUsername(
                          modalDriver.nombre || 'nombre',
                          modalDriver.codigo || 'CHF-001',
                          drivers.length + 1
                        )}
                    </code>{' '}
                    y{' '}
                    <b>
                      {(modalDriver.individualPassword || '').trim()
                        ? 'su clave individual'
                        : 'la contraseña general activa'}
                    </b>
                    , sin permisos ni pasos adicionales.
                  </div>
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-neutral-600 mb-1">Cédula</label>
                  <input
                    type="text"
                    value={modalDriver.cedula}
                    onChange={(e) => setModalDriver({ ...modalDriver, cedula: e.target.value })}
                    placeholder="V-18.450.123"
                    className="w-full px-3 py-2 rounded-xl border border-neutral-300 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-neutral-600 mb-1">
                    Teléfono / WhatsApp
                  </label>
                  <input
                    type="text"
                    value={modalDriver.telefono}
                    onChange={(e) => setModalDriver({ ...modalDriver, telefono: e.target.value })}
                    placeholder="0414-1234567"
                    className="w-full px-3 py-2 rounded-xl border border-neutral-300 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-neutral-600 mb-1">Licencia</label>
                  <select
                    value={modalDriver.licencia}
                    onChange={(e) => setModalDriver({ ...modalDriver, licencia: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl border border-neutral-300 text-sm bg-white"
                  >
                    <option value="5TO GRADO">5TO GRADO</option>
                    <option value="4TO GRADO">4TO GRADO</option>
                    <option value="3ER GRADO">3ER GRADO</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-bold text-neutral-600 mb-1">Estado</label>
                  <select
                    value={modalDriver.estado}
                    onChange={(e) =>
                      setModalDriver({
                        ...modalDriver,
                        estado: e.target.value as DriverStatus,
                        activo: e.target.value !== 'INACTIVO',
                      })
                    }
                    className="w-full px-3 py-2 rounded-xl border border-neutral-300 text-sm bg-white"
                  >
                    <option value="DISPONIBLE">DISPONIBLE</option>
                    <option value="EN_RUTA">EN_RUTA</option>
                    <option value="PERMISO">PERMISO</option>
                    <option value="INACTIVO">INACTIVO</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-neutral-600 mb-1">
                  Unidad Habitual (opcional — en el Simulador puede asignarse a cualquiera)
                </label>
                <select
                  value={modalDriver.placa_habitual || ''}
                  onChange={(e) =>
                    setModalDriver({
                      ...modalDriver,
                      placa_habitual: e.target.value || null,
                    })
                  }
                  className="w-full px-3 py-2 rounded-xl border border-neutral-300 text-sm bg-white"
                >
                  <option value="">-- Rotativo (sin unidad fija) --</option>
                  {fleet.map((t) => (
                    <option key={t.placa} value={t.placa}>
                      {t.placa} · {t.vehiculo} ({t.clasificacion})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-bold text-neutral-600 mb-1">Notas</label>
                <input
                  type="text"
                  value={modalDriver.notas}
                  onChange={(e) => setModalDriver({ ...modalDriver, notas: e.target.value })}
                  placeholder="Ej. Experiencia en rutas foráneas Costa Oriental / Sur del Lago"
                  className="w-full px-3 py-2 rounded-xl border border-neutral-300 text-sm"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setModalDriver(null)}
                  className="px-4 py-2 rounded-xl border border-neutral-300 text-sm font-semibold text-neutral-700 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={savingDriver}
                  className="px-5 py-2 rounded-xl bg-[#C00A14] hover:bg-[#9B070F] text-white text-sm font-bold cursor-pointer disabled:opacity-60"
                >
                  {savingDriver ? 'Guardando...' : 'Guardar Chofer'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Change General Driver Password Modal */}
      {showGeneralPwdModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl w-full max-w-md shadow-2xl overflow-hidden">
            <div className="px-5 py-4 bg-[#0D0F12] text-white flex items-center justify-between">
              <h3 className="font-bold text-base flex items-center gap-2">
                <KeyRound className="w-4 h-4 text-[#E53935]" />
                Contraseña General — App Choferes
              </h3>
              <button
                type="button"
                onClick={() => setShowGeneralPwdModal(false)}
                className="text-neutral-400 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (generalPwdInput.trim().length < 4) {
                  onNotify('La contraseña debe tener al menos 4 caracteres.', 'error');
                  return;
                }
                setSavingGeneralPwd(true);
                try {
                  await onSetGeneralDriverPassword(generalPwdInput);
                  onNotify('Contraseña general de choferes actualizada y encriptada en Supabase.');
                  setShowGeneralPwdModal(false);
                  setGeneralPwdInput('');
                } catch (err) {
                  onNotify(
                    err instanceof Error ? err.message : 'Error actualizando contraseña.',
                    'error'
                  );
                } finally {
                  setSavingGeneralPwd(false);
                }
              }}
              className="p-5 space-y-4"
            >
              <p className="text-xs text-neutral-600 leading-relaxed">
                Aplica automáticamente a todos los choferes de la plantilla (que no tengan clave
                individual). Se almacena protegida con hash <b>bcrypt</b> en un esquema privado de
                Supabase.
              </p>
              <div>
                <label className="block text-xs font-bold text-neutral-600 mb-1">
                  Nueva Contraseña General *
                </label>
                <input
                  type="password"
                  required
                  minLength={4}
                  value={generalPwdInput}
                  onChange={(e) => setGeneralPwdInput(e.target.value)}
                  placeholder="Mínimo 4 caracteres"
                  className="w-full px-3 py-2 rounded-xl border border-neutral-300 text-sm focus:outline-none focus:border-[#C00A14]"
                />
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowGeneralPwdModal(false)}
                  className="px-4 py-2 rounded-xl border border-neutral-300 text-xs font-bold text-neutral-700 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={savingGeneralPwd}
                  className="px-5 py-2 rounded-xl bg-[#C00A14] hover:bg-[#9B070F] text-white text-xs font-extrabold cursor-pointer disabled:opacity-60"
                >
                  {savingGeneralPwd ? 'Guardando...' : 'Actualizar Contraseña'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
