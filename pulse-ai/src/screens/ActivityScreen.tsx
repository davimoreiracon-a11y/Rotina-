import { useMemo, useState } from 'react';
import { useApp } from '../state/AppState';
import { ScreenFrame } from './common';
import { EmptyState, MetricRow, Pill, Section, Segmented, Sheet } from '../ui/primitives';
import { DailyBars, HourlyBars } from '../ui/charts';
import { IconPlus } from '../ui/icons';
import { ACTIVITY_LABEL, SOURCE_LABEL, type ActivityType } from '../domain/types';
import { DEVICE_ENERGY_LABEL, ENERGY_METHOD_LABEL, LOAD_METHOD_LABEL, type ActivitySummary } from '../metrics/activity';
import { addDays, dayKey, dayRange, minuteOfDay } from '../metrics/time';
import { fmtDayShort, fmtDec, fmtDuration, fmtInt, fmtTime, fmtWeekday, localInputValue } from '../lib/format';
import type { Analysis } from '../intelligence/analyze';

const TYPES: ActivityType[] = ['boxing', 'strength', 'running', 'walking', 'other'];

export default function ActivityScreen() {
  const [filter, setFilter] = useState<ActivityType | 'all'>('all');
  const [period, setPeriod] = useState<'dia' | 'semana' | 'mes'>('dia');
  const [adding, setAdding] = useState(false);
  const [detail, setDetail] = useState<ActivitySummary | null>(null);
  return (
    <ScreenFrame title="Atividade">
      {(a) => {
        const list = a.activities.filter((x) => filter === 'all' || x.type === filter);
        const groups = new Map<string, ActivitySummary[]>();
        for (const x of list) groups.set(x.day, [...(groups.get(x.day) ?? []), x]);
        return (
          <>
            <div className="px-5">
              <Segmented
                ariaLabel="Período"
                value={period}
                onChange={setPeriod}
                options={[
                  { value: 'dia', label: 'Diário' },
                  { value: 'semana', label: 'Semanal' },
                  { value: 'mes', label: 'Mensal' },
                ]}
              />
            </div>
            {period === 'dia' ? <ActivityDay a={a} /> : <ActivityPeriod a={a} days={period === 'semana' ? 7 : 30} />}

            <Section
              label="Histórico"
              aside={
                <button onClick={() => setAdding(true)} className="tap -mr-1 flex items-center gap-1 text-[13px] font-medium text-pulse-400">
                  <IconPlus width={16} height={16} /> Registrar
                </button>
              }
            >
              <div className="-mx-5 mb-3 flex gap-2 overflow-x-auto px-5 pb-1 [scrollbar-width:none]">
                <Pill active={filter === 'all'} onClick={() => setFilter('all')}>
                  Todas
                </Pill>
                {TYPES.map((ty) => (
                  <Pill key={ty} active={filter === ty} onClick={() => setFilter(ty)}>
                    {ACTIVITY_LABEL[ty]}
                  </Pill>
                ))}
              </div>
              {list.length === 0 ? (
                <EmptyState title={filter === 'all' ? 'Nenhuma atividade registrada' : `Nenhuma sessão de ${ACTIVITY_LABEL[filter].toLowerCase()}`}>
                  Registre boxe, musculação, corrida ou caminhada para acompanhar frequência e carga.
                </EmptyState>
              ) : (
                <div>
                  {[...groups].slice(0, 30).map(([day, acts]) => (
                    <div key={day} className="mb-2">
                      <p className="pb-1 pt-3 text-[12px] text-mist-500">
                        {day === a.today ? 'Hoje' : `${fmtWeekday(day)}, ${fmtDayShort(day)}`}
                      </p>
                      {acts.map((x) => (
                        <button key={x.id} onClick={() => setDetail(x)} className="tap hairline flex w-full items-center justify-between py-3 text-left first:border-t-0">
                          <div>
                            <p className="text-[15px] text-mist-100">{ACTIVITY_LABEL[x.type]}</p>
                            <p className="text-[12px] text-mist-500">
                              {fmtTime(x.startAt, a.tz)}
                              {x.avgHr !== null && ` · FC média ${x.avgHr}`}
                              {x.load && ` · carga ${x.load.value}`}
                              {x.energy && ` · ~${fmtInt(x.energy.kcal)} kcal`}
                            </p>
                          </div>
                          <span className="numeral text-[17px] text-mist-200">{fmtDuration(x.durationMin)}</span>
                        </button>
                      ))}
                    </div>
                  ))}
                </div>
              )}
            </Section>

            <AddActivitySheet open={adding} onClose={() => setAdding(false)} />
            <ActivityDetail a={a} activity={detail} onClose={() => setDetail(null)} />
          </>
        );
      }}
    </ScreenFrame>
  );
}

const kFmt = (v: number) => (v >= 1000 ? `${(v / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}k` : String(Math.round(v)));

/** Diário: só o dia de hoje, sem tabelas. */
function ActivityDay({ a }: { a: Analysis }) {
  const { data } = useApp();
  const today = a.steps.find((s) => s.day === a.today);
  const { hourly, distanceM } = useMemo(() => {
    const steps = new Array<number | null>(24).fill(null);
    let dist = 0;
    let hasDist = false;
    for (const s of data.dataset.steps) {
      if (dayKey(s.startAt, a.tz) !== a.today) continue;
      const h = Math.floor(minuteOfDay(s.startAt, a.tz) / 60);
      steps[h] = (steps[h] ?? 0) + s.steps;
      if (s.distanceM != null) {
        dist += s.distanceM;
        hasDist = true;
      }
    }
    return { hourly: steps.map((value, hour) => ({ hour, value })), distanceM: hasDist ? dist : null };
  }, [data.dataset.steps, a.tz, a.today]);
  const sessions = a.activities.filter((x) => x.day === a.today);
  const minutes = sessions.reduce((m, x) => m + x.durationMin, 0);
  return (
    <>
      <section className="px-5 pt-5">
        <p className="label">Passos hoje</p>
        <p className="numeral mt-2 text-[52px] font-extralight leading-none">{today ? fmtInt(today.steps) : '—'}</p>
        {hourly.some((h) => h.value) ? (
          <div className="mt-5">
            <HourlyBars data={hourly} unit="passos" fmt={kFmt} />
            <p className="mt-1 text-[12px] text-mist-500">Passos por hora, hoje.</p>
          </div>
        ) : (
          <p className="mt-2 text-[13px] text-mist-500">Sem passos sincronizados hoje ainda.</p>
        )}
      </section>
      <Section label="Hoje">
        <MetricRow
          label="Calorias gastas"
          value={today?.deviceEnergyKcal != null ? fmtInt(today.deviceEnergyKcal) : '—'}
          unit={today?.deviceEnergyKcal != null ? 'kcal' : undefined}
          tone={today?.deviceEnergyKcal != null ? 'neutral' : 'muted'}
          context="Desde 00h, calculadas pela pulseira · parcial até o fim do dia"
        />
        <MetricRow
          label="Distância"
          value={distanceM != null ? fmtDec(distanceM / 1000) : '—'}
          unit={distanceM != null ? 'km' : undefined}
          tone={distanceM != null ? 'neutral' : 'muted'}
          context="Estimada pela pulseira a partir dos passos"
        />
        <MetricRow label="Treinos" value={sessions.length} context={sessions.length ? `${fmtDuration(minutes)} de atividade registrada` : 'Nenhum treino registrado hoje'} />
        <p className="pt-2 text-[12px] leading-relaxed text-mist-600">{DEVICE_ENERGY_LABEL}</p>
      </Section>
    </>
  );
}

/** Semanal / Mensal: gráficos por dia e tabela. */
function ActivityPeriod({ a, days }: { a: Analysis; days: number }) {
  const range = dayRange(addDays(a.today, -(days - 1)), a.today);
  const by = new Map(a.steps.map((s) => [s.day, s]));
  const stepBars = range.map((d) => ({ day: d, value: by.get(d)?.steps ?? null }));
  const kcalBars = range.map((d) => ({ day: d, value: by.get(d)?.deviceEnergyKcal ?? null }));
  const rows = [...range].reverse().filter((d) => by.has(d));
  const withSteps = stepBars.filter((d) => d.value !== null);
  const avg = withSteps.length ? withSteps.reduce((s, d) => s + d.value!, 0) / withSteps.length : null;
  const t = a.training;
  const tick = days <= 7 ? fmtWeekday : fmtDayShort;
  return (
    <>
      <Section label={days <= 7 ? 'Passos · semana' : 'Passos · mês'} aside={avg !== null ? <span className="text-[12px] text-mist-500">média {fmtInt(avg)}/dia</span> : undefined}>
        {withSteps.length ? <DailyBars data={stepBars} unit="passos" tickFmt={tick} fmt={kFmt} /> : <p className="text-[13px] text-mist-500">A contagem de passos chega pelo dispositivo.</p>}
      </Section>
      <Section label="Calorias por dia" aside={<span className="text-[12px] text-mist-500">calculadas pela pulseira</span>}>
        {kcalBars.some((d) => d.value !== null) ? (
          <DailyBars data={kcalBars} unit="kcal" tickFmt={tick} />
        ) : (
          <p className="text-[13px] text-mist-500">As calorias chegam pela pulseira na sincronização.</p>
        )}
      </Section>
      {rows.length > 0 && (
        <Section label="Tabela por dia">
          <div className="flex justify-between pb-1 text-[11px] uppercase tracking-wide text-mist-600">
            <span>Dia</span>
            <span>Passos · kcal</span>
          </div>
          <ul>
            {rows.map((d) => {
              const r = by.get(d)!;
              return (
                <li key={d} className="hairline flex items-center justify-between py-2.5 first:border-t-0">
                  <span className="text-[14px] text-mist-300">
                    {fmtWeekday(d)}, {fmtDayShort(d)}
                    {d === a.today && <span className="text-mist-600"> · parcial</span>}
                  </span>
                  <span className="numeral text-[15px] text-mist-100">
                    {fmtInt(r.steps)} <span className="text-[12px] text-mist-500">·</span> {r.deviceEnergyKcal != null ? fmtInt(r.deviceEnergyKcal) : '—'}{' '}
                    <span className="text-[12px] text-mist-500">kcal</span>
                  </span>
                </li>
              );
            })}
          </ul>
          <p className="mt-2 text-[12px] leading-relaxed text-mist-600">{DEVICE_ENERGY_LABEL}</p>
        </Section>
      )}
      <Section label="Últimos 7 dias">
        <MetricRow
          label="Sessões"
          value={t.last7.sessions}
          context={t.weeklyAvgPrev28 ? `Média anterior: ${fmtDec(t.weeklyAvgPrev28.sessions)} por semana` : 'Sem histórico anterior para comparar'}
        />
        <MetricRow label="Tempo ativo" value={fmtDuration(t.last7.minutes)} context={t.weeklyAvgPrev28 ? `Média anterior: ${fmtDuration(t.weeklyAvgPrev28.minutes)} por semana` : undefined} />
        <MetricRow
          label="Carga estimada"
          value={t.last7.load ?? '—'}
          tone={t.last7.load === null ? 'muted' : 'neutral'}
          context={
            t.last7.load === null
              ? 'Sem dados suficientes para estimar carga'
              : `Soma de ${t.last7.sessionsWithLoad} de ${t.last7.sessions} sessões · estimativa, não medição`
          }
        />
      </Section>
    </>
  );
}

function ActivityDetail({ a, activity, onClose }: { a: Analysis; activity: ActivitySummary | null; onClose: () => void }) {
  const { repo, refresh, mode } = useApp();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  if (!activity) return null;
  const canDelete = activity.source === 'manual' || mode === 'demo';
  return (
    <Sheet open onClose={onClose} title={ACTIVITY_LABEL[activity.type]}>
      <MetricRow label="Início" value={fmtTime(activity.startAt, a.tz)} context={`${fmtWeekday(activity.day)}, ${fmtDayShort(activity.day)}`} />
      <MetricRow label="Duração" value={fmtDuration(activity.durationMin)} />
      <MetricRow
        label="FC média / máxima"
        value={activity.avgHr !== null ? `${activity.avgHr} / ${activity.maxHr ?? '—'}` : '—'}
        unit={activity.avgHr !== null ? 'bpm' : undefined}
        tone={activity.avgHr === null ? 'muted' : 'neutral'}
        context={activity.hrSource === 'hr_samples' ? 'Calculada das leituras do dispositivo no período' : activity.hrSource === 'activity_record' ? 'Informada no registro' : 'Sem leituras de FC no período'}
      />
      <MetricRow
        label="Carga estimada"
        value={activity.load?.value ?? '—'}
        tone={activity.load ? 'neutral' : 'muted'}
        context={activity.load ? `${LOAD_METHOD_LABEL[activity.load.method]}. ${activity.load.basis}.` : activity.loadUnavailableReason}
      />
      <MetricRow
        label="Calorias estimadas"
        value={activity.energy ? `~${fmtInt(activity.energy.kcal)}` : '—'}
        unit={activity.energy ? 'kcal' : undefined}
        tone={activity.energy ? 'neutral' : 'muted'}
        context={activity.energy ? `${ENERGY_METHOD_LABEL}. ${activity.energy.basis}. Estimativa, não medição.` : activity.energyUnavailableReason}
      />
      <MetricRow label="Origem" value="" context={SOURCE_LABEL[activity.source]} />
      {err && <p className="mt-3 text-[13px] text-rose-400">{err}</p>}
      {canDelete && (
        <button
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            setErr(null);
            try {
              await repo!.deleteActivity(activity.id);
              await refresh();
              onClose();
            } catch (e) {
              setErr(e instanceof Error ? e.message : 'Falha ao excluir.');
            } finally {
              setBusy(false);
            }
          }}
          className="btn-ghost mt-4 w-full text-rose-400"
        >
          {busy ? 'Excluindo…' : 'Excluir atividade'}
        </button>
      )}
    </Sheet>
  );
}


function AddActivitySheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { repo, refresh } = useApp();
  const [type, setType] = useState<ActivityType>('boxing');
  const [start, setStart] = useState(() => localInputValue(new Date(Date.now() - 3_600_000)));
  const [duration, setDuration] = useState('60');
  const [rpe, setRpe] = useState('');
  const [avgHr, setAvgHr] = useState('');
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setErr(null);
    const startDate = new Date(start);
    const dur = Number(duration);
    const r = rpe ? Number(rpe) : null;
    const hr = avgHr ? Number(avgHr) : null;
    if (Number.isNaN(startDate.getTime())) return setErr('Informe data e hora válidas.');
    if (!(dur >= 1 && dur <= 600)) return setErr('Duração deve estar entre 1 e 600 minutos.');
    if (startDate.getTime() > Date.now()) return setErr('A atividade não pode começar no futuro.');
    if (r !== null && !(Number.isInteger(r) && r >= 1 && r <= 10)) return setErr('Esforço percebido deve ser um número inteiro de 1 a 10.');
    if (hr !== null && !(hr >= 40 && hr <= 230)) return setErr('FC média deve estar entre 40 e 230 bpm.');
    setBusy(true);
    try {
      await repo!.addActivity({
        type,
        startAt: startDate.toISOString(),
        endAt: new Date(startDate.getTime() + dur * 60_000).toISOString(),
        perceivedExertion: r,
        avgHeartRate: hr,
        notes: notes.trim() || null,
      });
      await refresh();
      onClose();
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : 'Falha ao salvar.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet open={open} onClose={onClose} title="Registrar atividade">
      <form onSubmit={submit} className="space-y-4 pt-2">
        <div className="flex flex-wrap gap-2">
          {TYPES.map((ty) => (
            <Pill key={ty} active={type === ty} onClick={() => setType(ty)}>
              {ACTIVITY_LABEL[ty]}
            </Pill>
          ))}
        </div>
        <label className="block">
          <span className="label">Início</span>
          <input type="datetime-local" className="field mt-1.5" value={start} onChange={(e) => setStart(e.target.value)} required />
        </label>
        <div className="grid grid-cols-2 gap-3">
          <label className="block">
            <span className="label">Duração (min)</span>
            <input inputMode="numeric" className="field mt-1.5" value={duration} onChange={(e) => setDuration(e.target.value)} required />
          </label>
          <label className="block">
            <span className="label">Esforço 1–10</span>
            <input inputMode="numeric" className="field mt-1.5" placeholder="opcional" value={rpe} onChange={(e) => setRpe(e.target.value)} />
          </label>
        </div>
        <label className="block">
          <span className="label">FC média (bpm)</span>
          <input inputMode="numeric" className="field mt-1.5" placeholder="opcional — se você souber" value={avgHr} onChange={(e) => setAvgHr(e.target.value)} />
        </label>
        <label className="block">
          <span className="label">Notas</span>
          <textarea className="field mt-1.5 min-h-[72px]" maxLength={500} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </label>
        {err && <p role="alert" className="text-[13px] text-rose-400">{err}</p>}
        <button className="btn-primary" disabled={busy}>
          {busy ? 'Salvando…' : 'Salvar'}
        </button>
      </form>
    </Sheet>
  );
}
