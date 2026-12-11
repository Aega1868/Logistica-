export type UserRole =
  | 'MASTER'
  | 'COORDINADOR_RUTAS'
  | 'SUPERVISOR_FLOTA'
  | 'CONSULTA_ALMACEN';

export type AppModuleId =
  | 'SIMULATOR'
  | 'HISTORY'
  | 'FLEET'
  | 'CLIENTS'
  | 'USERS'
  | 'AUDITORIA';

export type FleetStatus = 'DISPONIBLE' | 'EN_RUTA' | 'REPARACION' | 'DANADO';
export type DriverStatus = 'DISPONIBLE' | 'EN_RUTA' | 'PERMISO' | 'INACTIVO';
export type ThermalProfile = 'FRIO' | 'SECO' | 'MIXTO' | 'CONGELADO';
export type RouteStatus = 'CONFIRMADA' | 'EN_RUTA' | 'ENTREGADA' | 'ANULADA';
export type NovedadTipo =
  | 'CLIENTE_CERRADO'
  | 'DEVOLUCION_PARCIAL'
  | 'DEVOLUCION_TOTAL'
  | 'DIRECCION_ERRADA'
  | 'ESPERA_PROLONGADA'
  | 'FALLA_MECANICA'
  | 'TRAFICO_VIA'
  | 'OTRA';

export interface EnrRutaNovedadDb {
  id: number;
  ruta_id: number;
  pedido_id: number | null;
  cliente: string;
  chofer: string;
  tipo_novedad: NovedadTipo;
  descripcion: string;
  latitud: number | null;
  longitud: number | null;
  registrado_offline: boolean;
  foto_urls?: string[] | null;
  created_at: string;
}

export interface EnrChofer {
  id: number;
  codigo: string;
  nombre: string;
  cedula: string;
  telefono: string;
  licencia: string;
  placa_habitual: string | null;
  usuario?: string | null;
  ultimo_acceso_at?: string | null;
  estado: DriverStatus;
  disponible: boolean;
  activo: boolean;
  notas: string;
  created_at?: string;
  updated_at?: string;
}

export interface EnrUsuario {
  id: number;
  auth_user_id: string | null;
  username: string;
  nombre: string;
  email: string | null;
  rol: UserRole;
  activo: boolean;
  modulos_permitidos?: AppModuleId[] | null;
  debe_cambiar_clave?: boolean;
  clave_cambiada_at?: string | null;
  created_at?: string;
}

export interface EnrCamion {
  placa: string;
  vehiculo: string;
  carroceria: 'CAVA' | 'FURGON' | 'PANEL' | 'OTRO';
  clase: 'CAMION' | 'CAMIONETA' | 'OTRO';
  clasificacion: '5TON FRIO' | '5TON SECO' | 'GASOLINA' | 'OTRO';
  capacidad_kg: number;
  capacidad_ton: number;
  chofer: string;
  estado: FleetStatus;
  disponible: boolean;
  km_actual?: number;
  updated_at?: string;
}

export type TirePosition =
  | 'DELANTERO_IZQ'
  | 'DELANTERO_DER'
  | 'TRASERO_IZQ_EXT'
  | 'TRASERO_IZQ_INT'
  | 'TRASERO_DER_EXT'
  | 'TRASERO_DER_INT'
  | 'REPUESTO';

export type TireStatus = 'OPTIMO' | 'ATENCION' | 'CAMBIO_URGENTE' | 'REEMPLAZADO';

export type PartCategory =
  | 'ACEITE_FILTROS'
  | 'FRENOS'
  | 'TREN_DELANTERO'
  | 'BATERIA'
  | 'TRANSMISION'
  | 'MOTOR'
  | 'CAVA_REFRIGERACION'
  | 'ELECTRICO'
  | 'OTRO';

export type PartStatus = 'VIGENTE' | 'PROXIMO' | 'VENCIDO' | 'EN_TALLER';

export interface EnrFlotaGasoil {
  id: number;
  placa: string;
  ruta_id?: number | null;
  trayecto: string;
  chofer: string;
  fecha: string;
  tipo_combustible: 'GASOIL' | 'GASOLINA';
  origen?: 'CHOFER_APP' | 'SUPERVISOR';
  momento?: 'SALIDA' | 'RECARGA_RUTA' | 'REGRESO' | 'CARGA';
  litros: number;
  km_odometro: number;
  km_recorridos: number;
  rendimiento_km_l: number | null;
  costo_usd: number;
  estacion: string;
  notas: string;
  created_at?: string;
}

export interface EnrFlotaCaucho {
  id: number;
  placa: string;
  posicion: TirePosition;
  marca_medida: string;
  fecha_instalacion: string;
  km_instalacion: number;
  vida_util_km: number;
  km_actual_ref: number;
  profundidad_mm: number | null;
  vida_restante_pct?: number | null;
  patron_desgaste?: string;
  riesgo_foranea?: string;
  diagnostico_ia?: string;
  foto_thumb?: string | null;
  origen?: 'CHOFER_APP' | 'SUPERVISOR';
  inspeccionado_por?: string;
  estado: TireStatus;
  notas: string;
  updated_at?: string;
}

export interface EnrFlotaRepuesto {
  id: number;
  placa: string;
  categoria: PartCategory;
  repuesto: string;
  fecha_cambio: string;
  km_ultimo_cambio: number;
  intervalo_km: number;
  proximo_km?: number;
  proxima_fecha: string | null;
  costo_usd: number;
  proveedor_taller: string;
  estado: PartStatus;
  notas: string;
  inventario_id?: number | null;
  cantidad_instalada?: number;
  vida_util_dias?: number;
  cambio_reciente?: boolean;
  observacion_cambio_reciente?: string;
  origen?: 'CHOFER_APP' | 'SUPERVISOR';
  reportado_por?: string;
  updated_at?: string;
}

export type InventoryUnit = 'UND' | 'JUEGO' | 'KIT' | 'PAR' | 'LITRO' | 'GALON' | 'CAJA';

export type InventoryMovementType =
  | 'ENTRADA_COMPRA'
  | 'SALIDA_INSTALACION'
  | 'AJUSTE_POSITIVO'
  | 'AJUSTE_NEGATIVO'
  | 'DEVOLUCION';

export interface EnrInventarioRepuesto {
  id: number;
  codigo: string;
  nombre: string;
  categoria: PartCategory;
  marca: string;
  compatibilidad: string;
  unidad_medida: InventoryUnit;
  stock_actual: number;
  stock_minimo: number;
  vida_util_km_default: number;
  vida_util_dias_default: number;
  costo_unitario_usd: number;
  proveedor_habitual: string;
  ubicacion_almacen: string;
  notas: string;
  activo: boolean;
  created_at?: string;
  updated_at?: string;
}

export interface EnrInventarioMovimiento {
  id: number;
  inventario_id: number;
  repuesto_flota_id?: number | null;
  tipo: InventoryMovementType;
  cantidad: number;
  stock_anterior: number;
  stock_nuevo: number;
  placa?: string | null;
  fecha: string;
  km_camion: number;
  vida_util_km: number;
  vida_util_dias: number;
  costo_total_usd: number;
  referencia: string;
  responsable: string;
  notas: string;
  created_at?: string;
}

export type SosMotivo =
  | 'VARADO_MECANICO'
  | 'CAUCHO_PINCHADO'
  | 'SIN_COMBUSTIBLE'
  | 'ACCIDENTE'
  | 'SEGURIDAD'
  | 'OTRO';

export type SosStatus = 'ACTIVA' | 'EN_AUXILIO' | 'RESUELTA' | 'CANCELADA';

export interface EnrFlotaSosAlerta {
  id: number;
  chofer_id?: number | null;
  chofer_nombre: string;
  chofer_telefono: string;
  placa: string | null;
  ruta_id?: number | null;
  zona_codigo: string;
  trayecto_label: string;
  motivo: SosMotivo;
  insumos_requeridos: string;
  detalle: string;
  latitud: number;
  longitud: number;
  precision_m: number | null;
  gps_fuente: 'GPS_VIVO' | 'ULTIMA_UBICACION' | 'PARADA_REF';
  estado: SosStatus;
  auxilio_por_chofer: string;
  auxilio_por_placa: string;
  auxilio_at?: string | null;
  resuelta_por?: string;
  resuelta_at?: string | null;
  captured_at: string;
  created_at?: string;
  pendingSync?: boolean;
}

export interface EnrTrayectoEstimado {
  id: number;
  fecha: string;
  placa: string;
  vehiculo: string;
  clasificacion: string;
  tipo_combustible: 'GASOIL' | 'GASOLINA';
  origen: string;
  destino: string;
  trayecto: string;
  ida_y_vuelta: boolean;
  km_total: number;
  horas_est: number;
  dias_est: number;
  noches_est: number;
  litros_est: number;
  km_por_litro: number;
  tarifa_combustible_usd: number;
  costo_combustible_usd: number;
  costo_cauchos_usd: number;
  costo_preventivo_usd: number;
  costo_viaticos_usd: number;
  costo_peajes_usd: number;
  peajes_count: number;
  costo_imprevistos_usd: number;
  costo_total_usd: number;
  facturacion_usd: number;
  incidencia_pct: number;
  veredicto: 'FACTIBLE' | 'AJUSTADO' | 'NO_RENTABLE';
  fuente: string;
  notas: string;
  creado_por: string;
  created_at: string;
}

export interface EnrZona {
  codigo: string;
  prefijo: string;
  nombre: string;
  etiqueta_corta: string;
  es_urbana: boolean;
  frecuencia: string;
  capacidad_recomendada: string;
  min_camion_kg: number;
  max_camion_kg: number;
  max_paradas: number;
  zonas_adyacentes: string;
  notas: string;
}

export interface EnrCiudadZona {
  clave_ciudad: string;
  ciudad_mostrar: string;
  zona_codigo: string;
  zona_corta: string;
  orden_corredor: number;
  es_personalizada: boolean;
  latitud: number | null;
  longitud: number | null;
}

export interface EnrPalabraFrio {
  palabra_clave: string;
  activa: boolean;
}

export interface EnrReglaConfig {
  clave: string;
  valor: string;
  tipo: 'integer' | 'decimal' | 'boolean' | 'string';
  descripcion: string;
}

export interface EnrCategoriaProducto {
  categoria: string;
  perfil_termico_base: 'FRIO' | 'SECO' | 'CONGELADO';
  patron_regex: string;
  prioridad: number;
}

export interface EnrClienteUbicacion {
  id: number;
  rif_cedula: string;
  cod_cliente: string;
  cliente: string;
  cliente_norm: string;
  tipo_cliente: string;
  vendedor: string;
  telefono: string;
  estado_geo: string;
  municipio: string;
  zona_codigo: string | null;
  latitud: number | null;
  longitud: number | null;
  max_camion_kg: number | null;
  updated_at?: string;
}

export interface ParsedOrderItem {
  codigo: string;
  descripcion: string;
  categoria: string;
  perfilTermico: 'FRIO' | 'SECO' | 'CONGELADO';
  cajas: number;
  unidades: number;
  pesoKg: number;
  subtotal?: number;
  impuesto?: number;
  total?: number;
  sinFacturarCajas?: number;
  sinFacturarUnidades?: number;
  estimatedWeight?: boolean;
  
  unidadMedida?: string;
  cantidadSolicitada?: number;
  cantidadDespachada?: number;
  precioUnitario?: number;

}

export interface SimOrder {
  nroPedido: string;
  archivoOrigen: string;
  vendedor: string;
  vendedorCodigo?: string;
  codCliente: string;
  cliente: string;
  ciudadOriginal: string;
  displayCity: string;
  diaVisita?: string;
  estatusS4us?: string;
  zonaCodigo: string;
  zonaAuto: string;
  corridorOrder: number;
  cajas: number;
  pesoKg: number;
  subtotalPedido?: number;
  impuestoPedido?: number;
  totalPedido: number;
  perfilTermico: ThermalProfile;
  rutaAsignada: string;
  esOutlier: boolean;
  motivoOutlier: string;
  latitud: number | null;
  longitud: number | null;
  gpsSource: 'CLIENT_GPS' | 'CITY_FALLBACK' | 'NONE';
  rifCedula?: string;
  telefono?: string;
  tipoCliente?: string;
  
    pmFecha?: string;
  pmStatus?: string;
  pmSucursal?: string;
  pmSupervisor?: string;
  pmChofer?: string;
  pmObservaciones?: string;
  pmCxcNote?: string;
  pmFactNote?: string;
  pmCreatedAt?: string;
items: ParsedOrderItem[];
}

export interface StopDeliveryWindow {
  stopNum: number;
  clientKey: string;
  cliente: string;
  ciudad: string;
  etaStartMin: number;
  etaEndMin: number;
  etaStartLabel: string;
  etaEndLabel: string;
  expectedUnloadMin: number;
  legDriveMin: number;
  trafficFactor: number;
  trafficLevel: 'FLUIDO' | 'MODERADO' | 'PICO';
  source: 'HISTORICO_CLIENTE' | 'HISTORICO_ZONA' | 'PERFIL_TRAFICO';
}

export interface PredictiveRouteMeta {
  mode: 'APRENDIDO' | 'HIBRIDO' | 'CALIBRANDO';
  sampleRoutes: number;
  sampleDeliveries: number;
  confidencePct: number;
  learnedSpeedKmh: number;
  avgUnloadMinPerStop: number;
  trafficImpactMin: number;
  windowRangeLabel: string;
}

export interface SimRoute {
  id: string;
  zonaCodigo: string;
  zonaLabel: string;
  corredor: string;
  perfilTermico: ThermalProfile;
  camionPlaca: string | null;
  vehiculo: string;
  carroceria: string;
  clasificacion: string;
  choferId?: number | null;
  chofer: string;
  capacidadKg: number;
  orders: SimOrder[];
  lifoLoadSequence: SimOrder[];
  unloadSequence: SimOrder[];
  totalPedidos: number;
  totalClientes: number;
  totalCajas: number;
  pesoTotalKg: number;
  totalMonto: number;
  ocupacionPct: number;
  alertaCapacidad: 'OK' | 'BAJA' | 'SOBREPESO' | 'SIN_CAMION' | 'RETIRO';
  justificacion: string;
  esManual?: boolean;
  estimatedDistanceKm: number;
  estimatedDrivingMin: number;
  estimatedServiceMin: number;
  estimatedTotalMin: number;
  estimatedFinishLabel: string;
  workdayAlert: 'OK' | 'LARGA' | 'EXCEDIDA';
  stopWindows?: StopDeliveryWindow[];
  predictiveMeta?: PredictiveRouteMeta;
  angularSpreadDeg?: number;
}

export interface SixSigmaRouteKPIs {
  totalRoutes: number;
  avgUtilizationPct: number;
  stdDevUtilizationPct: number;
  maxAngularSpreadDeg: number;
  maxUrbanAngularSpreadDeg: number;
  totalEstimatedKm: number;
}

export interface RedistributionSuggestion {
  id: string;
  type: 'SPLIT_ROUTE' | 'REBALANCE_PAIR' | 'MERGE_ROUTES' | 'SWAP_TRUCK';
  severity: 'ALTA' | 'MEDIA' | 'OPTIMIZACION';
  title: string;
  description: string;
  sourceRouteId: string;
  targetRouteId?: string;
  recommendedTruckPlaca?: string;
  actionLabel: string;
}

export interface EnrRutaDb {
  id: number;
  codigo_registro: string;
  codigo_sim: string;
  fecha_despacho: string;
  zona_codigo: string | null;
  camion_placa: string | null;
  chofer_id?: number | null;
  chofer: string;
  coordinador: string;
  perfil_termico: ThermalProfile;
  total_pedidos: number;
  total_clientes: number;
  total_cajas: number;
  peso_total_kg: number;
  ocupacion_pct: number;
  estado: RouteStatus;
  aceptada_chofer?: boolean;
  aceptada_at?: string | null;
  km_salida?: number | null;
  litros_salida?: number | null;
  tipo_combustible?: 'GASOIL' | 'GASOLINA';
  km_regreso?: number | null;
  litros_recargados?: number | null;
  regreso_at?: string | null;
  trayecto_label?: string | null;
  notas: string;
  driver_token?: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface EnrPedidoDb {
  id: number;
  nro_pedido: string;
  archivo_origen: string;
  vendedor: string;
  cod_cliente: string;
  cliente: string;
  ciudad: string;
  zona_codigo: string | null;
  zona_auto: string;
  cajas: number;
  peso_kg: number;
  perfil_termico: ThermalProfile;
  ruta_id: number | null;
  ruta_asignada: string;
  orden_lifo: number | null;
  subtotal?: number;
  impuesto?: number;
  total_pedido: number;
  dia_visita?: string;
  estatus_s4us?: string;
  es_outlier: boolean;
  motivo_outlier: string;
  estado: string;
  fecha_carga: string;
  created_at: string;
}

export interface EnrPedidoItemDb {
  id: number;
  pedido_id: number;
  codigo_sku: string;
  descripcion: string;
  categoria: string;
  perfil_termico: 'FRIO' | 'SECO' | 'CONGELADO';
  cajas: number;
  unidades: number;
  peso_kg: number;
  subtotal?: number;
  impuesto?: number;
  total?: number;
  sin_facturar_cajas?: number | null;
  sin_facturar_unidades?: number | null;
}

export interface RoutingSettings {
  maxStopsPerTruck: number;
  mixedConsolidationThreshold: number;
  separateFrioSeco: boolean;
  consolidateAdjacentUrban: boolean;
  originAddress: string;
}

export interface LoadedBatch {
  id: string;
  fileName: string;
  mode: 'S4US_LOCAL' | 'EXCEL_LOCAL' | 'GEMINI_AI' | 'PEDIDOS_MANUALES' | 'SAMPLE';
  orderCount: number;
  totalKg: number;
  tokensUsed?: number;
  warnings: string[];
  orders: SimOrder[];
}
