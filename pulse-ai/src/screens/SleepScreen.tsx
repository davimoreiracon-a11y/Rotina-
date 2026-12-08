import { useState } from 'react';
import { useApp } from '../state/AppState';
import { ScreenFrame } from './common';
import { EmptyState, MetricRow, Section, Segmented } from '../ui/primitives';
import { Hypnogram, STAGE_COLOR, STAGE_LABEL } from '../ui/visuals';
import { DailyBars } from '../ui/charts';
import { sleepDuration, summarizeSleep } from '../metrics/sleep';
import { addDays, dayRange } from '../metrics/time';
import { fmtClock, fmtDayShort, fmtDuration, fmtWeekday, signed } from '../lib/format';
import type { SleepStage } from '../domain/types';
import { ManualSleepSheet, RegisterButton } from './ManualEntry';

const STAGES: SleepStage[] = ['awake', 'rem', 'light', 'deep'];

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
        const goal = data.profile?.preferences.sleepGoalMinutes ?? 480;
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
                    <div className="mt-5 grid grid-cols-4 gap-2">
                      {STAGES.map((s) => (
                        <div key={s}>
                          <p className="flex items-center gap-1.5 text-[11px] text-mist-500">
                            <span className="h-1.5 w-1.5 rounded-full" style={{ background: STAGE_COLOR[s] }} />
                            {STAGE_LABEL[s]}
                          </p>
                          <p className="numeral mt-1 text-[15px] text-mist-200">{fmtDuration(last.stages![s])}</p>
                        </div>
                      ))}
                    </div>
                    <p className="mt-4 text-[12px] leading-relaxed text-mist-600">Estágios estimados pelo algoritmo do dispositivo a partir de movimento e frequência cardíaca; não equivalem a uma polissonografia.</p>
                  </>
                ) : (
                  <p className="text-[13px] text-mist-500">
                    {lastSession?.method === 'user_entry' ? 'Registro manual: sem estágios do sono.' : 'O dispositivo não forneceu estágios para esta noite.'}
                  </p>
                )}
              </div>
            </section>

            <Section label="Duração" aside={<div className="w-36"><Segmented ariaLabel="Período" value={period} onChange={setPeriod} options={[{ value: '7', label: '7 dias' }, { value: '30', label: '30 dias' }]} /></div>}>
              <DailyBars
                data={bars}
                unit=""
                reference={goal}
                fmt={(v) => `${Math.round(v / 60)}h`}
                tickFmt={days === 7 ? fmtWeekday : fmtDayShort}
              />
              <p className="mt-2 text-[12px] text-mist-500">Linha tracejada: sua meta de {fmtDuration(goal)}.</p>
            </Section>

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
