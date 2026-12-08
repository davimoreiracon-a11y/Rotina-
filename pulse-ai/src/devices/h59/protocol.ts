/**
 * Protocolo H59 — versão TypeScript (navegador) do helper/pulse_helper/protocol.py.
 * Mesmas regras, mesmos comandos (lista FECHADA de leitura) e mesmos decodificadores,
 * conferidos na pulseira do usuário (firmware H59_2.00.16) contra o app oficial.
 * Fonte dos fatos de protocolo: projeto OpenH59 (reimplementado, sem copiar código).
 * Qualquer mudança aqui deve ser espelhada no Python (e vice-versa).
 */

export const PARSER_VERSION = 'h59-0.2.0';

// UUIDs observados na pulseira do usuário (inspect, 07/12/2026) e documentados pelo OpenH59.
export const UART_SERVICE = '6e40fff0-b5a3-f393-e0a9-e50e24dcca9e';
export const UART_RX_WRITE = '6e400002-b5a3-f393-e0a9-e50e24dcca9e';
export const UART_TX_NOTIFY = '6e400003-b5a3-f393-e0a9-e50e24dcca9e';
export const BC_SERVICE = 'de5bf728-d711-4e47-af26-65e3012a5dc7';
export const BC_WRITE = 'de5bf72a-d711-4e47-af26-65e3012a5dc7';
export const BC_NOTIFY = 'de5bf729-d711-4e47-af26-65e3012a5dc7';
// Device Information Service (padrão Bluetooth SIG, somente leitura).
export const DIS_SERVICE = 0x180a;
export const DIS_FIRMWARE = 0x2a26;
export const DIS_HARDWARE = 0x2a27;

export const CMD_BATTERY = 3;
export const CMD_HR_HISTORY = 21;
export const CMD_HRV_HISTORY = 57;
export const CMD_STEPS_HISTORY = 67;
const READ_ONLY_COMMANDS = new Set([CMD_BATTERY, CMD_HR_HISTORY, CMD_HRV_HISTORY, CMD_STEPS_HISTORY]);

export const BC_LOGIN = 0x4a;
export const BC_INIT = 0x30;
export const BC_SLEEP = 0x27;
export const BC_SPO2 = 0x2a;
const BC_READ_TYPES = new Set([BC_LOGIN, BC_INIT, BC_SLEEP, BC_SPO2]);

export const SLEEP_STAGE: Record<number, 'light' | 'deep' | 'rem' | 'awake'> = { 2: 'light', 3: 'deep', 4: 'rem', 5: 'awake' };

export class ProtocolError extends Error {}

// ---------- enquadramento ----------
export const checksum = (d: Uint8Array) => d.slice(0, 15).reduce((s, b) => s + b, 0) & 0xff;

/** Quadro fixo de 16 bytes: [cmd][payload…14][checksum]. Só aceita comandos de leitura. */
export function uartPacket(cmd: number, payload: ArrayLike<number> = []): Uint8Array {
  if (!READ_ONLY_COMMANDS.has(cmd)) throw new ProtocolError(`comando ${cmd} fora da lista de leitura permitida`);
  if (payload.length > 14) throw new ProtocolError('payload maior que 14 bytes');
  const p = new Uint8Array(16);
  p[0] = cmd;
  p.set(Array.from(payload), 1);
  p[15] = checksum(p);
  return p;
}

export const verifyUart = (p: Uint8Array) => p.length === 16 && p[15] === checksum(p);

export function crc16Modbus(data: Uint8Array): number {
  let crc = 0xffff;
  for (const b of data) {
    crc ^= b;
    for (let i = 0; i < 8; i++) crc = crc & 1 ? (crc >>> 1) ^ 0xa001 : crc >>> 1;
  }
  return crc;
}

/** Canal "bc": 0xBC | tipo | tamanho (u16 LE) | CRC16-Modbus do corpo (u16 LE) | corpo. */
export function bcFrame(typ: number, body: Uint8Array = new Uint8Array()): Uint8Array {
  if (!BC_READ_TYPES.has(typ)) throw new ProtocolError(`tipo bc 0x${typ.toString(16)} fora da lista permitida`);
  const f = new Uint8Array(6 + body.length);
  const crc = crc16Modbus(body);
  f.set([0xbc, typ, body.length & 0xff, body.length >> 8, crc & 0xff, crc >> 8]);
  f.set(body, 6);
  return f;
}

/** Remonta quadros bc fragmentados e descarta os de CRC inválido. */
export class BcReassembler {
  private buf: number[] = [];
  feed(chunk: Uint8Array): [number, Uint8Array][] {
    this.buf.push(...chunk);
    const out: [number, Uint8Array][] = [];
    for (;;) {
      const i = this.buf.indexOf(0xbc);
      if (i < 0) {
        this.buf = [];
        return out;
      }
      this.buf.splice(0, i);
      if (this.buf.length < 6) return out;
      const ln = this.buf[2]! | (this.buf[3]! << 8);
      const crc = this.buf[4]! | (this.buf[5]! << 8);
      if (this.buf.length < 6 + ln) return out;
      const body = Uint8Array.from(this.buf.slice(6, 6 + ln));
      const typ = this.buf[1]!;
      this.buf.splice(0, 6 + ln);
      if (crc16Modbus(body) === crc) out.push([typ, body]);
    }
  }
}

/** Login do canal bc: 01 01 00 + usuário QWatch em UTF-16 LE com BOM FF FE (como no OpenH59). */
export function bcLoginBody(account: string): Uint8Array {
  const out = [1, 1, 0, 0xff, 0xfe];
  for (let i = 0; i < account.length; i++) {
    const c = account.charCodeAt(i);
    out.push(c & 0xff, c >> 8);
  }
  return Uint8Array.from(out);
}

// ---------- tempo de parede (a pulseira usa hora local "ingênua") ----------
/** Data local (sem hora) e minutos de parede a partir da meia-noite dela. */
export interface Wall {
  y: number;
  m: number; // 1–12
  d: number;
  min: number;
}

/** Desloca a data de parede em `days` dias. */
export function addWallDays(w: Wall, days: number): Wall {
  const t = new Date(Date.UTC(w.y, w.m - 1, w.d + days));
  return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate(), min: w.min };
}

function tzOffsetMs(instant: number, tz: string): number {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(new Date(instant));
  const g = (t: string) => Number(parts.find((p) => p.type === t)!.value);
  return Date.UTC(g('year'), g('month') - 1, g('day'), g('hour'), g('minute'), g('second')) - Math.floor(instant / 1000) * 1000;
}

/** Hora de parede no fuso `tz` → instante UTC (ms). */
export function wallToUtc(w: Wall, tz: string): number {
  const naive = Date.UTC(w.y, w.m - 1, w.d, 0, w.min);
  let utc = naive - tzOffsetMs(naive, tz);
  const o2 = tzOffsetMs(utc, tz);
  if (naive - o2 !== utc) utc = naive - o2;
  return utc;
}

/** Data de parede de hoje no fuso `tz`. */
export function wallToday(now: Date, tz: string): Wall {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now).split('-').map(Number);
  return { y: p[0]!, m: p[1]!, d: p[2]!, min: 0 };
}

export const isoUtc = (ms: number) => new Date(ms).toISOString().replace('.000Z', 'Z');

// ---------- requisições ----------
/** Meia-noite local codificada como se fosse UTC (relógio ingênuo da pulseira). */
export const naiveMidnightTs = (w: Wall) => Date.UTC(w.y, w.m - 1, w.d) / 1000;

export function hrHistoryRequest(midnight: Wall): Uint8Array {
  const ts = naiveMidnightTs(midnight);
  return uartPacket(CMD_HR_HISTORY, [ts & 0xff, (ts >>> 8) & 0xff, (ts >>> 16) & 0xff, (ts >>> 24) & 0xff]);
}
export const hrvHistoryRequest = (dayOffset: number) => uartPacket(CMD_HRV_HISTORY, [dayOffset]);
export const stepsHistoryRequest = (dayOffset: number) => uartPacket(CMD_STEPS_HISTORY, [dayOffset, 0x0f, 0x00, 0x5f, 0x01]);

// ---------- decodificadores ----------
export interface Sample {
  at: Wall;
  value: number;
}

export function parseBattery(p: Uint8Array | undefined): { level: number; charging: boolean } | null {
  if (!p || p.length < 3 || p[0] !== CMD_BATTERY || p[1]! > 100) return null;
  return { level: p[1]!, charging: !!p[2] };
}

/** FC cmd 21: valor a cada 5 min desde a meia-noite local. Conferido 12/12 com o app oficial. */
export function parseHrHistory(packets: Uint8Array[], midnight: Wall): Sample[] {
  const values: number[] = [];
  for (const p of packets.filter((x) => x[0] === CMD_HR_HISTORY).sort((a, b) => a[1]! - b[1]!)) {
    if (p[1] === 0xff) return [];
    if (p[1] === 0) continue;
    values.push(...(p[1] === 1 ? p.slice(6, 15) : p.slice(2, 15)));
  }
  return values.slice(0, 288).flatMap((v, i) => (v ? [{ at: { ...midnight, min: 5 * i }, value: v }] : []));
}

/** HRV cmd 57: o 1º byte do bloco 1 não é medição (conferido 10/10 com o app oficial). */
export function parseSlotHistory(packets: Uint8Array[], cmd: number, midnight: Wall): Sample[] {
  let interval = 30;
  const values = new Map<number, number>();
  for (const p of packets) {
    if (p[0] !== cmd) continue;
    if (p[1] === 0xff) return [];
    if (p[1] === 0) {
      interval = p[3] || 30;
      continue;
    }
    p.slice(2, 15).forEach((v, pos) => {
      const slot = (p[1]! - 1) * 13 + pos - 1;
      if (v && slot >= 0) values.set(slot, v);
    });
  }
  return [...values.entries()]
    .sort((a, b) => a[0] - b[0])
    .filter(([s]) => interval * s < 1440)
    .map(([s, v]) => ({ at: { ...midnight, min: interval * s }, value: v }));
}

const bcd = (b: number) => (b >> 4) * 10 + (b & 0x0f);

export interface StepSlot {
  start: Wall;
  steps: number;
  caloriesRaw: number;
  distanceM: number;
  intervalMinutes: number;
}

/** Passos cmd 67: blocos de 1 h no firmware 2.00.16; calorias em 0,01 kcal (conferido com o app). */
export function parseSteps(packets: Uint8Array[]): StepSlot[] {
  const out: StepSlot[] = [];
  for (const p of packets) {
    if (p.length < 13 || p[0] !== CMD_STEPS_HISTORY || p[1] === 0xf0 || p[1] === 0xff) continue;
    const y = 2000 + bcd(p[1]!);
    const m = bcd(p[2]!);
    const d = bcd(p[3]!);
    const hour = Math.floor(p[4]! / 4);
    if (m < 1 || m > 12 || d < 1 || d > 31 || hour > 23) continue;
    out.push({ start: { y, m, d, min: hour * 60 + (p[4]! % 4) * 15 }, steps: p[9]! | (p[10]! << 8), caloriesRaw: p[7]! | (p[8]! << 8), distanceM: p[11]! | (p[12]! << 8), intervalMinutes: 15 });
  }
  const idx = [...new Set(out.map((s) => s.start.min / 15))].sort((a, b) => a - b);
  const gaps = idx.slice(1).map((b, i) => b - idx[i]!).filter((g) => g > 0);
  const quarters = gaps.length ? Math.min(...gaps) : idx.length && idx[0]! % 4 === 0 ? 4 : 1;
  for (const s of out) s.intervalMinutes = 15 * quarters;
  return out;
}

export interface OxygenHour {
  start: Wall;
  min: number;
  max: number;
}

/** SpO2 bc 0x2A: [dia] + 24 pares (mín, máx) por hora; 00 00 = sem medição. Conferido 10/10. */
export function parseSpo2Body(body: Uint8Array, midnight: Wall): OxygenHour[] {
  const pairs = body.slice(1);
  const out: OxygenHour[] = [];
  for (let h = 0; h < Math.min(24, Math.floor(pairs.length / 2)); h++) {
    const lo = pairs[2 * h]!;
    const hi = pairs[2 * h + 1]!;
    if (hi) out.push({ start: { ...midnight, min: h * 60 }, min: lo || hi, max: hi });
  }
  return out;
}

export interface SleepRecord {
  start: Wall;
  end: Wall;
  stages: { stage: 'light' | 'deep' | 'rem' | 'awake'; start: Wall; end: Wall }[];
  onsetBeforeMidnightUnconfirmed: boolean;
}

/**
 * Sono bc 0x27: [N] + N registros [idx][?][início u16][fim u16] + pares (estágio, minutos).
 * idx 0 = noite que termina hoje. Início > fim: começou no dia anterior (não confirmado na pulseira).
 */
export function parseSleepBlob(body: Uint8Array, today: Wall): SleepRecord[] {
  const out: SleepRecord[] = [];
  if (body.length < 8) return out;
  let i = 1;
  for (let r = 0; r < body[0]!; r++) {
    if (i + 6 > body.length) break;
    const idx = body[i]!;
    const startMin = body[i + 2]! | (body[i + 3]! << 8);
    const endMin = body[i + 4]! | (body[i + 5]! << 8);
    if (startMin >= 1440 || endMin >= 1440) throw new ProtocolError('horário de sono fora da faixa');
    const duration = (((endMin - startMin) % 1440) + 1440) % 1440;
    i += 6;
    const base = addWallDays({ ...today, min: 0 }, -idx);
    const crosses = startMin > endMin;
    const start: Wall = { ...base, min: startMin - (crosses ? 1440 : 0) };
    const rec: SleepRecord = { start, end: { ...start, min: start.min + duration }, stages: [], onsetBeforeMidnightUnconfirmed: crosses };
    let acc = 0;
    let t = start.min;
    while (i + 2 <= body.length && acc < duration) {
      const stage = SLEEP_STAGE[body[i]!];
      const minutes = body[i + 1]!;
      if (!stage) break;
      if (minutes) {
        rec.stages.push({ stage, start: { ...base, min: t }, end: { ...base, min: t + minutes } });
        t += minutes;
      }
      acc += minutes;
      i += 2;
    }
    if (rec.stages.length) out.push(rec);
  }
  return out;
}

export const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
export const fromHex = (h: string) => Uint8Array.from(h.match(/../g) ?? [], (x) => parseInt(x, 16));
