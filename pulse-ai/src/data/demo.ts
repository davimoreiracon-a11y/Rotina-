import {
  DEFAULT_PREFERENCES,
  type Activity,
  type ActivityType,
  type Dataset,
  type Device,
  type HeartRateMeasurement,
  type HrvMeasurement,
  type OxygenMeasurement,
  type Profile,
  type SleepSession,
  type SleepStage,
  type StepCount,
  type SyncLog,
} from '../domain/types';
import type { HealthRepository, IngestResult, IngestTokenResult, NewActivity } from './repository';

/**
 * DADOS DE DEMONSTRAÇÃO.
 * Gerados no navegador com semente fixa, nunca enviados ao banco e sempre com
 * source='demo' / method='synthetic'. Servem apenas para explorar a interface.
 */

function rng(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const gauss = (r: () => number) => Math.sqrt(-2 * Math.log(r() || 1e-9)) * Math.cos(2 * Math.PI * r());

const PLAN: Partial<Record<number, { type: ActivityType; hour: number; min: number; hr: number; rpe: number }>> = {
  1: { type: 'boxing', hour: 19, min: 60, hr: 142, rpe: 8 },
  2: { type: 'strength', hour: 7, min: 55, hr: 112, rpe: 7 },
  4: { type: 'boxing', hour: 19, min: 60, hr: 145, rpe: 8 },
  5: { type: 'strength', hour: 7, min: 50, hr: 110, rpe: 6 },
  6: { type: 'running', hour: 8, min: 40, hr: 151, rpe: 7 },
};

export function generateDemoDataset(days = 60, now = new Date()): Dataset {
  const r = rng(59);
  const d: Dataset = { heartRate: [], hrv: [], oxygen: [], sleep: [], activities: [], steps: [] };
  const base = { source: 'demo' as const, deviceId: 'demo-device' };
  const midnight = new Date(now);
  midnight.setHours(0, 0, 0, 0);
  let id = 0;
  const nid = () => `demo-${++id}`;

  for (let k = days; k >= 0; k--) {
    const day = new Date(midnight.getTime() - k * 86_400_000);
    const dow = day.getDay();
    if (k > 1 && r() < 0.05) continue; // dias sem uso da pulseira (lacunas realistas)
    const fatigue = Math.sin(k / 9) * 0.8 + gauss(r) * 0.5; // flutuação lenta
    const restHr = 55 + fatigue * 2.2;

    // Sono: deita ~23:20 ± 35 min, dura ~7h20 ± 40 min
    const onset = new Date(day.getTime() - (40 - gauss(r) * 30) * 60_000);
    const asleepTarget = 440 + gauss(r) * 38 - Math.max(0, fatigue) * 15;
    const stages: { stage: SleepStage; startAt: string; endAt: string }[] = [];
    let t = onset.getTime();
    const end = onset.getTime() + asleepTarget * 60_000;
    while (t < end) {
      const cycle: [SleepStage, number][] = [
        ['light', 25 + r() * 20],
        ['deep', t - onset.getTime() < 3 * 3_600_000 ? 20 + r() * 25 : 5 + r() * 8],
        ['light', 15 + r() * 15],
        ['rem', 10 + r() * 20 + (t - onset.getTime()) / 3_600_000 * 3],
      ];
      if (r() < 0.35) cycle.push(['awake', 2 + r() * 8]);
      for (const [stage, mins] of cycle) {
        const s = t;
        t = Math.min(end, t + mins * 60_000);
        if (t > s) stages.push({ stage, startAt: new Date(s).toISOString(), endAt: new Date(t).toISOString() });
        if (t >= end) break;
      }
    }
    if (k > 0 || now.getHours() >= 6) {
      d.sleep.push({ id: nid(), ...base, method: 'synthetic', startAt: onset.toISOString(), endAt: new Date(end).toISOString(), stages });
    }

    // FC a cada 5 min e HRV a cada 30 min (métrica do fabricante, como na H59)
    for (let i = 0; i < 288; i++) {
      const ts = day.getTime() + i * 300_000;
      if (ts > now.getTime()) break;
      if (r() < 0.06) continue;
      const asleep = ts >= onset.getTime() && ts <= end;
      const asleepNext = ts >= onset.getTime() + 86_400_000;
      const hour = i / 12;
      let bpm = asleep || asleepNext ? restHr + 2 + r() * 5 : restHr + 14 + Math.sin(((hour - 6) / 24) * Math.PI) * 8 + r() * 12;
      const plan = PLAN[dow];
      if (plan && hour >= plan.hour && hour < plan.hour + plan.min / 60) bpm = plan.hr + gauss(r) * 9;
      if (r() < 0.003) bpm = 190 + r() * 20; // pico espúrio — será marcado como inconsistente
      d.heartRate.push({ id: nid(), ...base, method: 'synthetic', measuredAt: new Date(ts).toISOString(), bpm: Math.round(bpm) });
      if (i % 6 === 0 && (asleep || r() < 0.4)) {
        const ms = 46 - fatigue * 5 + gauss(r) * 6 + (asleep ? 6 : -4);
        d.hrv.push({ id: nid(), ...base, method: 'synthetic', metric: 'vendor_unspecified', measuredAt: new Date(ts).toISOString(), ms: Math.round(Math.max(12, ms)) });
      }
      if (i % 12 === 0 && r() < 0.55) {
        const hi = Math.min(100, Math.round(97 + r() * 2.5));
        const lo = r() < 0.03 ? 86 : hi - Math.round(r() * 3);
        d.oxygen.push({ id: nid(), ...base, method: 'synthetic', measuredAt: new Date(ts).toISOString(), percent: hi, minPercent: lo, maxPercent: hi, aggregation: 'hourly_range' });
      }
    }

    // Passos em intervalos de 15 min
    for (let q = 28; q < 92; q++) {
      const ts = day.getTime() + q * 900_000;
      if (ts > now.getTime()) break;
      const steps = r() < 0.4 ? 0 : Math.round(r() * 450 + (q % 16 === 0 ? 900 : 0));
      // energia ~0,043 kcal/passo: proporção observada na H59 real (672,9 kcal / 15.508 passos)
      if (steps) d.steps.push({ id: nid(), ...base, startAt: new Date(ts).toISOString(), intervalMinutes: 15, steps, energyKcal: Math.round(steps * 4.3) / 100 });
    }

    const plan = PLAN[dow];
    if (plan && r() > 0.12) {
      const start = new Date(day.getTime() + plan.hour * 3_600_000);
      if (start.getTime() + plan.min * 60_000 < now.getTime()) {
        d.activities.push({
          id: nid(),
          ...base,
          type: plan.type,
          startAt: start.toISOString(),
          endAt: new Date(start.getTime() + plan.min * 60_000).toISOString(),
          perceivedExertion: plan.rpe,
          avgHeartRate: null,
          maxHeartRate: null,
        });
      }
    }
    if (r() < 0.3) {
      const start = new Date(day.getTime() + 18 * 3_600_000);
      if (start.getTime() + 35 * 60_000 < now.getTime())
        d.activities.push({ id: nid(), ...base, type: 'walking', startAt: start.toISOString(), endAt: new Date(start.getTime() + 35 * 60_000).toISOString(), perceivedExertion: 3 });
    }
  }
  return d;
}

export class DemoRepository implements HealthRepository {
  readonly kind = 'demo' as const;
  private data: Dataset | null = null;
  private profile: Profile = {
    id: 'demo-user',
    displayName: 'Demonstração',
    birthYear: 1994,
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
    preferences: { ...DEFAULT_PREFERENCES, bodyWeightKg: 75, sexForEstimates: 'male' },
  };

  async loadDataset(): Promise<Dataset> {
    this.data ??= generateDemoDataset();
    return this.data;
  }
  async getProfile() {
    return this.profile;
  }
  async updateProfile(patch: Partial<Profile>) {
    this.profile = { ...this.profile, ...patch };
    return this.profile;
  }
  async listDevices(): Promise<Device[]> {
    return [{ id: 'demo-device', adapter: 'demo', displayName: 'Dispositivo de demonstração', model: null, firmwareVersion: null, hardwareVersion: null, lastSeenAt: null, status: 'active' }];
  }
  async listSyncLogs(): Promise<SyncLog[]> {
    return [];
  }
  async addActivity(a: NewActivity): Promise<Activity> {
    const act: Activity = { id: `demo-new-${Date.now()}`, deviceId: null, source: 'demo', ...a };
    this.data = { ...(await this.loadDataset()), activities: [...(this.data?.activities ?? []), act] };
    return act;
  }
  async deleteActivity(id: string) {
    if (this.data) this.data = { ...this.data, activities: this.data.activities.filter((x) => x.id !== id) };
  }
  async addManualHeartRate(input: { measuredAt: string; bpm: number }) {
    const d = await this.loadDataset();
    const m: HeartRateMeasurement = { id: `demo-hr-${Date.now()}`, deviceId: null, measuredAt: input.measuredAt, bpm: input.bpm, source: 'demo', method: 'user_entry' };
    this.data = { ...d, heartRate: [...d.heartRate, m].sort((a, b) => a.measuredAt.localeCompare(b.measuredAt)) };
  }
  async addManualSleep(input: { startAt: string; endAt: string }) {
    const d = await this.loadDataset();
    const s: SleepSession = { id: `demo-sleep-${Date.now()}`, deviceId: null, startAt: input.startAt, endAt: input.endAt, source: 'demo', method: 'user_entry', stages: [] };
    this.data = { ...d, sleep: [...d.sleep, s].sort((a, b) => a.startAt.localeCompare(b.startAt)) };
  }
  async deleteManual(kind: 'heart_rate' | 'sleep', id: string) {
    if (!this.data) return;
    this.data = kind === 'heart_rate' ? { ...this.data, heartRate: this.data.heartRate.filter((x) => x.id !== id) } : { ...this.data, sleep: this.data.sleep.filter((x) => x.id !== id) };
  }
  async registerDevice(): Promise<IngestTokenResult> {
    throw new Error('Na demonstração não é possível cadastrar dispositivos.');
  }

  async ingestFromApp(): Promise<IngestResult> {
    throw new Error('Na demonstração não é possível sincronizar a pulseira.');
  }
}

export type { HeartRateMeasurement, HrvMeasurement, OxygenMeasurement, SleepSession, StepCount };
