import * as XLSX from 'xlsx';
import { resolveSellerDisplayName } from './sellerDirectory';
import type {
  EnrClienteUbicacion,
  EnrPedidoDb,
  EnrPedidoItemDb,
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
  orders: EnrPedidoDb[],
  items: EnrPedidoItemDb[] = [],
  customFileName?: string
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

  const routeById = new Map<number, EnrRutaDb>();
  routes.forEach((r) => routeById.set(r.id, r));

  // Filtrar pedidos solo a las rutas incluidas en el reporte (si hay rutas seleccionadas)
  const filteredOrders =
    routes.length > 0
      ? orders.filter((o) => o.ruta_id !== null && routeById.has(o.ruta_id))
      : orders;

  // Ordenar pedidos por ruta y secuencia LIFO
  const sortedOrders = [...filteredOrders].sort((a, b) => {
    const rA = a.ruta_id ?? 0;
    const rB = b.ruta_id ?? 0;
    if (rA !== rB) return rA - rB;
    return (a.orden_lifo ?? 9999) - (b.orden_lifo ?? 9999);
  });

  // Indexar items por pedido_id
  const itemsByOrderId = new Map<number, EnrPedidoItemDb[]>();
  for (const it of items) {
    const list = itemsByOrderId.get(it.pedido_id) ?? [];
    list.push(it);
    itemsByOrderId.set(it.pedido_id, list);
  }

  // Calcular número de parada por cliente dentro de cada ruta
  const stopMapByRoute = new Map<number, Map<string, number>>();
  const getClientNorm = (o: EnrPedidoDb) =>
    `${(o.cod_cliente || '').trim().toUpperCase()}||${(o.cliente || '').trim().toUpperCase()}`;

  for (const o of sortedOrders) {
    const rId = o.ruta_id ?? 0;
    let cMap = stopMapByRoute.get(rId);
    if (!cMap) {
      cMap = new Map<string, number>();
      stopMapByRoute.set(rId, cMap);
    }
    const ck = getClientNorm(o);
    if (!cMap.has(ck)) cMap.set(ck, cMap.size + 1);
  }

  // Hoja 2: Resumen consolidado por Cliente (pedidos, cajas, kilos y productos por cliente)
  type ClientAgg = {
    route: EnrRutaDb | undefined;
    rutaAsignada: string;
    parada: number;
    ordenLifoMin: number;
    codCliente: string;
    cliente: string;
    ciudad: string;
    vendedor: string;
    pedidos: string[];
    cajas: number;
    unidades: number;
    kilos: number;
    skuCount: number;
    productMap: Map<string, { desc: string; cajas: number; kg: number }>;
    perfiles: Set<string>;
    estado: string;
  };

  const clientGroups = new Map<string, ClientAgg>();
  for (const o of sortedOrders) {
    const rId = o.ruta_id ?? 0;
    const route = o.ruta_id ? routeById.get(o.ruta_id) : undefined;
    const ck = getClientNorm(o);
    const groupKey = `${rId}::${ck}`;
    const parada = stopMapByRoute.get(rId)?.get(ck) ?? 1;
    const orderItems = itemsByOrderId.get(o.id) ?? [];

    let agg = clientGroups.get(groupKey);
    if (!agg) {
      agg = {
        route,
        rutaAsignada: o.ruta_asignada,
        parada,
        ordenLifoMin: o.orden_lifo ?? 9999,
        codCliente: o.cod_cliente || '',
        cliente: o.cliente || '',
        ciudad: o.ciudad || '',
        vendedor: o.vendedor || '',
        pedidos: [],
        cajas: 0,
        unidades: 0,
        kilos: 0,
        skuCount: 0,
        productMap: new Map(),
        perfiles: new Set<string>(),
        estado: o.estado || '',
      };
      clientGroups.set(groupKey, agg);
    }

    if (o.nro_pedido && !agg.pedidos.includes(o.nro_pedido)) {
      agg.pedidos.push(o.nro_pedido);
    }
    agg.ordenLifoMin = Math.min(agg.ordenLifoMin, o.orden_lifo ?? 9999);
    agg.cajas += Number(o.cajas) || 0;
    agg.kilos += Number(o.peso_kg) || 0;
    if (o.perfil_termico) agg.perfiles.add(o.perfil_termico);

    for (const it of orderItems) {
      agg.unidades += Number(it.unidades) || 0;
      const pKey = (it.codigo_sku || it.descripcion || '').trim().toUpperCase();
      const prev = agg.productMap.get(pKey) ?? {
        desc: it.descripcion || it.codigo_sku || 'Producto',
        cajas: 0,
        kg: 0,
      };
      prev.cajas += Number(it.cajas) || 0;
      prev.kg += Number(it.peso_kg) || 0;
      agg.productMap.set(pKey, prev);
    }
  }

  const clientSummaryRows = Array.from(clientGroups.values()).map((g) => {
    const productosResumen = Array.from(g.productMap.values())
      .map((p) => `${p.desc} (${Number(p.cajas.toFixed(1))} cj · ${Number(p.kg.toFixed(2))} kg)`)
      .join(' | ');
    const perfil =
      g.perfiles.has('MIXTO') || (g.perfiles.has('FRIO') && g.perfiles.has('SECO'))
        ? 'MIXTO'
        : g.perfiles.has('CONGELADO')
          ? 'CONGELADO'
          : g.perfiles.has('FRIO')
            ? 'FRIO'
            : 'SECO';

    return {
      Codigo_Ruta: g.route?.codigo_registro || '',
      Ruta_Sim: g.route?.codigo_sim || g.rutaAsignada || '',
      Fecha_Despacho: g.route?.fecha_despacho || '',
      Zona: g.route?.zona_codigo || '',
      Camion_Placa: g.route?.camion_placa || 'RETIRO',
      Chofer: g.route?.chofer || '',
      Parada: `P${g.parada}`,
      Orden_LIFO: g.ordenLifoMin === 9999 ? '' : g.ordenLifoMin,
      Cod_Cliente: g.codCliente,
      Cliente: g.cliente,
      Ciudad: g.ciudad,
      Vendedor: g.vendedor,
      Cant_Pedidos: g.pedidos.length,
      Pedidos: g.pedidos.join(', '),
      Cant_Productos_SKU: g.productMap.size,
      Total_Cajas: Number(g.cajas.toFixed(2)),
      Total_Unidades: Number(g.unidades.toFixed(2)),
      Total_Kilos_Kg: Number(g.kilos.toFixed(2)),
      Detalle_Productos: productosResumen || '(Sin desglose SKU registrado)',
      Perfil_Termico: perfil,
      Estado: g.estado,
    };
  });

  appendJsonSheet(wb, 'Resumen_Por_Cliente', clientSummaryRows);

  // Hoja 3: Detalle línea por línea de Productos por Cliente y Pedido
  const productDetailRows: Record<string, unknown>[] = [];
  for (const o of sortedOrders) {
    const rId = o.ruta_id ?? 0;
    const route = o.ruta_id ? routeById.get(o.ruta_id) : undefined;
    const ck = getClientNorm(o);
    const parada = stopMapByRoute.get(rId)?.get(ck) ?? 1;
    const orderItems = itemsByOrderId.get(o.id) ?? [];

    if (orderItems.length > 0) {
      for (const it of orderItems) {
        productDetailRows.push({
          Codigo_Ruta: route?.codigo_registro || '',
          Ruta_Sim: route?.codigo_sim || o.ruta_asignada || '',
          Fecha_Despacho: route?.fecha_despacho || '',
          Zona: route?.zona_codigo || o.zona_codigo || '',
          Camion_Placa: route?.camion_placa || 'RETIRO',
          Chofer: route?.chofer || '',
          Parada: `P${parada}`,
          Orden_LIFO: o.orden_lifo ?? '',
          Pedido: o.nro_pedido,
          Cod_Cliente: o.cod_cliente,
          Cliente: o.cliente,
          Ciudad: o.ciudad,
          Vendedor: o.vendedor,
          Codigo_SKU: it.codigo_sku || '',
          Producto_Descripcion: it.descripcion || '',
          Categoria: it.categoria || '',
          Perfil_Termico_Prod: it.perfil_termico || o.perfil_termico,
          Cajas_Producto: Number((Number(it.cajas) || 0).toFixed(2)),
          Unidades_Producto: Number((Number(it.unidades) || 0).toFixed(2)),
          Kilos_Producto_Kg: Number((Number(it.peso_kg) || 0).toFixed(2)),
          Cajas_Total_Pedido: Number((Number(o.cajas) || 0).toFixed(2)),
          Kilos_Total_Pedido_Kg: Number((Number(o.peso_kg) || 0).toFixed(2)),
        });
      }
    } else {
      productDetailRows.push({
        Codigo_Ruta: route?.codigo_registro || '',
        Ruta_Sim: route?.codigo_sim || o.ruta_asignada || '',
        Fecha_Despacho: route?.fecha_despacho || '',
        Zona: route?.zona_codigo || o.zona_codigo || '',
        Camion_Placa: route?.camion_placa || 'RETIRO',
        Chofer: route?.chofer || '',
        Parada: `P${parada}`,
        Orden_LIFO: o.orden_lifo ?? '',
        Pedido: o.nro_pedido,
        Cod_Cliente: o.cod_cliente,
        Cliente: o.cliente,
        Ciudad: o.ciudad,
        Vendedor: o.vendedor,
        Codigo_SKU: '',
        Producto_Descripcion: '(Sin desglose SKU registrado)',
        Categoria: '',
        Perfil_Termico_Prod: o.perfil_termico,
        Cajas_Producto: Number((Number(o.cajas) || 0).toFixed(2)),
        Unidades_Producto: 0,
        Kilos_Producto_Kg: Number((Number(o.peso_kg) || 0).toFixed(2)),
        Cajas_Total_Pedido: Number((Number(o.cajas) || 0).toFixed(2)),
        Kilos_Total_Pedido_Kg: Number((Number(o.peso_kg) || 0).toFixed(2)),
      });
    }
  }

  appendJsonSheet(wb, 'Detalle_Productos_Cliente', productDetailRows);

  // Hoja 4: Detalle de Pedidos Registrados (enriquecido con cant. de productos y resumen)
  appendJsonSheet(
    wb,
    'Detalle_Pedidos_Registrados',
    sortedOrders.map((o) => {
      const orderItems = itemsByOrderId.get(o.id) ?? [];
      const resumenProd = orderItems
        .map(
          (it) =>
            `${it.descripcion || it.codigo_sku} (${Number((Number(it.cajas) || 0).toFixed(1))} cj · ${Number((Number(it.peso_kg) || 0).toFixed(2))} kg)`
        )
        .join(' | ');
      return {
        Codigo_Ruta: o.ruta_id ? routeById.get(o.ruta_id)?.codigo_registro || '' : '',
        Ruta_Asignada: o.ruta_asignada,
        Orden_LIFO: o.orden_lifo ?? '',
        Pedido: o.nro_pedido,
        Archivo: o.archivo_origen,
        Vendedor: o.vendedor,
        Cod_Cliente: o.cod_cliente,
        Cliente: o.cliente,
        Ciudad: o.ciudad,
        Zona: o.zona_auto || o.zona_codigo || '',
        Cant_Productos_SKU: orderItems.length,
        Cajas: o.cajas,
        Peso_Kg: o.peso_kg,
        Detalle_Productos: resumenProd || '(Sin desglose SKU registrado)',
        Perfil_Termico: o.perfil_termico,
        Estado: o.estado,
      };
    })
  );

  const fileName = customFileName || `Historial_Rutas_Codizulca_${stamp()}.xlsx`;
  XLSX.writeFile(wb, fileName);
}

export function exportSimRouteDetailExcel(route: SimRoute): void {
  const wb = XLSX.utils.book_new();
  const unloadOrders =
    route.unloadSequence && route.unloadSequence.length > 0
      ? route.unloadSequence
      : route.orders;

  const getClientKey = (o: SimRoute['orders'][number]) =>
    `${(o.codCliente || '').trim().toUpperCase()}||${(o.cliente || '').trim().toUpperCase()}`;

  // Mapear parada, ventana ETA y posición LIFO por cliente/pedido
  const stopNumByClient = new Map<string, number>();
  const etaByClientKey = new Map<string, string>();
  const etaByClientName = new Map<string, string>();
  const lifoIdxByOrder = new Map<string, number>();

  (route.lifoLoadSequence || []).forEach((o, idx) => {
    lifoIdxByOrder.set(`${o.nroPedido}||${getClientKey(o)}`, idx + 1);
  });

  if (route.stopWindows && route.stopWindows.length > 0) {
    route.stopWindows.forEach((sw) => {
      const label =
        sw.etaStartLabel && sw.etaEndLabel
          ? `${sw.etaStartLabel}–${sw.etaEndLabel}`
          : sw.etaStartLabel || '';
      if (sw.clientKey && label) {
        if (!etaByClientKey.has(sw.clientKey)) etaByClientKey.set(sw.clientKey, label);
        const upperKey = sw.clientKey.trim().toUpperCase();
        if (!etaByClientKey.has(upperKey)) etaByClientKey.set(upperKey, label);
      }
      const nameKey = (sw.cliente || '').trim().toUpperCase();
      if (nameKey && label && !etaByClientName.has(nameKey)) {
        etaByClientName.set(nameKey, label);
      }
    });
  }

  for (const o of unloadOrders) {
    const ck = getClientKey(o);
    if (!stopNumByClient.has(ck)) stopNumByClient.set(ck, stopNumByClient.size + 1);
  }

  // Hoja 1: Resumen_Por_Cliente (igual que Paradas y Pedidos en Ruta)
  type SimClientAgg = {
    parada: number;
    eta: string;
    ordenLifoMin: number;
    codCliente: string;
    cliente: string;
    ciudad: string;
    vendedor: string;
    pedidos: string[];
    cajas: number;
    unidades: number;
    kilos: number;
    productMap: Map<string, { desc: string; cajas: number; kg: number }>;
    perfiles: Set<string>;
  };

  const clientGroups = new Map<string, SimClientAgg>();
  for (const o of unloadOrders) {
    const ck = getClientKey(o);
    const nameKey = (o.cliente || '').trim().toUpperCase();
    const parada = stopNumByClient.get(ck) ?? 1;
    const eta =
      etaByClientKey.get(ck) ||
      etaByClientKey.get(nameKey) ||
      etaByClientName.get(nameKey) ||
      '';
    const lifoNum = lifoIdxByOrder.get(`${o.nroPedido}||${ck}`) ?? 9999;

    let agg = clientGroups.get(ck);
    if (!agg) {
      agg = {
        parada,
        eta,
        ordenLifoMin: lifoNum,
        codCliente: o.codCliente || '',
        cliente: o.cliente || '',
        ciudad: o.displayCity || o.ciudadOriginal || '',
        vendedor: o.vendedor || '',
        pedidos: [],
        cajas: 0,
        unidades: 0,
        kilos: 0,
        productMap: new Map(),
        perfiles: new Set<string>(),
      };
      clientGroups.set(ck, agg);
    }

    if (o.nroPedido && !agg.pedidos.includes(o.nroPedido)) {
      agg.pedidos.push(o.nroPedido);
    }
    agg.ordenLifoMin = Math.min(agg.ordenLifoMin, lifoNum);
    agg.cajas += Number(o.cajas) || 0;
    agg.kilos += Number(o.pesoKg) || 0;
    if (o.perfilTermico) agg.perfiles.add(o.perfilTermico);

    for (const it of o.items || []) {
      agg.unidades += Number(it.unidades) || 0;
      const pKey = (it.codigo || it.descripcion || '').trim().toUpperCase();
      const prev = agg.productMap.get(pKey) ?? {
        desc: it.descripcion || it.codigo || 'Producto',
        cajas: 0,
        kg: 0,
      };
      prev.cajas += Number(it.cajas) || 0;
      prev.kg += Number(it.pesoKg) || 0;
      agg.productMap.set(pKey, prev);
    }
  }

  const clientRows = Array.from(clientGroups.values())
    .sort((a, b) => a.parada - b.parada)
    .map((g) => {
      const productosResumen = Array.from(g.productMap.values())
        .map((p) => `${p.desc} (${Number(p.cajas.toFixed(1))} cj · ${Number(p.kg.toFixed(2))} kg)`)
        .join(' | ');
      const perfil =
        g.perfiles.has('MIXTO') || (g.perfiles.has('FRIO') && g.perfiles.has('SECO'))
          ? 'MIXTO'
          : g.perfiles.has('CONGELADO')
            ? 'CONGELADO'
            : g.perfiles.has('FRIO')
              ? 'FRIO'
              : 'SECO';

      return {
        Ruta: route.id,
        Zona: route.zonaCodigo,
        Camion_Placa: route.camionPlaca || 'SIN ASIGNAR',
        Chofer: route.chofer || 'SIN ASIGNAR',
        Parada: `P${g.parada}`,
        Ventana_ETA: g.eta,
        Orden_LIFO: g.ordenLifoMin === 9999 ? '' : g.ordenLifoMin,
        Cod_Cliente: g.codCliente,
        Cliente: g.cliente,
        Ciudad: g.ciudad,
        Vendedor: g.vendedor,
        Cant_Pedidos: g.pedidos.length,
        Pedidos: g.pedidos.join(', '),
        Cant_Productos_SKU: g.productMap.size,
        Total_Cajas: Number(g.cajas.toFixed(2)),
        Total_Unidades: Number(g.unidades.toFixed(2)),
        Total_Kilos_Kg: Number(g.kilos.toFixed(2)),
        Detalle_Productos: productosResumen || '(Sin desglose SKU)',
        Perfil_Termico: perfil,
      };
    });

  appendJsonSheet(wb, 'Resumen_Por_Cliente', clientRows);

  // Hoja 2: Detalle_Productos_Cliente (fila por producto y pedido)
  const productRows: Record<string, unknown>[] = [];
  for (const o of unloadOrders) {
    const ck = getClientKey(o);
    const nameKey = (o.cliente || '').trim().toUpperCase();
    const parada = stopNumByClient.get(ck) ?? 1;
    const eta =
      etaByClientKey.get(ck) ||
      etaByClientKey.get(nameKey) ||
      etaByClientName.get(nameKey) ||
      '';
    const lifoNum = lifoIdxByOrder.get(`${o.nroPedido}||${ck}`) ?? '';
    const orderItems = o.items || [];

    if (orderItems.length > 0) {
      for (const it of orderItems) {
        productRows.push({
          Ruta: route.id,
          Zona: route.zonaCodigo,
          Camion_Placa: route.camionPlaca || 'SIN ASIGNAR',
          Chofer: route.chofer || 'SIN ASIGNAR',
          Parada: `P${parada}`,
          Ventana_ETA: eta,
          Orden_LIFO: lifoNum,
          Pedido: o.nroPedido,
          Cod_Cliente: o.codCliente,
          Cliente: o.cliente,
          Ciudad: o.displayCity || o.ciudadOriginal || '',
          Vendedor: o.vendedor,
          Codigo_SKU: it.codigo || '',
          Producto_Descripcion: it.descripcion || '',
          Categoria: it.categoria || '',
          Perfil_Termico_Prod: it.perfilTermico || o.perfilTermico,
          Cajas_Producto: Number((Number(it.cajas) || 0).toFixed(2)),
          Unidades_Producto: Number((Number(it.unidades) || 0).toFixed(2)),
          Kilos_Producto_Kg: Number((Number(it.pesoKg) || 0).toFixed(2)),
          Cajas_Total_Pedido: Number((Number(o.cajas) || 0).toFixed(2)),
          Kilos_Total_Pedido_Kg: Number((Number(o.pesoKg) || 0).toFixed(2)),
        });
      }
    } else {
      productRows.push({
        Ruta: route.id,
        Zona: route.zonaCodigo,
        Camion_Placa: route.camionPlaca || 'SIN ASIGNAR',
        Chofer: route.chofer || 'SIN ASIGNAR',
        Parada: `P${parada}`,
        Ventana_ETA: eta,
        Orden_LIFO: lifoNum,
        Pedido: o.nroPedido,
        Cod_Cliente: o.codCliente,
        Cliente: o.cliente,
        Ciudad: o.displayCity || o.ciudadOriginal || '',
        Vendedor: o.vendedor,
        Codigo_SKU: '',
        Producto_Descripcion: '(Sin desglose SKU)',
        Categoria: '',
        Perfil_Termico_Prod: o.perfilTermico,
        Cajas_Producto: Number((Number(o.cajas) || 0).toFixed(2)),
        Unidades_Producto: 0,
        Kilos_Producto_Kg: Number((Number(o.pesoKg) || 0).toFixed(2)),
        Cajas_Total_Pedido: Number((Number(o.cajas) || 0).toFixed(2)),
        Kilos_Total_Pedido_Kg: Number((Number(o.pesoKg) || 0).toFixed(2)),
      });
    }
  }

  appendJsonSheet(wb, 'Detalle_Productos_Cliente', productRows);

  // Hoja 3: Resumen_Ruta
  appendJsonSheet(wb, 'Resumen_Ruta', [
    {
      Ruta: route.id,
      Zona: route.zonaCodigo,
      Etiqueta_Zona: route.zonaLabel,
      Corredor: route.corredor,
      Camion_Placa: route.camionPlaca || 'SIN ASIGNAR',
      Vehiculo: route.vehiculo,
      Chofer: route.chofer || 'SIN ASIGNAR',
      Capacidad_Kg: route.capacidadKg,
      Perfil_Termico: route.perfilTermico,
      Paradas: route.totalClientes,
      Pedidos: route.totalPedidos,
      Cajas: route.totalCajas,
      Peso_Total_Kg: Number((Number(route.pesoTotalKg) || 0).toFixed(2)),
      Ocupacion_Pct: route.ocupacionPct,
      Distancia_Est_Km: route.estimatedDistanceKm,
      Duracion_Est_Min: route.estimatedTotalMin,
      Alerta_Capacidad: route.alertaCapacidad,
      Alerta_Jornada: route.workdayAlert,
    },
  ]);

  const safeId = (route.id || 'RUTA').replace(/[^A-Za-z0-9_-]/g, '_');
  const safeZone = (route.zonaCodigo || 'ZONA').replace(/[^A-Za-z0-9_-]/g, '_');
  XLSX.writeFile(wb, `Simulacion_${safeId}_${safeZone}_${stamp()}.xlsx`);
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
