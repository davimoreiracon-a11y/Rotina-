import { sleepPerformance } from '../intelligence/sleepNeed';
import { useState } from 'react';
import { useApp } from '../state/AppState';
import { ScreenFrame } from './common';
import { EmptyState, MetricRow, Section, Segmented } from '../ui/primitives';
import { Hypnogram, STAGE_COLOR, STAGE_LABEL } from '../ui/visuals';
import { DailyBars, StageBars } from '../ui/charts';
import { sleepDuration, stageBreakdown, summarizeSleep, summarizeStages, TYPICAL_STAGE_SHARE, type AsleepStage, type SleepNight } from '../metrics/sleep';
import { addDays, dayRange } from '../metrics/time';
import { fmtClock, fmtDayShort, fmtDuration, fmtWeekday, signed } from '../lib/format';
import { ManualSleepSheet, RegisterButton } from './ManualEntry';


export default function SleepScreen() {
  const { data } = useApp();
  const [period, setPeriod] = useState<'7' | '30'>('7');
  const [adding, setAdding] = useState(false);
  return (
    <>
    <ManualSleepSheet open={adding} onClose={() => setAdding(false)} />
    <ScreenFrame title="Sono" isEmpty={(a) => a.nights.length === 0} emptyAction={<RegisterButton label="Registrar sono manualmente" onClick={() => setAdding(true)} />}>
      {(a) => {
        const days = Number(period);
        const from = addDays(a.today, -(days - 1));
        const inPeriod = a.nights.filter((n) => n.day >= from);
        const summary = summarizeSleep(inPeriod);
        const last = a.nights[a.nights.length - 1]!;
        const lastSession = data.dataset.sleep.find((s) => s.id === last.sessionId);
        const need = a.sleepNeed;
        const byDay = new Map(a.nights.map((n) => [n.day, n]));
        const bars = dayRange(from, a.today).map((d) => ({ day: d, value: byDay.has(d) ? sleepDuration(byDay.get(d)!) : null }));
        const si = a.sleepIntel;
        return (
          <>
            <section className="px-5">
              <p className="label">{last.day === a.today ? 'Última noite' : `Noite de ${fmtDayShort(last.day)}`}</p>
              <p className="numeral mt-2 text-[52px] font-extralight leading-none">{fmtDuration(sleepDuration(last))}</p>
              <p className="mt-2 text-[14px] text-mist-400">
                {fmtClock(last.onsetMin)} – {fmtClock(last.wakeMin)}
                {last.asleepMin !== null && <span className="text-mist-500"> · {fmtDuration(last.inBedMin)} na cama</span>}
              </p>
              <div className="mt-6">
                {last.stages && lastSession?.stages.length ? (
                  <>
                    <Hypnogram night={last} stages={lastSession.stages} />
                    <StageTable night={last} />
                    <p className="mt-4 text-[12px] leading-relaxed text-mist-600">Estágios estimados pelo algoritmo do dispositivo a partir de movimento e frequência cardíaca; não equivalem a uma polissonografia.</p>
                  </>
                ) : (
                  <p className="text-[13px] text-mist-500">
                    {lastSession?.method === 'user_entry' ? 'Registro manual: sem estágios do sono.' : 'O dispositivo não forneceu estágios para esta noite.'}
                  </p>
                )}
              </div>
            </section>

            <Section label="Necessidade de sono" aside={<span className="text-[12px] text-mist-500">calculada pelo app</span>}>
              <div className="flex items-baseline justify-between">
                <p className="numeral text-[32px] font-extralight leading-none">{fmtDuration(need.totalMin)}</p>
                <p className="text-[14px] text-mist-400">
                  Desempenho <span className="numeral text-mist-100">{sleepPerformance(sleepDuration(last), need)}%</span>
                </p>
              </div>
              <div className="mt-4 space-y-1.5 text-[13px] text-mist-400">
                <p className="flex justify-between">
                  <span>{need.baseSource === 'personal' ? 'Seu padrão (mediana de 28 dias)' : 'Referência para a sua idade'}</span>
                  <span className="numeral text-mist-200">{fmtDuration(need.baseMin)}</span>
                </p>
                <p className="flex justify-between">
                  <span>Compensação de déficit · {need.nightsForDebt} noite(s) anteriores</span>
                  <span className="numeral text-mist-200">+{fmtDuration(need.debtAdjustMin)}</span>
                </p>
              </div>
              <p className="mt-3 text-[12px] leading-relaxed text-mist-600">
                {need.baseSource === 'personal'
                  ? `Base: sua duração habitual, mantida dentro da faixa recomendada (${need.range.label}).`
                  : `Até ter 14 noites, a base é o meio da faixa recomendada pela National Sleep Foundation (${need.range.label}). Depois, passa a ser o seu padrão.`}{' '}
                Déficit das últimas 7 noites: {fmtDuration(need.debtMin)}; o app soma 1/7 dele (no máximo 1 h). Estimativa experimental, não é medida clínica.
              </p>
            </Section>

            <Section label="Duração" aside={<div className="w-36"><Segmented ariaLabel="Período" value={period} onChange={setPeriod} options={[{ value: '7', label: 'Semanal' }, { value: '30', label: 'Mensal' }]} /></div>}>
              <DailyBars
                data={bars}
                unit=""
                reference={need.totalMin}
                fmt={(v) => `${Math.round(v / 60)}h`}
                tickFmt={days === 7 ? fmtWeekday : fmtDayShort}
              />
              <p className="mt-2 text-[12px] text-mist-500">Linha tracejada: sua necessidade de sono estimada ({fmtDuration(need.totalMin)}).</p>
            </Section>

            <StagesOverPeriod nights={inPeriod} from={from} today={a.today} days={days} />

            <Section label={`Horários · ${days} dias`}>
              {summary.nights === 0 ? (
                <EmptyState title="Sem noites no período" />
              ) : (
                <>
                  <MetricRow label="Média de sono" value={fmtDuration(summary.avgDurationMin!)} context={`${summary.nights} noites registradas`} />
                  <MetricRow label="Horário médio de dormir" value={fmtClock(summary.avgOnsetMin!)} />
                  <MetricRow label="Horário médio de acordar" value={fmtClock(summary.avgWakeMin!)} />
                  <MetricRow
                    label="Regularidade"
                    value={summary.regularity ? `± ${summary.regularity.midpointSdMin}` : '—'}
                    unit={summary.regularity ? 'min' : undefined}
                    tone={summary.regularity ? 'neutral' : 'muted'}
                    context={summary.regularity ? 'Variação do ponto médio do sono entre as noites. Menor = mais regular.' : 'São necessárias ao menos 5 noites no período.'}
                  />
                </>
              )}
            </Section>

            <Section label="Tendência">
              <MetricRow
                label="Últimos 7 dias vs. 4 semanas anteriores"
                value={si.durationDeltaMin !== null ? signed(si.durationDeltaMin) : '—'}
                unit={si.durationDeltaMin !== null ? 'min' : undefined}
                tone={si.durationDeltaMin !== null ? 'neutral' : 'muted'}
                context={si.durationDeltaMin !== null ? 'Diferença na duração média por noite' : 'Histórico ainda insuficiente para comparar'}
              />
              <MetricRow
                label="Tendência semanal"
                value={si.weeklyTrendMinPerWeek !== null ? signed(si.weeklyTrendMinPerWeek) : '—'}
                unit={si.weeklyTrendMinPerWeek !== null ? 'min/sem' : undefined}
                tone={si.weeklyTrendMinPerWeek !== null ? 'neutral' : 'muted'}
                context="Inclinação da duração média ao longo de 4 semanas"
              />
            </Section>

            <Section label="Histórico" aside={<RegisterButton onClick={() => setAdding(true)} />}>
              <ul>
                {[...inPeriod].reverse().map((n) => (
                  <li key={n.sessionId} className="hairline flex items-center justify-between py-3 first:border-t-0">
                    <span className="text-[14px] text-mist-300">
                      {fmtWeekday(n.day)}, {fmtDayShort(n.day)}
                    </span>
                    <span className="text-[13px] text-mist-500">
                      {fmtClock(n.onsetMin)}–{fmtClock(n.wakeMin)} <span className="numeral ml-2 text-[15px] text-mist-100">{fmtDuration(sleepDuration(n))}</span>
                    </span>
                  </li>
                ))}
              </ul>
            </Section>
          </>
        );
      }}
    </ScreenFrame>
    </>
  );
}

const ASLEEP: AsleepStage[] = ['deep', 'rem', 'light'];

function shareStatus(k: AsleepStage, pct: number) {
  const r = TYPICAL_STAGE_SHARE[k];
  if (pct < r.min) return { text: 'abaixo da faixa típica', cls: 'text-amber-400' };
  if (pct > r.max) return { text: 'acima da faixa típica', cls: 'text-mist-300' };
  return { text: 'dentro da faixa típica', cls: 'text-pulse-400' };
}

/** Estágios de uma noite: minutos, % do sono e comparação com a faixa típica de adultos. */
function StageTable({ night }: { night: SleepNight }) {
  const b = stageBreakdown(night);
  if (!b) return null;
  return (
    <div className="mt-5">
      {ASLEEP.map((k) => {
        const st = shareStatus(k, b.share[k]);
        const r = TYPICAL_STAGE_SHARE[k];
        return (
          <div key={k} className="hairline py-2.5 first:border-t-0">
            <div className="flex items-baseline justify-between">
              <span className="flex items-center gap-2 text-[14px] text-mist-200">
                <span className="h-2 w-2 rounded-full" style={{ background: STAGE_COLOR[k] }} />
                {STAGE_LABEL[k]}
              </span>
              <span className="text-[13px] text-mist-500">
                <span className="numeral text-[16px] text-mist-100">{fmtDuration(b.minutes[k])}</span> · {b.share[k]}%
              </span>
            </div>
            <div className="relative mt-2 h-1.5 w-full rounded-full bg-ink-700">
              <span className="absolute h-full rounded-full bg-white/10" style={{ left: `${r.min}%`, width: `${r.max - r.min}%` }} />
              <span className="absolute h-full rounded-full" style={{ width: `${Math.min(100, b.share[k])}%`, background: STAGE_COLOR[k], opacity: 0.9 }} />
            </div>
            <p className="mt-1 text-[11px] text-mist-600">
              Típico: {r.min}–{r.max}% do sono · <span className={st.cls}>{st.text}</span>
            </p>
          </div>
        );
      })}
      <div className="hairline flex items-baseline justify-between py-2.5">
        <span className="flex items-center gap-2 text-[14px] text-mist-200">
          <span className="h-2 w-2 rounded-full" style={{ background: STAGE_COLOR.awake }} />
          {STAGE_LABEL.awake}
        </span>
        <span className="numeral text-[16px] text-mist-100">{fmtDuration(b.minutes.awake)}</span>
      </div>
    </div>
  );
}

/** Estágios noite a noite no período + médias. */
function StagesOverPeriod({ nights, from, today, days }: { nights: SleepNight[]; from: string; today: string; days: number }) {
  const sum = summarizeStages(nights);
  if (sum.nights === 0) return null;
  const by = new Map(nights.map((n) => [n.day, n]));
  const data = dayRange(from, today).map((day) => {
    const st = by.get(day)?.stages ?? null;
    return { day, deep: st?.deep ?? null, light: st?.light ?? null, rem: st?.rem ?? null, awake: st?.awake ?? null };
  });
  return (
    <Section label={`Estágios · ${days === 7 ? 'semana' : 'mês'}`} aside={<span className="text-[12px] text-mist-500">{sum.nights} noite(s) com estágios</span>}>
      <StageBars data={data} colors={STAGE_COLOR} labels={STAGE_LABEL} tickFmt={days === 7 ? fmtWeekday : fmtDayShort} />
      <div className="mt-4">
        {ASLEEP.map((k) => {
          const st = shareStatus(k, sum.avgShare![k]);
          return (
            <MetricRow
              key={k}
              label={`${STAGE_LABEL[k]} · média`}
              value={fmtDuration(sum.avgMinutes![k])}
              context={`${sum.avgShare![k]}% do sono · típico ${TYPICAL_STAGE_SHARE[k].min}–${TYPICAL_STAGE_SHARE[k].max}% · ${st.text}`}
            />
          );
        })}
        <MetricRow label="Acordado · média" value={fmtDuration(sum.avgMinutes!.awake)} context="Tempo acordado dentro do período de sono" />
      </div>
      <p className="mt-2 text-[12px] leading-relaxed text-mist-600">
        Faixas típicas de adultos saudáveis medidas em laboratório do sono; variam com a idade. A pulseira estima os estágios por movimento e frequência cardíaca, então use a comparação como referência, não como diagnóstico.
      </p>
    </Section>
  );
}
