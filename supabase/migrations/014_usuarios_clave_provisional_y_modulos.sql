-- =============================================================================
-- Migración 014: Contraseña Provisional en Módulo de Usuarios + Módulos en BD
-- Fecha: 2026-12-04 | Proyecto: Enrutador Codizulca (Supabase)
-- Agrega seguimiento de clave provisional (cambio opcional en primer acceso)
-- y persistencia real de modulos_permitidos en public.enr_usuarios.
-- =============================================================================

BEGIN;

ALTER TABLE public.enr_usuarios
  ADD COLUMN IF NOT EXISTS modulos_permitidos text[],
  ADD COLUMN IF NOT EXISTS debe_cambiar_clave boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS clave_cambiada_at timestamptz;

CREATE INDEX IF NOT EXISTS enr_usuarios_auth_user_id_idx
  ON public.enr_usuarios (auth_user_id)
  WHERE auth_user_id IS NOT NULL;

COMMENT ON COLUMN public.enr_usuarios.modulos_permitidos IS 'Lista explícita de módulos habilitados (SIMULATOR, HISTORY, FLEET, CLIENTS, USERS, AUDITORIA).';
COMMENT ON COLUMN public.enr_usuarios.debe_cambiar_clave IS 'Indica si el usuario tiene una contraseña provisional pendiente de cambio opcional en su primer acceso.';
COMMENT ON COLUMN public.enr_usuarios.clave_cambiada_at IS 'Fecha/hora del último cambio de contraseña personal realizado por el usuario.';

COMMIT;
