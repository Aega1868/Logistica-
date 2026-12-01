-- ============================================================================
-- ENRUTADOR CODIZULCA — MIGRACIÓN 008:
--   BOTÓN DE PÁNICO / AUXILIO EN RUTA (SOS OFFLINE) CON UBICACIÓN EXACTA
--   COMPARTIDA EN TIEMPO REAL CON FLOTA EN LA ZONA Y TORRE DE CONTROL
-- ============================================================================
-- Seguro con RLS:
--   - No toca ninguna de las 19 tablas legadas de Incidencias Codizulca.
--   - Tabla 100% cerrada a anon; los choferes operan exclusivamente mediante
--     RPCs SECURITY DEFINER validados con su session_token activo.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.enr_flota_sos_alertas (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  chofer_id bigint REFERENCES public.enr_choferes(id) ON DELETE SET NULL,
  chofer_nombre text NOT NULL,
  chofer_telefono text NOT NULL DEFAULT '',
  placa text REFERENCES public.enr_flota_camiones(placa) ON DELETE SET NULL,
  ruta_id bigint REFERENCES public.enr_rutas(id) ON DELETE SET NULL,
  zona_codigo text NOT NULL DEFAULT '',
  trayecto_label text NOT NULL DEFAULT '',
  motivo text NOT NULL DEFAULT 'VARADO_MECANICO'
    CHECK (motivo IN (
      'VARADO_MECANICO',
      'CAUCHO_PINCHADO',
      'SIN_COMBUSTIBLE',
      'ACCIDENTE',
      'SEGURIDAD',
      'OTRO'
    )),
  insumos_requeridos text NOT NULL DEFAULT '',
  detalle text NOT NULL DEFAULT '',
  latitud double precision NOT NULL,
  longitud double precision NOT NULL,
  precision_m integer,
  gps_fuente text NOT NULL DEFAULT 'GPS_VIVO'
    CHECK (gps_fuente IN ('GPS_VIVO', 'ULTIMA_UBICACION', 'PARADA_REF')),
  estado text NOT NULL DEFAULT 'ACTIVA'
    CHECK (estado IN ('ACTIVA', 'EN_AUXILIO', 'RESUELTA', 'CANCELADA')),
  auxilio_por_chofer text NOT NULL DEFAULT '',
  auxilio_por_placa text NOT NULL DEFAULT '',
  auxilio_at timestamptz,
  resuelta_por text NOT NULL DEFAULT '',
  resuelta_at timestamptz,
  captured_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS enr_flota_sos_active_idx
  ON public.enr_flota_sos_alertas (estado, created_at DESC)
  WHERE estado IN ('ACTIVA', 'EN_AUXILIO');

CREATE INDEX IF NOT EXISTS enr_flota_sos_zona_idx
  ON public.enr_flota_sos_alertas (zona_codigo, estado);

DROP TRIGGER IF EXISTS trg_enr_flota_sos_touch ON public.enr_flota_sos_alertas;
CREATE TRIGGER trg_enr_flota_sos_touch
  BEFORE UPDATE ON public.enr_flota_sos_alertas
  FOR EACH ROW EXECUTE FUNCTION private.enr_touch_updated_at();

-- Grants y RLS estrictos (cero acceso directo para anon)
REVOKE ALL ON public.enr_flota_sos_alertas FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.enr_flota_sos_alertas TO authenticated, service_role;
GRANT USAGE, SELECT ON SEQUENCE public.enr_flota_sos_alertas_id_seq TO authenticated, service_role;

ALTER TABLE public.enr_flota_sos_alertas ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "enr_flota_sos_select" ON public.enr_flota_sos_alertas;
CREATE POLICY "enr_flota_sos_select" ON public.enr_flota_sos_alertas
  FOR SELECT TO authenticated
  USING ((SELECT private.enr_current_role()) IS NOT NULL);

DROP POLICY IF EXISTS "enr_flota_sos_insert" ON public.enr_flota_sos_alertas;
CREATE POLICY "enr_flota_sos_insert" ON public.enr_flota_sos_alertas
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT private.enr_current_role()) IN ('MASTER', 'SUPERVISOR_FLOTA', 'COORDINADOR_RUTAS'));

DROP POLICY IF EXISTS "enr_flota_sos_update" ON public.enr_flota_sos_alertas;
CREATE POLICY "enr_flota_sos_update" ON public.enr_flota_sos_alertas
  FOR UPDATE TO authenticated
  USING ((SELECT private.enr_current_role()) IN ('MASTER', 'SUPERVISOR_FLOTA', 'COORDINADOR_RUTAS'))
  WITH CHECK ((SELECT private.enr_current_role()) IN ('MASTER', 'SUPERVISOR_FLOTA', 'COORDINADOR_RUTAS'));

DROP POLICY IF EXISTS "enr_flota_sos_delete" ON public.enr_flota_sos_alertas;
CREATE POLICY "enr_flota_sos_delete" ON public.enr_flota_sos_alertas
  FOR DELETE TO authenticated
  USING ((SELECT private.enr_current_role()) = 'MASTER');

-- ============================================================================
-- RPC 1 (Chofer): Disparar Alerta de Pánico / Auxilio en Ruta (soporta offline replay)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.enr_driver_trigger_sos(
  p_session_token text,
  p_motivo text DEFAULT 'VARADO_MECANICO',
  p_insumos_requeridos text DEFAULT '',
  p_detalle text DEFAULT '',
  p_lat double precision DEFAULT NULL,
  p_lng double precision DEFAULT NULL,
  p_precision_m integer DEFAULT NULL,
  p_gps_fuente text DEFAULT 'GPS_VIVO',
  p_placa text DEFAULT NULL,
  p_ruta_id bigint DEFAULT NULL,
  p_zona_codigo text DEFAULT '',
  p_trayecto_label text DEFAULT '',
  p_captured_at timestamptz DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_driver public.enr_choferes%ROWTYPE;
  v_motivo text := upper(trim(COALESCE(p_motivo, 'VARADO_MECANICO')));
  v_fuente text := upper(trim(COALESCE(p_gps_fuente, 'GPS_VIVO')));
  v_placa text := upper(trim(COALESCE(p_placa, '')));
  v_valid_placa text := NULL;
  v_alert_id bigint;
BEGIN
  IF p_session_token IS NULL OR length(trim(p_session_token)) < 24 THEN
    RETURN jsonb_build_object('ok', false, 'expired', true, 'error', 'Sesión de chofer no válida.');
  END IF;

  SELECT * INTO v_driver
  FROM public.enr_choferes
  WHERE session_token = trim(p_session_token)
    AND activo = true
    AND estado <> 'INACTIVO'
    AND (session_expires_at IS NULL OR session_expires_at > now())
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'expired', true, 'error', 'Tu sesión expiró. Vuelve a iniciar sesión.');
  END IF;

  IF p_lat IS NULL OR p_lng IS NULL OR p_lat < -90 OR p_lat > 90 OR p_lng < -180 OR p_lng > 180 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Coordenadas GPS inválidas para la alerta SOS.');
  END IF;

  IF v_motivo NOT IN ('VARADO_MECANICO', 'CAUCHO_PINCHADO', 'SIN_COMBUSTIBLE', 'ACCIDENTE', 'SEGURIDAD', 'OTRO') THEN
    v_motivo := 'OTRO';
  END IF;

  IF v_fuente NOT IN ('GPS_VIVO', 'ULTIMA_UBICACION', 'PARADA_REF') THEN
    v_fuente := 'GPS_VIVO';
  END IF;

  IF v_placa = '' THEN
    v_placa := COALESCE(v_driver.placa_habitual, '');
  END IF;

  IF v_placa <> '' THEN
    SELECT placa INTO v_valid_placa FROM public.enr_flota_camiones WHERE placa = v_placa LIMIT 1;
  END IF;

  INSERT INTO public.enr_flota_sos_alertas (
    chofer_id, chofer_nombre, chofer_telefono, placa, ruta_id,
    zona_codigo, trayecto_label, motivo, insumos_requeridos, detalle,
    latitud, longitud, precision_m, gps_fuente,
    estado, captured_at
  ) VALUES (
    v_driver.id,
    v_driver.nombre,
    COALESCE(v_driver.telefono, ''),
    v_valid_placa,
    p_ruta_id,
    upper(trim(COALESCE(p_zona_codigo, ''))),
    trim(COALESCE(p_trayecto_label, '')),
    v_motivo,
    trim(COALESCE(p_insumos_requeridos, '')),
    trim(COALESCE(p_detalle, '')),
    round(p_lat::numeric, 6)::double precision,
    round(p_lng::numeric, 6)::double precision,
    p_precision_m,
    v_fuente,
    'ACTIVA',
    COALESCE(p_captured_at, now())
  )
  RETURNING id INTO v_alert_id;

  RETURN jsonb_build_object(
    'ok', true,
    'alert_id', v_alert_id,
    'chofer', v_driver.nombre,
    'placa', v_valid_placa
  );
END;
$$;

-- ============================================================================
-- RPC 2 (Chofer): Consultar alertas SOS activas de la flota en tiempo real
-- ============================================================================
CREATE OR REPLACE FUNCTION public.enr_driver_list_sos_alerts(
  p_session_token text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_driver public.enr_choferes%ROWTYPE;
  v_alerts jsonb;
BEGIN
  IF p_session_token IS NULL OR length(trim(p_session_token)) < 24 THEN
    RETURN jsonb_build_object('ok', false, 'expired', true, 'error', 'Sesión de chofer no válida.');
  END IF;

  SELECT * INTO v_driver
  FROM public.enr_choferes
  WHERE session_token = trim(p_session_token)
    AND activo = true
    AND estado <> 'INACTIVO'
    AND (session_expires_at IS NULL OR session_expires_at > now())
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'expired', true, 'error', 'Sesión expirada.');
  END IF;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', a.id,
        'chofer_id', a.chofer_id,
        'chofer_nombre', a.chofer_nombre,
        'chofer_telefono', a.chofer_telefono,
        'placa', a.placa,
        'ruta_id', a.ruta_id,
        'zona_codigo', a.zona_codigo,
        'trayecto_label', a.trayecto_label,
        'motivo', a.motivo,
        'insumos_requeridos', a.insumos_requeridos,
        'detalle', a.detalle,
        'latitud', a.latitud,
        'longitud', a.longitud,
        'precision_m', a.precision_m,
        'gps_fuente', a.gps_fuente,
        'estado', a.estado,
        'auxilio_por_chofer', a.auxilio_por_chofer,
        'auxilio_por_placa', a.auxilio_por_placa,
        'auxilio_at', a.auxilio_at,
        'captured_at', a.captured_at,
        'created_at', a.created_at
      )
      ORDER BY a.created_at DESC
    ),
    '[]'::jsonb
  ) INTO v_alerts
  FROM public.enr_flota_sos_alertas a
  WHERE a.estado IN ('ACTIVA', 'EN_AUXILIO')
    AND a.created_at >= now() - interval '48 hours';

  RETURN jsonb_build_object('ok', true, 'alerts', v_alerts);
END;
$$;

-- ============================================================================
-- RPC 3 (Chofer): Responder a una alerta ("Voy en Camino" o "Resuelta/Cancelada")
-- ============================================================================
CREATE OR REPLACE FUNCTION public.enr_driver_respond_sos(
  p_session_token text,
  p_alert_id bigint,
  p_action text DEFAULT 'EN_AUXILIO',
  p_placa text DEFAULT ''
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_driver public.enr_choferes%ROWTYPE;
  v_alert public.enr_flota_sos_alertas%ROWTYPE;
  v_action text := upper(trim(COALESCE(p_action, 'EN_AUXILIO')));
BEGIN
  IF p_session_token IS NULL OR length(trim(p_session_token)) < 24 THEN
    RETURN jsonb_build_object('ok', false, 'expired', true, 'error', 'Sesión no válida.');
  END IF;

  SELECT * INTO v_driver
  FROM public.enr_choferes
  WHERE session_token = trim(p_session_token)
    AND activo = true
    AND estado <> 'INACTIVO'
    AND (session_expires_at IS NULL OR session_expires_at > now())
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'expired', true, 'error', 'Sesión expirada.');
  END IF;

  SELECT * INTO v_alert FROM public.enr_flota_sos_alertas WHERE id = p_alert_id LIMIT 1;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Alerta SOS no encontrada.');
  END IF;

  IF v_action = 'EN_AUXILIO' THEN
    UPDATE public.enr_flota_sos_alertas
    SET estado = 'EN_AUXILIO',
        auxilio_por_chofer = v_driver.nombre,
        auxilio_por_placa = COALESCE(NULLIF(upper(trim(p_placa)), ''), COALESCE(v_driver.placa_habitual, '')),
        auxilio_at = now(),
        updated_at = now()
    WHERE id = p_alert_id
      AND estado IN ('ACTIVA', 'EN_AUXILIO');
  ELSIF v_action IN ('RESUELTA', 'CANCELADA') THEN
    IF v_alert.chofer_id IS DISTINCT FROM v_driver.id AND upper(trim(v_alert.auxilio_por_chofer)) <> upper(trim(v_driver.nombre)) THEN
      RETURN jsonb_build_object('ok', false, 'error', 'Solo el chofer que activó la alerta o quien lo auxilia puede cerrarla.');
    END IF;
    UPDATE public.enr_flota_sos_alertas
    SET estado = v_action,
        resuelta_por = v_driver.nombre,
        resuelta_at = now(),
        updated_at = now()
    WHERE id = p_alert_id;
  ELSE
    RETURN jsonb_build_object('ok', false, 'error', 'Acción SOS no reconocida.');
  END IF;

  RETURN jsonb_build_object('ok', true, 'estado', v_action);
END;
$$;

REVOKE ALL ON FUNCTION public.enr_driver_trigger_sos(text, text, text, text, double precision, double precision, integer, text, text, bigint, text, text, timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.enr_driver_trigger_sos(text, text, text, text, double precision, double precision, integer, text, text, bigint, text, text, timestamptz) TO anon, authenticated;

REVOKE ALL ON FUNCTION public.enr_driver_list_sos_alerts(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.enr_driver_list_sos_alerts(text) TO anon, authenticated;

REVOKE ALL ON FUNCTION public.enr_driver_respond_sos(text, bigint, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.enr_driver_respond_sos(text, bigint, text, text) TO anon, authenticated;
