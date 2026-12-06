import { ACTIVITY_LABEL, HRV_METRIC_LABEL, type HrvMetric } from '../domain/types';
import type { DailyHeartRate } from '../metrics/heartRate';
import type { DailyHrv } from '../metrics/hrv';
import { sleepDuration, type SleepNight } from '../metrics/sleep';
import { mean, round } from '../metrics/stats';
import { addDays, type DayKey } from '../metrics/time';
import { computeBaseline, type Baseline } from './baseline';
import type { SleepIntelligence } from './sleepIntel';
import type { TrainingIntelligence } from './trainingIntel';
import { fmtDayShort, fmtDec, fmtDuration } from '../lib/format';

export interface Evidence {
  label: string;
  value: string;
  detail?: string;
}

export interface Insight {
  id: string;
  domain: 'heart' | 'hrv' | 'sleep' | 'training' | 'data';
  kind: 'observation' | 'data_gap';
  title: string;
  text: string;
  evidence: Evidence[];
}

interface Input {
  today: DayKey;
  hr: readonly DailyHeartRate[];
  hrv: readonly DailyHrv[];
  hrvMetric: HrvMetric | null;
  nights: readonly SleepNight[];
  sleepIntel: SleepIntelligence;
  training: TrainingIntelligence;
}

const baselineEvidence = (b: Baseline, fmt: (v: number) => string): Evidence => ({
  label: 'Linha de base pessoal',
  value: `${fmt(b.center!)} (± ${fmt(b.spread!)})`,
  detail: `Mediana de ${b.nDays} dias entre ${fmtDayShort(b.from)} e ${fmtDayShort(b.to)}`,
});

/**
 * Compara a média dos últimos 7 dias com a linha de base dos 28 dias anteriores
 * a essa semana. "Próximo" = diferença ≤ metade da dispersão pessoal.
 */
function weeklyComparison(
  daily: readonly { day: DayKey; value: number | null }[],
  metric: 'resting_hr' | 'hrv' | 'sleep_duration',
  today: DayKey,
) {
  const week = daily.filter((d) => d.day > addDays(today, -7) && d.day <= today && d.value !== null);
  const baseline = computeBaseline(metric, daily, addDays(today, -6));
  if (week.length < 3 || baseline.status !== 'established') return { baseline, week: null };
  const avg = mean(week.map((d) => d.value!))!;
  const delta = avg - baseline.center!;
  const position = Math.abs(delta) <= baseline.spread! / 2 ? 'near' : delta > 0 ? 'above' : 'below';
  return { baseline, week: { avg, delta, n: week.length, position } as const };
}

export function generateInsights(i: Input): Insight[] {
  const out: Insight[] = [];
  const bpm = (v: number) => `${round(v)} bpm`;
  const ms = (v: number) => `${round(v)} ms`;

  // Frequência cardíaca de repouso
  const rhr = weeklyComparison(i.hr.map((d) => ({ day: d.day, value: d.resting?.bpm ?? null })), 'resting_hr', i.today);
  if (rhr.week) {
    const { avg, delta, n, position } = rhr.week;
    out.push({
      id: 'rhr-week',
      domain: 'heart',
      kind: 'observation',
      title: 'FC de repouso',
      text:
        position === 'near'
          ? 'Sua frequência cardíaca em repouso permaneceu próxima da sua média pessoal nesta semana.'
          : `Sua frequência cardíaca em repouso ficou ${round(Math.abs(delta))} bpm ${position === 'above' ? 'acima' : 'abaixo'} da sua média pessoal nesta semana. Variações assim são comuns e podem ter várias causas.`,
      evidence: [{ label: 'Média dos últimos 7 dias', value: bpm(avg), detail: `${n} dias com dados` }, baselineEvidence(rhr.baseline, bpm)],
    });
  } else {
    out.push(gap('rhr-gap', 'heart', 'FC de repouso', rhr.baseline, 'dias'));
  }

  // HRV — somente a métrica predominante
  if (i.hrvMetric) {
    const h = weeklyComparison(i.hrv.map((d) => ({ day: d.day, value: d.ms })), 'hrv', i.today);
    if (h.week) {
      const { avg, delta, n, position } = h.week;
      out.push({
        id: 'hrv-week',
        domain: 'hrv',
        kind: 'observation',
        title: 'HRV',
        text:
          position === 'near'
            ? 'Sua HRV ficou dentro da sua faixa habitual nesta semana.'
            : `Sua HRV ficou ${round(Math.abs(delta))} ms ${position === 'above' ? 'acima' : 'abaixo'} da sua média pessoal nesta semana.`,
        evidence: [
          { label: 'Mediana dos últimos 7 dias', value: ms(avg), detail: `${n} dias com dados` },
          baselineEvidence(h.baseline, ms),
          { label: 'Método', value: HRV_METRIC_LABEL[i.hrvMetric], detail: 'Comparações usam apenas esta métrica.' },
        ],
      });
    } else out.push(gap('hrv-gap', 'hrv', 'HRV', h.baseline, 'dias'));
  }

  // Sono
  const s = weeklyComparison(i.nights.map((n) => ({ day: n.day, value: sleepDuration(n) })), 'sleep_duration', i.today);
  if (s.week) {
    const { avg, delta, n, position } = s.week;
    out.push({
      id: 'sleep-week',
      domain: 'sleep',
      kind: 'observation',
      title: 'Duração do sono',
      text:
        position === 'near'
          ? 'Seu tempo de sono ficou próximo da sua média recente.'
          : `Seu tempo de sono ficou ${position === 'above' ? 'acima' : 'abaixo'} da sua média recente, em ${fmtDuration(Math.abs(delta))} por noite.`,
      evidence: [{ label: 'Média dos últimos 7 dias', value: fmtDuration(avg), detail: `${n} noites` }, baselineEvidence(s.baseline, fmtDuration)],
    });
  } else out.push(gap('sleep-gap', 'sleep', 'Duração do sono', s.baseline, 'noites'));

  const reg = i.sleepIntel;
  if (reg.regularityDeltaMin !== null && reg.last7.regularity && reg.previous28.regularity) {
    const d = reg.regularityDeltaMin;
    out.push({
      id: 'sleep-regularity',
      domain: 'sleep',
      kind: 'observation',
      title: 'Regularidade do sono',
      text:
        Math.abs(d) < 10
          ? 'Seus horários de sono mantiveram a regularidade habitual.'
          : d < 0
            ? 'Seus horários de sono ficaram mais regulares nesta semana.'
            : 'Seus horários de sono variaram mais do que o habitual nesta semana.',
      evidence: [
        { label: 'Variação do ponto médio (7 dias)', value: `± ${reg.last7.regularity.midpointSdMin} min`, detail: `${reg.last7.regularity.nights} noites` },
        { label: 'Variação habitual (28 dias anteriores)', value: `± ${reg.previous28.regularity.midpointSdMin} min`, detail: `${reg.previous28.regularity.nights} noites` },
      ],
    });
  }

  // Treino
  const t = i.training;
  if (t.weeklyAvgPrev28 && (t.last7.sessions > 0 || t.weeklyAvgPrev28.sessions > 0)) {
    const diff = t.last7.sessions - t.weeklyAvgPrev28.sessions;
    out.push({
      id: 'training-frequency',
      domain: 'training',
      kind: 'observation',
      title: 'Frequência de treino',
      text:
        Math.abs(diff) < 1
          ? 'Sua frequência de atividades está alinhada com as semanas anteriores.'
          : `Você registrou ${diff > 0 ? 'mais' : 'menos'} atividades nesta semana do que a sua média recente.`,
      evidence: [
        { label: 'Últimos 7 dias', value: `${t.last7.sessions} sessões · ${fmtDuration(t.last7.minutes)}` },
        { label: 'Média semanal anterior (4 semanas)', value: `${fmtDec(t.weeklyAvgPrev28.sessions)} sessões · ${fmtDuration(t.weeklyAvgPrev28.minutes)}` },
      ],
    });
  }
  for (const tr of t.hrTrends) {
    if (Math.abs(tr.bpmPerSession) < 1) continue;
    out.push({
      id: `hr-trend-${tr.type}`,
      domain: 'training',
      kind: 'observation',
      title: `FC em ${ACTIVITY_LABEL[tr.type].toLowerCase()}`,
      text: `Sua FC média em ${ACTIVITY_LABEL[tr.type].toLowerCase()} vem ${tr.bpmPerSession > 0 ? 'subindo' : 'caindo'} cerca de ${fmtDec(Math.abs(tr.bpmPerSession))} bpm por sessão. A intensidade das sessões influencia esse número.`,
      evidence: [{ label: 'Sessões analisadas', value: String(tr.sessions), detail: 'Regressão linear da FC média por sessão' }],
    });
  }
  return out;
}

function gap(id: string, domain: Insight['domain'], title: string, b: Baseline, unit: string): Insight {
  return {
    id,
    domain,
    kind: 'data_gap',
    title,
    text: `Ainda não há dados suficientes para comparar ${title.toLowerCase()} com a sua linha de base.`,
    evidence: [{ label: 'Histórico disponível', value: `${b.nDays} de ${b.requiredDays} ${unit}`, detail: `Janela de ${fmtDayShort(b.from)} a ${fmtDayShort(b.to)}` }],
  };
}
