-- ============================================================================
-- ENRUTADOR CODIZULCA - SCRIPT UNIFICADO (MIGRACIONES 006 + 007 + 008)
-- Incluye: Cauchos Foto IA + Holograma | Inventario de Repuestos con Descuento |
--          Red Nacional de Auxilio SOS / Boton de Panico Offline
-- Ejecutar UNA sola vez en Supabase SQL Editor (Proyecto: Incidencias Codizulca)
-- ============================================================================

-- ============================================================================
-- ENRUTADOR CODIZULCA â€” MIGRACIÃ“N 006: HOLOGRAMA VISUAL DE CAUCHOS + FOTO IA
--   1. Extiende enr_flota_cauchos con diagnÃ³stico IA, vida restante %, patrÃ³n
--      de desgaste, aptitud forÃ¡nea y miniatura ultraligera (<= 120 KB)
--   2. RPC seguro enr_driver_report_tire_inspection para que el chofer suba
--      la foto/anÃ¡lisis desde la App MÃ³vil directo a la posiciÃ³n exacta en Flota
-- ============================================================================
-- Seguro con RLS:
--   - No toca ninguna de las 19 tablas legadas de Incidencias Codizulca.
--   - Mantiene enr_flota_cauchos bloqueada al rol anon; la App Chofer escribe
--     Ãºnicamente a travÃ©s del RPC SECURITY DEFINER validado por driver_token.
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

-- LÃ­mite de tamaÃ±o de miniatura para proteger almacenamiento de PostgreSQL (~15-35 KB tÃ­pico)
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

-- RPC: Chofer reporta inspecciÃ³n visual/IA de caucho en su posiciÃ³n exacta -> sincroniza con Flota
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
    RETURN jsonb_build_object('ok', false, 'error', 'Enlace de ruta invÃ¡lido.');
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
    RETURN jsonb_build_object('ok', false, 'error', 'PosiciÃ³n de caucho invÃ¡lida.');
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

  -- Actualizar el caucho activo en esa posiciÃ³n (o crear uno nuevo si no existe)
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
      'InspecciÃ³n MÃ³vil',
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

-- Actualizar enr_driver_get_route para devolver especificaciones exactas del chasis al Holograma mÃ³vil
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
-- ENRUTADOR CODIZULCA â€” MIGRACIÃ“N 007:
--   INVENTARIO DE REPUESTOS EN FLOTA CON DESCUENTO AUTOMÃTICO POR CAMIÃ“N,
--   CONTROL DE VIDA ÃšTIL (KM + DÃAS) Y SOLICITUDES DE COMPRA EN TIEMPO REAL
-- ============================================================================
-- Seguro con RLS:
--   - No toca ninguna de las 19 tablas legadas de Incidencias Codizulca.
--   - Mantiene todas las tablas enr_* 100% cerradas al rol anon.
--   - Operaciones de instalaciÃ³n y entradas son atÃ³micas (FOR UPDATE) para
--     evitar stock negativo o desfaces de kardex.
-- ============================================================================

-- 1. CatÃ¡logo y Stock de AlmacÃ©n de Repuestos
CREATE TABLE IF NOT EXISTS public.enr_inventario_repuestos (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  codigo text NOT NULL UNIQUE,
  nombre text NOT NULL,
  categoria text NOT NULL CHECK (categoria IN (
    'ACEITE_FILTROS',
    'FRENOS',
    'TREN_DELANTERO',
    'BATERIA',
    'TRANSMISION',
    'MOTOR',
    'CAVA_REFRIGERACION',
    'ELECTRICO',
    'OTRO'
  )),
  marca text NOT NULL DEFAULT '',
  compatibilidad text NOT NULL DEFAULT 'UNIVERSAL',
  unidad_medida text NOT NULL DEFAULT 'UND'
    CHECK (unidad_medida IN ('UND', 'JUEGO', 'KIT', 'PAR', 'LITRO', 'GALON', 'CAJA')),
  stock_actual numeric(10,2) NOT NULL DEFAULT 0 CHECK (stock_actual >= 0),
  stock_minimo numeric(10,2) NOT NULL DEFAULT 2 CHECK (stock_minimo >= 0),
  vida_util_km_default integer NOT NULL DEFAULT 25000 CHECK (vida_util_km_default >= 0),
  vida_util_dias_default integer NOT NULL DEFAULT 180 CHECK (vida_util_dias_default >= 0),
  costo_unitario_usd numeric(10,2) NOT NULL DEFAULT 0 CHECK (costo_unitario_usd >= 0),
  proveedor_habitual text NOT NULL DEFAULT '',
  ubicacion_almacen text NOT NULL DEFAULT '',
  notas text NOT NULL DEFAULT '',
  activo boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS enr_inv_repuestos_cat_idx
  ON public.enr_inventario_repuestos (categoria, activo);

CREATE INDEX IF NOT EXISTS enr_inv_repuestos_stock_idx
  ON public.enr_inventario_repuestos (stock_actual, stock_minimo)
  WHERE activo = true;

DROP TRIGGER IF EXISTS trg_enr_inv_repuestos_touch ON public.enr_inventario_repuestos;
CREATE TRIGGER trg_enr_inv_repuestos_touch
  BEFORE UPDATE ON public.enr_inventario_repuestos
  FOR EACH ROW EXECUTE FUNCTION private.enr_touch_updated_at();

-- 2. Enlace opcional en enr_flota_repuestos hacia el inventario y vida Ãºtil en dÃ­as
ALTER TABLE public.enr_flota_repuestos
  ADD COLUMN IF NOT EXISTS inventario_id bigint REFERENCES public.enr_inventario_repuestos(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS cantidad_instalada numeric(10,2) NOT NULL DEFAULT 1 CHECK (cantidad_instalada > 0),
  ADD COLUMN IF NOT EXISTS vida_util_dias integer NOT NULL DEFAULT 180 CHECK (vida_util_dias >= 0);

CREATE INDEX IF NOT EXISTS enr_flota_repuestos_inv_idx
  ON public.enr_flota_repuestos (inventario_id)
  WHERE inventario_id IS NOT NULL;

-- 3. Kardex / Historial de Movimientos de Inventario (Entradas, Instalaciones, Ajustes)
CREATE TABLE IF NOT EXISTS public.enr_inventario_movimientos (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  inventario_id bigint NOT NULL REFERENCES public.enr_inventario_repuestos(id) ON DELETE CASCADE,
  repuesto_flota_id bigint REFERENCES public.enr_flota_repuestos(id) ON DELETE SET NULL,
  tipo text NOT NULL CHECK (tipo IN (
    'ENTRADA_COMPRA',
    'SALIDA_INSTALACION',
    'AJUSTE_POSITIVO',
    'AJUSTE_NEGATIVO',
    'DEVOLUCION'
  )),
  cantidad numeric(10,2) NOT NULL CHECK (cantidad > 0),
  stock_anterior numeric(10,2) NOT NULL DEFAULT 0,
  stock_nuevo numeric(10,2) NOT NULL DEFAULT 0,
  placa text REFERENCES public.enr_flota_camiones(placa) ON DELETE SET NULL,
  fecha date NOT NULL DEFAULT current_date,
  km_camion integer NOT NULL DEFAULT 0 CHECK (km_camion >= 0),
  vida_util_km integer NOT NULL DEFAULT 0 CHECK (vida_util_km >= 0),
  vida_util_dias integer NOT NULL DEFAULT 0 CHECK (vida_util_dias >= 0),
  costo_total_usd numeric(10,2) NOT NULL DEFAULT 0 CHECK (costo_total_usd >= 0),
  referencia text NOT NULL DEFAULT '',
  responsable text NOT NULL DEFAULT '',
  notas text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS enr_inv_mov_item_idx
  ON public.enr_inventario_movimientos (inventario_id, fecha DESC, id DESC);

CREATE INDEX IF NOT EXISTS enr_inv_mov_placa_idx
  ON public.enr_inventario_movimientos (placa, fecha DESC, id DESC)
  WHERE placa IS NOT NULL;

-- 4. Grants y RLS estrictos (cero acceso anon)
REVOKE ALL ON public.enr_inventario_repuestos, public.enr_inventario_movimientos FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.enr_inventario_repuestos, public.enr_inventario_movimientos
  TO authenticated, service_role;
GRANT USAGE, SELECT ON SEQUENCE
  public.enr_inventario_repuestos_id_seq,
  public.enr_inventario_movimientos_id_seq
TO authenticated, service_role;

ALTER TABLE public.enr_inventario_repuestos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.enr_inventario_movimientos ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE
  tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['enr_inventario_repuestos', 'enr_inventario_movimientos'] LOOP
    EXECUTE format('DROP POLICY IF EXISTS "%1$s_select" ON public.%1$I;', tbl);
    EXECUTE format($p$
      CREATE POLICY "%1$s_select" ON public.%1$I
        FOR SELECT TO authenticated
        USING ((SELECT private.enr_current_role()) IS NOT NULL);
    $p$, tbl);

    EXECUTE format('DROP POLICY IF EXISTS "%1$s_insert" ON public.%1$I;', tbl);
    EXECUTE format($p$
      CREATE POLICY "%1$s_insert" ON public.%1$I
        FOR INSERT TO authenticated
        WITH CHECK ((SELECT private.enr_current_role()) IN ('MASTER', 'SUPERVISOR_FLOTA', 'COORDINADOR_RUTAS'));
    $p$, tbl);

    EXECUTE format('DROP POLICY IF EXISTS "%1$s_update" ON public.%1$I;', tbl);
    EXECUTE format($p$
      CREATE POLICY "%1$s_update" ON public.%1$I
        FOR UPDATE TO authenticated
        USING ((SELECT private.enr_current_role()) IN ('MASTER', 'SUPERVISOR_FLOTA'))
        WITH CHECK ((SELECT private.enr_current_role()) IN ('MASTER', 'SUPERVISOR_FLOTA'));
    $p$, tbl);

    EXECUTE format('DROP POLICY IF EXISTS "%1$s_delete" ON public.%1$I;', tbl);
    EXECUTE format($p$
      CREATE POLICY "%1$s_delete" ON public.%1$I
        FOR DELETE TO authenticated
        USING ((SELECT private.enr_current_role()) = 'MASTER');
    $p$, tbl);
  END LOOP;
END $$;

-- 5. RPC AtÃ³mico: Instalar repuesto de inventario en un camiÃ³n (descuenta stock + crea registro + kardex)
CREATE OR REPLACE FUNCTION public.enr_instalar_repuesto_camion(
  p_inventario_id bigint,
  p_placa text,
  p_cantidad numeric DEFAULT 1,
  p_fecha date DEFAULT current_date,
  p_km_camion integer DEFAULT 0,
  p_vida_util_km integer DEFAULT NULL,
  p_vida_util_dias integer DEFAULT NULL,
  p_proveedor_taller text DEFAULT 'Taller Codizulca',
  p_responsable text DEFAULT '',
  p_notas text DEFAULT ''
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_role text := (SELECT private.enr_current_role());
  v_item public.enr_inventario_repuestos%ROWTYPE;
  v_placa_clean text := upper(trim(COALESCE(p_placa, '')));
  v_qty numeric(10,2) := round(COALESCE(p_cantidad, 1)::numeric, 2);
  v_prev_stock numeric(10,2);
  v_new_stock numeric(10,2);
  v_life_km integer;
  v_life_days integer;
  v_next_date date;
  v_cost_total numeric(10,2);
  v_part_id bigint;
  v_mov_id bigint;
BEGIN
  IF v_role IS NULL OR v_role NOT IN ('MASTER', 'SUPERVISOR_FLOTA', 'COORDINADOR_RUTAS') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Permiso insuficiente para instalar repuestos.');
  END IF;

  IF v_qty <= 0 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'La cantidad a instalar debe ser mayor a cero.');
  END IF;

  IF v_placa_clean = '' OR NOT EXISTS (SELECT 1 FROM public.enr_flota_camiones WHERE placa = v_placa_clean) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Placa de camiÃ³n no encontrada en la flota.');
  END IF;

  SELECT * INTO v_item
  FROM public.enr_inventario_repuestos
  WHERE id = p_inventario_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Repuesto no encontrado en el inventario.');
  END IF;

  IF v_item.stock_actual < v_qty THEN
    RETURN jsonb_build_object(
      'ok', false,
      'error', format('Stock insuficiente para %s (disponible: %s, solicitado: %s).', v_item.nombre, v_item.stock_actual, v_qty)
    );
  END IF;

  v_prev_stock := v_item.stock_actual;
  v_new_stock := v_prev_stock - v_qty;
  v_life_km := GREATEST(0, COALESCE(p_vida_util_km, v_item.vida_util_km_default, 25000));
  v_life_days := GREATEST(0, COALESCE(p_vida_util_dias, v_item.vida_util_dias_default, 180));
  v_next_date := CASE WHEN v_life_days > 0 THEN (COALESCE(p_fecha, current_date) + v_life_days) ELSE NULL END;
  v_cost_total := round((COALESCE(v_item.costo_unitario_usd, 0) * v_qty)::numeric, 2);

  -- 1) Descontar stock en almacÃ©n
  UPDATE public.enr_inventario_repuestos
  SET stock_actual = v_new_stock,
      updated_at = now()
  WHERE id = v_item.id;

  -- 2) Registrar repuesto instalado en el historial de la unidad (alimenta Preventivo Anti-Varadas)
  INSERT INTO public.enr_flota_repuestos (
    placa, categoria, repuesto, fecha_cambio, km_ultimo_cambio,
    intervalo_km, proxima_fecha, costo_usd, proveedor_taller,
    estado, notas, inventario_id, cantidad_instalada, vida_util_dias
  ) VALUES (
    v_placa_clean,
    v_item.categoria,
    CASE
      WHEN v_qty > 1 THEN format('%s (x%s %s)', v_item.nombre, trim(trailing '0' from trim(trailing '.' from v_qty::text)), v_item.unidad_medida)
      ELSE v_item.nombre
    END,
    COALESCE(p_fecha, current_date),
    GREATEST(0, COALESCE(p_km_camion, 0)),
    v_life_km,
    v_next_date,
    v_cost_total,
    COALESCE(NULLIF(trim(p_proveedor_taller), ''), 'Taller Codizulca'),
    'VIGENTE',
    trim(concat_ws(' Â· ', format('SKU %s', v_item.codigo), NULLIF(trim(v_item.marca), ''), NULLIF(trim(p_notas), ''))),
    v_item.id,
    v_qty,
    v_life_days
  )
  RETURNING id INTO v_part_id;

  -- 3) Actualizar odÃ³metro de la unidad si el km informado es mayor
  IF COALESCE(p_km_camion, 0) > 0 THEN
    UPDATE public.enr_flota_camiones
    SET km_actual = GREATEST(km_actual, p_km_camion),
        updated_at = now()
    WHERE placa = v_placa_clean;
  END IF;

  -- 4) Registrar salida en kardex de movimientos
  INSERT INTO public.enr_inventario_movimientos (
    inventario_id, repuesto_flota_id, tipo, cantidad,
    stock_anterior, stock_nuevo, placa, fecha,
    km_camion, vida_util_km, vida_util_dias, costo_total_usd,
    referencia, responsable, notas
  ) VALUES (
    v_item.id, v_part_id, 'SALIDA_INSTALACION', v_qty,
    v_prev_stock, v_new_stock, v_placa_clean, COALESCE(p_fecha, current_date),
    GREATEST(0, COALESCE(p_km_camion, 0)), v_life_km, v_life_days, v_cost_total,
    COALESCE(NULLIF(trim(p_proveedor_taller), ''), 'Taller Codizulca'),
    trim(COALESCE(p_responsable, '')),
    trim(COALESCE(p_notas, ''))
  )
  RETURNING id INTO v_mov_id;

  RETURN jsonb_build_object(
    'ok', true,
    'inventario_id', v_item.id,
    'repuesto_flota_id', v_part_id,
    'movimiento_id', v_mov_id,
    'stock_anterior', v_prev_stock,
    'stock_nuevo', v_new_stock,
    'low_stock', (v_new_stock <= v_item.stock_minimo),
    'proxima_fecha', v_next_date
  );
END;
$$;

-- 6. RPC AtÃ³mico: Registrar entrada / compra al inventario de repuestos
CREATE OR REPLACE FUNCTION public.enr_registrar_entrada_inventario(
  p_inventario_id bigint,
  p_cantidad numeric,
  p_costo_unitario_usd numeric DEFAULT NULL,
  p_proveedor text DEFAULT NULL,
  p_referencia text DEFAULT '',
  p_responsable text DEFAULT '',
  p_notas text DEFAULT ''
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_role text := (SELECT private.enr_current_role());
  v_item public.enr_inventario_repuestos%ROWTYPE;
  v_qty numeric(10,2) := round(COALESCE(p_cantidad, 0)::numeric, 2);
  v_prev_stock numeric(10,2);
  v_new_stock numeric(10,2);
  v_unit_cost numeric(10,2);
  v_mov_id bigint;
BEGIN
  IF v_role IS NULL OR v_role NOT IN ('MASTER', 'SUPERVISOR_FLOTA', 'COORDINADOR_RUTAS') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Permiso insuficiente para registrar entradas.');
  END IF;

  IF v_qty <= 0 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'La cantidad de entrada debe ser mayor a cero.');
  END IF;

  SELECT * INTO v_item
  FROM public.enr_inventario_repuestos
  WHERE id = p_inventario_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Repuesto no encontrado en el inventario.');
  END IF;

  v_prev_stock := v_item.stock_actual;
  v_new_stock := v_prev_stock + v_qty;
  v_unit_cost := COALESCE(NULLIF(p_costo_unitario_usd, 0), v_item.costo_unitario_usd, 0);

  UPDATE public.enr_inventario_repuestos
  SET stock_actual = v_new_stock,
      costo_unitario_usd = CASE WHEN p_costo_unitario_usd IS NOT NULL AND p_costo_unitario_usd > 0 THEN round(p_costo_unitario_usd::numeric, 2) ELSE costo_unitario_usd END,
      proveedor_habitual = CASE WHEN p_proveedor IS NOT NULL AND trim(p_proveedor) <> '' THEN trim(p_proveedor) ELSE proveedor_habitual END,
      updated_at = now()
  WHERE id = v_item.id;

  INSERT INTO public.enr_inventario_movimientos (
    inventario_id, tipo, cantidad, stock_anterior, stock_nuevo,
    fecha, costo_total_usd, referencia, responsable, notas
  ) VALUES (
    v_item.id, 'ENTRADA_COMPRA', v_qty, v_prev_stock, v_new_stock,
    current_date, round((v_unit_cost * v_qty)::numeric, 2),
    trim(COALESCE(p_referencia, '')), trim(COALESCE(p_responsable, '')), trim(COALESCE(p_notas, ''))
  )
  RETURNING id INTO v_mov_id;

  RETURN jsonb_build_object(
    'ok', true,
    'inventario_id', v_item.id,
    'movimiento_id', v_mov_id,
    'stock_anterior', v_prev_stock,
    'stock_nuevo', v_new_stock
  );
END;
$$;

REVOKE ALL ON FUNCTION public.enr_instalar_repuesto_camion(bigint, text, numeric, date, integer, integer, integer, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.enr_instalar_repuesto_camion(bigint, text, numeric, date, integer, integer, integer, text, text, text) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.enr_registrar_entrada_inventario(bigint, numeric, numeric, text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.enr_registrar_entrada_inventario(bigint, numeric, numeric, text, text, text, text) TO authenticated, service_role;


-- ============================================================================
-- ENRUTADOR CODIZULCA â€” MIGRACIÃ“N 008:
--   BOTÃ“N DE PÃNICO / AUXILIO EN RUTA (SOS OFFLINE) CON UBICACIÃ“N EXACTA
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
-- RPC 1 (Chofer): Disparar Alerta de PÃ¡nico / Auxilio en Ruta (soporta offline replay)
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
    RETURN jsonb_build_object('ok', false, 'expired', true, 'error', 'SesiÃ³n de chofer no vÃ¡lida.');
  END IF;

  SELECT * INTO v_driver
  FROM public.enr_choferes
  WHERE session_token = trim(p_session_token)
    AND activo = true
    AND estado <> 'INACTIVO'
    AND (session_expires_at IS NULL OR session_expires_at > now())
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'expired', true, 'error', 'Tu sesiÃ³n expirÃ³. Vuelve a iniciar sesiÃ³n.');
  END IF;

  IF p_lat IS NULL OR p_lng IS NULL OR p_lat < -90 OR p_lat > 90 OR p_lng < -180 OR p_lng > 180 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Coordenadas GPS invÃ¡lidas para la alerta SOS.');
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
    RETURN jsonb_build_object('ok', false, 'expired', true, 'error', 'SesiÃ³n de chofer no vÃ¡lida.');
  END IF;

  SELECT * INTO v_driver
  FROM public.enr_choferes
  WHERE session_token = trim(p_session_token)
    AND activo = true
    AND estado <> 'INACTIVO'
    AND (session_expires_at IS NULL OR session_expires_at > now())
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'expired', true, 'error', 'SesiÃ³n expirada.');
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
    RETURN jsonb_build_object('ok', false, 'expired', true, 'error', 'SesiÃ³n no vÃ¡lida.');
  END IF;

  SELECT * INTO v_driver
  FROM public.enr_choferes
  WHERE session_token = trim(p_session_token)
    AND activo = true
    AND estado <> 'INACTIVO'
    AND (session_expires_at IS NULL OR session_expires_at > now())
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'expired', true, 'error', 'SesiÃ³n expirada.');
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
      RETURN jsonb_build_object('ok', false, 'error', 'Solo el chofer que activÃ³ la alerta o quien lo auxilia puede cerrarla.');
    END IF;
    UPDATE public.enr_flota_sos_alertas
    SET estado = v_action,
        resuelta_por = v_driver.nombre,
        resuelta_at = now(),
        updated_at = now()
    WHERE id = p_alert_id;
  ELSE
    RETURN jsonb_build_object('ok', false, 'error', 'AcciÃ³n SOS no reconocida.');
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


-- ============================================================================
-- PERMISOS GRANULARES POR MÓDULO EN PERFILES ADMINISTRATIVOS (enr_usuarios)
-- ============================================================================
ALTER TABLE public.enr_usuarios
  ADD COLUMN IF NOT EXISTS modulos_permitidos text[];
