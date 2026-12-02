import React, { useState } from 'react';
import { Lock, Mail, ShieldCheck, AlertCircle, LogOut, ArrowRight } from 'lucide-react';

interface LoginScreenProps {
  onSignIn: (email: string, password: string) => Promise<void>;
  profileError: string | null;
  hasSessionWithoutProfile: boolean;
  onSignOut: () => Promise<void>;
}

export const LoginScreen: React.FC<LoginScreenProps> = ({
  onSignIn,
  profileError,
  hasSessionWithoutProfile,
  onSignOut,
}) => {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!email.trim() || !password) {
      setError('Ingresa tu correo corporativo y contraseña.');
      return;
    }
    setSubmitting(true);
    try {
      await onSignIn(email, password);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo iniciar sesión.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#0D0F12] flex flex-col lg:flex-row">
      {/* Left Brand Panel */}
      <div className="relative lg:w-1/2 flex flex-col justify-between p-8 lg:p-14 bg-gradient-to-br from-[#0D0F12] via-[#151820] to-[#1D0B0D] text-white overflow-hidden">
        <div
          className="absolute -right-24 -top-24 w-96 h-96 rounded-full opacity-20 pointer-events-none"
          style={{ background: 'radial-gradient(circle, #C00A14 0%, transparent 70%)' }}
        />
        <div
          className="absolute -left-24 -bottom-24 w-80 h-80 rounded-full opacity-15 pointer-events-none"
          style={{ background: 'radial-gradient(circle, #C00A14 0%, transparent 70%)' }}
        />

        <div className="relative z-10 flex items-center gap-4">
          <div className="w-14 h-14 rounded-2xl bg-white p-1.5 shadow-lg shadow-black/40 flex items-center justify-center shrink-0">
            <img
              src="/logo-codizulca.png"
              alt="Logo Codizulca"
              className="w-full h-full object-contain"
            />
          </div>
          <div>
            <div className="text-xs font-bold tracking-[0.22em] text-[#E53935] uppercase">
              Sistema Logístico Corporativo
            </div>
            <h1 className="text-2xl font-extrabold tracking-tight text-white">
              CODIZULCA
            </h1>
          </div>
        </div>

        <div className="relative z-10 my-10 lg:my-0 space-y-5 max-w-lg">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-white/10 border border-white/15 text-xs font-semibold text-neutral-200">
            <span className="w-2 h-2 rounded-full bg-[#C00A14]" />
            Enrutador Inteligente + Mapa GPS en Vivo
          </div>
          <h2 className="text-3xl lg:text-4xl font-extrabold leading-tight tracking-tight">
            Despacho optimizado para toda la operación{' '}
            <span className="text-[#E53935]">Occidente</span>.
          </h2>
          <p className="text-sm lg:text-base text-neutral-300 leading-relaxed">
            Lectura híbrida de reportes S4us/Zeus (local 0 tokens + Gemini Flash), control térmico
            Frío/Seco, secuencia de carga LIFO y geolocalización integrada de 2,430 clientes en
            Zulia, Falcón, Trujillo y Mérida.
          </p>

          <div className="grid grid-cols-3 gap-3 pt-2">
            <div className="rounded-xl bg-white/5 border border-white/10 p-3">
              <div className="text-lg font-extrabold text-white">26</div>
              <div className="text-[11px] text-neutral-400">Unidades en flota</div>
            </div>
            <div className="rounded-xl bg-white/5 border border-white/10 p-3">
              <div className="text-lg font-extrabold text-white">2,430</div>
              <div className="text-[11px] text-neutral-400">Clientes GPS</div>
            </div>
            <div className="rounded-xl bg-white/5 border border-white/10 p-3">
              <div className="text-lg font-extrabold text-white">11</div>
              <div className="text-[11px] text-neutral-400">Zonas activas</div>
            </div>
          </div>
        </div>

        <div className="relative z-10 flex items-center gap-2 text-xs text-neutral-400">
          <ShieldCheck className="w-4 h-4 text-[#E53935]" />
          <span>Autenticación real Supabase Auth · Políticas RLS por rol</span>
        </div>
      </div>

      {/* Right Login Card */}
      <div className="lg:w-1/2 flex items-center justify-center p-6 sm:p-10 bg-[#F4F5F7]">
        <div className="w-full max-w-md bg-white rounded-2xl shadow-xl shadow-black/10 border border-neutral-200 overflow-hidden">
          <div className="h-1.5 bg-[#C00A14] w-full" />
          <div className="p-8">
            <div className="flex items-center gap-3 mb-6">
              <div className="w-11 h-11 rounded-xl border border-neutral-200 bg-white p-1.5 flex items-center justify-center shrink-0">
                <img
                  src="/logo-codizulca.png"
                  alt="Codizulca"
                  className="w-full h-full object-contain"
                />
              </div>
              <div>
                <h2 className="text-xl font-extrabold text-[#0D0F12]">Iniciar Sesión</h2>
                <p className="text-xs text-neutral-500">
                  Ingresa con tu cuenta autorizada de Codizulca
                </p>
              </div>
            </div>

            {(error || profileError) && (
              <div className="mb-5 rounded-xl border border-red-200 bg-red-50 p-3.5 text-sm text-red-800 flex items-start gap-2.5">
                <AlertCircle className="w-4 h-4 text-[#C00A14] shrink-0 mt-0.5" />
                <div className="space-y-2 flex-1">
                  <p className="font-medium leading-snug">{error || profileError}</p>
                  {hasSessionWithoutProfile && (
                    <button
                      type="button"
                      onClick={() => void onSignOut()}
                      className="inline-flex items-center gap-1.5 text-xs font-bold text-[#C00A14] hover:underline"
                    >
                      <LogOut className="w-3.5 h-3.5" />
                      Cerrar esta sesión e intentar con otro correo
                    </button>
                  )}
                </div>
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-neutral-600 mb-1.5">
                  Correo Corporativo
                </label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-neutral-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="email"
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="usuario@codizulca.com"
                    className="w-full pl-10 pr-4 py-2.5 rounded-xl border border-neutral-300 bg-white text-sm text-[#0D0F12] placeholder:text-neutral-400 focus:outline-none focus:ring-2 focus:ring-[#C00A14]/30 focus:border-[#C00A14] transition"
                    required
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-neutral-600 mb-1.5">
                  Contraseña
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-neutral-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="password"
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••••••"
                    className="w-full pl-10 pr-4 py-2.5 rounded-xl border border-neutral-300 bg-white text-sm text-[#0D0F12] placeholder:text-neutral-400 focus:outline-none focus:ring-2 focus:ring-[#C00A14]/30 focus:border-[#C00A14] transition"
                    required
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="w-full mt-2 py-3 px-4 rounded-xl bg-[#C00A14] hover:bg-[#9B070F] disabled:opacity-60 text-white font-bold text-sm shadow-md shadow-[#C00A14]/25 flex items-center justify-center gap-2 transition cursor-pointer"
              >
                {submitting ? (
                  <span>Verificando credenciales...</span>
                ) : (
                  <>
                    <span>Acceder al Enrutador</span>
                    <ArrowRight className="w-4 h-4" />
                  </>
                )}
              </button>
            </form>

            <div className="mt-6 pt-5 border-t border-neutral-200 text-[11px] text-neutral-500 flex items-center justify-between">
              <span>Zona Industrial, Maracaibo</span>
              <span className="font-semibold text-[#0D0F12]">Codizulca © 2026</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
