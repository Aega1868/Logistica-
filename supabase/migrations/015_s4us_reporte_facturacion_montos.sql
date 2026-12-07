-- =============================================================================
-- Migración 015: Campos Financieros y Estatus S4us para Reporte de Facturación por Ruta
-- Fecha: 2026-12-07 | Proyecto: Enrutador Codizulca (Supabase)
-- Permite reproducir fielmente el "Reporte de Pedidos" de S4us por cada ruta
-- (Subtotal, Impuesto, Total, Sin Facturar Cajas/Unidades, D. Visita y Estatus)
-- tanto desde el Simulador como desde el Historial de Rutas confirmadas.
-- =============================================================================

BEGIN;

ALTER TABLE public.enr_pedidos
  ADD COLUMN IF NOT EXISTS subtotal numeric(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS impuesto numeric(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS dia_visita text NOT NULL DEFAULT 'TODOS',
  ADD COLUMN IF NOT EXISTS estatus_s4us text NOT NULL DEFAULT 'PENDIENTE';

ALTER TABLE public.enr_pedido_items
  ADD COLUMN IF NOT EXISTS subtotal numeric(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS impuesto numeric(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS total numeric(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS sin_facturar_cajas numeric(10,2),
  ADD COLUMN IF NOT EXISTS sin_facturar_unidades numeric(10,2);

COMMIT;
