import { useMemo, useState } from 'react';
import { useApp } from '../state/AppState';
import { ScreenFrame } from './common';
import { EmptyState, MetricRow, QualityBadge, Section, Segmented } from '../ui/primitives';
import { TrendChart } from '../ui/charts';
import { flagHeartRate, RESTING_METHOD_LABEL, type HrFlag } from '../metrics/heartRate';
import { flagOxygen } from '../metrics/oxygen';
import { addDays, dayRange } from '../metrics/time';
import { HRV_METRIC_LABEL, SOURCE_LABEL } from '../domain/types';
import { fmtDateTime } from '../lib/format';
import { vsBaseline } from './TodayScreen';
import type { Analysis } from '../intelligence/analyze';

type Metric = 'fc' | 'hrv' | 'spo2';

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
  const [period, setPeriod] = useState<'14' | '30'>('30');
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
            <Segmented ariaLabel="Período do gráfico" value={period} onChange={setPeriod} options={[{ value: '14', label: '14 dias' }, { value: '30', label: '30 dias' }]} />
          </div>
          {metric === 'fc' && <HeartPanel a={a} days={Number(period)} />}
          {metric === 'hrv' && <HrvPanel a={a} days={Number(period)} />}
          {metric === 'spo2' && <OxygenPanel a={a} days={Number(period)} />}
          <RecentReadings a={a} metric={metric} onAdd={metric === 'fc' ? () => setAdding(true) : undefined} />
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

function HeartPanel({ a, days }: { a: Analysis; days: number }) {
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
          <TrendChart data={series(a, days, a.hr, (d) => d.resting?.bpm)} unit="bpm" baseline={b.status === 'established' ? { center: b.center!, spread: b.spread! } : null} />
          <p className="mt-1 text-[12px] text-mist-500">{b.status === 'established' ? 'Faixa verde: sua linha de base (mediana ± variação de 28 dias).' : `Linha de base em construção: ${b.nDays}/${b.requiredDays} dias.`}</p>
        </div>
      </Section>
      {today && (
        <Section label={`Dia · ${today.day === a.today ? 'hoje' : today.day}`}>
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

function HrvPanel({ a, days }: { a: Analysis; days: number }) {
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
          <TrendChart data={series(a, days, a.hrv, (d) => d.ms)} unit="ms" baseline={b.status === 'established' ? { center: b.center!, spread: b.spread! } : null} />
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

function OxygenPanel({ a, days }: { a: Analysis; days: number }) {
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
          <TrendChart data={series(a, days, a.oxygen, (d) => d.median)} unit="%" domain={[88, 100]} />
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
