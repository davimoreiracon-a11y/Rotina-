import { median, robustSpread, round } from '../metrics/stats';
import { addDays, type DayKey } from '../metrics/time';

export const BASELINE_ALGORITHM_VERSION = 'pulse-baseline-1';

export type BaselineMetric = 'resting_hr' | 'hrv' | 'sleep_duration' | 'sleep_midpoint' | 'daily_steps' | 'active_minutes';

export interface BaselineConfig {
  windowDays: number;
  /** Dias com dados exigidos para a linha de base ser considerada estabelecida. */
  minDays: number;
  /** Piso de dispersão: evita que variações mínimas virem "grandes desvios". */
  minSpread: number;
  unit: string;
}

export const BASELINE_CONFIG: Record<BaselineMetric, BaselineConfig> = {
  resting_hr: { windowDays: 28, minDays: 14, minSpread: 1.5, unit: 'bpm' },
  hrv: { windowDays: 28, minDays: 14, minSpread: 3, unit: 'ms' },
  sleep_duration: { windowDays: 28, minDays: 14, minSpread: 20, unit: 'min' },
  sleep_midpoint: { windowDays: 28, minDays: 14, minSpread: 15, unit: 'min' },
  daily_steps: { windowDays: 28, minDays: 14, minSpread: 800, unit: 'passos' },
  active_minutes: { windowDays: 28, minDays: 14, minSpread: 10, unit: 'min' },
};

export interface Baseline {
  metric: BaselineMetric;
  status: 'established' | 'building';
  /** Mediana da janela (robusta a dias atípicos). Null enquanto em construção. */
  center: number | null;
  /** Dispersão robusta (MAD × 1,4826), com piso. */
  spread: number | null;
  nDays: number;
  requiredDays: number;
  from: DayKey;
  to: DayKey;
  unit: string;
}

/**
 * Linha de base pessoal: janela móvel que TERMINA NO DIA ANTERIOR ao dia avaliado,
 * para que o próprio dia não influencie sua referência.
 */
export function computeBaseline(metric: BaselineMetric, daily: readonly { day: DayKey; value: number | null }[], asOf: DayKey): Baseline {
  const cfg = BASELINE_CONFIG[metric];
  const to = addDays(asOf, -1);
  const from = addDays(asOf, -cfg.windowDays);
  const values = daily.filter((d) => d.day >= from && d.day <= to && d.value !== null && Number.isFinite(d.value)).map((d) => d.value!);
  const established = values.length >= cfg.minDays;
  return {
    metric,
    status: established ? 'established' : 'building',
    center: established ? round(median(values)!, 1) : null,
    spread: established ? round(Math.max(cfg.minSpread, robustSpread(values) ?? cfg.minSpread), 1) : null,
    nDays: values.length,
    requiredDays: cfg.minDays,
    from,
    to,
    unit: cfg.unit,
  };
}

/** Desvio padronizado em relação à linha de base, limitado a ±3. */
export function zScore(value: number, b: Baseline): number | null {
  if (b.status !== 'established' || b.center === null || !b.spread) return null;
  return Math.max(-3, Math.min(3, (value - b.center) / b.spread));
}
