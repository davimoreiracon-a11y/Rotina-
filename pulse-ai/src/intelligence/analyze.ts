import { assessSleepNeed, type SleepNeed } from './sleepNeed';
import type { Dataset, HrvMetric, Profile, QualityLevel } from '../domain/types';
import { dailySteps, summarizeActivities, type ActivitySummary, type DailySteps } from '../metrics/activity';
import { dailyHeartRate, type DailyHeartRate } from '../metrics/heartRate';
import { dailyHrv, primaryHrvMetric, type DailyHrv } from '../metrics/hrv';
import { dailyOxygen, type DailyOxygen } from '../metrics/oxygen';
import { sleepDuration, sleepNights, type SleepNight } from '../metrics/sleep';
import { dayKey, type DayKey } from '../metrics/time';
import { computeBaseline, type Baseline, type BaselineMetric } from './baseline';
import { generateInsights, type Insight } from './insights';
import { assessRecovery, type RecoveryResult } from './recovery';
import { analyzeSleep, type SleepIntelligence } from './sleepIntel';
import { analyzeTraining, type TrainingIntelligence } from './trainingIntel';

export interface QualityTally {
  domain: string;
  counts: Record<QualityLevel, number>;
  discardedReadings: number;
}

export interface Analysis {
  tz: string;
  today: DayKey;
  isDemo: boolean;
  hr: DailyHeartRate[];
  hrvMetric: HrvMetric | null;
  /** Métricas de HRV presentes mas EXCLUÍDAS por não serem a predominante. */
  hrvIgnoredMetrics: HrvMetric[];
  hrv: DailyHrv[];
  nights: SleepNight[];
  oxygen: DailyOxygen[];
  activities: ActivitySummary[];
  steps: DailySteps[];
  baselines: Record<BaselineMetric, Baseline>;
  recovery: RecoveryResult;
  /** Necessidade de sono estimada para a última noite (hoje). */
  sleepNeed: SleepNeed;
  sleepIntel: SleepIntelligence;
  training: TrainingIntelligence;
  insights: Insight[];
  quality: QualityTally[];
}

const tally = (domain: string, items: { quality: { level: QualityLevel }; discarded?: number }[]): QualityTally => {
  const counts: Record<QualityLevel, number> = { good: 0, limited: 0, suspect: 0, insufficient: 0 };
  let discarded = 0;
  for (const i of items) {
    counts[i.quality.level]++;
    discarded += i.discarded ?? 0;
  }
  return { domain, counts, discardedReadings: discarded };
};

/**
 * Pipeline completo: dados brutos → métricas → linha de base → inteligência.
 * Determinístico e sem efeitos colaterais: mesma entrada, mesma saída.
 */
export function analyze(data: Dataset, profile: Pick<Profile, 'birthYear' | 'timezone'> & { preferences?: Profile['preferences'] }, now: Date = new Date()): Analysis {
  const tz = profile.timezone;
  const today = dayKey(now, tz);
  const nights = sleepNights(data.sleep, tz);
  const hr = dailyHeartRate(data.heartRate, data.sleep, tz);
  const hrvMetric = primaryHrvMetric(data.hrv);
  const hrv = hrvMetric ? dailyHrv(data.hrv, hrvMetric, data.sleep, tz) : [];
  const hrvIgnoredMetrics = [...new Set(data.hrv.map((h) => h.metric))].filter((m) => m !== hrvMetric);
  const oxygen = dailyOxygen(data.oxygen, tz, (d) => d === today);
  const hrByDay = new Map(hr.map((d) => [d.day, d]));
  const age = profile.birthYear ? Number(today.slice(0, 4)) - profile.birthYear : null;
  const activities = summarizeActivities(
    data.activities,
    data.heartRate,
    (day) => ({ restingHr: hrByDay.get(day)?.resting?.bpm ?? null, age, weightKg: profile.preferences?.bodyWeightKg ?? null, sex: profile.preferences?.sexForEstimates ?? null }),
    tz,
    (iso) => dayKey(iso, tz),
  );
  const steps = dailySteps(data.steps, tz);
  const activeMinutesByDay = new Map<DayKey, number>();
  for (const a of activities) activeMinutesByDay.set(a.day, (activeMinutesByDay.get(a.day) ?? 0) + a.durationMin);

  const baselines: Record<BaselineMetric, Baseline> = {
    resting_hr: computeBaseline('resting_hr', hr.map((d) => ({ day: d.day, value: d.resting?.bpm ?? null })), today),
    hrv: computeBaseline('hrv', hrv.map((d) => ({ day: d.day, value: d.ms })), today),
    sleep_duration: computeBaseline('sleep_duration', nights.map((n) => ({ day: n.day, value: sleepDuration(n) })), today),
    sleep_midpoint: computeBaseline('sleep_midpoint', nights.map((n) => ({ day: n.day, value: n.midpointMin })), today),
    daily_steps: computeBaseline('daily_steps', steps.map((s) => ({ day: s.day, value: s.steps })), today),
    // Minutos ativos só contam em dias em que há algum dado registrado (evita tratar "sem dado" como zero).
    active_minutes: computeBaseline(
      'active_minutes',
      [...new Set([...hr.map((d) => d.day), ...activities.map((a) => a.day)])].map((day) => ({ day, value: activeMinutesByDay.get(day) ?? 0 })),
      today,
    ),
  };

  const sleepNeed = assessSleepNeed(nights, today, age, baselines.sleep_duration);
  const recovery = assessRecovery(today, hrv, hrvMetric, hr, nights);
  const sleepIntel = analyzeSleep(nights, today);
  const training = analyzeTraining(activities, today);
  const insights = generateInsights({ today, hr, hrv, hrvMetric, nights, sleepIntel, training });
  const isDemo = [...data.heartRate, ...data.sleep, ...data.activities].some((x) => x.source === 'demo');

  return {
    tz,
    today,
    isDemo,
    hr,
    hrvMetric,
    hrvIgnoredMetrics,
    hrv,
    nights,
    oxygen,
    activities,
    steps,
    baselines,
    recovery,
    sleepNeed,
    sleepIntel,
    training,
    insights,
    quality: [tally('Frequência cardíaca', hr), tally('HRV', hrv), tally('Sono', nights), tally('SpO2', oxygen.map((o) => ({ ...o, discarded: o.flagged.length })))],
  };
}
