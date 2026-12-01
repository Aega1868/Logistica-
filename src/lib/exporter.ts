import * as XLSX from 'xlsx';
import { resolveSellerDisplayName } from './sellerDirectory';
import type {
  EnrClienteUbicacion,
  EnrPedidoDb,
  EnrRutaDb,
  SimOrder,
  SimRoute,
} from '../types';

function stamp(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(
    d.getHours()
  )}${pad(d.getMinutes())}`;
}

function autoFitColumns(rows: Record<string, unknown>[]): XLSX.ColInfo[] {
  if (rows.length === 0) return [];
  const keys = Object.keys(rows[0]);
  return keys.map((k) => {
    const maxLen = Math.max(
      k.length,
      ...rows.slice(0, 200).map((r) => String(r[k] ?? '').length)
    );
    return { wch: Math.min(44, Math.max(11, maxLen + 2)) };
  });
}

function appendJsonSheet(
  wb: XLSX.WorkBook,
  name: string,
  rows: Record<string, unknown>[]
): void {
  const ws = XLSX.utils.json_to_sheet(rows.length > 0 ? rows : [{ Info: 'Sin registros' }]);
  ws['!cols'] = autoFitColumns(rows);
  XLSX.utils.book_append_sheet(wb, ws, name.slice(0, 31));
}

export interface ProductRouteAgg {
  ruta: string;
  camion: string;
  categoria: string;
  perfil: string;
  codigo: string;
  descripcion: string;
  cajas: number;
  unidades: number;
  pesoKg: number;
}

export function aggregateProductsByRoute(routes: SimRoute[]): {
  byRoute: ProductRouteAgg[];
  consolidated: Omit<ProductRouteAgg, 'ruta' | 'camion'>[];
} {
  const routeMap = new Map<string, ProductRouteAgg>();
  const dayMap = new Map<string, Omit<ProductRouteAgg, 'ruta' | 'camion'>>();

  for (const r of routes) {
    for (const o of r.orders) {
      for (const it of o.items) {
        const rKey = `${r.id}||${it.codigo}||${it.descripcion}`;
        const existingR = routeMap.get(rKey);
        if (existingR) {
          existingR.cajas += it.cajas;
          existingR.unidades += it.unidades;
          existingR.pesoKg = +(existingR.pesoKg + it.pesoKg).toFixed(2);
        } else {
          routeMap.set(rKey, {
            ruta: r.id,
            camion: r.camionPlaca || 'SIN CAMION',
            categoria: it.categoria,
            perfil: it.perfilTermico,
            codigo: it.codigo,
            descripcion: it.descripcion,
            cajas: it.cajas,
            unidades: it.unidades,
            pesoKg: +it.pesoKg.toFixed(2),
          });
        }

        const dKey = `${it.codigo}||${it.descripcion}`;
        const existingD = dayMap.get(dKey);
        if (existingD) {
          existingD.cajas += it.cajas;
          existingD.unidades += it.unidades;
          existingD.pesoKg = +(existingD.pesoKg + it.pesoKg).toFixed(2);
        } else {
          dayMap.set(dKey, {
            categoria: it.categoria,
            perfil: it.perfilTermico,
            codigo: it.codigo,
            descripcion: it.descripcion,
            cajas: it.cajas,
            unidades: it.unidades,
            pesoKg: +it.pesoKg.toFixed(2),
          });
        }
      }
    }
  }

  const byRoute = Array.from(routeMap.values()).sort(
    (a, b) =>
      a.ruta.localeCompare(b.ruta) ||
      a.categoria.localeCompare(b.categoria) ||
      b.pesoKg - a.pesoKg
  );
  const consolidated = Array.from(dayMap.values()).sort(
    (a, b) => a.categoria.localeCompare(b.categoria) || b.pesoKg - a.pesoKg
  );

  return { byRoute, consolidated };
}

/**
 * Excel Completo de Simulación (6 hojas exactas compatibles con operación Codizulca).
 */
export function exportFullSimulationExcel(routes: SimRoute[], orders: SimOrder[]): void {
  const wb = XLSX.utils.book_new();

  // 1_Resumen_Rutas
  const s1 = routes.map((r) => ({
    Ruta: r.id,
    Zona: r.zonaCodigo,
    Descripcion_Zona: r.zonaLabel,
    Corredor: r.corredor,
    Perfil_Termico: r.perfilTermico,
    Placa: r.camionPlaca || 'SIN ASIGNAR',
    Vehiculo: r.vehiculo,
    Clasificacion: r.clasificacion,
    Chofer: r.chofer,
    Capacidad_Kg: r.capacidadKg,
    Pedidos: r.totalPedidos,
    Clientes_Paradas: r.totalClientes,
    Cajas: r.totalCajas,
    Peso_Kg: r.pesoTotalKg,
    Ocupacion_Pct: r.ocupacionPct,
    Distancia_Est_Km: r.estimatedDistanceKm,
    Tiempo_Seguro_Min: r.estimatedTotalMin,
    Fin_Estimado: r.estimatedFinishLabel,
    Estado_Capacidad: r.alertaCapacidad,
    Justificacion: r.justificacion,
  }));
  appendJsonSheet(wb, '1_Resumen_Rutas', s1);

  // 2_Detalle_Simulador (Cuadro de Detalle completo)
  const s2 = orders.map((o) => ({
    Pedido: o.nroPedido,
    Archivo: o.archivoOrigen,
    Vendedor: o.vendedor,
    Cod_Cliente: o.codCliente,
    Cliente: o.cliente,
    Ciudad: o.displayCity,
    Zona: o.zonaAuto,
    Cajas: o.cajas,
    Peso_Kg: o.pesoKg,
    Perfil_Termico: o.perfilTermico,
    Ruta_Asignada: o.rutaAsignada,
    GPS_Fuente: o.gpsSource,
    Latitud: o.latitud ?? '',
    Longitud: o.longitud ?? '',
    Outlier: o.esOutlier ? o.motivoOutlier : '',
  }));
  appendJsonSheet(wb, '2_Detalle_Simulador', s2);

  // 3_Hoja_Carga_LIFO
  const s3: Record<string, unknown>[] = [];
  for (const r of routes) {
    const total = r.lifoLoadSequence.length;
    r.lifoLoadSequence.forEach((o, idx) => {
      s3.push({
        Ruta: r.id,
        Placa: r.camionPlaca || 'SIN ASIGNAR',
        Chofer: r.chofer,
        Orden_Carga_LIFO: idx + 1,
        Orden_Descarga: total - idx,
        Indicacion_Carga:
          idx === 0
            ? 'CARGAR 1RO (AL FONDO)'
            : idx === total - 1
            ? 'CARGAR ÚLTIMO (PUERTA)'
            : `POSICIÓN ${idx + 1}`,
        Pedido: o.nroPedido,
        Cliente: o.cliente,
        Ciudad: o.displayCity,
        Cajas: o.cajas,
        Peso_Kg: o.pesoKg,
        Perfil_Termico: o.perfilTermico,
      });
    });
  }
  appendJsonSheet(wb, '3_Hoja_Carga_LIFO', s3);

  // 4_Pedidos_S4us_A_I
  const s4 = orders.map((o) => ({
    Nro_Pedido: o.nroPedido,
    Vendedor: o.vendedor,
    Cod_Cliente: o.codCliente,
    Cliente: o.cliente,
    Ciudad: o.displayCity,
    Cajas: o.cajas,
    Peso_Kg: o.pesoKg,
    Total_Pedido: o.totalPedido,
    Perfil_Termico: o.perfilTermico,
  }));
  appendJsonSheet(wb, '4_Pedidos_S4us_A_I', s4);

  // 5 & 6 Picking
  const { byRoute, consolidated } = aggregateProductsByRoute(routes);
  appendJsonSheet(
    wb,
    '5_Productos_por_Ruta',
    byRoute.map((p) => ({
      Ruta: p.ruta,
      Camion: p.camion,
      Categoria: p.categoria,
      Perfil_Termico: p.perfil,
      Codigo_SKU: p.codigo,
      Descripcion: p.descripcion,
      Cajas: p.cajas,
      Unidades: p.unidades,
      Peso_Kg: p.pesoKg,
    }))
  );
  appendJsonSheet(
    wb,
    '6_Resumen_Productos_Dia',
    consolidated.map((p) => ({
      Categoria: p.categoria,
      Perfil_Termico: p.perfil,
      Codigo_SKU: p.codigo,
      Descripcion: p.descripcion,
      Cajas_Totales: p.cajas,
      Unidades_Totales: p.unidades,
      Peso_Total_Kg: p.pesoKg,
    }))
  );

  XLSX.writeFile(wb, `Simulacion_Rutas_Codizulca_${stamp()}.xlsx`);
}

export function exportProductReportExcel(routes: SimRoute[]): void {
  const wb = XLSX.utils.book_new();
  const { byRoute, consolidated } = aggregateProductsByRoute(routes);

  appendJsonSheet(
    wb,
    'Productos_por_Ruta',
    byRoute.map((p) => ({
      Ruta: p.ruta,
      Camion: p.camion,
      Categoria: p.categoria,
      Perfil_Termico: p.perfil,
      Codigo_SKU: p.codigo,
      Descripcion: p.descripcion,
      Cajas: p.cajas,
      Unidades: p.unidades,
      Peso_Kg: p.pesoKg,
    }))
  );
  appendJsonSheet(
    wb,
    'Consolidado_Productos_Dia',
    consolidated.map((p) => ({
      Categoria: p.categoria,
      Perfil_Termico: p.perfil,
      Codigo_SKU: p.codigo,
      Descripcion: p.descripcion,
      Cajas_Totales: p.cajas,
      Unidades_Totales: p.unidades,
      Peso_Total_Kg: p.pesoKg,
    }))
  );

  XLSX.writeFile(wb, `Reporte_Picking_Codizulca_${stamp()}.xlsx`);
}

export function exportPedidosOnlyAI(orders: SimOrder[]): void {
  const wb = XLSX.utils.book_new();
  const rows = orders.map((o) => ({
    Nro_Pedido: o.nroPedido,
    Vendedor: o.vendedor,
    Cod_Cliente: o.codCliente,
    Cliente: o.cliente,
    Ciudad: o.displayCity,
    Cajas: o.cajas,
    Peso_Kg: o.pesoKg,
    Total_Pedido: o.totalPedido,
    Perfil_Termico: o.perfilTermico,
  }));
  appendJsonSheet(wb, 'Pedidos_S4us', rows);
  XLSX.writeFile(wb, `Pedidos_S4us_A_I_${stamp()}.xlsx`);
}

export async function copyOrdersForExcel(orders: SimOrder[]): Promise<void> {
  const tsv = orders
    .map((o) =>
      [
        o.nroPedido,
        o.vendedor,
        o.codCliente,
        o.cliente,
        o.displayCity,
        o.cajas,
        o.pesoKg,
        o.totalPedido,
        o.perfilTermico,
      ].join('\t')
    )
    .join('\n');
  await navigator.clipboard.writeText(tsv);
}

export function exportHistoryExcel(
  routes: EnrRutaDb[],
  orders: EnrPedidoDb[]
): void {
  const wb = XLSX.utils.book_new();
  appendJsonSheet(
    wb,
    'Resumen_Historial_Rutas',
    routes.map((r) => ({
      Codigo_Registro: r.codigo_registro,
      Ruta_Sim: r.codigo_sim,
      Fecha_Despacho: r.fecha_despacho,
      Zona: r.zona_codigo || '',
      Camion_Placa: r.camion_placa || 'RETIRO',
      Chofer: r.chofer,
      Coordinador: r.coordinador,
      Perfil_Termico: r.perfil_termico,
      Pedidos: r.total_pedidos,
      Clientes: r.total_clientes,
      Cajas: r.total_cajas,
      Peso_Kg: r.peso_total_kg,
      Ocupacion_Pct: r.ocupacion_pct,
      Estado: r.estado,
      Notas: r.notas,
    }))
  );

  const routeCodeById = new Map<number, string>();
  routes.forEach((r) => routeCodeById.set(r.id, r.codigo_registro));

  appendJsonSheet(
    wb,
    'Detalle_Pedidos_Registrados',
    orders.map((o) => ({
      Codigo_Ruta: o.ruta_id ? routeCodeById.get(o.ruta_id) || '' : '',
      Ruta_Asignada: o.ruta_asignada,
      Orden_LIFO: o.orden_lifo ?? '',
      Pedido: o.nro_pedido,
      Archivo: o.archivo_origen,
      Vendedor: o.vendedor,
      Cod_Cliente: o.cod_cliente,
      Cliente: o.cliente,
      Ciudad: o.ciudad,
      Zona: o.zona_auto || o.zona_codigo || '',
      Cajas: o.cajas,
      Peso_Kg: o.peso_kg,
      Perfil_Termico: o.perfil_termico,
      Estado: o.estado,
    }))
  );

  XLSX.writeFile(wb, `Historial_Rutas_Codizulca_${stamp()}.xlsx`);
}

export function exportClientsExcel(clients: EnrClienteUbicacion[]): void {
  const wb = XLSX.utils.book_new();
  appendJsonSheet(
    wb,
    'Clientes_GPS_Codizulca',
    clients.map((c) => ({
      RIF_Cedula: c.rif_cedula,
      Cod_Cliente: c.cod_cliente,
      Cliente: c.cliente,
      Tipo: c.tipo_cliente,
      Vendedor: resolveSellerDisplayName(c.vendedor),
      Telefono: c.telefono,
      Estado: c.estado_geo,
      Municipio: c.municipio,
      Zona: c.zona_codigo || '',
      Latitud: c.latitud ?? '',
      Longitud: c.longitud ?? '',
      Max_Camion_Kg: c.max_camion_kg ?? '',
    }))
  );
  XLSX.writeFile(wb, `Clientes_GPS_Codizulca_${stamp()}.xlsx`);
}
