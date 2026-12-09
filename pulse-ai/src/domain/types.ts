/**
 * Modelo interno do Pulse AI.
 *
 * Princípios:
 *  - Dados originais (medições) e dados processados (métricas/inteligência) ficam
 *    em tipos separados. Nada aqui é calculado.
 *  - Toda medição carrega origem, método de coleta e (opcionalmente) qualidade.
 *  - "demo" é uma origem própria: dados de demonstração nunca se confundem com reais.
 */

export type ISODateTime = string; // sempre UTC, ex.: 2026-12-06T07:30:00.000Z

/** De onde o registro veio. */
export type DataSource =
  | 'device_history' // histórico baixado do dispositivo
  | 'device_realtime' // medição sob demanda feita no dispositivo
  | 'manual' // digitado pelo usuário
  | 'import' // importado de arquivo/outro serviço
  | 'demo'; // gerado para demonstração — nunca é dado real

/** Como o valor foi obtido pelo sensor/dispositivo. */
export type CollectionMethod =
  | 'ppg_periodic' // fotopletismografia em intervalos automáticos
  | 'ppg_on_demand' // fotopletismografia iniciada pelo usuário
  | 'accelerometer'
  | 'device_algorithm' // valor entregue pronto pelo firmware, algoritmo desconhecido
  | 'user_entry'
  | 'synthetic'; // demonstração

export type QualityLevel = 'good' | 'limited' | 'suspect' | 'insufficient';

export interface MeasurementBase {
  id: string;
  deviceId: string | null;
  measuredAt: ISODateTime;
  source: DataSource;
  method: CollectionMethod;
  /** Qualidade atribuída na ingestão (pode ser recalculada pela camada de métricas). */
  quality?: QualityLevel | null;
}

export interface HeartRateMeasurement extends MeasurementBase {
  bpm: number;
}

/**
 * HRV: o método é obrigatório. RMSSD, SDNN e valores "do fabricante" sem
 * método declarado NÃO são comparáveis entre si.
 */
export type HrvMetric = 'rmssd' | 'sdnn' | 'vendor_unspecified';

export interface HrvMeasurement extends MeasurementBase {
  metric: HrvMetric;
  ms: number;
}

export interface OxygenMeasurement extends MeasurementBase {
  /** Valor principal em % (para agregados horários, o máximo informado pelo dispositivo). */
  percent: number;
  /** Quando o dispositivo entrega faixa (ex.: H59 agrega mínimo–máximo por hora). */
  minPercent?: number | null;
  maxPercent?: number | null;
  aggregation: 'point' | 'hourly_range';
}

export type SleepStage = 'light' | 'deep' | 'rem' | 'awake';

export interface SleepStageSegment {
  stage: SleepStage;
  startAt: ISODateTime;
  endAt: ISODateTime;
}

export interface SleepSession {
  id: string;
  deviceId: string | null;
  startAt: ISODateTime;
  endAt: ISODateTime;
  source: DataSource;
  method: CollectionMethod;
  /** Vazio quando o dispositivo não fornece estágios. */
  stages: SleepStageSegment[];
}

export type ActivityType = 'boxing' | 'strength' | 'running' | 'walking' | 'other';

export interface Activity {
  id: string;
  deviceId: string | null;
  type: ActivityType;
  startAt: ISODateTime;
  endAt: ISODateTime;
  source: DataSource;
  avgHeartRate?: number | null;
  maxHeartRate?: number | null;
  distanceM?: number | null;
  /** Esforço percebido 1–10 (escala de Borg CR10), informado pelo usuário. */
  perceivedExertion?: number | null;
  notes?: string | null;
}

export interface StepCount {
  id: string;
  deviceId: string | null;
  /** Início do intervalo (o H59 entrega blocos de 1 h). */
  startAt: ISODateTime;
  intervalMinutes: number;
  steps: number;
  /** Energia do intervalo calculada pelo algoritmo do dispositivo (kcal); null se não informada. */
  energyKcal?: number | null;
  /** Distância do intervalo estimada pelo dispositivo (m). */
  distanceM?: number | null;
  source: DataSource;
}

export interface Device {
  id: string;
  adapter: string; // ex.: 'h59'
  displayName: string;
  model: string | null;
  firmwareVersion: string | null;
  hardwareVersion: string | null;
  lastSeenAt: ISODateTime | null;
  status: 'pending_identification' | 'active' | 'retired';
}

export interface SyncLog {
  id: string;
  deviceId: string | null;
  startedAt: ISODateTime;
  finishedAt: ISODateTime | null;
  status: 'running' | 'success' | 'partial' | 'failed';
  recordsReceived: number;
  recordsInserted: number;
  recordsRejected: number;
  errors: { code: string; message: string }[];
}

export interface Profile {
  id: string;
  displayName: string | null;
  birthYear: number | null;
  timezone: string;
  preferences: Preferences;
}

export interface Preferences {
  /** Exibir horários em 24 h. */
  clock24h: boolean;
  /** OBSOLETO: a necessidade de sono agora é calculada pelo app (intelligence/sleepNeed). Mantido por compatibilidade. */
  sleepGoalMinutes: number;
  /** Peso corporal (kg), informado pelo usuário. Usado só na estimativa de calorias. */
  bodyWeightKg: number | null;
  /** Sexo usado pela fórmula de calorias (Keytel et al., 2005, tem equações separadas). */
  sexForEstimates: 'male' | 'female' | null;
  /** Usuário do QWatch Pro (parte antes do @): login do canal de sono/SpO2 da H59 ao sincronizar pelo app. */
  bandAccount?: string | null;
}

export const DEFAULT_PREFERENCES: Preferences = { clock24h: true, sleepGoalMinutes: 480, bodyWeightKg: null, sexForEstimates: null };

/** Conjunto de dados brutos disponível para os algoritmos. */
export interface Dataset {
  heartRate: HeartRateMeasurement[];
  hrv: HrvMeasurement[];
  oxygen: OxygenMeasurement[];
  sleep: SleepSession[];
  activities: Activity[];
  steps: StepCount[];
}

export const EMPTY_DATASET: Dataset = {
  heartRate: [],
  hrv: [],
  oxygen: [],
  sleep: [],
  activities: [],
  steps: [],
};

export const ACTIVITY_LABEL: Record<ActivityType, string> = {
  boxing: 'Boxe',
  strength: 'Musculação',
  running: 'Corrida',
  walking: 'Caminhada',
  other: 'Outra',
};

export const SOURCE_LABEL: Record<DataSource, string> = {
  device_history: 'Histórico do dispositivo',
  device_realtime: 'Medição sob demanda',
  manual: 'Registro manual',
  import: 'App Saúde do iPhone',
  demo: 'Demonstração',
};

export const HRV_METRIC_LABEL: Record<HrvMetric, string> = {
  rmssd: 'RMSSD',
  sdnn: 'SDNN',
  vendor_unspecified: 'Índice do fabricante (método não declarado)',
};
