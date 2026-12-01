import type { TirePosition, TireStatus } from '../types';
import { getSavedGeminiKey } from './geminiParser';

export type TireWearPattern =
  | 'UNIFORME'
  | 'DESGASTE_CENTRAL'
  | 'DESGASTE_BORDES'
  | 'DESGASTE_UN_LADO'
  | 'GRIETAS_CORTES'
  | 'LISO_CRITICO';

export type TireHighwayRisk = 'APTO_FORANEA' | 'SOLO_URBANO' | 'NO_RODAR';

export interface TireAiAnalysisResult {
  es_caucho_valido: boolean;
  confianza_pct: number;
  vida_util_restante_pct: number;
  desgaste_estimado_pct: number;
  profundidad_estimada_mm: number;
  km_restantes_estimados: number;
  estado_recomendado: Exclude<TireStatus, 'REEMPLAZADO'>;
  patron_desgaste: TireWearPattern;
  riesgo_foranea: TireHighwayRisk;
  diagnostico_tecnico: string;
  recomendacion_accion: string;
  tokensUsed: number;
}

const TIRE_VISION_SYSTEM_PROMPT =
  'Eres un inspector técnico experto en neumáticos de camiones de carga comercial (NKR, NPR, NHR, camiones 5 Ton, cavas refrigeradas). ' +
  'Analiza visualmente la foto de la banda de rodamiento y/o flanco del caucho. ' +
  'Evalúa profundidad aparente de los surcos, proximidad a los indicadores de desgaste (TWI), grietas, cortes, deformaciones o desgaste irregular (alineación/presión). ' +
  'Si la imagen NO muestra claramente un neumático/caucho (por ejemplo está borrosa o es otro objeto), responde es_caucho_valido=false y explica qué falta. ' +
  'Sé conservador en seguridad vial: si los surcos están casi lisos (<= 3 mm) o hay grietas/lona expuesta, marca estado_recomendado="CAMBIO_URGENTE" y riesgo_foranea="NO_RODAR". ' +
  'Devuelve ÚNICAMENTE JSON válido conforme al esquema.';

const TIRE_VISION_SCHEMA = {
  type: 'OBJECT',
  properties: {
    es_caucho_valido: { type: 'BOOLEAN' },
    confianza_pct: { type: 'NUMBER' },
    vida_util_restante_pct: { type: 'NUMBER' },
    profundidad_estimada_mm: { type: 'NUMBER' },
    estado_recomendado: {
      type: 'STRING',
      enum: ['OPTIMO', 'ATENCION', 'CAMBIO_URGENTE'],
    },
    patron_desgaste: {
      type: 'STRING',
      enum: [
        'UNIFORME',
        'DESGASTE_CENTRAL',
        'DESGASTE_BORDES',
        'DESGASTE_UN_LADO',
        'GRIETAS_CORTES',
        'LISO_CRITICO',
      ],
    },
    riesgo_foranea: {
      type: 'STRING',
      enum: ['APTO_FORANEA', 'SOLO_URBANO', 'NO_RODAR'],
    },
    diagnostico_tecnico: { type: 'STRING' },
    recomendacion_accion: { type: 'STRING' },
  },
  required: [
    'es_caucho_valido',
    'confianza_pct',
    'vida_util_restante_pct',
    'profundidad_estimada_mm',
    'estado_recomendado',
    'patron_desgaste',
    'riesgo_foranea',
    'diagnostico_tecnico',
    'recomendacion_accion',
  ],
};

/**
 * Comprime la foto del caucho en el navegador (máx 1024px, JPEG 0.82) para subida rápida
 * desde celulares en patio de carga sin consumir megas ni guardar imágenes pesadas en Supabase.
 */
async function compressImageToBase64(file: File): Promise<{ base64: string; mimeType: string; previewDataUrl: string }> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const objectUrl = URL.createObjectURL(file);

    img.onload = () => {
      try {
        const maxSide = 1024;
        let { width, height } = img;
        if (width > maxSide || height > maxSide) {
          if (width >= height) {
            height = Math.round((height * maxSide) / width);
            width = maxSide;
          } else {
            width = Math.round((width * maxSide) / height);
            height = maxSide;
          }
        }
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, width);
        canvas.height = Math.max(1, height);
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('No se pudo inicializar el procesador de imagen.');
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const dataUrl = canvas.toDataURL('image/jpeg', 0.82);
        const base64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl;
        URL.revokeObjectURL(objectUrl);
        resolve({ base64, mimeType: 'image/jpeg', previewDataUrl: dataUrl });
      } catch (err) {
        URL.revokeObjectURL(objectUrl);
        reject(err);
      }
    };

    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('No se pudo leer la fotografía seleccionada. Prueba con JPG, PNG o WEBP.'));
    };

    img.src = objectUrl;
  });
}

/**
 * Crea una miniatura ultraligera (~12-25 KB, máx 320px JPEG) para mostrar en el Holograma
 * de Cauchos en Flota sin sobrecargar la base de datos ni el almacenamiento offline.
 */
export async function createCompactTireThumbnail(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const objectUrl = URL.createObjectURL(file);
    img.onload = () => {
      try {
        const maxSide = 320;
        let { width, height } = img;
        if (width > maxSide || height > maxSide) {
          if (width >= height) {
            height = Math.round((height * maxSide) / width);
            width = maxSide;
          } else {
            width = Math.round((width * maxSide) / height);
            height = maxSide;
          }
        }
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, width);
        canvas.height = Math.max(1, height);
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('Canvas no disponible.');
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const thumbUrl = canvas.toDataURL('image/jpeg', 0.68);
        URL.revokeObjectURL(objectUrl);
        resolve(thumbUrl);
      } catch (err) {
        URL.revokeObjectURL(objectUrl);
        reject(err);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('No se pudo generar miniatura de la foto.'));
    };
    img.src = objectUrl;
  });
}

export async function createTirePreviewAndAnalyze(
  file: File,
  opts: {
    placa: string;
    posicion: TirePosition;
    vidaUtilKm?: number;
    apiKeyOverride?: string;
  }
): Promise<{ result: TireAiAnalysisResult; previewDataUrl: string; compactThumbUrl: string }> {
  const apiKey = (opts.apiKeyOverride || getSavedGeminiKey()).trim();
  const compactThumbUrl = await createCompactTireThumbnail(file);
  if (!apiKey) {
    throw new Error(
      'Falta la API Key de Gemini Vision. Ingrésala aquí mismo o en el módulo Reglas para analizar fotos de cauchos.'
    );
  }

  const { base64, mimeType, previewDataUrl } = await compressImageToBase64(file);
  const vidaBaseKm = Math.max(10000, opts.vidaUtilKm || 60000);

  const model = 'gemini-2.5-flash';
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(
    apiKey
  )}`;

  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      system_instruction: { parts: [{ text: TIRE_VISION_SYSTEM_PROMPT }] },
      contents: [
        {
          role: 'user',
          parts: [
            { inline_data: { mime_type: mimeType, data: base64 } },
            {
              text: `Inspecciona este caucho de camión comercial (Unidad: ${opts.placa || 'N/A'}, Posición: ${opts.posicion.replace(
                /_/g,
                ' '
              )}, Vida útil nominal: ${vidaBaseKm.toLocaleString()} km). Estima porcentaje de vida útil restante (0-100), profundidad de banda en mm (0.5-15), patrón de desgaste, aptitud para viajes foráneos y recomendación técnica concisa en español.`,
            },
          ],
        },
      ],
      generationConfig: {
        temperature: 0.1,
        responseMimeType: 'application/json',
        responseSchema: TIRE_VISION_SCHEMA,
      },
    }),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Error Gemini Vision (${res.status}): ${errText.slice(0, 220)}`);
  }

  const data = await res.json();
  const textOut: string | undefined = data?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!textOut) {
    throw new Error('La IA no devolvió un diagnóstico legible. Intenta con una foto mejor iluminada.');
  }

  const parsed = JSON.parse(textOut) as Partial<TireAiAnalysisResult>;
  const vidaPct = Math.max(0, Math.min(100, Math.round(Number(parsed.vida_util_restante_pct ?? 50))));
  const desgastePct = 100 - vidaPct;
  const profundidadMm = Math.max(
    0.5,
    Math.min(16, +Number(parsed.profundidad_estimada_mm ?? (vidaPct / 100) * 12).toFixed(1))
  );
  const kmRestantes = Math.round((vidaPct / 100) * vidaBaseKm);

  const estado: Exclude<TireStatus, 'REEMPLAZADO'> =
    parsed.estado_recomendado === 'CAMBIO_URGENTE' ||
    parsed.estado_recomendado === 'ATENCION' ||
    parsed.estado_recomendado === 'OPTIMO'
      ? parsed.estado_recomendado
      : vidaPct <= 20 || profundidadMm <= 3.0
      ? 'CAMBIO_URGENTE'
      : vidaPct <= 45 || profundidadMm <= 5.0
      ? 'ATENCION'
      : 'OPTIMO';

  const result: TireAiAnalysisResult = {
    es_caucho_valido: parsed.es_caucho_valido !== false,
    confianza_pct: Math.max(0, Math.min(100, Math.round(Number(parsed.confianza_pct ?? 80)))),
    vida_util_restante_pct: vidaPct,
    desgaste_estimado_pct: desgastePct,
    profundidad_estimada_mm: profundidadMm,
    km_restantes_estimados: kmRestantes,
    estado_recomendado: estado,
    patron_desgaste: parsed.patron_desgaste || 'UNIFORME',
    riesgo_foranea:
      parsed.riesgo_foranea ||
      (estado === 'CAMBIO_URGENTE' ? 'NO_RODAR' : estado === 'ATENCION' ? 'SOLO_URBANO' : 'APTO_FORANEA'),
    diagnostico_tecnico:
      (parsed.diagnostico_tecnico || '').trim() ||
      'Evaluación visual completada según profundidad aparente de surcos.',
    recomendacion_accion:
      (parsed.recomendacion_accion || '').trim() ||
      (estado === 'CAMBIO_URGENTE'
        ? 'Reemplazar caucho antes de despachar la unidad.'
        : 'Mantener seguimiento periódico en próximas salidas.'),
    tokensUsed: Number(data?.usageMetadata?.totalTokenCount || 0),
  };

  return { result, previewDataUrl, compactThumbUrl };
}
