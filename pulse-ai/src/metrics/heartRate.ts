import type { HeartRateMeasurement, SleepSession } from '../domain/types';
import { assessQuality, type QualityAssessment } from './quality';
import { mean, quantile, round } from './stats';
import { dayKey, groupByDay, type DayKey } from './time';

export const HR_PLAUSIBLE = { min: 30, max: 220 } as const;
/** Intervalo nominal de coleta automática (H59: 5 min). Usado para estimar cobertura. */
export const HR_EXPECTED_PER_DAY = 288;

export type HrFlag = 'out_of_range' | 'spike' | 'stuck_sensor';

export interface FlaggedReading {
  id: string;
  flag: HrFlag;
}

/**
 * Identifica leituras inconsistentes:
 *  - fora da faixa fisiológica plausível;
 *  - pico isolado: difere > 35 bpm dos DOIS vizinhos, ambos a ≤ 10 min;
 *  - sensor travado: ≥ 24 leituras seguidas idênticas (≥ 2 h a cada 5 min).
 */
export function flagHeartRate(samples: readonly HeartRateMeasurement[]): FlaggedReading[] {
  const s = [...samples].sort((a, b) => a.measuredAt.localeCompare(b.measuredAt));
  const flags = new Map<string, HrFlag>();
  s.forEach((m, i) => {
    if (m.bpm < HR_PLAUSIBLE.min || m.bpm > HR_PLAUSIBLE.max) {
      flags.set(m.id, 'out_of_range');
      return;
    }
    const prev = s[i - 1];
    const next = s[i + 1];
    if (prev && next) {
      const t = Date.parse(m.measuredAt);
      const close = t - Date.parse(prev.measuredAt) <= 600_000 && Date.parse(next.measuredAt) - t <= 600_000;
      if (close && Math.abs(m.bpm - prev.bpm) > 35 && Math.abs(m.bpm - next.bpm) > 35) flags.set(m.id, 'spike');
    }
  });
  let runStart = 0;
  for (let i = 1; i <= s.length; i++) {
    if (i < s.length && s[i]!.bpm === s[runStart]!.bpm) continue;
    if (i - runStart >= 24) for (let j = runStart; j < i; j++) if (!flags.has(s[j]!.id)) flags.set(s[j]!.id, 'stuck_sensor');
    runStart = i;
  }
  return [...flags].map(([id, flag]) => ({ id, flag }));
}

export type RestingMethod = 'sleep_lowest_30min' | 'daytime_p5';

export interface RestingHeartRate {
  bpm: number;
  method: RestingMethod;
  /** true quando derivado de fallback (sem sono registrado). */
  estimated: boolean;
  n: number;
}

export const RESTING_METHOD_LABEL: Record<RestingMethod, string> = {
  sleep_lowest_30min: 'Menor média móvel de 30 min durante o sono',
  daytime_p5: 'Percentil 5 das leituras do dia (estimativa, sem sono registrado)',
};

/**
 * FC de repouso de um dia.
 * Preferência: menor média móvel de 30 min durante a sessão de sono que termina no dia.
 * Alternativa (marcada como estimativa): percentil 5 das leituras do dia, exigindo ≥ 48 leituras.
 */
export function restingHeartRate(
  day: DayKey,
  validSamples: readonly HeartRateMeasurement[],
  sleep: readonly SleepSession[],
  tz: string,
): RestingHeartRate | null {
  const sorted = isSorted(validSamples) ? validSamples : [...validSamples].sort((a, b) => a.measuredAt.localeCompare(b.measuredAt));
  const session = sleep.find((s) => dayKey(s.endAt, tz) === day);
  if (session) {
    const inSleep = sorted.slice(lowerBound(sorted, session.startAt), upperBound(sorted, session.endAt));
    // Janela deslizante de 30 min (dois ponteiros): O(n).
    let best: number | null = null;
    let j = 0;
    let sum = 0;
    for (let i = 0; i < inSleep.length; i++) {
      const t0 = Date.parse(inSleep[i]!.measuredAt);
      while (j < inSleep.length && Date.parse(inSleep[j]!.measuredAt) < t0 + 30 * 60_000) sum += inSleep[j++]!.bpm;
      const count = j - i;
      if (count >= 4 && (best === null || sum / count < best)) best = sum / count;
      sum -= inSleep[i]!.bpm;
    }
    if (best !== null) return { bpm: round(best), method: 'sleep_lowest_30min', estimated: false, n: inSleep.length };
  }
  const daySamples = sorted.filter((m) => dayKey(m.measuredAt, tz) === day);
  if (daySamples.length >= 48) {
    return { bpm: round(quantile(daySamples.map((m) => m.bpm), 0.05)!), method: 'daytime_p5', estimated: true, n: daySamples.length };
  }
  return null;
}

const isSorted = (xs: readonly HeartRateMeasurement[]) => xs.every((x, i) => i === 0 || xs[i - 1]!.measuredAt <= x.measuredAt);
function lowerBound(xs: readonly HeartRateMeasurement[], iso: string) {
  let lo = 0, hi = xs.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (xs[mid]!.measuredAt < iso) lo = mid + 1; else hi = mid; }
  return lo;
}
function upperBound(xs: readonly HeartRateMeasurement[], iso: string) {
  let lo = 0, hi = xs.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (xs[mid]!.measuredAt <= iso) lo = mid + 1; else hi = mid; }
  return lo;
}

export interface DailyHeartRate {
  day: DayKey;
  mean: number | null;
  min: number | null;
  max: number | null;
  n: number;
  discarded: number;
  coverage: number;
  resting: RestingHeartRate | null;
  quality: QualityAssessment;
}

export function dailyHeartRate(
  samples: readonly HeartRateMeasurement[],
  sleep: readonly SleepSession[],
  tz: string,
): DailyHeartRate[] {
  const flagged = new Set(flagHeartRate(samples).map((f) => f.id));
  const valid = samples.filter((m) => !flagged.has(m.id)).sort((a, b) => a.measuredAt.localeCompare(b.measuredAt));
  const byDay = groupByDay(samples, (m) => m.measuredAt, tz);
  const out: DailyHeartRate[] = [];
  for (const [day, all] of byDay) {
    const ok = all.filter((m) => !flagged.has(m.id));
    const bpms = ok.map((m) => m.bpm);
    const resting = restingHeartRate(day, valid, sleep, tz);
    const coverage = Math.min(1, all.length / HR_EXPECTED_PER_DAY);
    out.push({
      day,
      mean: bpms.length ? round(mean(bpms)!) : null,
      min: bpms.length ? Math.min(...bpms) : null,
      max: bpms.length ? Math.max(...bpms) : null,
      n: ok.length,
      discarded: all.length - ok.length,
      coverage,
      resting,
      quality: assessQuality({
        coverage: all.every((m) => m.source === 'manual') ? 1 : coverage,
        consistency: all.length ? ok.length / all.length : 0,
        sources: [...new Set(all.map((m) => m.source))],
        estimated: resting?.estimated,
        n: ok.length,
        minN: 12,
      }),
    });
  }
  return out.sort((a, b) => a.day.localeCompare(b.day));
}
