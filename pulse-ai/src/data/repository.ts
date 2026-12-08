import type { Analysis } from '../intelligence/analyze';
import type { Activity, ActivityType, Dataset, Device, Profile, SyncLog } from '../domain/types';

export interface NewActivity {
  type: ActivityType;
  startAt: string;
  endAt: string;
  perceivedExertion: number | null;
  avgHeartRate: number | null;
  notes: string | null;
}

export interface IngestResult {
  status: 'success' | 'partial' | 'failed';
  received: number;
  inserted: number;
  duplicates: number;
  rejected: number;
}

export interface IngestTokenResult {
  deviceId: string;
  /** Mostrado UMA vez. Só o hash fica no banco. */
  token: string;
}

/**
 * Contrato único de acesso a dados. As telas não sabem se os dados vêm do
 * Supabase ou da demonstração — mas a demonstração sempre marca source='demo'.
 */
export interface HealthRepository {
  readonly kind: 'supabase' | 'demo';
  loadDataset(sinceIso: string): Promise<Dataset>;
  getProfile(): Promise<Profile>;
  updateProfile(patch: Partial<Pick<Profile, 'displayName' | 'birthYear' | 'timezone' | 'preferences'>>): Promise<Profile>;
  listDevices(): Promise<Device[]>;
  listSyncLogs(limit: number): Promise<SyncLog[]>;
  addActivity(a: NewActivity): Promise<Activity>;
  deleteActivity(id: string): Promise<void>;
  /** Registro manual (origem 'manual', método 'user_entry'): nunca se passa por medição do dispositivo. */
  addManualHeartRate(input: { measuredAt: string; bpm: number }): Promise<void>;
  addManualSleep(input: { startAt: string; endAt: string }): Promise<void>;
  deleteManual(kind: 'heart_rate' | 'sleep', id: string): Promise<void>;
  registerDevice(input: { adapter: string; displayName: string }): Promise<IngestTokenResult>;
  /** Envia um lote lido pelo próprio app (Web Bluetooth) para um dispositivo do usuário. */
  ingestFromApp(deviceId: string, batch: Record<string, unknown>): Promise<IngestResult>;
  /** Persiste resultados processados (rastreabilidade). Opcional: a demonstração não grava nada. */
  saveAnalysis?(a: Analysis): Promise<void>;
}

export class RepositoryError extends Error {
  constructor(
    message: string,
    readonly code: 'network' | 'auth' | 'validation' | 'unknown',
  ) {
    super(message);
  }
}
