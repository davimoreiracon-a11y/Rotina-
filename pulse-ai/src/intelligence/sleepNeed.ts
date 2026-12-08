import { sleepDuration, type SleepNight } from '../metrics/sleep';
import { round } from '../metrics/stats';
import { addDays, type DayKey } from '../metrics/time';
import type { Baseline } from './baseline';

export const SLEEP_NEED_ALGORITHM_VERSION = 'pulse-sleep-need-1';

/**
 * Faixas recomendadas de sono por idade — National Sleep Foundation
 * (Hirshkowitz et al., Sleep Health 2015;1:40–43). Idade desconhecida: adulto (18–64).
 */
export function recommendedSleepRange(age: number | null): { min: number; max: number; label: string } {
  if (age !== null && age >= 65) return { min: 420, max: 480, label: '65 anos ou mais: 7–8 h' };
  if (age !== null && age >= 14 && age <= 17) return { min: 480, max: 600, label: '14–17 anos: 8–10 h' };
  return { min: 420, max: 540, label: 'adultos (18–64 anos): 7–9 h' };
}

export interface SleepNeed {
  day: DayKey;
  /** Necessidade total estimada para a noite que terminou em `day` (min). */
  totalMin: number;
  /** Parte habitual: sua mediana pessoal (limitada à faixa recomendada) ou o meio da faixa. */
  baseMin: number;
  baseSource: 'personal' | 'guideline';
  /** Déficit somado nas 7 noites anteriores com dados (min). */
  debtMin: number;
  /** Acréscimo por déficit: déficit ÷ 7, no máximo 60 min. */
  debtAdjustMin: number;
  nightsForDebt: number;
  range: { min: number; max: number; label: string };
  algorithmVersion: string;
}

/**
 * Necessidade de sono EXPERIMENTAL, calculada pelo app (não é medida clínica).
 *
 *   base   = mediana pessoal da duração (28 dias, ≥ 14 noites), limitada à faixa
 *            recomendada para a idade; antes disso, o meio da faixa recomendada.
 *   débito = Σ max(0, base − dormido) nas 7 noites anteriores com registro
 *            (noites sem registro não contam como déficit).
 *   total  = base + min(60, débito ÷ 7)  — compensar o déficit aos poucos.
 */
export function assessSleepNeed(nights: readonly SleepNight[], day: DayKey, age: number | null, sleepBaseline: Baseline): SleepNeed {
  const range = recommendedSleepRange(age);
  const personal = sleepBaseline.status === 'established' && sleepBaseline.center !== null;
  const baseMin = personal ? Math.min(range.max, Math.max(range.min, round(sleepBaseline.center!))) : round((range.min + range.max) / 2);
  const prior = nights.filter((n) => n.day >= addDays(day, -7) && n.day < day);
  const debtMin = round(prior.reduce((s, n) => s + Math.max(0, baseMin - sleepDuration(n)), 0));
  const debtAdjustMin = Math.min(60, round(debtMin / 7));
  return {
    day,
    totalMin: baseMin + debtAdjustMin,
    baseMin,
    baseSource: personal ? 'personal' : 'guideline',
    debtMin,
    debtAdjustMin,
    nightsForDebt: prior.length,
    range,
    algorithmVersion: SLEEP_NEED_ALGORITHM_VERSION,
  };
}

/** Desempenho do sono: dormido ÷ necessidade, limitado a 100 %. */
export const sleepPerformance = (sleptMin: number, need: SleepNeed) => Math.min(100, Math.round((sleptMin / need.totalMin) * 100));
