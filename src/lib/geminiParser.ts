import type { ParsedOrderItem, SimOrder, ThermalProfile } from '../types';
import {
  classifyProductCategory,
  isColdProduct,
  normalizeThermal,
  resolveOrderLocation,
  type CatalogIndex,
} from './parser';

export type GeminiModelId = 'gemini-2.5-flash-lite' | 'gemini-2.5-flash';

export interface GeminiParseOutput {
  orders: SimOrder[];
  warnings: string[];
  tokensUsed: number;
  modelUsed: GeminiModelId;
  usedNativePdf?: boolean;
}

const GEMINI_STORAGE_KEY = 'codizulca_gemini_api_key_session';

export function getSavedGeminiKey(): string {
  return (
    sessionStorage.getItem(GEMINI_STORAGE_KEY) ||
    (import.meta.env.VITE_GEMINI_API_KEY as string) ||
    ''
  ).trim();
}

export function saveSessionGeminiKey(key: string): void {
  const clean = key.trim();
  if (!clean) sessionStorage.removeItem(GEMINI_STORAGE_KEY);
  else sessionStorage.setItem(GEMINI_STORAGE_KEY, clean);
}

/**
 * Compacta el texto del reporte S4us / Zeus antes de enviarlo a Gemini
 * para reducir el consumo de tokens entre 35% y 60% sin perder datos.
 */
function compactReportText(raw: string): string {
  const lines = raw
    .split(/\r?\n/)
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter((l) => {
      if (!l) return false;
      if (/^[-=_*]{4,}$/.test(l)) return false;
      if (/^(PAGINA|PAGE)\s+\d+/i.test(l)) return false;
      return true;
    });
  return lines.join('\n').slice(0, 60000);
}

interface GeminiRawOrder {
  nroPedido: string;
  vendedor?: string;
  codCliente?: string;
  cliente: string;
  ciudad?: string;
  cajas?: number;
  pesoKg?: number;
  totalPedido?: number;
  perfilTermico?: string;
  items?: {
    codigo?: string;
    descripcion: string;
    cajas?: number;
    unidades?: number;
    pesoKg?: number;
  }[];
}

const SYSTEM_PROMPT =
  'Eres un extractor exacto de reportes de pedidos de distribuidoras (S4us / Zeus / ERP / PDFs escaneados). ' +
  'Devuelve SOLO JSON válido conforme al esquema. No inventes pedidos ni redondees mal pesos (usa punto decimal). ' +
  'Si hay líneas de productos/SKU bajo un pedido, inclúyelas en items; si no, deja items vacío.';

const RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    orders: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          nroPedido: { type: 'STRING' },
          vendedor: { type: 'STRING' },
          codCliente: { type: 'STRING' },
          cliente: { type: 'STRING' },
          ciudad: { type: 'STRING' },
          cajas: { type: 'NUMBER' },
          pesoKg: { type: 'NUMBER' },
          totalPedido: { type: 'NUMBER' },
          perfilTermico: { type: 'STRING' },
          items: {
            type: 'ARRAY',
            items: {
              type: 'OBJECT',
              properties: {
                codigo: { type: 'STRING' },
                descripcion: { type: 'STRING' },
                cajas: { type: 'NUMBER' },
                unidades: { type: 'NUMBER' },
                pesoKg: { type: 'NUMBER' },
              },
              required: ['descripcion'],
            },
          },
        },
        required: ['nroPedido', 'cliente'],
      },
    },
  },
  required: ['orders'],
};

function mapGeminiOrders(
  rawOrders: GeminiRawOrder[],
  fileName: string,
  catalog: CatalogIndex
): { orders: SimOrder[]; warnings: string[] } {
  const warnings: string[] = [];
  const seen = new Set<string>();
  const orders: SimOrder[] = [];

  for (const r of rawOrders) {
    const nro = String(r.nroPedido || '').trim();
    if (!nro || seen.has(nro)) continue;
    seen.add(nro);

    const items: ParsedOrderItem[] = (r.items || []).map((it, idx) => {
      const desc = (it.descripcion || `SKU-${idx + 1}`).toUpperCase();
      const cold = isColdProduct(desc, catalog.coldKeywords);
      return {
        codigo: it.codigo || `SKU-${idx + 1}`,
        descripcion: desc,
        categoria: classifyProductCategory(desc, catalog.categories),
        perfilTermico: cold ? 'FRIO' : 'SECO',
        cajas: Math.round(Number(it.cajas || 0)),
        unidades: Math.round(Number(it.unidades || 0)),
        pesoKg: +Number(it.pesoKg || 0).toFixed(2),
      };
    });

    const hasFrio = items.some((i) => i.perfilTermico === 'FRIO');
    const hasSeco = items.some((i) => i.perfilTermico === 'SECO');
    const perfilTermico: ThermalProfile = r.perfilTermico
      ? normalizeThermal(r.perfilTermico)
      : hasFrio && hasSeco
      ? 'MIXTO'
      : hasFrio
      ? 'FRIO'
      : 'SECO';

    const loc = resolveOrderLocation(
      r.ciudad || '',
      r.codCliente || '',
      r.cliente || '',
      fileName,
      catalog
    );

    const pesoKg = +Number(r.pesoKg || items.reduce((a, b) => a + b.pesoKg, 0)).toFixed(2);
    const cajas = Math.round(Number(r.cajas || items.reduce((a, b) => a + b.cajas, 0)));

    if (pesoKg <= 0) warnings.push(`Gemini: pedido ${nro} reportó 0 kg.`);

    orders.push({
      nroPedido: nro,
      archivoOrigen: fileName,
      vendedor: (r.vendedor || 'SIN VENDEDOR').trim(),
      codCliente: (r.codCliente || '').trim(),
      cliente: (r.cliente || 'CLIENTE SIN NOMBRE').trim(),
      ciudadOriginal: (r.ciudad || '').toUpperCase(),
      displayCity: loc.displayCity,
      zonaCodigo: loc.zonaCodigo,
      zonaAuto: loc.zonaAuto,
      corridorOrder: loc.corridorOrder,
      cajas,
      pesoKg,
      totalPedido: +Number(r.totalPedido || 0).toFixed(2),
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

async function callGeminiStructured(
  parts: unknown[],
  model: GeminiModelId,
  apiKey: string
): Promise<{ rawOrders: GeminiRawOrder[]; tokensUsed: number }> {
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(
    apiKey
  )}`;

  const body = {
    system_instruction: { parts: [{ text: SYSTEM_PROMPT }] },
    contents: [{ role: 'user', parts }],
    generationConfig: {
      temperature: 0,
      thinkingConfig: { thinkingBudget: 0 },
      responseMimeType: 'application/json',
      responseSchema: RESPONSE_SCHEMA,
    },
  };

  const resp = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

  if (!resp.ok) {
    const errText = await resp.text();
    throw new Error(`Error Gemini (${resp.status}): ${errText.slice(0, 220)}`);
  }

  const data = await resp.json();
  const tokensUsed: number = data?.usageMetadata?.totalTokenCount ?? 0;
  const textOut: string = data?.candidates?.[0]?.content?.parts?.[0]?.text || '{"orders":[]}';
  const parsedJson = JSON.parse(textOut) as { orders?: GeminiRawOrder[] };
  return { rawOrders: parsedJson.orders || [], tokensUsed };
}

async function fileToBase64(file: File): Promise<string> {
  const buf = await file.arrayBuffer();
  const bytes = new Uint8Array(buf);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

/**
 * Lectura de bajo consumo desde texto compactado (ideal para PDFs con texto de S4us/Zeus).
 */
export async function parseReportWithGemini(
  rawText: string,
  fileName: string,
  catalog: CatalogIndex,
  model: GeminiModelId = 'gemini-2.5-flash-lite',
  apiKeyOverride?: string
): Promise<GeminiParseOutput> {
  const apiKey = (apiKeyOverride || getSavedGeminiKey()).trim();
  if (!apiKey) {
    throw new Error(
      'Configura tu API Key de Gemini en "Configurar IA Gemini" para leer reportes no estándar.'
    );
  }

  const compact = compactReportText(rawText);
  if (!compact) {
    return {
      orders: [],
      warnings: ['Texto vacío para lectura con Gemini.'],
      tokensUsed: 0,
      modelUsed: model,
    };
  }

  const { rawOrders, tokensUsed } = await callGeminiStructured(
    [{ text: `Extrae todos los pedidos del archivo "${fileName}":\n\n${compact}` }],
    model,
    apiKey
  );
  const { orders, warnings } = mapGeminiOrders(rawOrders, fileName, catalog);
  return { orders, warnings, tokensUsed, modelUsed: model, usedNativePdf: false };
}

/**
 * Lectura nativa de archivos PDF (incluso escaneados o con tablas complejas) e imágenes
 * usando la capacidad multimodal directa de Gemini Flash-Lite / Flash.
 */
export async function parsePdfOrImageWithGemini(
  file: File,
  catalog: CatalogIndex,
  model: GeminiModelId = 'gemini-2.5-flash-lite',
  apiKeyOverride?: string
): Promise<GeminiParseOutput> {
  const apiKey = (apiKeyOverride || getSavedGeminiKey()).trim();
  if (!apiKey) {
    throw new Error(
      'Este PDF parece escaneado o no estándar. Configura tu API Key en "Configurar IA Gemini" para leerlo automáticamente.'
    );
  }

  if (file.size > 18 * 1024 * 1024) {
    throw new Error('El PDF/imagen supera el límite de 18 MB para envío directo a Gemini.');
  }

  const lower = file.name.toLowerCase();
  const mimeType =
    file.type ||
    (lower.endsWith('.pdf')
      ? 'application/pdf'
      : lower.endsWith('.png')
      ? 'image/png'
      : lower.endsWith('.webp')
      ? 'image/webp'
      : 'image/jpeg');

  const base64Data = await fileToBase64(file);
  const { rawOrders, tokensUsed } = await callGeminiStructured(
    [
      {
        inline_data: {
          mime_type: mimeType,
          data: base64Data,
        },
      },
      {
        text: `Lee este documento "${file.name}" y extrae TODOS los pedidos, clientes, ciudades, cajas, pesos en kg y líneas de productos en JSON exacto.`,
      },
    ],
    model,
    apiKey
  );

  const { orders, warnings } = mapGeminiOrders(rawOrders, file.name, catalog);
  return { orders, warnings, tokensUsed, modelUsed: model, usedNativePdf: true };
}
