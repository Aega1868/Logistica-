import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { ParsedOrderItem, SimOrder, ThermalProfile } from '../types';
import {
  classifyProductCategory,
  isColdProduct,
  resolveOrderLocation,
  type CatalogIndex,
} from './parser';

function sanitizeSupabaseUrl(raw: unknown): string {
  const clean = String(raw || '').trim().replace(/^['"]|['"]$/g, '').replace(/\/+$/, '');
  if (!clean) return '';
  if (/^https?:\/\//i.test(clean)) return clean;
  if (/^[a-z0-9-]+\.supabase\.co$/i.test(clean)) return `https://${clean}`;
  return clean;
}

const PM_URL = sanitizeSupabaseUrl(
  import.meta.env.VITE_PEDIDOS_MANUALES_URL ||
    import.meta.env.VITE_PEDIDOS_MANUALES_SUPABASE_URL ||
    ''
);
const PM_ANON_KEY = String(
  import.meta.env.VITE_PEDIDOS_MANUALES_ANON_KEY ||
    import.meta.env.VITE_PEDIDOS_MANUALES_SUPABASE_ANON_KEY ||
    ''
)
  .trim()
  .replace(/^['"]|['"]$/g, '');

let pmClient: SupabaseClient | null = null;

export function isPedidosManualesConfigured(): boolean {
  return Boolean(PM_URL && PM_ANON_KEY);
}

function getReadOnlyPmClient(): SupabaseClient {
  if (!PM_URL || !PM_ANON_KEY) {
    throw new Error(
      'Faltan VITE_PEDIDOS_MANUALES_URL / VITE_PEDIDOS_MANUALES_ANON_KEY en el entorno (Render → Environment + Clear build cache & deploy) para enlazar Pedidos Manuales.'
    );
  }
  if (!pmClient) {
    pmClient = createClient(PM_URL, PM_ANON_KEY, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });
  }
  return pmClient;
}

export type AuditStatusScope =
  | 'APROBADOS'
  | 'COMPLETADO'
  | 'PENDIENTE_FACTURACION'
  | 'TODOS_VALIDOS';

export interface AuditBillingOrder {
  pmId: string;
  fecha: string;
  statusRaw: string;
  sucursal: string;
  observaciones: string;
  alreadyRouted: boolean;
  simOrder: SimOrder;
}

interface SkuPackSpec {
  unitsPerBox: number;
  kgPerBox: number;
  kgPerPiece?: number;
}

// Especificaciones exactas verificadas contra el catálogo oficial de Pedidos Manuales (CODIZULCA, C.A.)
const KNOWN_SKU_SPECS: Record<string, SkuPackSpec> = {
  '000021': { unitsPerBox: 12, kgPerBox: 12.0 },
  '000028': { unitsPerBox: 12, kgPerBox: 22.8 },
  '000096': { unitsPerBox: 1, kgPerBox: 3.1, kgPerPiece: 3.1 },
  '000171': { unitsPerBox: 1, kgPerBox: 5.9, kgPerPiece: 5.9 },
  '000172': { unitsPerBox: 1, kgPerBox: 4.6, kgPerPiece: 4.6 },
  '000176': { unitsPerBox: 8, kgPerBox: 6.4 },
  '000177': { unitsPerBox: 16, kgPerBox: 7.2 },
  '000179': { unitsPerBox: 12, kgPerBox: 12.0 },
  '000180': { unitsPerBox: 12, kgPerBox: 12.0 },
  '000181': { unitsPerBox: 12, kgPerBox: 12.0 },
  '000182': { unitsPerBox: 12, kgPerBox: 12.0 },
  '000183': { unitsPerBox: 12, kgPerBox: 12.0 },
  '000184': { unitsPerBox: 12, kgPerBox: 12.0 },
  '000185': { unitsPerBox: 12, kgPerBox: 12.0 },
  '000186': { unitsPerBox: 12, kgPerBox: 12.0 },
  '000242': { unitsPerBox: 12, kgPerBox: 12.0 },
  '000270': { unitsPerBox: 12, kgPerBox: 5.52 },
  '000302': { unitsPerBox: 18, kgPerBox: 3.6 },
  '000860': { unitsPerBox: 32, kgPerBox: 7.2 },
  '000927': { unitsPerBox: 10, kgPerBox: 9.0 },
  '000952': { unitsPerBox: 12, kgPerBox: 22.8 },
  '000979': { unitsPerBox: 12, kgPerBox: 22.8 },
  '001051': { unitsPerBox: 10, kgPerBox: 5.0 },
  '001099': { unitsPerBox: 27, kgPerBox: 5.4 },
  '001100': { unitsPerBox: 27, kgPerBox: 5.4 },
  '001360': { unitsPerBox: 4, kgPerBox: 10.0 },
  '001461': { unitsPerBox: 1, kgPerBox: 5.6, kgPerPiece: 5.6 },
  '001462': { unitsPerBox: 1, kgPerBox: 3.7, kgPerPiece: 3.7 },
  '001463': { unitsPerBox: 1, kgPerBox: 5.7, kgPerPiece: 5.7 },
  '001464': { unitsPerBox: 3, kgPerBox: 12.0, kgPerPiece: 4.0 },
  '001479': { unitsPerBox: 12, kgPerBox: 9.9 },
  '001496': { unitsPerBox: 10, kgPerBox: 9.0 },
  '001512': { unitsPerBox: 1, kgPerBox: 3.2, kgPerPiece: 3.2 },
  '001519': { unitsPerBox: 10, kgPerBox: 9.0 },
  '001543': { unitsPerBox: 20, kgPerBox: 20.0 },
  '001549': { unitsPerBox: 24, kgPerBox: 21.6 },
  '001551': { unitsPerBox: 12, kgPerBox: 9.936 },
  '001556': { unitsPerBox: 10, kgPerBox: 9.0 },
  '001574': { unitsPerBox: 10, kgPerBox: 4.0 },
  '001622': { unitsPerBox: 24, kgPerBox: 3.0 },
  '001624': { unitsPerBox: 20, kgPerBox: 10.0 },
  '001625': { unitsPerBox: 20, kgPerBox: 10.0 },
  '001642': { unitsPerBox: 25, kgPerBox: 10.0 },
  '001658': { unitsPerBox: 25, kgPerBox: 10.0 },
};

const GEO_HINTS: Array<{ pattern: RegExp; city: string }> = [
  { pattern: /\bciudad\s+ojeda\b|\bojeda\b/i, city: 'CIUDAD OJEDA' },
  { pattern: /\bcab\s*\/\s*oje\b/i, city: 'CABIMAS' },
  { pattern: /\bcabimas\b/i, city: 'CABIMAS' },
  { pattern: /\bmenn?e\s*grande\b/i, city: 'MENE GRANDE' },
  { pattern: /\bvenado\b/i, city: 'EL VENADO' },
  { pattern: /\bbachaquero\b/i, city: 'BACHAQUERO' },
  { pattern: /\blagunillas\b/i, city: 'LAGUNILLAS' },
  { pattern: /\btia\s+juana\b/i, city: 'TIA JUANA' },
  { pattern: /\bsanta\s+rita\b|\bla\s+rita\b/i, city: 'SANTA RITA' },
  { pattern: /\blos\s+puertos\b/i, city: 'LOS PUERTOS' },
  { pattern: /\bvilla\s+del\s+ros(?:ario)?\b|\bla\s+villa\b/i, city: 'LA VILLA DEL ROSARIO' },
  { pattern: /\bmachiques\b/i, city: 'MACHIQUES' },
  { pattern: /\bla\s+concepci[oó]n\b/i, city: 'LA CONCEPCION' },
  { pattern: /\bla\s+paz\b/i, city: 'LA PAZ' },
  { pattern: /\bcarrasquero\b/i, city: 'CARRASQUERO' },
  { pattern: /\bsinamaica\b/i, city: 'SINAMAICA' },
  { pattern: /\bel\s+moj[aá]n\b|\bmoj[aá]n\b/i, city: 'EL MOJAN' },
  { pattern: /\bsanta\s+cruz\b/i, city: 'SANTA CRUZ DE MARA' },
  { pattern: /\bmara\b/i, city: 'MARA' },
  { pattern: /\bla\s+ca[nñ]ada\b|\bca[nñ]ada\b/i, city: 'LA CAÑADA' },
  { pattern: /\bpunto\s+fijo\b/i, city: 'PUNTO FIJO' },
  { pattern: /\bdabajuro\b/i, city: 'DABAJURO' },
  { pattern: /\bchuruguara\b/i, city: 'CHURUGUARA' },
  { pattern: /\burumaco\b/i, city: 'URUMACO' },
  { pattern: /\bmene\s+mauroa\b|\bmauroa\b/i, city: 'MENE MAUROA' },
  { pattern: /\bcoro\b/i, city: 'CORO' },
  { pattern: /\bzona\s+sur\b|food\s+service\s+sur/i, city: 'MARACAIBO SUR' },
  { pattern: /\bzona\s+norte\b|food\s+service\s+norte/i, city: 'MARACAIBO NORTE' },
  { pattern: /\bsan\s+francisco\b/i, city: 'SAN FRANCISCO' },
  { pattern: /\btrujillo\b|\bvalera\b/i, city: 'VALERA' },
  { pattern: /\bmaracaibo\b/i, city: 'MARACAIBO' },
];

function roundTo(val: number, decimals: number): number {
  const f = 10 ** decimals;
  return Math.round((Number(val) || 0) * f) / f;
}

function parsePackFromDescription(descripcion: string): SkuPackSpec {
  const desc = String(descripcion || '').toUpperCase().replace(/,/g, '.');

  const m1xLts = desc.match(/(?:^|[^0-9])1\s*X\s*(\d+(?:\.\d+)?)\s*(?:LTRS?|LITROS?|LTS?|LT)\b/);
  if (m1xLts) {
    const n = Number(m1xLts[1]);
    if (n > 0) return { unitsPerBox: n, kgPerBox: n };
  }

  const m1xUnd = desc.match(/(?:^|[^0-9])1\s*X\s*(\d+)\s*(?:UNID?S?|U|ND|UND)\b/);
  if (m1xUnd) {
    const n = Number(m1xUnd[1]);
    if (n > 0) return { unitsPerBox: n, kgPerBox: n };
  }

  const mCountWeight = desc.match(
    /(\d+)\s*(?:UNID?S?|UND|U)?\s*X\s*(\d+(?:\.\d+)?)\s*(KG|KGS|GR|GRS|G|ML|LT|LTS|LTRS|L)\b/
  );
  if (mCountWeight) {
    const count = Number(mCountWeight[1]);
    const size = Number(mCountWeight[2]);
    const unit = mCountWeight[3];
    if (count > 0 && size > 0) {
      const kgEach =
        unit === 'KG' || unit === 'KGS' || unit === 'LT' || unit === 'LTS' || unit === 'LTRS' || unit === 'L'
          ? size
          : unit === 'ML'
          ? size / 1000
          : size < 1
          ? size
          : size / 1000;
      return { unitsPerBox: count, kgPerBox: roundTo(count * kgEach, 3) };
    }
  }

  const mWeightCount = desc.match(
    /(\d+(?:\.\d+)?)\s*(KG|KGS|GR|GRS|G|ML|LT|LTS|LTRS|L)\s*X\s*(\d+)\s*(?:UNID?S?|UND|UN|U)?\b/
  );
  if (mWeightCount) {
    const size = Number(mWeightCount[1]);
    const unit = mWeightCount[2];
    const count = Number(mWeightCount[3]);
    if (count > 0 && size > 0) {
      const kgEach =
        unit === 'KG' || unit === 'KGS' || unit === 'LT' || unit === 'LTS' || unit === 'LTRS' || unit === 'L'
          ? size
          : size < 1
          ? size
          : size / 1000;
      return { unitsPerBox: count, kgPerBox: roundTo(count * kgEach, 3) };
    }
  }

  const mSimplePack = desc.match(/\b(\d+)\s*X\s*(\d+)\s*(?:UNID?S?|UND|UNI)?\b/);
  if (mSimplePack) {
    const a = Number(mSimplePack[1]);
    const b = Number(mSimplePack[2]);
    if (a > 0 && b > 0) {
      if (a >= 100 && b <= 60) {
        return { unitsPerBox: b, kgPerBox: roundTo((a / 1000) * b, 3) };
      }
      if (a === 1) return { unitsPerBox: b, kgPerBox: b };
      return { unitsPerBox: a, kgPerBox: 0 };
    }
  }

  const mSingleWeight = desc.match(/\b(\d+(?:\.\d+)?)\s*(KG|KGS|GR|GRS)\b/);
  if (mSingleWeight) {
    const size = Number(mSingleWeight[1]);
    const unit = mSingleWeight[2];
    const kg = unit.startsWith('KG') ? size : size / 1000;
    return { unitsPerBox: 1, kgPerBox: roundTo(kg, 3), kgPerPiece: roundTo(kg, 3) };
  }

  return { unitsPerBox: 1, kgPerBox: 0 };
}

function normalizeDateIso(rawDate: unknown, fallbackIso?: unknown): string {
  const s = String(rawDate || '').trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const dmy = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})/);
  if (dmy) {
    const dd = dmy[1].padStart(2, '0');
    const mm = dmy[2].padStart(2, '0');
    const yyyy = dmy[3].length === 2 ? `20${dmy[3]}` : dmy[3];
    return `${yyyy}-${mm}-${dd}`;
  }
  const fb = String(fallbackIso || '').trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(fb)) return fb.slice(0, 10);
  return '';
}

function isTestOrGhostRow(row: Record<string, unknown>): boolean {
  const id = String(row.id || '').trim().toLowerCase();
  const rawOrd =
    row.raw_order && typeof row.raw_order === 'object'
      ? (row.raw_order as Record<string, unknown>)
      : {};
  const num = String(row.numero_pedido ?? rawOrd.numero_pedido ?? '').trim();
  const obs = String(row.observaciones ?? rawOrd.observaciones ?? '').toUpperCase();
  const cli = String(row.cliente ?? rawOrd.cliente ?? '').toUpperCase();
  const arts = Array.isArray(row.articulos)
    ? row.articulos
    : Array.isArray(rawOrd.articulos)
    ? rawOrd.articulos
    : [];

  if (id.startsWith('test-int-') || id.startsWith('test-qa-')) return true;
  if (num === '9999') return true;
  if (obs.includes('OC-TEST-INT') || obs.includes('PRUEBA DE INTEGRAC')) return true;
  if (
    cli.includes('ALKOSTO 01 - ZONA INDUSTRIAL') &&
    arts.length === 1 &&
    Number((arts[0] as Record<string, unknown>)?.cantidad_solicitada) === 0
  ) {
    return true;
  }
  return false;
}

function extractCityHint(text: string, fallbackSucursal: string): string {
  for (const g of GEO_HINTS) {
    if (g.pattern.test(text)) return g.city;
  }
  return fallbackSucursal ? fallbackSucursal.toUpperCase() : 'MARACAIBO';
}

export async function fetchPedidosManualesAuditoria(params: {
  dateFrom: string;
  dateTo: string;
  statusScope: AuditStatusScope;
  includeAllPendingFacturacion?: boolean;
  catalog: CatalogIndex;
  dispatchedOrderNumbers: Set<string>;
}): Promise<AuditBillingOrder[]> {
  const client = getReadOnlyPmClient();
  const REPORT_COLUMNS =
    'id, numero_pedido, cliente, id_cliente, ruta, supervisor, chofer, observaciones, fecha, total_pedido, monto_pedido, status, sucursal, articulos, raw_order, created_at, cxc_note, fact_note';

  // Fetch recent orders cleanly in pages (read-only)
  const allRows: Record<string, unknown>[] = [];
  const pageSize = 1000;
  let from = 0;

  // Apply server-side status filter to minimize egress & latency
  const statuses =
    params.statusScope === 'APROBADOS'
      ? ['COMPLETADO', 'PENDIENTE_FACTURACION']
      : params.statusScope === 'COMPLETADO'
      ? ['COMPLETADO']
      : params.statusScope === 'PENDIENTE_FACTURACION'
      ? ['PENDIENTE_FACTURACION']
      : ['COMPLETADO', 'PENDIENTE_FACTURACION', 'PENDIENTE_CXC'];

  // Server-side date buffer (dateFrom - 5 days) avoids downloading thousands of ancient rows
  let createdAtFloorIso: string | null = null;
  if (params.dateFrom && /^\d{4}-\d{2}-\d{2}$/.test(params.dateFrom)) {
    const floorDate = new Date(`${params.dateFrom}T00:00:00Z`);
    if (!Number.isNaN(floorDate.getTime())) {
      floorDate.setUTCDate(floorDate.getUTCDate() - 5);
      createdAtFloorIso = floorDate.toISOString();
    }
  }

  while (from < 2000) {
    let data: unknown[] | null = null;
    let lastError: { message?: string } | null = null;

    for (let attempt = 0; attempt < 2; attempt++) {
      let q = client
        .from('orders')
        .select(REPORT_COLUMNS)
        .in('status', statuses)
        .order('created_at', { ascending: false })
        .range(from, from + pageSize - 1);

      if (createdAtFloorIso) {
        q = q.gte('created_at', createdAtFloorIso);
      }

      try {
        const res = await q;
        if (!res.error) {
          data = (res.data || []) as unknown[];
          lastError = null;
          break;
        }
        lastError = res.error;
        if (!/failed to fetch|network|fetch/i.test(String(res.error.message || ''))) {
          break;
        }
      } catch (err) {
        lastError = { message: err instanceof Error ? err.message : String(err) };
      }

      if (attempt === 0) {
        await new Promise((r) => setTimeout(r, 650));
      }
    }

    if (lastError) {
      const msg = String(lastError.message || 'Error de conexión');
      if (/failed to fetch|networkerror|load failed/i.test(msg)) {
        throw new Error(
          `No se pudo conectar al Supabase de Pedidos Manuales (${PM_URL}). Verifica en Render → Environment que VITE_PEDIDOS_MANUALES_URL no tenga espacios y que el proyecto Supabase esté activo (no pausado), luego usa Clear build cache & deploy.`
        );
      }
      throw new Error(`Error leyendo Pedidos Manuales: ${msg}`);
    }
    const batch = (data || []) as Record<string, unknown>[];
    allRows.push(...batch);
    if (batch.length < pageSize) break;
    from += pageSize;
  }

  // Traer TODOS los pedidos en PENDIENTE_FACTURACION sin límite de fecha (rezagados de días anteriores)
  if (params.includeAllPendingFacturacion && createdAtFloorIso) {
    let pFrom = 0;
    while (pFrom < 2000) {
      const res = await client
        .from('orders')
        .select(REPORT_COLUMNS)
        .eq('status', 'PENDIENTE_FACTURACION')
        .order('created_at', { ascending: false })
        .range(pFrom, pFrom + pageSize - 1);
      if (res.error) throw new Error(`Error leyendo pendientes por facturar: ${res.error.message}`);
      const pBatch = (res.data || []) as Record<string, unknown>[];
      allRows.push(...pBatch);
      if (pBatch.length < pageSize) break;
      pFrom += pageSize;
    }
  }

  const results: AuditBillingOrder[] = [];
  const seenNro = new Set<string>();

  for (const row of allRows) {
    if (!row || !row.id || isTestOrGhostRow(row)) continue;
    const rawOrd =
      row.raw_order && typeof row.raw_order === 'object'
        ? (row.raw_order as Record<string, unknown>)
        : {};

    const fecha = normalizeDateIso(row.fecha || rawOrd.fecha, row.created_at);
    const rowStatusPre = String(row.status || '').trim().toUpperCase();
    const keepAllDatesPending =
      Boolean(params.includeAllPendingFacturacion) &&
      rowStatusPre === 'PENDIENTE_FACTURACION';
    if (!keepAllDatesPending) {
      if (params.dateFrom && (!fecha || fecha < params.dateFrom)) continue;
      if (params.dateTo && (!fecha || fecha > params.dateTo)) continue;
    }

    const nroPedido =
      String(row.numero_pedido || rawOrd.numero_pedido || '').trim() ||
      `PM-${String(row.id).slice(0, 8)}`;
    if (seenNro.has(nroPedido)) continue;
    seenNro.add(nroPedido);

    const statusRaw = String(row.status || 'COMPLETADO').trim().toUpperCase();
    const sucursal = String(row.sucursal || rawOrd.sucursal || 'MARACAIBO').trim();
    const cliente = String(
      (row.cliente && String(row.cliente).trim().toUpperCase() !== 'ALKOSTO'
        ? row.cliente
        : rawOrd.sucursal_cliente || row.cliente || rawOrd.cliente) || 'SIN CLIENTE'
    ).trim();
    const codCliente = String(row.id_cliente || rawOrd.id_cliente || '').trim();
    const vendedor =
      String(
        rawOrd.vendedores || rawOrd.vendedor || row.ruta || rawOrd.ruta || 'SIN VENDEDOR'
      )
        .replace(/\bavd\.\s*maracaibo\b/gi, '')
        .trim() || 'SIN VENDEDOR';
    const observaciones = String(
      row.observaciones || rawOrd.observacion_formateada || rawOrd.observaciones || ''
    ).trim();

    const rawArticulos =
      Array.isArray(row.articulos) && row.articulos.length > 0
        ? row.articulos
        : Array.isArray(rawOrd.articulos)
        ? rawOrd.articulos
        : [];

    const items: ParsedOrderItem[] = [];
    let totalCajas = 0;
    let totalKg = 0;

    for (const rawItem of rawArticulos) {
      if (!rawItem || typeof rawItem !== 'object') continue;
      const it = rawItem as Record<string, unknown>;
      const desc = String(
        it.descripcion || it.producto || it.nombre || it.articulo || ''
      )
        .trim()
        .toUpperCase();
      const qty = Number(
        it.cantidad_solicitada ?? it.cantidadCajas ?? it.cantidad ?? it.cajas ?? 0
      );
      if (!desc && qty <= 0) continue;

      const rawCode = String(it.codigo ?? it.sku ?? '').trim();
      const codigo = /^\d{1,5}$/.test(rawCode) ? rawCode.padStart(6, '0') : rawCode || 'SKU';
      const unitNorm = String(it.unidad_medida ?? it.unidad ?? 'BULTO')
        .trim()
        .toUpperCase()
        .replace(/\./g, '');
      const precio = Number(it.precio_unitario ?? 0);
      const isSoldByKg = /\bPOR\s*KG\b|\bX\s*KG\b|\bXKG\b/.test(desc);
      const spec = KNOWN_SKU_SPECS[codigo] || parsePackFromDescription(desc);

      let cajas = 0;
      let unidades = 0;
      let kilos = 0;

      if (Number(it.kilos) > 0) {
        cajas = roundTo(Number(it.cajas || qty), 2);
        unidades = roundTo(Number(it.unidades || 0), 2);
        kilos = roundTo(Number(it.kilos), 2);
      } else if (
        unitNorm === 'KG' ||
        unitNorm === 'KGS' ||
        unitNorm === 'KILO' ||
        unitNorm === 'KILOS'
      ) {
        cajas = roundTo(qty, 2);
        unidades = roundTo(qty, 2);
        kilos = roundTo(qty, 2);
      } else if (
        unitNorm === 'PIEZA' ||
        unitNorm === 'PIEZAS' ||
        unitNorm === 'PZA' ||
        unitNorm === 'UNIDAD' ||
        unitNorm === 'UNIDADES' ||
        unitNorm === 'UND' ||
        unitNorm === 'BARRA'
      ) {
        cajas = 0;
        unidades = roundTo(qty, 2);
        if (isSoldByKg && precio > 0 && precio <= 15) {
          kilos = roundTo(qty, 2);
        } else if (spec.kgPerPiece && spec.kgPerPiece > 0) {
          kilos = roundTo(qty * spec.kgPerPiece, 2);
        } else if (spec.unitsPerBox > 0 && spec.kgPerBox > 0) {
          kilos = roundTo(qty * (spec.kgPerBox / spec.unitsPerBox), 2);
        } else if (isSoldByKg) {
          kilos = roundTo(qty, 2);
        } else {
          kilos = roundTo(qty * 1.5, 2);
        }
      } else {
        cajas = roundTo(qty, 2);
        unidades = roundTo(qty * (spec.unitsPerBox || 1), 2);
        if (spec.kgPerBox > 0) {
          kilos = roundTo(qty * spec.kgPerBox, 2);
        } else if (isSoldByKg) {
          kilos = roundTo(qty, 2);
        } else {
          // Conservative fallback (10 kg/box) if SKU has no weight in description
          kilos = roundTo(qty * 10, 2);
        }
      }

      const cold = isColdProduct(desc, params.catalog.coldKeywords);
      const cantDesp = Number(it.cantidad_despachada ?? 0);
      const rawSubTotal = Number(it.sub_total ?? it.subtotal ?? it.total ?? 0);
      const itemTotal = precio > 0 ? roundTo(precio * qty, 2) : roundTo(rawSubTotal, 2);
      const precioUnitario =
        precio > 0
          ? roundTo(precio, 4)
          : qty > 0 && itemTotal > 0
            ? roundTo(itemTotal / qty, 4)
            : 0;
      items.push({
        codigo,
        descripcion: desc || `SKU ${codigo}`,
        categoria: classifyProductCategory(desc, params.catalog.categories),
        perfilTermico: cold ? 'FRIO' : 'SECO',
        unidadMedida: unitNorm,
        cantidadSolicitada: +Number(qty || 0).toFixed(2),
        cantidadDespachada: +Number(cantDesp || 0).toFixed(2),
        precioUnitario,
        cajas: +cajas.toFixed(2),
        unidades: Math.round(unidades),
        pesoKg: +kilos.toFixed(3),
        subtotal: itemTotal,
        impuesto: 0,
        total: itemTotal,
        sinFacturarCajas: +cajas.toFixed(2),
        sinFacturarUnidades: Math.round(unidades),
      });

      totalCajas += cajas;
      totalKg += kilos;
    }

    const hasFrio = items.some((i) => i.perfilTermico === 'FRIO');
    const hasSeco = items.some((i) => i.perfilTermico === 'SECO');
    const perfilTermico: ThermalProfile =
      hasFrio && hasSeco ? 'MIXTO' : hasFrio ? 'FRIO' : 'SECO';

    const geoContext = `${row.ruta || ''} ${rawOrd.rutas || ''} ${rawOrd.zona || ''} ${
      rawOrd.direccion_despacho || ''
    } ${observaciones} ${sucursal}`;
    const cityHint = extractCityHint(geoContext, sucursal);

    const loc = resolveOrderLocation(
      cityHint,
      codCliente,
      cliente,
      `Auditoria_PM_${fecha}`,
      params.catalog
    );

    const itemsTotalSum = roundTo(
      items.reduce((acc, it) => acc + Number(it.total || 0), 0),
      2
    );
    const totalPedido = roundTo(
      Number(row.total_pedido ?? row.monto_pedido ?? rawOrd.total_pedido ?? 0),
      2
    );
    const effectiveTotalPedido = totalPedido > 0 ? totalPedido : itemsTotalSum;

    const simOrder: SimOrder = {
      nroPedido,
      archivoOrigen: `Auditoría PM (${fecha})`,
      vendedor,
      codCliente,
      cliente,
      ciudadOriginal: cityHint,
      displayCity: loc.displayCity,
      zonaCodigo: loc.zonaCodigo,
      zonaAuto: loc.zonaAuto,
      corridorOrder: loc.corridorOrder,
      cajas: Math.max(1, Math.round(totalCajas)),
      pesoKg: roundTo(totalKg, 2),
      subtotalPedido: effectiveTotalPedido,
      impuestoPedido: 0,
      totalPedido: effectiveTotalPedido,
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
      pmFecha: fecha,
      pmStatus: statusRaw,
      pmSucursal: sucursal,
      pmSupervisor: String(row.supervisor || rawOrd.supervisor || '').trim(),
      pmChofer: String(row.chofer || rawOrd.chofer || '').trim(),
      pmObservaciones: observaciones,
      pmCxcNote: String(row.cxc_note || '').trim(),
      pmFactNote: String(row.fact_note || '').trim(),
      pmCreatedAt: String(row.created_at || ''),
      items,
    };

    results.push({
      pmId: String(row.id),
      fecha,
      statusRaw,
      sucursal: sucursal.toUpperCase(),
      observaciones,
      alreadyRouted: params.dispatchedOrderNumbers.has(nroPedido),
      simOrder,
    });
  }

  return results;
}
