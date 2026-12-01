-- ============================================================================
-- ENRUTADOR CODIZULCA — MIGRACIÓN 007:
--   INVENTARIO DE REPUESTOS EN FLOTA CON DESCUENTO AUTOMÁTICO POR CAMIÓN,
--   CONTROL DE VIDA ÚTIL (KM + DÍAS) Y SOLICITUDES DE COMPRA EN TIEMPO REAL
-- ============================================================================
-- Seguro con RLS:
--   - No toca ninguna de las 19 tablas legadas de Incidencias Codizulca.
--   - Mantiene todas las tablas enr_* 100% cerradas al rol anon.
--   - Operaciones de instalación y entradas son atómicas (FOR UPDATE) para
--     evitar stock negativo o desfaces de kardex.
-- ============================================================================

-- 1. Catálogo y Stock de Almacén de Repuestos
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

-- 2. Enlace opcional en enr_flota_repuestos hacia el inventario y vida útil en días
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

-- 5. RPC Atómico: Instalar repuesto de inventario en un camión (descuenta stock + crea registro + kardex)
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
    RETURN jsonb_build_object('ok', false, 'error', 'Placa de camión no encontrada en la flota.');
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

  -- 1) Descontar stock en almacén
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
    trim(concat_ws(' · ', format('SKU %s', v_item.codigo), NULLIF(trim(v_item.marca), ''), NULLIF(trim(p_notas), ''))),
    v_item.id,
    v_qty,
    v_life_days
  )
  RETURNING id INTO v_part_id;

  -- 3) Actualizar odómetro de la unidad si el km informado es mayor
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

-- 6. RPC Atómico: Registrar entrada / compra al inventario de repuestos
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
