-- ============================================================================
-- ENRUTADOR CODIZULCA — MIGRACIÓN 006: HOLOGRAMA VISUAL DE CAUCHOS + FOTO IA
--   1. Extiende enr_flota_cauchos con diagnóstico IA, vida restante %, patrón
--      de desgaste, aptitud foránea y miniatura ultraligera (<= 120 KB)
--   2. RPC seguro enr_driver_report_tire_inspection para que el chofer suba
--      la foto/análisis desde la App Móvil directo a la posición exacta en Flota
-- ============================================================================
-- Seguro con RLS:
--   - No toca ninguna de las 19 tablas legadas de Incidencias Codizulca.
--   - Mantiene enr_flota_cauchos bloqueada al rol anon; la App Chofer escribe
--     únicamente a través del RPC SECURITY DEFINER validado por driver_token.
-- ============================================================================

ALTER TABLE public.enr_flota_cauchos
  ADD COLUMN IF NOT EXISTS foto_thumb text,
  ADD COLUMN IF NOT EXISTS vida_restante_pct integer
    CHECK (vida_restante_pct IS NULL OR (vida_restante_pct >= 0 AND vida_restante_pct <= 100)),
  ADD COLUMN IF NOT EXISTS patron_desgaste text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS riesgo_foranea text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS diagnostico_ia text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS origen text NOT NULL DEFAULT 'SUPERVISOR'
    CHECK (origen IN ('CHOFER_APP', 'SUPERVISOR')),
  ADD COLUMN IF NOT EXISTS inspeccionado_por text NOT NULL DEFAULT '';

-- Límite de tamaño de miniatura para proteger almacenamiento de PostgreSQL (~15-35 KB típico)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'enr_flota_cauchos_foto_thumb_len_chk'
  ) THEN
    ALTER TABLE public.enr_flota_cauchos
      ADD CONSTRAINT enr_flota_cauchos_foto_thumb_len_chk
      CHECK (foto_thumb IS NULL OR char_length(foto_thumb) <= 120000);
  END IF;
END $$;

-- RPC: Chofer reporta inspección visual/IA de caucho en su posición exacta -> sincroniza con Flota
CREATE OR REPLACE FUNCTION public.enr_driver_report_tire_inspection(
  p_token text,
  p_posicion text,
  p_profundidad_mm numeric DEFAULT NULL,
  p_vida_restante_pct integer DEFAULT NULL,
  p_estado text DEFAULT 'OPTIMO',
  p_patron_desgaste text DEFAULT '',
  p_riesgo_foranea text DEFAULT '',
  p_diagnostico_ia text DEFAULT '',
  p_foto_thumb text DEFAULT NULL,
  p_notas text DEFAULT ''
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_route public.enr_rutas%ROWTYPE;
  v_truck_km integer := 0;
  v_pos text := upper(trim(COALESCE(p_posicion, '')));
  v_estado text := upper(trim(COALESCE(p_estado, 'OPTIMO')));
  v_vida integer := CASE
    WHEN p_vida_restante_pct IS NOT NULL THEN LEAST(100, GREATEST(0, p_vida_restante_pct))
    ELSE NULL
  END;
  v_mm numeric(4,1) := CASE
    WHEN p_profundidad_mm IS NOT NULL THEN LEAST(20.0, GREATEST(0.5, round(p_profundidad_mm::numeric, 1)))
    ELSE NULL
  END;
  v_thumb text := CASE
    WHEN p_foto_thumb IS NOT NULL AND char_length(p_foto_thumb) <= 120000 THEN p_foto_thumb
    ELSE NULL
  END;
  v_existing_id bigint := NULL;
  v_saved_id bigint := NULL;
BEGIN
  IF p_token IS NULL OR length(trim(p_token)) < 16 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Enlace de ruta inválido.');
  END IF;

  IF v_pos NOT IN (
    'DELANTERO_IZQ',
    'DELANTERO_DER',
    'TRASERO_IZQ_EXT',
    'TRASERO_IZQ_INT',
    'TRASERO_DER_EXT',
    'TRASERO_DER_INT',
    'REPUESTO'
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Posición de caucho inválida.');
  END IF;

  IF v_estado NOT IN ('OPTIMO', 'ATENCION', 'CAMBIO_URGENTE', 'REEMPLAZADO') THEN
    v_estado := 'OPTIMO';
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

  -- Actualizar el caucho activo en esa posición (o crear uno nuevo si no existe)
  SELECT id INTO v_existing_id
  FROM public.enr_flota_cauchos
  WHERE placa = v_route.camion_placa
    AND posicion = v_pos
    AND estado <> 'REEMPLAZADO'
  ORDER BY updated_at DESC, id DESC
  LIMIT 1;

  IF v_existing_id IS NOT NULL THEN
    UPDATE public.enr_flota_cauchos
    SET km_actual_ref = GREATEST(km_actual_ref, v_truck_km),
        profundidad_mm = COALESCE(v_mm, profundidad_mm),
        vida_restante_pct = COALESCE(v_vida, vida_restante_pct),
        estado = v_estado,
        patron_desgaste = left(trim(COALESCE(p_patron_desgaste, '')), 60),
        riesgo_foranea = left(trim(COALESCE(p_riesgo_foranea, '')), 40),
        diagnostico_ia = left(trim(COALESCE(p_diagnostico_ia, '')), 500),
        foto_thumb = COALESCE(v_thumb, foto_thumb),
        origen = 'CHOFER_APP',
        inspeccionado_por = left(COALESCE(v_route.chofer, 'CHOFER'), 120),
        notas = CASE
          WHEN trim(COALESCE(p_notas, '')) <> '' THEN left(trim(p_notas), 400)
          ELSE notas
        END,
        updated_at = now()
    WHERE id = v_existing_id
    RETURNING id INTO v_saved_id;
  ELSE
    INSERT INTO public.enr_flota_cauchos (
      placa, posicion, marca_medida, fecha_instalacion,
      km_instalacion, vida_util_km, km_actual_ref, profundidad_mm,
      vida_restante_pct, patron_desgaste, riesgo_foranea, diagnostico_ia,
      foto_thumb, origen, inspeccionado_por, estado, notas
    ) VALUES (
      v_route.camion_placa,
      v_pos,
      'Inspección Móvil',
      current_date,
      CASE
        WHEN v_vida IS NOT NULL THEN GREATEST(0, v_truck_km - round(((100 - v_vida)::numeric / 100) * 60000)::integer)
        ELSE v_truck_km
      END,
      60000,
      v_truck_km,
      v_mm,
      v_vida,
      left(trim(COALESCE(p_patron_desgaste, '')), 60),
      left(trim(COALESCE(p_riesgo_foranea, '')), 40),
      left(trim(COALESCE(p_diagnostico_ia, '')), 500),
      v_thumb,
      'CHOFER_APP',
      left(COALESCE(v_route.chofer, 'CHOFER'), 120),
      v_estado,
      left(trim(COALESCE(p_notas, '')), 400)
    )
    RETURNING id INTO v_saved_id;
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'caucho_id', v_saved_id,
    'placa', v_route.camion_placa,
    'posicion', v_pos,
    'vida_restante_pct', v_vida,
    'estado', v_estado
  );
END;
$$;

REVOKE ALL ON FUNCTION
  public.enr_driver_report_tire_inspection(text, text, numeric, integer, text, text, text, text, text, text)
FROM PUBLIC;

GRANT EXECUTE ON FUNCTION
  public.enr_driver_report_tire_inspection(text, text, numeric, integer, text, text, text, text, text, text)
TO anon, authenticated, service_role;

-- Actualizar enr_driver_get_route para devolver especificaciones exactas del chasis al Holograma móvil
CREATE OR REPLACE FUNCTION public.enr_driver_get_route(p_token text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_route public.enr_rutas%ROWTYPE;
  v_stops jsonb;
  v_novedades jsonb;
  v_truck_km integer := 0;
  v_truck_class text := '5TON FRIO';
  v_truck_vehiculo text := '';
  v_truck_carroceria text := 'CAVA';
  v_truck_clase text := 'CAMION';
  v_truck_cap integer := 5000;
BEGIN
  IF p_token IS NULL OR length(trim(p_token)) < 16 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Enlace de ruta inválido.');
  END IF;

  SELECT * INTO v_route
  FROM public.enr_rutas
  WHERE driver_token = trim(p_token)
    AND estado <> 'ANULADA'
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Ruta no encontrada o anulada.');
  END IF;

  IF v_route.camion_placa IS NOT NULL THEN
    SELECT
      COALESCE(km_actual, 0),
      COALESCE(clasificacion, '5TON FRIO'),
      COALESCE(vehiculo, ''),
      COALESCE(carroceria, 'CAVA'),
      COALESCE(clase, 'CAMION'),
      COALESCE(capacidad_kg, 5000)
    INTO v_truck_km, v_truck_class, v_truck_vehiculo, v_truck_carroceria, v_truck_clase, v_truck_cap
    FROM public.enr_flota_camiones
    WHERE placa = v_route.camion_placa
    LIMIT 1;
  END IF;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'pedido_id', p.id,
        'nro_pedido', p.nro_pedido,
        'cod_cliente', p.cod_cliente,
        'cliente', p.cliente,
        'ciudad', p.ciudad,
        'zona_codigo', p.zona_codigo,
        'cajas', p.cajas,
        'peso_kg', p.peso_kg,
        'perfil_termico', p.perfil_termico,
        'orden_lifo', p.orden_lifo,
        'estado', p.estado,
        'gps_estado', p.gps_estado,
        'gps_lat_llegada', p.gps_lat_llegada,
        'gps_lng_llegada', p.gps_lng_llegada,
        'gps_distancia_m', p.gps_distancia_m,
        'gps_validado_at', p.gps_validado_at,
        'cliente_ubicacion_id', cl.id,
        'gps_verificado_chofer', COALESCE(cl.gps_verificado_chofer, false),
        'telefono', COALESCE(cl.telefono, ''),
        'rif_cedula', COALESCE(cl.rif_cedula, ''),
        'latitud', COALESCE(cl.latitud, cz.latitud),
        'longitud', COALESCE(cl.longitud, cz.longitud),
        'gps_source', CASE
          WHEN cl.latitud IS NOT NULL AND cl.longitud IS NOT NULL THEN 'CLIENT_GPS'
          WHEN cz.latitud IS NOT NULL AND cz.longitud IS NOT NULL THEN 'CITY_FALLBACK'
          ELSE 'NONE'
        END
      )
      ORDER BY COALESCE(p.orden_lifo, 0) DESC, p.id ASC
    ),
    '[]'::jsonb
  ) INTO v_stops
  FROM public.enr_pedidos p
  LEFT JOIN LATERAL (
    SELECT c.id, c.latitud, c.longitud, c.telefono, c.rif_cedula, c.gps_verificado_chofer
    FROM public.enr_clientes_ubicacion c
    WHERE (p.cod_cliente <> '' AND ltrim(c.cod_cliente, '0') = ltrim(p.cod_cliente, '0'))
       OR upper(trim(c.cliente)) = upper(trim(p.cliente))
    ORDER BY (c.gps_verificado_chofer IS TRUE) DESC, (c.latitud IS NOT NULL) DESC, c.id ASC
    LIMIT 1
  ) cl ON true
  LEFT JOIN LATERAL (
    SELECT z.latitud, z.longitud
    FROM public.enr_ciudades_zonas z
    WHERE upper(trim(z.clave_ciudad)) = upper(trim(p.ciudad))
       OR upper(trim(z.ciudad_mostrar)) = upper(trim(p.ciudad))
    LIMIT 1
  ) cz ON true
  WHERE p.ruta_id = v_route.id;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', n.id,
        'pedido_id', n.pedido_id,
        'cliente', n.cliente,
        'tipo_novedad', n.tipo_novedad,
        'descripcion', n.descripcion,
        'registrado_offline', n.registrado_offline,
        'created_at', n.created_at
      )
      ORDER BY n.created_at DESC
    ),
    '[]'::jsonb
  ) INTO v_novedades
  FROM public.enr_ruta_novedades n
  WHERE n.ruta_id = v_route.id;

  RETURN jsonb_build_object(
    'ok', true,
    'route', jsonb_build_object(
      'id', v_route.id,
      'driver_token', v_route.driver_token,
      'codigo_registro', v_route.codigo_registro,
      'codigo_sim', v_route.codigo_sim,
      'fecha_despacho', v_route.fecha_despacho,
      'zona_codigo', v_route.zona_codigo,
      'camion_placa', v_route.camion_placa,
      'chofer_id', v_route.chofer_id,
      'chofer', v_route.chofer,
      'coordinador', v_route.coordinador,
      'perfil_termico', v_route.perfil_termico,
      'total_pedidos', v_route.total_pedidos,
      'total_clientes', v_route.total_clientes,
      'total_cajas', v_route.total_cajas,
      'peso_total_kg', v_route.peso_total_kg,
      'estado', v_route.estado,
      'aceptada_chofer', v_route.aceptada_chofer,
      'aceptada_at', v_route.aceptada_at,
      'km_salida', v_route.km_salida,
      'litros_salida', v_route.litros_salida,
      'tipo_combustible', v_route.tipo_combustible,
      'km_regreso', v_route.km_regreso,
      'litros_recargados', v_route.litros_recargados,
      'regreso_at', v_route.regreso_at,
      'trayecto_label', v_route.trayecto_label,
      'truck_km_actual', v_truck_km,
      'truck_clasificacion', v_truck_class,
      'truck_vehiculo', v_truck_vehiculo,
      'truck_carroceria', v_truck_carroceria,
      'truck_clase', v_truck_clase,
      'truck_capacidad_kg', v_truck_cap,
      'notas', v_route.notas
    ),
    'stops', v_stops,
    'novedades', v_novedades
  );
END;
$$;

REVOKE ALL ON FUNCTION public.enr_driver_get_route(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.enr_driver_get_route(text) TO anon, authenticated, service_role;

