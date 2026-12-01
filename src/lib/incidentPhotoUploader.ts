import { supabase } from './supabase';

export const MAX_INCIDENT_PHOTOS = 3;
export const INCIDENT_PHOTOS_BUCKET = 'enr-incidencias-fotos';
const MAX_EDGE_PX = 960;
const TARGET_MAX_BYTES = 140 * 1024; // ~140 KB soft ceiling (bucket hard ceiling = 256 KB)

export interface CompressedIncidentPhoto {
  id: string;
  previewDataUrl: string;
  mimeType: 'image/webp' | 'image/jpeg';
  ext: 'webp' | 'jpg';
  sizeKb: number;
}

function loadImageFromFile(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('No se pudo leer la fotografía seleccionada.'));
    reader.onload = () => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('El archivo no es una imagen válida.'));
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  });
}

function estimateDataUrlBytes(dataUrl: string): number {
  const comma = dataUrl.indexOf(',');
  if (comma === -1) return dataUrl.length;
  const b64Len = dataUrl.length - comma - 1;
  return Math.ceil((b64Len * 3) / 4);
}

/**
 * Compresses any mobile camera photo (Android / iOS Safari) on-device to an ultra-light
 * WebP/JPEG (~35-95 KB, max 960px edge) BEFORE uploading to cloud storage so neither
 * mobile bandwidth nor PostgreSQL gets overloaded.
 */
export async function compressIncidentPhoto(file: File): Promise<CompressedIncidentPhoto> {
  const img = await loadImageFromFile(file);
  const srcW = img.naturalWidth || img.width || 800;
  const srcH = img.naturalHeight || img.height || 600;
  const scale = Math.min(1, MAX_EDGE_PX / Math.max(srcW, srcH));
  let width = Math.max(1, Math.round(srcW * scale));
  let height = Math.max(1, Math.round(srcH * scale));

  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas no disponible para comprimir fotografía.');

  const drawAt = (w: number, h: number) => {
    canvas.width = w;
    canvas.height = h;
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
  };

  drawAt(width, height);

  // Prefer WebP if the browser canvas supports encoding WebP; fallback seamlessly to JPEG (older iOS Safari)
  let mimeType: 'image/webp' | 'image/jpeg' = 'image/webp';
  let ext: 'webp' | 'jpg' = 'webp';
  let dataUrl = canvas.toDataURL('image/webp', 0.62);
  if (!dataUrl.startsWith('data:image/webp')) {
    mimeType = 'image/jpeg';
    ext = 'jpg';
    dataUrl = canvas.toDataURL('image/jpeg', 0.62);
  }

  // Adaptive quality/dimension reduction if the shot is very detailed
  const qualitySteps = [0.52, 0.44, 0.36];
  for (const q of qualitySteps) {
    if (estimateDataUrlBytes(dataUrl) <= TARGET_MAX_BYTES) break;
    dataUrl = canvas.toDataURL(mimeType, q);
  }

  if (estimateDataUrlBytes(dataUrl) > TARGET_MAX_BYTES) {
    width = Math.max(320, Math.round(width * 0.72));
    height = Math.max(240, Math.round(height * 0.72));
    drawAt(width, height);
    dataUrl = canvas.toDataURL(mimeType, 0.48);
  }

  const sizeKb = Math.max(1, Math.round(estimateDataUrlBytes(dataUrl) / 1024));
  return {
    id: `ph-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    previewDataUrl: dataUrl,
    mimeType,
    ext,
    sizeKb,
  };
}

export function dataUrlToBlob(dataUrl: string): {
  blob: Blob;
  mimeType: 'image/webp' | 'image/jpeg';
  ext: 'webp' | 'jpg';
} {
  const [header, b64] = dataUrl.split(',');
  const isWebp = /image\/webp/i.test(header || '');
  const mimeType: 'image/webp' | 'image/jpeg' = isWebp ? 'image/webp' : 'image/jpeg';
  const ext: 'webp' | 'jpg' = isWebp ? 'webp' : 'jpg';
  const binary = atob(b64 || '');
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return { blob: new Blob([bytes], { type: mimeType }), mimeType, ext };
}

/**
 * Uploads up to 3 ultra-light compressed incident photos directly to Supabase Cloud Storage
 * (bucket `enr-incidencias-fotos`) and returns only their lightweight CDN URLs so PostgreSQL
 * never stores heavy binary image payloads.
 */
export async function uploadIncidentPhotosToCloud(
  photoDataUrlsOrHttpUrls: string[],
  routeToken: string
): Promise<{ urls: string[]; failedCount: number }> {
  const cleanInputs = photoDataUrlsOrHttpUrls.filter(Boolean).slice(0, MAX_INCIDENT_PHOTOS);
  if (cleanInputs.length === 0) return { urls: [], failedCount: 0 };

  const safePrefix =
    (routeToken || 'ruta')
      .replace(/[^a-zA-Z0-9_-]/g, '')
      .slice(0, 16) || 'ruta';
  const dateFolder = new Date().toISOString().slice(0, 10);

  const urls: string[] = [];
  let failedCount = 0;

  for (let i = 0; i < cleanInputs.length; i++) {
    const item = cleanInputs[i];
    if (/^https?:\/\//i.test(item)) {
      urls.push(item);
      continue;
    }
    try {
      const { blob, mimeType, ext } = dataUrlToBlob(item);
      const rand = Math.random().toString(36).slice(2, 8);
      const objectPath = `rutas/${dateFolder}/${safePrefix}/${Date.now()}-${i + 1}-${rand}.${ext}`;

      const { error: upErr } = await supabase.storage
        .from(INCIDENT_PHOTOS_BUCKET)
        .upload(objectPath, blob, {
          contentType: mimeType,
          cacheControl: '31536000',
          upsert: false,
        });

      if (upErr) {
        failedCount++;
        continue;
      }

      const { data: pub } = supabase.storage
        .from(INCIDENT_PHOTOS_BUCKET)
        .getPublicUrl(objectPath);
      if (pub?.publicUrl) {
        urls.push(pub.publicUrl);
      } else {
        failedCount++;
      }
    } catch {
      failedCount++;
    }
  }

  return { urls, failedCount };
}
