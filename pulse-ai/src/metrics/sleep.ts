import type { SleepSession, SleepStage } from '../domain/types';
import { assessQuality, type QualityAssessment } from './quality';
import { mean, round, stdDev } from './stats';
import { dayKey, minuteOfDay, minutesBetween, type DayKey } from './time';

export interface SleepNight {
  /** Dia de despertar (convenção: a noite de 5→6 pertence ao dia 6). */
  day: DayKey;
  sessionId: string;
  startAt: string;
  endAt: string;
  /** Tempo na cama (início→fim). */
  inBedMin: number;
  /** Tempo dormindo: soma dos estágios não-acordado; null sem estágios. */
  asleepMin: number | null;
  stages: Record<SleepStage, number> | null;
  /** Minutos desde a meia-noite (pode ser negativo para antes da meia-noite). */
  onsetMin: number;
  wakeMin: number;
  midpointMin: number;
  quality: QualityAssessment;
}

const signedMinute = (iso: string, tz: string) => {
  const m = minuteOfDay(iso, tz);
  return m >= 12 * 60 ? m - 1440 : m; // 22:00 → -120
};

export function sleepNights(sessions: readonly SleepSession[], tz: string): SleepNight[] {
  const nights = new Map<DayKey, SleepNight>();
  for (const s of sessions) {
    const inBed = minutesBetween(s.startAt, s.endAt);
    if (!(inBed > 0) || inBed > 20 * 60) continue; // descarta sessões impossíveis
    let stages: Record<SleepStage, number> | null = null;
    if (s.stages.length) {
      stages = { light: 0, deep: 0, rem: 0, awake: 0 };
      for (const st of s.stages) stages[st.stage] += minutesBetween(st.startAt, st.endAt);
    }
    const asleep = stages ? stages.light + stages.deep + stages.rem : null;
    const onset = signedMinute(s.startAt, tz);
    const wake = minuteOfDay(s.endAt, tz);
    const night: SleepNight = {
      day: dayKey(s.endAt, tz),
      sessionId: s.id,
      startAt: s.startAt,
      endAt: s.endAt,
      inBedMin: round(inBed),
      asleepMin: asleep === null ? null : round(asleep),
      stages,
      onsetMin: onset,
      wakeMin: wake,
      midpointMin: onset + inBed / 2,
      quality: assessQuality({
        coverage: 1,
        consistency: inBed >= 60 ? 1 : 0.5,
        sources: [s.source],
        opaqueMethod: s.method === 'device_algorithm',
        n: 1,
        minN: 1,
      }),
    };
    // Uma noite por dia: mantém a sessão mais longa (cochilos não são "a noite").
    const prev = nights.get(night.day);
    if (!prev || prev.inBedMin < night.inBedMin) nights.set(night.day, night);
  }
  return [...nights.values()].sort((a, b) => a.day.localeCompare(b.day));
}

/** Duração usada nas análises: tempo dormindo quando houver estágios; senão tempo na cama. */
export const sleepDuration = (n: SleepNight) => n.asleepMin ?? n.inBedMin;

export interface SleepRegularity {
  /** Desvio-padrão do horário de dormir (min). */
  onsetSdMin: number;
  /** Desvio-padrão do horário de acordar (min). */
  wakeSdMin: number;
  /** Desvio-padrão do ponto médio do sono (min) — principal indicador. */
  midpointSdMin: number;
  nights: number;
}

/** Regularidade: exige ≥ 5 noites no período. */
export function sleepRegularity(nights: readonly SleepNight[]): SleepRegularity | null {
  if (nights.length < 5) return null;
  return {
    onsetSdMin: round(stdDev(nights.map((n) => n.onsetMin))!),
    wakeSdMin: round(stdDev(nights.map((n) => n.wakeMin))!),
    midpointSdMin: round(stdDev(nights.map((n) => n.midpointMin))!),
    nights: nights.length,
  };
}

export interface SleepPeriodSummary {
  nights: number;
  avgDurationMin: number | null;
  avgOnsetMin: number | null;
  avgWakeMin: number | null;
  regularity: SleepRegularity | null;
}

export function summarizeSleep(nights: readonly SleepNight[]): SleepPeriodSummary {
  return {
    nights: nights.length,
    avgDurationMin: nights.length ? round(mean(nights.map(sleepDuration))!) : null,
    avgOnsetMin: nights.length ? round(mean(nights.map((n) => n.onsetMin))!) : null,
    avgWakeMin: nights.length ? round(mean(nights.map((n) => n.wakeMin))!) : null,
    regularity: sleepRegularity(nights),
  };
}
