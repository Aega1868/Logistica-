import * as XLSX from 'xlsx';
import type {
  EnrPedidoDb,
  EnrPedidoItemDb,
  EnrRutaDb,
  EnrZona,
  ParsedOrderItem,
  SimOrder,
  SimRoute,
} from '../types';

export interface S4usReportMeta {
  coordinator?: string;
  dateFrom?: string;
  dateTo?: string;
  statusLabel?: string;
}

interface TotalsBlock {
  cajas: number;
  unidades: number;
  kilos: number;
  subtotal: number;
  impuesto: number;
  total: number;
  sinFactCajas: number;
  sinFactUnidades: number;
}

function emptyTotals(): TotalsBlock {
  return {
    cajas: 0,
    unidades: 0,
    kilos: 0,
    subtotal: 0,
    impuesto: 0,
    total: 0,
    sinFactCajas: 0,
    sinFactUnidades: 0,
  };
}

function addTotals(acc: TotalsBlock, add: TotalsBlock): void {
  acc.cajas += add.cajas;
  acc.unidades += add.unidades;
  acc.kilos += add.kilos;
  acc.subtotal += add.subtotal;
  acc.impuesto += add.impuesto;
  acc.total += add.total;
  acc.sinFactCajas += add.sinFactCajas;
  acc.sinFactUnidades += add.sinFactUnidades;
}

function escapeHtml(raw: unknown): string {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function fmt2(n: number): string {
  const val = Number.isFinite(n) ? n : 0;
  return val.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function fmt3(n: number): string {
  const val = Number.isFinite(n) ? n : 0;
  return val.toLocaleString('en-US', { minimumFractionDigits: 3, maximumFractionDigits: 3 });
}

function fmtInt(n: number): string {
  const val = Number.isFinite(n) ? Math.round(n) : 0;
  return val.toLocaleString('en-US', { maximumFractionDigits: 0 });
}

function formatDateDmy(iso?: string): string {
  if (!iso) {
    const d = new Date();
    const pad = (x: number) => String(x).padStart(2, '0');
    return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`;
  }
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[3]}/${m[2]}/${m[1]}`;
  return iso;
}

function formatEmissionStamp(): string {
  const d = new Date();
  const pad = (x: number) => String(x).padStart(2, '0');
  let hours = d.getHours();
  const ampm = hours >= 12 ? 'p. m.' : 'a. m.';
  hours = hours % 12 || 12;
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()} ${hours}:${pad(
    d.getMinutes()
  )}:${pad(d.getSeconds())} ${ampm}`;
}

function extractVendorCode(order: SimOrder): string {
  if (order.vendedorCodigo && order.vendedorCodigo.trim()) return order.vendedorCodigo.trim();
  const m = (order.vendedor || '').match(/^(\d{1,5})\s*-/);
  if (m) return m[1];
  const m2 = (order.vendedor || '').match(/^VEND-(\d+)/i);
  if (m2) return m2[1];
  return (order.vendedor || 'N/A').slice(0, 12);
}

function normalizeOrderItemsForS4us(order: SimOrder): {
  items: Array<{
    codigo: string;
    descripcion: string;
    cajas: number;
    unidades: number;
    kilos: number;
    subtotal: number;
    impuesto: number;
    total: number;
    sinFactCajas: number;
    sinFactUnidades: number;
  }>;
  totals: TotalsBlock;
} {
  const totals = emptyTotals();
  const rawItems: ParsedOrderItem[] =
    order.items && order.items.length > 0
      ? order.items
      : [
          {
            codigo: '------',
            descripcion: 'PEDIDO CONSOLIDADO (SIN DETALLE DE ARTICULOS)',
            categoria: 'GENERAL',
            perfilTermico: order.perfilTermico === 'FRIO' ? 'FRIO' : 'SECO',
            cajas: order.cajas,
            unidades: Math.round(order.cajas),
            pesoKg: order.pesoKg,
            subtotal: order.subtotalPedido ?? order.totalPedido,
            impuesto: order.impuestoPedido ?? 0,
            total: order.totalPedido,
            sinFacturarCajas: order.cajas,
            sinFacturarUnidades: Math.round(order.cajas),
          },
        ];

  const mapped = rawItems.map((it) => {
    const cajas = Number(it.cajas || 0);
    const unidades = Number(it.unidades || 0);
    const kilos = Number(it.pesoKg || 0);
    const subtotal = Number(it.subtotal ?? 0);
    const impuesto = Number(it.impuesto ?? 0);
    const total = Number(it.total ?? subtotal + impuesto);
    const sinFactCajas = Number(it.sinFacturarCajas ?? cajas);
    const sinFactUnidades = Number(it.sinFacturarUnidades ?? unidades);

    const row = {
      codigo: it.codigo || '------',
      descripcion: it.descripcion || 'ARTICULO',
      cajas,
      unidades,
      kilos,
      subtotal,
      impuesto,
      total,
      sinFactCajas,
      sinFactUnidades,
    };

    totals.cajas += cajas;
    totals.unidades += unidades;
    totals.kilos += kilos;
    totals.subtotal += subtotal;
    totals.impuesto += impuesto;
    totals.total += total;
    totals.sinFactCajas += sinFactCajas;
    totals.sinFactUnidades += sinFactUnidades;

    return row;
  });

  // If items had 0 monetary totals (e.g. legacy records without per-item prices), keep order-level monetary total
  if (totals.total === 0 && (order.totalPedido || 0) > 0) {
    totals.total = Number(order.totalPedido || 0);
    totals.impuesto = Number(order.impuestoPedido || 0);
    totals.subtotal = Number(order.subtotalPedido ?? totals.total - totals.impuesto);
  }
  if (totals.kilos === 0 && (order.pesoKg || 0) > 0) {
    totals.kilos = Number(order.pesoKg || 0);
  }

  return { items: mapped, totals };
}

function groupOrdersByVendor(orders: SimOrder[]): Array<{ vendedor: string; orders: SimOrder[] }> {
  const byVendor = new Map<string, SimOrder[]>();
  for (const o of orders) {
    const vKey = (o.vendedor || 'SIN VENDEDOR').trim().toUpperCase();
    const list = byVendor.get(vKey) || [];
    list.push(o);
    byVendor.set(vKey, list);
  }
  return Array.from(byVendor.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([vendedor, list]) => ({
      vendedor,
      orders: [...list].sort((a, b) => a.nroPedido.localeCompare(b.nroPedido)),
    }));
}

function renderSingleRouteHtml(
  route: SimRoute,
  routeIndex: number,
  totalRoutes: number,
  meta: S4usReportMeta,
  emissionStamp: string
): string {
  const dateFromLabel = formatDateDmy(meta.dateFrom);
  const dateToLabel = formatDateDmy(meta.dateTo || meta.dateFrom);
  const vendorGroups = groupOrdersByVendor(route.orders);
  const routeTotals = emptyTotals();

  const bodyRows: string[] = [];

  for (const grp of vendorGroups) {
    const vendorTotals = emptyTotals();
    bodyRows.push(`
      <tr class="vendor-row">
        <td colspan="10">VENDEDOR: ${escapeHtml(grp.vendedor)}</td>
      </tr>
    `);

    for (const order of grp.orders) {
      const { items, totals: ordTot } = normalizeOrderItemsForS4us(order);
      addTotals(vendorTotals, ordTot);
      addTotals(routeTotals, ordTot);

      const codCli = (order.codCliente || '').trim();
      const cliLabel = codCli ? `${codCli} ${order.cliente}` : order.cliente;
      const diaVisita = (order.diaVisita || 'TODOS').trim();
      const ciudad = (order.displayCity || order.ciudadOriginal || 'SIN CIUDAD').trim().toUpperCase();
      const vendCod = extractVendorCode(order);
      const estatus = (order.estatusS4us || 'PENDIENTE').trim().toUpperCase();

      bodyRows.push(`
        <tr class="order-header-row">
          <td colspan="8" class="order-header-cell">
            Pedido: ${escapeHtml(order.nroPedido)}&nbsp;
            Cliente: ${escapeHtml(cliLabel)} / D. Visita: ${escapeHtml(diaVisita)} / Ciudad: ${escapeHtml(ciudad)} / Vend.: ${escapeHtml(vendCod)}&nbsp;&nbsp;${escapeHtml(estatus)}
          </td>
          <td class="num sub-col-label">Cajas</td>
          <td class="num sub-col-label">Unidades</td>
        </tr>
      `);

      for (const it of items) {
        bodyRows.push(`
          <tr class="item-row">
            <td class="sku-cell">${escapeHtml(it.codigo)}</td>
            <td class="desc-cell">${escapeHtml(it.descripcion)}</td>
            <td class="num">${fmt2(it.cajas)}</td>
            <td class="num">${fmtInt(it.unidades)}</td>
            <td class="num">${fmt3(it.kilos)}</td>
            <td class="num">${fmt2(it.subtotal)}</td>
            <td class="num">${fmt2(it.impuesto)}</td>
            <td class="num">${fmt2(it.total)}</td>
            <td class="num">${fmt2(it.sinFactCajas)}</td>
            <td class="num">${fmtInt(it.sinFactUnidades)}</td>
          </tr>
        `);
      }

      bodyRows.push(`
        <tr class="order-total-row">
          <td colspan="2" class="total-label">Total Pedido: ${escapeHtml(order.nroPedido)}</td>
          <td class="num">${fmt2(ordTot.cajas)}</td>
          <td class="num">${fmtInt(ordTot.unidades)}</td>
          <td class="num">${fmt3(ordTot.kilos)}</td>
          <td class="num">${fmt2(ordTot.subtotal)}</td>
          <td class="num">${fmt2(ordTot.impuesto)}</td>
          <td class="num">${fmt2(ordTot.total)}</td>
          <td class="num">${fmt2(ordTot.sinFactCajas)}</td>
          <td class="num">${fmtInt(ordTot.sinFactUnidades)}</td>
        </tr>
      `);
    }

    bodyRows.push(`
      <tr class="vendor-total-row">
        <td colspan="2" class="total-label">TOTAL VENDEDOR ${escapeHtml(grp.vendedor)}</td>
        <td class="num">${fmt2(vendorTotals.cajas)}</td>
        <td class="num">${fmtInt(vendorTotals.unidades)}</td>
        <td class="num">${fmt3(vendorTotals.kilos)}</td>
        <td class="num">${fmt2(vendorTotals.subtotal)}</td>
        <td class="num">${fmt2(vendorTotals.impuesto)}</td>
        <td class="num">${fmt2(vendorTotals.total)}</td>
        <td class="num">${fmt2(vendorTotals.sinFactCajas)}</td>
        <td class="num">${fmtInt(vendorTotals.sinFactUnidades)}</td>
      </tr>
    `);
  }

  bodyRows.push(`
    <tr class="grand-total-row">
      <td colspan="2" class="total-label">Total Ruta ${escapeHtml(route.id)}</td>
      <td class="num">${fmt2(routeTotals.cajas)}</td>
      <td class="num">${fmtInt(routeTotals.unidades)}</td>
      <td class="num">${fmt3(routeTotals.kilos)}</td>
      <td class="num">${fmt2(routeTotals.subtotal)}</td>
      <td class="num">${fmt2(routeTotals.impuesto)}</td>
      <td class="num">${fmt2(routeTotals.total)}</td>
      <td class="num">${fmt2(routeTotals.sinFactCajas)}</td>
      <td class="num">${fmtInt(routeTotals.sinFactUnidades)}</td>
    </tr>
    <tr class="summary-foot-row">
      <td colspan="2" class="total-label">Tot. Peso:</td>
      <td class="num">${fmt3(routeTotals.kilos)}</td>
      <td colspan="2" class="total-label">Tot. Pedidos / Clientes:</td>
      <td class="num">${route.totalPedidos} / ${route.totalClientes}</td>
      <td colspan="4" class="total-label">Ocupación Unidad: ${route.ocupacionPct}% (${fmt2(route.pesoTotalKg)} / ${fmtInt(route.capacidadKg)} kg)</td>
    </tr>
  `);

  const unidadTxt = route.camionPlaca
    ? `${route.camionPlaca}${route.vehiculo ? ` — ${route.vehiculo}` : ''}`
    : 'RETIRO EN PLANTA / SIN UNIDAD';
  const pageBreakClass = routeIndex > 0 ? 'route-section page-break' : 'route-section';

  return `
    <section class="${pageBreakClass}">
      <div class="s4us-header">
        <div class="company-title">CODIZULCA, C.A.</div>
        <div class="company-rif">R.I.F.: J409876136</div>
        <div class="report-title">
          Reporte de Pedidos por Ruta: <span>${escapeHtml(route.id)}</span>
          &nbsp;&nbsp;|&nbsp;&nbsp;desde: ${escapeHtml(dateFromLabel)} &nbsp;hasta: ${escapeHtml(dateToLabel)}
        </div>
        <table class="meta-grid">
          <tr>
            <td><b>Ruta:</b> ${escapeHtml(route.id)} (${escapeHtml(route.perfilTermico)})</td>
            <td><b>Zona:</b> ${escapeHtml(route.zonaCodigo)} — ${escapeHtml(route.zonaLabel)}</td>
            <td><b>Tipo:</b> Detallado por Ruta (Facturación S4us)</td>
          </tr>
          <tr>
            <td><b>Unidad / Placa:</b> ${escapeHtml(unidadTxt)}</td>
            <td><b>Corredor:</b> ${escapeHtml(route.corredor || 'TODOS')}</td>
            <td><b>Estatus:</b> ${escapeHtml(meta.statusLabel || 'Solo Pendiente')}</td>
          </tr>
          <tr>
            <td><b>Chofer:</b> ${escapeHtml(route.chofer || 'POR ASIGNAR')}</td>
            <td><b>Vendedores:</b> ${vendorGroups.length === 1 ? escapeHtml(vendorGroups[0].vendedor) : `MULTISELECCION (${vendorGroups.length})`}</td>
            <td><b>Autorización:</b> Solo autorizados</td>
          </tr>
          <tr>
            <td><b>Coordinador:</b> ${escapeHtml(meta.coordinator || 'Coordinación de Rutas')}</td>
            <td><b>Clientes / Pedidos:</b> ${route.totalClientes} clientes · ${route.totalPedidos} pedidos</td>
            <td><b>Ocupación:</b> ${route.ocupacionPct}% (${fmt2(route.pesoTotalKg)} kg)</td>
          </tr>
        </table>
      </div>

      <table class="s4us-table">
        <thead>
          <tr>
            <th style="width: 7%;">Artículo</th>
            <th style="width: 34%;">Descripción</th>
            <th class="num" style="width: 6.5%;">Cajas</th>
            <th class="num" style="width: 5.5%;">Unds.</th>
            <th class="num" style="width: 8%;">Kilos</th>
            <th class="num" style="width: 8.5%;">Subtotal</th>
            <th class="num" style="width: 7.5%;">Impuesto</th>
            <th class="num" style="width: 8.5%;">Total</th>
            <th class="num" colspan="2" style="width: 14.5%;">Sin Facturar</th>
          </tr>
        </thead>
        <tbody>
          ${bodyRows.join('\n')}
        </tbody>
      </table>

      <div class="s4us-footer">
        <div>Ruta ${routeIndex + 1} de ${totalRoutes} &nbsp;·&nbsp; ${escapeHtml(route.id)} (${escapeHtml(route.camionPlaca || 'RETIRO')})</div>
        <div>Emisión: ${escapeHtml(emissionStamp)}</div>
      </div>
    </section>
  `;
}

/**
 * Abre una ventana limpia lista para imprimir / guardar como PDF en formato horizontal
 * idéntico al "Reporte de Pedidos" de S4us, separado por ruta (1 ruta por página).
 */
export function openS4usRouteReportPrintWindow(
  routes: SimRoute[],
  meta: S4usReportMeta = {}
): boolean {
  const validRoutes = routes.filter((r) => r.orders && r.orders.length > 0);
  if (validRoutes.length === 0) return false;

  const win = window.open('', '_blank', 'width=1240,height=840');
  if (!win) return false;

  const emissionStamp = formatEmissionStamp();
  const docTitle =
    validRoutes.length === 1
      ? `Reporte_S4us_${validRoutes[0].id}_${formatDateDmy(meta.dateFrom).replace(/\//g, '-')}`
      : `Reportes_S4us_${validRoutes.length}_Rutas_${formatDateDmy(meta.dateFrom).replace(/\//g, '-')}`;

  const sectionsHtml = validRoutes
    .map((r, idx) => renderSingleRouteHtml(r, idx, validRoutes.length, meta, emissionStamp))
    .join('\n');

  const html = `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8" />
  <title>${escapeHtml(docTitle)}</title>
  <style>
    @page {
      size: letter landscape;
      margin: 9mm 8mm 10mm 8mm;
    }
    * {
      box-sizing: border-box;
    }
    body {
      margin: 0;
      padding: 0;
      font-family: Arial, Helvetica, sans-serif;
      color: #000;
      background: #e5e7eb;
      font-size: 9.5px;
      line-height: 1.28;
    }
    .toolbar {
      position: sticky;
      top: 0;
      z-index: 50;
      background: #0D0F12;
      color: #fff;
      padding: 10px 18px;
      border-bottom: 2px solid #C00A14;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      font-size: 12px;
    }
    .toolbar-title {
      font-weight: 700;
      display: flex;
      align-items: center;
      gap: 8px;
    }
    .toolbar-badge {
      background: #C00A14;
      color: #fff;
      padding: 2px 8px;
      border-radius: 6px;
      font-size: 11px;
      font-weight: 800;
    }
    .toolbar-actions {
      display: flex;
      align-items: center;
      gap: 8px;
    }
    .btn {
      border: none;
      border-radius: 8px;
      padding: 7px 14px;
      font-size: 12px;
      font-weight: 700;
      cursor: pointer;
    }
    .btn-primary {
      background: #C00A14;
      color: #fff;
    }
    .btn-primary:hover {
      background: #9B070F;
    }
    .btn-secondary {
      background: #272b33;
      color: #fff;
    }
    .btn-secondary:hover {
      background: #3a3f4a;
    }
    .pages-wrap {
      max-width: 1160px;
      margin: 14px auto 28px auto;
      padding: 0 12px;
    }
    .route-section {
      background: #fff;
      padding: 16px 18px 14px 18px;
      margin-bottom: 18px;
      box-shadow: 0 2px 10px rgba(0,0,0,0.12);
    }
    .page-break {
      page-break-before: always;
      break-before: page;
    }
    .company-title {
      font-size: 16px;
      font-weight: 800;
      letter-spacing: 0.2px;
      margin-bottom: 1px;
    }
    .company-rif {
      font-size: 11px;
      margin-bottom: 3px;
    }
    .report-title {
      font-size: 11.5px;
      font-weight: 700;
      margin-bottom: 5px;
    }
    .meta-grid {
      width: 100%;
      border-collapse: collapse;
      margin-bottom: 6px;
      font-size: 9px;
    }
    .meta-grid td {
      padding: 1.5px 6px 1.5px 0;
      vertical-align: top;
      width: 33.33%;
    }
    .s4us-table {
      width: 100%;
      border-collapse: collapse;
      table-layout: fixed;
      font-size: 9px;
    }
    .s4us-table thead th {
      border-top: 1.5px solid #000;
      border-bottom: 1.5px solid #000;
      padding: 3.5px 4px;
      text-align: left;
      font-weight: 700;
      background: #fff;
    }
    .s4us-table thead th.num,
    .s4us-table td.num {
      text-align: right;
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
    }
    .s4us-table td {
      padding: 2px 4px;
      vertical-align: top;
    }
    .vendor-row td {
      padding-top: 7px;
      padding-bottom: 2px;
      font-weight: 800;
      font-size: 9.5px;
      border-bottom: 1px dotted #555;
    }
    .order-header-row td {
      padding-top: 5px;
      padding-bottom: 2px;
      font-weight: 700;
      font-size: 8.8px;
      border-bottom: 1px dotted #444;
    }
    .order-header-cell {
      word-wrap: break-word;
    }
    .sub-col-label {
      font-weight: 700;
      font-size: 8.5px;
    }
    .item-row td {
      font-size: 8.8px;
      padding-top: 1.5px;
      padding-bottom: 1.5px;
    }
    .sku-cell {
      font-family: "Courier New", Courier, monospace;
      font-size: 8.6px;
    }
    .desc-cell {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .order-total-row td {
      font-weight: 700;
      padding-top: 2.5px;
      padding-bottom: 4px;
      border-top: 1px dotted #444;
    }
    .vendor-total-row td {
      font-weight: 800;
      padding-top: 4px;
      padding-bottom: 5px;
      border-top: 1px dashed #222;
      border-bottom: 1px solid #888;
    }
    .grand-total-row td {
      font-weight: 800;
      font-size: 9.5px;
      padding-top: 5px;
      padding-bottom: 3px;
      border-top: 1.8px solid #000;
    }
    .summary-foot-row td {
      font-weight: 700;
      font-size: 8.8px;
      padding-top: 2px;
      padding-bottom: 6px;
      border-bottom: 1.5px solid #000;
    }
    .total-label {
      text-align: right;
      padding-right: 10px !important;
    }
    .s4us-footer {
      margin-top: 10px;
      padding-top: 4px;
      border-top: 1px solid #000;
      display: flex;
      justify-content: space-between;
      font-weight: 700;
      font-size: 9px;
    }
    @media print {
      body {
        background: #fff;
      }
      .no-print {
        display: none !important;
      }
      .pages-wrap {
        max-width: none;
        margin: 0;
        padding: 0;
      }
      .route-section {
        box-shadow: none;
        padding: 0;
        margin: 0;
      }
      thead {
        display: table-header-group;
      }
      tr {
        page-break-inside: avoid;
        break-inside: avoid;
      }
    }
  </style>
</head>
<body>
  <div class="toolbar no-print">
    <div class="toolbar-title">
      <span class="toolbar-badge">FORMATO S4US</span>
      <span>Reporte de Pedidos por Ruta para Facturación (${validRoutes.length} ${validRoutes.length === 1 ? 'ruta' : 'rutas'})</span>
    </div>
    <div class="toolbar-actions">
      <button class="btn btn-primary" onclick="window.print()">Imprimir / Guardar PDF (Horizontal)</button>
      <button class="btn btn-secondary" onclick="window.close()">Cerrar</button>
    </div>
  </div>
  <div class="pages-wrap">
    ${sectionsHtml}
  </div>
</body>
</html>`;

  win.document.open();
  win.document.write(html);
  win.document.close();
  win.focus();
  return true;
}

/**
 * Exporta el Reporte de Facturación formato S4us a Excel (.xlsx), con 1 hoja por ruta.
 */
export function exportS4usRoutesExcel(routes: SimRoute[], meta: S4usReportMeta = {}): void {
  const validRoutes = routes.filter((r) => r.orders && r.orders.length > 0);
  if (validRoutes.length === 0) return;

  const wb = XLSX.utils.book_new();
  const emissionStamp = formatEmissionStamp();

  for (const route of validRoutes) {
    const aoa: (string | number)[][] = [
      ['CODIZULCA, C.A.', '', '', '', '', '', '', '', '', ''],
      ['R.I.F.: J409876136', '', '', '', '', '', '', '', '', ''],
      [
        `Reporte de Pedidos por Ruta: ${route.id}`,
        '',
        `Zona: ${route.zonaCodigo} - ${route.zonaLabel}`,
        '',
        '',
        `Unidad: ${route.camionPlaca || 'RETIRO'}`,
        '',
        `Chofer: ${route.chofer || 'POR ASIGNAR'}`,
        '',
        `Emisión: ${emissionStamp}`,
      ],
      [],
      [
        'Artículo',
        'Descripción',
        'Cajas',
        'Unds.',
        'Kilos',
        'Subtotal',
        'Impuesto',
        'Total',
        'Sin Fact. Cajas',
        'Sin Fact. Unds.',
      ],
    ];

    const vendorGroups = groupOrdersByVendor(route.orders);
    const routeTotals = emptyTotals();

    for (const grp of vendorGroups) {
      const vendorTotals = emptyTotals();
      aoa.push([`VENDEDOR: ${grp.vendedor}`]);

      for (const order of grp.orders) {
        const { items, totals: ordTot } = normalizeOrderItemsForS4us(order);
        addTotals(vendorTotals, ordTot);
        addTotals(routeTotals, ordTot);

        const codCli = (order.codCliente || '').trim();
        const cliLabel = codCli ? `${codCli} ${order.cliente}` : order.cliente;
        aoa.push([
          `Pedido: ${order.nroPedido} Cliente: ${cliLabel} / D. Visita: ${
            order.diaVisita || 'TODOS'
          } / Ciudad: ${order.displayCity} / Vend.: ${extractVendorCode(order)} ${
            order.estatusS4us || 'PENDIENTE'
          }`,
        ]);

        for (const it of items) {
          aoa.push([
            it.codigo,
            it.descripcion,
            +it.cajas.toFixed(2),
            Math.round(it.unidades),
            +it.kilos.toFixed(3),
            +it.subtotal.toFixed(2),
            +it.impuesto.toFixed(2),
            +it.total.toFixed(2),
            +it.sinFactCajas.toFixed(2),
            Math.round(it.sinFactUnidades),
          ]);
        }

        aoa.push([
          '',
          `Total Pedido: ${order.nroPedido}`,
          +ordTot.cajas.toFixed(2),
          Math.round(ordTot.unidades),
          +ordTot.kilos.toFixed(3),
          +ordTot.subtotal.toFixed(2),
          +ordTot.impuesto.toFixed(2),
          +ordTot.total.toFixed(2),
          +ordTot.sinFactCajas.toFixed(2),
          Math.round(ordTot.sinFactUnidades),
        ]);
      }

      aoa.push([
        '',
        `TOTAL VENDEDOR ${grp.vendedor}`,
        +vendorTotals.cajas.toFixed(2),
        Math.round(vendorTotals.unidades),
        +vendorTotals.kilos.toFixed(3),
        +vendorTotals.subtotal.toFixed(2),
        +vendorTotals.impuesto.toFixed(2),
        +vendorTotals.total.toFixed(2),
        +vendorTotals.sinFactCajas.toFixed(2),
        Math.round(vendorTotals.sinFactUnidades),
      ]);
    }

    aoa.push([]);
    aoa.push([
      '',
      `TOTAL RUTA ${route.id}`,
      +routeTotals.cajas.toFixed(2),
      Math.round(routeTotals.unidades),
      +routeTotals.kilos.toFixed(3),
      +routeTotals.subtotal.toFixed(2),
      +routeTotals.impuesto.toFixed(2),
      +routeTotals.total.toFixed(2),
      +routeTotals.sinFactCajas.toFixed(2),
      Math.round(routeTotals.sinFactUnidades),
    ]);

    const ws = XLSX.utils.aoa_to_sheet(aoa);
    ws['!cols'] = [
      { wch: 12 },
      { wch: 46 },
      { wch: 10 },
      { wch: 9 },
      { wch: 11 },
      { wch: 12 },
      { wch: 11 },
      { wch: 12 },
      { wch: 14 },
      { wch: 14 },
    ];
    const sheetName = route.id.replace(/[\\/?*[\]:]/g, '-').slice(0, 31);
    XLSX.utils.book_append_sheet(wb, ws, sheetName);
  }

  const suffix =
    validRoutes.length === 1
      ? validRoutes[0].id.replace(/[^A-Za-z0-9_-]/g, '_')
      : `${validRoutes.length}_Rutas`;
  const datePart = (meta.dateFrom || new Date().toISOString().slice(0, 10)).replace(/-/g, '');
  XLSX.writeFile(wb, `Reporte_Facturacion_S4us_${suffix}_${datePart}.xlsx`);
}

/**
 * Construye el reporte S4us desde una ruta confirmada en el Historial (Supabase).
 */
export function openS4usHistoryRouteReport(
  route: EnrRutaDb,
  orders: EnrPedidoDb[],
  items: EnrPedidoItemDb[],
  zones: EnrZona[]
): boolean {
  const itemsByPedidoId = new Map<number, ParsedOrderItem[]>();
  for (const it of items) {
    const list = itemsByPedidoId.get(it.pedido_id) || [];
    list.push({
      codigo: it.codigo_sku,
      descripcion: it.descripcion,
      categoria: it.categoria,
      perfilTermico: it.perfil_termico,
      cajas: Number(it.cajas || 0),
      unidades: Number(it.unidades || 0),
      pesoKg: Number(it.peso_kg || 0),
      subtotal: Number(it.subtotal ?? 0),
      impuesto: Number(it.impuesto ?? 0),
      total: Number(it.total ?? 0),
      sinFacturarCajas:
        it.sin_facturar_cajas !== undefined && it.sin_facturar_cajas !== null
          ? Number(it.sin_facturar_cajas)
          : Number(it.cajas || 0),
      sinFacturarUnidades:
        it.sin_facturar_unidades !== undefined && it.sin_facturar_unidades !== null
          ? Number(it.sin_facturar_unidades)
          : Number(it.unidades || 0),
    });
    itemsByPedidoId.set(it.pedido_id, list);
  }

  const simOrders: SimOrder[] = orders.map((o) => ({
    nroPedido: o.nro_pedido,
    archivoOrigen: o.archivo_origen,
    vendedor: o.vendedor,
    codCliente: o.cod_cliente,
    cliente: o.cliente,
    ciudadOriginal: o.ciudad,
    displayCity: o.ciudad,
    diaVisita: o.dia_visita || 'TODOS',
    estatusS4us: o.estatus_s4us || 'PENDIENTE',
    zonaCodigo: o.zona_codigo || route.zona_codigo || 'Z-99',
    zonaAuto: o.zona_auto || o.zona_codigo || '',
    corridorOrder: o.orden_lifo ?? 1,
    cajas: Number(o.cajas || 0),
    pesoKg: Number(o.peso_kg || 0),
    subtotalPedido: Number(o.subtotal ?? o.total_pedido ?? 0),
    impuestoPedido: Number(o.impuesto ?? 0),
    totalPedido: Number(o.total_pedido || 0),
    perfilTermico: o.perfil_termico,
    rutaAsignada: route.codigo_sim || route.codigo_registro,
    esOutlier: o.es_outlier,
    motivoOutlier: o.motivo_outlier,
    latitud: null,
    longitud: null,
    gpsSource: 'NONE',
    items: itemsByPedidoId.get(o.id) || [],
  }));

  const zone = zones.find((z) => z.codigo === route.zona_codigo);
  const simRoute: SimRoute = {
    id: `${route.codigo_registro} (${route.codigo_sim})`,
    zonaCodigo: route.zona_codigo || 'Z-99',
    zonaLabel: zone?.nombre || route.zona_codigo || 'Zona',
    corredor: route.trayecto_label || zone?.etiqueta_corta || '',
    perfilTermico: route.perfil_termico,
    camionPlaca: route.camion_placa,
    vehiculo: '',
    carroceria: '',
    clasificacion: '',
    choferId: route.chofer_id,
    chofer: route.chofer,
    capacidadKg: route.ocupacion_pct > 0 ? Math.round((route.peso_total_kg * 100) / route.ocupacion_pct) : 0,
    orders: simOrders,
    lifoLoadSequence: simOrders,
    unloadSequence: simOrders,
    totalPedidos: route.total_pedidos,
    totalClientes: route.total_clientes,
    totalCajas: route.total_cajas,
    pesoTotalKg: route.peso_total_kg,
    totalMonto: simOrders.reduce((s, o) => s + o.totalPedido, 0),
    ocupacionPct: route.ocupacion_pct,
    alertaCapacidad: 'OK',
    justificacion: route.notas || '',
    estimatedDistanceKm: 0,
    estimatedDrivingMin: 0,
    estimatedServiceMin: 0,
    estimatedTotalMin: 0,
    estimatedFinishLabel: '',
    workdayAlert: 'OK',
  };

  return openS4usRouteReportPrintWindow([simRoute], {
    coordinator: route.coordinador,
    dateFrom: route.fecha_despacho,
    dateTo: route.fecha_despacho,
    statusLabel: route.estado === 'ENTREGADA' ? 'Entregada' : 'Pendiente / En Despacho',
  });
}
