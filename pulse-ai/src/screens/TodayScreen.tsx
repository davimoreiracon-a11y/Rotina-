import { useMemo } from 'react';
import { useApp } from '../state/AppState';
import { useNav } from '../state/nav';
import { ScreenFrame, datasetIsEmpty } from './common';
import { MetricRow, Section } from '../ui/primitives';
import { RingStat, Sparkline, StageBar } from '../ui/visuals';
import { SyncBandButton } from './SyncBand';
import { RECOVERY_BAND_LABEL, type RecoveryResult } from '../intelligence/recovery';
import type { Analysis } from '../intelligence/analyze';
import { sleepPerformance } from '../intelligence/sleepNeed';
import type { Baseline } from '../intelligence/baseline';
import { sleepDuration, stageBreakdown } from '../metrics/sleep';
import { flagHeartRate } from '../metrics/heartRate';
import { dayKey } from '../metrics/time';
import { ACTIVITY_LABEL } from '../domain/types';
import { fmtClock, fmtDateTime, fmtDuration, fmtInt, fmtTime } from '../lib/format';
import { round } from '../metrics/stats';

/** Texto curto comparando um valor com a linha de base pessoal. */
export function vsBaseline(value: number, b: Baseline, fmt: (v: number) => string = (v) => `${round(v)} ${b.unit}`) {
  if (b.status !== 'established' || b.center === null || b.spread === null) return `Linha de base em construção · ${b.nDays}/${b.requiredDays} dias`;
  const d = value - b.center;
  if (Math.abs(d) <= b.spread / 2) return 'Dentro da sua faixa habitual';
  return `${fmt(Math.abs(d))} ${d > 0 ? 'acima' : 'abaixo'} da sua linha de base`;
}

/** Até quando chegaram dados da pulseira (a última leitura sincronizada). */
function LastReading({ a }: { a: Analysis }) {
  const { data } = useApp();
  const last = useMemo(() => {
    const ds = data.dataset;
    let max = '';
    for (const m of ds.heartRate) if (m.source !== 'manual' && m.measuredAt > max) max = m.measuredAt;
    for (const m of ds.oxygen) if (m.source !== 'manual' && m.measuredAt > max) max = m.measuredAt;
    for (const s of ds.steps) if (s.source !== 'manual' && s.startAt > max) max = s.startAt;
    return max || null;
  }, [data.dataset]);
  if (!last) return null;
  const isToday = dayKey(last, a.tz) === a.today;
  return (
    <p className={`mt-1.5 text-center text-[12px] ${isToday ? 'text-mist-500' : 'text-amber-400'}`}>
      {isToday ? `Dados da pulseira até hoje, ${fmtTime(last, a.tz)}` : `Sem dados de hoje · última leitura em ${fmtDateTime(last, a.tz)}. Sincronize no notebook.`}
    </p>
  );
}

export default function TodayScreen() {
  const { data } = useApp();
  const { go } = useNav();
  return (
    <ScreenFrame title="Hoje" isEmpty={datasetIsEmpty}>
      {(a) => {
        const rec = a.recovery;
        const hrToday = a.hr.find((d) => d.day === a.today);
        const hrvToday = a.hrv.find((d) => d.day === a.today);
        const night = a.nights.find((n) => n.day === a.today);
        const stepsToday = a.steps.find((s) => s.day === a.today);
        const actsToday = a.activities.filter((x) => x.day === a.today);
        const top = a.insights.filter((i) => i.kind === 'observation').slice(0, 2);
        return (
          <>
            <div className="px-5 pb-1">
              <SyncBandButton />
              <LastReading a={a} />
            </div>
            <SummaryRings a={a} go={go} />
            <div className="mx-auto mt-4 max-w-[36ch] px-5 text-center">
              {rec.status === 'insufficient_data' && <p className="text-[13px] text-mist-400">{rec.missing[0]}</p>}
              <button onClick={() => go('inteligencia')} className="tap mt-1 text-[13px] font-medium text-pulse-400">
                {rec.status === 'scored' ? 'Como a recuperação foi calculada' : 'O que falta para calcular a recuperação'}
              </button>
            </div>

            {night && stageBreakdown(night) && (
              <Section label="Última noite" aside={<button onClick={() => go('sono')} className="tap text-[12px] font-medium text-pulse-400">Ver estudo do sono</button>}>
                <StageBar minutes={night.stages!} fmt={fmtDuration} />
                <p className="mt-3 text-[12px] text-mist-500">
                  Profundo {stageBreakdown(night)!.share.deep}% · REM {stageBreakdown(night)!.share.rem}% · Leve {stageBreakdown(night)!.share.light}% do tempo dormindo
                </p>
              </Section>
            )}

            <Section label="Sinais de hoje">
              <MetricRow
                label="FC de repouso"
                value={hrToday?.resting?.bpm ?? '—'}
                unit={hrToday?.resting ? 'bpm' : undefined}
                tone={hrToday?.resting ? 'neutral' : 'muted'}
                quality={hrToday?.quality.level}
                context={hrToday?.resting ? `${hrToday.resting.estimated ? 'Estimada · ' : ''}${vsBaseline(hrToday.resting.bpm, a.baselines.resting_hr)}` : 'Sem leituras suficientes hoje'}
                onClick={() => go('saude')}
              />
              <MetricRow
                label="HRV"
                value={hrvToday?.ms ?? '—'}
                unit={hrvToday?.ms ? 'ms' : undefined}
                tone={hrvToday?.ms ? 'neutral' : 'muted'}
                quality={hrvToday?.quality.level}
                context={hrvToday?.ms ? vsBaseline(hrvToday.ms, a.baselines.hrv) : 'Sem leituras de HRV hoje'}
                onClick={() => go('saude')}
              />
              <MetricRow
                label="Sono"
                value={night ? fmtDuration(sleepDuration(night)) : '—'}
                tone={night ? 'neutral' : 'muted'}
                context={night ? `${fmtClock(night.onsetMin)} – ${fmtClock(night.wakeMin)} · ${vsBaseline(sleepDuration(night), a.baselines.sleep_duration, fmtDuration)}` : 'Nenhuma noite registrada'}
                onClick={() => go('sono')}
              />
              <MetricRow
                label="Passos"
                value={stepsToday ? fmtInt(stepsToday.steps) : '—'}
                tone={stepsToday ? 'neutral' : 'muted'}
                context={stepsToday ? 'Acumulado desde a meia-noite' : 'Sem contagem de passos hoje'}
                onClick={() => go('atividade')}
              />
              <MetricRow
                label="Calorias"
                value={stepsToday?.deviceEnergyKcal != null ? fmtInt(stepsToday.deviceEnergyKcal) : '—'}
                unit={stepsToday?.deviceEnergyKcal != null ? 'kcal' : undefined}
                tone={stepsToday?.deviceEnergyKcal != null ? 'neutral' : 'muted'}
                context={stepsToday?.deviceEnergyKcal != null ? 'Calculadas pela pulseira · acumulado desde a meia-noite' : 'A pulseira ainda não enviou calorias hoje'}
                onClick={() => go('atividade')}
              />
              <MetricRow
                label="Atividade"
                value={actsToday.length ? fmtDuration(actsToday.reduce((s, x) => s + x.durationMin, 0)) : '—'}
                tone={actsToday.length ? 'neutral' : 'muted'}
                context={actsToday.length ? actsToday.map((x) => ACTIVITY_LABEL[x.type]).join(' · ') : 'Nenhuma atividade registrada hoje'}
                onClick={() => go('atividade')}
              />
            </Section>

            <HeartToday today={a.today} tz={a.tz} samples={data.dataset.heartRate} summary={hrToday} />

            {top.length > 0 && (
              <Section label="Observações">
                <div className="space-y-4">
                  {top.map((i) => (
                    <button key={i.id} onClick={() => go('inteligencia')} className="tap block w-full text-left">
                      <p className="text-[15px] leading-relaxed text-mist-100">{i.text}</p>
                      <p className="mt-1 text-[12px] text-mist-500">{i.evidence.map((e) => `${e.label}: ${e.value}`).join(' · ')}</p>
                    </button>
                  ))}
                </div>
              </Section>
            )}
          </>
        );
      }}
    </ScreenFrame>
  );
}

function HeartToday({ today, tz, samples, summary }: { today: string; tz: string; samples: ReturnType<typeof useApp>['data']['dataset']['heartRate']; summary?: { mean: number | null; min: number | null; max: number | null; n: number; discarded: number } }) {
  const points = useMemo(() => {
    const todays = samples.filter((m) => dayKey(m.measuredAt, tz) === today);
    const bad = new Set(flagHeartRate(todays).map((f) => f.id));
    return todays
      .filter((m) => !bad.has(m.id))
      .map((m) => ({ t: Date.parse(m.measuredAt), v: m.bpm }))
      .sort((x, y) => x.t - y.t);
  }, [samples, today, tz]);
  if (!summary || points.length < 2) return null;
  return (
    <Section label="Frequência cardíaca · hoje" aside={<span className="text-[12px] text-mist-500">{summary.n} leituras</span>}>
      <Sparkline points={points} />
      <div className="mt-3 grid grid-cols-3 text-[12px] text-mist-500">
        <span>
          Mín <span className="numeral text-mist-300">{summary.min}</span>
        </span>
        <span className="text-center">
          Média <span className="numeral text-mist-300">{summary.mean}</span>
        </span>
        <span className="text-right">
          Máx <span className="numeral text-mist-300">{summary.max}</span>
        </span>
      </div>
      {summary.discarded > 0 && <p className="mt-2 text-[12px] text-mist-600">{summary.discarded} leitura(s) inconsistente(s) desconsiderada(s).</p>}
    </Section>
  );
}

const RECOVERY_COLOR: Record<'above' | 'near' | 'below', string> = { above: '#3dba78', near: '#e3b65f', below: '#e07a6f' };
const SLEEP_COLOR = '#7fa8e0';
const ENERGY_COLOR = '#e8925a';

function recoveryCaption(rec: RecoveryResult, a: Analysis) {
  if (rec.status === 'scored') return RECOVERY_BAND_LABEL[rec.band];
  const b = a.baselines.hrv;
  return b.status === 'established' ? 'Dados de hoje insuficientes' : `Aprendendo · ${b.nDays}/${b.requiredDays} dias`;
}

/** Topo da tela Hoje: Sono · Recuperação · Calorias. */
function SummaryRings({ a, go }: { a: Analysis; go: ReturnType<typeof useNav>['go'] }) {
  const rec = a.recovery;
  const night = a.nights.find((n) => n.day === a.today);
  const slept = night ? sleepDuration(night) : null;
  const need = a.sleepNeed;
  const sleepPct = slept !== null ? sleepPerformance(slept, need) : null;
  const kcal = a.steps.find((s) => s.day === a.today)?.deviceEnergyKcal ?? null;
  return (
    <div className="px-4 pt-3">
      <div className="flex items-start justify-between gap-2">
        <RingStat
          label="Sono"
          value={sleepPct !== null ? `${sleepPct}%` : '—'}
          fraction={sleepPct !== null ? sleepPct / 100 : null}
          color={SLEEP_COLOR}
          caption={slept !== null ? `${fmtDuration(slept)} de ${fmtDuration(need.totalMin)}` : 'Nenhuma noite registrada'}
          ariaLabel={slept !== null ? `Sono: ${fmtDuration(slept)}, ${sleepPct}% da necessidade estimada de ${fmtDuration(need.totalMin)}` : 'Sono: nenhuma noite registrada'}
          onClick={() => go('sono')}
        />
        <RingStat
          label="Recuperação"
          value={rec.status === 'scored' ? String(rec.score) : '—'}
          fraction={rec.status === 'scored' ? rec.score / 100 : null}
          color={rec.status === 'scored' ? RECOVERY_COLOR[rec.band] : '#3dba78'}
          caption={recoveryCaption(rec, a)}
          ariaLabel={rec.status === 'scored' ? `Índice experimental de recuperação: ${rec.score} de 100` : 'Recuperação: dados insuficientes'}
          onClick={() => go('inteligencia')}
        />
        <RingStat
          label="Calorias"
          value={kcal !== null ? fmtInt(kcal) : '—'}
          unit={kcal !== null ? 'kcal' : undefined}
          fraction={kcal !== null ? 1 : null}
          color={ENERGY_COLOR}
          caption={kcal === null ? 'Sem dados da pulseira hoje' : 'Gastas hoje, desde 00h'}
          ariaLabel={kcal !== null ? `Calorias: ${kcal} kcal hoje, calculadas pela pulseira` : 'Calorias: sem dados da pulseira hoje'}
          onClick={() => go('atividade')}
        />
      </div>
      <p className="mx-auto mt-4 max-w-[40ch] text-center text-[11px] leading-snug text-mist-600">
        Sono em % da necessidade calculada pelo app · recuperação é um índice experimental do Pulse AI · calorias calculadas pela pulseira. Nenhum deles é medida clínica.
      </p>
    </div>
  );
}
