/** Utilidades de data. Dias são sempre calculados no fuso do usuário. */

export type DayKey = string; // AAAA-MM-DD no fuso do usuário

const fmtCache = new Map<string, Intl.DateTimeFormat>();
function fmt(tz: string) {
  let f = fmtCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-CA', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
    fmtCache.set(tz, f);
  }
  return f;
}

/**
 * Fusos só mudam de deslocamento em fronteiras de 15 min (inclusive fusos de
 * 30/45 min e horário de verão). Por isso formatamos UMA vez por bloco de 15 min
 * e derivamos o restante — Intl.formatToParts é caro para dezenas de milhares de leituras.
 */
const BLOCK = 15 * 60_000;
const blockCache = new Map<string, { day: DayKey; minute: number }>();

function local(iso: string | Date, tz: string) {
  const t = typeof iso === 'string' ? Date.parse(iso) : iso.getTime();
  const start = Math.floor(t / BLOCK) * BLOCK;
  const key = tz + '|' + start;
  let b = blockCache.get(key);
  if (!b) {
    const p: Record<string, string> = {};
    for (const x of fmt(tz).formatToParts(new Date(start))) p[x.type] = x.value;
    b = { day: `${p.year}-${p.month}-${p.day}`, minute: Number(p.hour) * 60 + Number(p.minute) };
    if (blockCache.size > 50_000) blockCache.clear();
    blockCache.set(key, b);
  }
  return { day: b.day, minute: b.minute + Math.floor((t - start) / 60_000) };
}

export function dayKey(iso: string | Date, tz: string): DayKey {
  return local(iso, tz).day;
}

/** Minutos desde a meia-noite local (0–1439). */
export function minuteOfDay(iso: string | Date, tz: string): number {
  return local(iso, tz).minute;
}

export function addDays(day: DayKey, n: number): DayKey {
  const d = new Date(day + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Lista de dias [from, to] inclusivos. */
export function dayRange(from: DayKey, to: DayKey): DayKey[] {
  const out: DayKey[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
}

export const minutesBetween = (a: string, b: string) => (Date.parse(b) - Date.parse(a)) / 60000;

export function defaultTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

export function groupByDay<T>(items: readonly T[], at: (t: T) => string, tz: string) {
  const m = new Map<DayKey, T[]>();
  for (const it of items) {
    const k = dayKey(at(it), tz);
    const arr = m.get(k);
    if (arr) arr.push(it);
    else m.set(k, [it]);
  }
  return m;
}
