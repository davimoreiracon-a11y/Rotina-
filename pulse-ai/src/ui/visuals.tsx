import { memo } from 'react';
import type { SleepStage } from '../domain/types';
import type { SleepNight } from '../metrics/sleep';
import { fmtClock } from '../lib/format';
import { minutesBetween } from '../metrics/time';

/**
 * Arco do índice experimental de recuperação. SVG puro (sem biblioteca de gráficos)
 * para que a tela Hoje abra rápido.
 */
export const RecoveryGauge = memo(function RecoveryGauge({ score, caption }: { score: number | null; caption: string }) {
  const r = 84;
  const c = 2 * Math.PI * r;
  const arc = c * 0.75; // 270°
  const filled = score === null ? 0 : (arc * score) / 100;
  return (
    <div className="relative mx-auto h-[208px] w-[208px]" role="img" aria-label={score === null ? 'Índice de recuperação indisponível' : `Índice experimental de recuperação: ${score} de 100`}>
      <svg viewBox="0 0 200 200" className="h-full w-full -rotate-[225deg]">
        <circle cx="100" cy="100" r={r} fill="none" stroke="#1b1f20" strokeWidth="6" strokeLinecap="round" strokeDasharray={`${arc} ${c}`} />
        {score !== null && (
          <circle
            cx="100"
            cy="100"
            r={r}
            fill="none"
            stroke="#3dba78"
            strokeWidth="6"
            strokeLinecap="round"
            strokeDasharray={`${filled} ${c}`}
            style={{ transition: 'stroke-dasharray 900ms cubic-bezier(.2,.7,.2,1)' }}
          />
        )}
        {/* marca de 50 = linha de base */}
        <circle cx="100" cy="100" r={r} fill="none" stroke="#4a514d" strokeWidth="10" strokeDasharray={`1.2 ${c}`} strokeDashoffset={-arc / 2 + 0.6} />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className={`numeral text-[64px] font-extralight leading-none ${score === null ? 'text-mist-600' : 'text-mist-100'}`}>{score ?? '—'}</span>
        <span className="mt-2 max-w-[130px] text-center text-[12px] leading-tight text-mist-500">{caption}</span>
      </div>
    </div>
  );
});

/** Linha da FC do dia. */
export const Sparkline = memo(function Sparkline({ points, height = 56 }: { points: { t: number; v: number }[]; height?: number }) {
  if (points.length < 2) return null;
  const w = 320;
  const ts = points.map((p) => p.t);
  const vs = points.map((p) => p.v);
  const t0 = Math.min(...ts);
  const t1 = Math.max(...ts);
  const lo = Math.min(...vs) - 4;
  const hi = Math.max(...vs) + 4;
  const x = (t: number) => ((t - t0) / (t1 - t0 || 1)) * w;
  const y = (v: number) => height - ((v - lo) / (hi - lo || 1)) * height;
  let d = '';
  points.forEach((p, i) => {
    const gap = i > 0 && p.t - points[i - 1]!.t > 20 * 60_000; // lacuna > 20 min: interrompe a linha
    d += `${i === 0 || gap ? 'M' : 'L'}${x(p.t).toFixed(1)},${y(p.v).toFixed(1)}`;
  });
  return (
    <svg viewBox={`0 0 ${w} ${height}`} preserveAspectRatio="none" className="h-14 w-full" aria-hidden>
      <path d={d} fill="none" stroke="#5fd394" strokeWidth="1.25" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
    </svg>
  );
});

export const STAGE_COLOR: Record<SleepStage, string> = {
  awake: '#e3b65f',
  rem: '#8fe3b0',
  light: '#3dba78',
  deep: '#1f6b45',
};
export const STAGE_LABEL: Record<SleepStage, string> = { awake: 'Acordado', rem: 'REM', light: 'Leve', deep: 'Profundo' };
const STAGE_ROW: Record<SleepStage, number> = { awake: 0, rem: 1, light: 2, deep: 3 };

/** Hipnograma compacto da noite (quando a pulseira fornece estágios). */
export function Hypnogram({ night, stages }: { night: SleepNight; stages: { stage: SleepStage; startAt: string; endAt: string }[] }) {
  const total = minutesBetween(night.startAt, night.endAt);
  const rowH = 14;
  return (
    <div>
      <svg viewBox={`0 0 300 ${rowH * 4}`} preserveAspectRatio="none" className="h-16 w-full" role="img" aria-label="Estágios do sono ao longo da noite">
        {stages.map((s, i) => {
          const x = (minutesBetween(night.startAt, s.startAt) / total) * 300;
          const w = Math.max(0.6, (minutesBetween(s.startAt, s.endAt) / total) * 300);
          return <rect key={i} x={x} y={STAGE_ROW[s.stage] * rowH + 2} width={w} height={rowH - 4} rx="1.5" fill={STAGE_COLOR[s.stage]} />;
        })}
      </svg>
      <div className="mt-2 flex justify-between text-[11px] text-mist-500">
        <span>{fmtClock(night.onsetMin)}</span>
        <span>{fmtClock(night.wakeMin)}</span>
      </div>
    </div>
  );
}

/** Barra de progresso fina, usada para linhas de base em construção. */
export function Progress({ value, max }: { value: number; max: number }) {
  const pct = Math.min(100, (value / max) * 100);
  return (
    <div className="h-[3px] w-full overflow-hidden rounded-full bg-ink-700" role="progressbar" aria-valuenow={value} aria-valuemax={max}>
      <div className={`h-full rounded-full ${pct >= 100 ? 'bg-pulse-500' : 'bg-mist-500'}`} style={{ width: `${pct}%` }} />
    </div>
  );
}

/**
 * Anel de resumo da tela Hoje (Sono · Recuperação · Calorias). SVG puro.
 * `fraction` null = sem dado (só o trilho aparece).
 */
export const RingStat = memo(function RingStat({
  label,
  value,
  unit,
  fraction,
  color,
  caption,
  ariaLabel,
  onClick,
}: {
  label: string;
  value: string;
  unit?: string;
  fraction: number | null;
  color: string;
  caption: string;
  ariaLabel: string;
  onClick?: () => void;
}) {
  const r = 42;
  const c = 2 * Math.PI * r;
  const f = fraction === null ? 0 : Math.max(0, Math.min(1, fraction));
  const empty = fraction === null;
  return (
    <button onClick={onClick} className="tap flex min-w-0 flex-1 flex-col items-center" aria-label={ariaLabel}>
      <div className="relative aspect-square w-full max-w-[112px]">
        <svg viewBox="0 0 100 100" className="h-full w-full -rotate-90" aria-hidden="true">
          <circle cx="50" cy="50" r={r} fill="none" stroke="#1b1f20" strokeWidth="7" />
          {!empty && f > 0 && (
            <circle
              cx="50"
              cy="50"
              r={r}
              fill="none"
              stroke={color}
              strokeWidth="7"
              strokeLinecap="round"
              strokeDasharray={`${c * f} ${c}`}
              style={{ transition: 'stroke-dasharray 900ms cubic-bezier(.2,.7,.2,1)' }}
            />
          )}
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center">
          <span className={`numeral text-[26px] font-light leading-none ${empty ? 'text-mist-600' : 'text-mist-100'}`}>{value}</span>
          {unit && <span className="mt-1 text-[11px] text-mist-500">{unit}</span>}
        </div>
      </div>
      <span className="label mt-2.5" style={{ color: empty ? undefined : color }}>
        {label}
      </span>
      <span className="mt-1 max-w-[13ch] text-center text-[11px] leading-tight text-mist-500">{caption}</span>
    </button>
  );
});

const BAR_ORDER: SleepStage[] = ['deep', 'light', 'rem', 'awake'];

/** Barra horizontal empilhada dos estágios de uma noite + legenda com minutos. */
export const StageBar = memo(function StageBar({ minutes, fmt }: { minutes: Record<SleepStage, number>; fmt: (min: number) => string }) {
  const total = BAR_ORDER.reduce((s, k) => s + minutes[k], 0) || 1;
  return (
    <div>
      <div className="flex h-3 w-full overflow-hidden rounded-full bg-ink-700" role="img" aria-label={BAR_ORDER.map((k) => `${STAGE_LABEL[k]} ${fmt(minutes[k])}`).join(', ')}>
        {BAR_ORDER.map((k) => (minutes[k] > 0 ? <span key={k} style={{ width: `${(minutes[k] / total) * 100}%`, background: STAGE_COLOR[k] }} /> : null))}
      </div>
      <div className="mt-3 grid grid-cols-4 gap-2">
        {BAR_ORDER.map((k) => (
          <div key={k}>
            <p className="flex items-center gap-1.5 text-[11px] text-mist-500">
              <span className="h-1.5 w-1.5 rounded-full" style={{ background: STAGE_COLOR[k] }} />
              {STAGE_LABEL[k]}
            </p>
            <p className="numeral mt-1 text-[15px] text-mist-200">{fmt(minutes[k])}</p>
          </div>
        ))}
      </div>
    </div>
  );
});
