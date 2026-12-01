-- ============================================================================
-- ENRUTADOR CODIZULCA â€” MIGRACIÃ“N 009:
--   EVIDENCIA FOTOGRÃFICA LIGERA EN LA NUBE (MÃX. 3 FOTOS) PARA INCIDENCIAS
--   DE CHOFERES â€” CERO SOBRECARGA EN POSTGRESQL (ALMACENAMIENTO EN STORAGE)
-- ============================================================================
-- Seguro con RLS:
--   - No toca ninguna de las 19 tablas legadas de Incidencias Codizulca.
--   - Las fotos van directo al bucket dedicado `enr-incidencias-fotos` con
--     lÃ­mite estricto de 256 KB por foto y solo formatos ligeros WebP/JPEG.
--   - PostgreSQL guarda Ãºnicamente las 3 URLs ligeras en `foto_urls text[]`.
-- ============================================================================

-- 1. Bucket ligero en Supabase Storage (mÃ¡x. 256 KB por imagen, WebP/JPEG)
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'enr-incidencias-fotos',
  'enr-incidencias-fotos',
  true,
  262144,
  ARRAY['image/jpeg', 'image/webp']
)
ON CONFLICT (id) DO UPDATE
SET public = EXCLUDED.public,
    file_size_limit = EXCLUDED.file_size_limit,
    allowed_mime_types = EXCLUDED.allowed_mime_types;

-- 2. PolÃ­ticas estrictas sobre el bucket de incidencias (sin sobreescritura ni borrado anÃ³nimo)
DROP POLICY IF EXISTS "enr_incidencias_fotos_public_read" ON storage.objects;
CREATE POLICY "enr_incidencias_fotos_public_read" ON storage.objects
  FOR SELECT TO public
  USING (bucket_id = 'enr-incidencias-fotos');

DROP POLICY IF EXISTS "enr_incidencias_fotos_driver_upload" ON storage.objects;
CREATE POLICY "enr_incidencias_fotos_driver_upload" ON storage.objects
  FOR INSERT TO anon, authenticated
  WITH CHECK (
    bucket_id = 'enr-incidencias-fotos'
    AND name LIKE 'rutas/%'
  );

DROP POLICY IF EXISTS "enr_incidencias_fotos_admin_delete" ON storage.objects;
CREATE POLICY "enr_incidencias_fotos_admin_delete" ON storage.objects
  FOR DELETE TO authenticated
  USING (
    bucket_id = 'enr-incidencias-fotos'
    AND (SELECT private.enr_current_role()) IN ('MASTER', 'COORDINADOR_RUTAS', 'SUPERVISOR_FLOTA')
  );

-- 3. Columna de URLs ligeras (mÃ¡ximo 3 fotos por incidencia) en enr_ruta_novedades
ALTER TABLE public.enr_ruta_novedades
  ADD COLUMN IF NOT EXISTS foto_urls text[] NOT NULL DEFAULT '{}';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'enr_ruta_novedades_foto_urls_max3_chk'
  ) THEN
    ALTER TABLE public.enr_ruta_novedades
      ADD CONSTRAINT enr_ruta_novedades_foto_urls_max3_chk
      CHECK (cardinality(foto_urls) <= 3);
  END IF;
END $$;

-- 4. Actualizar RPC de reporte de incidencias para aceptar hasta 3 URLs en la nube
-- Eliminar firma anterior de 8 argumentos para evitar sobrecarga ambigua en PostgreSQL
DROP FUNCTION IF EXISTS public.enr_driver_report_novedad(
  text, text, text, bigint, text, double precision, double precision, boolean
);

CREATE OR REPLACE FUNCTION public.enr_driver_report_novedad(
  p_token text,
  p_tipo_novedad text,
  p_descripcion text DEFAULT '',
  p_pedido_id bigint DEFAULT NULL,
  p_cliente text DEFAULT '',
  p_lat double precision DEFAULT NULL,
  p_lng double precision DEFAULT NULL,
  p_registrado_offline boolean DEFAULT false,
  p_foto_urls text[] DEFAULT '{}'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_route public.enr_rutas%ROWTYPE;
  v_ped public.enr_pedidos%ROWTYPE;
  v_clean_tipo text := upper(trim(COALESCE(p_tipo_novedad, 'OTRA')));
  v_clean_desc text := left(trim(COALESCE(p_descripcion, '')), 400);
  v_clean_cliente text := left(trim(COALESCE(p_cliente, '')), 180);
  v_valid_pedido_id bigint := NULL;
  v_has_coords boolean := (p_lat IS NOT NULL AND p_lng IS NOT NULL);
  v_clean_fotos text[] := '{}';
  v_inserted public.enr_ruta_novedades%ROWTYPE;
BEGIN
  IF p_token IS NULL OR length(trim(p_token)) < 16 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Enlace de ruta invÃ¡lido.');
  END IF;

  IF v_clean_tipo NOT IN (
    'CLIENTE_CERRADO',
    'DEVOLUCION_PARCIAL',
    'DEVOLUCION_TOTAL',
    'DIRECCION_ERRADA',
    'ESPERA_PROLONGADA',
    'FALLA_MECANICA',
    'TRAFICO_VIA',
    'OTRA'
  ) THEN
    v_clean_tipo := 'OTRA';
  END IF;

  IF v_has_coords AND (p_lat < 0 OR p_lat > 13.5 OR p_lng < -74.5 OR p_lng > -59.0) THEN
    v_has_coords := false;
  END IF;

  -- Validar y limitar a mÃ¡ximo 3 URLs ligeras HTTPS del almacenamiento en la nube
  IF p_foto_urls IS NOT NULL AND cardinality(p_foto_urls) > 0 THEN
    SELECT COALESCE(array_agg(u), '{}')
    INTO v_clean_fotos
    FROM (
      SELECT left(trim(raw_url), 500) AS u
      FROM unnest(p_foto_urls) AS raw_url
      WHERE raw_url IS NOT NULL
        AND trim(raw_url) ~ '^https?://'
      LIMIT 3
    ) sub;
  END IF;

  SELECT * INTO v_route
  FROM public.enr_rutas
  WHERE driver_token = trim(p_token)
    AND estado <> 'ANULADA'
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Ruta no encontrada o anulada.');
  END IF;

  IF p_pedido_id IS NOT NULL AND p_pedido_id > 0 THEN
    SELECT * INTO v_ped
    FROM public.enr_pedidos
    WHERE id = p_pedido_id AND ruta_id = v_route.id
    LIMIT 1;
    IF FOUND THEN
      v_valid_pedido_id := v_ped.id;
      IF v_clean_cliente = '' THEN
        v_clean_cliente := v_ped.cliente;
      END IF;
    END IF;
  END IF;

  INSERT INTO public.enr_ruta_novedades (
    ruta_id, pedido_id, cliente, chofer, tipo_novedad,
    descripcion, latitud, longitud, registrado_offline, foto_urls
  ) VALUES (
    v_route.id,
    v_valid_pedido_id,
    v_clean_cliente,
    COALESCE(v_route.chofer, ''),
    v_clean_tipo,
    v_clean_desc,
    CASE WHEN v_has_coords THEN round(p_lat::numeric, 6)::double precision ELSE NULL END,
    CASE WHEN v_has_coords THEN round(p_lng::numeric, 6)::double precision ELSE NULL END,
    COALESCE(p_registrado_offline, false),
    v_clean_fotos
  )
  RETURNING * INTO v_inserted;

  RETURN jsonb_build_object(
    'ok', true,
    'novedad', jsonb_build_object(
      'id', v_inserted.id,
      'pedido_id', v_inserted.pedido_id,
      'cliente', v_inserted.cliente,
      'tipo_novedad', v_inserted.tipo_novedad,
      'descripcion', v_inserted.descripcion,
      'registrado_offline', v_inserted.registrado_offline,
      'foto_urls', COALESCE(v_inserted.foto_urls, '{}'::text[]),
      'created_at', v_inserted.created_at
    )
  );
END;
$$;

REVOKE ALL ON FUNCTION public.enr_driver_report_novedad(text, text, text, bigint, text, double precision, double precision, boolean, text[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.enr_driver_report_novedad(text, text, text, bigint, text, double precision, double precision, boolean, text[]) TO anon, authenticated, service_role;

-- 5. Actualizar enr_driver_get_route para devolver tambiÃ©n foto_urls de cada novedad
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
    RETURN jsonb_build_object('ok', false, 'error', 'Enlace de ruta invÃ¡lido.');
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
        'foto_urls', COALESCE(n.foto_urls, '{}'::text[]),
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

-- ============================================================================
-- ENRUTADOR CODIZULCA â€” MIGRACIÃ“N 010:
--   REPORTE LIGERO DE REPUESTOS Y CAMBIOS RECIENTES DESDE APP DE CHOFERES
--   Sincroniza directo a Flota -> Gastos Operativos -> Repuestos (para descarte
--   rÃ¡pido de fallas recurrentes, ej. base de motor reciÃ©n cambiada).
-- ============================================================================
-- Seguro con RLS:
--   - No toca ninguna de las 19 tablas legadas de Incidencias Codizulca.
--   - Mantiene enr_flota_repuestos bloqueada al rol anon; la App Chofer escribe
--     Ãºnicamente mediante RPC SECURITY DEFINER validado por driver_token.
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
    RETURN jsonb_build_object('ok', false, 'error', 'Enlace de ruta invÃ¡lido.');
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
    trim(concat_ws(' Â· ', CASE WHEN p_cambio_reciente THEN '[CAMBIO RECIENTE / DESCARTE]' ELSE NULL END, NULLIF(v_obs_reciente, ''), NULLIF(v_notas, ''))),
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

