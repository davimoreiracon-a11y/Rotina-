const MONTHS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const WEEKDAYS = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];

/** "2026-12-06" → "6 dez" */
export function fmtDayShort(day: string): string {
  const [, m, d] = day.split('-');
  return `${Number(d)} ${MONTHS[Number(m) - 1]}`;
}

export function fmtWeekday(day: string): string {
  return WEEKDAYS[new Date(day + 'T12:00:00Z').getUTCDay()]!;
}

/** 452 → "7h 32min" */
export function fmtDuration(min: number): string {
  const m = Math.round(min);
  const h = Math.floor(m / 60);
  const r = m % 60;
  if (h === 0) return `${r}min`;
  return r === 0 ? `${h}h` : `${h}h ${String(r).padStart(2, '0')}min`;
}

/** Minutos desde a meia-noite (aceita negativos) → "23:40" */
export function fmtClock(min: number): string {
  const m = ((Math.round(min) % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

export function fmtTime(iso: string, tz: string): string {
  return new Intl.DateTimeFormat('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: tz, hourCycle: 'h23' }).format(new Date(iso));
}

export function fmtDateTime(iso: string, tz: string): string {
  return new Intl.DateTimeFormat('pt-BR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: tz, hourCycle: 'h23' }).format(new Date(iso));
}

export const fmtInt = (n: number) => new Intl.NumberFormat('pt-BR').format(Math.round(n));

export const signed = (n: number, unit = '') => `${n > 0 ? '+' : n < 0 ? '−' : '±'}${Math.abs(n)}${unit}`;

export const fmtDec = (n: number, digits = 1) => new Intl.NumberFormat('pt-BR', { maximumFractionDigits: digits }).format(n);

/** Valor para <input type="datetime-local"> no fuso do aparelho. */
export function localInputValue(d: Date) {
  const off = d.getTimezoneOffset();
  return new Date(d.getTime() - off * 60_000).toISOString().slice(0, 16);
}
