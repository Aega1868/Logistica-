import React, { useState } from 'react';
import {
  Check,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  Power,
  RefreshCw,
  Shield,
  ShieldAlert,
  ShieldCheck,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import type { AppModuleId, EnrUsuario, UserRole } from '../types';
import {
  APP_MODULES,
  resolveAllowedModules,
  ROLE_HIERARCHY_META,
  saveUserModuleOverride,
} from '../lib/modulePermissions';

interface UsersTabProps {
  users: EnrUsuario[];
  onUpsertUser: (user: {
    id?: number;
    username: string;
    nombre: string;
    email: string;
    rol: UserRole;
    activo: boolean;
    auth_user_id?: string | null;
    modulos_permitidos?: AppModuleId[];
    provisionalPassword?: string;
  }) => Promise<void>;
  onSetProvisionalPassword: (userId: number, provisionalPassword: string) => Promise<void>;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}

function generateProvisionalPassword(): string {
  const digits = Math.floor(1000 + Math.random() * 9000);
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const c1 = chars[Math.floor(Math.random() * chars.length)];
  const c2 = chars[Math.floor(Math.random() * chars.length)];
  return `Codi-${c1}${c2}${digits}!`;
}

export const UsersTab: React.FC<UsersTabProps> = ({
  users,
  onUpsertUser,
  onSetProvisionalPassword,
  onNotify,
}) => {
  // Oculta la cuenta reservada de administración general para máxima privacidad
  const visibleUsers = users.filter((u) => u.username.trim().toLowerCase() !== 'admin');

  const [createTab, setCreateTab] = useState<'PERFIL' | 'CLAVE'>('PERFIL');
  const [form, setForm] = useState<{
    username: string;
    nombre: string;
    email: string;
    rol: UserRole;
    modulos: AppModuleId[];
    provisionalPassword: string;
  }>({
    username: '',
    nombre: '',
    email: '',
    rol: 'COORDINADOR_RUTAS',
    modulos: [...ROLE_HIERARCHY_META.COORDINADOR_RUTAS.defaultModules],
    provisionalPassword: '',
  });
  const [showFormPass, setShowFormPass] = useState(true);
  const [saving, setSaving] = useState(false);
  const [busyUserId, setBusyUserId] = useState<number | null>(null);
  const [, setLocalTick] = useState(0);

  // Banner con las últimas credenciales provisionales generadas para copiar rápido
  const [createdCredentials, setCreatedCredentials] = useState<{
    nombre: string;
    email: string;
    password: string;
  } | null>(null);

  // Modal para asignar / restablecer clave provisional a un usuario ya creado
  const [passwordModalUser, setPasswordModalUser] = useState<EnrUsuario | null>(null);
  const [modalPassword, setModalPassword] = useState('');
  const [showModalPass, setShowModalPass] = useState(true);
  const [savingModalPass, setSavingModalPass] = useState(false);

  const handleRoleChangeInForm = (nextRole: UserRole) => {
    setForm((prev) => ({
      ...prev,
      rol: nextRole,
      modulos: [...ROLE_HIERARCHY_META[nextRole].defaultModules],
    }));
  };

  const toggleFormModule = (modId: AppModuleId) => {
    setForm((prev) => {
      const exists = prev.modulos.includes(modId);
      if (exists && prev.modulos.length <= 1) {
        onNotify('Cada usuario debe tener al menos 1 módulo habilitado.', 'error');
        return prev;
      }
      return {
        ...prev,
        modulos: exists ? prev.modulos.filter((m) => m !== modId) : [...prev.modulos, modId],
      };
    });
  };

  const copyCredentials = async (nombre: string, email: string, password: string) => {
    const appOrigin =
      typeof window !== 'undefined' && window.location?.origin
        ? window.location.origin
        : 'https://enrutador-codizulca.onrender.com';
    const text =
      `Acceso Enrutador Codizulca\n` +
      `URL: ${appOrigin}\n` +
      `Usuario: ${nombre}\n` +
      `Correo: ${email}\n` +
      `Contraseña provisional: ${password}\n` +
      `(Al ingresar por primera vez podrás cambiarla si así prefieres.)`;
    try {
      await navigator.clipboard.writeText(text);
      onNotify('Credenciales copiadas al portapapeles.');
    } catch {
      onNotify('No se pudo copiar automáticamente; selecciona y copia los datos del recuadro.', 'error');
    }
  };

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.username.trim() || !form.email.trim() || !form.nombre.trim()) {
      setCreateTab('PERFIL');
      onNotify('Completa Nombre, Usuario y Correo Corporativo.', 'error');
      return;
    }
    const cleanPass = form.provisionalPassword.trim();
    if (cleanPass && cleanPass.length < 8) {
      setCreateTab('CLAVE');
      onNotify('La contraseña provisional debe tener al menos 8 caracteres.', 'error');
      return;
    }
    setSaving(true);
    try {
      saveUserModuleOverride(form.email, form.modulos);
      saveUserModuleOverride(form.username, form.modulos);
      await onUpsertUser({
        username: form.username,
        nombre: form.nombre,
        email: form.email,
        rol: form.rol,
        activo: true,
        modulos_permitidos: form.modulos,
        provisionalPassword: cleanPass || undefined,
      });

      if (cleanPass) {
        setCreatedCredentials({
          nombre: form.nombre.trim(),
          email: form.email.trim().toLowerCase(),
          password: cleanPass,
        });
        onNotify(
          `Usuario ${form.nombre.trim()} creado y habilitado en Auth con contraseña provisional.`
        );
      } else {
        onNotify(
          `Perfil de ${form.nombre.trim()} guardado (${form.modulos.length} módulos). Puedes asignarle su clave provisional en la tabla inferior.`
        );
      }

      setForm({
        username: '',
        nombre: '',
        email: '',
        rol: 'COORDINADOR_RUTAS',
        modulos: [...ROLE_HIERARCHY_META.COORDINADOR_RUTAS.defaultModules],
        provisionalPassword: '',
      });
      setCreateTab('PERFIL');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Error guardando usuario.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveModalPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!passwordModalUser) return;
    const cleanPass = modalPassword.trim();
    if (cleanPass.length < 8) {
      onNotify('La contraseña provisional debe tener al menos 8 caracteres.', 'error');
      return;
    }
    setSavingModalPass(true);
    try {
      await onSetProvisionalPassword(passwordModalUser.id, cleanPass);
      setCreatedCredentials({
        nombre: passwordModalUser.nombre,
        email: (passwordModalUser.email || '').trim().toLowerCase(),
        password: cleanPass,
      });
      onNotify(
        `Contraseña provisional asignada a ${passwordModalUser.nombre}. Ya puede iniciar sesión.`
      );
      setPasswordModalUser(null);
      setModalPassword('');
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Error asignando contraseña provisional.',
        'error'
      );
    } finally {
      setSavingModalPass(false);
    }
  };

  const handleToggleUserModule = async (u: EnrUsuario, modId: AppModuleId) => {
    const current = resolveAllowedModules(u);
    const exists = current.includes(modId);
    if (exists && current.length <= 1) {
      onNotify('Cada usuario debe conservar al menos 1 módulo habilitado.', 'error');
      return;
    }
    const nextModules = exists ? current.filter((m) => m !== modId) : [...current, modId];
    setBusyUserId(u.id);
    try {
      if (u.email) saveUserModuleOverride(u.email, nextModules);
      saveUserModuleOverride(u.username, nextModules);
      await onUpsertUser({
        id: u.id,
        username: u.username,
        nombre: u.nombre,
        email: u.email || '',
        rol: u.rol,
        activo: u.activo,
        modulos_permitidos: nextModules,
      });
      setLocalTick((t) => t + 1);
      const label = APP_MODULES.find((m) => m.id === modId)?.label || modId;
      onNotify(
        `${exists ? 'Acceso retirado' : 'Acceso habilitado'} al módulo ${label} para ${u.nombre}.`
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Error actualizando permisos.', 'error');
    } finally {
      setBusyUserId(null);
    }
  };

  const handleChangeUserRole = async (u: EnrUsuario, nextRole: UserRole) => {
    const nextDefaults = [...ROLE_HIERARCHY_META[nextRole].defaultModules];
    setBusyUserId(u.id);
    try {
      if (u.email) saveUserModuleOverride(u.email, nextDefaults);
      saveUserModuleOverride(u.username, nextDefaults);
      await onUpsertUser({
        id: u.id,
        username: u.username,
        nombre: u.nombre,
        email: u.email || '',
        rol: nextRole,
        activo: u.activo,
        modulos_permitidos: nextDefaults,
      });
      setLocalTick((t) => t + 1);
      onNotify(
        `Perfil de ${u.nombre} actualizado a ${ROLE_HIERARCHY_META[nextRole].label} (${nextDefaults.length} módulos).`
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Error actualizando perfil.', 'error');
    } finally {
      setBusyUserId(null);
    }
  };

  const handleToggleUserStatus = async (u: EnrUsuario) => {
    setBusyUserId(u.id);
    try {
      await onUpsertUser({
        id: u.id,
        username: u.username,
        nombre: u.nombre,
        email: u.email || '',
        rol: u.rol,
        activo: !u.activo,
        modulos_permitidos: resolveAllowedModules(u),
      });
      onNotify(
        `Acceso de ${u.nombre} ${!u.activo ? 'activado' : 'suspendido'} correctamente.`
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Error actualizando estado.', 'error');
    } finally {
      setBusyUserId(null);
    }
  };

  return (
    <div className="space-y-5">
      {/* Executive Header Card */}
      <div className="bg-[#0D0F12] text-white rounded-2xl p-4 sm:p-5 flex flex-wrap items-center justify-between gap-3 shadow-sm">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-xl bg-[#C00A14] flex items-center justify-center shrink-0">
            <Shield className="w-5 h-5 text-white" />
          </div>
          <div>
            <h2 className="text-base font-extrabold tracking-tight">
              Perfiles Administrativos y Gerenciales
            </h2>
            <p className="text-xs text-neutral-300 mt-0.5">
              Crea usuarios con contraseña provisional, define sus módulos permitidos y permite que
              cambien su clave en su primer ingreso si así lo desean.
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2 text-xs">
          <span className="px-3 py-1.5 rounded-xl bg-white/10 border border-white/15 font-extrabold inline-flex items-center gap-1.5">
            <Users className="w-3.5 h-3.5 text-[#E53935]" />
            {visibleUsers.length} perfiles activos
          </span>
        </div>
      </div>

      {/* Created Credentials Quick Copy Banner */}
      {createdCredentials && (
        <div className="rounded-2xl bg-emerald-50 border border-emerald-300 p-4 flex flex-wrap items-center justify-between gap-3 shadow-xs">
          <div className="space-y-1 text-xs">
            <div className="font-extrabold text-emerald-950 flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4 text-emerald-700" />
              Credenciales provisionales listas para {createdCredentials.nombre}
            </div>
            <div className="text-emerald-900 font-mono">
              Correo: <b>{createdCredentials.email}</b> · Clave provisional:{' '}
              <b className="px-1.5 py-0.5 rounded bg-white border border-emerald-200">
                {createdCredentials.password}
              </b>
            </div>
            <div className="text-[11px] text-emerald-800">
              Al entrar por primera vez el sistema le ofrecerá cambiarla por una clave personal si
              así lo prefiere.
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() =>
                void copyCredentials(
                  createdCredentials.nombre,
                  createdCredentials.email,
                  createdCredentials.password
                )
              }
              className="px-3.5 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer transition"
            >
              <Copy className="w-3.5 h-3.5" />
              Copiar credenciales
            </button>
            <button
              type="button"
              onClick={() => setCreatedCredentials(null)}
              className="p-2 rounded-xl text-emerald-700 hover:bg-emerald-100 cursor-pointer"
              title="Cerrar aviso"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Create Administrative / Managerial User Form with Dedicated Provisional Password Tab */}
      <form
        onSubmit={handleAdd}
        className="bg-white rounded-2xl border border-neutral-200 p-4 sm:p-5 shadow-xs space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-neutral-100">
          <div className="text-xs font-extrabold uppercase tracking-wider text-[#0D0F12] flex items-center gap-1.5">
            <UserPlus className="w-4 h-4 text-[#C00A14]" />
            Nuevo Perfil Administrativo / Gerencial
          </div>

          {/* Sub-tabs inside Create User Form */}
          <div className="flex items-center gap-1.5 bg-neutral-100 p-1 rounded-xl">
            <button
              type="button"
              onClick={() => setCreateTab('PERFIL')}
              className={`px-3 py-1.5 rounded-lg text-xs font-extrabold inline-flex items-center gap-1.5 transition cursor-pointer ${
                createTab === 'PERFIL'
                  ? 'bg-[#0D0F12] text-white shadow-xs'
                  : 'text-neutral-600 hover:text-[#0D0F12]'
              }`}
            >
              <UserPlus className="w-3.5 h-3.5" />
              1. Datos y Módulos
            </button>
            <button
              type="button"
              onClick={() => setCreateTab('CLAVE')}
              className={`px-3 py-1.5 rounded-lg text-xs font-extrabold inline-flex items-center gap-1.5 transition cursor-pointer ${
                createTab === 'CLAVE'
                  ? 'bg-[#C00A14] text-white shadow-xs'
                  : 'text-neutral-600 hover:text-[#0D0F12]'
              }`}
            >
              <KeyRound className="w-3.5 h-3.5" />
              2. Contraseña Provisional
              {form.provisionalPassword.trim().length >= 8 && (
                <span className="px-1.5 py-0.2 rounded-full bg-emerald-500 text-white text-[10px]">
                  ✓
                </span>
              )}
            </button>
          </div>
        </div>

        {createTab === 'PERFIL' ? (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div>
                <label className="block text-[11px] font-bold text-neutral-600 mb-1">
                  Nombre y Apellido *
                </label>
                <input
                  type="text"
                  required
                  value={form.nombre}
                  onChange={(e) => setForm({ ...form, nombre: e.target.value })}
                  placeholder="Ej. María Fernanda López"
                  className="w-full px-3 py-2 rounded-xl border border-neutral-300 text-xs font-medium focus:outline-none focus:border-[#C00A14]"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-neutral-600 mb-1">
                  Usuario *
                </label>
                <input
                  type="text"
                  required
                  value={form.username}
                  onChange={(e) => setForm({ ...form, username: e.target.value.toLowerCase() })}
                  placeholder="Ej. mlopez"
                  className="w-full px-3 py-2 rounded-xl border border-neutral-300 text-xs font-mono font-bold focus:outline-none focus:border-[#C00A14]"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-neutral-600 mb-1">
                  Correo Corporativo *
                </label>
                <input
                  type="email"
                  required
                  value={form.email}
                  onChange={(e) => setForm({ ...form, email: e.target.value })}
                  placeholder="nombre@codizulca.com"
                  className="w-full px-3 py-2 rounded-xl border border-neutral-300 text-xs focus:outline-none focus:border-[#C00A14]"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-neutral-600 mb-1">
                  Nivel de Perfil *
                </label>
                <select
                  value={form.rol}
                  onChange={(e) => handleRoleChangeInForm(e.target.value as UserRole)}
                  className="w-full px-2.5 py-2 rounded-xl border border-neutral-300 text-xs bg-white font-bold text-[#0D0F12]"
                >
                  {(Object.keys(ROLE_HIERARCHY_META) as UserRole[]).map((roleKey) => (
                    <option key={roleKey} value={roleKey}>
                      {ROLE_HIERARCHY_META[roleKey].label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Per-Module Access Checkboxes */}
            <div className="bg-neutral-50 rounded-xl border border-neutral-200 p-3 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] font-extrabold uppercase tracking-wider text-neutral-600">
                  Módulos Habilitados para este Usuario
                </span>
                <span className="text-[11px] text-neutral-500">
                  Nivel {ROLE_HIERARCHY_META[form.rol].level} · {form.modulos.length} de{' '}
                  {APP_MODULES.length} módulos · {ROLE_HIERARCHY_META[form.rol].summary}
                </span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
                {APP_MODULES.map((mod) => {
                  const enabled = form.modulos.includes(mod.id);
                  return (
                    <button
                      key={mod.id}
                      type="button"
                      onClick={() => toggleFormModule(mod.id)}
                      className={`px-3 py-2 rounded-xl border text-left transition cursor-pointer flex items-center justify-between gap-1.5 ${
                        enabled
                          ? 'bg-[#0D0F12] border-[#0D0F12] text-white shadow-xs'
                          : 'bg-white border-neutral-300 text-neutral-600 hover:border-neutral-500'
                      }`}
                    >
                      <span className="text-xs font-extrabold truncate">{mod.label}</span>
                      <span
                        className={`w-4 h-4 rounded-full flex items-center justify-center shrink-0 ${
                          enabled ? 'bg-[#C00A14] text-white' : 'bg-neutral-200 text-transparent'
                        }`}
                      >
                        <Check className="w-2.5 h-2.5 stroke-[3]" />
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </>
        ) : (
          <div className="bg-neutral-50 rounded-xl border border-neutral-200 p-4 space-y-3">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <div className="text-xs font-extrabold text-[#0D0F12] flex items-center gap-1.5">
                  <Lock className="w-4 h-4 text-[#C00A14]" />
                  Contraseña Provisional de Primer Acceso
                </div>
                <p className="text-[11px] text-neutral-600 mt-0.5">
                  Crea la cuenta inmediatamente en Supabase Auth con correo verificado. Al entrar
                  por primera vez, el usuario verá la opción de cambiar su clave si así lo prefiere.
                </p>
              </div>
              <button
                type="button"
                onClick={() =>
                  setForm((prev) => ({
                    ...prev,
                    provisionalPassword: generateProvisionalPassword(),
                  }))
                }
                className="px-3 py-1.5 rounded-xl bg-[#0D0F12] hover:bg-neutral-800 text-white text-[11px] font-extrabold inline-flex items-center gap-1.5 cursor-pointer transition"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Generar clave sugerida
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 items-end">
              <div>
                <label className="block text-[11px] font-bold text-neutral-600 mb-1">
                  Contraseña Provisional (mín. 8 caracteres)
                </label>
                <div className="relative">
                  <KeyRound className="w-4 h-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type={showFormPass ? 'text' : 'password'}
                    value={form.provisionalPassword}
                    onChange={(e) => setForm({ ...form, provisionalPassword: e.target.value })}
                    placeholder="Ej. Codi-AB4829!"
                    className="w-full pl-9 pr-10 py-2 rounded-xl border border-neutral-300 bg-white text-xs font-mono font-bold text-[#0D0F12] focus:outline-none focus:border-[#C00A14]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowFormPass((v) => !v)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-neutral-500 hover:text-[#0D0F12] cursor-pointer"
                    title={showFormPass ? 'Ocultar' : 'Mostrar'}
                  >
                    {showFormPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div className="rounded-xl bg-white border border-neutral-200 px-3 py-2 text-[11px] text-neutral-600">
                <div>
                  Perfil a crear:{' '}
                  <b className="text-[#0D0F12]">
                    {form.nombre.trim() || '(Completa Datos en pestaña 1)'}
                  </b>
                </div>
                <div className="font-mono text-[10px] text-neutral-500 truncate">
                  {form.email.trim() || 'correo@codizulca.com'} ·{' '}
                  {ROLE_HIERARCHY_META[form.rol].label}
                </div>
              </div>
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2">
          {createTab === 'PERFIL' ? (
            <button
              type="button"
              onClick={() => setCreateTab('CLAVE')}
              className="px-3.5 py-2 rounded-xl border border-neutral-300 bg-white hover:border-[#0D0F12] text-xs font-bold text-[#0D0F12] inline-flex items-center gap-1.5 cursor-pointer transition"
            >
              <KeyRound className="w-3.5 h-3.5 text-[#C00A14]" />
              {form.provisionalPassword.trim().length >= 8
                ? 'Editar Contraseña Provisional (Lista ✓)'
                : 'Configurar Contraseña Provisional →'}
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setCreateTab('PERFIL')}
              className="px-3.5 py-2 rounded-xl border border-neutral-300 bg-white hover:border-[#0D0F12] text-xs font-bold text-[#0D0F12] cursor-pointer transition"
            >
              ← Volver a Datos y Módulos
            </button>
          )}

          <button
            type="submit"
            disabled={saving}
            className="px-5 py-2.5 rounded-xl bg-[#C00A14] hover:bg-[#9B070F] disabled:opacity-60 text-white text-xs font-extrabold inline-flex items-center gap-1.5 shadow-sm cursor-pointer transition"
          >
            <UserPlus className="w-4 h-4" />
            {saving
              ? 'Creando usuario...'
              : form.provisionalPassword.trim()
              ? 'Crear Perfil con Contraseña Provisional'
              : 'Crear Perfil y Habilitar Accesos'}
          </button>
        </div>
      </form>

      {/* Executive Users & Module Permissions Table */}
      <div className="bg-white rounded-2xl border border-neutral-200 shadow-sm overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-[#0D0F12] text-white text-[11px] uppercase tracking-wider">
              <tr>
                <th className="px-4 py-3">Usuario / Nombre</th>
                <th className="px-4 py-3">Correo y Acceso Auth</th>
                <th className="px-4 py-3">Perfil Jerárquico</th>
                <th className="px-4 py-3">Módulos Habilitados (Clic para activar/desactivar)</th>
                <th className="px-4 py-3 text-right">Clave y Estado</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-200">
              {visibleUsers.map((u) => {
                const allowed = resolveAllowedModules(u);
                const busy = busyUserId === u.id;
                const hasAuth = Boolean(u.auth_user_id);
                const isProvisional = Boolean(u.debe_cambiar_clave);
                return (
                  <tr
                    key={u.id}
                    className={`transition ${
                      u.activo ? 'hover:bg-neutral-50' : 'bg-neutral-50/70 opacity-75'
                    }`}
                  >
                    <td className="px-4 py-3 whitespace-nowrap">
                      <div className="font-extrabold text-[#0D0F12] text-sm">{u.nombre}</div>
                      <div className="font-mono text-[11px] text-neutral-500">@{u.username}</div>
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap space-y-1">
                      <div className="text-neutral-700 font-medium">{u.email || '-'}</div>
                      <div>
                        {!hasAuth ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-amber-50 text-amber-800 border border-amber-300">
                            <ShieldAlert className="w-3 h-3" />
                            Sin clave Auth
                          </span>
                        ) : isProvisional ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-sky-50 text-sky-800 border border-sky-300">
                            <KeyRound className="w-3 h-3" />
                            Clave provisional activa
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-emerald-50 text-emerald-800 border border-emerald-200">
                            <ShieldCheck className="w-3 h-3" />
                            Acceso Auth activo
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <select
                        value={u.rol}
                        disabled={busy}
                        onChange={(e) => void handleChangeUserRole(u, e.target.value as UserRole)}
                        className="px-2.5 py-1.5 rounded-xl border border-neutral-300 bg-white text-xs font-bold text-[#0D0F12] cursor-pointer"
                      >
                        {(Object.keys(ROLE_HIERARCHY_META) as UserRole[]).map((roleKey) => (
                          <option key={roleKey} value={roleKey}>
                            {ROLE_HIERARCHY_META[roleKey].label}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap gap-1.5">
                        {APP_MODULES.map((mod) => {
                          const on = allowed.includes(mod.id);
                          return (
                            <button
                              key={mod.id}
                              type="button"
                              disabled={busy}
                              onClick={() => void handleToggleUserModule(u, mod.id)}
                              title={
                                on
                                  ? `Quitar acceso a ${mod.label}`
                                  : `Habilitar acceso a ${mod.label}`
                              }
                              className={`px-2.5 py-1 rounded-full border text-[11px] font-extrabold inline-flex items-center gap-1 transition cursor-pointer disabled:opacity-50 ${
                                on
                                  ? 'bg-emerald-50 border-emerald-300 text-emerald-900 hover:bg-emerald-100'
                                  : 'bg-neutral-100 border-neutral-200 text-neutral-400 hover:text-neutral-700 hover:border-neutral-400'
                              }`}
                            >
                              {on && <Check className="w-3 h-3 text-emerald-700 stroke-[3]" />}
                              {mod.label}
                            </button>
                          );
                        })}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={busy || !u.email}
                          onClick={() => {
                            setPasswordModalUser(u);
                            setModalPassword(generateProvisionalPassword());
                            setShowModalPass(true);
                          }}
                          title={
                            hasAuth
                              ? 'Asignar nueva contraseña provisional'
                              : 'Crear cuenta Auth y asignar contraseña provisional'
                          }
                          className={`px-2.5 py-1.5 rounded-full text-[11px] font-extrabold border inline-flex items-center gap-1 cursor-pointer transition disabled:opacity-50 ${
                            hasAuth
                              ? 'bg-white text-[#0D0F12] border-neutral-300 hover:border-[#0D0F12]'
                              : 'bg-[#C00A14] text-white border-[#C00A14] hover:bg-[#9B070F]'
                          }`}
                        >
                          <KeyRound className="w-3 h-3" />
                          {hasAuth ? 'Clave prov.' : 'Asignar clave'}
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleToggleUserStatus(u)}
                          className={`px-3 py-1.5 rounded-full text-[11px] font-extrabold border inline-flex items-center gap-1.5 cursor-pointer transition disabled:opacity-50 ${
                            u.activo
                              ? 'bg-emerald-50 text-emerald-800 border-emerald-300 hover:bg-emerald-100'
                              : 'bg-red-50 text-[#C00A14] border-red-200 hover:bg-red-100'
                          }`}
                        >
                          <Power className="w-3 h-3" />
                          {u.activo ? 'ACTIVO' : 'SUSPENDIDO'}
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
              {visibleUsers.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-4 py-10 text-center text-neutral-500">
                    Aún no hay perfiles administrativos registrados. Usa el formulario superior para
                    crear el primer perfil gerencial y asignar sus módulos.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Modal: Assign / Reset Provisional Password for an Existing User */}
      {passwordModalUser && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white rounded-2xl border border-neutral-200 shadow-2xl overflow-hidden">
            <div className="bg-[#0D0F12] text-white px-5 py-4 border-b-2 border-[#C00A14] flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-[#C00A14] flex items-center justify-center shrink-0">
                  <KeyRound className="w-4 h-4 text-white" />
                </div>
                <div>
                  <h3 className="text-sm font-extrabold">Contraseña Provisional</h3>
                  <p className="text-[11px] text-neutral-300">
                    {passwordModalUser.nombre} · {passwordModalUser.email}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setPasswordModalUser(null)}
                className="p-1 rounded-lg text-neutral-400 hover:text-white hover:bg-white/10 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveModalPassword} className="p-5 space-y-4">
              <p className="text-xs text-neutral-600 leading-relaxed">
                {passwordModalUser.auth_user_id
                  ? 'Se actualizará la clave de acceso en Supabase Auth. Al entrar de nuevo, el usuario podrá cambiarla por una personal si así lo desea.'
                  : 'Se creará su cuenta real en Supabase Auth con correo verificado y quedará enlazada automáticamente a este perfil.'}
              </p>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-[11px] font-bold text-neutral-600">
                    Nueva Contraseña Provisional *
                  </label>
                  <button
                    type="button"
                    onClick={() => setModalPassword(generateProvisionalPassword())}
                    className="text-[11px] font-extrabold text-[#C00A14] hover:underline inline-flex items-center gap-1 cursor-pointer"
                  >
                    <RefreshCw className="w-3 h-3" />
                    Generar otra
                  </button>
                </div>
                <div className="relative">
                  <Lock className="w-4 h-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type={showModalPass ? 'text' : 'password'}
                    required
                    minLength={8}
                    value={modalPassword}
                    onChange={(e) => setModalPassword(e.target.value)}
                    className="w-full pl-9 pr-10 py-2.5 rounded-xl border border-neutral-300 text-xs font-mono font-bold text-[#0D0F12] focus:outline-none focus:border-[#C00A14]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowModalPass((v) => !v)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-neutral-500 hover:text-[#0D0F12] cursor-pointer"
                  >
                    {showModalPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  disabled={savingModalPass}
                  onClick={() => setPasswordModalUser(null)}
                  className="px-4 py-2 rounded-xl border border-neutral-300 text-xs font-bold text-neutral-700 hover:bg-neutral-50 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={savingModalPass}
                  className="px-4 py-2 rounded-xl bg-[#C00A14] hover:bg-[#9B070F] disabled:opacity-60 text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <KeyRound className="w-3.5 h-3.5" />
                  {savingModalPass ? 'Guardando...' : 'Habilitar Clave Provisional'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
