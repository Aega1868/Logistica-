-- ============================================================================
-- ENRUTADOR CODIZULCA — MIGRACIÓN 005: CONTROL OPERATIVO DE FLOTA + SYNC APP CHOFERES
--   1. Odómetro actual en enr_flota_camiones (km_actual)
--   2. Telemetría de ida y vuelta en enr_rutas (km_salida, litros_salida, km_regreso, etc.)
--   3. Control de Gasoil / Gasolina sincronizado con App Choferes (enr_flota_gasoil)
--   4. Vida útil y desgaste de cauchos / llantas (enr_flota_cauchos)
--   5. Repuestos y mantenimiento preventivo por km/fecha (enr_flota_repuestos)
--   6. RPCs seguros para que el chofer registre km y gasoil al salir, recargar y regresar
-- ============================================================================
-- Seguro con RLS:
--   - No toca ninguna de las 19 tablas legadas de Incidencias Codizulca.
--   - Todas las tablas cerradas al rol anon (el chofer escribe solo vía RPCs con token válido).
--   - Lectura: usuarios autenticados del Enrutador.
--   - Escritura directa: MASTER y SUPERVISOR_FLOTA (borrado: solo MASTER).
-- ============================================================================

-- 1. Odómetro actual por unidad en enr_flota_camiones
ALTER TABLE public.enr_flota_camiones
  ADD COLUMN IF NOT EXISTS km_actual integer NOT NULL DEFAULT 0 CHECK (km_actual >= 0);

-- 2. Campos de telemetría de combustible y odómetro ida/vuelta en enr_rutas
ALTER TABLE public.enr_rutas
  ADD COLUMN IF NOT EXISTS km_salida integer CHECK (km_salida IS NULL OR km_salida >= 0),
  ADD COLUMN IF NOT EXISTS litros_salida numeric(10,2) CHECK (litros_salida IS NULL OR litros_salida >= 0),
  ADD COLUMN IF NOT EXISTS tipo_combustible text NOT NULL DEFAULT 'GASOIL'
    CHECK (tipo_combustible IN ('GASOIL', 'GASOLINA')),
  ADD COLUMN IF NOT EXISTS km_regreso integer CHECK (km_regreso IS NULL OR km_regreso >= 0),
  ADD COLUMN IF NOT EXISTS litros_recargados numeric(10,2) NOT NULL DEFAULT 0 CHECK (litros_recargados >= 0),
  ADD COLUMN IF NOT EXISTS regreso_at timestamptz,
  ADD COLUMN IF NOT EXISTS trayecto_label text NOT NULL DEFAULT '';

-- 3. Control de Gasoil / Gasolina (sincronizado automáticamente con App Choferes)
CREATE TABLE IF NOT EXISTS public.enr_flota_gasoil (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  placa text NOT NULL REFERENCES public.enr_flota_camiones(placa) ON DELETE CASCADE,
  ruta_id bigint REFERENCES public.enr_rutas(id) ON DELETE SET NULL,
  trayecto text NOT NULL DEFAULT '',
  chofer text NOT NULL DEFAULT '',
  fecha date NOT NULL DEFAULT current_date,
  tipo_combustible text NOT NULL DEFAULT 'GASOIL' CHECK (tipo_combustible IN ('GASOIL', 'GASOLINA')),
  origen text NOT NULL DEFAULT 'SUPERVISOR' CHECK (origen IN ('CHOFER_APP', 'SUPERVISOR')),
  momento text NOT NULL DEFAULT 'CARGA' CHECK (momento IN ('SALIDA', 'RECARGA_RUTA', 'REGRESO', 'CARGA')),
  litros numeric(10,2) NOT NULL DEFAULT 0 CHECK (litros >= 0),
  km_odometro integer NOT NULL DEFAULT 0 CHECK (km_odometro >= 0),
  km_recorridos integer NOT NULL DEFAULT 0 CHECK (km_recorridos >= 0),
  rendimiento_km_l numeric(8,2),
  costo_usd numeric(10,2) NOT NULL DEFAULT 0 CHECK (costo_usd >= 0),
  estacion text NOT NULL DEFAULT '',
  notas text NOT NULL DEFAULT '',
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Compatibilidad idempotente si la tabla ya existía sin origen/momento
ALTER TABLE public.enr_flota_gasoil
  ADD COLUMN IF NOT EXISTS origen text NOT NULL DEFAULT 'SUPERVISOR' CHECK (origen IN ('CHOFER_APP', 'SUPERVISOR')),
  ADD COLUMN IF NOT EXISTS momento text NOT NULL DEFAULT 'CARGA' CHECK (momento IN ('SALIDA', 'RECARGA_RUTA', 'REGRESO', 'CARGA'));

CREATE INDEX IF NOT EXISTS enr_flota_gasoil_placa_fecha_idx
  ON public.enr_flota_gasoil (placa, fecha DESC, id DESC);

CREATE INDEX IF NOT EXISTS enr_flota_gasoil_trayecto_idx
  ON public.enr_flota_gasoil (placa, upper(trayecto))
  WHERE trayecto <> '';

CREATE INDEX IF NOT EXISTS enr_flota_gasoil_ruta_idx
  ON public.enr_flota_gasoil (ruta_id)
  WHERE ruta_id IS NOT NULL;

-- 4. Vida útil y desgaste de cauchos / llantas
CREATE TABLE IF NOT EXISTS public.enr_flota_cauchos (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  placa text NOT NULL REFERENCES public.enr_flota_camiones(placa) ON DELETE CASCADE,
  posicion text NOT NULL CHECK (posicion IN (
    'DELANTERO_IZQ',
    'DELANTERO_DER',
    'TRASERO_IZQ_EXT',
    'TRASERO_IZQ_INT',
    'TRASERO_DER_EXT',
    'TRASERO_DER_INT',
    'REPUESTO'
  )),
  marca_medida text NOT NULL DEFAULT '',
  fecha_instalacion date NOT NULL DEFAULT current_date,
  km_instalacion integer NOT NULL DEFAULT 0 CHECK (km_instalacion >= 0),
  vida_util_km integer NOT NULL DEFAULT 60000 CHECK (vida_util_km > 0),
  km_actual_ref integer NOT NULL DEFAULT 0 CHECK (km_actual_ref >= 0),
  profundidad_mm numeric(4,1),
  estado text NOT NULL DEFAULT 'OPTIMO'
    CHECK (estado IN ('OPTIMO', 'ATENCION', 'CAMBIO_URGENTE', 'REEMPLAZADO')),
  notas text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS enr_flota_cauchos_placa_idx
  ON public.enr_flota_cauchos (placa, estado);

DROP TRIGGER IF EXISTS trg_enr_flota_cauchos_touch ON public.enr_flota_cauchos;
CREATE TRIGGER trg_enr_flota_cauchos_touch
  BEFORE UPDATE ON public.enr_flota_cauchos
  FOR EACH ROW EXECUTE FUNCTION private.enr_touch_updated_at();

-- 5. Repuestos y mantenimiento preventivo por kilometraje y fecha
CREATE TABLE IF NOT EXISTS public.enr_flota_repuestos (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  placa text NOT NULL REFERENCES public.enr_flota_camiones(placa) ON DELETE CASCADE,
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
  repuesto text NOT NULL,
  fecha_cambio date NOT NULL DEFAULT current_date,
  km_ultimo_cambio integer NOT NULL DEFAULT 0 CHECK (km_ultimo_cambio >= 0),
  intervalo_km integer NOT NULL DEFAULT 10000 CHECK (intervalo_km >= 0),
  proximo_km integer GENERATED ALWAYS AS (km_ultimo_cambio + intervalo_km) STORED,
  proxima_fecha date,
  costo_usd numeric(10,2) NOT NULL DEFAULT 0 CHECK (costo_usd >= 0),
  proveedor_taller text NOT NULL DEFAULT '',
  estado text NOT NULL DEFAULT 'VIGENTE'
    CHECK (estado IN ('VIGENTE', 'PROXIMO', 'VENCIDO', 'EN_TALLER')),
  notas text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS enr_flota_repuestos_placa_idx
  ON public.enr_flota_repuestos (placa, estado);

DROP TRIGGER IF EXISTS trg_enr_flota_repuestos_touch ON public.enr_flota_repuestos;
CREATE TRIGGER trg_enr_flota_repuestos_touch
  BEFORE UPDATE ON public.enr_flota_repuestos
  FOR EACH ROW EXECUTE FUNCTION private.enr_touch_updated_at();

-- Trigger: al registrar gasoil/kilometraje con odómetro mayor, actualiza automáticamente km_actual del camión
CREATE OR REPLACE FUNCTION private.enr_sync_truck_odometer_on_fuel()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NEW.km_odometro IS NOT NULL AND NEW.km_odometro > 0 THEN
    UPDATE public.enr_flota_camiones
    SET km_actual = GREATEST(km_actual, NEW.km_odometro),
        updated_at = now()
    WHERE placa = NEW.placa;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enr_sync_odometer_fuel ON public.enr_flota_gasoil;
CREATE TRIGGER trg_enr_sync_odometer_fuel
  AFTER INSERT ON public.enr_flota_gasoil
  FOR EACH ROW EXECUTE FUNCTION private.enr_sync_truck_odometer_on_fuel();

-- Grants y RLS estricto para las 3 tablas operativas
REVOKE ALL ON public.enr_flota_gasoil, public.enr_flota_cauchos, public.enr_flota_repuestos FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.enr_flota_gasoil, public.enr_flota_cauchos, public.enr_flota_repuestos TO authenticated, service_role;
GRANT USAGE, SELECT ON SEQUENCE
  public.enr_flota_gasoil_id_seq,
  public.enr_flota_cauchos_id_seq,
  public.enr_flota_repuestos_id_seq
TO authenticated, service_role;

ALTER TABLE public.enr_flota_gasoil ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.enr_flota_cauchos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.enr_flota_repuestos ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE
  tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['enr_flota_gasoil', 'enr_flota_cauchos', 'enr_flota_repuestos'] LOOP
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

-- ============================================================================
-- 6. RPCs SEGUROS: SINCRONIZACIÓN AUTOMÁTICA APP CHOFERES -> FLOTA (GASTOS OPERATIVOS)
-- ============================================================================

-- 6A. Chofer registra combustible cargado y kilometraje al iniciar la ruta
CREATE OR REPLACE FUNCTION public.enr_driver_log_trip_start(
  p_token text,
  p_km_salida integer DEFAULT NULL,
  p_litros_salida numeric DEFAULT NULL,
  p_tipo_combustible text DEFAULT 'GASOIL',
  p_trayecto text DEFAULT '',
  p_notas text DEFAULT ''
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_route public.enr_rutas%ROWTYPE;
  v_zone_label text := '';
  v_trayecto text;
  v_fuel_type text := CASE WHEN upper(COALESCE(p_tipo_combustible, 'GASOIL')) = 'GASOLINA' THEN 'GASOLINA' ELSE 'GASOIL' END;
  v_km integer := CASE WHEN p_km_salida IS NOT NULL AND p_km_salida > 0 THEN p_km_salida ELSE NULL END;
  v_litros numeric(10,2) := CASE WHEN p_litros_salida IS NOT NULL AND p_litros_salida >= 0 THEN round(p_litros_salida::numeric, 2) ELSE NULL END;
  v_prev_odo integer := 0;
  v_km_diff integer := 0;
  v_inserted_id bigint := NULL;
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

  IF trim(COALESCE(p_trayecto, '')) <> '' THEN
    v_trayecto := left(trim(p_trayecto), 160);
  ELSIF COALESCE(v_route.trayecto_label, '') <> '' THEN
    v_trayecto := v_route.trayecto_label;
  ELSE
    SELECT COALESCE(z.codigo || ' · ' || z.etiqueta_corta, COALESCE(v_route.zona_codigo, 'Ruta General'))
      INTO v_zone_label
    FROM public.enr_zonas z
    WHERE z.codigo = v_route.zona_codigo
    LIMIT 1;
    v_trayecto := COALESCE(NULLIF(v_zone_label, ''), COALESCE(v_route.zona_codigo, 'Ruta General'));
  END IF;

  UPDATE public.enr_rutas
  SET km_salida = COALESCE(v_km, km_salida),
      litros_salida = COALESCE(v_litros, litros_salida),
      tipo_combustible = v_fuel_type,
      trayecto_label = v_trayecto,
      updated_at = now()
  WHERE id = v_route.id;

  -- Sincronizar automáticamente con Flota -> Gastos Operativos (enr_flota_gasoil)
  IF v_route.camion_placa IS NOT NULL
     AND EXISTS (SELECT 1 FROM public.enr_flota_camiones WHERE placa = v_route.camion_placa)
     AND (COALESCE(v_km, 0) > 0 OR COALESCE(v_litros, 0) > 0) THEN

    SELECT COALESCE(km_actual, 0) INTO v_prev_odo
    FROM public.enr_flota_camiones
    WHERE placa = v_route.camion_placa;

    IF COALESCE(v_km, 0) > v_prev_odo AND v_prev_odo > 0 THEN
      v_km_diff := v_km - v_prev_odo;
    END IF;

    -- Idempotente por ruta + momento SALIDA (actualiza si ya existía, sino inserta)
    SELECT id INTO v_inserted_id
    FROM public.enr_flota_gasoil
    WHERE ruta_id = v_route.id AND momento = 'SALIDA'
    LIMIT 1;

    IF v_inserted_id IS NOT NULL THEN
      UPDATE public.enr_flota_gasoil
      SET litros = COALESCE(v_litros, litros),
          km_odometro = COALESCE(v_km, km_odometro),
          tipo_combustible = v_fuel_type,
          trayecto = v_trayecto,
          notas = left(trim(COALESCE(p_notas, '')), 300)
      WHERE id = v_inserted_id;
    ELSE
      INSERT INTO public.enr_flota_gasoil (
        placa, ruta_id, trayecto, chofer, fecha, tipo_combustible,
        origen, momento, litros, km_odometro, km_recorridos,
        rendimiento_km_l, costo_usd, estacion, notas
      ) VALUES (
        v_route.camion_placa,
        v_route.id,
        v_trayecto,
        COALESCE(v_route.chofer, ''),
        COALESCE(v_route.fecha_despacho, current_date),
        v_fuel_type,
        'CHOFER_APP',
        'SALIDA',
        COALESCE(v_litros, 0),
        COALESCE(v_km, 0),
        v_km_diff,
        CASE WHEN v_km_diff > 0 AND COALESCE(v_litros, 0) > 0 THEN round((v_km_diff::numeric / v_litros), 2) ELSE NULL END,
        0,
        'Salida CEDI (App Chofer)',
        left(trim(COALESCE(p_notas, '')), 300)
      )
      RETURNING id INTO v_inserted_id;
    END IF;

    IF COALESCE(v_km, 0) > 0 THEN
      UPDATE public.enr_flota_camiones
      SET km_actual = GREATEST(km_actual, v_km), updated_at = now()
      WHERE placa = v_route.camion_placa;
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'gasoil_id', v_inserted_id,
    'km_salida', v_km,
    'litros_salida', v_litros,
    'tipo_combustible', v_fuel_type,
    'trayecto_label', v_trayecto
  );
END;
$$;

-- 6B. Chofer registra recarga en ruta O regreso al CEDI (cierra ciclo ida y vuelta)
CREATE OR REPLACE FUNCTION public.enr_driver_log_trip_fuel_or_return(
  p_token text,
  p_momento text,
  p_km_odometro integer DEFAULT NULL,
  p_litros numeric DEFAULT 0,
  p_costo_usd numeric DEFAULT 0,
  p_estacion text DEFAULT '',
  p_notas text DEFAULT ''
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_route public.enr_rutas%ROWTYPE;
  v_mom text := CASE WHEN upper(COALESCE(p_momento, '')) = 'RECARGA_RUTA' THEN 'RECARGA_RUTA' ELSE 'REGRESO' END;
  v_km integer := CASE WHEN p_km_odometro IS NOT NULL AND p_km_odometro > 0 THEN p_km_odometro ELSE 0 END;
  v_litros numeric(10,2) := GREATEST(0, round(COALESCE(p_litros, 0)::numeric, 2));
  v_costo numeric(10,2) := GREATEST(0, round(COALESCE(p_costo_usd, 0)::numeric, 2));
  v_km_trip integer := 0;
  v_total_litros numeric(10,2) := 0;
  v_kml numeric(8,2) := NULL;
  v_trayecto text;
  v_inserted_id bigint := NULL;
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

  v_trayecto := COALESCE(NULLIF(v_route.trayecto_label, ''), COALESCE(v_route.zona_codigo, 'Ruta General'));

  IF v_mom = 'RECARGA_RUTA' THEN
    UPDATE public.enr_rutas
    SET litros_recargados = COALESCE(litros_recargados, 0) + v_litros,
        updated_at = now()
    WHERE id = v_route.id;

    IF v_route.camion_placa IS NOT NULL
       AND EXISTS (SELECT 1 FROM public.enr_flota_camiones WHERE placa = v_route.camion_placa) THEN
      IF v_km > 0 AND COALESCE(v_route.km_salida, 0) > 0 AND v_km > v_route.km_salida THEN
        v_km_trip := v_km - v_route.km_salida;
      END IF;
      INSERT INTO public.enr_flota_gasoil (
        placa, ruta_id, trayecto, chofer, fecha, tipo_combustible,
        origen, momento, litros, km_odometro, km_recorridos,
        rendimiento_km_l, costo_usd, estacion, notas
      ) VALUES (
        v_route.camion_placa,
        v_route.id,
        v_trayecto,
        COALESCE(v_route.chofer, ''),
        current_date,
        COALESCE(v_route.tipo_combustible, 'GASOIL'),
        'CHOFER_APP',
        'RECARGA_RUTA',
        v_litros,
        v_km,
        v_km_trip,
        CASE WHEN v_km_trip > 0 AND v_litros > 0 THEN round((v_km_trip::numeric / v_litros), 2) ELSE NULL END,
        v_costo,
        left(trim(COALESCE(p_estacion, 'Recarga en Ruta (App Chofer)')), 120),
        left(trim(COALESCE(p_notas, '')), 300)
      )
      RETURNING id INTO v_inserted_id;
    END IF;

    RETURN jsonb_build_object(
      'ok', true,
      'momento', 'RECARGA_RUTA',
      'gasoil_id', v_inserted_id,
      'litros_recargados_total', COALESCE(v_route.litros_recargados, 0) + v_litros
    );
  END IF;

  -- Momento = REGRESO (cierre ida y vuelta)
  IF v_km > 0 AND COALESCE(v_route.km_salida, 0) > 0 AND v_km >= v_route.km_salida THEN
    v_km_trip := v_km - v_route.km_salida;
  END IF;

  v_total_litros := COALESCE(v_route.litros_salida, 0) + COALESCE(v_route.litros_recargados, 0) + v_litros;
  IF v_km_trip > 0 AND v_total_litros > 0 THEN
    v_kml := round((v_km_trip::numeric / v_total_litros), 2);
  END IF;

  UPDATE public.enr_rutas
  SET km_regreso = CASE WHEN v_km > 0 THEN v_km ELSE km_regreso END,
      litros_recargados = COALESCE(litros_recargados, 0) + v_litros,
      regreso_at = now(),
      updated_at = now()
  WHERE id = v_route.id;

  IF v_route.camion_placa IS NOT NULL
     AND EXISTS (SELECT 1 FROM public.enr_flota_camiones WHERE placa = v_route.camion_placa) THEN
    INSERT INTO public.enr_flota_gasoil (
      placa, ruta_id, trayecto, chofer, fecha, tipo_combustible,
      origen, momento, litros, km_odometro, km_recorridos,
      rendimiento_km_l, costo_usd, estacion, notas
    ) VALUES (
      v_route.camion_placa,
      v_route.id,
      v_trayecto,
      COALESCE(v_route.chofer, ''),
      current_date,
      COALESCE(v_route.tipo_combustible, 'GASOIL'),
      'CHOFER_APP',
      'REGRESO',
      CASE WHEN v_litros > 0 THEN v_litros ELSE v_total_litros END,
      v_km,
      v_km_trip,
      v_kml,
      v_costo,
      left(trim(COALESCE(NULLIF(p_estacion, ''), 'Cierre Ida y Vuelta CEDI (App Chofer)')), 120),
      left(trim(COALESCE(p_notas, '')), 300)
    )
    RETURNING id INTO v_inserted_id;
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'momento', 'REGRESO',
    'gasoil_id', v_inserted_id,
    'km_regreso', v_km,
    'km_ida_vuelta', v_km_trip,
    'litros_totales', v_total_litros,
    'rendimiento_km_l', v_kml,
    'regreso_at', now()
  );
END;
$$;

-- 6C. Actualizar enr_driver_get_route para incluir campos de odómetro y combustible de salida/regreso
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
    SELECT COALESCE(km_actual, 0), COALESCE(clasificacion, '5TON FRIO')
      INTO v_truck_km, v_truck_class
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
      'notas', v_route.notas
    ),
    'stops', v_stops,
    'novedades', v_novedades
  );
END;
$$;

REVOKE ALL ON FUNCTION
  public.enr_driver_log_trip_start(text, integer, numeric, text, text, text),
  public.enr_driver_log_trip_fuel_or_return(text, text, integer, numeric, numeric, text, text),
  public.enr_driver_get_route(text)
FROM PUBLIC;

GRANT EXECUTE ON FUNCTION
  public.enr_driver_log_trip_start(text, integer, numeric, text, text, text),
  public.enr_driver_log_trip_fuel_or_return(text, text, integer, numeric, numeric, text, text),
  public.enr_driver_get_route(text)
TO anon, authenticated, service_role;

