import { memo } from 'react';
import { Area, Bar, BarChart, CartesianGrid, ComposedChart, Line, ReferenceArea, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { fmtDayShort } from '../lib/format';

/**
 * Gráficos (Recharts). Este módulo só é carregado pelas telas secundárias,
 * mantendo a tela Hoje leve. Estilo: sem grade pesada, eixos discretos,
 * no máximo uma série por gráfico.
 */

const axis = { stroke: '#4a514d', fontSize: 11, tickLine: false, axisLine: false } as const;

function TooltipBox({ active, payload, label, unit, fmt }: { active?: boolean; payload?: { value: number }[]; label?: string; unit: string; fmt?: (v: number) => string }) {
  if (!active || !payload?.length || payload[0]!.value == null) return null;
  return (
    <div className="rounded-lg border border-white/10 bg-ink-800 px-3 py-2 text-[12px] shadow-xl">
      <p className="text-mist-500">{label ? fmtDayShort(label) : ''}</p>
      <p className="numeral mt-0.5 text-[15px] text-mist-100">
        {fmt ? fmt(payload[0]!.value) : payload[0]!.value} <span className="text-mist-500">{unit}</span>
      </p>
    </div>
  );
}

export interface DailyPoint {
  day: string;
  value: number | null;
}

/** Tendência diária com faixa da linha de base pessoal (centro ± dispersão). */
export const TrendChart = memo(function TrendChart({
  data,
  unit,
  baseline,
  domain,
  fmt,
}: {
  data: DailyPoint[];
  unit: string;
  baseline?: { center: number; spread: number } | null;
  domain?: [number | 'auto', number | 'auto'];
  fmt?: (v: number) => string;
}) {
  return (
    <div className="h-44 w-full">
      <ResponsiveContainer>
        <ComposedChart data={data} margin={{ top: 8, right: 4, bottom: 0, left: -18 }}>
          <CartesianGrid vertical={false} stroke="#ffffff" strokeOpacity={0.04} />
          <XAxis dataKey="day" {...axis} tickFormatter={fmtDayShort} minTickGap={36} />
          <YAxis {...axis} domain={domain ?? ['auto', 'auto']} width={44} tickFormatter={fmt} />
          {baseline && (
            <ReferenceArea y1={baseline.center - baseline.spread} y2={baseline.center + baseline.spread} fill="#3dba78" fillOpacity={0.07} stroke="none" />
          )}
          {baseline && <ReferenceLine y={baseline.center} stroke="#3dba78" strokeOpacity={0.35} strokeDasharray="3 4" />}
          <Tooltip content={<TooltipBox unit={unit} fmt={fmt} />} cursor={{ stroke: '#ffffff', strokeOpacity: 0.08 }} />
          <Area type="monotone" dataKey="value" stroke="none" fill="#3dba78" fillOpacity={0.04} connectNulls={false} isAnimationActive={false} />
          <Line type="monotone" dataKey="value" stroke="#5fd394" strokeWidth={1.6} dot={{ r: 1.6, fill: '#5fd394', stroke: 'none' }} activeDot={{ r: 3 }} connectNulls={false} isAnimationActive={false} />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
});

/** Barras diárias com linha de referência opcional (ex.: meta de sono). */
export const DailyBars = memo(function DailyBars({ data, unit, reference, fmt, tickFmt }: { data: DailyPoint[]; unit: string; reference?: number; fmt?: (v: number) => string; tickFmt?: (d: string) => string }) {
  return (
    <div className="h-40 w-full">
      <ResponsiveContainer>
        <BarChart data={data} margin={{ top: 8, right: 4, bottom: 0, left: -18 }}>
          <XAxis dataKey="day" {...axis} tickFormatter={tickFmt ?? fmtDayShort} interval="preserveStartEnd" minTickGap={8} />
          <YAxis {...axis} width={44} tickFormatter={fmt} />
          {reference !== undefined && <ReferenceLine y={reference} stroke="#e3b65f" strokeOpacity={0.5} strokeDasharray="3 4" />}
          <Tooltip content={<TooltipBox unit={unit} fmt={fmt} />} cursor={{ fill: '#ffffff', fillOpacity: 0.03 }} />
          <Bar dataKey="value" fill="#3dba78" radius={[3, 3, 0, 0]} maxBarSize={22} isAnimationActive={false} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
});

export interface TimePoint {
  /** Epoch em ms. */
  t: number;
  v: number | null;
}

/** Insere null onde o intervalo entre leituras passa de `maxGapMin`, para a linha não "inventar" dados. */
export function withGaps(points: readonly { t: number; v: number }[], maxGapMin: number): TimePoint[] {
  const out: TimePoint[] = [];
  points.forEach((p, i) => {
    if (i > 0 && p.t - points[i - 1]!.t > maxGapMin * 60_000) out.push({ t: (p.t + points[i - 1]!.t) / 2, v: null });
    out.push(p);
  });
  return out;
}

/** Leituras de um único dia, eixo em horas (fuso do usuário). */
export const IntradayChart = memo(function IntradayChart({ data, unit, tz, domain, baseline }: { data: TimePoint[]; unit: string; tz: string; domain?: [number | 'auto', number | 'auto']; baseline?: { center: number; spread: number } | null }) {
  const hhmm = new Intl.DateTimeFormat('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: tz });
  const fmtT = (t: number) => hhmm.format(new Date(t));
  return (
    <div className="h-44 w-full">
      <ResponsiveContainer>
        <ComposedChart data={data} margin={{ top: 8, right: 4, bottom: 0, left: -18 }}>
          <CartesianGrid vertical={false} stroke="#ffffff" strokeOpacity={0.04} />
          <XAxis dataKey="t" type="number" scale="time" domain={['dataMin', 'dataMax']} {...axis} tickFormatter={fmtT} minTickGap={40} />
          <YAxis {...axis} domain={domain ?? ['auto', 'auto']} width={44} />
          {baseline && <ReferenceArea y1={baseline.center - baseline.spread} y2={baseline.center + baseline.spread} fill="#3dba78" fillOpacity={0.07} stroke="none" />}
          <Tooltip
            cursor={{ stroke: '#ffffff', strokeOpacity: 0.08 }}
            content={({ active, payload }) => {
              const p = payload?.[0]?.payload as TimePoint | undefined;
              if (!active || !p || p.v == null) return null;
              return (
                <div className="rounded-lg border border-white/10 bg-ink-800 px-3 py-2 text-[12px] shadow-xl">
                  <p className="text-mist-500">{fmtT(p.t)}</p>
                  <p className="numeral mt-0.5 text-[15px] text-mist-100">
                    {p.v} <span className="text-mist-500">{unit}</span>
                  </p>
                </div>
              );
            }}
          />
          <Line type="monotone" dataKey="v" stroke="#5fd394" strokeWidth={1.4} dot={data.length <= 30 ? { r: 1.8, fill: '#5fd394', stroke: 'none' } : false} activeDot={{ r: 3 }} connectNulls={false} isAnimationActive={false} />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
});
