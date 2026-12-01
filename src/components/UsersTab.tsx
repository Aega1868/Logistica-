import React, { useState } from 'react';
import { Check, Power, Shield, UserPlus, Users } from 'lucide-react';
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
  }) => Promise<void>;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}

export const UsersTab: React.FC<UsersTabProps> = ({ users, onUpsertUser, onNotify }) => {
  // Oculta la cuenta reservada de administración general para máxima privacidad
  const visibleUsers = users.filter((u) => u.username.trim().toLowerCase() !== 'admin');

  const [form, setForm] = useState<{
    username: string;
    nombre: string;
    email: string;
    rol: UserRole;
    modulos: AppModuleId[];
  }>({
    username: '',
    nombre: '',
    email: '',
    rol: 'COORDINADOR_RUTAS',
    modulos: [...ROLE_HIERARCHY_META.COORDINADOR_RUTAS.defaultModules],
  });
  const [saving, setSaving] = useState(false);
  const [busyUserId, setBusyUserId] = useState<number | null>(null);
  const [, setLocalTick] = useState(0);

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

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.username.trim() || !form.email.trim() || !form.nombre.trim()) return;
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
      });
      onNotify(
        `Usuario ${form.nombre.trim()} registrado con acceso a ${form.modulos.length} módulo(s).`
      );
      setForm({
        username: '',
        nombre: '',
        email: '',
        rol: 'COORDINADOR_RUTAS',
        modulos: [...ROLE_HIERARCHY_META.COORDINADOR_RUTAS.defaultModules],
      });
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Error guardando usuario.', 'error');
    } finally {
      setSaving(false);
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
              Crea usuarios de gestión y define de forma exacta qué módulos puede visualizar y
              operar cada perfil según su nivel.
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

      {/* Create Administrative / Managerial User Form */}
      <form
        onSubmit={handleAdd}
        className="bg-white rounded-2xl border border-neutral-200 p-4 sm:p-5 shadow-xs space-y-4"
      >
        <div className="flex items-center justify-between gap-2 pb-2 border-b border-neutral-100">
          <div className="text-xs font-extrabold uppercase tracking-wider text-[#0D0F12] flex items-center gap-1.5">
            <UserPlus className="w-4 h-4 text-[#C00A14]" />
            Nuevo Perfil Administrativo / Gerencial
          </div>
          <span className="text-[11px] text-neutral-500 font-semibold">
            Nivel {ROLE_HIERARCHY_META[form.rol].level} · {form.modulos.length} de{' '}
            {APP_MODULES.length} módulos habilitados
          </span>
        </div>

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
              {ROLE_HIERARCHY_META[form.rol].summary}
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

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={saving}
            className="px-5 py-2.5 rounded-xl bg-[#C00A14] hover:bg-[#9B070F] disabled:opacity-60 text-white text-xs font-extrabold inline-flex items-center gap-1.5 shadow-sm cursor-pointer transition"
          >
            <UserPlus className="w-4 h-4" />
            {saving ? 'Creando usuario...' : 'Crear Perfil y Habilitar Accesos'}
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
                <th className="px-4 py-3">Correo Corporativo</th>
                <th className="px-4 py-3">Perfil Jerárquico</th>
                <th className="px-4 py-3">Módulos Habilitados (Clic para activar/desactivar)</th>
                <th className="px-4 py-3 text-right">Estado</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-200">
              {visibleUsers.map((u) => {
                const allowed = resolveAllowedModules(u);
                const busy = busyUserId === u.id;
                return (
                  <tr
                    key={u.id}
                    className={`transition ${u.activo ? 'hover:bg-neutral-50' : 'bg-neutral-50/70 opacity-75'}`}
                  >
                    <td className="px-4 py-3 whitespace-nowrap">
                      <div className="font-extrabold text-[#0D0F12] text-sm">{u.nombre}</div>
                      <div className="font-mono text-[11px] text-neutral-500">@{u.username}</div>
                    </td>
                    <td className="px-4 py-3 text-neutral-700 whitespace-nowrap">
                      {u.email || '-'}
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
    </div>
  );
};
