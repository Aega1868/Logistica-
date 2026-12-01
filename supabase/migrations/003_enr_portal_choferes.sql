-- ============================================================================
-- ENRUTADOR CODIZULCA — MIGRACIÓN 003: APP OFFLINE DE CHOFERES Y GPS ÚNICO
-- ============================================================================
-- Seguro con RLS: las tablas enr_* siguen 100% cerradas a anon.
-- Los choferes acceden ÚNICAMENTE vía funciones RPC SECURITY DEFINER controladas.
-- Evita recargar la BD: al verificar un cliente una vez, gps_verificado_chofer
-- queda en TRUE y en próximas visitas ya no solicita re-enviar coordenadas.
-- ============================================================================

-- 1. Marca de verificación GPS única en la cartera maestra de clientes
ALTER TABLE public.enr_clientes_ubicacion
  ADD COLUMN IF NOT EXISTS gps_verificado_chofer boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS gps_verificado_at timestamptz;

-- 2. Token único por ruta para acceso externo móvil del chofer
ALTER TABLE public.enr_rutas
  ADD COLUMN IF NOT EXISTS driver_token text;

UPDATE public.enr_rutas
SET driver_token = encode(gen_random_bytes(16), 'hex')
WHERE driver_token IS NULL;

ALTER TABLE public.enr_rutas
  ALTER COLUMN driver_token SET DEFAULT encode(gen_random_bytes(16), 'hex');

CREATE UNIQUE INDEX IF NOT EXISTS enr_rutas_driver_token_uidx
  ON public.enr_rutas (driver_token);

-- 3. Columnas compactas de entrega y validación GPS por pedido
ALTER TABLE public.enr_pedidos
  ADD COLUMN IF NOT EXISTS gps_lat_llegada double precision,
  ADD COLUMN IF NOT EXISTS gps_lng_llegada double precision,
  ADD COLUMN IF NOT EXISTS gps_distancia_m integer,
  ADD COLUMN IF NOT EXISTS gps_estado text NOT NULL DEFAULT 'PENDIENTE'
    CHECK (gps_estado IN ('PENDIENTE', 'VALIDADO', 'ACTUALIZADO', 'OMITIDO_YA_VERIFICADO')),
  ADD COLUMN IF NOT EXISTS gps_validado_at timestamptz;

-- 4. RPC: lista solo rutas activas del día/en curso para el selector móvil (?chofer=app)
CREATE OR REPLACE FUNCTION public.enr_driver_list_active_routes()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_routes jsonb;
BEGIN
  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'driver_token', r.driver_token,
        'codigo_registro', r.codigo_registro,
        'codigo_sim', r.codigo_sim,
        'fecha_despacho', r.fecha_despacho,
        'zona_codigo', r.zona_codigo,
        'camion_placa', r.camion_placa,
        'chofer', r.chofer,
        'perfil_termico', r.perfil_termico,
        'total_pedidos', r.total_pedidos,
        'total_clientes', r.total_clientes,
        'total_cajas', r.total_cajas,
        'peso_total_kg', r.peso_total_kg,
        'estado', r.estado
      )
      ORDER BY r.fecha_despacho DESC, r.created_at DESC
    ),
    '[]'::jsonb
  ) INTO v_routes
  FROM public.enr_rutas r
  WHERE r.estado IN ('CONFIRMADA', 'EN_RUTA')
    AND r.driver_token IS NOT NULL;

  RETURN jsonb_build_object('ok', true, 'routes', v_routes);
END;
$$;

-- 5. RPC: entrega el croquis y paradas ÚNICAMENTE de la ruta del token
CREATE OR REPLACE FUNCTION public.enr_driver_get_route(p_token text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_route public.enr_rutas%ROWTYPE;
  v_stops jsonb;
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

  RETURN jsonb_build_object(
    'ok', true,
    'route', jsonb_build_object(
      'id', v_route.id,
      'codigo_registro', v_route.codigo_registro,
      'codigo_sim', v_route.codigo_sim,
      'fecha_despacho', v_route.fecha_despacho,
      'zona_codigo', v_route.zona_codigo,
      'camion_placa', v_route.camion_placa,
      'chofer', v_route.chofer,
      'coordinador', v_route.coordinador,
      'perfil_termico', v_route.perfil_termico,
      'total_pedidos', v_route.total_pedidos,
      'total_clientes', v_route.total_clientes,
      'total_cajas', v_route.total_cajas,
      'peso_total_kg', v_route.peso_total_kg,
      'estado', v_route.estado,
      'notas', v_route.notas
    ),
    'stops', v_stops
  );
END;
$$;

-- 6. RPC: check-in de entrega (online o sincronizado desde cola offline) + GPS único
CREATE OR REPLACE FUNCTION public.enr_driver_checkin_gps(
  p_token text,
  p_pedido_id bigint,
  p_lat double precision DEFAULT NULL,
  p_lng double precision DEFAULT NULL,
  p_update_master boolean DEFAULT true,
  p_mark_delivered boolean DEFAULT true
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_route public.enr_rutas%ROWTYPE;
  v_ped public.enr_pedidos%ROWTYPE;
  v_client public.enr_clientes_ubicacion%ROWTYPE;
  v_dist_m integer := NULL;
  v_gps_estado text := 'OMITIDO_YA_VERIFICADO';
  v_client_updated boolean := false;
  v_has_coords boolean := (p_lat IS NOT NULL AND p_lng IS NOT NULL);
BEGIN
  IF p_token IS NULL OR length(trim(p_token)) < 16 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Token inválido.');
  END IF;

  IF v_has_coords AND (p_lat < 0 OR p_lat > 13.5 OR p_lng < -74.5 OR p_lng > -59.0) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Coordenadas GPS fuera de rango válido.');
  END IF;

  SELECT * INTO v_route
  FROM public.enr_rutas
  WHERE driver_token = trim(p_token)
    AND estado <> 'ANULADA'
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Ruta no válida o anulada.');
  END IF;

  SELECT * INTO v_ped
  FROM public.enr_pedidos
  WHERE id = p_pedido_id AND ruta_id = v_route.id
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Pedido no pertenece a esta ruta.');
  END IF;

  SELECT * INTO v_client
  FROM public.enr_clientes_ubicacion c
  WHERE (v_ped.cod_cliente <> '' AND ltrim(c.cod_cliente, '0') = ltrim(v_ped.cod_cliente, '0'))
     OR upper(trim(c.cliente)) = upper(trim(v_ped.cliente))
  ORDER BY (c.gps_verificado_chofer IS TRUE) DESC, (c.latitud IS NOT NULL) DESC, c.id ASC
  LIMIT 1;

  -- Si el cliente YA estaba verificado por chofer anteriormente, NO sobreescribimos ni duplicamos GPS
  IF FOUND AND v_client.gps_verificado_chofer IS TRUE THEN
    v_gps_estado := 'OMITIDO_YA_VERIFICADO';
  ELSIF v_has_coords THEN
    IF FOUND THEN
      IF v_client.latitud IS NOT NULL AND v_client.longitud IS NOT NULL THEN
        v_dist_m := round(
          6371000 * 2 * asin(
            sqrt(
              power(sin(radians((p_lat - v_client.latitud) / 2)), 2) +
              cos(radians(v_client.latitud)) * cos(radians(p_lat)) *
              power(sin(radians((p_lng - v_client.longitud) / 2)), 2)
            )
          )
        )::integer;

        IF v_dist_m <= 150 THEN
          UPDATE public.enr_clientes_ubicacion
          SET gps_verificado_chofer = true,
              gps_verificado_at = now(),
              updated_at = now()
          WHERE id = v_client.id;
          v_gps_estado := 'VALIDADO';
        ELSIF p_update_master THEN
          UPDATE public.enr_clientes_ubicacion
          SET latitud = round(p_lat::numeric, 6)::double precision,
              longitud = round(p_lng::numeric, 6)::double precision,
              gps_verificado_chofer = true,
              gps_verificado_at = now(),
              updated_at = now()
          WHERE id = v_client.id;
          v_gps_estado := 'ACTUALIZADO';
          v_client_updated := true;
        ELSE
          v_gps_estado := 'VALIDADO';
        END IF;
      ELSE
        UPDATE public.enr_clientes_ubicacion
        SET latitud = round(p_lat::numeric, 6)::double precision,
            longitud = round(p_lng::numeric, 6)::double precision,
            gps_verificado_chofer = true,
            gps_verificado_at = now(),
            updated_at = now()
        WHERE id = v_client.id;
        v_gps_estado := 'ACTUALIZADO';
        v_client_updated := true;
      END IF;
    ELSIF p_update_master THEN
      INSERT INTO public.enr_clientes_ubicacion (
        rif_cedula, cod_cliente, cliente, cliente_norm, tipo_cliente,
        vendedor, telefono, estado_geo, municipio, zona_codigo,
        latitud, longitud, gps_verificado_chofer, gps_verificado_at
      ) VALUES (
        '', COALESCE(v_ped.cod_cliente, ''), v_ped.cliente,
        upper(regexp_replace(v_ped.cliente, '[^A-Za-z0-9]+', ' ', 'g')),
        'Ruta GPS', COALESCE(v_ped.vendedor, ''), '', 'Zulia',
        COALESCE(v_ped.ciudad, ''), COALESCE(v_ped.zona_codigo, 'Z-99'),
        round(p_lat::numeric, 6)::double precision,
        round(p_lng::numeric, 6)::double precision,
        true, now()
      );
      v_gps_estado := 'ACTUALIZADO';
      v_client_updated := true;
    END IF;
  END IF;

  UPDATE public.enr_pedidos
  SET gps_lat_llegada = CASE WHEN v_has_coords AND v_gps_estado <> 'OMITIDO_YA_VERIFICADO' THEN round(p_lat::numeric, 6)::double precision ELSE gps_lat_llegada END,
      gps_lng_llegada = CASE WHEN v_has_coords AND v_gps_estado <> 'OMITIDO_YA_VERIFICADO' THEN round(p_lng::numeric, 6)::double precision ELSE gps_lng_llegada END,
      gps_distancia_m = COALESCE(v_dist_m, gps_distancia_m),
      gps_estado = v_gps_estado,
      gps_validado_at = now(),
      estado = CASE WHEN p_mark_delivered THEN 'ENTREGADO' ELSE estado END
  WHERE id = v_ped.id;

  RETURN jsonb_build_object(
    'ok', true,
    'gps_estado', v_gps_estado,
    'distance_m', v_dist_m,
    'client_updated', v_client_updated,
    'already_verified', (v_gps_estado = 'OMITIDO_YA_VERIFICADO')
  );
END;
$$;

REVOKE ALL ON FUNCTION public.enr_driver_list_active_routes() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.enr_driver_list_active_routes() TO anon, authenticated;

REVOKE ALL ON FUNCTION public.enr_driver_get_route(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.enr_driver_get_route(text) TO anon, authenticated;

REVOKE ALL ON FUNCTION public.enr_driver_checkin_gps(text, bigint, double precision, double precision, boolean, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.enr_driver_checkin_gps(text, bigint, double precision, double precision, boolean, boolean) TO anon, authenticated;
