-- =============================================================================
-- Migración 012: Poka-Yoke Geográfico VRP (Z-11 La Cañada, Z-12 Mara/Moján)
-- + Limpieza de adyacencias anti-cruce CEDI + Regla consolidate_adjacent_urban
-- Adaptada al esquema real de public.enr_zonas / enr_ciudades_zonas / enr_clientes_ubicacion
-- =============================================================================

BEGIN;

-- 1. Crear zonas independientes Z-11 (La Cañada) y Z-12 (Mara / El Moján)
INSERT INTO public.enr_zonas (
  codigo, prefijo, nombre, etiqueta_corta, es_urbana,
  frecuencia, capacidad_recomendada, min_camion_kg, max_camion_kg,
  max_paradas, zonas_adyacentes, notas
)
VALUES
  (
    'Z-11',
    'CAÑ',
    'La Cañada de Urdaneta',
    'La Cañada',
    false,
    'Lun-Sab',
    '1.5T - 5T',
    1500,
    5000,
    22,
    '',
    'Corredor Sur independiente (Poka-Yoke: no fusionar con Oeste ni Norte cruzando el CEDI).'
  ),
  (
    'Z-12',
    'MARA',
    'Mara / El Moján',
    'Mara / Moján',
    false,
    'Lun-Sab',
    '1.5T - 5T',
    1500,
    5000,
    20,
    '',
    'Corredor Foráneo Norte independiente (Poka-Yoke: no fusionar con Maracaibo Urbano).'
  )
ON CONFLICT (codigo) DO UPDATE SET
  prefijo               = EXCLUDED.prefijo,
  nombre                = EXCLUDED.nombre,
  etiqueta_corta        = EXCLUDED.etiqueta_corta,
  es_urbana             = EXCLUDED.es_urbana,
  frecuencia            = EXCLUDED.frecuencia,
  capacidad_recomendada = EXCLUDED.capacidad_recomendada,
  min_camion_kg         = EXCLUDED.min_camion_kg,
  max_camion_kg         = EXCLUDED.max_camion_kg,
  max_paradas           = EXCLUDED.max_paradas,
  zonas_adyacentes      = EXCLUDED.zonas_adyacentes,
  notas                 = EXCLUDED.notas;

-- 2. Renombrar Z-03 y limpiar adyacencias que cruzan el CEDI (Z-01..Z-04)
UPDATE public.enr_zonas
SET
  prefijo          = 'OEST',
  nombre           = 'Maracaibo Oeste / La Concepción',
  etiqueta_corta   = 'Mcbo Oeste',
  zonas_adyacentes = 'Z-02'
WHERE codigo = 'Z-03';

UPDATE public.enr_zonas
SET
  nombre           = 'Maracaibo Urbano / Norte',
  etiqueta_corta   = 'Mcbo Norte',
  zonas_adyacentes = 'Z-02'
WHERE codigo = 'Z-01';

UPDATE public.enr_zonas
SET zonas_adyacentes = 'Z-01,Z-03'
WHERE codigo = 'Z-02';

UPDATE public.enr_zonas
SET zonas_adyacentes = ''
WHERE codigo = 'Z-04';

-- 3. Actualizar catálogo de ciudades -> zonas (enr_ciudades_zonas)
UPDATE public.enr_ciudades_zonas
SET
  zona_codigo    = 'Z-11',
  zona_corta     = 'La Cañada',
  orden_corredor = 45
WHERE clave_ciudad ILIKE '%CANADA%'
   OR clave_ciudad ILIKE '%CAÑADA%'
   OR ciudad_mostrar ILIKE '%Cañada%'
   OR ciudad_mostrar ILIKE '%Canada%';

INSERT INTO public.enr_ciudades_zonas (
  clave_ciudad, ciudad_mostrar, zona_codigo, zona_corta, orden_corredor, es_personalizada, latitud, longitud
)
VALUES
  ('LA CANADA DE URDANETA', 'La Cañada de Urdaneta', 'Z-11', 'La Cañada', 45, false, 10.4150, -71.6950),
  ('LA CANADA',             'La Cañada de Urdaneta', 'Z-11', 'La Cañada', 45, false, 10.4150, -71.6950)
ON CONFLICT (clave_ciudad) DO UPDATE SET
  ciudad_mostrar = EXCLUDED.ciudad_mostrar,
  zona_codigo    = EXCLUDED.zona_codigo,
  zona_corta     = EXCLUDED.zona_corta,
  orden_corredor = EXCLUDED.orden_corredor,
  latitud        = EXCLUDED.latitud,
  longitud       = EXCLUDED.longitud;

UPDATE public.enr_ciudades_zonas
SET
  zona_codigo    = 'Z-12',
  zona_corta     = 'Mara / Moján',
  orden_corredor = 15
WHERE clave_ciudad ~* '(^MARA$|SANTA CRUZ DE MARA|EL MOJAN|MOJAN|SAN RAFAEL DEL MOJAN|CAMPO MARA|CARRASQUERO|SINAMAICA|GUAJIRA)'
   OR ciudad_mostrar ~* '(^Mara$|Santa Cruz de Mara|Moján|Mojan|Campo Mara|Carrasquero|Sinamaica|Guajira)';

INSERT INTO public.enr_ciudades_zonas (
  clave_ciudad, ciudad_mostrar, zona_codigo, zona_corta, orden_corredor, es_personalizada, latitud, longitud
)
VALUES
  ('MARA',                 'Mara',                 'Z-12', 'Mara / Moján', 15, false, 10.8950, -71.7350),
  ('SANTA CRUZ DE MARA',   'Santa Cruz de Mara',   'Z-12', 'Mara / Moján', 15, false, 10.8150, -71.6850),
  ('EL MOJAN',             'El Moján',             'Z-12', 'Mara / Moján', 15, false, 10.9614, -71.7295),
  ('SAN RAFAEL DEL MOJAN', 'San Rafael del Moján', 'Z-12', 'Mara / Moján', 15, false, 10.9614, -71.7295)
ON CONFLICT (clave_ciudad) DO UPDATE SET
  ciudad_mostrar = EXCLUDED.ciudad_mostrar,
  zona_codigo    = EXCLUDED.zona_codigo,
  zona_corta     = EXCLUDED.zona_corta,
  orden_corredor = EXCLUDED.orden_corredor,
  latitud        = EXCLUDED.latitud,
  longitud       = EXCLUDED.longitud;

-- 4. Reasignar clientes en enr_clientes_ubicacion (La Cañada -> Z-11, Mara -> Z-12)
UPDATE public.enr_clientes_ubicacion
SET
  zona_codigo = 'Z-11',
  updated_at  = NOW()
WHERE municipio ILIKE '%Cañada%'
   OR municipio ILIKE '%Canada%'
   OR (zona_codigo = 'Z-03' AND latitud IS NOT NULL AND latitud < 10.5000);

UPDATE public.enr_clientes_ubicacion
SET
  zona_codigo = 'Z-12',
  updated_at  = NOW()
WHERE municipio ~* '^Mara(\s|$)'
   OR municipio ILIKE '%Moján%'
   OR municipio ILIKE '%Mojan%'
   OR municipio ILIKE '%Guajira%'
   OR (zona_codigo = 'Z-01' AND latitud IS NOT NULL AND latitud > 10.7650);

-- 5. Apagar fusión ciega urbana por defecto (Poka-Yoke)
UPDATE public.enr_reglas_configuracion
SET valor = 'false', updated_at = NOW()
WHERE clave = 'consolidate_adjacent_urban';

INSERT INTO public.enr_reglas_configuracion (clave, valor, tipo, descripcion)
SELECT
  'consolidate_adjacent_urban',
  'false',
  'boolean',
  'Consolidar zonas urbanas adyacentes (controlado por Clarke-Wright + arco <= 65 grados)'
WHERE NOT EXISTS (
  SELECT 1 FROM public.enr_reglas_configuracion WHERE clave = 'consolidate_adjacent_urban'
);

-- 6. Liberar choferes trabados en EN_RUTA sin rutas activas (CHF-008, CHF-025)
UPDATE public.enr_choferes
SET estado = 'DISPONIBLE', disponible = true, updated_at = NOW()
WHERE codigo IN ('CHF-008', 'CHF-025')
  AND estado = 'EN_RUTA'
  AND NOT EXISTS (
    SELECT 1 FROM public.enr_rutas r
    WHERE r.estado IN ('CONFIRMADA', 'EN_RUTA')
      AND (r.chofer_id = public.enr_choferes.id OR upper(trim(r.chofer)) = upper(trim(public.enr_choferes.nombre)))
  );

COMMIT;
