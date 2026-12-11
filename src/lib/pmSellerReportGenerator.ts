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

function fmt3(n: number): string {
  const val = Number.isFinite(n) ? n : 0;
  return val.toLocaleString('en-US', { minimumFractionDigits: 3, maximumFractionDigits: 3 });
}

function fmtInt(n: number): string {
  const val = Number.isFinite(n) ? n : 0;
  return Math.round(val).toLocaleString('en-US');
}

function r2(n: number): number {
  return Number((Number(n) || 0).toFixed(2));
}

function r3(n: number): number {
  return Number((Number(n) || 0).toFixed(3));
}

function r4(n: number): number {
  return Number((Number(n) || 0).toFixed(4));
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

interface NormalizedReportItem {
  codigo: string;
  descripcion: string;
  categoria: string;
  perfilTermico: string;
  unidadMedida: string;
  cantidadSolicitada: number;
  cantidadDespachada: number;
  cajas: number;
  unidades: number;
  pesoKg: number;
  precioUnitario: number;
  subtotal: number;
  impuesto: number;
  total: number;
  sinFacturarCajas: number;
  sinFacturarUnidades: number;
}

function normalizeOrderItemsForReport(o: SimOrder): NormalizedReportItem[] {
  if (!o.items || o.items.length === 0) {
    const cjs = Number(o.cajas) || 0;
    const kg = Number(o.pesoKg) || 0;
    const tot = Number(o.totalPedido) || 0;
    const sub = Number(o.subtotalPedido ?? tot) || 0;
    const tax = Number(o.impuestoPedido ?? 0) || 0;
    return [
      {
        codigo: 'PM',
        descripcion: '(Sin desglose SKU)',
        categoria: '',
        perfilTermico: o.perfilTermico || 'SECO',
        unidadMedida: 'BULTO',
        cantidadSolicitada: cjs,
        cantidadDespachada: 0,
        cajas: cjs,
        unidades: 0,
        pesoKg: kg,
        precioUnitario: cjs > 0 && tot > 0 ? tot / cjs : 0,
        subtotal: sub,
        impuesto: tax,
        total: tot,
        sinFacturarCajas: cjs,
        sinFacturarUnidades: 0,
      },
    ];
  }

  return o.items.map((it) => {
    const cajas = Number(it.cajas) || 0;
    const unidades = Number(it.unidades) || 0;
    const pesoKg = Number(it.pesoKg) || 0;
    const cantSol =
      Number(it.cantidadSolicitada ?? (cajas > 0 ? cajas : unidades)) || 0;
    const cantDesp = Number(it.cantidadDespachada ?? 0) || 0;
    const rawPUnit = Number(it.precioUnitario ?? 0) || 0;
    const rawSub = Number(it.subtotal ?? 0) || 0;
    const rawTax = Number(it.impuesto ?? 0) || 0;
    const rawTot = Number(it.total ?? 0) || 0;

    const computedFromPrice = rawPUnit > 0 && cantSol > 0 ? rawPUnit * cantSol : 0;
    const total = rawTot > 0 ? rawTot : computedFromPrice > 0 ? computedFromPrice : rawSub + rawTax;
    const subtotal = rawSub > 0 ? rawSub : total > 0 ? Math.max(0, total - rawTax) : 0;
    const precioUnitario =
      rawPUnit > 0
        ? rawPUnit
        : cantSol > 0 && total > 0
          ? total / cantSol
          : cajas > 0 && total > 0
            ? total / cajas
            : 0;

    return {
      codigo: it.codigo || 'SKU',
      descripcion: it.descripcion || 'Producto',
      categoria: it.categoria || '',
      perfilTermico: it.perfilTermico || o.perfilTermico || 'SECO',
      unidadMedida: it.unidadMedida || (cajas > 0 ? 'BULTO' : 'UND'),
      cantidadSolicitada: cantSol,
      cantidadDespachada: cantDesp,
      cajas,
      unidades,
      pesoKg,
      precioUnitario,
      subtotal,
      impuesto: rawTax,
      total,
      sinFacturarCajas: Number(it.sinFacturarCajas ?? cajas) || 0,
      sinFacturarUnidades: Number(it.sinFacturarUnidades ?? unidades) || 0,
    };
  });
}

interface OrderReportMetrics {
  normItems: NormalizedReportItem[];
  cajas: number;
  unidades: number;
  kilos: number;
  subtotal: number;
  impuesto: number;
  total: number;
  sinFactCajas: number;
  sinFactUnidades: number;
}

function getOrderReportMetrics(o: SimOrder): OrderReportMetrics {
  const normItems = normalizeOrderItemsForReport(o);
  const itemsCajas = normItems.reduce((acc, it) => acc + it.cajas, 0);
  const itemsUnds = normItems.reduce((acc, it) => acc + it.unidades, 0);
  const itemsKg = normItems.reduce((acc, it) => acc + it.pesoKg, 0);
  const itemsSub = normItems.reduce((acc, it) => acc + it.subtotal, 0);
  const itemsTax = normItems.reduce((acc, it) => acc + it.impuesto, 0);
  const itemsTot = normItems.reduce((acc, it) => acc + it.total, 0);
  const sinFactCajas = normItems.reduce((acc, it) => acc + it.sinFacturarCajas, 0);
  const sinFactUnidades = normItems.reduce((acc, it) => acc + it.sinFacturarUnidades, 0);

  const total = Number(o.totalPedido || 0) > 0 ? Number(o.totalPedido) : itemsTot;
  const impuesto = Number(o.impuestoPedido || 0) > 0 ? Number(o.impuestoPedido) : itemsTax;
  const subtotal =
    Number(o.subtotalPedido || 0) > 0
      ? Number(o.subtotalPedido)
      : itemsSub > 0
        ? itemsSub
        : Math.max(0, total - impuesto);

  return {
    normItems,
    cajas: Number(o.cajas) || itemsCajas,
    unidades: itemsUnds,
    kilos: Number(o.pesoKg) || itemsKg,
    subtotal,
    impuesto,
    total,
    sinFactCajas,
    sinFactUnidades,
  };
}

function summarizeProducts(normItems: NormalizedReportItem[]): string {
  if (normItems.length === 0) return '(Sin desglose SKU)';
  return normItems
    .map(
      (it) =>
        `${it.descripcion || it.codigo} (${Number(it.cajas.toFixed(1))} cj · ${Number(it.pesoKg.toFixed(2))} kg · $${fmt2(it.total)})`
    )
    .join(' | ');
}

function buildOrderNotesText(o: SimOrder): string {
  const parts: string[] = [];
  if (o.pmObservaciones) parts.push(`Obs: ${o.pmObservaciones}`);
  if (o.pmFactNote) parts.push(`Fact: ${o.pmFactNote}`);
  if (o.pmCxcNote) parts.push(`CxC: ${o.pmCxcNote}`);
  return parts.join(' | ');
}

interface GroupedSellerData {
  sellerKey: string;
  sellerDisplay: string;
  supervisor: string;
  usualLabel: string;
  orders: Array<{ order: SimOrder; metrics: OrderReportMetrics }>;
  totalCajas: number;
  totalUnidades: number;
  totalKg: number;
  totalSubtotal: number;
  totalImpuesto: number;
  totalMonto: number;
  totalSinFactCajas: number;
  totalSinFactUnidades: number;
  totalArticulos: number;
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
      const sortedOrders = [...orders]
        .sort((a, b) => a.nroPedido.localeCompare(b.nroPedido))
        .map((order) => ({ order, metrics: getOrderReportMetrics(order) }));

      const profile = sellerZones?.get(sellerKey);
      const usualLabel = profile ? `${profile.primaryZone} (${profile.primaryPct}%)` : 'Sin historial';
      let totalCajas = 0;
      let totalUnidades = 0;
      let totalKg = 0;
      let totalSubtotal = 0;
      let totalImpuesto = 0;
      let totalMonto = 0;
      let totalSinFactCajas = 0;
      let totalSinFactUnidades = 0;
      let totalArticulos = 0;
      let alertCount = 0;
      const zonesSet = new Set<string>();
      const routesSet = new Set<string>();

      for (const { order, metrics } of sortedOrders) {
        totalCajas += metrics.cajas;
        totalUnidades += metrics.unidades;
        totalKg += metrics.kilos;
        totalSubtotal += metrics.subtotal;
        totalImpuesto += metrics.impuesto;
        totalMonto += metrics.total;
        totalSinFactCajas += metrics.sinFactCajas;
        totalSinFactUnidades += metrics.sinFactUnidades;
        totalArticulos += order.items ? order.items.length : 0;
        if (evaluatePmOrderZoning(order, sellerZones).alert) alertCount += 1;
        if (order.zonaCodigo) zonesSet.add(order.zonaCodigo);
        if (order.rutaAsignada) routesSet.add(order.rutaAsignada);
      }

      return {
        sellerKey,
        sellerDisplay: display,
        supervisor: resolveSellerSupervisor(display),
        usualLabel,
        orders: sortedOrders,
        totalCajas,
        totalUnidades,
        totalKg,
        totalSubtotal,
        totalImpuesto,
        totalMonto,
        totalSinFactCajas,
        totalSinFactUnidades,
        totalArticulos,
        alertCount,
        zonesDetected: Array.from(zonesSet).sort(),
        routesAssigned: Array.from(routesSet).sort(),
      };
    });
}

export function openPmBySellerPrintReport(
  pmOrders: SimOrder[],
  meta: PmSellerReportMeta = {}
): boolean {
  if (!pmOrders || pmOrders.length === 0) return false;
  const win = window.open('', '_blank', 'width=1280,height=860');
  if (!win) return false;

  const groups = groupPmOrdersBySeller(pmOrders, meta.sellerZones);
  const totalOrders = pmOrders.length;
  const totalCajas = groups.reduce((s, g) => s + g.totalCajas, 0);
  const totalUnidades = groups.reduce((s, g) => s + g.totalUnidades, 0);
  const totalKg = groups.reduce((s, g) => s + g.totalKg, 0);
  const totalMonto = groups.reduce((s, g) => s + g.totalMonto, 0);
  const totalAlerts = groups.reduce((s, g) => s + g.alertCount, 0);
  const emissionStamp = formatEmissionStamp();

  const sectionsHtml = groups
    .map((g) => {
      const ordersHtml = g.orders
        .map(({ order: o, metrics }) => {
          const check = evaluatePmOrderZoning(o, meta.sellerZones);
          const zShort = meta.zonesByCode?.get(o.zonaCodigo)?.etiqueta_corta || '';
          const zonaTxt = zShort ? `${o.zonaCodigo} · ${zShort}` : o.zonaCodigo || 'Z-99';
          const codCli = (o.codCliente || '').trim();
          const cliTxt = codCli ? `${codCli} — ${o.cliente}` : o.cliente;
          const ciudadTxt = o.displayCity || o.ciudadOriginal || 'SIN CIUDAD';
          const notesTxt = buildOrderNotesText(o);
          const metaExtras: string[] = [];
          if (o.pmFecha) metaExtras.push(`Fecha: <b>${escapeHtml(o.pmFecha)}</b>`);
          if (o.pmStatus) metaExtras.push(`Estatus: <b>${escapeHtml(o.pmStatus)}</b>`);
          if (o.pmSucursal) metaExtras.push(`Sucursal: <b>${escapeHtml(o.pmSucursal)}</b>`);
          if (o.pmChofer) metaExtras.push(`Chofer PM: <b>${escapeHtml(o.pmChofer)}</b>`);

          const itemRowsHtml = metrics.normItems
            .map(
              (it) => `
                <tr>
                  <td class="mono">${escapeHtml(it.codigo)}</td>
                  <td>${escapeHtml(it.descripcion)}</td>
                  <td class="center">${escapeHtml(it.perfilTermico)}</td>
                  <td class="center">${escapeHtml(it.unidadMedida)}</td>
                  <td class="num">${fmt2(it.cantidadSolicitada)}</td>
                  <td class="num">${fmt2(it.cantidadDespachada)}</td>
                  <td class="num">${fmt2(it.cajas)}</td>
                  <td class="num">${fmtInt(it.unidades)}</td>
                  <td class="num">${fmt3(it.pesoKg)}</td>
                  <td class="num">$${fmt2(it.precioUnitario)}</td>
                  <td class="num bold">$${fmt2(it.total)}</td>
                </tr>
              `
            )
            .join('\n');

          return `
            <div class="order-block ${check.alert ? 'order-block-alert' : ''}">
              <div class="order-subheader">
                <div class="order-sub-main">
                  <span class="order-num">Pedido #${escapeHtml(o.nroPedido)}</span>
                  <span>Cliente: <b>${escapeHtml(cliTxt)}</b></span>
                  <span>Ciudad: <b>${escapeHtml(ciudadTxt)}</b></span>
                  <span class="zone-pill ${check.alert ? 'zone-pill-alert' : 'zone-pill-ok'}">${escapeHtml(zonaTxt)}</span>
                  <span class="${check.alert ? 'text-alert bold' : 'text-ok'}">${check.alert ? '⚠️ ' : '✓ '}${escapeHtml(check.reason)}</span>
                  <span>Ruta Sim.: <b>${escapeHtml(o.rutaAsignada || 'PENDIENTE')}</b></span>
                  ${metaExtras.map((m) => `<span>${m}</span>`).join('')}
                </div>
                ${notesTxt ? `<div class="order-notes">${escapeHtml(notesTxt)}</div>` : ''}
              </div>
              <table class="pm-table">
                <thead>
                  <tr>
                    <th style="width: 8%;">Artículo</th>
                    <th style="width: 31%;">Descripción</th>
                    <th class="center" style="width: 6%;">Térm.</th>
                    <th class="center" style="width: 6%;">U.M.</th>
                    <th class="num" style="width: 7%;">Cant. Sol.</th>
                    <th class="num" style="width: 7%;">Cant. Desp.</th>
                    <th class="num" style="width: 6%;">Cajas</th>
                    <th class="num" style="width: 6%;">Unds.</th>
                    <th class="num" style="width: 7%;">Kilos</th>
                    <th class="num" style="width: 7%;">P. Unit.</th>
                    <th class="num" style="width: 9%;">Total</th>
                  </tr>
                </thead>
                <tbody>
                  ${itemRowsHtml}
                  <tr class="order-total-row">
                    <td colspan="6" class="right">Total Pedido #${escapeHtml(o.nroPedido)}</td>
                    <td class="num">${fmt2(metrics.cajas)}</td>
                    <td class="num">${fmtInt(metrics.unidades)}</td>
                    <td class="num">${fmt3(metrics.kilos)}</td>
                    <td></td>
                    <td class="num">$${fmt2(metrics.total)}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          `;
        })
        .join('\n');

      return `
        <section class="seller-section">
          <div class="seller-bar">
            <div class="seller-left">
              <span class="seller-name">VENDEDOR: ${escapeHtml(g.sellerDisplay)}</span>
              <span class="meta-chip">Supervisor: <b>${escapeHtml(g.supervisor)}</b></span>
              <span class="meta-chip">Zona Habitual Cartera: <b>${escapeHtml(g.usualLabel)}</b></span>
            </div>
            <div class="seller-right">
              <span><b>${g.orders.length}</b> ped.</span>
              <span>·</span>
              <span><b>${fmt2(g.totalCajas)}</b> cj</span>
              <span>·</span>
              <span><b>${fmt3(g.totalKg)}</b> kg</span>
              <span>·</span>
              <span><b>$${fmt2(g.totalMonto)}</b></span>
              ${g.alertCount > 0 ? `<span class="alert-badge">⚠️ ${g.alertCount} revisar</span>` : '<span class="ok-badge">✓ Zonificación OK</span>'}
            </div>
          </div>
          ${ordersHtml}
          <div class="seller-total-bar">
            <span>TOTAL VENDEDOR ${escapeHtml(g.sellerDisplay)} (${g.orders.length} pedidos · Zonas: ${escapeHtml(g.zonesDetected.join(', ') || 'N/A')})</span>
            <span class="seller-total-nums">
              Cajas: <b>${fmt2(g.totalCajas)}</b> &nbsp;|&nbsp;
              Unds.: <b>${fmtInt(g.totalUnidades)}</b> &nbsp;|&nbsp;
              Kilos: <b>${fmt3(g.totalKg)} kg</b> &nbsp;|&nbsp;
              Monto: <b>$${fmt2(g.totalMonto)}</b>
            </span>
          </div>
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
    body { margin: 0; padding: 0; font-family: Arial, Helvetica, sans-serif; color: #111; background: #e5e7eb; font-size: 9px; line-height: 1.28; }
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
    .kpi-strip { display: grid; grid-template-columns: repeat(6, 1fr); gap: 8px; margin-bottom: 12px; }
    .kpi-card { border: 1px solid #d1d5db; border-radius: 6px; padding: 6px 8px; background: #f9fafb; }
    .kpi-card.alert { border-color: #f59e0b; background: #fffbeb; }
    .kpi-label { font-size: 8px; text-transform: uppercase; color: #555; font-weight: 700; }
    .kpi-val { font-size: 13.5px; font-weight: 800; color: #111; margin-top: 2px; }
    .kpi-card.alert .kpi-val { color: #b45309; }
    .seller-section { margin-bottom: 14px; border: 1px solid #cbd5e1; border-radius: 6px; overflow: hidden; }
    .seller-bar { background: #111827; color: #fff; padding: 6px 10px; display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 6px; }
    .seller-left { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
    .seller-name { font-size: 11px; font-weight: 800; }
    .meta-chip { background: #1f2937; border: 1px solid #374151; padding: 2px 6px; border-radius: 4px; font-size: 8.5px; color: #e5e7eb; }
    .seller-right { display: flex; align-items: center; gap: 6px; font-size: 9.5px; }
    .alert-badge { background: #f59e0b; color: #111; font-weight: 800; padding: 2px 6px; border-radius: 4px; font-size: 8.5px; }
    .ok-badge { background: #065f46; color: #ecfdf5; font-weight: 700; padding: 2px 6px; border-radius: 4px; font-size: 8.5px; }
    .order-block { border-top: 1px solid #cbd5e1; }
    .order-block-alert { border-left: 3px solid #d97706; }
    .order-subheader { background: #f8fafc; padding: 5px 8px; border-bottom: 1px solid #e2e8f0; }
    .order-sub-main { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; font-size: 8.8px; }
    .order-num { font-weight: 800; font-family: Consolas, monospace; background: #e2e8f0; color: #0f172a; padding: 1px 6px; border-radius: 4px; }
    .order-notes { margin-top: 3px; font-size: 8.2px; color: #7c2d12; background: #fff7ed; padding: 2px 6px; border-radius: 4px; border: 1px solid #fed7aa; }
    .pm-table { width: 100%; border-collapse: collapse; table-layout: fixed; }
    .pm-table th { background: #f1f5f9; border-bottom: 1px solid #cbd5e1; padding: 4px 5px; text-align: left; font-size: 8px; font-weight: 700; color: #334155; }
    .pm-table td { border-bottom: 1px solid #e5e7eb; padding: 3.5px 5px; vertical-align: middle; word-wrap: break-word; }
    .pm-table th.num, .pm-table td.num { text-align: right; font-variant-numeric: tabular-nums; }
    .pm-table th.center, .pm-table td.center { text-align: center; }
    .pm-table td.right, .pm-table th.right { text-align: right; }
    .mono { font-family: Consolas, monospace; font-size: 8.5px; }
    .bold { font-weight: 700; }
    .zone-pill { display: inline-block; padding: 1px 5px; border-radius: 4px; font-weight: 700; font-size: 8px; }
    .zone-pill-ok { background: #e0f2fe; color: #075985; }
    .zone-pill-alert { background: #fef3c7; color: #92400e; border: 1px solid #f59e0b; }
    .text-alert { color: #b45309; }
    .text-ok { color: #047857; }
    .order-total-row td { background: #f8fafc; font-weight: 700; border-top: 1px solid #cbd5e1; border-bottom: 1px solid #cbd5e1; font-size: 8.8px; }
    .seller-total-bar { background: #e2e8f0; padding: 5px 10px; display: flex; justify-content: space-between; align-items: center; font-weight: 800; font-size: 9px; border-top: 1px solid #94a3b8; }
    .grand-total { margin-top: 10px; border: 2px solid #000; background: #f8fafc; padding: 8px 12px; display: flex; justify-content: space-between; align-items: center; font-weight: 800; font-size: 11px; border-radius: 6px; }
    @media print {
      body { background: #fff; }
      .toolbar { display: none !important; }
      .sheet { margin: 0; padding: 0; box-shadow: none; max-width: none; }
      .order-block { break-inside: avoid; }
    }
  </style>
</head>
<body>
  <div class="toolbar">
    <div class="toolbar-title">
      <span class="toolbar-badge">PEDIDOS MANUALES</span>
      <span>Reporte Detallado por Vendedor (Cotejo S4us · ${totalOrders} pedidos)</span>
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
        <div class="report-title">REPORTE DETALLADO DE PEDIDOS MANUALES POR VENDEDOR (COTEJO S4US)</div>
        ${meta.subtitle ? `<div class="report-sub">${escapeHtml(meta.subtitle)}</div>` : ''}
      </div>
      <div style="text-align: right; font-size: 9.5px;">
        <div><b>Emisión:</b> ${escapeHtml(emissionStamp)}</div>
        ${meta.coordinator ? `<div><b>Coordinador:</b> ${escapeHtml(meta.coordinator)}</div>` : ''}
        <div><b>Criterio:</b> Agrupado por Vendedor · Desglose completo por Artículo</div>
      </div>
    </div>

    <div class="kpi-strip">
      <div class="kpi-card">
        <div class="kpi-label">Vendedores</div>
        <div class="kpi-val">${groups.length}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Pedidos PM</div>
        <div class="kpi-val">${totalOrders}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Total Cajas</div>
        <div class="kpi-val">${fmt2(totalCajas)}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Total Kilos</div>
        <div class="kpi-val">${fmt3(totalKg)} kg</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Monto Total ($)</div>
        <div class="kpi-val">$${fmt2(totalMonto)}</div>
      </div>
      <div class="kpi-card ${totalAlerts > 0 ? 'alert' : ''}">
        <div class="kpi-label">Alertas Zona</div>
        <div class="kpi-val">${totalAlerts > 0 ? `⚠️ ${totalAlerts}` : '0'}</div>
      </div>
    </div>

    ${sectionsHtml}

    <div class="grand-total">
      <span>TOTAL GENERAL PEDIDOS MANUALES (${groups.length} vendedores · ${totalOrders} pedidos)</span>
      <span>
        Cajas: ${fmt2(totalCajas)} &nbsp;|&nbsp;
        Unds.: ${fmtInt(totalUnidades)} &nbsp;|&nbsp;
        Kilos: ${fmt3(totalKg)} kg &nbsp;|&nbsp;
        Monto Total: $${fmt2(totalMonto)}
      </span>
    </div>
  </div>
</body>
</html>`;

  win.document.open();
  win.document.write(html);
  win.document.close();
  return true;
}

export function exportPmBySellerExcel(
  pmOrders: SimOrder[],
  meta: PmSellerReportMeta = {}
): void {
  if (!pmOrders || pmOrders.length === 0) return;

  const groups = groupPmOrdersBySeller(pmOrders, meta.sellerZones);
  const wb = XLSX.utils.book_new();

  // Hoja 1: Cotejo_Formato_S4us (jerárquico Vendedor -> Pedido -> Artículos -> Totales)
  const aoa: Array<Array<string | number>> = [
    ['CODIZULCA, C.A. — R.I.F.: J409876136'],
    ['REPORTE DETALLADO DE PEDIDOS MANUALES POR VENDEDOR (COTEJO S4US)'],
    [
      `Emisión: ${formatEmissionStamp()}${meta.coordinator ? ` | Coordinador: ${meta.coordinator}` : ''}${meta.subtitle ? ` | ${meta.subtitle}` : ''}`,
    ],
    [],
    [
      'Artículo',
      'Descripción',
      'U.M.',
      'Cant. Sol.',
      'Cant. Desp.',
      'Cajas',
      'Unds.',
      'Kilos',
      'Precio Unit.',
      'Subtotal',
      'Impuesto',
      'Total',
      'Sin Fact. Cajas',
      'Sin Fact. Unds.',
    ],
  ];

  let grandCajas = 0;
  let grandUnds = 0;
  let grandKg = 0;
  let grandSub = 0;
  let grandTax = 0;
  let grandTot = 0;
  let grandSinFactCajas = 0;
  let grandSinFactUnds = 0;

  for (const g of groups) {
    aoa.push([
      `VENDEDOR: ${g.sellerDisplay} | Supervisor: ${g.supervisor} | Zona Habitual: ${g.usualLabel} | Pedidos: ${g.orders.length} | Alertas Zona: ${g.alertCount}`,
    ]);

    for (const { order: o, metrics } of g.orders) {
      const check = evaluatePmOrderZoning(o, meta.sellerZones);
      const codCli = (o.codCliente || '').trim();
      const cliTxt = codCli ? `${codCli} ${o.cliente}` : o.cliente;
      const ciudadTxt = o.displayCity || o.ciudadOriginal || '';
      const notesTxt = buildOrderNotesText(o);
      const subParts = [
        `Pedido: #${o.nroPedido}`,
        `Fecha: ${o.pmFecha || ''}`,
        `Estatus: ${o.pmStatus || ''}`,
        `Cliente: ${cliTxt}`,
        `Ciudad: ${ciudadTxt}`,
        `Zona: ${o.zonaCodigo || 'Z-99'}`,
        `Validación: ${check.alert ? `REVISAR (${check.reason})` : 'OK'}`,
        `Ruta: ${o.rutaAsignada || 'PENDIENTE'}`,
      ];
      if (o.pmSucursal) subParts.push(`Sucursal: ${o.pmSucursal}`);
      if (o.pmChofer) subParts.push(`Chofer PM: ${o.pmChofer}`);
      if (notesTxt) subParts.push(notesTxt);
      aoa.push([subParts.join(' | ')]);

      for (const it of metrics.normItems) {
        aoa.push([
          it.codigo,
          it.descripcion,
          it.unidadMedida,
          r2(it.cantidadSolicitada),
          r2(it.cantidadDespachada),
          r2(it.cajas),
          Math.round(it.unidades),
          r3(it.pesoKg),
          r4(it.precioUnitario),
          r2(it.subtotal),
          r2(it.impuesto),
          r2(it.total),
          r2(it.sinFacturarCajas),
          Math.round(it.sinFacturarUnidades),
        ]);
      }

      aoa.push([
        `Total Pedido: #${o.nroPedido}`,
        '',
        '',
        '',
        '',
        r2(metrics.cajas),
        Math.round(metrics.unidades),
        r3(metrics.kilos),
        '',
        r2(metrics.subtotal),
        r2(metrics.impuesto),
        r2(metrics.total),
        r2(metrics.sinFactCajas),
        Math.round(metrics.sinFactUnidades),
      ]);
    }

    aoa.push([
      `TOTAL VENDEDOR ${g.sellerDisplay}`,
      `${g.orders.length} pedidos`,
      '',
      '',
      '',
      r2(g.totalCajas),
      Math.round(g.totalUnidades),
      r3(g.totalKg),
      '',
      r2(g.totalSubtotal),
      r2(g.totalImpuesto),
      r2(g.totalMonto),
      r2(g.totalSinFactCajas),
      Math.round(g.totalSinFactUnidades),
    ]);
    aoa.push([]);

    grandCajas += g.totalCajas;
    grandUnds += g.totalUnidades;
    grandKg += g.totalKg;
    grandSub += g.totalSubtotal;
    grandTax += g.totalImpuesto;
    grandTot += g.totalMonto;
    grandSinFactCajas += g.totalSinFactCajas;
    grandSinFactUnds += g.totalSinFactUnidades;
  }

  aoa.push([
    'TOTAL GENERAL PEDIDOS MANUALES',
    `${groups.length} vendedores · ${pmOrders.length} pedidos`,
    '',
    '',
    '',
    r2(grandCajas),
    Math.round(grandUnds),
    r3(grandKg),
    '',
    r2(grandSub),
    r2(grandTax),
    r2(grandTot),
    r2(grandSinFactCajas),
    Math.round(grandSinFactUnds),
  ]);

  const wsS4us = XLSX.utils.aoa_to_sheet(aoa);
  wsS4us['!cols'] = [
    { wch: 16 },
    { wch: 42 },
    { wch: 9 },
    { wch: 11 },
    { wch: 11 },
    { wch: 10 },
    { wch: 10 },
    { wch: 12 },
    { wch: 12 },
    { wch: 12 },
    { wch: 11 },
    { wch: 13 },
    { wch: 14 },
    { wch: 14 },
  ];
  XLSX.utils.book_append_sheet(wb, wsS4us, 'Cotejo_Formato_S4us');

  // Hoja 2: Resumen_Por_Vendedor
  const sellerRows = groups.map((g) => ({
    Vendedor: g.sellerDisplay,
    Supervisor: g.supervisor,
    Zona_Habitual_Cartera: g.usualLabel,
    Cant_Pedidos: g.orders.length,
    Cant_Articulos: g.totalArticulos,
    Zonas_Detectadas: g.zonesDetected.join(', '),
    Alertas_Zonificacion: g.alertCount,
    Total_Cajas: r2(g.totalCajas),
    Total_Unidades: Math.round(g.totalUnidades),
    Total_Kilos_Kg: r3(g.totalKg),
    Monto_Total: r2(g.totalMonto),
    Rutas_Asignadas: g.routesAssigned.join(', ') || 'PENDIENTE',
  }));
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(sellerRows), 'Resumen_Por_Vendedor');

  // Hoja 3: Pedidos_PM_Por_Vendedor
  const orderRows = groups.flatMap((g) =>
    g.orders.map(({ order: o, metrics }) => {
      const check = evaluatePmOrderZoning(o, meta.sellerZones);
      const zoneName = meta.zonesByCode?.get(o.zonaCodigo)?.nombre || '';
      return {
        Vendedor: g.sellerDisplay,
        Supervisor: g.supervisor,
        Pedido: o.nroPedido,
        Fecha_PM: o.pmFecha || '',
        Estatus_PM: o.pmStatus || '',
        Sucursal: o.pmSucursal || '',
        Cod_Cliente: o.codCliente || '',
        Cliente: o.cliente || '',
        Ciudad: o.displayCity || o.ciudadOriginal || '',
        Zona_Asignada: o.zonaCodigo || 'Z-99',
        Nombre_Zona: zoneName,
        Zona_Habitual_Vendedor: check.usualLabel,
        Estado_Zonificacion: check.alert ? 'REVISAR' : 'OK',
        Observacion_Zona: check.reason,
        Ruta_Asignada: o.rutaAsignada || 'PENDIENTE',
        Perfil_Termico: o.perfilTermico,
        Chofer_PM: o.pmChofer || '',
        Cajas: r2(metrics.cajas),
        Unidades: Math.round(metrics.unidades),
        Kilos_Kg: r3(metrics.kilos),
        Subtotal_Pedido: r2(metrics.subtotal),
        Total_Pedido: r2(metrics.total),
        Cant_Productos_SKU: o.items ? o.items.length : 0,
        Observaciones_PM: o.pmObservaciones || '',
        Nota_Facturacion: o.pmFactNote || '',
        Nota_CxC: o.pmCxcNote || '',
        Detalle_Productos: summarizeProducts(metrics.normItems),
      };
    })
  );
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(orderRows), 'Pedidos_PM_Por_Vendedor');

  // Hoja 4: Detalle_Productos_PM
  const itemRows = groups.flatMap((g) =>
    g.orders.flatMap(({ order: o, metrics }) => {
      const check = evaluatePmOrderZoning(o, meta.sellerZones);
      const ciudadTxt = o.displayCity || o.ciudadOriginal || '';
      return metrics.normItems.map((it) => ({
        Vendedor: g.sellerDisplay,
        Supervisor: g.supervisor,
        Pedido: o.nroPedido,
        Fecha_PM: o.pmFecha || '',
        Estatus_PM: o.pmStatus || '',
        Sucursal: o.pmSucursal || '',
        Cod_Cliente: o.codCliente || '',
        Cliente: o.cliente || '',
        Ciudad: ciudadTxt,
        Zona_Asignada: o.zonaCodigo || 'Z-99',
        Estado_Zonificacion: check.alert ? 'REVISAR' : 'OK',
        Ruta_Asignada: o.rutaAsignada || 'PENDIENTE',
        Codigo_SKU: it.codigo,
        Producto_Descripcion: it.descripcion,
        Categoria: it.categoria,
        Perfil_Termico_Prod: it.perfilTermico,
        Unidad_Medida: it.unidadMedida,
        Cant_Solicitada: r2(it.cantidadSolicitada),
        Cant_Despachada: r2(it.cantidadDespachada),
        Cajas: r2(it.cajas),
        Unidades: Math.round(it.unidades),
        Kilos_Kg: r3(it.pesoKg),
        Precio_Unitario: r4(it.precioUnitario),
        Subtotal_Linea: r2(it.subtotal),
        Impuesto_Linea: r2(it.impuesto),
        Total_Linea: r2(it.total),
        Sin_Fact_Cajas: r2(it.sinFacturarCajas),
        Sin_Fact_Unidades: Math.round(it.sinFacturarUnidades),
      }));
    })
  );
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(itemRows), 'Detalle_Productos_PM');

  XLSX.writeFile(wb, `Reporte_PM_Por_Vendedor_${fileStamp()}.xlsx`);
}
