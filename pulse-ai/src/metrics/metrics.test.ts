import { describe, expect, it } from 'vitest';
import type { HeartRateMeasurement, HrvMeasurement, OxygenMeasurement, SleepSession } from '../domain/types';
import { assessQuality } from './quality';
import { dailyHeartRate, flagHeartRate, restingHeartRate } from './heartRate';
import { dailyHrv, primaryHrvMetric } from './hrv';
import { sleepNights, sleepRegularity, stageBreakdown, summarizeStages } from './sleep';
import { dailyOxygen } from './oxygen';
import { activityEnergy, activityLoad, dailySteps } from './activity';
import { dayKey, minuteOfDay } from './time';

const TZ = 'America/Sao_Paulo'; // UTC−3, sem horário de verão
let n = 0;
const hr = (iso: string, bpm: number): HeartRateMeasurement => ({ id: `hr${++n}`, deviceId: 'd', measuredAt: iso, bpm, source: 'device_history', method: 'ppg_periodic' });
const series = (startIso: string, count: number, stepMin: number, f: (i: number) => number) =>
  Array.from({ length: count }, (_, i) => hr(new Date(Date.parse(startIso) + i * stepMin * 60_000).toISOString(), f(i)));
const session = (start: string, end: string, stages: SleepSession['stages'] = []): SleepSession => ({ id: `s${++n}`, deviceId: 'd', startAt: start, endAt: end, source: 'device_history', method: 'device_algorithm', stages });

describe('tempo e fuso', () => {
  it('calcula o dia no fuso do usuário, não em UTC', () => {
    expect(dayKey('2026-12-06T02:00:00Z', TZ)).toBe('2026-12-05');
    expect(minuteOfDay('2026-12-06T02:30:00Z', TZ)).toBe(23 * 60 + 30);
  });
});

describe('qualidade dos dados', () => {
  const base = { coverage: 1, consistency: 1, sources: ['device_history' as const], n: 100, minN: 10 };
  it('classifica nos quatro níveis', () => {
    expect(assessQuality(base).level).toBe('good');
    expect(assessQuality({ ...base, n: 3 }).level).toBe('insufficient');
    expect(assessQuality({ ...base, coverage: 0.1 }).level).toBe('insufficient');
    expect(assessQuality({ ...base, consistency: 0.5 }).level).toBe('suspect');
    expect(assessQuality({ ...base, coverage: 0.5 }).level).toBe('limited');
    expect(assessQuality({ ...base, estimated: true }).level).toBe('limited');
    expect(assessQuality({ ...base, opaqueMethod: true }).reasons[0]).toMatch(/não documentado/);
  });
});

describe('frequência cardíaca', () => {
  it('marca leituras fora da faixa, picos isolados e sensor travado', () => {
    const s = series('2026-12-01T12:00:00Z', 10, 5, (i) => (i === 4 ? 150 : 70));
    s.push(hr('2026-12-01T13:00:00Z', 15));
    const flags = flagHeartRate(s);
    expect(flags.find((f) => f.id === s[4]!.id)?.flag).toBe('spike');
    expect(flags.find((f) => f.id === s[10]!.id)?.flag).toBe('out_of_range');
    const stuck = flagHeartRate(series('2026-12-02T12:00:00Z', 30, 5, () => 72));
    expect(stuck).toHaveLength(30);
    expect(stuck.every((f) => f.flag === 'stuck_sensor')).toBe(true);
  });

  it('não marca variação fisiológica gradual', () => {
    expect(flagHeartRate(series('2026-12-01T12:00:00Z', 20, 5, (i) => 60 + i * 3))).toHaveLength(0);
  });

  it('FC de repouso: menor média de 30 min durante o sono', () => {
    // sono 02:00–10:00 UTC (23:00–07:00 local); valores 60, com um vale de 50 por 30 min
    const sleep = [session('2026-12-01T02:00:00Z', '2026-12-01T10:00:00Z')];
    const s = series('2026-12-01T02:00:00Z', 96, 5, (i) => (i >= 40 && i < 46 ? 50 : 60));
    const r = restingHeartRate('2026-12-01', s, sleep, TZ)!;
    expect(r).toMatchObject({ bpm: 50, method: 'sleep_lowest_30min', estimated: false });
  });

  it('FC de repouso sem sono é marcada como estimativa, e exige leituras suficientes', () => {
    const s = series('2026-12-01T11:00:00Z', 60, 5, (i) => 70 + (i % 10));
    expect(restingHeartRate('2026-12-01', s, [], TZ)).toMatchObject({ method: 'daytime_p5', estimated: true });
    expect(restingHeartRate('2026-12-01', s.slice(0, 20), [], TZ)).toBeNull();
  });

  it('resumo diário descarta inconsistentes e informa cobertura', () => {
    const s = series('2026-12-01T12:00:00Z', 30, 5, (i) => (i === 10 ? 240 : 65 + (i % 5)));
    const [d] = dailyHeartRate(s, [], TZ);
    expect(d!.discarded).toBe(1);
    expect(d!.max).toBeLessThan(100);
    expect(d!.coverage).toBeCloseTo(30 / 288);
    expect(d!.quality.level).toBe('insufficient'); // cobertura < 25%
  });
});

describe('HRV', () => {
  const h = (iso: string, metric: HrvMeasurement['metric'], ms: number): HrvMeasurement => ({ id: `v${++n}`, deviceId: 'd', measuredAt: iso, metric, ms, source: 'device_history', method: 'device_algorithm' });
  it('nunca mistura métodos diferentes', () => {
    const data = [h('2026-12-01T05:00:00Z', 'rmssd', 40), h('2026-12-01T06:00:00Z', 'rmssd', 42), h('2026-12-01T07:00:00Z', 'sdnn', 90)];
    expect(primaryHrvMetric(data)).toBe('rmssd');
    const [d] = dailyHrv(data, 'rmssd', [], TZ);
    expect(d!.ms).toBe(41);
    expect(d!.n).toBe(2);
  });
  it('prefere leituras durante o sono', () => {
    const sleep = [session('2026-12-01T03:00:00Z', '2026-12-01T10:00:00Z')];
    const data = [h('2026-12-01T04:00:00Z', 'vendor_unspecified', 50), h('2026-12-01T05:00:00Z', 'vendor_unspecified', 54), h('2026-12-01T18:00:00Z', 'vendor_unspecified', 20)];
    const [d] = dailyHrv(data, 'vendor_unspecified', sleep, TZ);
    expect(d).toMatchObject({ ms: 52, window: 'sleep' });
    expect(d!.quality.level).toBe('limited'); // método do fabricante não documentado
  });
});

describe('sono', () => {
  it('soma estágios, atribui a noite ao dia do despertar e trata início antes da meia-noite', () => {
    const s = session('2026-12-01T02:30:00Z', '2026-12-01T09:30:00Z', [
      { stage: 'light', startAt: '2026-12-01T02:30:00Z', endAt: '2026-12-01T05:30:00Z' },
      { stage: 'deep', startAt: '2026-12-01T05:30:00Z', endAt: '2026-12-01T07:00:00Z' },
      { stage: 'awake', startAt: '2026-12-01T07:00:00Z', endAt: '2026-12-01T07:30:00Z' },
      { stage: 'rem', startAt: '2026-12-01T07:30:00Z', endAt: '2026-12-01T09:30:00Z' },
    ]);
    const [night] = sleepNights([s], TZ);
    expect(night).toMatchObject({ day: '2026-12-01', inBedMin: 420, asleepMin: 390, onsetMin: -30, wakeMin: 390 });
  });
  it('mantém a sessão mais longa do dia (cochilos não substituem a noite)', () => {
    const nights = sleepNights([session('2026-12-01T03:00:00Z', '2026-12-01T10:00:00Z'), session('2026-12-01T17:00:00Z', '2026-12-01T17:40:00Z')], TZ);
    expect(nights).toHaveLength(1);
    expect(nights[0]!.inBedMin).toBe(420);
  });
  it('regularidade exige 5 noites e cresce com horários irregulares', () => {
    const mk = (offsets: number[]) => sleepNights(offsets.map((o, i) => session(new Date(Date.parse(`2026-12-0${i + 1}T03:00:00Z`) + o * 60_000).toISOString(), new Date(Date.parse(`2026-12-0${i + 1}T10:00:00Z`) + o * 60_000).toISOString())), TZ);
    expect(sleepRegularity(mk([0, 0, 0, 0]))).toBeNull();
    const regular = sleepRegularity(mk([0, 5, -5, 0, 5]))!;
    const irregular = sleepRegularity(mk([0, 90, -60, 120, -30]))!;
    expect(regular.midpointSdMin).toBeLessThan(10);
    expect(irregular.midpointSdMin).toBeGreaterThan(60);
  });
});

describe('SpO2', () => {
  const o = (iso: string, percent: number, min?: number): OxygenMeasurement => ({ id: `o${++n}`, deviceId: 'd', measuredAt: iso, percent, minPercent: min ?? null, maxPercent: percent, aggregation: 'hourly_range', source: 'device_history', method: 'device_algorithm' });
  it('identifica horas sem medição e leituras suspeitas', () => {
    const [d] = dailyOxygen([o('2026-12-01T03:00:00Z', 98), o('2026-12-01T04:00:00Z', 97, 84), o('2026-12-01T05:00:00Z', 97)], TZ);
    expect(d!.hoursWithData).toBe(3);
    expect(d!.missingHours).toHaveLength(21);
    expect(d!.missingHours).not.toContain(0); // 03:00Z = 00h local
    expect(d!.flagged).toEqual([expect.objectContaining({ flag: 'suspect_low' })]);
  });
});

describe('carga de atividade', () => {
  it('usa TRIMP só com FC média, FC de repouso e idade', () => {
    const r = activityLoad(60, 150, null, { restingHr: 55, age: 32 });
    expect(r.load?.method).toBe('trimp_banister');
    expect(r.load?.estimated).toBe(true);
  });
  it('cai para PSE e, sem dados, não calcula', () => {
    expect(activityLoad(60, null, 7, { restingHr: null, age: null }).load).toMatchObject({ method: 'session_rpe', value: 420 });
    const none = activityLoad(60, null, null, { restingHr: null, age: null });
    expect(none.load).toBeNull();
    expect(none.reason).toMatch(/FC da sessão/);
  });
});

describe('calorias estimadas (Keytel et al., 2005)', () => {
  it('reproduz a equação masculina e feminina', () => {
    // homem: (−55,0969 + 0,6309·150 + 0,1988·75 + 0,2017·30) kJ/min × 60 / 4,184 ≈ 868 kcal
    const m = activityEnergy(60, 150, { restingHr: null, age: 30, weightKg: 75, sex: 'male' });
    expect(m.energy?.kcal).toBe(868);
    expect(m.energy?.estimated).toBe(true);
    // mulher: (−20,4022 + 0,4472·150 − 0,1263·60 + 0,074·30) kJ/min × 60 / 4,184 ≈ 593 kcal
    const f = activityEnergy(60, 150, { restingHr: null, age: 30, weightKg: 60, sex: 'female' });
    expect(f.energy?.kcal).toBe(593);
  });
  it('não estima sem peso, idade, sexo ou FC, e diz o que falta', () => {
    const r = activityEnergy(45, 140, { restingHr: null, age: 30, weightKg: null, sex: null });
    expect(r.energy).toBeNull();
    expect(r.reason).toContain('peso');
    expect(r.reason).toContain('sexo');
    expect(activityEnergy(45, null, { restingHr: null, age: 30, weightKg: 70, sex: 'male' }).reason).toContain('FC da sessão');
  });
  it('não estima fora da faixa de FC de exercício em que a fórmula foi validada', () => {
    const r = activityEnergy(30, 72, { restingHr: null, age: 30, weightKg: 70, sex: 'male' });
    expect(r.energy).toBeNull();
    expect(r.reason).toContain('fora da faixa');
  });
});

describe('calorias da pulseira por dia', () => {
  const s = (startAt: string, steps: number, energyKcal?: number | null) => ({ id: startAt, deviceId: 'd', startAt, intervalMinutes: 60, steps, energyKcal, source: 'device_history' as const });
  it('soma a energia por dia local e não inventa zero quando ausente', () => {
    const days = dailySteps(
      [s('2026-12-07T13:00:00Z', 462, 19.55), s('2026-12-07T14:00:00Z', 364, 15.4), s('2026-12-08T13:00:00Z', 10, null), s('2026-12-08T02:30:00Z', 5, 0.3)],
      'America/Sao_Paulo',
    );
    expect(days.find((d) => d.day === '2026-12-07')).toMatchObject({ steps: 831, deviceEnergyKcal: 35, energyIntervals: 3 });
    expect(days.find((d) => d.day === '2026-12-08')).toMatchObject({ steps: 10, deviceEnergyKcal: null, energyIntervals: 0 });
  });
});

describe('estágios do sono', () => {
  // noite real 07→08/12: profundo 103, leve 362, REM 66, acordado 6 (igual ao app oficial)
  const night = { day: '2026-12-08', stages: { deep: 103, light: 362, rem: 66, awake: 6 } } as unknown as Parameters<typeof stageBreakdown>[0];
  it('% calculado sobre o tempo dormindo (acordado fora)', () => {
    const b = stageBreakdown(night)!;
    expect(b.asleepMin).toBe(531);
    expect(b.share).toEqual({ deep: 19, rem: 12, light: 68 });
  });
  it('média do período ignora noites sem estágios', () => {
    const s = summarizeStages([night, { ...night, day: '2026-12-09', stages: null } as never, { ...night, day: '2026-12-10', stages: { deep: 83, light: 342, rem: 86, awake: 10 } } as never]);
    expect(s.nights).toBe(2);
    expect(s.avgMinutes).toEqual({ deep: 93, light: 352, rem: 76, awake: 8 });
  });
  it('sem estágios: nada inventado', () => {
    expect(stageBreakdown({ ...night, stages: null } as never)).toBeNull();
    expect(summarizeStages([])).toEqual({ nights: 0, avgMinutes: null, avgShare: null });
  });
});
