import type { HrvMeasurement, HrvMetric, SleepSession } from '../domain/types';
import { assessQuality, type QualityAssessment } from './quality';
import { median, round } from './stats';
import { dayKey, groupByDay, type DayKey } from './time';

export const HRV_PLAUSIBLE = { min: 5, max: 250 } as const; // ms

export interface DailyHrv {
  day: DayKey;
  metric: HrvMetric;
  /** Mediana das leituras do período. */
  ms: number | null;
  window: 'sleep' | 'all_day';
  n: number;
  discarded: number;
  quality: QualityAssessment;
}

/**
 * Escolhe a métrica predominante. Métricas diferentes NUNCA são combinadas:
 * as demais ficam fora das séries e das comparações.
 */
export function primaryHrvMetric(samples: readonly HrvMeasurement[]): HrvMetric | null {
  const count = new Map<HrvMetric, number>();
  for (const s of samples) count.set(s.metric, (count.get(s.metric) ?? 0) + 1);
  let best: HrvMetric | null = null;
  for (const [m, c] of count) if (best === null || c > count.get(best)!) best = m;
  return best;
}

/**
 * HRV diária de UMA métrica. Prefere leituras dentro da sessão de sono que
 * termina no dia (mais estáveis); sem sono, usa o dia todo e marca como limitado.
 */
export function dailyHrv(
  samples: readonly HrvMeasurement[],
  metric: HrvMetric,
  sleep: readonly SleepSession[],
  tz: string,
): DailyHrv[] {
  const same = samples.filter((s) => s.metric === metric);
  const out: DailyHrv[] = [];
  for (const [day, all] of groupByDay(same, (s) => s.measuredAt, tz)) {
    const valid = all.filter((s) => s.ms >= HRV_PLAUSIBLE.min && s.ms <= HRV_PLAUSIBLE.max);
    const session = sleep.find((s) => dayKey(s.endAt, tz) === day);
    // Leituras do sono podem cair no dia anterior (antes da meia-noite).
    const inSleep = session
      ? same.filter((s) => s.measuredAt >= session.startAt && s.measuredAt <= session.endAt && s.ms >= HRV_PLAUSIBLE.min && s.ms <= HRV_PLAUSIBLE.max)
      : [];
    const use = inSleep.length >= 2 ? inSleep : valid;
    const window = inSleep.length >= 2 ? 'sleep' : 'all_day';
    out.push({
      day,
      metric,
      ms: use.length ? round(median(use.map((s) => s.ms))!) : null,
      window,
      n: use.length,
      discarded: all.length - valid.length,
      quality: assessQuality({
        coverage: 1,
        consistency: all.length ? valid.length / all.length : 0,
        sources: [...new Set(all.map((s) => s.source))],
        opaqueMethod: metric === 'vendor_unspecified',
        estimated: window === 'all_day',
        n: use.length,
        minN: 2,
      }),
    });
  }
  return out.sort((a, b) => a.day.localeCompare(b.day));
}
