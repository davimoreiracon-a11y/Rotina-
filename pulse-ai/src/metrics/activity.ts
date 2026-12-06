import type { Activity, ActivityType, HeartRateMeasurement, StepCount } from '../domain/types';
import { mean, round } from './stats';
import { groupByDay, minutesBetween, type DayKey } from './time';

export type LoadMethod = 'trimp_banister' | 'session_rpe';

export interface ActivityLoad {
  value: number;
  method: LoadMethod;
  /** Sempre true: carga é um modelo, não uma medição. */
  estimated: true;
  basis: string;
}

export interface ActivitySummary {
  id: string;
  type: ActivityType;
  day: DayKey;
  startAt: string;
  durationMin: number;
  avgHr: number | null;
  maxHr: number | null;
  hrSource: 'activity_record' | 'hr_samples' | null;
  load: ActivityLoad | null;
  loadUnavailableReason: string | null;
  source: Activity['source'];
}

export const LOAD_METHOD_LABEL: Record<LoadMethod, string> = {
  trimp_banister: 'TRIMP (Banister) — FC média, FC de repouso e FC máxima estimada',
  session_rpe: 'Carga por esforço percebido (duração × PSE)',
};

/** FC máxima estimada por idade (Tanaka, 2001: 208 − 0,7 × idade). É uma estimativa populacional. */
export const estimatedMaxHr = (age: number) => 208 - 0.7 * age;

export interface LoadContext {
  restingHr: number | null;
  age: number | null;
}

/**
 * Carga de treino. Só é calculada quando há dados suficientes:
 *  1) TRIMP de Banister: exige FC média da sessão, FC de repouso e idade;
 *  2) senão, carga por PSE (Foster): exige esforço percebido informado.
 */
export function activityLoad(durationMin: number, avgHr: number | null, rpe: number | null | undefined, ctx: LoadContext) {
  if (avgHr !== null && ctx.restingHr !== null && ctx.age !== null) {
    const max = estimatedMaxHr(ctx.age);
    const hrr = (avgHr - ctx.restingHr) / (max - ctx.restingHr);
    if (hrr > 0 && hrr <= 1.1) {
      const trimp = durationMin * hrr * 0.64 * Math.exp(1.92 * hrr);
      return {
        load: { value: round(trimp), method: 'trimp_banister', estimated: true, basis: `FC média ${avgHr}, repouso ${ctx.restingHr}, máx. estimada ${round(max)}` } as ActivityLoad,
        reason: null,
      };
    }
  }
  if (rpe != null && rpe >= 1 && rpe <= 10) {
    return {
      load: { value: round(durationMin * rpe), method: 'session_rpe', estimated: true, basis: `${round(durationMin)} min × PSE ${rpe}` } as ActivityLoad,
      reason: null,
    };
  }
  const missing: string[] = [];
  if (avgHr === null) missing.push('FC da sessão');
  if (ctx.restingHr === null) missing.push('FC de repouso');
  if (ctx.age === null) missing.push('ano de nascimento no perfil');
  return { load: null, reason: `Sem dados suficientes: falta ${missing.join(', ') || 'esforço percebido'}.` };
}

export function summarizeActivities(
  activities: readonly Activity[],
  hr: readonly HeartRateMeasurement[],
  ctxFor: (day: DayKey) => LoadContext,
  tz: string,
  dayOf: (iso: string) => DayKey,
): ActivitySummary[] {
  void tz;
  return activities
    .map((a) => {
      const durationMin = round(minutesBetween(a.startAt, a.endAt));
      let avgHr = a.avgHeartRate ?? null;
      let maxHr = a.maxHeartRate ?? null;
      let hrSource: ActivitySummary['hrSource'] = avgHr !== null ? 'activity_record' : null;
      if (avgHr === null) {
        const inside = hr.filter((m) => m.measuredAt >= a.startAt && m.measuredAt <= a.endAt && m.bpm >= 30 && m.bpm <= 220);
        if (inside.length >= 3) {
          avgHr = round(mean(inside.map((m) => m.bpm))!);
          maxHr = Math.max(...inside.map((m) => m.bpm));
          hrSource = 'hr_samples';
        }
      }
      const day = dayOf(a.startAt);
      const { load, reason } = activityLoad(durationMin, avgHr, a.perceivedExertion, ctxFor(day));
      return { id: a.id, type: a.type, day, startAt: a.startAt, durationMin, avgHr, maxHr, hrSource, load, loadUnavailableReason: reason, source: a.source };
    })
    .sort((x, y) => y.startAt.localeCompare(x.startAt));
}

export interface DailySteps {
  day: DayKey;
  steps: number;
  intervals: number;
}

export function dailySteps(steps: readonly StepCount[], tz: string): DailySteps[] {
  return [...groupByDay(steps, (s) => s.startAt, tz)]
    .map(([day, xs]) => ({ day, steps: xs.reduce((a, s) => a + Math.max(0, s.steps), 0), intervals: xs.length }))
    .sort((a, b) => a.day.localeCompare(b.day));
}
