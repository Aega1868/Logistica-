-- ============================================================================
-- ENRUTADOR CODIZULCA — Esquema Relacional Compacto para Supabase (Postgres 17)
-- Proyecto destino: Incidencias Codizulca (lncccovvljvmgkvrrwpl)
-- Aislamiento total: Todas las tablas usan prefijo `enr_` para NO tocar ni
-- colisionar con las tablas existentes (clients, facturas, incidencias, etc.).
-- Optimizado para mínimo consumo de almacenamiento y seguridad RLS estricta.
-- ============================================================================

begin;

-- 1. Esquema privado (no expuesto en Data API) para helpers RLS seguros
create schema if not exists private;

-- 2. Tabla de usuarios y roles propios del Enrutador (vinculada a auth.users)
create table if not exists public.enr_usuarios (
  id bigint generated always as identity primary key,
  auth_user_id uuid unique references auth.users(id) on delete set null,
  username text unique not null,
  nombre text not null,
  email text unique,
  rol text not null check (rol in ('MASTER', 'COORDINADOR_RUTAS', 'SUPERVISOR_FLOTA', 'CONSULTA_ALMACEN')),
  activo boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists enr_usuarios_auth_user_id_idx on public.enr_usuarios (auth_user_id);

-- Helper RLS en esquema privado (evita recursión y NO usa user_metadata)
create or replace function private.enr_current_role()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select u.rol
  from public.enr_usuarios u
  where u.auth_user_id = (select auth.uid())
    and u.activo = true
  limit 1;
$$;

revoke all on schema private from public, anon;
grant usage on schema private to authenticated, service_role;
revoke all on function private.enr_current_role() from public, anon;
grant execute on function private.enr_current_role() to authenticated, service_role;

-- 3. Zonas operativas (02_zonas.csv)
create table if not exists public.enr_zonas (
  codigo text primary key,
  prefijo text not null,
  nombre text not null,
  etiqueta_corta text not null,
  es_urbana boolean not null default false,
  frecuencia text not null default '',
  capacidad_recomendada text not null default '',
  min_camion_kg integer not null default 0 check (min_camion_kg >= 0),
  max_camion_kg integer not null default 9800 check (max_camion_kg >= 0),
  max_paradas smallint not null default 26 check (max_paradas > 0),
  zonas_adyacentes text not null default '',
  notas text not null default ''
);

-- 4. Catálogo de ciudades -> zonas y orden de corredor LIFO (03_ciudades_zonas.csv)
create table if not exists public.enr_ciudades_zonas (
  clave_ciudad text primary key,
  ciudad_mostrar text not null,
  zona_codigo text not null references public.enr_zonas(codigo) on update cascade,
  zona_corta text not null,
  orden_corredor smallint not null default 1 check (orden_corredor >= 1),
  es_personalizada boolean not null default false
);

create index if not exists enr_ciudades_zonas_zona_codigo_idx on public.enr_ciudades_zonas (zona_codigo);

-- 5. Flota de camiones (01_flota_camiones.csv)
create table if not exists public.enr_flota_camiones (
  placa text primary key,
  vehiculo text not null,
  carroceria text not null check (carroceria in ('CAVA', 'FURGON', 'PANEL', 'OTRO')),
  clase text not null check (clase in ('CAMION', 'CAMIONETA', 'OTRO')),
  clasificacion text not null check (clasificacion in ('5TON FRIO', '5TON SECO', 'GASOLINA', 'OTRO')),
  capacidad_kg numeric(10,2) not null check (capacidad_kg > 0),
  capacidad_ton numeric(8,3) not null check (capacidad_ton > 0),
  chofer text not null default 'POR ASIGNAR',
  estado text not null default 'DISPONIBLE' check (estado in ('DISPONIBLE', 'EN_RUTA', 'REPARACION', 'DANADO')),
  disponible boolean not null default true,
  updated_at timestamptz not null default now()
);

create index if not exists enr_flota_estado_clasif_idx on public.enr_flota_camiones (estado, clasificacion);

-- 6. Palabras clave de cadena de frío (04_palabras_clave_frio.csv)
create table if not exists public.enr_palabras_clave_frio (
  palabra_clave text primary key,
  activa boolean not null default true
);

-- 7. Parámetros configurables del enrutador (05_reglas_configuracion.csv)
create table if not exists public.enr_reglas_configuracion (
  clave text primary key,
  valor text not null,
  tipo text not null check (tipo in ('integer', 'decimal', 'boolean', 'string')),
  descripcion text not null default '',
  updated_at timestamptz not null default now()
);

-- 8. Categorías de productos para Picking (07_categorias_productos.csv)
create table if not exists public.enr_categorias_productos (
  categoria text primary key,
  perfil_termico_base text not null check (perfil_termico_base in ('FRIO', 'SECO', 'CONGELADO')),
  patron_regex text not null,
  prioridad smallint not null default 99
);

-- 9. Rutas confirmadas / historial operativo
create table if not exists public.enr_rutas (
  id bigint generated always as identity primary key,
  codigo_registro text unique not null,
  codigo_sim text not null,
  fecha_despacho date not null default current_date,
  zona_codigo text references public.enr_zonas(codigo) on update cascade,
  camion_placa text references public.enr_flota_camiones(placa) on update cascade on delete set null,
  chofer text not null default 'POR ASIGNAR',
  coordinador text not null default '',
  perfil_termico text not null default 'SECO' check (perfil_termico in ('FRIO', 'SECO', 'MIXTO', 'CONGELADO')),
  total_pedidos smallint not null default 0,
  total_clientes smallint not null default 0,
  total_cajas integer not null default 0,
  peso_total_kg numeric(10,2) not null default 0,
  ocupacion_pct numeric(5,2) not null default 0,
  estado text not null default 'CONFIRMADA' check (estado in ('CONFIRMADA', 'EN_RUTA', 'ENTREGADA', 'ANULADA')),
  notas text not null default '',
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists enr_rutas_fecha_estado_idx on public.enr_rutas (fecha_despacho desc, estado);
create index if not exists enr_rutas_camion_placa_idx on public.enr_rutas (camion_placa);
create index if not exists enr_rutas_zona_codigo_idx on public.enr_rutas (zona_codigo);
create index if not exists enr_rutas_created_by_idx on public.enr_rutas (created_by);

-- 10. Cuadro de Detalle de Pedidos (06_plantilla_detalle_pedidos.csv)
create table if not exists public.enr_pedidos (
  id bigint generated always as identity primary key,
  nro_pedido text not null,
  archivo_origen text not null default '',
  vendedor text not null default 'SIN VENDEDOR',
  cod_cliente text not null default '',
  cliente text not null,
  ciudad text not null default '',
  zona_codigo text references public.enr_zonas(codigo) on update cascade,
  zona_auto text not null default '',
  cajas integer not null default 0 check (cajas >= 0),
  peso_kg numeric(10,2) not null default 0 check (peso_kg >= 0),
  perfil_termico text not null default 'SECO' check (perfil_termico in ('FRIO', 'SECO', 'MIXTO', 'CONGELADO')),
  ruta_id bigint references public.enr_rutas(id) on delete set null,
  ruta_asignada text not null default '',
  orden_lifo smallint,
  total_pedido numeric(12,2) not null default 0,
  es_outlier boolean not null default false,
  motivo_outlier text not null default '',
  estado text not null default 'PENDIENTE' check (estado in ('PENDIENTE', 'ASIGNADO', 'EN_RUTA', 'ENTREGADO', 'ANULADO')),
  fecha_carga date not null default current_date,
  created_at timestamptz not null default now()
);

create index if not exists enr_pedidos_ruta_id_idx on public.enr_pedidos (ruta_id);
create index if not exists enr_pedidos_zona_codigo_idx on public.enr_pedidos (zona_codigo);
create index if not exists enr_pedidos_fecha_estado_idx on public.enr_pedidos (fecha_carga desc, estado);
-- Evita despachos duplicados del mismo nro_pedido mientras no esté anulado
create unique index if not exists enr_pedidos_nro_pedido_activo_uidx
  on public.enr_pedidos (nro_pedido)
  where estado <> 'ANULADO';

-- 11. Ítems / SKUs por pedido (compacto, para reporte de Picking)
create table if not exists public.enr_pedido_items (
  id bigint generated always as identity primary key,
  pedido_id bigint not null references public.enr_pedidos(id) on delete cascade,
  codigo_sku text not null default '',
  descripcion text not null,
  categoria text not null default 'VÍVERES / SECOS',
  perfil_termico text not null default 'SECO' check (perfil_termico in ('FRIO', 'SECO', 'CONGELADO')),
  cajas integer not null default 0 check (cajas >= 0),
  unidades integer not null default 0 check (unidades >= 0),
  peso_kg numeric(10,2) not null default 0 check (peso_kg >= 0)
);

create index if not exists enr_pedido_items_pedido_id_idx on public.enr_pedido_items (pedido_id);

-- ============================================================================
-- TRIGGERS DE INTEGRIDAD (corrigen bugs críticos detectados en la auditoría)
-- ============================================================================

-- A) Mantener updated_at automáticamente
create or replace function private.enr_touch_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists trg_enr_usuarios_touch on public.enr_usuarios;
create trigger trg_enr_usuarios_touch
  before update on public.enr_usuarios
  for each row execute function private.enr_touch_updated_at();

drop trigger if exists trg_enr_flota_touch on public.enr_flota_camiones;
create trigger trg_enr_flota_touch
  before update on public.enr_flota_camiones
  for each row execute function private.enr_touch_updated_at();

drop trigger if exists trg_enr_reglas_touch on public.enr_reglas_configuracion;
create trigger trg_enr_reglas_touch
  before update on public.enr_reglas_configuracion
  for each row execute function private.enr_touch_updated_at();

drop trigger if exists trg_enr_rutas_touch on public.enr_rutas;
create trigger trg_enr_rutas_touch
  before update on public.enr_rutas
  for each row execute function private.enr_touch_updated_at();

-- B) Sincronizar automáticamente Flota <-> Estado de Ruta
-- Al pasar una ruta a EN_RUTA -> camión pasa a EN_RUTA (disponible=false)
-- Al pasar a ENTREGADA o ANULADA -> libera camión a DISPONIBLE (si no tiene otra ruta EN_RUTA)
create or replace function private.enr_sync_fleet_on_route_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.camion_placa is not null then
    if new.estado = 'EN_RUTA' then
      update public.enr_flota_camiones
      set estado = 'EN_RUTA', disponible = false, updated_at = now()
      where placa = new.camion_placa and estado not in ('REPARACION', 'DANADO');
    elsif new.estado in ('ENTREGADA', 'ANULADA') then
      if not exists (
        select 1 from public.enr_rutas
        where camion_placa = new.camion_placa
          and estado = 'EN_RUTA'
          and id <> new.id
      ) then
        update public.enr_flota_camiones
        set estado = 'DISPONIBLE', disponible = true, updated_at = now()
        where placa = new.camion_placa and estado = 'EN_RUTA';
      end if;
    end if;
  end if;

  -- Si se cambió de camión en una ruta EN_RUTA, liberar el camión anterior
  if tg_op = 'UPDATE' and old.camion_placa is not null and old.camion_placa is distinct from new.camion_placa then
    if not exists (
      select 1 from public.enr_rutas
      where camion_placa = old.camion_placa
        and estado = 'EN_RUTA'
        and id <> new.id
    ) then
      update public.enr_flota_camiones
      set estado = 'DISPONIBLE', disponible = true, updated_at = now()
      where placa = old.camion_placa and estado = 'EN_RUTA';
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_enr_sync_fleet on public.enr_rutas;
create trigger trg_enr_sync_fleet
  after insert or update of estado, camion_placa on public.enr_rutas
  for each row execute function private.enr_sync_fleet_on_route_change();

-- ============================================================================
-- GRANTS EXPLÍCITOS Y ROW LEVEL SECURITY (RLS) EN TODAS LAS TABLAS `enr_*`
-- ============================================================================

-- Revocar acceso anónimo (app 100% interna autenticada)
revoke all on
  public.enr_usuarios,
  public.enr_zonas,
  public.enr_ciudades_zonas,
  public.enr_flota_camiones,
  public.enr_palabras_clave_frio,
  public.enr_reglas_configuracion,
  public.enr_categorias_productos,
  public.enr_rutas,
  public.enr_pedidos,
  public.enr_pedido_items
from anon;

grant select, insert, update, delete on
  public.enr_usuarios,
  public.enr_zonas,
  public.enr_ciudades_zonas,
  public.enr_flota_camiones,
  public.enr_palabras_clave_frio,
  public.enr_reglas_configuracion,
  public.enr_categorias_productos,
  public.enr_rutas,
  public.enr_pedidos,
  public.enr_pedido_items
to authenticated, service_role;

grant usage, select on all sequences in schema public to authenticated, service_role;

alter table public.enr_usuarios enable row level security;
alter table public.enr_zonas enable row level security;
alter table public.enr_ciudades_zonas enable row level security;
alter table public.enr_flota_camiones enable row level security;
alter table public.enr_palabras_clave_frio enable row level security;
alter table public.enr_reglas_configuracion enable row level security;
alter table public.enr_categorias_productos enable row level security;
alter table public.enr_rutas enable row level security;
alter table public.enr_pedidos enable row level security;
alter table public.enr_pedido_items enable row level security;

-- Políticas: enr_usuarios (cada quien ve su perfil; MASTER gestiona todos)
drop policy if exists "enr_usuarios_select" on public.enr_usuarios;
create policy "enr_usuarios_select" on public.enr_usuarios
  for select to authenticated
  using (auth_user_id = (select auth.uid()) or (select private.enr_current_role()) = 'MASTER');

drop policy if exists "enr_usuarios_master_insert" on public.enr_usuarios;
create policy "enr_usuarios_master_insert" on public.enr_usuarios
  for insert to authenticated
  with check ((select private.enr_current_role()) = 'MASTER');

drop policy if exists "enr_usuarios_master_update" on public.enr_usuarios;
create policy "enr_usuarios_master_update" on public.enr_usuarios
  for update to authenticated
  using ((select private.enr_current_role()) = 'MASTER')
  with check ((select private.enr_current_role()) = 'MASTER');

drop policy if exists "enr_usuarios_master_delete" on public.enr_usuarios;
create policy "enr_usuarios_master_delete" on public.enr_usuarios
  for delete to authenticated
  using ((select private.enr_current_role()) = 'MASTER');

-- Políticas: Catálogos de lectura para todos los usuarios activos del Enrutador; escritura solo MASTER
-- (enr_zonas, enr_ciudades_zonas, enr_palabras_clave_frio, enr_reglas_configuracion, enr_categorias_productos)
do $$
declare
  tbl text;
begin
  foreach tbl in array array[
    'enr_zonas',
    'enr_ciudades_zonas',
    'enr_palabras_clave_frio',
    'enr_reglas_configuracion',
    'enr_categorias_productos'
  ] loop
    execute format('drop policy if exists "%1$s_select" on public.%1$I;', tbl);
    execute format($p$
      create policy "%1$s_select" on public.%1$I
        for select to authenticated
        using ((select private.enr_current_role()) is not null);
    $p$, tbl);

    execute format('drop policy if exists "%1$s_master_insert" on public.%1$I;', tbl);
    execute format($p$
      create policy "%1$s_master_insert" on public.%1$I
        for insert to authenticated
        with check ((select private.enr_current_role()) = 'MASTER');
    $p$, tbl);

    execute format('drop policy if exists "%1$s_master_update" on public.%1$I;', tbl);
    execute format($p$
      create policy "%1$s_master_update" on public.%1$I
        for update to authenticated
        using ((select private.enr_current_role()) = 'MASTER')
        with check ((select private.enr_current_role()) = 'MASTER');
    $p$, tbl);

    execute format('drop policy if exists "%1$s_master_delete" on public.%1$I;', tbl);
    execute format($p$
      create policy "%1$s_master_delete" on public.%1$I
        for delete to authenticated
        using ((select private.enr_current_role()) = 'MASTER');
    $p$, tbl);
  end loop;
end $$;

-- Políticas: enr_flota_camiones (lectura todos los roles activos; gestión MASTER y SUPERVISOR_FLOTA)
drop policy if exists "enr_flota_select" on public.enr_flota_camiones;
create policy "enr_flota_select" on public.enr_flota_camiones
  for select to authenticated
  using ((select private.enr_current_role()) is not null);

drop policy if exists "enr_flota_insert" on public.enr_flota_camiones;
create policy "enr_flota_insert" on public.enr_flota_camiones
  for insert to authenticated
  with check ((select private.enr_current_role()) in ('MASTER', 'SUPERVISOR_FLOTA'));

drop policy if exists "enr_flota_update" on public.enr_flota_camiones;
create policy "enr_flota_update" on public.enr_flota_camiones
  for update to authenticated
  using ((select private.enr_current_role()) in ('MASTER', 'SUPERVISOR_FLOTA'))
  with check ((select private.enr_current_role()) in ('MASTER', 'SUPERVISOR_FLOTA'));

drop policy if exists "enr_flota_delete" on public.enr_flota_camiones;
create policy "enr_flota_delete" on public.enr_flota_camiones
  for delete to authenticated
  using ((select private.enr_current_role()) = 'MASTER');

-- Políticas: enr_rutas, enr_pedidos, enr_pedido_items
-- Lectura: todos los roles activos; escritura: MASTER y COORDINADOR_RUTAS (y SUPERVISOR_FLOTA puede actualizar estado de ruta)
drop policy if exists "enr_rutas_select" on public.enr_rutas;
create policy "enr_rutas_select" on public.enr_rutas
  for select to authenticated
  using ((select private.enr_current_role()) is not null);

drop policy if exists "enr_rutas_insert" on public.enr_rutas;
create policy "enr_rutas_insert" on public.enr_rutas
  for insert to authenticated
  with check ((select private.enr_current_role()) in ('MASTER', 'COORDINADOR_RUTAS'));

drop policy if exists "enr_rutas_update" on public.enr_rutas;
create policy "enr_rutas_update" on public.enr_rutas
  for update to authenticated
  using ((select private.enr_current_role()) in ('MASTER', 'COORDINADOR_RUTAS', 'SUPERVISOR_FLOTA'))
  with check ((select private.enr_current_role()) in ('MASTER', 'COORDINADOR_RUTAS', 'SUPERVISOR_FLOTA'));

drop policy if exists "enr_rutas_delete" on public.enr_rutas;
create policy "enr_rutas_delete" on public.enr_rutas
  for delete to authenticated
  using ((select private.enr_current_role()) = 'MASTER');

drop policy if exists "enr_pedidos_select" on public.enr_pedidos;
create policy "enr_pedidos_select" on public.enr_pedidos
  for select to authenticated
  using ((select private.enr_current_role()) is not null);

drop policy if exists "enr_pedidos_insert" on public.enr_pedidos;
create policy "enr_pedidos_insert" on public.enr_pedidos
  for insert to authenticated
  with check ((select private.enr_current_role()) in ('MASTER', 'COORDINADOR_RUTAS'));

drop policy if exists "enr_pedidos_update" on public.enr_pedidos;
create policy "enr_pedidos_update" on public.enr_pedidos
  for update to authenticated
  using ((select private.enr_current_role()) in ('MASTER', 'COORDINADOR_RUTAS'))
  with check ((select private.enr_current_role()) in ('MASTER', 'COORDINADOR_RUTAS'));

drop policy if exists "enr_pedidos_delete" on public.enr_pedidos;
create policy "enr_pedidos_delete" on public.enr_pedidos
  for delete to authenticated
  using ((select private.enr_current_role()) in ('MASTER', 'COORDINADOR_RUTAS'));

drop policy if exists "enr_pedido_items_select" on public.enr_pedido_items;
create policy "enr_pedido_items_select" on public.enr_pedido_items
  for select to authenticated
  using ((select private.enr_current_role()) is not null);

drop policy if exists "enr_pedido_items_insert" on public.enr_pedido_items;
create policy "enr_pedido_items_insert" on public.enr_pedido_items
  for insert to authenticated
  with check ((select private.enr_current_role()) in ('MASTER', 'COORDINADOR_RUTAS'));

drop policy if exists "enr_pedido_items_update" on public.enr_pedido_items;
create policy "enr_pedido_items_update" on public.enr_pedido_items
  for update to authenticated
  using ((select private.enr_current_role()) in ('MASTER', 'COORDINADOR_RUTAS'))
  with check ((select private.enr_current_role()) in ('MASTER', 'COORDINADOR_RUTAS'));

drop policy if exists "enr_pedido_items_delete" on public.enr_pedido_items;
create policy "enr_pedido_items_delete" on public.enr_pedido_items
  for delete to authenticated
  using ((select private.enr_current_role()) in ('MASTER', 'COORDINADOR_RUTAS'));

-- Recargar caché del esquema de PostgREST automáticamente
notify pgrst, 'reload schema';

commit;
