import type { ActivityType } from '../domain/types';
import type { ActivitySummary } from '../metrics/activity';
import { round, slope } from '../metrics/stats';
import { addDays, type DayKey } from '../metrics/time';

export interface TrainingWindow {
  sessions: number;
  minutes: number;
  /** Soma das cargas disponíveis e quantas sessões tinham carga calculável. */
  load: number | null;
  sessionsWithLoad: number;
  byType: Partial<Record<ActivityType, { sessions: number; minutes: number }>>;
}

export interface HrTrend {
  type: ActivityType;
  sessions: number;
  /** bpm por sessão (inclinação da FC média nas últimas sessões do tipo). */
  bpmPerSession: number;
}

export interface TrainingIntelligence {
  last7: TrainingWindow;
  /** Média semanal dos 28 dias anteriores. */
  weeklyAvgPrev28: { sessions: number; minutes: number } | null;
  hrTrends: HrTrend[];
}

function windowOf(acts: readonly ActivitySummary[]): TrainingWindow {
  const byType: TrainingWindow['byType'] = {};
  let load = 0;
  let withLoad = 0;
  for (const a of acts) {
    const t = (byType[a.type] ??= { sessions: 0, minutes: 0 });
    t.sessions++;
    t.minutes += a.durationMin;
    if (a.load) {
      load += a.load.value;
      withLoad++;
    }
  }
  return {
    sessions: acts.length,
    minutes: round(acts.reduce((s, a) => s + a.durationMin, 0)),
    load: withLoad ? round(load) : null,
    sessionsWithLoad: withLoad,
    byType,
  };
}

export function analyzeTraining(acts: readonly ActivitySummary[], today: DayKey): TrainingIntelligence {
  const last7 = acts.filter((a) => a.day >= addDays(today, -6) && a.day <= today);
  const prev = acts.filter((a) => a.day >= addDays(today, -34) && a.day <= addDays(today, -7));
  const hrTrends: HrTrend[] = [];
  const types = [...new Set(acts.map((a) => a.type))];
  for (const type of types) {
    const withHr = acts
      .filter((a) => a.type === type && a.avgHr !== null)
      .sort((a, b) => a.startAt.localeCompare(b.startAt))
      .slice(-8);
    if (withHr.length < 4) continue;
    const s = slope(withHr.map((a, i) => ({ x: i, y: a.avgHr! })));
    if (s !== null) hrTrends.push({ type, sessions: withHr.length, bpmPerSession: round(s, 1) });
  }
  return {
    last7: windowOf(last7),
    weeklyAvgPrev28: prev.length ? { sessions: round(prev.length / 4, 1), minutes: round(prev.reduce((s, a) => s + a.durationMin, 0) / 4) } : null,
    hrTrends,
  };
}
