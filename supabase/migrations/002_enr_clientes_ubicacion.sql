-- ============================================================================
-- ENRUTADOR CODIZULCA — Migración 002: Zonas Falcón/Trujillo + Clientes GPS
-- Agrega Z-09 (Falcón/Paraguaná) y Z-10 (Trujillo/Andes), coordenadas en
-- ciudades y crea tabla compacta `enr_clientes_ubicacion` (~0.5 MB para 2,430
-- clientes) para el mapa interactivo y cruce automático por código/nombre S4us.
-- ============================================================================

begin;

-- 1. Agregar zonas foráneas detectadas en la cartera real de clientes
insert into public.enr_zonas (
  codigo, prefijo, nombre, etiqueta_corta, es_urbana, frecuencia,
  capacidad_recomendada, min_camion_kg, max_camion_kg, max_paradas, zonas_adyacentes, notas
) values
  ('Z-09', 'FALC', 'Falcón / Coro / Paraguaná / Dabajuro / Mauroa', 'Falcón / Paraguaná', false, 'Foránea (Prog.)', '5.0 - 9.8 Ton', 3500, 9800, 28, '', 'Ruta foránea occidente/Falcón; consolidar carga y control térmico'),
  ('Z-10', 'TRUJ', 'Trujillo / Valera / Boconó / Pampán / Andes', 'Trujillo / Andes', false, 'Foránea (Prog.)', '5.0 - 9.8 Ton', 5000, 9800, 26, '', 'Ruta andina larga distancia; obligatorio control cadena de frío')
on conflict (codigo) do nothing;

-- 2. Coordenadas fallback en catálogo de ciudades/sectores
alter table public.enr_ciudades_zonas
  add column if not exists latitud numeric(9,6),
  add column if not exists longitud numeric(9,6);

-- 3. Tabla compacta de clientes geolocalizados (sin tocar `public.clients`)
create table if not exists public.enr_clientes_ubicacion (
  id bigint generated always as identity primary key,
  rif_cedula text not null default '',
  cod_cliente text not null default '',
  cliente text not null,
  cliente_norm text not null,
  tipo_cliente text not null default '',
  vendedor text not null default '',
  telefono text not null default '',
  estado_geo text not null default '',
  municipio text not null default '',
  zona_codigo text references public.enr_zonas(codigo) on update cascade,
  latitud numeric(9,6),
  longitud numeric(9,6),
  max_camion_kg integer check (max_camion_kg is null or max_camion_kg > 0),
  updated_at timestamptz not null default now()
);

create index if not exists enr_clientes_ubicacion_cod_idx on public.enr_clientes_ubicacion (cod_cliente) where cod_cliente <> '';
create index if not exists enr_clientes_ubicacion_norm_idx on public.enr_clientes_ubicacion (cliente_norm);
create index if not exists enr_clientes_ubicacion_rif_idx on public.enr_clientes_ubicacion (rif_cedula) where rif_cedula <> '';
create index if not exists enr_clientes_ubicacion_zona_idx on public.enr_clientes_ubicacion (zona_codigo);

drop trigger if exists trg_enr_clientes_ubicacion_touch on public.enr_clientes_ubicacion;
create trigger trg_enr_clientes_ubicacion_touch
  before update on public.enr_clientes_ubicacion
  for each row execute function private.enr_touch_updated_at();

-- 4. Grants explícitos y RLS estricto
revoke all on public.enr_clientes_ubicacion from anon;
grant select, insert, update, delete on public.enr_clientes_ubicacion to authenticated, service_role;
grant usage, select on all sequences in schema public to authenticated, service_role;

alter table public.enr_clientes_ubicacion enable row level security;

drop policy if exists "enr_clientes_ubicacion_select" on public.enr_clientes_ubicacion;
create policy "enr_clientes_ubicacion_select" on public.enr_clientes_ubicacion
  for select to authenticated
  using ((select private.enr_current_role()) is not null);

drop policy if exists "enr_clientes_ubicacion_insert" on public.enr_clientes_ubicacion;
create policy "enr_clientes_ubicacion_insert" on public.enr_clientes_ubicacion
  for insert to authenticated
  with check ((select private.enr_current_role()) in ('MASTER', 'COORDINADOR_RUTAS', 'SUPERVISOR_FLOTA'));

drop policy if exists "enr_clientes_ubicacion_update" on public.enr_clientes_ubicacion;
create policy "enr_clientes_ubicacion_update" on public.enr_clientes_ubicacion
  for update to authenticated
  using ((select private.enr_current_role()) in ('MASTER', 'COORDINADOR_RUTAS', 'SUPERVISOR_FLOTA'))
  with check ((select private.enr_current_role()) in ('MASTER', 'COORDINADOR_RUTAS', 'SUPERVISOR_FLOTA'));

drop policy if exists "enr_clientes_ubicacion_delete" on public.enr_clientes_ubicacion;
create policy "enr_clientes_ubicacion_delete" on public.enr_clientes_ubicacion
  for delete to authenticated
  using ((select private.enr_current_role()) = 'MASTER');

notify pgrst, 'reload schema';

commit;
