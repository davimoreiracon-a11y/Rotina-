import { useMemo, useState } from 'react';
import { useApp } from '../state/AppState';
import { ScreenFrame } from './common';
import { EmptyState, MetricRow, QualityBadge, Section, Segmented } from '../ui/primitives';
import { IntradayChart, TrendChart, withGaps } from '../ui/charts';
import { flagHeartRate, RESTING_METHOD_LABEL, type HrFlag } from '../metrics/heartRate';
import { flagOxygen } from '../metrics/oxygen';
import { addDays, dayKey, dayRange } from '../metrics/time';
import { HRV_METRIC_LABEL, SOURCE_LABEL } from '../domain/types';
import { fmtDateTime, fmtDayShort, fmtWeekday } from '../lib/format';
import { vsBaseline } from './TodayScreen';
import type { Analysis } from '../intelligence/analyze';

type Metric = 'fc' | 'hrv' | 'spo2';
type Period = 'dia' | 'semana' | 'mes';
const PERIOD_DAYS: Record<Exclude<Period, 'dia'>, number> = { semana: 7, mes: 30 };

const FLAG_LABEL: Record<HrFlag | 'invalid' | 'suspect_low', string> = {
  out_of_range: 'fora da faixa plausível',
  spike: 'pico isolado',
  stuck_sensor: 'sensor travado',
  invalid: 'valor inválido',
  suspect_low: 'leitura baixa suspeita',
};

import { ManualHeartRateSheet, RegisterButton } from './ManualEntry';

export default function HealthScreen() {
  const [metric, setMetric] = useState<Metric>('fc');
  const [period, setPeriod] = useState<Period>('dia');
  const [adding, setAdding] = useState(false);
  return (
    <>
    <ManualHeartRateSheet open={adding} onClose={() => setAdding(false)} />
    <ScreenFrame
      title="Saúde"
      isEmpty={(a) => a.hr.length === 0 && a.hrv.length === 0 && a.oxygen.length === 0}
      emptyAction={<RegisterButton label="Registrar frequência cardíaca manualmente" onClick={() => setAdding(true)} />}
    >
      {(a) => (
        <>
          <div className="space-y-3 px-5">
            <Segmented
              ariaLabel="Métrica"
              value={metric}
              onChange={setMetric}
              options={[
                { value: 'fc', label: 'Frequência' },
                { value: 'hrv', label: 'HRV' },
                { value: 'spo2', label: 'SpO2' },
              ]}
            />
            <Segmented
              ariaLabel="Período do gráfico"
              value={period}
              onChange={setPeriod}
              options={[
                { value: 'dia', label: 'Diário' },
                { value: 'semana', label: 'Semanal' },
                { value: 'mes', label: 'Mensal' },
              ]}
            />
          </div>
          {metric === 'fc' && <HeartPanel a={a} period={period} onAdd={() => setAdding(true)} />}
          {metric === 'hrv' && <HrvPanel a={a} period={period} />}
          {metric === 'spo2' && <OxygenPanel a={a} period={period} />}
          {period !== 'dia' && <PeriodTable a={a} metric={metric} days={PERIOD_DAYS[period]} />}
          {period !== 'dia' && <RecentReadings a={a} metric={metric} onAdd={metric === 'fc' ? () => setAdding(true) : undefined} />}
        </>
      )}
    </ScreenFrame>
    </>
  );
}

function series<T extends { day: string }>(a: Analysis, days: number, rows: T[], pick: (r: T) => number | null | undefined) {
  const by = new Map(rows.map((r) => [r.day, r]));
  return dayRange(addDays(a.today, -(days - 1)), a.today).map((day) => ({ day, value: by.has(day) ? (pick(by.get(day)!) ?? null) : null }));
}

function HeartPanel({ a, period, onAdd }: { a: Analysis; period: Period; onAdd: () => void }) {
  const { data } = useApp();
  const hrSamples = useMemo(() => {
    const bad = new Set(flagHeartRate(data.dataset.heartRate).map((f) => f.id));
    return data.dataset.heartRate.filter((m) => !bad.has(m.id)).map((m) => ({ at: m.measuredAt, v: m.bpm }));
  }, [data.dataset.heartRate]);
  const today = a.hr.find((d) => d.day === a.today) ?? a.hr[a.hr.length - 1];
  const b = a.baselines.resting_hr;
  return (
    <>
      <Section label="FC de repouso">
        {today?.resting ? (
          <>
            <p className="numeral text-[48px] font-extralight leading-none">
              {today.resting.bpm}
              <span className="ml-1.5 text-[15px] text-mist-500">bpm</span>
            </p>
            <p className="mt-2 text-[13px] text-mist-400">{vsBaseline(today.resting.bpm, b)}</p>
            <p className="mt-1 text-[12px] text-mist-600">Método: {RESTING_METHOD_LABEL[today.resting.method]}</p>
          </>
        ) : (
          <p className="text-[14px] text-mist-500">Sem dados suficientes para a FC de repouso de hoje.</p>
        )}
        <div className="mt-5">
          {period === 'dia' ? (
            <DayChart
              a={a}
              unit="bpm"
              maxGapMin={20}
              what="Todas as leituras do dia (a cada 5 min)"
              samples={hrSamples}
            />
          ) : (
            <>
              <TrendChart data={series(a, PERIOD_DAYS[period], a.hr, (d) => d.resting?.bpm)} unit="bpm" baseline={b.status === 'established' ? { center: b.center!, spread: b.spread! } : null} />
              <p className="mt-1 text-[12px] text-mist-500">
                FC de repouso por dia ·{' '}
                {b.status === 'established' ? 'faixa verde: sua linha de base (mediana ± variação de 28 dias).' : `linha de base em construção: ${b.nDays}/${b.requiredDays} dias.`}
              </p>
            </>
          )}
        </div>
      </Section>
      {today && period === 'dia' && (
        <Section label={`Dia · ${today.day === a.today ? 'hoje' : fmtDayShort(today.day)}`} aside={<RegisterButton onClick={onAdd} />}>
          <MetricRow label="Média" value={today.mean ?? '—'} unit="bpm" />
          <MetricRow label="Mínima / máxima" value={`${today.min ?? '—'} / ${today.max ?? '—'}`} unit="bpm" />
          <MetricRow label="Leituras válidas" value={today.n} context={`Cobertura de ${Math.round(today.coverage * 100)}% do dia${today.discarded ? ` · ${today.discarded} inconsistente(s)` : ''}`} />
          <div className="hairline pt-3">
            <QualityBadge level={today.quality.level} />
            {today.quality.reasons.length > 0 && <p className="mt-1 text-[12px] text-mist-500">{today.quality.reasons.join(' ')}</p>}
          </div>
        </Section>
      )}
    </>
  );
}

function HrvPanel({ a, period }: { a: Analysis; period: Period }) {
  const { data } = useApp();
  if (!a.hrvMetric) return <div className="px-5 pt-6"><EmptyState title="Nenhuma medição de HRV">Quando o dispositivo enviar HRV, o método de cálculo será exibido aqui.</EmptyState></div>;
  const last = a.hrv[a.hrv.length - 1];
  const b = a.baselines.hrv;
  return (
    <>
      <Section label="HRV">
        {last?.ms != null && (
          <>
            <p className="numeral text-[48px] font-extralight leading-none">
              {last.ms}
              <span className="ml-1.5 text-[15px] text-mist-500">ms</span>
            </p>
            <p className="mt-2 text-[13px] text-mist-400">{last.day === a.today ? vsBaseline(last.ms, b) : `Último dado: ${last.day}`}</p>
            <p className="mt-1 text-[12px] text-mist-600">
              {last.window === 'sleep' ? 'Mediana das leituras durante o sono' : 'Mediana das leituras do dia (sem sono registrado)'} · {last.n} leituras
            </p>
          </>
        )}
        <div className="mt-5">
          {period === 'dia' ? (
            <DayChart a={a} unit="ms" maxGapMin={90} what="Leituras do dia" samples={data.dataset.hrv.filter((m) => m.metric === a.hrvMetric).map((m) => ({ at: m.measuredAt, v: m.ms }))} />
          ) : (
            <>
              <TrendChart data={series(a, PERIOD_DAYS[period], a.hrv, (d) => d.ms)} unit="ms" baseline={b.status === 'established' ? { center: b.center!, spread: b.spread! } : null} />
              <p className="mt-1 text-[12px] text-mist-500">HRV por dia (mediana).</p>
            </>
          )}
        </div>
      </Section>
      <Section label="Método">
        <p className="text-[14px] text-mist-200">{HRV_METRIC_LABEL[a.hrvMetric]}</p>
        <p className="mt-1.5 text-[12px] leading-relaxed text-mist-500">
          {a.hrvMetric === 'vendor_unspecified'
            ? 'O dispositivo entrega um valor de HRV pronto, sem informar se é RMSSD, SDNN ou outro cálculo. O Pulse AI o compara apenas consigo mesmo — nunca com valores de outros métodos ou de referências populacionais.'
            : 'Valores de métodos diferentes não são misturados nas séries nem nas comparações.'}
        </p>
        {a.hrvIgnoredMetrics.length > 0 && (
          <p className="mt-2 text-[12px] text-amber-400">
            Também existem leituras em {a.hrvIgnoredMetrics.map((m) => HRV_METRIC_LABEL[m]).join(', ')}. Elas não entram nesta série.
          </p>
        )}
      </Section>
    </>
  );
}

function OxygenPanel({ a, period }: { a: Analysis; period: Period }) {
  const { data } = useApp();
  if (!a.oxygen.length) return <div className="px-5 pt-6"><EmptyState title="Nenhuma medição de SpO2" /></div>;
  const last = a.oxygen[a.oxygen.length - 1]!;
  const recentFlags = a.oxygen.filter((o) => o.day > addDays(a.today, -7)).reduce((s, o) => s + o.flagged.length, 0);
  return (
    <>
      <Section label="SpO2">
        <p className="numeral text-[48px] font-extralight leading-none">
          {last.median ?? '—'}
          <span className="ml-1.5 text-[15px] text-mist-500">%</span>
        </p>
        <p className="mt-2 text-[13px] text-mist-400">Mediana {last.day === a.today ? 'de hoje' : `de ${last.day}`} · {last.hoursWithData} horas com leitura</p>
        <div className="mt-5">
          {period === 'dia' ? (
            <DayChart a={a} unit="%" maxGapMin={90} domain={[88, 100]} what="Leituras do dia (máximo de cada hora)" samples={data.dataset.oxygen.filter((m) => !flagOxygen(m)).map((m) => ({ at: m.measuredAt, v: m.percent }))} />
          ) : (
            <>
              <TrendChart data={series(a, PERIOD_DAYS[period], a.oxygen, (d) => d.median)} unit="%" domain={[88, 100]} />
              <p className="mt-1 text-[12px] text-mist-500">SpO2 por dia (mediana).</p>
            </>
          )}
        </div>
      </Section>
      <Section label="Disponibilidade e consistência">
        <MetricRow
          label="Horas sem leitura (dia mais recente)"
          value={last.missingHours.length}
          context={last.missingHours.length ? `Sem dado: ${compressHours(last.missingHours)}` : 'Todas as horas têm ao menos uma leitura'}
        />
        <MetricRow label="Leituras suspeitas (7 dias)" value={recentFlags} context="Valores abaixo de 90% ou fora da faixa possível, frequentemente causados por movimento ou mau contato." />
        <p className="pt-2 text-[12px] leading-relaxed text-mist-600">
          A H59 agrega a SpO2 por hora (mínimo e máximo). O Pulse AI não faz interpretação clínica de saturação; em caso de sintomas, procure um profissional de saúde.
        </p>
      </Section>
    </>
  );
}

/** Semanal / Mensal: uma linha por dia com dado. */
function PeriodTable({ a, metric, days }: { a: Analysis; metric: Metric; days: number }) {
  const from = addDays(a.today, -(days - 1));
  const inRange = <T extends { day: string }>(rows: T[]) => rows.filter((r) => r.day >= from).reverse();
  const rows: { day: string; main: string; extra: string }[] =
    metric === 'fc'
      ? inRange(a.hr).map((d) => ({ day: d.day, main: d.resting ? `${d.resting.bpm}` : '—', extra: d.mean != null ? `média ${d.mean} · ${d.min}–${d.max}` : '' }))
      : metric === 'hrv'
        ? inRange(a.hrv.filter((d) => d.metric === a.hrvMetric)).map((d) => ({ day: d.day, main: d.ms != null ? `${d.ms}` : '—', extra: `${d.n} leituras` }))
        : inRange(a.oxygen).map((d) => ({ day: d.day, main: d.median != null ? `${d.median}` : '—', extra: d.min != null ? `mín. ${d.min}% · ${d.hoursWithData} h` : `${d.hoursWithData} h` }));
  const head = metric === 'fc' ? 'Repouso (bpm)' : metric === 'hrv' ? 'HRV (ms)' : 'SpO2 mediana (%)';
  return (
    <Section label="Tabela por dia">
      {rows.length === 0 ? (
        <EmptyState title="Sem dados no período" />
      ) : (
        <>
          <div className="flex justify-between pb-1 text-[11px] uppercase tracking-wide text-mist-600">
            <span>Dia</span>
            <span>{head}</span>
          </div>
          <ul>
            {rows.map((r) => (
              <li key={r.day} className="hairline flex items-center justify-between py-2.5 first:border-t-0">
                <div>
                  <p className="text-[14px] text-mist-300">
                    {fmtWeekday(r.day)}, {fmtDayShort(r.day)}
                    {r.day === a.today && <span className="text-mist-600"> · parcial</span>}
                  </p>
                  {r.extra && <p className="text-[11px] text-mist-600">{r.extra}</p>}
                </div>
                <span className="numeral text-[16px] text-mist-100">{r.main}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </Section>
  );
}

function compressHours(h: number[]) {
  const out: string[] = [];
  let s = h[0]!;
  for (let i = 1; i <= h.length; i++) {
    if (h[i] === h[i - 1]! + 1) continue;
    out.push(s === h[i - 1] ? `${s}h` : `${s}h–${h[i - 1]}h`);
    s = h[i]!;
  }
  return out.join(', ');
}

function RecentReadings({ a, metric, onAdd }: { a: Analysis; metric: Metric; onAdd?: () => void }) {
  const { data } = useApp();
  const rows = useMemo(() => {
    const ds = data.dataset;
    if (metric === 'fc') {
      const flags = new Map(flagHeartRate(ds.heartRate).map((f) => [f.id, f.flag]));
      return [...ds.heartRate].sort((x, y) => y.measuredAt.localeCompare(x.measuredAt)).slice(0, 25).map((m) => ({ id: m.id, at: m.measuredAt, value: `${m.bpm} bpm`, source: m.source, flag: flags.get(m.id) }));
    }
    if (metric === 'hrv') {
      return [...ds.hrv].sort((x, y) => y.measuredAt.localeCompare(x.measuredAt)).slice(0, 25).map((m) => ({ id: m.id, at: m.measuredAt, value: `${m.ms} ms`, source: m.source, flag: undefined as HrFlag | undefined }));
    }
    return [...ds.oxygen].sort((x, y) => y.measuredAt.localeCompare(x.measuredAt)).slice(0, 25).map((m) => ({
      id: m.id,
      at: m.measuredAt,
      value: m.minPercent != null && m.minPercent !== m.percent ? `${m.minPercent}–${m.percent}%` : `${m.percent}%`,
      source: m.source,
      flag: flagOxygen(m) ?? undefined,
    }));
  }, [data.dataset, metric, a.hrvMetric]);
  return (
    <Section label="Medições recentes" aside={onAdd ? <RegisterButton onClick={onAdd} /> : <span className="text-[12px] text-mist-500">origem · horário</span>}>
      {rows.length === 0 ? (
        <EmptyState title="Sem medições" />
      ) : (
        <ul>
          {rows.map((r) => (
            <li key={r.id} className="hairline flex items-center justify-between py-2.5 first:border-t-0">
              <div>
                <p className="text-[13px] text-mist-300">{fmtDateTime(r.at, a.tz)}</p>
                <p className="text-[11px] text-mist-600">
                  {SOURCE_LABEL[r.source]}
                  {r.flag && <span className="text-rose-400"> · {FLAG_LABEL[r.flag]}</span>}
                </p>
              </div>
              <span className={`numeral text-[15px] ${r.flag ? 'text-mist-500 line-through decoration-rose-400/60' : 'text-mist-100'}`}>{r.value}</span>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

/** Gráfico do dia: hoje, ou o dia mais recente com leituras. */
function DayChart({ a, samples, unit, maxGapMin, what, domain }: { a: Analysis; samples: { at: string; v: number }[]; unit: string; maxGapMin: number; what: string; domain?: [number, number] }) {
  const { day, points } = useMemo(() => {
    const byDay = new Map<string, { t: number; v: number }[]>();
    for (const s of samples) {
      const d = dayKey(s.at, a.tz);
      if (!byDay.has(d)) byDay.set(d, []);
      byDay.get(d)!.push({ t: Date.parse(s.at), v: s.v });
    }
    const d = byDay.has(a.today) ? a.today : [...byDay.keys()].sort().pop();
    return { day: d ?? null, points: d ? byDay.get(d)!.sort((x, y) => x.t - y.t) : [] };
  }, [samples, a.tz, a.today]);
  if (!day || points.length === 0) return <p className="text-[13px] text-mist-500">Sem leituras para mostrar.</p>;
  return (
    <>
      <IntradayChart data={withGaps(points, maxGapMin)} unit={unit} tz={a.tz} domain={domain} />
      <p className="mt-1 text-[12px] text-mist-500">
        {what} · {day === a.today ? 'hoje' : fmtDayShort(day)} · {points.length} leitura(s)
      </p>
    </>
  );
}
