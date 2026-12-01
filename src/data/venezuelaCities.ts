export type VenezuelaRegion = 'OCCIDENTE' | 'CENTRO' | 'CAPITAL';

export interface VenezuelaCityOption {
  code: string; // Airline-style 3-letter code (MAR, VLN, CCS, BRM...)
  name: string;
  state: string;
  region: VenezuelaRegion;
  lat: number;
  lng: number;
}

export const REGION_LABELS: Record<VenezuelaRegion, string> = {
  OCCIDENTE: 'Occidente (Zulia · Falcón · Lara · Trujillo · Andes)',
  CENTRO: 'Centro (Carabobo · Aragua · Cojedes · Guárico)',
  CAPITAL: 'Capital (Distrito Capital · Miranda · La Guaira)',
};

export const VENEZUELA_CITIES: VenezuelaCityOption[] = [
  // ================= OCCIDENTE =================
  { code: 'MAR', name: 'Maracaibo', state: 'Zulia', region: 'OCCIDENTE', lat: 10.6427, lng: -71.6125 },
  { code: 'SFR', name: 'San Francisco', state: 'Zulia', region: 'OCCIDENTE', lat: 10.5625, lng: -71.6406 },
  { code: 'LCA', name: 'La Cañada de Urdaneta', state: 'Zulia', region: 'OCCIDENTE', lat: 10.5175, lng: -71.6458 },
  { code: 'CAB', name: 'Cabimas', state: 'Zulia', region: 'OCCIDENTE', lat: 10.3997, lng: -71.4494 },
  { code: 'OJE', name: 'Ciudad Ojeda', state: 'Zulia', region: 'OCCIDENTE', lat: 10.2008, lng: -71.3089 },
  { code: 'BAC', name: 'Lagunillas / Bachaquero', state: 'Zulia', region: 'OCCIDENTE', lat: 9.9611, lng: -71.1394 },
  { code: 'MCG', name: 'Machiques / La Villa', state: 'Zulia', region: 'OCCIDENTE', lat: 10.0644, lng: -72.5449 },
  { code: 'STB', name: 'Santa Bárbara del Zulia', state: 'Zulia', region: 'OCCIDENTE', lat: 9.0008, lng: -71.9122 },
  { code: 'VIG', name: 'Caja Seca / El Vigía', state: 'Zulia / Mérida', region: 'OCCIDENTE', lat: 8.6167, lng: -71.6536 },
  { code: 'DAB', name: 'Dabajuro', state: 'Falcón', region: 'OCCIDENTE', lat: 11.0233, lng: -70.6775 },
  { code: 'CZE', name: 'Coro', state: 'Falcón', region: 'OCCIDENTE', lat: 11.4045, lng: -69.6734 },
  { code: 'LSP', name: 'Punto Fijo', state: 'Falcón', region: 'OCCIDENTE', lat: 11.6956, lng: -70.1996 },
  { code: 'VLV', name: 'Valera', state: 'Trujillo', region: 'OCCIDENTE', lat: 9.3178, lng: -70.6036 },
  { code: 'TRU', name: 'Trujillo', state: 'Trujillo', region: 'OCCIDENTE', lat: 9.3667, lng: -70.4331 },
  { code: 'BRM', name: 'Barquisimeto', state: 'Lara', region: 'OCCIDENTE', lat: 10.0678, lng: -69.3474 },
  { code: 'CAR', name: 'Carora', state: 'Lara', region: 'OCCIDENTE', lat: 10.1755, lng: -70.0827 },
  { code: 'AGV', name: 'Acarigua / Araure', state: 'Portuguesa', region: 'OCCIDENTE', lat: 9.5545, lng: -69.1956 },
  { code: 'GUQ', name: 'Guanare', state: 'Portuguesa', region: 'OCCIDENTE', lat: 9.0418, lng: -69.7421 },
  { code: 'SNF', name: 'San Felipe', state: 'Yaracuy', region: 'OCCIDENTE', lat: 10.3399, lng: -68.7425 },
  { code: 'BNS', name: 'Barinas', state: 'Barinas', region: 'OCCIDENTE', lat: 8.6226, lng: -70.2075 },
  { code: 'MRD', name: 'Mérida', state: 'Mérida', region: 'OCCIDENTE', lat: 8.5897, lng: -71.1561 },
  { code: 'SCI', name: 'San Cristóbal', state: 'Táchira', region: 'OCCIDENTE', lat: 7.7669, lng: -72.2250 },

  // ================= CENTRO =================
  { code: 'VLN', name: 'Valencia', state: 'Carabobo', region: 'CENTRO', lat: 10.1620, lng: -68.0077 },
  { code: 'PBL', name: 'Puerto Cabello', state: 'Carabobo', region: 'CENTRO', lat: 10.4731, lng: -68.0125 },
  { code: 'GUA', name: 'Guacara / Los Guayos', state: 'Carabobo', region: 'CENTRO', lat: 10.2261, lng: -67.8769 },
  { code: 'MYC', name: 'Maracay', state: 'Aragua', region: 'CENTRO', lat: 10.2469, lng: -67.5958 },
  { code: 'CAG', name: 'Cagua / Turmero', state: 'Aragua', region: 'CENTRO', lat: 10.1863, lng: -67.4594 },
  { code: 'LVC', name: 'La Victoria', state: 'Aragua', region: 'CENTRO', lat: 10.2278, lng: -67.3336 },
  { code: 'SJM', name: 'San Juan de los Morros', state: 'Guárico', region: 'CENTRO', lat: 9.9115, lng: -67.3538 },
  { code: 'CLZ', name: 'Calabozo', state: 'Guárico', region: 'CENTRO', lat: 8.9242, lng: -67.4293 },
  { code: 'VDP', name: 'Valle de la Pascua', state: 'Guárico', region: 'CENTRO', lat: 9.2155, lng: -66.0073 },
  { code: 'SCA', name: 'San Carlos', state: 'Cojedes', region: 'CENTRO', lat: 9.6612, lng: -68.5827 },
  { code: 'TNQ', name: 'Tinaquillo', state: 'Cojedes', region: 'CENTRO', lat: 9.9186, lng: -68.3047 },

  // ================= CAPITAL =================
  { code: 'CCS', name: 'Caracas', state: 'Distrito Capital', region: 'CAPITAL', lat: 10.4806, lng: -66.9036 },
  { code: 'GUR', name: 'Guarenas / Guatire', state: 'Miranda', region: 'CAPITAL', lat: 10.4703, lng: -66.6067 },
  { code: 'LTQ', name: 'Los Teques', state: 'Miranda', region: 'CAPITAL', lat: 10.3445, lng: -67.0433 },
  { code: 'CHV', name: 'Charallave / Valles del Tuy', state: 'Miranda', region: 'CAPITAL', lat: 10.2425, lng: -66.8572 },
  { code: 'LGR', name: 'La Guaira / Maiquetía', state: 'La Guaira', region: 'CAPITAL', lat: 10.5990, lng: -66.9331 },
  { code: 'HIG', name: 'Higuerote', state: 'Miranda', region: 'CAPITAL', lat: 10.4825, lng: -66.1011 },
];

// Known Venezuelan highway one-way road distances (km) for maximum accuracy on key Codizulca corridors
const KNOWN_ONE_WAY_KM: Record<string, number> = {
  'MAR__VLN': 540,
  'MAR__MYC': 590,
  'MAR__CCS': 690,
  'MAR__BRM': 330,
  'MAR__CZE': 250,
  'MAR__LSP': 345,
  'MAR__VLV': 230,
  'MAR__CAB': 62,
  'MAR__OJE': 92,
  'MAR__MCG': 125,
  'MAR__STB': 215,
  'MAR__VIG': 260,
  'MAR__MRD': 345,
  'MAR__SCI': 430,
  'MAR__AGV': 415,
  'MAR__BNS': 450,
  'MAR__PBL': 515,
  'VLN__CCS': 165,
  'VLN__MYC': 52,
  'VLN__BRM': 210,
  'VLN__PBL': 55,
  'MYC__CCS': 118,
  'BRM__CCS': 365,
};

function normCityName(s: string): string {
  return String(s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .trim();
}

export function findCityByName(name: string): VenezuelaCityOption | null {
  const n = normCityName(name);
  if (!n) return null;
  return (
    VENEZUELA_CITIES.find(
      (c) => normCityName(c.name) === n || c.code === n || normCityName(c.name).includes(n)
    ) || null
  );
}

function haversineDistanceKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function estimateCityPairRoadKm(
  originName: string,
  destName: string,
  roundTrip = true
): number {
  const orig = findCityByName(originName);
  const dest = findCityByName(destName);
  if (!orig || !dest) return roundTrip ? 240 : 120;
  if (orig.code === dest.code) return roundTrip ? 52 : 26; // Local urban loop

  const pairA = `${orig.code}__${dest.code}`;
  const pairB = `${dest.code}__${orig.code}`;
  const known = KNOWN_ONE_WAY_KM[pairA] ?? KNOWN_ONE_WAY_KM[pairB];
  const oneWay = known ?? Math.max(25, Math.round(haversineDistanceKm(orig.lat, orig.lng, dest.lat, dest.lng) * 1.32));
  return roundTrip ? oneWay * 2 : oneWay;
}

export function formatCorridorLabel(
  origin: string,
  destination: string,
  roundTrip: boolean
): string {
  const o = origin.trim();
  const d = destination.trim();
  if (!o && !d) return '';
  if (!d) return o;
  if (!o) return d;
  return roundTrip ? `${o} ↔ ${d} (Ida y Vuelta)` : `${o} → ${d} (Solo Ida)`;
}

export function parseCorridorLabel(label: string): {
  origin: string;
  destination: string;
  roundTrip: boolean;
  isStructured: boolean;
} {
  const raw = String(label || '').trim();
  if (!raw) {
    return { origin: 'Maracaibo', destination: '', roundTrip: true, isStructured: true };
  }
  const isOneWay = /\(solo ida\)/i.test(raw) || (raw.includes('→') && !raw.includes('↔'));
  const clean = raw
    .replace(/\(ida y vuelta\)/i, '')
    .replace(/\(solo ida\)/i, '')
    .trim();
  const sep = clean.includes('↔') ? '↔' : clean.includes('→') ? '→' : null;
  if (sep) {
    const [o, d] = clean.split(sep).map((x) => x.trim());
    return { origin: o || 'Maracaibo', destination: d || '', roundTrip: !isOneWay, isStructured: true };
  }
  return { origin: 'Maracaibo', destination: clean, roundTrip: true, isStructured: false };
}
