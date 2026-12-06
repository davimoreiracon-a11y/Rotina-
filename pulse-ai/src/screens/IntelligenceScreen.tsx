import { ScreenFrame, datasetIsEmpty } from './common';
import { Disclosure, QualityDot, Section } from '../ui/primitives';
import { Progress } from '../ui/visuals';
import { RECOVERY_BAND_LABEL, type RecoveryComponent } from '../intelligence/recovery';
import type { BaselineMetric } from '../intelligence/baseline';
import { HRV_METRIC_LABEL, type QualityLevel } from '../domain/types';
import { QUALITY_LABEL } from '../metrics/quality';
import { fmtClock, fmtDayShort, fmtDuration, fmtInt } from '../lib/format';
import { round } from '../metrics/stats';

const BASELINE_LABEL: Record<BaselineMetric, string> = {
  resting_hr: 'FC de repouso',
  hrv: 'HRV',
  sleep_duration: 'Duração do sono',
  sleep_midpoint: 'Horário do sono (ponto médio)',
  daily_steps: 'Passos diários',
  active_minutes: 'Minutos ativos',
};

const fmtBaseline = (m: BaselineMetric, v: number) =>
  m === 'sleep_duration' || m === 'active_minutes' ? fmtDuration(v) : m === 'sleep_midpoint' ? fmtClock(v) : m === 'daily_steps' ? fmtInt(v) : `${round(v)}`;

const CONFIDENCE_LABEL = { high: 'Alta', moderate: 'Moderada', low: 'Baixa' } as const;

export default function IntelligenceScreen() {
  return (
    <ScreenFrame title="Inteligência" isEmpty={datasetIsEmpty}>
      {(a) => {
        const r = a.recovery;
        return (
          <>
            <Section label="Recuperação · experimental" className="!pt-0">
              {r.status === 'scored' ? (
                <>
                  <div className="flex items-baseline gap-3">
                    <span className="numeral text-[48px] font-extralight leading-none">{r.score}</span>
                    <span className="text-[14px] text-mist-400">{RECOVERY_BAND_LABEL[r.band]}</span>
                  </div>
                  <p className="mt-2 text-[13px] leading-relaxed text-mist-500">
                    Quanto seus sinais de hoje se afastam da <em className="not-italic text-mist-300">sua</em> linha de base de 28 dias. 50 = exatamente na linha de base.
                    Não é uma medida clínica e não deve, sozinho, orientar treinos intensos.
                  </p>
                  <div className="mt-5 space-y-4">
                    {r.components.map((c) => (
                      <ComponentBar key={c.key} c={c} />
                    ))}
                  </div>
                  <p className="mt-5 text-[13px] text-mist-400">
                    Confiabilidade: <span className="text-mist-100">{CONFIDENCE_LABEL[r.confidence]}</span>
                  </p>
                  {r.confidenceNotes.map((n) => (
                    <p key={n} className="mt-1 text-[12px] text-mist-500">
                      · {n}
                    </p>
                  ))}
                </>
              ) : (
                <>
                  <p className="text-[15px] text-mist-200">Sem pontuação hoje.</p>
                  <p className="mt-1 text-[13px] text-mist-500">O índice só é calculado quando todos os componentes têm dados confiáveis:</p>
                  <ul className="mt-3 space-y-1.5">
                    {r.missing.map((m) => (
                      <li key={m} className="text-[13px] text-mist-400">
                        · {m}
                      </li>
                    ))}
                  </ul>
                </>
              )}
              <div className="hairline mt-5 pt-4">
                <Disclosure summary={<span className="text-[13px] text-mist-400">Fórmula e versão do algoritmo</span>}>
                  <div className="mt-3 space-y-2 text-[12px] leading-relaxed text-mist-500">
                    <p>Para cada componente: desvio = (valor de hoje − mediana de 28 dias) ÷ variação pessoal, limitado a ±3. A FC de repouso entra invertida (mais baixa = mais favorável).</p>
                    <p className="font-mono text-mist-400">composto = 0,5·HRV + 0,3·FC repouso + 0,2·sono</p>
                    <p className="font-mono text-mist-400">índice = 100 ÷ (1 + e^(−1,1 × composto))</p>
                    <p>Exige linha de base estabelecida (≥ 14 dias) de cada componente e dados de hoje com qualidade ao menos limitada. Versão: {r.algorithmVersion}.</p>
                  </div>
                </Disclosure>
              </div>
            </Section>

            <Section label="Análises">
              <div className="space-y-1">
                {a.insights.map((i) => (
                  <div key={i.id} className="hairline py-4 first:border-t-0">
                    <Disclosure
                      summary={
                        <div className="pr-3">
                          <p className="label !text-[10px]">{i.title}</p>
                          <p className={`mt-1.5 text-[15px] leading-relaxed ${i.kind === 'data_gap' ? 'text-mist-400' : 'text-mist-100'}`}>{i.text}</p>
                        </div>
                      }
                    >
                      <dl className="mt-3 space-y-2 rounded-xl bg-ink-850 px-4 py-3">
                        {i.evidence.map((e) => (
                          <div key={e.label}>
                            <dt className="text-[11px] text-mist-500">{e.label}</dt>
                            <dd className="text-[14px] text-mist-200">
                              {e.value}
                              {e.detail && <span className="block text-[11px] text-mist-600">{e.detail}</span>}
                            </dd>
                          </div>
                        ))}
                      </dl>
                    </Disclosure>
                  </div>
                ))}
              </div>
            </Section>

            <Section label="Linha de base pessoal">
              <div className="space-y-4">
                {(Object.keys(a.baselines) as BaselineMetric[]).map((m) => {
                  const b = a.baselines[m];
                  return (
                    <div key={m}>
                      <div className="mb-1.5 flex items-baseline justify-between">
                        <span className="text-[14px] text-mist-300">{BASELINE_LABEL[m]}</span>
                        <span className="text-[13px] text-mist-500">
                          {b.status === 'established' ? (
                            <span className="numeral text-mist-100">
                              {fmtBaseline(m, b.center!)} <span className="text-mist-500">± {m === 'sleep_midpoint' ? `${round(b.spread!)} min` : fmtBaseline(m, b.spread!)}</span>
                            </span>
                          ) : (
                            `${b.nDays}/${b.requiredDays} dias`
                          )}
                        </span>
                      </div>
                      <Progress value={b.nDays} max={b.requiredDays} />
                    </div>
                  );
                })}
              </div>
              <p className="mt-4 text-[12px] leading-relaxed text-mist-600">
                Mediana dos últimos 28 dias (até ontem), com variação robusta a dias atípicos. Nenhuma conclusão é exibida antes de 14 dias com dados.
              </p>
            </Section>

            <Section label="Qualidade dos dados">
              <div className="space-y-3">
                {a.quality.map((q) => {
                  const total = Object.values(q.counts).reduce((s, n) => s + n, 0);
                  return (
                    <div key={q.domain}>
                      <div className="flex items-baseline justify-between">
                        <span className="text-[14px] text-mist-300">{q.domain}</span>
                        <span className="text-[12px] text-mist-500">{total} dias analisados</span>
                      </div>
                      <div className="mt-1.5 flex h-[5px] overflow-hidden rounded-full bg-ink-700">
                        {(['good', 'limited', 'suspect', 'insufficient'] as QualityLevel[]).map((l) =>
                          q.counts[l] ? <div key={l} className={QUALITY_BG[l]} style={{ width: `${(q.counts[l] / total) * 100}%` }} /> : null,
                        )}
                      </div>
                      {q.discardedReadings > 0 && <p className="mt-1 text-[11px] text-mist-600">{q.discardedReadings} leituras inconsistentes desconsideradas</p>}
                    </div>
                  );
                })}
              </div>
              <div className="mt-4 flex flex-wrap gap-x-4 gap-y-1">
                {(['good', 'limited', 'suspect', 'insufficient'] as QualityLevel[]).map((l) => (
                  <span key={l} className="flex items-center gap-1.5 text-[11px] text-mist-500">
                    <QualityDot level={l} />
                    {QUALITY_LABEL[l]}
                  </span>
                ))}
              </div>
              {a.hrvMetric && <p className="mt-4 text-[12px] text-mist-500">HRV analisada: {HRV_METRIC_LABEL[a.hrvMetric]}.</p>}
              <p className="mt-2 text-[12px] text-mist-500">{a.isDemo ? 'Fonte: dados de demonstração (simulados).' : 'Fonte: somente dados sincronizados ou registrados por você.'}</p>
            </Section>

            <Section label="Princípios">
              <ul className="space-y-2 text-[12px] leading-relaxed text-mist-500">
                <li>· O Pulse AI não diagnostica doenças nem substitui avaliação profissional.</li>
                <li>· Estimativas (FC de repouso sem sono, carga de treino) são sempre identificadas como tal.</li>
                <li>· Cada análise mostra os dados que a sustentam. Sem dados suficientes, nada é concluído.</li>
                <li>· As análises vêm de algoritmos determinísticos e versionados, executados no seu aparelho.</li>
              </ul>
              <p className="mt-4 text-[11px] text-mist-600">Atualizado com dados até {fmtDayShort(a.today)}.</p>
            </Section>
          </>
        );
      }}
    </ScreenFrame>
  );
}

const QUALITY_BG: Record<QualityLevel, string> = {
  good: 'bg-pulse-500',
  limited: 'bg-amber-400',
  suspect: 'bg-rose-400',
  insufficient: 'bg-mist-600',
};

function ComponentBar({ c }: { c: RecoveryComponent }) {
  const pct = (Math.abs(c.z) / 3) * 50;
  const fmt = (v: number) => (c.unit === 'min' ? fmtDuration(v) : `${round(v)} ${c.unit}`);
  return (
    <div>
      <div className="flex items-baseline justify-between text-[13px]">
        <span className="text-mist-300">
          {c.label} <span className="text-mist-600">· peso {Math.round(c.weight * 100)}%</span>
        </span>
        <span className="text-mist-400">
          <span className="numeral text-mist-100">{fmt(c.value)}</span> vs {fmt(c.baseline.center!)}
        </span>
      </div>
      <div className="relative mt-2 h-[5px] rounded-full bg-ink-700" aria-label={`Desvio ${round(c.z, 1)}`}>
        <div className="absolute left-1/2 top-[-3px] h-[11px] w-px bg-mist-600" />
        <div
          className={`absolute top-0 h-full rounded-full ${c.z >= 0 ? 'bg-pulse-500' : 'bg-amber-400'}`}
          style={c.z >= 0 ? { left: '50%', width: `${pct}%` } : { right: '50%', width: `${pct}%` }}
        />
      </div>
    </div>
  );
}
