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
  energy: ActivityEnergy | null;
  energyUnavailableReason: string | null;
  source: Activity['source'];
}

export interface ActivityEnergy {
  kcal: number;
  method: 'keytel_2005';
  /** Sempre true: gasto calórico é estimado por modelo, não medido. */
  estimated: true;
  basis: string;
}

export const ENERGY_METHOD_LABEL = 'Estimativa pela FC (Keytel et al., 2005) — FC média, peso, idade e sexo';

/** Faixa de FC média em que a equação foi validada (exercício). Fora dela, não estimamos. */
export const ENERGY_HR_RANGE = { min: 90, max: 200 } as const;

export const LOAD_METHOD_LABEL: Record<LoadMethod, string> = {
  trimp_banister: 'TRIMP (Banister) — FC média, FC de repouso e FC máxima estimada',
  session_rpe: 'Carga por esforço percebido (duração × PSE)',
};

/** FC máxima estimada por idade (Tanaka, 2001: 208 − 0,7 × idade). É uma estimativa populacional. */
export const estimatedMaxHr = (age: number) => 208 - 0.7 * age;

export interface LoadContext {
  restingHr: number | null;
  age: number | null;
  weightKg?: number | null;
  sex?: 'male' | 'female' | null;
}

/**
 * Gasto energético da sessão pela FC (Keytel et al., 2005, J Sports Sci 23:289–297), sem VO2máx:
 *   homens:   kJ/min = −55,0969 + 0,6309·FC + 0,1988·peso + 0,2017·idade
 *   mulheres: kJ/min = −20,4022 + 0,4472·FC − 0,1263·peso + 0,0740·idade
 * kcal = kJ / 4,184. Só para FC média de exercício (90–200 bpm); exige peso, idade e sexo.
 */
export function activityEnergy(durationMin: number, avgHr: number | null, ctx: LoadContext): { energy: ActivityEnergy | null; reason: string | null } {
  const missing: string[] = [];
  if (avgHr === null) missing.push('FC da sessão');
  if (ctx.weightKg == null) missing.push('peso no perfil');
  if (ctx.age === null) missing.push('ano de nascimento no perfil');
  if (ctx.sex == null) missing.push('sexo no perfil');
  if (missing.length) return { energy: null, reason: `Sem dados suficientes: falta ${missing.join(', ')}.` };
  const hr = avgHr!, w = ctx.weightKg!, age = ctx.age!;
  if (hr < ENERGY_HR_RANGE.min || hr > ENERGY_HR_RANGE.max)
    return { energy: null, reason: `FC média ${hr} bpm fora da faixa em que a fórmula foi validada (${ENERGY_HR_RANGE.min}–${ENERGY_HR_RANGE.max}).` };
  const kjPerMin = ctx.sex === 'male' ? -55.0969 + 0.6309 * hr + 0.1988 * w + 0.2017 * age : -20.4022 + 0.4472 * hr - 0.1263 * w + 0.074 * age;
  if (!(kjPerMin > 0) || !(durationMin > 0)) return { energy: null, reason: 'Resultado da fórmula fora de faixa para estes dados.' };
  const kcal = Math.round((kjPerMin * durationMin) / 4.184);
  return {
    energy: { kcal, method: 'keytel_2005', estimated: true, basis: `FC média ${hr}, ${round(durationMin)} min, ${round(w)} kg, ${age} anos` },
    reason: null,
  };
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
      const ctx = ctxFor(day);
      const { load, reason } = activityLoad(durationMin, avgHr, a.perceivedExertion, ctx);
      const { energy, reason: energyReason } = activityEnergy(durationMin, avgHr, ctx);
      return {
        id: a.id, type: a.type, day, startAt: a.startAt, durationMin, avgHr, maxHr, hrSource,
        load, loadUnavailableReason: reason, energy, energyUnavailableReason: energyReason, source: a.source,
      };
    })
    .sort((x, y) => y.startAt.localeCompare(x.startAt));
}

export interface DailySteps {
  day: DayKey;
  steps: number;
  intervals: number;
  /** Soma da energia calculada pela pulseira (kcal); null quando nenhum intervalo do dia a informou. */
  deviceEnergyKcal: number | null;
  /** Intervalos do dia que trouxeram energia (para indicar cobertura parcial). */
  energyIntervals: number;
}

export const DEVICE_ENERGY_LABEL = 'Calculadas pelo algoritmo da pulseira (passos e movimento). Não é uma medida clínica.';

export function dailySteps(steps: readonly StepCount[], tz: string): DailySteps[] {
  return [...groupByDay(steps, (s) => s.startAt, tz)]
    .map(([day, xs]) => {
      const withEnergy = xs.filter((s) => s.energyKcal != null && s.energyKcal >= 0);
      return {
        day,
        steps: xs.reduce((a, s) => a + Math.max(0, s.steps), 0),
        intervals: xs.length,
        deviceEnergyKcal: withEnergy.length ? Math.round(withEnergy.reduce((a, s) => a + s.energyKcal!, 0)) : null,
        energyIntervals: withEnergy.length,
      };
    })
    .sort((a, b) => a.day.localeCompare(b.day));
}
