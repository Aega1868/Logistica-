import React, { useState } from 'react';
import { CheckCircle2, Eye, EyeOff, KeyRound, Lock, ShieldCheck, X } from 'lucide-react';

interface ChangePasswordModalProps {
  userName: string;
  userEmail: string | null;
  isFirstLoginPrompt: boolean;
  onChangePassword: (newPassword: string) => Promise<void>;
  onKeepProvisional?: () => Promise<void>;
  onClose: () => void;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}

export const ChangePasswordModal: React.FC<ChangePasswordModalProps> = ({
  userName,
  userEmail,
  isFirstLoginPrompt,
  onChangePassword,
  onKeepProvisional,
  onClose,
  onNotify,
}) => {
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [saving, setSaving] = useState(false);
  const [dismissing, setDismissing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (newPassword.length < 8) {
      setError('La nueva contraseña debe tener al menos 8 caracteres.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('Las contraseñas no coinciden. Verifica ambos campos.');
      return;
    }
    setSaving(true);
    try {
      await onChangePassword(newPassword);
      onNotify('Tu contraseña personal fue actualizada correctamente.');
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo actualizar la contraseña.');
    } finally {
      setSaving(false);
    }
  };

  const handleKeepCurrent = async () => {
    if (!onKeepProvisional) {
      onClose();
      return;
    }
    setDismissing(true);
    try {
      await onKeepProvisional();
      onNotify('Conservaste tu contraseña actual. Puedes cambiarla luego desde "Mi Clave".');
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo cerrar el aviso.');
    } finally {
      setDismissing(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-white rounded-2xl border border-neutral-200 shadow-2xl overflow-hidden">
        <div className="bg-[#0D0F12] text-white px-5 py-4 border-b-2 border-[#C00A14] flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#C00A14] flex items-center justify-center shrink-0">
              <KeyRound className="w-5 h-5 text-white" />
            </div>
            <div>
              <h3 className="text-sm font-extrabold tracking-tight">
                {isFirstLoginPrompt ? 'Bienvenido · Contraseña Provisional' : 'Cambiar mi Contraseña'}
              </h3>
              <p className="text-[11px] text-neutral-300 mt-0.5 truncate max-w-[260px]">
                {userName} {userEmail ? `· ${userEmail}` : ''}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-lg text-neutral-400 hover:text-white hover:bg-white/10 transition cursor-pointer"
            title="Cerrar"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          {isFirstLoginPrompt && (
            <div className="rounded-xl bg-amber-50 border border-amber-200 p-3 text-xs text-amber-900 leading-relaxed flex items-start gap-2">
              <ShieldCheck className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
              <span>
                Ingresaste con una <b>contraseña provisional</b> asignada por el administrador.
                Puedes cambiarla ahora por una clave personal o mantenerla si así prefieres.
              </span>
            </div>
          )}

          {error && (
            <div className="rounded-xl bg-red-50 border border-red-200 px-3 py-2.5 text-xs font-semibold text-red-800">
              {error}
            </div>
          )}

          <div>
            <label className="block text-[11px] font-bold uppercase tracking-wider text-neutral-600 mb-1">
              Nueva Contraseña *
            </label>
            <div className="relative">
              <Lock className="w-4 h-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type={showPass ? 'text' : 'password'}
                autoComplete="new-password"
                minLength={8}
                required
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="Mínimo 8 caracteres"
                className="w-full pl-9 pr-10 py-2.5 rounded-xl border border-neutral-300 text-xs font-semibold text-[#0D0F12] focus:outline-none focus:border-[#C00A14]"
              />
              <button
                type="button"
                onClick={() => setShowPass((v) => !v)}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-neutral-500 hover:text-[#0D0F12] cursor-pointer"
                title={showPass ? 'Ocultar' : 'Mostrar'}
              >
                {showPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-bold uppercase tracking-wider text-neutral-600 mb-1">
              Confirmar Nueva Contraseña *
            </label>
            <div className="relative">
              <Lock className="w-4 h-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type={showPass ? 'text' : 'password'}
                autoComplete="new-password"
                minLength={8}
                required
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Repite tu nueva contraseña"
                className="w-full pl-9 pr-4 py-2.5 rounded-xl border border-neutral-300 text-xs font-semibold text-[#0D0F12] focus:outline-none focus:border-[#C00A14]"
              />
            </div>
          </div>

          <div className="pt-1 flex flex-col gap-2">
            <button
              type="submit"
              disabled={saving || dismissing}
              className="w-full py-2.5 px-4 rounded-xl bg-[#C00A14] hover:bg-[#9B070F] disabled:opacity-60 text-white text-xs font-extrabold inline-flex items-center justify-center gap-1.5 shadow-sm cursor-pointer transition"
            >
              <CheckCircle2 className="w-4 h-4" />
              {saving ? 'Actualizando contraseña...' : 'Guardar Nueva Contraseña'}
            </button>

            {isFirstLoginPrompt ? (
              <div className="flex items-center justify-between gap-2 pt-1">
                <button
                  type="button"
                  disabled={saving || dismissing}
                  onClick={() => void handleKeepCurrent()}
                  className="flex-1 py-2 px-3 rounded-xl border border-neutral-300 bg-neutral-50 hover:bg-neutral-100 text-neutral-700 text-xs font-bold cursor-pointer transition disabled:opacity-60"
                >
                  {dismissing ? 'Guardando...' : 'Mantener esta contraseña'}
                </button>
                <button
                  type="button"
                  disabled={saving || dismissing}
                  onClick={onClose}
                  className="py-2 px-3 rounded-xl text-neutral-500 hover:text-[#0D0F12] text-xs font-bold cursor-pointer transition"
                >
                  Más tarde
                </button>
              </div>
            ) : (
              <button
                type="button"
                disabled={saving}
                onClick={onClose}
                className="w-full py-2 px-3 rounded-xl border border-neutral-300 bg-white hover:bg-neutral-50 text-neutral-700 text-xs font-bold cursor-pointer transition"
              >
                Cancelar
              </button>
            )}
          </div>
        </form>
      </div>
    </div>
  );
};
