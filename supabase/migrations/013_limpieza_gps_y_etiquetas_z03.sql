-- =============================================================================
-- Migración 013: Limpieza GPS-First, Prefijo ASCII Z-11 y Etiquetas Z-03/Z-11/Z-12
-- Fecha: 2026-12-03 | Proyecto: Enrutador Codizulca (Supabase)
-- Regla operativa: La geolocalización GPS verificada prevalece sobre el
-- municipio registrado en el sistema de facturación.
-- Idempotente: segura para re-ejecutar en ambientes limpios o existentes.
-- =============================================================================

BEGIN;

-- 1. Prefijo ASCII seguro en Z-11 (CAÑ -> CAN) para evitar problemas en códigos de ruta / CSV
UPDATE public.enr_zonas
SET prefijo = 'CAN'
WHERE codigo = 'Z-11'
  AND prefijo = 'CAÑ';

-- 2. Eliminar etiqueta obsoleta "La Cañada / Oeste" en enr_ciudades_zonas y estandarizar Z-11 / Z-12
UPDATE public.enr_ciudades_zonas
SET zona_corta = 'Z-03 (Maracaibo Oeste)'
WHERE zona_codigo = 'Z-03';

UPDATE public.enr_ciudades_zonas
SET zona_corta = 'Z-11 (La Cañada)'
WHERE zona_codigo = 'Z-11';

UPDATE public.enr_ciudades_zonas
SET zona_corta = 'Z-12 (Mara / Moján)'
WHERE zona_codigo = 'Z-12';

-- 3. Correcciones GPS-first en cartera de clientes (enr_clientes_ubicacion)
-- 3A. Cliente 002971 (GPS 10.32189, -72.31450 = Rosario de Perijá) -> Z-06
UPDATE public.enr_clientes_ubicacion
SET
  zona_codigo = 'Z-06',
  municipio   = 'Rosario de Perijá',
  updated_at  = NOW()
WHERE cod_cliente = '002971'
  AND latitud IS NOT NULL
  AND latitud < 10.50;

-- 3B. Clientes 006845 y 007882 (GPS 10.8108 / 10.8257 = Mara) -> confirmar Z-12 y municipio = 'Mara'
UPDATE public.enr_clientes_ubicacion
SET
  zona_codigo = 'Z-12',
  municipio   = 'Mara',
  updated_at  = NOW()
WHERE cod_cliente IN ('006845', '007882')
  AND latitud IS NOT NULL
  AND latitud > 10.75;

COMMIT;
