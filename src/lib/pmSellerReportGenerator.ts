import * as XLSX from 'xlsx';
import type { EnrZona, SimOrder } from '../types';
import {
  normalizeSellerKey,
  resolveSellerDisplayName,
  resolveSellerSupervisor,
} from './sellerDirectory';

export interface SellerZoneProfile {
  primaryZone: string;
  topZones: string[];
  primaryPct: number;
  clientCount: number;
}

export interface PmSellerReportMeta {
  coordinator?: string;
  sellerZones?: Map<string, SellerZoneProfile>;
  zonesByCode?: Map<string, EnrZona>;
  subtitle?: string;
}

export function buildSellerUsualZoneMap(
  clients: Array<{ vendedor?: string | null; zona_codigo?: string | null }>
): Map<string, SellerZoneProfile> {
  const countsBySeller = new Map<string, Map<string, number>>();

  for (const c of clients) {
    const sellerName = resolveSellerDisplayName(c.vendedor);
    const sellerKey = normalizeSellerKey(sellerName);
    const zone = String(c.zona_codigo || '').trim().toUpperCase();
    if (!sellerKey || !zone || zone === 'Z-08' || zone === 'Z-99') continue;

    let zMap = countsBySeller.get(sellerKey);
    if (!zMap) {
      zMap = new Map<string, number>();
      countsBySeller.set(sellerKey, zMap);
    }
    zMap.set(zone, (zMap.get(zone) || 0) + 1);
  }

  const result = new Map<string, SellerZoneProfile>();
  for (const [sellerKey, zMap] of countsBySeller.entries()) {
    const sorted = Array.from(zMap.entries()).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    const total = sorted.reduce((acc, [, cnt]) => acc + cnt, 0);
    if (total === 0 || sorted.length === 0) continue;

    const [primaryZone, primaryCount] = sorted[0];
    const primaryPct = Math.round((primaryCount / total) * 100);
    const topZones = sorted
      .filter(([, cnt]) => cnt / total >= 0.15)
      .map(([z]) => z);

    if (topZones.length === 0) {
      topZones.push(primaryZone);
    }

    result.set(sellerKey, {
      primaryZone,
      topZones,
      primaryPct,
      clientCount: total,
    });
  }

  return result;
}

export function evaluatePmOrderZoning(
  order: SimOrder,
  sellerZones?: Map<string, SellerZoneProfile>
): { alert: boolean; reason: string; usualLabel: string } {
  const sellerName = resolveSellerDisplayName(order.vendedor);
  const sellerKey = normalizeSellerKey(sellerName);
  const profile = sellerKey ? sellerZones?.get(sellerKey) : undefined;
  const usualLabel = profile ? `${profile.primaryZone} (${profile.primaryPct}%)` : 'Sin historial';
  const assignedZone = String(order.zonaCodigo || '').trim().toUpperCase();

  if (!assignedZone || assignedZone === 'Z-99') {
    return {
      alert: true,
      reason: 'Sin zona asignada (Z-99)',
      usualLabel,
    };
  }

  if (
    profile &&
    profile.clientCount >= 3 &&
    assignedZone !== 'Z-08' &&
    !profile.topZones.includes(assignedZone)
  ) {
    return {
      alert: true,
      reason: `Zona ${assignedZone} difiere de zona habitual (${profile.topZones.join('/')})`,
      usualLabel,
    };
  }

  return {
    alert: false,
    reason: 'OK',
    usualLabel,
  };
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

function formatEmissionStamp(): string {
  const d = new Date();
  const pad = (x: number) => String(x).padStart(2, '0');
  let hours = d.getHours();
  const ampm = hours >= 12 ? 'p. m.' : 'a. m.';
  hours = hours % 12 || 12;
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()} ${hours}:${pad(d.getMinutes())} ${ampm}`;
}

function fileStamp(): string {
  const d = new Date();
  const pad = (x: number) => String(x).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}`;
}

interface GroupedSellerData {
  sellerKey: string;
  sellerDisplay: string;
  supervisor: string;
  usualLabel: string;
  orders: SimOrder[];
  totalCajas: number;
  totalKg: number;
  alertCount: number;
  zonesDetected: string[];
  routesAssigned: string[];
}

function groupPmOrdersBySeller(
  pmOrders: SimOrder[],
  sellerZones?: Map<string, SellerZoneProfile>
): GroupedSellerData[] {
  const bySeller = new Map<string, { display: string; orders: SimOrder[] }>();

  for (const o of pmOrders) {
    const display = resolveSellerDisplayName(o.vendedor) || 'SIN VENDEDOR';
    const key = normalizeSellerKey(display) || 'SIN VENDEDOR';
    let entry = bySeller.get(key);
    if (!entry) {
      entry = { display, orders: [] };
      bySeller.set(key, entry);
    }
    entry.orders.push(o);
  }

  return Array.from(bySeller.entries())
    .sort((a, b) => a[1].display.localeCompare(b[1].display))
    .map(([sellerKey, { display, orders }]) => {
      const sortedOrders = [...orders].sort((a, b) => a.nroPedido.localeCompare(b.nroPedido));
      const profile = sellerZones?.get(sellerKey);
      const usualLabel = profile ? `${profile.primaryZone} (${profile.primaryPct}%)` : 'Sin historial';
      let totalCajas = 0;
      let totalKg = 0;
      let alertCount = 0;
      const zonesSet = new Set<string>();
      const routesSet = new Set<string>();

      for (const o of sortedOrders) {
        totalCajas += Number(o.cajas) || 0;
        totalKg += Number(o.pesoKg) || 0;
        if (evaluatePmOrderZoning(o, sellerZones).alert) alertCount += 1;
        if (o.zonaCodigo) zonesSet.add(o.zonaCodigo);
        if (o.rutaAsignada) routesSet.add(o.rutaAsignada);
      }

      return {
        sellerKey,
        sellerDisplay: display,
        supervisor: resolveSellerSupervisor(display),
        usualLabel,
        orders: sortedOrders,
        totalCajas,
        totalKg,
        alertCount,
        zonesDetected: Array.from(zonesSet).sort(),
        routesAssigned: Array.from(routesSet).sort(),
      };
    });
}

function summarizeProducts(order: SimOrder): string {
  if (!order.items || order.items.length === 0) return '(Sin desglose SKU)';
  return order.items
    .map(
      (it) =>
        `${it.descripcion || it.codigo} (${Number((Number(it.cajas) || 0).toFixed(1))} cj · ${Number((Number(it.pesoKg) || 0).toFixed(2))} kg)`
    )
    .join(' | ');
}

export function openPmBySellerPrintReport(
  pmOrders: SimOrder[],
  meta: PmSellerReportMeta = {}
): boolean {
  if (!pmOrders || pmOrders.length === 0) return false;
  const win = window.open('', '_blank', 'width=1240,height=840');
  if (!win) return false;

  const groups = groupPmOrdersBySeller(pmOrders, meta.sellerZones);
  const totalOrders = pmOrders.length;
  const totalCajas = groups.reduce((s, g) => s + g.totalCajas, 0);
  const totalKg = groups.reduce((s, g) => s + g.totalKg, 0);
  const totalAlerts = groups.reduce((s, g) => s + g.alertCount, 0);
  const emissionStamp = formatEmissionStamp();

  const sectionsHtml = groups
    .map((g) => {
      const rowsHtml = g.orders
        .map((o) => {
          const check = evaluatePmOrderZoning(o, meta.sellerZones);
          const zShort = meta.zonesByCode?.get(o.zonaCodigo)?.etiqueta_corta || '';
          const zonaTxt = zShort ? `${o.zonaCodigo} · ${zShort}` : o.zonaCodigo || 'Z-99';
          const codCli = (o.codCliente || '').trim();
          const cliTxt = codCli ? `${codCli} — ${o.cliente}` : o.cliente;
          const ciudadTxt = o.displayCity || o.ciudadOriginal || 'SIN CIUDAD';
          const prodTxt = summarizeProducts(o);

          return `
            <tr class="${check.alert ? 'row-alert' : ''}">
              <td class="mono bold">${escapeHtml(o.nroPedido)}</td>
              <td>${escapeHtml(cliTxt)}</td>
              <td>${escapeHtml(ciudadTxt)}</td>
              <td>
                <span class="zone-pill ${check.alert ? 'zone-pill-alert' : 'zone-pill-ok'}">${escapeHtml(zonaTxt)}</span>
              </td>
              <td class="${check.alert ? 'text-alert bold' : 'text-ok'}">${check.alert ? '⚠️ ' : '✓ '}${escapeHtml(check.reason)}</td>
              <td class="bold">${escapeHtml(o.rutaAsignada || 'PENDIENTE')}</td>
              <td>${escapeHtml(o.perfilTermico)}</td>
              <td class="num">${fmt2(o.cajas)}</td>
              <td class="num bold">${fmt2(o.pesoKg)}</td>
              <td class="prod-cell">${escapeHtml(prodTxt)}</td>
            </tr>
          `;
        })
        .join('\n');

      return `
        <section class="seller-section">
          <div class="seller-bar">
            <div class="seller-left">
              <span class="seller-name">${escapeHtml(g.sellerDisplay)}</span>
              <span class="meta-chip">Supervisor: <b>${escapeHtml(g.supervisor)}</b></span>
              <span class="meta-chip">Zona Habitual Cartera: <b>${escapeHtml(g.usualLabel)}</b></span>
            </div>
            <div class="seller-right">
              <span><b>${g.orders.length}</b> ped.</span>
              <span>·</span>
              <span><b>${fmt2(g.totalCajas)}</b> cj</span>
              <span>·</span>
              <span><b>${fmt2(g.totalKg)}</b> kg</span>
              ${g.alertCount > 0 ? `<span class="alert-badge">⚠️ ${g.alertCount} revisar</span>` : '<span class="ok-badge">✓ Zonificación OK</span>'}
            </div>
          </div>
          <table class="pm-table">
            <thead>
              <tr>
                <th style="width: 7%;">Pedido</th>
                <th style="width: 17%;">Cliente</th>
                <th style="width: 10%;">Ciudad</th>
                <th style="width: 10%;">Zona Asignada</th>
                <th style="width: 15%;">Validación Zona</th>
                <th style="width: 8%;">Ruta Sim.</th>
                <th style="width: 6%;">Térmico</th>
                <th class="num" style="width: 5.5%;">Cajas</th>
                <th class="num" style="width: 6.5%;">Kilos</th>
                <th style="width: 15%;">Detalle Productos</th>
              </tr>
            </thead>
            <tbody>
              ${rowsHtml}
              <tr class="subtotal-row">
                <td colspan="7" class="right">SUBTOTAL ${escapeHtml(g.sellerDisplay)} (${g.orders.length} pedidos)</td>
                <td class="num">${fmt2(g.totalCajas)}</td>
                <td class="num">${fmt2(g.totalKg)}</td>
                <td>Zonas: ${escapeHtml(g.zonesDetected.join(', ') || 'N/A')}</td>
              </tr>
            </tbody>
          </table>
        </section>
      `;
    })
    .join('\n');

  const html = `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8" />
  <title>Reporte_PM_Por_Vendedor_${escapeHtml(fileStamp())}</title>
  <style>
    @page { size: letter landscape; margin: 9mm 8mm 10mm 8mm; }
    * { box-sizing: border-box; }
    body { margin: 0; padding: 0; font-family: Arial, Helvetica, sans-serif; color: #111; background: #e5e7eb; font-size: 9.5px; line-height: 1.3; }
    .toolbar { position: sticky; top: 0; z-index: 50; background: #0D0F12; color: #fff; padding: 10px 18px; border-bottom: 2px solid #C00A14; display: flex; align-items: center; justify-content: space-between; gap: 12px; font-size: 12px; }
    .toolbar-title { font-weight: 700; display: flex; align-items: center; gap: 8px; }
    .toolbar-badge { background: #C00A14; color: #fff; padding: 2px 8px; border-radius: 6px; font-size: 11px; font-weight: 800; }
    .toolbar-actions { display: flex; align-items: center; gap: 8px; }
    .btn { border: none; border-radius: 8px; padding: 7px 14px; font-size: 12px; font-weight: 700; cursor: pointer; }
    .btn-primary { background: #C00A14; color: #fff; }
    .btn-primary:hover { background: #9B070F; }
    .btn-secondary { background: #272b33; color: #fff; }
    .btn-secondary:hover { background: #3a3f4a; }
    .sheet { max-width: 1180px; margin: 14px auto 28px auto; background: #fff; padding: 16px 18px; box-shadow: 0 2px 10px rgba(0,0,0,0.12); }
    .header-top { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #000; padding-bottom: 8px; margin-bottom: 10px; }
    .company-title { font-size: 16px; font-weight: 800; }
    .company-rif { font-size: 10.5px; color: #333; }
    .report-title { font-size: 12.5px; font-weight: 800; margin-top: 3px; color: #C00A14; }
    .report-sub { font-size: 9.5px; color: #444; margin-top: 2px; }
    .kpi-strip { display: grid; grid-template-columns: repeat(5, 1fr); gap: 8px; margin-bottom: 12px; }
    .kpi-card { border: 1px solid #d1d5db; border-radius: 6px; padding: 6px 8px; background: #f9fafb; }
    .kpi-card.alert { border-color: #f59e0b; background: #fffbeb; }
    .kpi-label { font-size: 8px; text-transform: uppercase; color: #555; font-weight: 700; }
    .kpi-val { font-size: 13px; font-weight: 800; color: #0D0F12; margin-top: 1px; }
    .seller-section { margin-bottom: 14px; break-inside: avoid; page-break-inside: avoid; }
    .seller-bar { display: flex; justify-content: space-between; align-items: center; background: #111827; color: #fff; padding: 5px 8px; border-radius: 4px 4px 0 0; font-size: 9.5px; gap: 8px; flex-wrap: wrap; }
    .seller-left, .seller-right { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
    .seller-name { font-size: 10.5px; font-weight: 800; }
    .meta-chip { background: rgba(255,255,255,0.12); padding: 1.5px 6px; border-radius: 4px; font-size: 8.5px; }
    .alert-badge { background: #f59e0b; color: #111; font-weight: 800; padding: 1.5px 6px; border-radius: 4px; font-size: 8.5px; }
    .ok-badge { background: #10b981; color: #fff; font-weight: 700; padding: 1.5px 6px; border-radius: 4px; font-size: 8.5px; }
    .pm-table { width: 100%; border-collapse: collapse; table-layout: fixed; font-size: 8.5px; border: 1px solid #d1d5db; }
    .pm-table th { background: #f3f4f6; border-bottom: 1.5px solid #111; padding: 4px; text-align: left; font-weight: 800; }
    .pm-table th.num, .pm-table td.num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
    .pm-table td { border-bottom: 1px solid #e5e7eb; padding: 3px 4px; vertical-align: top; word-wrap: break-word; }
    .row-alert { background: #fffbeb; }
    .zone-pill { display: inline-block; padding: 1px 4px; border-radius: 3px; font-weight: 700; font-size: 8px; }
    .zone-pill-ok { background: #f3f4f6; color: #111; border: 1px solid #d1d5db; }
    .zone-pill-alert { background: #fef3c7; color: #92400e; border: 1px solid #f59e0b; }
    .text-alert { color: #b45309; }
    .text-ok { color: #047857; }
    .mono { font-family: "Courier New", Courier, monospace; }
    .bold { font-weight: 700; }
    .right { text-align: right; }
    .prod-cell { font-size: 8px; color: #374151; }
    .subtotal-row td { background: #f9fafb; font-weight: 800; border-top: 1.5px solid #6b7280; border-bottom: 1.5px solid #111; }
    .grand-total-bar { margin-top: 10px; border-top: 2px solid #000; border-bottom: 2px solid #000; background: #f3f4f6; padding: 7px 10px; display: flex; justify-content: space-between; font-size: 10.5px; font-weight: 800; }
    .footer { margin-top: 8px; display: flex; justify-content: space-between; font-size: 8.5px; color: #4b5563; }
    @media print {
      body { background: #fff; }
      .no-print { display: none !important; }
      .sheet { max-width: none; margin: 0; padding: 0; box-shadow: none; }
      thead { display: table-header-group; }
      tr { page-break-inside: avoid; break-inside: avoid; }
    }
  </style>
</head>
<body>
  <div class="toolbar no-print">
    <div class="toolbar-title">
      <span class="toolbar-badge">PEDIDOS MANUALES</span>
      <span>Reporte de Pedidos Manuales por Vendedor (${groups.length} vendedores · ${totalOrders} pedidos)</span>
    </div>
    <div class="toolbar-actions">
      <button class="btn btn-primary" onclick="window.print()">Imprimir / Guardar PDF (Horizontal)</button>
      <button class="btn btn-secondary" onclick="window.close()">Cerrar</button>
    </div>
  </div>
  <div class="sheet">
    <div class="header-top">
      <div>
        <div class="company-title">CODIZULCA, C.A.</div>
        <div class="company-rif">R.I.F.: J409876136</div>
        <div class="report-title">Reporte de Cotejo: Pedidos Manuales por Vendedor y Validación de Zona</div>
        ${meta.subtitle ? `<div class="report-sub">${escapeHtml(meta.subtitle)}</div>` : ''}
      </div>
      <div style="text-align: right; font-size: 9px;">
        <div><b>Coordinador:</b> ${escapeHtml(meta.coordinator || 'Coordinación de Rutas')}</div>
        <div><b>Emisión:</b> ${escapeHtml(emissionStamp)}</div>
      </div>
    </div>

    <div class="kpi-strip">
      <div class="kpi-card"><div class="kpi-label">Total Vendedores</div><div class="kpi-val">${groups.length}</div></div>
      <div class="kpi-card"><div class="kpi-label">Pedidos Manuales</div><div class="kpi-val">${totalOrders}</div></div>
      <div class="kpi-card"><div class="kpi-label">Total Cajas</div><div class="kpi-val">${fmt2(totalCajas)}</div></div>
      <div class="kpi-card"><div class="kpi-label">Total Kilos</div><div class="kpi-val">${fmt2(totalKg)} kg</div></div>
      <div class="kpi-card ${totalAlerts > 0 ? 'alert' : ''}"><div class="kpi-label">Alertas Zonificación</div><div class="kpi-val">${totalAlerts > 0 ? `⚠️ ${totalAlerts}` : '0 (OK)'}</div></div>
    </div>

    ${sectionsHtml}

    <div class="grand-total-bar">
      <span>TOTAL GENERAL PEDIDOS MANUALES (${groups.length} VENDEDORES)</span>
      <span>${totalOrders} Pedidos · ${fmt2(totalCajas)} Cajas · ${fmt2(totalKg)} Kg · ${totalAlerts} Alertas de Zona</span>
    </div>
    <div class="footer">
      <span>Cotejo preventivo de zonificación contra cartera habitual del vendedor</span>
      <span>Generado: ${escapeHtml(emissionStamp)}</span>
    </div>
  </div>
</body>
</html>`;

  win.document.open();
  win.document.write(html);
  win.document.close();
  win.focus();
  return true;
}

export function exportPmBySellerExcel(
  pmOrders: SimOrder[],
  meta: PmSellerReportMeta = {}
): void {
  if (!pmOrders || pmOrders.length === 0) return;
  const groups = groupPmOrdersBySeller(pmOrders, meta.sellerZones);
  const wb = XLSX.utils.book_new();

  // Sheet 1: Resumen_Por_Vendedor
  const summaryRows = groups.map((g) => ({
    Vendedor: g.sellerDisplay,
    Supervisor: g.supervisor,
    Zona_Habitual_Cartera: g.usualLabel,
    Cant_Pedidos: g.orders.length,
    Zonas_Detectadas: g.zonesDetected.join(', '),
    Alertas_Zonificacion: g.alertCount,
    Total_Cajas: Number(g.totalCajas.toFixed(2)),
    Total_Kilos_Kg: Number(g.totalKg.toFixed(2)),
    Rutas_Asignadas: g.routesAssigned.join(', ') || 'PENDIENTE',
  }));
  const wsSummary = XLSX.utils.json_to_sheet(summaryRows);
  XLSX.utils.book_append_sheet(wb, wsSummary, 'Resumen_Por_Vendedor');

  // Sheet 2: Pedidos_PM_Por_Vendedor
  const orderRows: Record<string, unknown>[] = [];
  for (const g of groups) {
    for (const o of g.orders) {
      const check = evaluatePmOrderZoning(o, meta.sellerZones);
      const zName = meta.zonesByCode?.get(o.zonaCodigo)?.nombre || o.zonaAuto || '';
      orderRows.push({
        Vendedor: g.sellerDisplay,
        Supervisor: g.supervisor,
        Pedido: o.nroPedido,
        Cod_Cliente: o.codCliente,
        Cliente: o.cliente,
        Ciudad: o.displayCity || o.ciudadOriginal,
        Zona_Asignada: o.zonaCodigo || 'Z-99',
        Nombre_Zona: zName,
        Zona_Habitual_Vendedor: check.usualLabel,
        Estado_Zonificacion: check.alert ? 'REVISAR' : 'OK',
        Observacion_Zona: check.reason,
        Ruta_Asignada: o.rutaAsignada || 'PENDIENTE',
        Perfil_Termico: o.perfilTermico,
        Cajas: Number((Number(o.cajas) || 0).toFixed(2)),
        Kilos_Kg: Number((Number(o.pesoKg) || 0).toFixed(2)),
        Cant_Productos_SKU: o.items?.length || 0,
        Detalle_Productos: summarizeProducts(o),
      });
    }
  }
  const wsOrders = XLSX.utils.json_to_sheet(orderRows);
  XLSX.utils.book_append_sheet(wb, wsOrders, 'Pedidos_PM_Por_Vendedor');

  // Sheet 3: Detalle_Productos_PM
  const productRows: Record<string, unknown>[] = [];
  for (const g of groups) {
    for (const o of g.orders) {
      const check = evaluatePmOrderZoning(o, meta.sellerZones);
      const items = o.items || [];
      if (items.length > 0) {
        for (const it of items) {
          productRows.push({
            Vendedor: g.sellerDisplay,
            Pedido: o.nroPedido,
            Cod_Cliente: o.codCliente,
            Cliente: o.cliente,
            Ciudad: o.displayCity || o.ciudadOriginal,
            Zona_Asignada: o.zonaCodigo || 'Z-99',
            Estado_Zonificacion: check.alert ? 'REVISAR' : 'OK',
            Ruta_Asignada: o.rutaAsignada || 'PENDIENTE',
            Codigo_SKU: it.codigo || '',
            Producto_Descripcion: it.descripcion || '',
            Categoria: it.categoria || '',
            Perfil_Termico_Prod: it.perfilTermico || o.perfilTermico,
            Cajas_Producto: Number((Number(it.cajas) || 0).toFixed(2)),
            Unidades_Producto: Number((Number(it.unidades) || 0).toFixed(2)),
            Kilos_Producto_Kg: Number((Number(it.pesoKg) || 0).toFixed(2)),
          });
        }
      } else {
        productRows.push({
          Vendedor: g.sellerDisplay,
          Pedido: o.nroPedido,
          Cod_Cliente: o.codCliente,
          Cliente: o.cliente,
          Ciudad: o.displayCity || o.ciudadOriginal,
          Zona_Asignada: o.zonaCodigo || 'Z-99',
          Estado_Zonificacion: check.alert ? 'REVISAR' : 'OK',
          Ruta_Asignada: o.rutaAsignada || 'PENDIENTE',
          Codigo_SKU: '',
          Producto_Descripcion: '(Sin desglose SKU)',
          Categoria: '',
          Perfil_Termico_Prod: o.perfilTermico,
          Cajas_Producto: Number((Number(o.cajas) || 0).toFixed(2)),
          Unidades_Producto: 0,
          Kilos_Producto_Kg: Number((Number(o.pesoKg) || 0).toFixed(2)),
        });
      }
    }
  }
  const wsProducts = XLSX.utils.json_to_sheet(productRows);
  XLSX.utils.book_append_sheet(wb, wsProducts, 'Detalle_Productos_PM');

  const coordTag = meta.coordinator ? '' : '';
  void coordTag;
  XLSX.writeFile(wb, `Reporte_PM_Por_Vendedor_${fileStamp()}.xlsx`);
}
