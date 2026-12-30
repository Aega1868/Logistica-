-- 016_security_perf_quick_fixes.sql
-- Already applied to Supabase project yhvjlsxgjfbwkauzscfj as migration 20261230143653 (security_perf_quick_fixes).
-- Numbered 016 to avoid collision with 015_s4us_reporte_facturacion_montos.sql.

-- 1. Restrict public.rls_auto_enable() event-trigger function from direct API execution.
-- Event trigger `ensure_rls` runs as owner (postgres), so revoking from client roles is safe.
REVOKE EXECUTE ON FUNCTION public.rls_auto_enable() FROM PUBLIC, anon, authenticated, service_role;

-- 2. Wrap auth.uid() in a scalar subquery on public.enr_trayectos_estimados RLS policies
-- to avoid per-row re-evaluation (auth_rls_initplan).
ALTER POLICY enr_trayectos_estimados_select_auth ON public.enr_trayectos_estimados
  USING (
    EXISTS (
      SELECT 1
      FROM public.enr_usuarios u
      WHERE u.auth_user_id = (SELECT auth.uid())
        AND u.activo = true
    )
  );

ALTER POLICY enr_trayectos_estimados_insert_ops ON public.enr_trayectos_estimados
  WITH CHECK (
    EXISTS (
      SELECT 1
      FROM public.enr_usuarios u
      WHERE u.auth_user_id = (SELECT auth.uid())
        AND u.activo = true
        AND u.rol = ANY (ARRAY['MASTER'::text, 'COORDINADOR_RUTAS'::text, 'SUPERVISOR_FLOTA'::text, 'AUDITOR'::text])
    )
  );

ALTER POLICY enr_trayectos_estimados_delete_ops ON public.enr_trayectos_estimados
  USING (
    EXISTS (
      SELECT 1
      FROM public.enr_usuarios u
      WHERE u.auth_user_id = (SELECT auth.uid())
        AND u.activo = true
        AND u.rol = ANY (ARRAY['MASTER'::text, 'COORDINADOR_RUTAS'::text, 'SUPERVISOR_FLOTA'::text])
    )
  );

-- 3. Add covering indexes for the 5 unindexed foreign keys reported by Supabase advisors.
CREATE INDEX IF NOT EXISTS enr_flota_gasoil_created_by_idx
  ON public.enr_flota_gasoil (created_by);

CREATE INDEX IF NOT EXISTS enr_flota_sos_alertas_chofer_id_idx
  ON public.enr_flota_sos_alertas (chofer_id);

CREATE INDEX IF NOT EXISTS enr_flota_sos_alertas_placa_idx
  ON public.enr_flota_sos_alertas (placa);

CREATE INDEX IF NOT EXISTS enr_flota_sos_alertas_ruta_id_idx
  ON public.enr_flota_sos_alertas (ruta_id);

CREATE INDEX IF NOT EXISTS enr_inventario_movimientos_repuesto_flota_id_idx
  ON public.enr_inventario_movimientos (repuesto_flota_id);
