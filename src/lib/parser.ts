import * as XLSX from 'xlsx';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type {
  EnrCategoriaProducto,
  EnrCiudadZona,
  EnrClienteUbicacion,
  EnrZona,
  ParsedOrderItem,
  SimOrder,
  ThermalProfile,
} from '../types';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export interface ParseResult {
  orders: SimOrder[];
  warnings: string[];
  rawText?: string;
}

export interface CatalogIndex {
  zonesByCode: Map<string, EnrZona>;
  citiesByKey: Map<string, EnrCiudadZona>;
  clientsByCod: Map<string, EnrClienteUbicacion>;
  clientsByNorm: Map<string, EnrClienteUbicacion>;
  coldKeywords: string[];
  categories: EnrCategoriaProducto[];
}

export function stripAccents(str: string): string {
  return (str || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

export function normalizeText(str: string): string {
  return stripAccents(str || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeCityKey(str: string): string {
  return stripAccents(str || '')
    .toUpperCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export function parseNumber(raw: unknown): number {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : 0;
  let s = String(raw ?? '').replace(/[$Bs\s]/gi, '').trim();
  if (!s) return 0;
  const hasComma = s.includes(',');
  const hasDot = s.includes('.');
  if (hasComma && hasDot) {
    if (s.lastIndexOf(',') > s.lastIndexOf('.')) {
      s = s.replace(/\./g, '').replace(',', '.');
    } else {
      s = s.replace(/,/g, '');
    }
  } else if (hasComma) {
    const parts = s.split(',');
    if (parts.length === 2 && parts[1].length <= 2) {
      s = s.replace(',', '.');
    } else {
      s = s.replace(/,/g, '');
    }
  }
  const n = Number(s);
  return Number.isFinite(n) ? n : 0;
}

export function normalizeThermal(raw: string): ThermalProfile {
  const t = normalizeCityKey(raw);
  if (t.includes('CONGEL')) return 'CONGELADO';
  if (t.includes('MIXTO') || (t.includes('FRIO') && t.includes('SECO'))) return 'MIXTO';
  if (t.includes('FRIO') || t.includes('REFRIG') || t.includes('CAVA')) return 'FRIO';
  if (t.includes('SECO') || t.includes('AMBIENTE')) return 'SECO';
  return 'SECO';
}

const coldKeywordsCache = new WeakMap<string[], string[]>();
const compiledCategoriesCache = new WeakMap<
  EnrCategoriaProducto[],
  Array<{ categoria: string; regex: RegExp | null; fallbackUpper: string }>
>();

/**
 * Palabras clave permanentes de cadena de frío a nivel de repositorio
 * (garantizan que estos SKUs siempre se enruten con FRÍOS: pollos / embutidos).
 */
export const BUILTIN_COLD_KEYWORDS: readonly string[] = [
  'PATATAS FRESCAS',
  'PATATAS',
  'PATATA',
  'MARQUISE',
];

export function isColdProduct(desc: string, coldKeywords: string[]): boolean {
  const norm = normalizeCityKey(desc);
  if (!norm) return false;
  for (let i = 0; i < BUILTIN_COLD_KEYWORDS.length; i++) {
    if (norm.includes(BUILTIN_COLD_KEYWORDS[i])) return true;
  }
  let normalizedKeywords = coldKeywordsCache.get(coldKeywords);
  if (!normalizedKeywords) {
    normalizedKeywords = coldKeywords.map((kw) => normalizeCityKey(kw)).filter((k) => k.length > 0);
    coldKeywordsCache.set(coldKeywords, normalizedKeywords);
  }
  for (let i = 0; i < normalizedKeywords.length; i++) {
    if (norm.includes(normalizedKeywords[i])) return true;
  }
  return false;
}

export function classifyProductCategory(
  desc: string,
  categories: EnrCategoriaProducto[]
): string {
  const norm = normalizeCityKey(desc);
  if (!norm) return 'VÍVERES / SECOS';
  let compiled = compiledCategoriesCache.get(categories);
  if (!compiled) {
    compiled = [...categories]
      .sort((a, b) => a.prioridad - b.prioridad)
      .filter((c) => c.patron_regex !== 'DEFAULT')
      .map((cat) => {
        try {
          return {
            categoria: cat.categoria,
            regex: new RegExp(cat.patron_regex, 'i'),
            fallbackUpper: cat.patron_regex.toUpperCase(),
          };
        } catch {
          return {
            categoria: cat.categoria,
            regex: null,
            fallbackUpper: cat.patron_regex.toUpperCase(),
          };
        }
      });
    compiledCategoriesCache.set(categories, compiled);
  }
  for (let i = 0; i < compiled.length; i++) {
    const item = compiled[i];
    if (item.regex ? item.regex.test(norm) : norm.includes(item.fallbackUpper)) {
      return item.categoria;
    }
  }
  if (norm.includes('PATATA') || norm.includes('MARQUISE')) {
    return 'CONGELADOS / PATATAS';
  }
  return 'VÍVERES / SECOS';
}

export function buildCatalogIndex(
  zones: EnrZona[],
  cities: EnrCiudadZona[],
  clients: EnrClienteUbicacion[],
  coldKeywords: string[],
  categories: EnrCategoriaProducto[]
): CatalogIndex {
  const zonesByCode = new Map<string, EnrZona>();
  zones.forEach((z) => zonesByCode.set(z.codigo, z));

  const citiesByKey = new Map<string, EnrCiudadZona>();
  cities.forEach((c) => citiesByKey.set(normalizeCityKey(c.clave_ciudad), c));

  const clientsByCod = new Map<string, EnrClienteUbicacion>();
  const clientsByNorm = new Map<string, EnrClienteUbicacion>();
  clients.forEach((cl) => {
    if (cl.cod_cliente) {
      const k = cl.cod_cliente.trim().replace(/^0+/, '') || cl.cod_cliente.trim();
      if (!clientsByCod.has(k) || (cl.latitud !== null && clientsByCod.get(k)?.latitud === null)) {
        clientsByCod.set(k, cl);
      }
      if (!clientsByCod.has(cl.cod_cliente.trim())) {
        clientsByCod.set(cl.cod_cliente.trim(), cl);
      }
    }
    const cn = cl.cliente_norm || normalizeText(cl.cliente);
    if (cn && (!clientsByNorm.has(cn) || (cl.latitud !== null && clientsByNorm.get(cn)?.latitud === null))) {
      clientsByNorm.set(cn, cl);
    }
  });

  return { zonesByCode, citiesByKey, clientsByCod, clientsByNorm, coldKeywords, categories };
}

export function inferCityHintFromFilename(fileName: string): string | null {
  const f = normalizeCityKey(fileName);
  // Poka-Yoke geográfico: separar La Cañada (Z-11) y Mara/Moján (Z-12) antes de evaluar Oeste/Norte
  if (/CA[NÑ]ADA|URDANETA/.test(f)) return 'LA CANADA DE URDANETA';
  if (/\bMARA\b|MOJ[AÁ]N|CARRASQUERO|SINAMAICA|GUAJIRA/.test(f)) return 'MARA';
  if (/RUTA\s*SUR|\bSUR\b|SAN FRANCISCO|ZONA INDUSTRIAL/.test(f)) return 'MARACAIBO SUR';
  if (/RUTA\s*OESTE|\bOESTE\b|LA LIMPIA|CURVA|CONCEPCI[OÓ]N/.test(f)) return 'MARACAIBO OESTE';
  if (/RUTA\s*NORTE|\bNORTE\b|BELLA VISTA|MILAGRO/.test(f)) return 'MARACAIBO NORTE';
  if (/CENTRO|CASCO|PULGAS/.test(f)) return 'MARACAIBO CENTRO';
  return null;
}

export function resolveOrderLocation(
  rawCity: string,
  codCliente: string,
  cliente: string,
  fileName: string,
  catalog: CatalogIndex
): {
  displayCity: string;
  zonaCodigo: string;
  zonaAuto: string;
  corridorOrder: number;
  latitud: number | null;
  longitud: number | null;
  gpsSource: 'CLIENT_GPS' | 'CITY_FALLBACK' | 'NONE';
  rifCedula?: string;
  telefono?: string;
  tipoCliente?: string;
} {
  // 1. Try matching real GPS client portfolio first (by cod_cliente, then exact normalized name)
  const cleanCod = (codCliente || '').trim();
  const strippedCod = cleanCod.replace(/^0+/, '');
  const matchedClient =
    (cleanCod && (catalog.clientsByCod.get(cleanCod) || catalog.clientsByCod.get(strippedCod))) ||
    catalog.clientsByNorm.get(normalizeText(cliente)) ||
    null;

  // 2. Apply filename sector hint if raw city is generic Maracaibo or empty
  let cityInput = normalizeCityKey(rawCity);
  if (!cityInput || cityInput === 'MARACAIBO' || cityInput === 'SIN CIUDAD') {
    const hint = inferCityHintFromFilename(fileName);
    if (hint) cityInput = hint;
  }

  // 3. Match city in catalog (exact then substring)
  let cityEntry = catalog.citiesByKey.get(cityInput) || null;
  if (!cityEntry && cityInput) {
    for (const [key, entry] of catalog.citiesByKey.entries()) {
      if (key.length >= 4 && (cityInput.includes(key) || key.includes(cityInput))) {
        cityEntry = entry;
        break;
      }
    }
  }

  // If matched client has real GPS and valid zone, prioritize client's real GPS + zone!
  if (matchedClient && matchedClient.latitud !== null && matchedClient.longitud !== null) {
    const zCode = matchedClient.zona_codigo || cityEntry?.zona_codigo || 'Z-99';
    const zone = catalog.zonesByCode.get(zCode);
    const displayCity =
      matchedClient.municipio || cityEntry?.ciudad_mostrar || rawCity || 'SIN CIUDAD';
    return {
      displayCity: displayCity.toUpperCase(),
      zonaCodigo: zCode,
      zonaAuto: zone ? `${zCode} (${zone.etiqueta_corta})` : zCode,
      corridorOrder: cityEntry?.orden_corredor ?? 1,
      latitud: matchedClient.latitud,
      longitud: matchedClient.longitud,
      gpsSource: 'CLIENT_GPS',
      rifCedula: matchedClient.rif_cedula,
      telefono: matchedClient.telefono,
      tipoCliente: matchedClient.tipo_cliente,
    };
  }

  if (cityEntry) {
    return {
      displayCity: cityEntry.ciudad_mostrar,
      zonaCodigo: cityEntry.zona_codigo,
      zonaAuto: cityEntry.zona_corta,
      corridorOrder: cityEntry.orden_corredor,
      latitud: cityEntry.latitud,
      longitud: cityEntry.longitud,
      gpsSource: cityEntry.latitud !== null && cityEntry.longitud !== null ? 'CITY_FALLBACK' : 'NONE',
      rifCedula: matchedClient?.rif_cedula,
      telefono: matchedClient?.telefono,
      tipoCliente: matchedClient?.tipo_cliente,
    };
  }

  if (matchedClient && matchedClient.zona_codigo) {
    const zCode = matchedClient.zona_codigo;
    const zone = catalog.zonesByCode.get(zCode);
    return {
      displayCity: (matchedClient.municipio || rawCity || 'POR REVISAR').toUpperCase(),
      zonaCodigo: zCode,
      zonaAuto: zone ? `${zCode} (${zone.etiqueta_corta})` : zCode,
      corridorOrder: 1,
      latitud: null,
      longitud: null,
      gpsSource: 'NONE',
      rifCedula: matchedClient.rif_cedula,
      telefono: matchedClient.telefono,
      tipoCliente: matchedClient.tipo_cliente,
    };
  }

  return {
    displayCity: (rawCity || 'POR REVISAR').toUpperCase(),
    zonaCodigo: 'Z-99',
    zonaAuto: 'Z-99 (Zona por Revisar)',
    corridorOrder: 1,
    latitud: null,
    longitud: null,
    gpsSource: 'NONE',
  };
}

export async function extractTextFromPdfFile(file: File): Promise<string> {
  const buffer = await file.arrayBuffer();
  const pdf = await pdfjsLib.getDocument({ data: buffer }).promise;
  const pageTexts: string[] = [];

  for (let p = 1; p <= pdf.numPages; p++) {
    const page = await pdf.getPage(p);
    const content = await page.getTextContent();
    const rows: { y: number; items: { x: number; str: string }[] }[] = [];

    for (const rawItem of content.items) {
      if (!('str' in rawItem)) continue;
      const text = rawItem.str.trim();
      if (!text) continue;
      const transform = rawItem.transform;
      const x = transform[4];
      const y = transform[5];
      let targetRow = rows.find((r) => Math.abs(r.y - y) <= 2.5);
      if (!targetRow) {
        targetRow = { y, items: [] };
        rows.push(targetRow);
      }
      targetRow.items.push({ x, str: text });
    }

    rows.sort((a, b) => b.y - a.y);
    const lines = rows.map((r) =>
      r.items
        .sort((a, b) => a.x - b.x)
        .map((i) => i.str)
        .join(' ')
    );
    pageTexts.push(lines.join('\n'));
  }

  return pageTexts.join('\n');
}

function parseS4usItemLine(
  code: string,
  rest: string,
  catalog: CatalogIndex
): ParsedOrderItem {
  const tokens = rest.trim().split(/\s+/);
  const trailingNums: number[] = [];
  let splitIdx = tokens.length;

  for (let i = tokens.length - 1; i >= 0; i--) {
    if (/^[\d.,]+$/.test(tokens[i]) && /\d/.test(tokens[i])) {
      trailingNums.unshift(parseNumber(tokens[i]));
      splitIdx = i;
    } else {
      break;
    }
  }

  let cajas = 0;
  let unidades = 0;
  let pesoKg = 0;
  let subtotal = 0;
  let impuesto = 0;
  let total = 0;
  let sinFacturarCajas: number | undefined;
  let sinFacturarUnidades: number | undefined;
  let descTokens = tokens;

  if (trailingNums.length >= 2 && splitIdx > 0) {
    descTokens = tokens.slice(0, splitIdx);
    // Tanto S4us (6-8 nums: Cajas, Unds, Kilos, Subtotal, Impuesto, Total, [SinFactCajas, SinFactUnds])
    // como Pedidos Manuales Detallado (8 nums) colocan [0]=Cajas, [1]=Unds, [2]=Kilos
    if (trailingNums.length >= 3) {
      cajas = trailingNums[0];
      unidades = trailingNums[1];
      pesoKg = trailingNums[2];
      if (trailingNums.length >= 6) {
        subtotal = trailingNums[3];
        impuesto = trailingNums[4];
        total = trailingNums[5];
      }
      if (trailingNums.length >= 8) {
        sinFacturarCajas = trailingNums[6];
        sinFacturarUnidades = trailingNums[7];
      }
    } else {
      cajas = trailingNums[0];
      pesoKg = trailingNums[1];
    }
  }

  const descripcion = descTokens.join(' ').toUpperCase() || `SKU ${code}`;
  const cold = isColdProduct(descripcion, catalog.coldKeywords);
  const categoria = classifyProductCategory(descripcion, catalog.categories);

  return {
    codigo: code === '------' ? 'SKU' : code,
    descripcion,
    categoria,
    perfilTermico: cold ? 'FRIO' : 'SECO',
    cajas: +cajas.toFixed(2),
    unidades: Math.round(unidades),
    pesoKg: +pesoKg.toFixed(3),
    subtotal: +subtotal.toFixed(2),
    impuesto: +impuesto.toFixed(2),
    total: +(total || subtotal + impuesto).toFixed(2),
    sinFacturarCajas: +(sinFacturarCajas ?? cajas).toFixed(2),
    sinFacturarUnidades: Math.round(sinFacturarUnidades ?? unidades),
  };
}

/**
 * Parsea tanto el formato PDF/texto de S4us/Jireh como el Reporte Detallado de Auditoría
 * de Pedidos Manuales (CODIZULCA, C.A.), excluyendo automáticamente la sección de RECHAZADOS.
 */
function parseDetailedOrdersText(
  text: string,
  fileName: string,
  catalog: CatalogIndex
): ParseResult {
  const rawLines = text
    .split(/\r?\n/)
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter(Boolean);

  // Merge wrapped Pedido headers (up to 3 continuation lines; strip trailing "Cajas Unidades")
  const lines: string[] = [];
  for (let i = 0; i < rawLines.length; i++) {
    let line = rawLines[i];
    if (/^Pedido:\s*\S+/i.test(line) && !/Vend\.?:/i.test(line)) {
      let merged = line.replace(/\s+Cajas\s+Unidades\s*$/i, '');
      for (let j = 1; j <= 3 && i + j < rawLines.length; j++) {
        const next = rawLines[i + j];
        if (
          /^(Pedido:|Total Pedido|VENDEDOR:|SECCI[OÓ]N INFORMATIVA|(\d{4,8}|-{4,})\s+)/i.test(next)
        ) {
          break;
        }
        merged += ' ' + next.replace(/\s+Cajas\s+Unidades\s*$/i, '');
        i += 1;
        if (/Vend\.?:/i.test(merged)) break;
      }
      line = merged;
    }
    lines.push(line);
  }

  const warnings: string[] = [];
  const orders: SimOrder[] = [];
  const seen = new Set<string>();
  let vendedorActual = 'SIN VENDEDOR';
  let inRejectedSection = false;

  interface DraftOrder {
    nroPedido: string;
    vendedor: string;
    vendedorCodigo?: string;
    codCliente: string;
    cliente: string;
    ciudadOriginal: string;
    diaVisita?: string;
    estatusS4us?: string;
    isRejected: boolean;
    items: ParsedOrderItem[];
  }
  let current: DraftOrder | null = null;

  const finalizeDraft = (
    draft: DraftOrder,
    cajas: number,
    pesoKg: number,
    totalPedido: number,
    subtotalPedido?: number,
    impuestoPedido?: number
  ) => {
    if (draft.isRejected) return;
    if (seen.has(draft.nroPedido)) return;
    seen.add(draft.nroPedido);

    if (draft.items.length > 0) {
      const itemKgSum = draft.items.reduce((a, b) => a + b.pesoKg, 0);
      if (itemKgSum <= 0 && pesoKg > 0) {
        const each = +(pesoKg / draft.items.length).toFixed(3);
        draft.items.forEach((it) => {
          it.pesoKg = each;
          it.estimatedWeight = true;
        });
      }
      const itemBoxSum = draft.items.reduce((a, b) => a + b.cajas, 0);
      if (itemBoxSum <= 0 && cajas > 0) {
        const each = Math.max(1, Math.round(cajas / draft.items.length));
        draft.items.forEach((it) => {
          it.cajas = each;
        });
      }
    }

    const hasFrio = draft.items.some((i) => i.perfilTermico === 'FRIO');
    const hasSeco = draft.items.some((i) => i.perfilTermico === 'SECO');
    const perfilTermico: ThermalProfile =
      hasFrio && hasSeco ? 'MIXTO' : hasFrio ? 'FRIO' : 'SECO';

    const loc = resolveOrderLocation(
      draft.ciudadOriginal,
      draft.codCliente,
      draft.cliente,
      fileName,
      catalog
    );

    const finalKg =
      pesoKg > 0 ? pesoKg : draft.items.reduce((a, b) => a + b.pesoKg, 0);
    const itemsSub = draft.items.reduce((a, b) => a + (b.subtotal || 0), 0);
    const itemsTax = draft.items.reduce((a, b) => a + (b.impuesto || 0), 0);
    const itemsTot = draft.items.reduce((a, b) => a + (b.total || 0), 0);
    const finalTotal = totalPedido > 0 ? totalPedido : itemsTot;
    const finalSub =
      subtotalPedido !== undefined && subtotalPedido > 0
        ? subtotalPedido
        : itemsSub > 0
        ? itemsSub
        : finalTotal - (impuestoPedido || itemsTax);
    const finalTax =
      impuestoPedido !== undefined ? impuestoPedido : itemsTax;

    if (finalKg <= 0) {
      warnings.push(`Pedido ${draft.nroPedido} (${draft.cliente}) llegó con peso 0 kg.`);
    }

    orders.push({
      nroPedido: draft.nroPedido,
      archivoOrigen: fileName,
      vendedor: draft.vendedor,
      vendedorCodigo: draft.vendedorCodigo,
      codCliente: draft.codCliente,
      cliente: draft.cliente,
      ciudadOriginal: draft.ciudadOriginal,
      displayCity: loc.displayCity,
      diaVisita: draft.diaVisita || 'TODOS',
      estatusS4us: draft.estatusS4us || 'PENDIENTE',
      zonaCodigo: loc.zonaCodigo,
      zonaAuto: loc.zonaAuto,
      corridorOrder: loc.corridorOrder,
      cajas: +cajas.toFixed(2),
      pesoKg: +finalKg.toFixed(3),
      subtotalPedido: +finalSub.toFixed(2),
      impuestoPedido: +finalTax.toFixed(2),
      totalPedido: +finalTotal.toFixed(2),
      perfilTermico,
      rutaAsignada: '',
      esOutlier: false,
      motivoOutlier: '',
      latitud: loc.latitud,
      longitud: loc.longitud,
      gpsSource: loc.gpsSource,
      rifCedula: loc.rifCedula,
      telefono: loc.telefono,
      tipoCliente: loc.tipoCliente,
      items: draft.items,
    });
  };

  const closeIncomplete = (draft: DraftOrder) => {
    if (draft.isRejected) return;
    warnings.push(`Pedido ${draft.nroPedido} no tenía línea "Total Pedido:"; se estimó por ítems.`);
    const sumKg = draft.items.reduce((a, b) => a + b.pesoKg, 0);
    const sumCajas = draft.items.reduce((a, b) => a + b.cajas, 0);
    const sumSub = draft.items.reduce((a, b) => a + (b.subtotal || 0), 0);
    const sumTax = draft.items.reduce((a, b) => a + (b.impuesto || 0), 0);
    const sumTot = draft.items.reduce((a, b) => a + (b.total || 0), 0);
    finalizeDraft(draft, sumCajas, sumKg, sumTot, sumSub, sumTax);
  };

  for (const rawLine of lines) {
    const line = rawLine.replace(/\s+Cajas\s+Unidades\s*$/i, '').trim();

    if (/SECCI[OÓ]N INFORMATIVA.*RECHAZAD|VENDEDOR\s*\(RECHAZADOS\)/i.test(line)) {
      if (current) {
        closeIncomplete(current);
        current = null;
      }
      inRejectedSection = true;
      continue;
    }

    const mv = line.match(/^VENDEDOR:\s*(.+)$/i);
    if (mv) {
      inRejectedSection = false;
      vendedorActual = mv[1].split('|')[0].trim();
      continue;
    }

    if (inRejectedSection) continue;

    // 1. Formato S4us/Jireh: Pedido: 123 Cliente: 000456 NOMBRE / D. Visita: TODOS / Ciudad: CIUDAD / Vend.: 001 PENDIENTE
    const mpS4us = line.match(
      /^Pedido:\s*([A-Z0-9-]+)\s+Cliente:\s*(\d+)\s+(.+?)\s*\/\s*D\.\s*Visita:\s*(.*?)\s*\/\s*Ciudad:\s*(.+?)\s*\/\s*Vend\.?:\s*(.+)$/i
    );
    if (mpS4us) {
      if (current) closeIncomplete(current);
      const diaVisita = mpS4us[4].trim() || 'TODOS';
      const vendRaw = mpS4us[6].replace(/\[.*?\]/g, '').trim();
      const vendParts = vendRaw.match(/^(\S+)(?:\s+(.+))?$/);
      const vendCode = vendParts ? vendParts[1].trim() : vendRaw;
      const statusTail = vendParts?.[2]?.trim().toUpperCase() || 'PENDIENTE';
      current = {
        nroPedido: mpS4us[1].trim(),
        codCliente: mpS4us[2].trim(),
        cliente: mpS4us[3].trim(),
        ciudadOriginal: mpS4us[5].replace(/\s+/g, ' ').trim().toUpperCase(),
        diaVisita,
        vendedorCodigo: vendCode,
        estatusS4us: statusTail,
        vendedor:
          vendedorActual !== 'SIN VENDEDOR'
            ? vendedorActual
            : /^\d+$/.test(vendCode)
            ? `VEND-${vendCode}`
            : vendRaw,
        isRejected: false,
        items: [],
      };
      continue;
    }

    // 2. Formato Pedidos Manuales Detallado (Auditoría):
    //    Pedido: 104457 Cliente: [000891] NOMBRE / Fecha: 27/11/2026 / Ruta: MARACAIBO / Vend.: ANGELICA MORENO [FACTURADO]
    const mpPm = line.match(
      /^Pedido:\s*([A-Z0-9-]+)\s+Cliente:\s*(.+?)\s*\/\s*Fecha:\s*.+?\s*\/\s*(?:Ruta|Ciudad):\s*(.+?)\s*\/\s*Vend\.?:\s*(.+)$/i
    );
    if (mpPm) {
      if (current) closeIncomplete(current);
      const isRej = /RECHAZADO/i.test(mpPm[4]);
      const rawCli = mpPm[2].trim();
      const cliCodeMatch = rawCli.match(/^(\d{3,8})\s+(.+)$/);
      const codCliente = cliCodeMatch ? cliCodeMatch[1].trim() : '';
      const cliente = (cliCodeMatch ? cliCodeMatch[2] : rawCli).trim();
      const vendClean = mpPm[4]
        .replace(/\[.*?\]/g, '')
        .replace(/\/\s*Motivo:.*$/i, '')
        .trim();

      current = {
        nroPedido: mpPm[1].trim(),
        codCliente,
        cliente,
        ciudadOriginal: mpPm[3].replace(/\s+/g, ' ').trim().toUpperCase(),
        vendedor: vendClean || vendedorActual,
        isRejected: isRej,
        items: [],
      };
      continue;
    }

    // 3. Respaldo flexible para cualquier cabecera "Pedido: <nro> Cliente: <cliente> ..."
    const mpGeneric = line.match(/^Pedido:\s*([A-Z0-9-]+)\s+Cliente:\s*(.+)$/i);
    if (mpGeneric) {
      if (current) closeIncomplete(current);
      const isRej = /RECHAZADO/i.test(mpGeneric[2]);
      const segments = mpGeneric[2].split(/\s+\/\s+/);
      const rawCli = (segments[0] || '').trim();
      const cliCodeMatch = rawCli.match(/^(\d{3,8})\s+(.+)$/);
      const codCliente = cliCodeMatch ? cliCodeMatch[1].trim() : '';
      const cliente = (cliCodeMatch ? cliCodeMatch[2] : rawCli).trim();

      const citySeg = segments.find((s) => /^(?:Ruta|Ciudad):/i.test(s));
      const vendSeg = segments.find((s) => /^Vend\.?:/i.test(s));
      const cityVal = citySeg
        ? citySeg.replace(/^(?:Ruta|Ciudad):\s*/i, '').trim().toUpperCase()
        : 'MARACAIBO';
      const vendVal = vendSeg
        ? vendSeg.replace(/^Vend\.?:\s*/i, '').replace(/\[.*?\]/g, '').trim()
        : vendedorActual;

      current = {
        nroPedido: mpGeneric[1].trim(),
        codCliente,
        cliente,
        ciudadOriginal: cityVal,
        vendedor: vendVal || vendedorActual,
        isRejected: isRej,
        items: [],
      };
      continue;
    }

    if (current) {
      if (/^Total Pedido Rechazado/i.test(line)) {
        current = null;
        continue;
      }

      // Flexible Total Pedido: <nro> <cajas> <unds> <kilos> <subtotal> <impuesto> <total> [sinFactCajas sinFactUnds]
      const mt = line.match(
        /^Total Pedido:\s*([A-Z0-9-]+)\s+([\d.,]+)\s+([\d.,]+)\s+([\d.,]+)\s+([\d.,]+)\s+([\d.,]+)\s+([\d.,]+)/i
      );
      if (mt && mt[1].toUpperCase() === current.nroPedido.toUpperCase()) {
        finalizeDraft(
          current,
          parseNumber(mt[2]),
          parseNumber(mt[4]),
          parseNumber(mt[7]),
          parseNumber(mt[5]),
          parseNumber(mt[6])
        );
        current = null;
        continue;
      }

      const mi = line.match(/^(\d{4,8}|-{4,})\s+(.+)$/);
      if (mi) {
        current.items.push(parseS4usItemLine(mi[1], mi[2], catalog));
      }
    }
  }

  if (current) closeIncomplete(current);
  return { orders, warnings, rawText: text };
}

/**
 * Parsea el PDF "Reporte de Pedidos Consolidados" de Pedidos Manuales (pdfUtils.ts)
 * donde cada fila inicia con "#104457 2026-11-27 CLIENTE ZONA ESTADO $MONTO".
 */
function parseConsolidatedPmPdfText(
  text: string,
  fileName: string,
  catalog: CatalogIndex
): ParseResult {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter(Boolean);

  const orders: SimOrder[] = [];
  const warnings: string[] = [];
  const seen = new Set<string>();
  let currentVendor = 'SIN VENDEDOR';
  let currentZona = '';

  for (const line of lines) {
    const mv = line.match(/^VENDEDOR:\s*([^|]+)/i);
    if (mv) {
      currentVendor = mv[1].trim();
      continue;
    }
    const mz = line.match(/^ZONA\s*\/\s*RUTA:\s*(.+)$/i);
    if (mz) {
      currentZona = mz[1].trim().toUpperCase();
      continue;
    }

    // Row format: #104457 2026-11-27 SUPER TIENDA DON ELY MARACAIBO FACTURADO $6,000.00
    const mr = line.match(
      /^#([A-Z0-9-]+)\s+(\d{4}-\d{2}-\d{2}|\d{2}\/\d{2}\/\d{4}|-)\s+(.+?)\s+(FACTURADO|COMPLETADO|PENDIENTE\s+FACTURACION|PENDIENTE\s+CXC|PENDIENTE)\s+\$([\d.,]+)$/i
    );
    if (!mr) continue;

    const nroPedido = mr[1].trim();
    if (seen.has(nroPedido)) continue;
    seen.add(nroPedido);

    const middle = mr[3].trim();
    const monto = parseNumber(mr[5]);

    let cliente = middle;
    let cityRaw = currentZona || 'MARACAIBO';
    if (currentZona && middle.toUpperCase().endsWith(currentZona)) {
      cliente = middle.slice(0, middle.length - currentZona.length).trim() || middle;
    }

    const loc = resolveOrderLocation(cityRaw, '', cliente, fileName, catalog);
    // Conservative estimate if consolidated summary PDF has no weight column (~$4.50/kg, min 20 kg)
    const estKg = Math.max(20, +(monto / 4.5).toFixed(1));
    const estBoxes = Math.max(1, Math.round(estKg / 12));

    orders.push({
      nroPedido,
      archivoOrigen: fileName,
      vendedor: currentVendor,
      codCliente: '',
      cliente,
      ciudadOriginal: cityRaw,
      displayCity: loc.displayCity,
      zonaCodigo: loc.zonaCodigo,
      zonaAuto: loc.zonaAuto,
      corridorOrder: loc.corridorOrder,
      cajas: estBoxes,
      pesoKg: estKg,
      totalPedido: +monto.toFixed(2),
      perfilTermico: 'SECO',
      rutaAsignada: '',
      esOutlier: false,
      motivoOutlier: '',
      latitud: loc.latitud,
      longitud: loc.longitud,
      gpsSource: loc.gpsSource,
      rifCedula: loc.rifCedula,
      telefono: loc.telefono,
      tipoCliente: loc.tipoCliente,
      items: [],
    });
  }

  if (orders.length > 0) {
    warnings.push(
      'Este PDF es un Reporte Consolidado (sin columna de Kilos); los pesos fueron estimados por monto. Para kilos exactos usa el Reporte Detallado de Auditoría o el botón "Enrutar Facturados de Hoy".'
    );
  }
  return { orders, warnings, rawText: text };
}

/**
 * Parsea Planillas Individuales o Lotes de Planillas impresas a PDF desde Pedidos Manuales (pdfTemplate.ts).
 */
function parsePlanillaManualPdfText(
  text: string,
  fileName: string,
  catalog: CatalogIndex
): ParseResult {
  if (!/N[º°O.]?\s*PEDIDO:/i.test(text) || !/CLIENTE:/i.test(text)) {
    return { orders: [], warnings: [] };
  }

  // Split multi-order PDF by "codizulca" or "RIF: J40987613" header blocks
  const blocks = text
    .split(/(?=(?:^|\n)\s*codizulca\b)/i)
    .map((b) => b.trim())
    .filter((b) => /N[º°O.]?\s*PEDIDO:/i.test(b));

  const orders: SimOrder[] = [];
  const warnings: string[] = [];
  const seen = new Set<string>();

  for (const blk of blocks) {
    const nroMatch = blk.match(/N[º°O.]?\s*PEDIDO:\s*([A-Z0-9-]+)/i);
    const cliMatch = blk.match(/CLIENTE:\s*([^\n]+?)(?:\s+FECHA:|\s+ID\s+CLIENTE:|\n|$)/i);
    const idCliMatch = blk.match(/ID\s+CLIENTE:\s*([A-Z0-9-]+)/i);
    const rutaMatch = blk.match(/RUTA:\s*([^\n]+?)(?:\s+N[º°O.]?\s*PEDIDO:|\s+CLIENTE:|\n|$)/i);
    const totalMatch = blk.match(/TOTAL:\s*\$([\d.,]+)/i);

    if (!nroMatch || !cliMatch) continue;
    const nroPedido = nroMatch[1].replace(/^0+/, '') || nroMatch[1];
    if (seen.has(nroPedido)) continue;
    seen.add(nroPedido);

    const cliente = cliMatch[1].trim();
    const codCliente = idCliMatch ? idCliMatch[1].trim() : '';
    const vendedorRuta = rutaMatch ? rutaMatch[1].trim() : 'SIN VENDEDOR';
    const totalPedido = totalMatch ? parseNumber(totalMatch[1]) : 0;

    // Extract numbered item lines: "1 BULTO 10 000021 MORTADELA ... $12.50 $125.00"
    const items: ParsedOrderItem[] = [];
    const blkLines = blk.split(/\r?\n/).map((l) => l.replace(/\s+/g, ' ').trim());
    for (const l of blkLines) {
      const mRow = l.match(
        /^\d{1,2}\s+(BULTO|CAJA|CAJAS|KG|KGS|PIEZA|PIEZAS|UND|UNIDAD|PAQUETE|BARRA)\s+([\d.,]+)\s+(?:(\d{3,8})\s+)?(.+?)\s+\$[\d.,]+\s+\$[\d.,]+$/i
      );
      if (!mRow) continue;
      const unit = mRow[1].toUpperCase();
      const qty = parseNumber(mRow[2]);
      const code = mRow[3] || 'SKU';
      const desc = mRow[4].trim().toUpperCase();
      const kg = unit.startsWith('KG') ? qty : qty * 10;
      const cold = isColdProduct(desc, catalog.coldKeywords);
      items.push({
        codigo: code,
        descripcion: desc,
        categoria: classifyProductCategory(desc, catalog.categories),
        perfilTermico: cold ? 'FRIO' : 'SECO',
        cajas: Math.max(1, Math.round(qty)),
        unidades: 0,
        pesoKg: +kg.toFixed(2),
      });
    }

    const totalCajas = items.reduce((a, b) => a + b.cajas, 0) || 1;
    const totalKg =
      items.reduce((a, b) => a + b.pesoKg, 0) || Math.max(15, +(totalPedido / 4.5).toFixed(1));
    const hasFrio = items.some((i) => i.perfilTermico === 'FRIO');
    const hasSeco = items.some((i) => i.perfilTermico === 'SECO');
    const perfilTermico: ThermalProfile =
      hasFrio && hasSeco ? 'MIXTO' : hasFrio ? 'FRIO' : 'SECO';

    const loc = resolveOrderLocation(vendedorRuta, codCliente, cliente, fileName, catalog);

    orders.push({
      nroPedido,
      archivoOrigen: fileName,
      vendedor: vendedorRuta,
      codCliente,
      cliente,
      ciudadOriginal: vendedorRuta.toUpperCase(),
      displayCity: loc.displayCity,
      zonaCodigo: loc.zonaCodigo,
      zonaAuto: loc.zonaAuto,
      corridorOrder: loc.corridorOrder,
      cajas: totalCajas,
      pesoKg: +totalKg.toFixed(2),
      totalPedido: +totalPedido.toFixed(2),
      perfilTermico,
      rutaAsignada: '',
      esOutlier: false,
      motivoOutlier: '',
      latitud: loc.latitud,
      longitud: loc.longitud,
      gpsSource: loc.gpsSource,
      rifCedula: loc.rifCedula,
      telefono: loc.telefono,
      tipoCliente: loc.tipoCliente,
      items,
    });
  }

  return { orders, warnings, rawText: text };
}

export function parseS4usText(
  text: string,
  fileName: string,
  catalog: CatalogIndex
): ParseResult {
  // 1. Try S4us / Jireh / Pedidos Manuales Reporte Detallado de Auditoría
  const detailed = parseDetailedOrdersText(text, fileName, catalog);
  if (detailed.orders.length > 0) return detailed;

  // 2. Try Pedidos Manuales Reporte Consolidado PDF
  const consolidated = parseConsolidatedPmPdfText(text, fileName, catalog);
  if (consolidated.orders.length > 0) return consolidated;

  // 3. Try Pedidos Manuales Planilla Individual / Lote PDF
  const planilla = parsePlanillaManualPdfText(text, fileName, catalog);
  if (planilla.orders.length > 0) return planilla;

  return detailed;
}

function splitDelimitedLine(line: string, delimiter: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

function findCol(headers: string[], patterns: string[], excludeIdx = -1): number {
  for (const pat of patterns) {
    const idx = headers.findIndex((h, i) => i !== excludeIdx && h.includes(pat));
    if (idx !== -1) return idx;
  }
  return -1;
}

export function mapTableRowsToOrders(
  rows: unknown[][],
  fileName: string,
  catalog: CatalogIndex
): ParseResult {
  const warnings: string[] = [];
  const orders: SimOrder[] = [];
  const seen = new Set<string>();

  let headerRowIdx = -1;
  for (let i = 0; i < Math.min(20, rows.length); i++) {
    const joined = rows[i].map((c) => normalizeCityKey(String(c ?? ''))).join(' | ');
    if (
      (joined.includes('PEDIDO') || joined.includes('CLIENTE')) &&
      (joined.includes('PESO') || joined.includes('CIUDAD') || joined.includes('CAJAS'))
    ) {
      headerRowIdx = i;
      break;
    }
  }

  let cols = {
    nroPedido: -1,
    vendedor: -1,
    codCliente: -1,
    cliente: -1,
    ciudad: -1,
    cajas: -1,
    pesoKg: -1,
    totalPedido: -1,
    perfilTermico: -1,
    descripcion: -1,
  };

  let startRow = 0;
  if (headerRowIdx >= 0) {
    const hdr = rows[headerRowIdx].map((c) => normalizeCityKey(String(c ?? '')));
    cols.nroPedido = findCol(hdr, ['NRO_PEDIDO', 'NRO PEDIDO', 'PEDIDO', 'GUIA', 'DOC']);
    cols.vendedor = findCol(hdr, ['VENDEDOR', 'VEND']);
    cols.codCliente = findCol(hdr, ['COD_CLIENTE', 'COD CLIENTE', 'CODIGO', 'COD.']);
    cols.cliente = findCol(
      hdr,
      ['RAZON_SOCIAL', 'RAZON SOCIAL', 'NOMBRE_CLIENTE', 'CLIENTE'],
      cols.codCliente
    );
    cols.ciudad = findCol(hdr, ['CIUDAD', 'DESTINO', 'MUNICIPIO', 'SECTOR']);
    cols.cajas = findCol(hdr, ['CAJAS', 'BULTOS', 'UNID']);
    cols.pesoKg = findCol(hdr, ['PESO', 'KILOS', 'KG']);
    cols.totalPedido = findCol(hdr, ['TOTAL_PEDIDO', 'TOTAL', 'MONTO']);
    cols.perfilTermico = findCol(hdr, ['PERFIL', 'TERMICO', 'CONDICION', 'TEMP', 'TIPO']);
    cols.descripcion = findCol(hdr, ['DESCRIPCION', 'PRODUCTO', 'ARTICULO', 'RUBRO', 'ITEM']);
    startRow = headerRowIdx + 1;
  }

  let seq = 1;
  for (let i = startRow; i < rows.length; i++) {
    const r = rows[i].map((c) => String(c ?? '').trim());
    if (r.every((x) => !x)) continue;
    const firstNorm = normalizeCityKey(r[0] || '');
    if (firstNorm === 'TOTAL' || firstNorm.startsWith('SUBTOTAL')) continue;

    let nroPedido = '';
    let vendedor = 'SIN VENDEDOR';
    let codCliente = '';
    let cliente = '';
    let ciudad = '';
    let cajas = 0;
    let pesoKg = 0;
    let totalPedido = 0;
    let perfilRaw = '';
    let descripcionItem = '';

    if (headerRowIdx >= 0) {
      nroPedido = cols.nroPedido >= 0 ? r[cols.nroPedido] : '';
      vendedor = cols.vendedor >= 0 && r[cols.vendedor] ? r[cols.vendedor] : 'SIN VENDEDOR';
      codCliente = cols.codCliente >= 0 ? r[cols.codCliente] : '';
      cliente = cols.cliente >= 0 ? r[cols.cliente] : '';
      ciudad = cols.ciudad >= 0 ? r[cols.ciudad] : '';
      cajas = cols.cajas >= 0 ? parseNumber(r[cols.cajas]) : 0;
      pesoKg = cols.pesoKg >= 0 ? parseNumber(r[cols.pesoKg]) : 0;
      totalPedido = cols.totalPedido >= 0 ? parseNumber(r[cols.totalPedido]) : 0;
      perfilRaw = cols.perfilTermico >= 0 ? r[cols.perfilTermico] : '';
      descripcionItem = cols.descripcion >= 0 ? r[cols.descripcion] : '';
    } else if (r.length >= 8) {
      nroPedido = r[0];
      vendedor = r[1] || 'SIN VENDEDOR';
      codCliente = r[2];
      cliente = r[3];
      ciudad = r[4];
      cajas = parseNumber(r[5]);
      pesoKg = parseNumber(r[6]);
      totalPedido = parseNumber(r[7]);
      perfilRaw = r[8] || '';
    } else if (r.length >= 3) {
      cliente = r[0];
      ciudad = r[1];
      pesoKg = parseNumber(r[2]);
      perfilRaw = r[3] || '';
      cajas = parseNumber(r[4] || '1');
    } else {
      continue;
    }

    if (!cliente && !nroPedido) continue;
    if (!nroPedido) nroPedido = `PED-${String(seq).padStart(4, '0')}`;
    if (!codCliente) codCliente = `C-${seq}`;
    seq++;

    if (seen.has(nroPedido)) {
      warnings.push(`Pedido duplicado omitido en archivo: ${nroPedido}`);
      continue;
    }
    seen.add(nroPedido);

    const items: ParsedOrderItem[] = [];
    let perfilTermico: ThermalProfile = perfilRaw ? normalizeThermal(perfilRaw) : 'SECO';

    if (descripcionItem) {
      const cold = isColdProduct(descripcionItem, catalog.coldKeywords);
      items.push({
        codigo: 'ITEM-1',
        descripcion: descripcionItem.toUpperCase(),
        categoria: classifyProductCategory(descripcionItem, catalog.categories),
        perfilTermico: cold ? 'FRIO' : 'SECO',
        cajas: Math.round(cajas),
        unidades: 0,
        pesoKg: +pesoKg.toFixed(2),
      });
      if (!perfilRaw) perfilTermico = cold ? 'FRIO' : 'SECO';
    }

    const loc = resolveOrderLocation(ciudad, codCliente, cliente, fileName, catalog);

    orders.push({
      nroPedido,
      archivoOrigen: fileName,
      vendedor,
      codCliente,
      cliente: cliente || `CLIENTE ${codCliente}`,
      ciudadOriginal: ciudad.toUpperCase(),
      displayCity: loc.displayCity,
      zonaCodigo: loc.zonaCodigo,
      zonaAuto: loc.zonaAuto,
      corridorOrder: loc.corridorOrder,
      cajas: Math.round(cajas),
      pesoKg: +pesoKg.toFixed(2),
      totalPedido: +totalPedido.toFixed(2),
      perfilTermico,
      rutaAsignada: '',
      esOutlier: false,
      motivoOutlier: '',
      latitud: loc.latitud,
      longitud: loc.longitud,
      gpsSource: loc.gpsSource,
      rifCedula: loc.rifCedula,
      telefono: loc.telefono,
      tipoCliente: loc.tipoCliente,
      items,
    });
  }

  return { orders, warnings };
}

export function parsePastedText(
  text: string,
  label: string,
  catalog: CatalogIndex
): ParseResult {
  if (
    (/Pedido:\s*[A-Z0-9-]+/i.test(text) && /Cliente:/i.test(text)) ||
    /Codizulca ERP - Reporte de Pedidos Consolidados/i.test(text) ||
    (/N[º°O.]?\s*PEDIDO:/i.test(text) && /CLIENTE:/i.test(text))
  ) {
    const structured = parseS4usText(text, label, catalog);
    if (structured.orders.length > 0) return structured;
  }
  const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length === 0) return { orders: [], warnings: ['No hay texto para procesar.'] };
  const sample = lines.slice(0, 5).join('\n');
  const delimiter = sample.includes('\t') ? '\t' : sample.includes(';') ? ';' : ',';
  const rows = lines.map((l) => splitDelimitedLine(l, delimiter));
  return mapTableRowsToOrders(rows, label, catalog);
}

export async function parseSpreadsheetFile(
  file: File,
  catalog: CatalogIndex
): Promise<ParseResult> {
  const buf = await file.arrayBuffer();
  const wb = XLSX.read(buf, { type: 'array' });
  const preferred = [
    'Pedidos_S4us',
    '6_Simulador_Ruteo_Diario',
    '2_Detalle_Simulador',
    '4_Pedidos_S4us_A_I',
  ];
  const sheetName = preferred.find((name) => wb.SheetNames.includes(name)) || wb.SheetNames[0];
  const ws = wb.Sheets[sheetName];
  const rows = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, defval: '' });
  return mapTableRowsToOrders(rows, file.name, catalog);
}
