import type { SupabaseClient } from '@supabase/supabase-js';
import {
  DEFAULT_PREFERENCES,
  type Activity,
  type Dataset,
  type Device,
  type Profile,
  type SleepSession,
  type SyncLog,
} from '../domain/types';
import type { Analysis } from '../intelligence/analyze';
import { BASELINE_ALGORITHM_VERSION } from '../intelligence/baseline';
import { RepositoryError, type HealthRepository, type IngestResult, type IngestTokenResult, type NewActivity } from './repository';

type Row = Record<string, unknown>;
const PAGE = 1000;

function toError(e: { message?: string; code?: string } | null): RepositoryError {
  const msg = e?.message ?? 'Erro desconhecido';
  if (/fetch|network|Failed to fetch/i.test(msg)) return new RepositoryError('Sem conexão com o servidor.', 'network');
  if (e?.code === 'PGRST301' || /JWT|auth/i.test(msg)) return new RepositoryError('Sessão expirada. Entre novamente.', 'auth');
  if (e?.code === '23514' || e?.code === '22P02') return new RepositoryError('Dados inválidos.', 'validation');
  if (e?.code === '23505') return new RepositoryError('Já existe um registro nesse mesmo horário.', 'validation');
  return new RepositoryError(msg, 'unknown');
}

const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));

export class SupabaseRepository implements HealthRepository {
  readonly kind = 'supabase' as const;
  constructor(
    private readonly db: SupabaseClient,
    private readonly userId: string,
  ) {}

  /** Lê todas as páginas (o PostgREST limita a 1000 linhas por resposta). */
  private async all(table: string, columns: string, timeCol: string, since: string): Promise<Row[]> {
    const out: Row[] = [];
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await this.db.from(table).select(columns).gte(timeCol, since).order(timeCol).order('id').range(from, from + PAGE - 1);
      if (error) throw toError(error);
      out.push(...((data ?? []) as unknown as Row[]));
      if (!data || data.length < PAGE) return out;
    }
  }

  async loadDataset(since: string): Promise<Dataset> {
    const [hr, hrv, ox, sleep, stages, acts, steps] = await Promise.all([
      this.all('heart_rate_measurements', 'id,device_id,measured_at,value,source,collection_method,quality', 'measured_at', since),
      this.all('hrv_measurements', 'id,device_id,measured_at,metric,value,source,collection_method,quality', 'measured_at', since),
      this.all('oxygen_measurements', 'id,device_id,measured_at,value,value_min,value_max,aggregation,source,collection_method,quality', 'measured_at', since),
      this.all('sleep_sessions', 'id,device_id,start_at,end_at,source,collection_method', 'end_at', since),
      this.all('sleep_stages', 'id,session_id,stage,start_at,end_at', 'start_at', since),
      this.all('activities', 'id,device_id,activity_type,start_at,end_at,avg_heart_rate,max_heart_rate,distance_m,perceived_exertion,notes,source', 'start_at', since),
      // '*': funciona antes e depois da migração 20261208000003 (energy_kcal, distance_m)
      this.all('step_counts', '*', 'start_at', since),
    ]);
    const stagesBySession = new Map<string, SleepSession['stages']>();
    for (const s of stages) {
      const arr = stagesBySession.get(s.session_id as string) ?? [];
      arr.push({ stage: s.stage as never, startAt: s.start_at as string, endAt: s.end_at as string });
      stagesBySession.set(s.session_id as string, arr);
    }
    return {
      heartRate: hr.map((r) => ({ id: r.id as string, deviceId: r.device_id as string | null, measuredAt: r.measured_at as string, bpm: Number(r.value), source: r.source as never, method: r.collection_method as never, quality: r.quality as never })),
      hrv: hrv.map((r) => ({ id: r.id as string, deviceId: r.device_id as string | null, measuredAt: r.measured_at as string, metric: r.metric as never, ms: Number(r.value), source: r.source as never, method: r.collection_method as never, quality: r.quality as never })),
      oxygen: ox.map((r) => ({ id: r.id as string, deviceId: r.device_id as string | null, measuredAt: r.measured_at as string, percent: Number(r.value), minPercent: num(r.value_min), maxPercent: num(r.value_max), aggregation: r.aggregation as never, source: r.source as never, method: r.collection_method as never, quality: r.quality as never })),
      sleep: sleep.map((r) => ({ id: r.id as string, deviceId: r.device_id as string | null, startAt: r.start_at as string, endAt: r.end_at as string, source: r.source as never, method: r.collection_method as never, stages: stagesBySession.get(r.id as string) ?? [] })),
      activities: acts.map((r) => this.mapActivity(r)),
      steps: steps.map((r) => ({ id: r.id as string, deviceId: r.device_id as string | null, startAt: r.start_at as string, intervalMinutes: Number(r.interval_minutes), steps: Number(r.steps), energyKcal: r.energy_kcal == null ? null : Number(r.energy_kcal), distanceM: r.distance_m == null ? null : Number(r.distance_m), source: r.source as never })),
    };
  }

  private mapActivity(r: Row): Activity {
    return {
      id: r.id as string,
      deviceId: r.device_id as string | null,
      type: r.activity_type as never,
      startAt: r.start_at as string,
      endAt: r.end_at as string,
      avgHeartRate: num(r.avg_heart_rate),
      maxHeartRate: num(r.max_heart_rate),
      distanceM: num(r.distance_m),
      perceivedExertion: num(r.perceived_exertion),
      notes: (r.notes as string | null) ?? null,
      source: r.source as never,
    };
  }

  async getProfile(): Promise<Profile> {
    const { data, error } = await this.db.from('profiles').select('id,display_name,birth_year,timezone,preferences').eq('id', this.userId).single();
    if (error) throw toError(error);
    return {
      id: data.id,
      displayName: data.display_name,
      birthYear: data.birth_year,
      timezone: data.timezone,
      preferences: { ...DEFAULT_PREFERENCES, ...(data.preferences ?? {}) },
    };
  }

  async updateProfile(p: Partial<Profile>): Promise<Profile> {
    const patch: Row = {};
    if (p.displayName !== undefined) patch.display_name = p.displayName;
    if (p.birthYear !== undefined) patch.birth_year = p.birthYear;
    if (p.timezone !== undefined) patch.timezone = p.timezone;
    if (p.preferences !== undefined) patch.preferences = p.preferences;
    const { error } = await this.db.from('profiles').update(patch).eq('id', this.userId);
    if (error) throw toError(error);
    return this.getProfile();
  }

  async listDevices(): Promise<Device[]> {
    const { data, error } = await this.db.from('devices').select('id,adapter,display_name,model,firmware_version,hardware_version,last_seen_at,status').order('created_at');
    if (error) throw toError(error);
    return (data ?? []).map((r) => ({ id: r.id, adapter: r.adapter, displayName: r.display_name, model: r.model, firmwareVersion: r.firmware_version, hardwareVersion: r.hardware_version, lastSeenAt: r.last_seen_at, status: r.status }));
  }

  async listSyncLogs(limit: number): Promise<SyncLog[]> {
    const { data, error } = await this.db
      .from('synchronization_logs')
      .select('id,device_id,started_at,finished_at,status,records_received,records_inserted,records_rejected,errors')
      .order('started_at', { ascending: false })
      .limit(limit);
    if (error) throw toError(error);
    return (data ?? []).map((r) => ({
      id: r.id,
      deviceId: r.device_id,
      startedAt: r.started_at,
      finishedAt: r.finished_at,
      status: r.status,
      recordsReceived: r.records_received,
      recordsInserted: r.records_inserted,
      recordsRejected: r.records_rejected,
      errors: ((r.errors ?? []) as { kind?: string; error?: string }[]).map((e) => ({ code: e.kind ?? 'erro', message: e.error ?? '' })),
    }));
  }

  async addActivity(a: NewActivity): Promise<Activity> {
    const { data, error } = await this.db
      .from('activities')
      .insert({ activity_type: a.type, start_at: a.startAt, end_at: a.endAt, perceived_exertion: a.perceivedExertion, avg_heart_rate: a.avgHeartRate, notes: a.notes, source: 'manual' })
      .select('id,device_id,activity_type,start_at,end_at,avg_heart_rate,max_heart_rate,distance_m,perceived_exertion,notes,source')
      .single();
    if (error) throw toError(error);
    return this.mapActivity(data as Row);
  }

  async deleteActivity(id: string) {
    const { error } = await this.db.from('activities').delete().eq('id', id);
    if (error) throw toError(error);
  }

  async addManualHeartRate(input: { measuredAt: string; bpm: number }) {
    const { error } = await this.db
      .from('heart_rate_measurements')
      .insert({ measured_at: input.measuredAt, value: input.bpm, source: 'manual', collection_method: 'user_entry' });
    if (error) throw toError(error);
  }

  async addManualSleep(input: { startAt: string; endAt: string }) {
    const { error } = await this.db
      .from('sleep_sessions')
      .insert({ start_at: input.startAt, end_at: input.endAt, stages_available: false, source: 'manual', collection_method: 'user_entry' });
    if (error) throw toError(error);
  }

  async deleteManual(kind: 'heart_rate' | 'sleep', id: string) {
    const table = kind === 'heart_rate' ? 'heart_rate_measurements' : 'sleep_sessions';
    // Só registros manuais: dados do dispositivo não são apagados por esta tela.
    const { error } = await this.db.from(table).delete().eq('id', id).eq('source', 'manual');
    if (error) throw toError(error);
  }

  async registerDevice(input: { adapter: string; displayName: string }): Promise<IngestTokenResult> {
    const { data, error } = await this.db.rpc('register_device', { p_adapter: input.adapter, p_display_name: input.displayName });
    if (error) throw toError(error);
    const row = (data as { device_id: string; token: string }[])[0]!;
    return { deviceId: row.device_id, token: row.token };
  }

  async ingestFromApp(deviceId: string, batch: Record<string, unknown>): Promise<IngestResult> {
    const { data, error } = await this.db.rpc('ingest_my_device_batch', { p_device_id: deviceId, p_batch: batch });
    if (error) {
      if (/ingest_my_device_batch/.test(error.message ?? '') && /function|schema cache/i.test(error.message ?? ''))
        throw new RepositoryError('O banco ainda não foi atualizado para sincronizar pelo iPhone (rode a atualização do Supabase).', 'unknown');
      throw toError(error);
    }
    return data as IngestResult;
  }

  async saveAnalysis(a: Analysis) {
    const r = a.recovery;
    const { error } = await this.db.from('recovery_assessments').upsert(
      {
        user_id: this.userId,
        assessed_for: a.today,
        status: r.status,
        score: r.status === 'scored' ? r.score : null,
        confidence: r.status === 'scored' ? r.confidence : null,
        components: r.status === 'scored' ? r.components.map((c) => ({ key: c.key, value: c.value, unit: c.unit, z: c.z, weight: c.weight, baseline_center: c.baseline.center, baseline_spread: c.baseline.spread, baseline_days: c.baseline.nDays })) : [],
        missing: r.status === 'insufficient_data' ? r.missing : [],
        algorithm_version: r.algorithmVersion,
      },
      { onConflict: 'user_id,assessed_for,algorithm_version' },
    );
    if (error) throw toError(error);
    const rows = Object.values(a.baselines).map((b) => ({
      user_id: this.userId,
      metric: b.metric,
      hrv_metric: b.metric === 'hrv' ? a.hrvMetric : null,
      window_from: b.from,
      window_to: b.to,
      n_days: b.nDays,
      required_days: b.requiredDays,
      status: b.status,
      center: b.center,
      spread: b.spread,
      unit: b.unit,
      algorithm_version: BASELINE_ALGORITHM_VERSION,
    }));
    const res = await this.db.from('personal_baselines').upsert(rows, { onConflict: 'user_id,metric,window_to,algorithm_version' });
    if (res.error) throw toError(res.error);
  }
}
