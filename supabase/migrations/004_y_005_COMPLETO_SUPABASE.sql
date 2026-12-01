-- ============================================================================
-- ENRUTADOR CODIZULCA — SCRIPT UNIFICADO (MIGRACIONES 004 + 005)
-- Ejecutar UNA sola vez en Supabase SQL Editor (Proyecto: Incidencias Codizulca)
-- Incluye: 77 choferes reales + login choferes + novedades offline +
--          Gastos Operativos (Gasoil/Gasolina, Cauchos, Repuestos) +
--          Sincronizacion automatica App Choferes -> Flota / Auditoria / Historial
-- ============================================================================

-- ============================================================================
-- ENRUTADOR CODIZULCA — MIGRACIÓN 004:
--   1. PLANTILLA FIJA DE 70 CHOFERES (enr_choferes)
--   2. INICIO DE SESIÓN DE CHOFERES (usuario = nombre + número + contraseña general)
--   3. DELIMITACIÓN ESTRICTA DE RUTA DEL DÍA POR CHOFER + ACEPTACIÓN DE RUTA
--   4. MÓDULO LIGERO DE NOVEDADES OFFLINE (enr_ruta_novedades)
-- ============================================================================
-- Seguro con RLS:
--   - No toca ninguna de las 19 tablas legadas de Incidencias Codizulca.
--   - Mantiene todas las tablas enr_* 100% cerradas al rol anon.
--   - Contraseñas hasheadas con bcrypt (pgcrypto); pin_hash y session_token
--     nunca son legibles desde el navegador ni siquiera por usuarios autenticados.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;

-- 0. Configuración privada de contraseña general de choferes (esquema private, no expuesto)
CREATE TABLE IF NOT EXISTS private.enr_chofer_auth_config (
  id smallint PRIMARY KEY CHECK (id = 1),
  general_password_hash text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Contraseña general inicial: codi.123 (misma que promotoras; editable desde Flota -> Plantilla de Choferes)
INSERT INTO private.enr_chofer_auth_config (id, general_password_hash)
VALUES (1, extensions.crypt('codi.123', extensions.gen_salt('bf')))
ON CONFLICT (id) DO NOTHING;

REVOKE ALL ON private.enr_chofer_auth_config FROM PUBLIC, anon, authenticated;

-- Helper para generar usuario estándar: primer nombre sin acentos + número a 2 dígitos (ej. carlos01, jose02)
CREATE OR REPLACE FUNCTION private.enr_build_driver_username(p_nombre text, p_codigo text, p_fallback_num text DEFAULT '1')
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $$
DECLARE
  v_first text;
  v_num text;
BEGIN
  v_first := lower(
    regexp_replace(
      translate(split_part(upper(trim(COALESCE(p_nombre, 'chofer'))), ' ', 1), 'ÁÉÍÓÚÑÜ', 'AEIOUNU'),
      '[^A-Z]',
      '',
      'g'
    )
  );
  IF v_first = '' THEN
    v_first := 'chofer';
  END IF;

  v_num := ltrim(regexp_replace(COALESCE(p_codigo, ''), '[^0-9]', '', 'g'), '0');
  IF v_num = '' THEN
    v_num := COALESCE(NULLIF(ltrim(regexp_replace(COALESCE(p_fallback_num, ''), '[^0-9]', '', 'g'), '0'), ''), '1');
  END IF;

  IF length(v_num) = 1 THEN
    v_num := '0' || v_num;
  END IF;

  RETURN v_first || v_num;
END;
$$;

REVOKE ALL ON FUNCTION private.enr_build_driver_username(text, text, text) FROM PUBLIC, anon;

-- 1. Tabla maestra de plantilla fija de choferes (hasta 70+ choferes Codizulca)
CREATE TABLE IF NOT EXISTS public.enr_choferes (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  codigo text NOT NULL UNIQUE,
  nombre text NOT NULL,
  cedula text NOT NULL DEFAULT '',
  telefono text NOT NULL DEFAULT '',
  licencia text NOT NULL DEFAULT '5TO GRADO',
  placa_habitual text REFERENCES public.enr_flota_camiones(placa) ON DELETE SET NULL,
  usuario text UNIQUE,
  pin_hash text,
  session_token text UNIQUE,
  session_expires_at timestamptz,
  ultimo_acceso_at timestamptz,
  estado text NOT NULL DEFAULT 'DISPONIBLE'
    CHECK (estado IN ('DISPONIBLE', 'EN_RUTA', 'PERMISO', 'INACTIVO')),
  disponible boolean NOT NULL DEFAULT true,
  activo boolean NOT NULL DEFAULT true,
  notas text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Compatibilidad si la tabla ya existía sin columnas de login
ALTER TABLE public.enr_choferes
  ADD COLUMN IF NOT EXISTS usuario text,
  ADD COLUMN IF NOT EXISTS pin_hash text,
  ADD COLUMN IF NOT EXISTS session_token text,
  ADD COLUMN IF NOT EXISTS session_expires_at timestamptz,
  ADD COLUMN IF NOT EXISTS ultimo_acceso_at timestamptz;

CREATE UNIQUE INDEX IF NOT EXISTS enr_choferes_usuario_uidx
  ON public.enr_choferes (lower(usuario))
  WHERE usuario IS NOT NULL AND trim(usuario) <> '';

CREATE UNIQUE INDEX IF NOT EXISTS enr_choferes_session_token_uidx
  ON public.enr_choferes (session_token)
  WHERE session_token IS NOT NULL;

CREATE INDEX IF NOT EXISTS enr_choferes_estado_idx
  ON public.enr_choferes (estado)
  WHERE activo = true;

CREATE INDEX IF NOT EXISTS enr_choferes_placa_idx
  ON public.enr_choferes (placa_habitual)
  WHERE placa_habitual IS NOT NULL;

CREATE INDEX IF NOT EXISTS enr_choferes_nombre_idx
  ON public.enr_choferes (upper(nombre));

-- Trigger que autogenera usuario (nombre + número) si viene vacío y actualiza updated_at
CREATE OR REPLACE FUNCTION private.enr_choferes_before_write()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  NEW.codigo := upper(trim(NEW.codigo));
  NEW.nombre := upper(trim(NEW.nombre));
  IF NEW.usuario IS NULL OR trim(NEW.usuario) = '' THEN
    NEW.usuario := private.enr_build_driver_username(NEW.nombre, NEW.codigo, COALESCE(NEW.id::text, '1'));
  ELSE
    NEW.usuario := lower(regexp_replace(translate(trim(NEW.usuario), 'ÁÉÍÓÚÑÜáéíóúñü', 'AEIOUNUaeiounu'), '[^a-zA-Z0-9._-]', '', 'g'));
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enr_choferes_touch ON public.enr_choferes;
CREATE TRIGGER trg_enr_choferes_touch
  BEFORE INSERT OR UPDATE ON public.enr_choferes
  FOR EACH ROW EXECUTE FUNCTION private.enr_choferes_before_write();

-- Grants estrictos a nivel de columna (pin_hash y session_token NUNCA expuestos al cliente)
REVOKE ALL ON public.enr_choferes FROM PUBLIC, anon, authenticated;
GRANT SELECT (
  id, codigo, nombre, cedula, telefono, licencia, placa_habitual,
  usuario, estado, disponible, activo, notas, ultimo_acceso_at, created_at, updated_at
) ON public.enr_choferes TO authenticated;
GRANT INSERT (
  codigo, nombre, cedula, telefono, licencia, placa_habitual,
  usuario, estado, disponible, activo, notas
) ON public.enr_choferes TO authenticated;
GRANT UPDATE (
  codigo, nombre, cedula, telefono, licencia, placa_habitual,
  usuario, estado, disponible, activo, notas
) ON public.enr_choferes TO authenticated;
GRANT DELETE ON public.enr_choferes TO authenticated;
GRANT ALL ON public.enr_choferes TO service_role;
GRANT USAGE, SELECT ON SEQUENCE public.enr_choferes_id_seq TO authenticated, service_role;

ALTER TABLE public.enr_choferes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "enr_choferes_select" ON public.enr_choferes;
CREATE POLICY "enr_choferes_select" ON public.enr_choferes
  FOR SELECT TO authenticated
  USING ((SELECT private.enr_current_role()) IS NOT NULL);

DROP POLICY IF EXISTS "enr_choferes_insert" ON public.enr_choferes;
CREATE POLICY "enr_choferes_insert" ON public.enr_choferes
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT private.enr_current_role()) IN ('MASTER', 'SUPERVISOR_FLOTA', 'COORDINADOR_RUTAS'));

DROP POLICY IF EXISTS "enr_choferes_update" ON public.enr_choferes;
CREATE POLICY "enr_choferes_update" ON public.enr_choferes
  FOR UPDATE TO authenticated
  USING ((SELECT private.enr_current_role()) IN ('MASTER', 'SUPERVISOR_FLOTA', 'COORDINADOR_RUTAS'))
  WITH CHECK ((SELECT private.enr_current_role()) IN ('MASTER', 'SUPERVISOR_FLOTA', 'COORDINADOR_RUTAS'));

DROP POLICY IF EXISTS "enr_choferes_delete" ON public.enr_choferes;
CREATE POLICY "enr_choferes_delete" ON public.enr_choferes
  FOR DELETE TO authenticated
  USING ((SELECT private.enr_current_role()) = 'MASTER');

-- Precarga oficial idempotente de los 77 choferes reales del Control Diario Codizulca
-- Vincula placa_habitual si existe en enr_flota_camiones (evita error FK con gandolas/externos)
WITH official_drivers(codigo, nombre, usuario, cedula, placa_ref, notas) AS (
  VALUES
  ('CHF-001', 'ADOLFO GARCIA', 'adolfo01', '', 'A94BR5F', 'UNIDAD MEDIANA (5TON FRIO) · Ref: A94BR5F'),
  ('CHF-002', 'ALEJANDRO MARTINEZ', 'alejandro02', '', 'A66BI5R', 'UNIDAD MEDIANA (5TON FRIO) · Ref: A66BI5R'),
  ('CHF-003', 'ALEXANDER CAMBAR', 'alexander03', '', 'A07BP3R', 'CHUTO / GANDOLA (GANDOLA) · Ref: A07BP3R'),
  ('CHF-004', 'ALEXANDER GONZALEZ', 'alexander04', '', 'A05DI7K', 'UNIDAD MEDIANA (5TON FRIO) · Ref: A05DI7K'),
  ('CHF-005', 'ANGEL FERNANDEZ', 'angel05', '', 'A17CG2D', 'UNIDAD MEDIANA (5TON FRIO) · Ref: A17CG2D'),
  ('CHF-006', 'ANGELO MORENO', 'angelo06', 'V-20.649.325', 'A59EF4P', 'UNIDAD MEDIANA (5TON FRIO) · Ref: A59EF4P'),
  ('CHF-007', 'ARGENIS ROSALES', 'argenis07', '', 'A23EF8P', 'CHUTO / GANDOLA (GANDOLA) · Ref: A23EF8P'),
  ('CHF-008', 'ARMANDO GARCIA', 'armando08', '', 'A55EI7P', 'CHUTO / GANDOLA (GANDOLA) · Ref: A55EI7P'),
  ('CHF-009', 'ARMANDO HUYKE', 'armando09', '', 'A18CD8V', 'UNIDAD PEQUEÑA (1TON FRIO) · Ref: A18CD8V'),
  ('CHF-010', 'CARLOS FONTANILLA', 'carlos10', '', 'A07BP5R', 'CHUTO / GANDOLA (GANDOLA) · Ref: A07BP5R'),
  ('CHF-011', 'CHRISTOPHER OCHOA', 'christopher11', '', 'A55EI4P', 'CHUTO / GANDOLA (GANDOLA) · Ref: A55EI4P'),
  ('CHF-012', 'DANIEL MARTINEZ', 'daniel12', '', 'A67BI1R', 'UNIDAD MEDIANA (5TON FRIO) · Ref: A67BI1R'),
  ('CHF-013', 'DANIEL MEDINA', 'daniel13', '', 'A94BR4F', 'UNIDAD MEDIANA (5TON FRIO) · Ref: A94BR4F'),
  ('CHF-014', 'DAVID ALMARZA', 'david14', '', 'A23BN3F', 'CAMIÓN GRANDE (FRIO) · Ref: A23BN3F'),
  ('CHF-015', 'DERWIN ESPINOZA', 'derwin15', '', '73CEAE', 'UNIDAD MEDIANA (5TON FRIO) · Ref: 73CEAE'),
  ('CHF-016', 'DIRIMO BOSCAN', 'dirimo16', '', 'A06EN8P', 'UNIDAD MEDIANA (5TON FRIO) · Ref: A06EN8P'),
  ('CHF-017', 'DOUGLAS NUNEZ', 'douglas17', '', 'A70BI2R', 'CHUTO / GANDOLA (GANDOLA) · Ref: A70BI2R'),
  ('CHF-018', 'EDECIO GONZALEZ', 'edecio18', '', 'A27AF3K', 'CAMIÓN GRANDE (SECO) · Ref: A27AF3K'),
  ('CHF-019', 'EDGAR PEREZ', 'edgar19', '', '09DIAE', 'UNIDAD MEDIANA (5TON FRIO) · Ref: 09DIAE'),
  ('CHF-020', 'EDIXON MOYEJA', 'edixon20', '', 'A44CY5J', 'CHUTO / GANDOLA (GANDOLA) · Ref: A44CY5J'),
  ('CHF-021', 'EDUARDO GERALDO', 'eduardo21', '', 'A05AZ9C', 'CAMIÓN GRANDE (THERMO) · Ref: A05AZ9C'),
  ('CHF-022', 'EDWIN CASTELLANO', 'edwin22', '', 'A52A04W', 'UNIDAD MEDIANA (5TON FRIO) · Ref: A52A04W'),
  ('CHF-023', 'ENDRIS GONZALEZ', 'endris23', '', 'A28AF4P', 'CHUTO / GANDOLA (GANDOLA) · Ref: A28AF4P'),
  ('CHF-024', 'FELIX BOSCAN', 'felix24', '', 'A24EF1P', 'CHUTO / GANDOLA (GANDOLA) · Ref: A24EF1P'),
  ('CHF-025', 'FELIX SANCHEZ', 'felix25', '', 'A72AR8V', 'UNIDAD MEDIANA (5TON FRIO) · Ref: A72AR8V'),
  ('CHF-026', 'FERMIN CASTILLO', 'fermin26', '', 'A67BI2R', 'UNIDAD MEDIANA (5TON FRIO) · Ref: A67BI2R'),
  ('CHF-027', 'FRANKLIN JASPI', 'franklin27', '', 'A48CU1A', 'UNIDAD MEDIANA (5TON FRIO) · Ref: A48CU1A'),
  ('CHF-028', 'GERMANICO MARTINEZ', 'germanico28', '', 'A66BI8R', 'UNIDAD MEDIANA (5TON FRIO) · Ref: A66BI8R'),
  ('CHF-029', 'GONZALO MARTINEZ', 'gonzalo29', '', 'A15BD5R', 'CHUTO / GANDOLA (GANDOLA) · Ref: A15BD5R'),
  ('CHF-030', 'HEBERT ROSAS', 'hebert30', '', 'A25BZ0V', 'UNIDAD MEDIANA (8TON SECO) · Ref: A25BZ0V'),
  ('CHF-031', 'HEBERT SANCHEZ', 'hebert31', '', 'A41EC8P', 'CHUTO / GANDOLA (GANDOLA) · Ref: A41EC8P'),
  ('CHF-032', 'HUGO URRIBARRI', 'hugo32', '', 'A29CD8V', 'UNIDAD MEDIANA (5TON FRIO) · Ref: A29CD8V'),
  ('CHF-033', 'JAIRO CALDERA', 'jairo33', '', 'A92AN6K', 'UNIDAD PEQUEÑA (3TON FRIO) · Ref: A92AN6K'),
  ('CHF-034', 'JEAN BARRIOS', 'jean34', '', 'A97BM6V', 'UNIDAD PEQUEÑA (3TON FRIO) · Ref: A97BM6V'),
  ('CHF-035', 'JESUS BERMUDEZ', 'jesus35', '', 'A44CY7J', 'CHUTO / GANDOLA (GANDOLA) · Ref: A44CY7J'),
  ('CHF-036', 'JHON MARTINEZ', 'jhon36', '', 'A08BP3R', 'CHUTO / GANDOLA (GANDOLA) · Ref: A08BP3R'),
  ('CHF-037', 'JOHAN ROMERO', 'johan37', '', 'A40EC0P', 'CAMIÓN GRANDE (THERMO) · Ref: A40EC0P'),
  ('CHF-038', 'JORGE OCANDO', 'jorge38', '', 'A94BR2F', 'UNIDAD MEDIANA (5TON FRIO) · Ref: A94BR2F'),
  ('CHF-039', 'JOSE DANIEL REINOSO', 'jose39', '', 'A69BI8R', 'CAMIÓN GRANDE (SECO) · Ref: A69BI8R'),
  ('CHF-040', 'JOSE FERNANDEZ', 'jose40', '', 'A18BF8V', 'UNIDAD PEQUEÑA (1TON FRIO) · Ref: A18BF8V'),
  ('CHF-041', 'JOSE GREGORIO MARQUEZ', 'jose41', '', 'A50BS0G', 'UNIDAD MEDIANA (5TON SECO) · Ref: A50BS0G'),
  ('CHF-042', 'JOSE LUIS REINOSO', 'jose42', '', '72PTAD', 'UNIDAD PEQUEÑA (1TON FRIO) · Ref: 72PTAD'),
  ('CHF-043', 'JOSE PAZ', 'jose43', '', 'A69AK9V', 'UNIDAD PEQUEÑA (3TON FRIO) · Ref: A69AK9V'),
  ('CHF-044', 'JOSE PIMENTEL', 'jose44', '', 'A47CY5J', 'CAMIÓN GRANDE (SECO) · Ref: A47CY5J'),
  ('CHF-045', 'JOSE PINO', 'jose45', 'V-13.498.048', 'A16BF0V', 'UNIDAD MEDIANA (5TON FRIO) · Ref: A16BF0V'),
  ('CHF-046', 'JOSE PINTO', 'jose46', '', 'A09EW6A', 'UNIDAD MEDIANA (5TON FRIO) · Ref: A09EW6A'),
  ('CHF-047', 'JOSE RAMON MARQUEZ', 'jose47', '', 'A94BR0F', 'UNIDAD MEDIANA (5TON FRIO) · Ref: A94BR0F'),
  ('CHF-048', 'JOSE UZCATEGUI', 'jose48', '', 'A58BY8V', 'UNIDAD PEQUEÑA (1TON FRIO) · Ref: A58BY8V'),
  ('CHF-049', 'JUNIOR MONTIEL', 'junior49', '', '11AKAN', 'CAMIÓN GRANDE (SECO) · Ref: 11AKAN'),
  ('CHF-050', 'KELFER VILLALOBOS', 'kelfer50', '', 'A59EF9P', 'UNIDAD MEDIANA (5TON FRIO) · Ref: A59EF9P'),
  ('CHF-051', 'KENDRY NAVA', 'kendry51', '', 'A21BN8F', 'CAMIÓN GRANDE (FRIO) · Ref: A21BN8F'),
  ('CHF-052', 'KENNY MANRIQUE', 'kenny52', '', 'A69AN8L', 'CAMIÓN GRANDE (FRIO) · Ref: A69AN8L'),
  ('CHF-053', 'LEONARDO NUNEZ', 'leonardo53', '', '63SABN', 'UNIDAD MEDIANA (5TON FRIO) · Ref: 63SABN'),
  ('CHF-054', 'LEONARDO UZCATEGUI', 'leonardo54', '', '92MBAS', 'UNIDAD MEDIANA (8TON SECO / 5TON SECO) · Ref: 92MBAS'),
  ('CHF-055', 'LUIS AMAYA', 'luis55', '', 'A21BM9V', 'UNIDAD PEQUEÑA (1TON FRIO) · Ref: A21BM9V'),
  ('CHF-056', 'LUIS COLON', 'luis56', '', 'A60EF4P', 'UNIDAD MEDIANA (5TON FRIO) · Ref: A60EF4P'),
  ('CHF-057', 'MANUEL BERMUDEZ', 'manuel57', '', 'A66BI7R', 'UNIDAD MEDIANA (5TON FRIO) · Ref: A66BI7R'),
  ('CHF-058', 'MARCO JIMENEZ', 'marco58', '', 'A25AP5K', 'UNIDAD PEQUEÑA (3TON FRIO) · Ref: A25AP5K'),
  ('CHF-059', 'MELVIN GARCIA', 'melvin59', '', 'A93BR9F', 'UNIDAD MEDIANA (5TON FRIO) · Ref: A93BR9F'),
  ('CHF-060', 'MERWIN GONZALEZ', 'merwin60', '', 'A78CZ0J', 'CHUTO / GANDOLA (GANDOLA) · Ref: A78CZ0J'),
  ('CHF-061', 'NELSON ALVARADO', 'nelson61', '', 'A38DC7J', 'CAMIÓN GRANDE (FRIO) · Ref: A38DC7J'),
  ('CHF-062', 'NORAN RINCON', 'noran62', '', '47NVAZ', 'CAMIÓN GRANDE (SECO) · Ref: 47NVAZ'),
  ('CHF-063', 'OSNERVI MORAN', 'osnervi63', '', 'A90AS7E', 'UNIDAD PEQUEÑA (3TON FRIO) · Ref: A90AS7E'),
  ('CHF-064', 'PEDRO PAREDES', 'pedro64', '', '08GGBI', 'CAMIÓN GRANDE (FRIO) · Ref: 08GGBI'),
  ('CHF-065', 'RENNY PIRELA', 'renny65', '', 'A19BM4S', 'UNIDAD PEQUEÑA (2TON FRIO) · Ref: A19BM4S'),
  ('CHF-066', 'RICHARD ARIAS', 'richard66', '', 'A95AR3A', 'UNIDAD MEDIANA (5TON FRIO) · Ref: A95AR3A'),
  ('CHF-067', 'ROBERT ZAMBRANO', 'robert67', '', 'A10BR6F', 'CHUTO / GANDOLA (GANDOLA) · Ref: A10BR6F'),
  ('CHF-068', 'RONIEL GONZALEZ', 'roniel68', '', 'A59EF1P', 'UNIDAD MEDIANA (5TON FRIO) · Ref: A59EF1P'),
  ('CHF-069', 'VICTOR QUIROZ', 'victor69', '', 'A33CA4K', 'CHUTO / GANDOLA (GANDOLA) · Ref: A33CA4K'),
  ('CHF-070', 'WILLIAM GUTIERREZ', 'william70', '', 'A09EW7A', 'UNIDAD MEDIANA (5TON FRIO) · Ref: A09EW7A'),
  ('CHF-071', 'WILMER PAZ', 'wilmer71', '', '36ZVAT', 'UNIDAD MEDIANA (5TON SECO) · Ref: 36ZVAT'),
  ('CHF-072', 'YANIS MANDIQUE', 'yanis72', '', 'A16BD0R', 'CHUTO / GANDOLA (GANDOLA) · Ref: A16BD0R'),
  ('CHF-073', 'YERALD NAVA', 'yerald73', '', 'A95DA8G', 'CAMIÓN GRANDE (GANDOLA) · Ref: A95DA8G'),
  ('CHF-074', 'YOBERT MENDOZA', 'yobert74', '', 'A41DC6J', 'CAMIÓN GRANDE (SECO) · Ref: A41DC6J'),
  ('CHF-075', 'YONDER GONZALEZ', 'yonder75', '', 'A66AX7V', 'UNIDAD PEQUEÑA (3TON SECO) · Ref: A66AX7V'),
  ('CHF-076', 'YONER SANCHEZ', 'yoner76', '', 'A74AV2A', 'UNIDAD PEQUEÑA (3TON SECO) · Ref: A74AV2A'),
  ('CHF-077', 'YORMAN LEAL', 'yorman77', '', 'A38EC5P', 'CAMIÓN GRANDE (FRIO) · Ref: A38EC5P')
)
INSERT INTO public.enr_choferes (codigo, nombre, usuario, cedula, placa_habitual, estado, disponible, activo, notas)
SELECT
  o.codigo,
  o.nombre,
  o.usuario,
  o.cedula,
  (SELECT f.placa FROM public.enr_flota_camiones f WHERE f.placa = o.placa_ref LIMIT 1),
  'DISPONIBLE',
  true,
  true,
  o.notas
FROM official_drivers o
WHERE NOT EXISTS (
  SELECT 1 FROM public.enr_choferes c
  WHERE upper(trim(c.nombre)) = upper(trim(o.nombre))
)
ON CONFLICT (codigo) DO UPDATE
  SET nombre = EXCLUDED.nombre,
      usuario = COALESCE(NULLIF(public.enr_choferes.usuario, ''), EXCLUDED.usuario),
      cedula = CASE WHEN public.enr_choferes.cedula = '' THEN EXCLUDED.cedula ELSE public.enr_choferes.cedula END,
      placa_habitual = COALESCE(public.enr_choferes.placa_habitual, EXCLUDED.placa_habitual),
      notas = CASE WHEN public.enr_choferes.notas = '' THEN EXCLUDED.notas ELSE public.enr_choferes.notas END;

-- Backfill de usuario (nombre + número) para cualquier chofer que aún no lo tenga
UPDATE public.enr_choferes
SET usuario = private.enr_build_driver_username(nombre, codigo, id::text)
WHERE usuario IS NULL OR trim(usuario) = '';

-- 2. Columnas de chofer_id y aceptación del chofer en enr_rutas
ALTER TABLE public.enr_rutas
  ADD COLUMN IF NOT EXISTS chofer_id bigint REFERENCES public.enr_choferes(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS aceptada_chofer boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS aceptada_at timestamptz,
  ADD COLUMN IF NOT EXISTS aceptada_lat double precision,
  ADD COLUMN IF NOT EXISTS aceptada_lng double precision;

CREATE INDEX IF NOT EXISTS enr_rutas_chofer_id_idx
  ON public.enr_rutas (chofer_id)
  WHERE chofer_id IS NOT NULL;

-- 3. Trigger unificado: sincroniza estado de Flota (camión) Y Plantilla de Choferes
CREATE OR REPLACE FUNCTION private.enr_sync_fleet_on_route_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.camion_placa IS NOT NULL THEN
      IF NOT EXISTS (
        SELECT 1 FROM public.enr_rutas
        WHERE camion_placa = OLD.camion_placa
          AND estado IN ('CONFIRMADA', 'EN_RUTA')
          AND id <> OLD.id
      ) THEN
        UPDATE public.enr_flota_camiones
        SET estado = 'DISPONIBLE', disponible = true, updated_at = now()
        WHERE placa = OLD.camion_placa AND estado = 'EN_RUTA';
      END IF;
    END IF;

    IF OLD.chofer_id IS NOT NULL THEN
      IF NOT EXISTS (
        SELECT 1 FROM public.enr_rutas
        WHERE chofer_id = OLD.chofer_id
          AND estado IN ('CONFIRMADA', 'EN_RUTA')
          AND id <> OLD.id
      ) THEN
        UPDATE public.enr_choferes
        SET estado = 'DISPONIBLE', disponible = true, updated_at = now()
        WHERE id = OLD.chofer_id AND estado = 'EN_RUTA';
      END IF;
    END IF;
    RETURN OLD;
  END IF;

  IF NEW.camion_placa IS NOT NULL THEN
    IF NEW.estado IN ('CONFIRMADA', 'EN_RUTA') THEN
      UPDATE public.enr_flota_camiones
      SET estado = 'EN_RUTA', disponible = false, updated_at = now()
      WHERE placa = NEW.camion_placa AND estado NOT IN ('REPARACION', 'DANADO');
    ELSIF NEW.estado IN ('ENTREGADA', 'ANULADA') THEN
      IF NOT EXISTS (
        SELECT 1 FROM public.enr_rutas
        WHERE camion_placa = NEW.camion_placa
          AND estado IN ('CONFIRMADA', 'EN_RUTA')
          AND id <> NEW.id
      ) THEN
        UPDATE public.enr_flota_camiones
        SET estado = 'DISPONIBLE', disponible = true, updated_at = now()
        WHERE placa = NEW.camion_placa AND estado = 'EN_RUTA';
      END IF;
    END IF;
  END IF;

  IF NEW.chofer_id IS NOT NULL THEN
    IF NEW.estado IN ('CONFIRMADA', 'EN_RUTA') THEN
      UPDATE public.enr_choferes
      SET estado = 'EN_RUTA', disponible = false, updated_at = now()
      WHERE id = NEW.chofer_id AND estado NOT IN ('PERMISO', 'INACTIVO');
    ELSIF NEW.estado IN ('ENTREGADA', 'ANULADA') THEN
      IF NOT EXISTS (
        SELECT 1 FROM public.enr_rutas
        WHERE chofer_id = NEW.chofer_id
          AND estado IN ('CONFIRMADA', 'EN_RUTA')
          AND id <> NEW.id
      ) THEN
        UPDATE public.enr_choferes
        SET estado = 'DISPONIBLE', disponible = true, updated_at = now()
        WHERE id = NEW.chofer_id AND estado = 'EN_RUTA';
      END IF;
    END IF;
  END IF;

  IF TG_OP = 'UPDATE' AND OLD.camion_placa IS NOT NULL AND OLD.camion_placa IS DISTINCT FROM NEW.camion_placa THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.enr_rutas
      WHERE camion_placa = OLD.camion_placa
        AND estado IN ('CONFIRMADA', 'EN_RUTA')
        AND id <> NEW.id
    ) THEN
      UPDATE public.enr_flota_camiones
      SET estado = 'DISPONIBLE', disponible = true, updated_at = now()
      WHERE placa = OLD.camion_placa AND estado = 'EN_RUTA';
    END IF;
  END IF;

  IF TG_OP = 'UPDATE' AND OLD.chofer_id IS NOT NULL AND OLD.chofer_id IS DISTINCT FROM NEW.chofer_id THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.enr_rutas
      WHERE chofer_id = OLD.chofer_id
        AND estado IN ('CONFIRMADA', 'EN_RUTA')
        AND id <> NEW.id
    ) THEN
      UPDATE public.enr_choferes
      SET estado = 'DISPONIBLE', disponible = true, updated_at = now()
      WHERE id = OLD.chofer_id AND estado = 'EN_RUTA';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enr_sync_fleet ON public.enr_rutas;
CREATE TRIGGER trg_enr_sync_fleet
  AFTER INSERT OR UPDATE OF estado, camion_placa, chofer_id OR DELETE ON public.enr_rutas
  FOR EACH ROW EXECUTE FUNCTION private.enr_sync_fleet_on_route_change();

-- 4. RPCs de Autenticación de Choferes (delimitación estricta por usuario + contraseña general)
CREATE OR REPLACE FUNCTION public.enr_driver_login(
  p_usuario text,
  p_password text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_user_clean text := lower(regexp_replace(translate(trim(COALESCE(p_usuario, '')), 'ÁÉÍÓÚÑÜáéíóúñü', 'AEIOUNUaeiounu'), '\s+', '', 'g'));
  v_pass_clean text := trim(COALESCE(p_password, ''));
  v_driver public.enr_choferes%ROWTYPE;
  v_general_hash text;
  v_valid boolean := false;
  v_session text;
  v_routes jsonb;
BEGIN
  IF v_user_clean = '' OR v_pass_clean = '' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Ingresa tu usuario y contraseña.');
  END IF;

  SELECT * INTO v_driver
  FROM public.enr_choferes c
  WHERE lower(COALESCE(c.usuario, '')) = v_user_clean
     OR lower(c.codigo) = v_user_clean
     OR (
       c.cedula <> '' AND
       lower(regexp_replace(c.cedula, '[^a-zA-Z0-9]', '', 'g')) = regexp_replace(v_user_clean, '[^a-z0-9]', '', 'g')
     )
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Usuario no encontrado. Ejemplo: nombre + número (ej. carlos01, jose02).');
  END IF;

  IF v_driver.activo IS NOT TRUE OR v_driver.estado = 'INACTIVO' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Tu usuario de chofer está inactivo. Contacta a Coordinación.');
  END IF;

  SELECT general_password_hash INTO v_general_hash
  FROM private.enr_chofer_auth_config
  WHERE id = 1;

  IF v_driver.pin_hash IS NOT NULL AND v_driver.pin_hash <> '' THEN
    v_valid := (
      extensions.crypt(v_pass_clean, v_driver.pin_hash) = v_driver.pin_hash
      OR extensions.crypt(lower(v_pass_clean), v_driver.pin_hash) = v_driver.pin_hash
    );
  ELSIF v_general_hash IS NOT NULL THEN
    v_valid := (
      extensions.crypt(v_pass_clean, v_general_hash) = v_general_hash
      OR extensions.crypt(lower(v_pass_clean), v_general_hash) = v_general_hash
    );
  END IF;

  IF NOT v_valid THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Contraseña incorrecta. Verifica con Coordinación de Rutas.');
  END IF;

  v_session := encode(extensions.gen_random_bytes(24), 'hex');

  UPDATE public.enr_choferes
  SET session_token = v_session,
      session_expires_at = now() + interval '7 days',
      ultimo_acceso_at = now()
  WHERE id = v_driver.id;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'driver_token', r.driver_token,
        'codigo_registro', r.codigo_registro,
        'codigo_sim', r.codigo_sim,
        'fecha_despacho', r.fecha_despacho,
        'zona_codigo', r.zona_codigo,
        'camion_placa', r.camion_placa,
        'chofer_id', r.chofer_id,
        'chofer', r.chofer,
        'perfil_termico', r.perfil_termico,
        'total_pedidos', r.total_pedidos,
        'total_clientes', r.total_clientes,
        'total_cajas', r.total_cajas,
        'peso_total_kg', r.peso_total_kg,
        'estado', r.estado,
        'aceptada_chofer', r.aceptada_chofer,
        'aceptada_at', r.aceptada_at
      )
      ORDER BY r.aceptada_chofer ASC, r.fecha_despacho DESC, r.created_at DESC
    ),
    '[]'::jsonb
  ) INTO v_routes
  FROM public.enr_rutas r
  WHERE r.estado IN ('CONFIRMADA', 'EN_RUTA')
    AND r.driver_token IS NOT NULL
    AND (
      r.chofer_id = v_driver.id
      OR upper(trim(r.chofer)) = upper(trim(v_driver.nombre))
    );

  RETURN jsonb_build_object(
    'ok', true,
    'session_token', v_session,
    'driver', jsonb_build_object(
      'id', v_driver.id,
      'codigo', v_driver.codigo,
      'nombre', v_driver.nombre,
      'usuario', v_driver.usuario,
      'placa_habitual', v_driver.placa_habitual,
      'telefono', v_driver.telefono
    ),
    'routes', v_routes
  );
END;
$$;

-- RPC: Consulta SOLO las rutas activas asignadas al chofer autenticado
CREATE OR REPLACE FUNCTION public.enr_driver_get_my_routes(p_session_token text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_driver public.enr_choferes%ROWTYPE;
  v_routes jsonb;
BEGIN
  IF p_session_token IS NULL OR length(trim(p_session_token)) < 24 THEN
    RETURN jsonb_build_object('ok', false, 'expired', true, 'error', 'Sesión no válida. Inicia sesión nuevamente.');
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

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'driver_token', r.driver_token,
        'codigo_registro', r.codigo_registro,
        'codigo_sim', r.codigo_sim,
        'fecha_despacho', r.fecha_despacho,
        'zona_codigo', r.zona_codigo,
        'camion_placa', r.camion_placa,
        'chofer_id', r.chofer_id,
        'chofer', r.chofer,
        'perfil_termico', r.perfil_termico,
        'total_pedidos', r.total_pedidos,
        'total_clientes', r.total_clientes,
        'total_cajas', r.total_cajas,
        'peso_total_kg', r.peso_total_kg,
        'estado', r.estado,
        'aceptada_chofer', r.aceptada_chofer,
        'aceptada_at', r.aceptada_at
      )
      ORDER BY r.aceptada_chofer ASC, r.fecha_despacho DESC, r.created_at DESC
    ),
    '[]'::jsonb
  ) INTO v_routes
  FROM public.enr_rutas r
  WHERE r.estado IN ('CONFIRMADA', 'EN_RUTA')
    AND r.driver_token IS NOT NULL
    AND (
      r.chofer_id = v_driver.id
      OR upper(trim(r.chofer)) = upper(trim(v_driver.nombre))
    );

  RETURN jsonb_build_object(
    'ok', true,
    'driver', jsonb_build_object(
      'id', v_driver.id,
      'codigo', v_driver.codigo,
      'nombre', v_driver.nombre,
      'usuario', v_driver.usuario,
      'placa_habitual', v_driver.placa_habitual,
      'telefono', v_driver.telefono
    ),
    'routes', v_routes
  );
END;
$$;

-- RPC: Cerrar sesión del chofer
CREATE OR REPLACE FUNCTION public.enr_driver_logout(p_session_token text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF p_session_token IS NOT NULL AND length(trim(p_session_token)) >= 24 THEN
    UPDATE public.enr_choferes
    SET session_token = NULL, session_expires_at = NULL
    WHERE session_token = trim(p_session_token);
  END IF;
  RETURN jsonb_build_object('ok', true);
END;
$$;

-- RPC Admin: Cambiar la contraseña general de los 70 choferes (solo MASTER / SUPERVISOR_FLOTA)
CREATE OR REPLACE FUNCTION public.enr_admin_set_general_driver_password(p_new_password text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_role text := (SELECT private.enr_current_role());
  v_clean text := trim(COALESCE(p_new_password, ''));
BEGIN
  IF v_role IS NULL OR v_role NOT IN ('MASTER', 'SUPERVISOR_FLOTA') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Solo MASTER o SUPERVISOR_FLOTA pueden cambiar la contraseña general.');
  END IF;
  IF length(v_clean) < 4 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'La contraseña general debe tener al menos 4 caracteres.');
  END IF;

  INSERT INTO private.enr_chofer_auth_config (id, general_password_hash, updated_at)
  VALUES (1, extensions.crypt(v_clean, extensions.gen_salt('bf')), now())
  ON CONFLICT (id) DO UPDATE
    SET general_password_hash = EXCLUDED.general_password_hash,
        updated_at = now();

  RETURN jsonb_build_object('ok', true);
END;
$$;

-- RPC Admin: Asignar o restablecer contraseña individual de un chofer (vacío = usar contraseña general)
CREATE OR REPLACE FUNCTION public.enr_admin_set_driver_password(
  p_chofer_id bigint,
  p_new_password text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_role text := (SELECT private.enr_current_role());
  v_clean text := trim(COALESCE(p_new_password, ''));
BEGIN
  IF v_role IS NULL OR v_role NOT IN ('MASTER', 'SUPERVISOR_FLOTA', 'COORDINADOR_RUTAS') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Permiso insuficiente.');
  END IF;

  IF v_clean = '' THEN
    UPDATE public.enr_choferes SET pin_hash = NULL, updated_at = now() WHERE id = p_chofer_id;
  ELSE
    IF length(v_clean) < 4 THEN
      RETURN jsonb_build_object('ok', false, 'error', 'La contraseña debe tener al menos 4 caracteres.');
    END IF;
    UPDATE public.enr_choferes
    SET pin_hash = extensions.crypt(v_clean, extensions.gen_salt('bf')), updated_at = now()
    WHERE id = p_chofer_id;
  END IF;

  RETURN jsonb_build_object('ok', true);
END;
$$;

-- Cerrar listado público abierto: ahora requiere inicio de sesión de chofer
CREATE OR REPLACE FUNCTION public.enr_driver_list_active_routes()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  RETURN jsonb_build_object(
    'ok', false,
    'require_login', true,
    'error', 'Inicia sesión con tu usuario y contraseña de chofer para ver tu ruta asignada.'
  );
END;
$$;

-- 5. RPC: Chofer acepta la ruta asignada e inicia el trazado de entregas
CREATE OR REPLACE FUNCTION public.enr_driver_accept_route(
  p_token text,
  p_lat double precision DEFAULT NULL,
  p_lng double precision DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_route public.enr_rutas%ROWTYPE;
  v_has_coords boolean := (p_lat IS NOT NULL AND p_lng IS NOT NULL);
  v_now timestamptz := now();
BEGIN
  IF p_token IS NULL OR length(trim(p_token)) < 16 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Enlace de ruta inválido.');
  END IF;

  IF v_has_coords AND (p_lat < 0 OR p_lat > 13.5 OR p_lng < -74.5 OR p_lng > -59.0) THEN
    v_has_coords := false;
  END IF;

  SELECT * INTO v_route
  FROM public.enr_rutas
  WHERE driver_token = trim(p_token)
    AND estado <> 'ANULADA'
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Ruta no encontrada o anulada.');
  END IF;

  IF v_route.aceptada_chofer IS TRUE THEN
    RETURN jsonb_build_object(
      'ok', true,
      'already_accepted', true,
      'aceptada_chofer', true,
      'aceptada_at', v_route.aceptada_at,
      'estado', v_route.estado
    );
  END IF;

  UPDATE public.enr_rutas
  SET aceptada_chofer = true,
      aceptada_at = v_now,
      aceptada_lat = CASE WHEN v_has_coords THEN round(p_lat::numeric, 6)::double precision ELSE aceptada_lat END,
      aceptada_lng = CASE WHEN v_has_coords THEN round(p_lng::numeric, 6)::double precision ELSE aceptada_lng END,
      estado = CASE WHEN estado = 'CONFIRMADA' THEN 'EN_RUTA' ELSE estado END,
      updated_at = v_now
  WHERE id = v_route.id;

  RETURN jsonb_build_object(
    'ok', true,
    'already_accepted', false,
    'aceptada_chofer', true,
    'aceptada_at', v_now,
    'estado', CASE WHEN v_route.estado = 'CONFIRMADA' THEN 'EN_RUTA' ELSE v_route.estado END
  );
END;
$$;

-- 6. Tabla ultra-ligera de Novedades reportadas por el chofer (~200 bytes/registro)
CREATE TABLE IF NOT EXISTS public.enr_ruta_novedades (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  ruta_id bigint NOT NULL REFERENCES public.enr_rutas(id) ON DELETE CASCADE,
  pedido_id bigint REFERENCES public.enr_pedidos(id) ON DELETE SET NULL,
  cliente text NOT NULL DEFAULT '',
  chofer text NOT NULL DEFAULT '',
  tipo_novedad text NOT NULL
    CHECK (tipo_novedad IN (
      'CLIENTE_CERRADO',
      'DEVOLUCION_PARCIAL',
      'DEVOLUCION_TOTAL',
      'DIRECCION_ERRADA',
      'ESPERA_PROLONGADA',
      'FALLA_MECANICA',
      'TRAFICO_VIA',
      'OTRA'
    )),
  descripcion text NOT NULL DEFAULT ''
    CHECK (char_length(descripcion) <= 400),
  latitud double precision,
  longitud double precision,
  registrado_offline boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS enr_ruta_novedades_ruta_idx
  ON public.enr_ruta_novedades (ruta_id, created_at DESC);

CREATE INDEX IF NOT EXISTS enr_ruta_novedades_pedido_idx
  ON public.enr_ruta_novedades (pedido_id)
  WHERE pedido_id IS NOT NULL;

REVOKE ALL ON public.enr_ruta_novedades FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.enr_ruta_novedades TO authenticated, service_role;
GRANT USAGE, SELECT ON SEQUENCE public.enr_ruta_novedades_id_seq TO authenticated, service_role;

ALTER TABLE public.enr_ruta_novedades ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "enr_ruta_novedades_select" ON public.enr_ruta_novedades;
CREATE POLICY "enr_ruta_novedades_select" ON public.enr_ruta_novedades
  FOR SELECT TO authenticated
  USING ((SELECT private.enr_current_role()) IS NOT NULL);

DROP POLICY IF EXISTS "enr_ruta_novedades_write" ON public.enr_ruta_novedades;
CREATE POLICY "enr_ruta_novedades_write" ON public.enr_ruta_novedades
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT private.enr_current_role()) IN ('MASTER', 'COORDINADOR_RUTAS', 'SUPERVISOR_FLOTA'));

DROP POLICY IF EXISTS "enr_ruta_novedades_delete" ON public.enr_ruta_novedades;
CREATE POLICY "enr_ruta_novedades_delete" ON public.enr_ruta_novedades
  FOR DELETE TO authenticated
  USING ((SELECT private.enr_current_role()) = 'MASTER');

-- RPC: Chofer reporta una novedad (online o desde cola offline Fase 2)
CREATE OR REPLACE FUNCTION public.enr_driver_report_novedad(
  p_token text,
  p_tipo_novedad text,
  p_descripcion text DEFAULT '',
  p_pedido_id bigint DEFAULT NULL,
  p_cliente text DEFAULT '',
  p_lat double precision DEFAULT NULL,
  p_lng double precision DEFAULT NULL,
  p_registrado_offline boolean DEFAULT false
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
  v_inserted public.enr_ruta_novedades%ROWTYPE;
BEGIN
  IF p_token IS NULL OR length(trim(p_token)) < 16 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Enlace de ruta inválido.');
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
    descripcion, latitud, longitud, registrado_offline
  ) VALUES (
    v_route.id,
    v_valid_pedido_id,
    v_clean_cliente,
    COALESCE(v_route.chofer, ''),
    v_clean_tipo,
    v_clean_desc,
    CASE WHEN v_has_coords THEN round(p_lat::numeric, 6)::double precision ELSE NULL END,
    CASE WHEN v_has_coords THEN round(p_lng::numeric, 6)::double precision ELSE NULL END,
    COALESCE(p_registrado_offline, false)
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
      'created_at', v_inserted.created_at
    )
  );
END;
$$;

-- 7. RPC de consulta de ruta individual (incluye aceptada_chofer, aceptada_at y novedades)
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
      'notas', v_route.notas
    ),
    'stops', v_stops,
    'novedades', v_novedades
  );
END;
$$;

-- 8. Actualizar enr_driver_checkin_gps para auto-marcar aceptada si viene de sincronización offline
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

  IF v_route.aceptada_chofer IS NOT TRUE OR v_route.estado = 'CONFIRMADA' THEN
    UPDATE public.enr_rutas
    SET aceptada_chofer = true,
        aceptada_at = COALESCE(aceptada_at, now()),
        estado = CASE WHEN estado = 'CONFIRMADA' THEN 'EN_RUTA' ELSE estado END,
        updated_at = now()
    WHERE id = v_route.id;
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

-- Permisos explícitos sobre RPCs
REVOKE ALL ON FUNCTION public.enr_driver_login(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.enr_driver_login(text, text) TO anon, authenticated;

REVOKE ALL ON FUNCTION public.enr_driver_get_my_routes(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.enr_driver_get_my_routes(text) TO anon, authenticated;

REVOKE ALL ON FUNCTION public.enr_driver_logout(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.enr_driver_logout(text) TO anon, authenticated;

REVOKE ALL ON FUNCTION public.enr_admin_set_general_driver_password(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.enr_admin_set_general_driver_password(text) TO authenticated;

REVOKE ALL ON FUNCTION public.enr_admin_set_driver_password(bigint, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.enr_admin_set_driver_password(bigint, text) TO authenticated;

REVOKE ALL ON FUNCTION public.enr_driver_accept_route(text, double precision, double precision) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.enr_driver_accept_route(text, double precision, double precision) TO anon, authenticated;

REVOKE ALL ON FUNCTION public.enr_driver_report_novedad(text, text, text, bigint, text, double precision, double precision, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.enr_driver_report_novedad(text, text, text, bigint, text, double precision, double precision, boolean) TO anon, authenticated;

REVOKE ALL ON FUNCTION public.enr_driver_list_active_routes() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.enr_driver_list_active_routes() TO anon, authenticated;

REVOKE ALL ON FUNCTION public.enr_driver_get_route(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.enr_driver_get_route(text) TO anon, authenticated;

REVOKE ALL ON FUNCTION public.enr_driver_checkin_gps(text, bigint, double precision, double precision, boolean, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.enr_driver_checkin_gps(text, bigint, double precision, double precision, boolean, boolean) TO anon, authenticated;


-- ============================================================================
-- PARTE 2: MIGRACION 005 — CONTROL OPERATIVO DE FLOTA + SYNC APP CHOFERES
-- ============================================================================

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

