import type { HrvMetric } from '../domain/types';
import type { DailyHeartRate } from '../metrics/heartRate';
import type { DailyHrv } from '../metrics/hrv';
import { qualityAtLeast } from '../metrics/quality';
import { sleepDuration, type SleepNight } from '../metrics/sleep';
import { round } from '../metrics/stats';
import type { DayKey } from '../metrics/time';
import { computeBaseline, zScore, type Baseline } from './baseline';

export const RECOVERY_ALGORITHM_VERSION = 'pulse-recovery-exp-1';

export interface RecoveryComponent {
  key: 'hrv' | 'resting_hr' | 'sleep';
  label: string;
  value: number;
  unit: string;
  baseline: Baseline;
  /** Desvio padronizado já orientado: positivo = favorável. */
  z: number;
  weight: number;
}

export type Confidence = 'high' | 'moderate' | 'low';

export type RecoveryResult =
  | {
      status: 'scored';
      day: DayKey;
      score: number;
      band: 'above' | 'near' | 'below';
      components: RecoveryComponent[];
      confidence: Confidence;
      confidenceNotes: string[];
      algorithmVersion: string;
      hrvMetric: HrvMetric;
    }
  | {
      status: 'insufficient_data';
      day: DayKey;
      missing: string[];
      algorithmVersion: string;
    };

const WEIGHTS = { hrv: 0.5, resting_hr: 0.3, sleep: 0.2 } as const;

/**
 * Índice EXPERIMENTAL de recuperação (0–100). Não é uma medida clínica.
 *
 * Mede quanto HRV, FC de repouso e duração do sono do dia se afastam da SUA linha
 * de base (28 dias). 50 = exatamente na sua linha de base.
 *
 *   composto = 0,5·z(HRV) + 0,3·(−z(FC repouso)) + 0,2·z(sono)
 *   índice   = 100 / (1 + e^(−1,1·composto))
 *
 * Não gera pontuação se qualquer componente faltar, tiver qualidade suspeita/insuficiente,
 * ou se a linha de base correspondente ainda estiver em construção.
 */
export function assessRecovery(
  day: DayKey,
  hrv: readonly DailyHrv[],
  hrvMetric: HrvMetric | null,
  hr: readonly DailyHeartRate[],
  nights: readonly SleepNight[],
): RecoveryResult {
  const missing: string[] = [];
  const base = { day, algorithmVersion: RECOVERY_ALGORITHM_VERSION };

  const hrvToday = hrv.find((d) => d.day === day);
  const hrvBaseline = computeBaseline('hrv', hrv.map((d) => ({ day: d.day, value: qualityAtLeast(d.quality.level, 'limited') ? d.ms : null })), day);
  if (!hrvMetric) missing.push('Nenhuma medição de HRV registrada.');
  else if (!hrvToday || hrvToday.ms === null || !qualityAtLeast(hrvToday.quality.level, 'limited')) missing.push('HRV de hoje ausente ou de qualidade insuficiente.');
  if (hrvBaseline.status !== 'established') missing.push(`Linha de base de HRV em construção (${hrvBaseline.nDays}/${hrvBaseline.requiredDays} dias).`);

  const hrToday = hr.find((d) => d.day === day);
  const rhrBaseline = computeBaseline('resting_hr', hr.map((d) => ({ day: d.day, value: d.resting && qualityAtLeast(d.quality.level, 'limited') ? d.resting.bpm : null })), day);
  if (!hrToday?.resting || !qualityAtLeast(hrToday.quality.level, 'limited')) missing.push('FC de repouso de hoje ausente ou de qualidade insuficiente.');
  if (rhrBaseline.status !== 'established') missing.push(`Linha de base de FC de repouso em construção (${rhrBaseline.nDays}/${rhrBaseline.requiredDays} dias).`);

  const night = nights.find((n) => n.day === day);
  const sleepBaseline = computeBaseline('sleep_duration', nights.map((n) => ({ day: n.day, value: sleepDuration(n) })), day);
  if (!night) missing.push('Sono da última noite não registrado.');
  if (sleepBaseline.status !== 'established') missing.push(`Linha de base de sono em construção (${sleepBaseline.nDays}/${sleepBaseline.requiredDays} noites).`);

  if (missing.length || !hrvToday?.ms || !hrToday?.resting || !night || !hrvMetric) return { status: 'insufficient_data', missing, ...base };

  const components: RecoveryComponent[] = [
    { key: 'hrv', label: 'HRV', value: hrvToday.ms, unit: 'ms', baseline: hrvBaseline, z: zScore(hrvToday.ms, hrvBaseline)!, weight: WEIGHTS.hrv },
    { key: 'resting_hr', label: 'FC de repouso', value: hrToday.resting.bpm, unit: 'bpm', baseline: rhrBaseline, z: -zScore(hrToday.resting.bpm, rhrBaseline)!, weight: WEIGHTS.resting_hr },
    { key: 'sleep', label: 'Sono', value: sleepDuration(night), unit: 'min', baseline: sleepBaseline, z: zScore(sleepDuration(night), sleepBaseline)!, weight: WEIGHTS.sleep },
  ];
  const composite = components.reduce((a, c) => a + c.weight * c.z, 0);
  const score = round(100 / (1 + Math.exp(-1.1 * composite)));

  const notes: string[] = [];
  if (hrvMetric === 'vendor_unspecified') notes.push('O HRV vem de um algoritmo do fabricante sem método declarado.');
  if (hrToday.resting.estimated) notes.push('FC de repouso estimada sem dados de sono.');
  if (hrvToday.window === 'all_day') notes.push('HRV calculada com leituras do dia todo, não do sono.');
  if (hrvToday.quality.level === 'limited' || hrToday.quality.level === 'limited') notes.push('Ao menos um componente tem qualidade limitada.');
  const confidence: Confidence = notes.length === 0 ? 'high' : notes.length === 1 ? 'moderate' : 'low';

  return {
    status: 'scored',
    ...base,
    score,
    band: score >= 62 ? 'above' : score <= 38 ? 'below' : 'near',
    components,
    confidence,
    confidenceNotes: notes,
    hrvMetric,
  };
}

export const RECOVERY_BAND_LABEL = {
  above: 'Acima da sua linha de base',
  near: 'Próximo da sua linha de base',
  below: 'Abaixo da sua linha de base',
} as const;
