import type { OxygenMeasurement } from '../domain/types';
import { assessQuality, type QualityAssessment } from './quality';
import { median, round } from './stats';
import { groupByDay, minuteOfDay, type DayKey } from './time';

/**
 * Leituras abaixo de 90% em oxímetros de pulso de pulso (PPG reflexivo) são
 * frequentemente artefatos de movimento/contato. Marcamos como "suspeitas" —
 * o Pulse AI não interpreta clinicamente valores de SpO2.
 */
export const SPO2_SUSPECT_BELOW = 90;

export type SpO2Flag = 'invalid' | 'suspect_low';

export interface DailyOxygen {
  day: DayKey;
  median: number | null;
  min: number | null;
  hoursWithData: number;
  /** Horas do dia (0–23) sem nenhuma leitura. */
  missingHours: number[];
  flagged: { id: string; flag: SpO2Flag }[];
  quality: QualityAssessment;
}

export function flagOxygen(m: OxygenMeasurement): SpO2Flag | null {
  if (m.percent > 100 || m.percent < 50) return 'invalid';
  if (m.percent < SPO2_SUSPECT_BELOW || (m.minPercent != null && m.minPercent < SPO2_SUSPECT_BELOW)) return 'suspect_low';
  return null;
}

export function dailyOxygen(samples: readonly OxygenMeasurement[], tz: string, isToday?: (d: DayKey) => boolean): DailyOxygen[] {
  const out: DailyOxygen[] = [];
  for (const [day, all] of groupByDay(samples, (s) => s.measuredAt, tz)) {
    const flagged = all.flatMap((s) => {
      const f = flagOxygen(s);
      return f ? [{ id: s.id, flag: f }] : [];
    });
    const invalid = new Set(flagged.filter((f) => f.flag === 'invalid').map((f) => f.id));
    const valid = all.filter((s) => !invalid.has(s.id));
    const hours = new Set(all.map((s) => Math.floor(minuteOfDay(s.measuredAt, tz) / 60)));
    const lastHour = isToday?.(day) ? Math.floor(minuteOfDay(new Date(), tz) / 60) : 23;
    const missing: number[] = [];
    for (let h = 0; h <= lastHour; h++) if (!hours.has(h)) missing.push(h);
    out.push({
      day,
      median: valid.length ? round(median(valid.map((s) => s.percent))!) : null,
      min: valid.length ? Math.min(...valid.map((s) => s.minPercent ?? s.percent)) : null,
      hoursWithData: hours.size,
      missingHours: missing,
      flagged,
      quality: assessQuality({
        coverage: hours.size / (lastHour + 1),
        consistency: all.length ? (all.length - flagged.length) / all.length : 0,
        sources: [...new Set(all.map((s) => s.source))],
        opaqueMethod: all.some((s) => s.aggregation === 'hourly_range'),
        n: valid.length,
        minN: 3,
      }),
    });
  }
  return out.sort((a, b) => a.day.localeCompare(b.day));
}
