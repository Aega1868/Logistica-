-- ============================================================================
-- ENRUTADOR CODIZULCA — MIGRACIÓN 010:
--   REPORTE LIGERO DE REPUESTOS Y CAMBIOS RECIENTES DESDE APP DE CHOFERES
--   Sincroniza directo a Flota -> Gastos Operativos -> Repuestos (para descarte
--   rápido de fallas recurrentes, ej. base de motor recién cambiada).
-- ============================================================================
-- Seguro con RLS:
--   - No toca ninguna de las 19 tablas legadas de Incidencias Codizulca.
--   - Mantiene enr_flota_repuestos bloqueada al rol anon; la App Chofer escribe
--     únicamente mediante RPC SECURITY DEFINER validado por driver_token.
-- ============================================================================

ALTER TABLE public.enr_flota_repuestos
  ADD COLUMN IF NOT EXISTS cambio_reciente boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS observacion_cambio_reciente text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS origen text NOT NULL DEFAULT 'SUPERVISOR'
    CHECK (origen IN ('CHOFER_APP', 'SUPERVISOR')),
  ADD COLUMN IF NOT EXISTS reportado_por text NOT NULL DEFAULT '';

CREATE OR REPLACE FUNCTION public.enr_driver_report_part(
  p_token text,
  p_categoria text DEFAULT 'OTRO',
  p_repuesto text DEFAULT '',
  p_km_actual integer DEFAULT NULL,
  p_costo_usd numeric DEFAULT 0,
  p_proveedor_taller text DEFAULT '',
  p_cambio_reciente boolean DEFAULT false,
  p_observacion_cambio_reciente text DEFAULT '',
  p_notas text DEFAULT ''
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_route public.enr_rutas%ROWTYPE;
  v_cat text := upper(trim(COALESCE(p_categoria, 'OTRO')));
  v_rep text := left(trim(COALESCE(p_repuesto, '')), 140);
  v_obs_reciente text := left(trim(COALESCE(p_observacion_cambio_reciente, '')), 300);
  v_notas text := left(trim(COALESCE(p_notas, '')), 300);
  v_taller text := left(trim(COALESCE(p_proveedor_taller, '')), 120);
  v_truck_km integer := 0;
  v_km_use integer := 0;
  v_cost numeric(10,2) := GREATEST(0, round(COALESCE(p_costo_usd, 0)::numeric, 2));
  v_inserted public.enr_flota_repuestos%ROWTYPE;
BEGIN
  IF p_token IS NULL OR length(trim(p_token)) < 16 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Enlace de ruta inválido.');
  END IF;

  IF v_rep = '' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Indica el nombre del repuesto o trabajo.');
  END IF;

  IF v_cat NOT IN (
    'ACEITE_FILTROS',
    'FRENOS',
    'TREN_DELANTERO',
    'BATERIA',
    'TRANSMISION',
    'MOTOR',
    'CAVA_REFRIGERACION',
    'ELECTRICO',
    'OTRO'
  ) THEN
    v_cat := 'OTRO';
  END IF;

  SELECT * INTO v_route
  FROM public.enr_rutas
  WHERE driver_token = trim(p_token)
    AND estado <> 'ANULADA'
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Ruta no encontrada o anulada.');
  END IF;

  IF v_route.camion_placa IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.enr_flota_camiones WHERE placa = v_route.camion_placa
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Esta ruta no tiene una unidad de flota asignada.');
  END IF;

  SELECT COALESCE(km_actual, 0) INTO v_truck_km
  FROM public.enr_flota_camiones
  WHERE placa = v_route.camion_placa;

  v_km_use := GREATEST(0, COALESCE(p_km_actual, v_truck_km, 0));

  IF v_km_use > v_truck_km THEN
    UPDATE public.enr_flota_camiones
    SET km_actual = v_km_use, updated_at = now()
    WHERE placa = v_route.camion_placa;
  END IF;

  INSERT INTO public.enr_flota_repuestos (
    placa, categoria, repuesto, fecha_cambio, km_ultimo_cambio,
    intervalo_km, costo_usd, proveedor_taller, estado, notas,
    cambio_reciente, observacion_cambio_reciente, origen, reportado_por
  ) VALUES (
    v_route.camion_placa,
    v_cat,
    v_rep,
    current_date,
    v_km_use,
    25000,
    v_cost,
    COALESCE(NULLIF(v_taller, ''), 'Reporte en Ruta'),
    'VIGENTE',
    trim(concat_ws(' · ', CASE WHEN p_cambio_reciente THEN '[CAMBIO RECIENTE / DESCARTE]' ELSE NULL END, NULLIF(v_obs_reciente, ''), NULLIF(v_notas, ''))),
    COALESCE(p_cambio_reciente, false),
    v_obs_reciente,
    'CHOFER_APP',
    COALESCE(v_route.chofer, '')
  )
  RETURNING * INTO v_inserted;

  RETURN jsonb_build_object(
    'ok', true,
    'repuesto', jsonb_build_object(
      'id', v_inserted.id,
      'placa', v_inserted.placa,
      'categoria', v_inserted.categoria,
      'repuesto', v_inserted.repuesto,
      'fecha_cambio', v_inserted.fecha_cambio,
      'km_ultimo_cambio', v_inserted.km_ultimo_cambio,
      'costo_usd', v_inserted.costo_usd,
      'cambio_reciente', v_inserted.cambio_reciente,
      'observacion_cambio_reciente', v_inserted.observacion_cambio_reciente
    )
  );
END;
$$;

REVOKE ALL ON FUNCTION public.enr_driver_report_part(text, text, text, integer, numeric, text, boolean, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.enr_driver_report_part(text, text, text, integer, numeric, text, boolean, text, text) TO anon, authenticated, service_role;
