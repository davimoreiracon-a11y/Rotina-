import { sleepDuration, summarizeSleep, type SleepNight, type SleepPeriodSummary } from '../metrics/sleep';
import { round, slope } from '../metrics/stats';
import { addDays, type DayKey } from '../metrics/time';

export interface WeekSleep {
  weekEnd: DayKey;
  summary: SleepPeriodSummary;
}

export interface SleepIntelligence {
  last7: SleepPeriodSummary;
  previous28: SleepPeriodSummary;
  /** Diferença de duração média: últimos 7 dias − 28 dias anteriores (min). */
  durationDeltaMin: number | null;
  /** Diferença do desvio do ponto médio (min): negativo = mais regular. */
  regularityDeltaMin: number | null;
  /** Inclinação da duração média semanal (min/semana) nas últimas 4 semanas. */
  weeklyTrendMinPerWeek: number | null;
  weeks: WeekSleep[];
}

const within = (nights: readonly SleepNight[], from: DayKey, to: DayKey) => nights.filter((n) => n.day >= from && n.day <= to);

export function analyzeSleep(nights: readonly SleepNight[], today: DayKey): SleepIntelligence {
  const last7 = summarizeSleep(within(nights, addDays(today, -6), today));
  const previous28 = summarizeSleep(within(nights, addDays(today, -34), addDays(today, -7)));
  const weeks: WeekSleep[] = [];
  for (let w = 3; w >= 0; w--) {
    const end = addDays(today, -7 * w);
    weeks.push({ weekEnd: end, summary: summarizeSleep(within(nights, addDays(end, -6), end)) });
  }
  const pts = weeks.flatMap((w, i) => (w.summary.nights >= 3 && w.summary.avgDurationMin !== null ? [{ x: i, y: w.summary.avgDurationMin }] : []));
  const s = slope(pts);
  return {
    last7,
    previous28,
    durationDeltaMin:
      last7.nights >= 3 && previous28.nights >= 10 ? round(last7.avgDurationMin! - previous28.avgDurationMin!) : null,
    regularityDeltaMin:
      last7.regularity && previous28.regularity ? round(last7.regularity.midpointSdMin - previous28.regularity.midpointSdMin) : null,
    weeklyTrendMinPerWeek: pts.length >= 3 && s !== null ? round(s) : null,
    weeks,
  };
}

export { sleepDuration };
