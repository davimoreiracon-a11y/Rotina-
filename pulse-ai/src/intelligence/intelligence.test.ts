import { describe, expect, it } from 'vitest';
import { computeBaseline } from './baseline';
import { assessRecovery } from './recovery';
import { analyze } from './analyze';
import { generateDemoDataset } from '../data/demo';
import { addDays } from '../metrics/time';
import type { DailyHeartRate } from '../metrics/heartRate';
import type { DailyHrv } from '../metrics/hrv';
import type { SleepNight } from '../metrics/sleep';
import { EMPTY_DATASET } from '../domain/types';

const TODAY = '2026-12-06';
const good = { level: 'good' as const, reasons: [] };
const days = (count: number) => Array.from({ length: count }, (_, i) => addDays(TODAY, -count + i)); // até ontem

function fixtures(nDays: number, today: { hrv: number; rhr: number; sleep: number } | null) {
  const hrv: DailyHrv[] = days(nDays).map((day, i) => ({ day, metric: 'rmssd', ms: 50 + ((i % 3) - 1) * 4, window: 'sleep', n: 10, discarded: 0, quality: good }));
  const hr: DailyHeartRate[] = days(nDays).map((day, i) => ({ day, mean: 70, min: 50, max: 120, n: 280, discarded: 0, coverage: 1, quality: good, resting: { bpm: 55 + ((i % 3) - 1) * 2, method: 'sleep_lowest_30min', estimated: false, n: 90 } }));
  const nights = days(nDays).map((day, i) => ({ day, sessionId: day, startAt: '', endAt: '', inBedMin: 470, asleepMin: 450 + ((i % 3) - 1) * 30, stages: null, onsetMin: -40, wakeMin: 430, midpointMin: 195, quality: good })) as SleepNight[];
  if (today) {
    hrv.push({ ...hrv[0]!, day: TODAY, ms: today.hrv });
    hr.push({ ...hr[0]!, day: TODAY, resting: { ...hr[0]!.resting!, bpm: today.rhr } });
    nights.push({ ...nights[0]!, day: TODAY, asleepMin: today.sleep });
  }
  return { hrv, hr, nights };
}

describe('linha de base pessoal', () => {
  it('exige 14 dias e exclui o próprio dia avaliado', () => {
    const vals = days(20).map((day) => ({ day, value: 50 }));
    vals.push({ day: TODAY, value: 999 });
    const b = computeBaseline('hrv', vals, TODAY);
    expect(b).toMatchObject({ status: 'established', center: 50, nDays: 20, to: addDays(TODAY, -1) });
    expect(b.spread).toBe(3); // piso de dispersão
    expect(computeBaseline('hrv', vals.slice(0, 10), TODAY)).toMatchObject({ status: 'building', center: null, nDays: 10 });
  });
});

describe('índice experimental de recuperação', () => {
  it('não gera pontuação sem histórico suficiente', () => {
    const f = fixtures(9, { hrv: 50, rhr: 55, sleep: 450 });
    const r = assessRecovery(TODAY, f.hrv, 'rmssd', f.hr, f.nights);
    expect(r.status).toBe('insufficient_data');
    if (r.status === 'insufficient_data') expect(r.missing.join(' ')).toMatch(/9\/14/);
  });
  it('não gera pontuação sem dados de hoje', () => {
    const f = fixtures(28, null);
    expect(assessRecovery(TODAY, f.hrv, 'rmssd', f.hr, f.nights).status).toBe('insufficient_data');
  });
  it('não gera pontuação com dado de hoje de qualidade suspeita', () => {
    const f = fixtures(28, { hrv: 50, rhr: 55, sleep: 450 });
    f.hrv[f.hrv.length - 1]!.quality = { level: 'suspect', reasons: [] };
    expect(assessRecovery(TODAY, f.hrv, 'rmssd', f.hr, f.nights).status).toBe('insufficient_data');
  });
  it('vale 50 exatamente na linha de base e reage na direção esperada', () => {
    const at = assessRecovery(TODAY, ...args(fixtures(28, { hrv: 50, rhr: 55, sleep: 450 })));
    const better = assessRecovery(TODAY, ...args(fixtures(28, { hrv: 62, rhr: 51, sleep: 500 })));
    const worse = assessRecovery(TODAY, ...args(fixtures(28, { hrv: 38, rhr: 61, sleep: 360 })));
    expect(at.status === 'scored' && at.score).toBe(50);
    expect(better.status === 'scored' && better.score).toBeGreaterThan(70);
    expect(worse.status === 'scored' && worse.score).toBeLessThan(30);
    if (worse.status === 'scored') {
      expect(worse.band).toBe('below');
      expect(worse.components.find((c) => c.key === 'resting_hr')!.z).toBeLessThan(0); // FC alta = desfavorável
    }
  });
  it('reduz a confiabilidade com HRV de método não declarado', () => {
    const f = fixtures(28, { hrv: 50, rhr: 55, sleep: 450 });
    f.hrv.forEach((h) => (h.metric = 'vendor_unspecified'));
    const r = assessRecovery(TODAY, f.hrv, 'vendor_unspecified', f.hr, f.nights);
    expect(r.status === 'scored' && r.confidence).toBe('moderate');
  });
});
const args = (f: ReturnType<typeof fixtures>) => [f.hrv, 'rmssd' as const, f.hr, f.nights] as const;

describe('pipeline completo', () => {
  const now = new Date('2026-12-06T15:00:00Z');
  const profile = { birthYear: 1994, timezone: 'America/Sao_Paulo' };

  it('com dados de demonstração: determinístico, marcado como demo e com evidências', () => {
    const d1 = generateDemoDataset(60, now);
    const d2 = generateDemoDataset(60, now);
    expect(d1.heartRate.length).toBe(d2.heartRate.length);
    const all = [...d1.heartRate, ...d1.hrv, ...d1.sleep, ...d1.activities, ...d1.oxygen, ...d1.steps];
    expect(all.every((x) => x.source === 'demo')).toBe(true);
    const a = analyze(d1, profile, now);
    expect(a.isDemo).toBe(true);
    expect(a.baselines.resting_hr.status).toBe('established');
    expect(a.hrvMetric).toBe('vendor_unspecified');
    expect(a.insights.length).toBeGreaterThan(2);
    for (const i of a.insights) expect(i.evidence.length).toBeGreaterThan(0);
    expect(JSON.stringify(a)).not.toMatch(/NaN|Infinity/);
  });

  it('sem dados: nenhuma conclusão, apenas lacunas', () => {
    const a = analyze(EMPTY_DATASET, profile, now);
    expect(a.recovery.status).toBe('insufficient_data');
    expect(a.insights.every((i) => i.kind === 'data_gap')).toBe(true);
    expect(a.isDemo).toBe(false);
  });

  it('frase "próxima da média pessoal" quando a semana está na linha de base', () => {
    const d = generateDemoDataset(60, now);
    const a = analyze(d, profile, now);
    const rhr = a.insights.find((i) => i.id === 'rhr-week')!;
    expect(rhr.text).toMatch(/frequência cardíaca em repouso/);
    expect(rhr.evidence.map((e) => e.label)).toContain('Linha de base pessoal');
  });
});

describe('necessidade de sono calculada pelo app', async () => {
  const { assessSleepNeed, sleepPerformance, recommendedSleepRange } = await import('./sleepNeed');
  const n = (day: string, min: number) => ({ day, sessionId: day, startAt: '', endAt: '', inBedMin: min, asleepMin: min, stages: null, onsetMin: 0, wakeMin: min, midpointMin: min / 2 }) as unknown as SleepNight;
  const today = '2026-12-08';
  const nightsBefore = (k: number, min: number) => Array.from({ length: k }, (_, i) => n(addDays(today, -(i + 1)), min));

  it('sem histórico: meio da faixa recomendada (adulto 8 h), sem déficit', () => {
    const nights = [n(today, 531)];
    const need = assessSleepNeed(nights, today, 35, computeBaseline('sleep_duration', [], today));
    expect(need).toMatchObject({ baseMin: 480, baseSource: 'guideline', debtMin: 0, totalMin: 480 });
    expect(sleepPerformance(531, need)).toBe(100); // 111 % limitado a 100
    expect(sleepPerformance(420, need)).toBe(88);
  });

  it('déficit das 7 noites anteriores soma 1/7, no máximo 1 h', () => {
    const nights = nightsBefore(7, 360); // 6 h/noite → 120 min de déficit por noite
    const need = assessSleepNeed(nights, today, 35, computeBaseline('sleep_duration', [], today));
    expect(need.debtMin).toBe(840);
    expect(need.debtAdjustMin).toBe(60);
    expect(need.totalMin).toBe(540);
  });

  it('com 14+ noites usa o padrão pessoal, limitado à faixa recomendada', () => {
    const nights = nightsBefore(20, 600); // 10 h habituais → limitado a 9 h
    const b = computeBaseline('sleep_duration', nights.map((x) => ({ day: x.day, value: 600 })), today);
    const need = assessSleepNeed(nights, today, 35, b);
    expect(need).toMatchObject({ baseSource: 'personal', baseMin: 540, debtMin: 0, totalMin: 540 });
  });

  it('faixa por idade (NSF 2015)', () => {
    expect(recommendedSleepRange(70)).toMatchObject({ min: 420, max: 480 });
    expect(recommendedSleepRange(null)).toMatchObject({ min: 420, max: 540 });
  });
});
