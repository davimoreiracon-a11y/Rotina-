/**
 * Leitura da H59 pelo próprio app (Web Bluetooth). Espelha helper/pulse_helper/adapter.py:
 * mesmos comandos de LEITURA, mesma ordem e o mesmo formato de lote aceito pelo servidor.
 * Disponível onde o navegador oferece Web Bluetooth (no iPhone: navegador Bluefy;
 * o Safari não oferece). Nunca altera relógio, configuração, firmware ou calibração.
 */
import * as P from './protocol';

export const WEB_HELPER_VERSION = 'web-0.1.0';

/** Transporte mínimo (permite testar a leitura sem Bluetooth). */
export interface BandTransport {
  writeUart(data: Uint8Array): Promise<void>;
  writeBc(data: Uint8Array): Promise<void>;
  onUart(cb: (data: Uint8Array) => void): Promise<void>;
  onBc(cb: (data: Uint8Array) => void): Promise<boolean>;
  readDeviceInfo(): Promise<{ firmware_version?: string; hardware_version?: string }>;
  isConnected(): boolean;
  disconnect(): void;
}

export interface ReadOptions {
  tz: string;
  days: number;
  /** Usuário do QWatch Pro (parte antes do @). Sem ele, sono e SpO2 não são lidos. */
  bcAccount: string | null;
  now?: Date;
  onProgress?: (msg: string) => void;
  /** Espera de silêncio/limite por requisição (ms); reduzidos nos testes. */
  timing?: { quietMs: number; maxMs: number; bcMaxMs?: number; gapMs?: number };
}

// ---------- Web Bluetooth (tipos mínimos; o TS não traz os da API) ----------
interface Char {
  value?: DataView;
  writeValueWithoutResponse?(d: BufferSource): Promise<void>;
  writeValue(d: BufferSource): Promise<void>;
  readValue(): Promise<DataView>;
  startNotifications(): Promise<Char>;
  addEventListener(t: 'characteristicvaluechanged', cb: (e: Event) => void): void;
}
interface Service {
  getCharacteristic(u: string | number): Promise<Char>;
}
interface Gatt {
  connected: boolean;
  connect(): Promise<Gatt>;
  disconnect(): void;
  getPrimaryService(u: string | number): Promise<Service>;
}
interface BtDevice {
  name?: string;
  gatt?: Gatt;
}
interface Bluetooth {
  requestDevice(o: unknown): Promise<BtDevice>;
}

export const webBluetoothAvailable = () => typeof navigator !== 'undefined' && !!(navigator as unknown as { bluetooth?: Bluetooth }).bluetooth;

const view = (e: Event) => {
  const v = (e.target as unknown as Char).value!;
  return new Uint8Array(v.buffer.slice(v.byteOffset, v.byteOffset + v.byteLength));
};

/** Abre o seletor do navegador (precisa de toque do usuário) e conecta à pulseira. */
export async function connectH59(opts: { showAll?: boolean } = {}): Promise<{ transport: BandTransport; name: string }> {
  const bt = (navigator as unknown as { bluetooth?: Bluetooth }).bluetooth;
  if (!bt) throw new Error('Este navegador não tem Bluetooth para páginas web.');
  // A H59 não anuncia o serviço UART: o filtro é pelo nome (ex. "H59_8204").
  // "Mostrar todos": para quando o iPhone mostra a pulseira com outro nome (ou sem nome).
  const services = [P.UART_SERVICE, P.BC_SERVICE, P.DIS_SERVICE];
  const dev = await bt.requestDevice(opts.showAll ? { acceptAllDevices: true, optionalServices: services } : { filters: [{ namePrefix: 'H59' }], optionalServices: services });
  const gatt = await dev.gatt!.connect();
  let uartSvc: Service;
  try {
    uartSvc = await gatt.getPrimaryService(P.UART_SERVICE);
  } catch {
    gatt.disconnect();
    throw new Error(`"${dev.name ?? 'Aparelho sem nome'}" não é a pulseira H59 (não tem o serviço de dados dela). Tente outro da lista.`);
  }
  const rx = await uartSvc.getCharacteristic(P.UART_RX_WRITE);
  const tx = await uartSvc.getCharacteristic(P.UART_TX_NOTIFY);
  let bcSvc: Service | null = null;
  try {
    bcSvc = await gatt.getPrimaryService(P.BC_SERVICE);
  } catch {
    bcSvc = null;
  }
  const write = (c: Char, d: Uint8Array) => {
    const buf = Uint8Array.from(d);
    return c.writeValueWithoutResponse ? c.writeValueWithoutResponse(buf) : c.writeValue(buf);
  };
  let bcWrite: Char | null = null;
  const transport: BandTransport = {
    writeUart: (d) => write(rx, d),
    async writeBc(d) {
      if (!bcWrite) throw new Error('canal bc indisponível');
      await write(bcWrite, d);
    },
    async onUart(cb) {
      tx.addEventListener('characteristicvaluechanged', (e) => cb(view(e)));
      await tx.startNotifications();
    },
    async onBc(cb) {
      if (!bcSvc) return false;
      try {
        bcWrite = await bcSvc.getCharacteristic(P.BC_WRITE);
        const n = await bcSvc.getCharacteristic(P.BC_NOTIFY);
        n.addEventListener('characteristicvaluechanged', (e) => cb(view(e)));
        await n.startNotifications();
        return true;
      } catch {
        return false;
      }
    },
    async readDeviceInfo() {
      const out: { firmware_version?: string; hardware_version?: string } = {};
      try {
        const dis = await gatt.getPrimaryService(P.DIS_SERVICE);
        for (const [k, u] of [['firmware_version', P.DIS_FIRMWARE], ['hardware_version', P.DIS_HARDWARE]] as const) {
          try {
            const v = await (await dis.getCharacteristic(u)).readValue();
            out[k] = new TextDecoder().decode(v).replace(/[\0\s]+$/, '');
          } catch {
            /* característica ausente */
          }
        }
      } catch {
        /* sem Device Information Service */
      }
      return out;
    },
    isConnected: () => gatt.connected,
    disconnect: () => gatt.disconnect(),
  };
  return { transport, name: dev.name ?? 'H59' };
}

// ---------- leitura do histórico (mesmo fluxo do helper) ----------
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function readH59History(t: BandTransport, o: ReadOptions): Promise<Record<string, unknown>> {
  const timing = { bcMaxMs: 4500, gapMs: 400, ...(o.timing ?? { quietMs: 700, maxMs: 4000 }) };
  const errors: string[] = [];
  const raw: { channel: string; command: string; payload_hex: string; context: Record<string, unknown> }[] = [];
  const progress = o.onProgress ?? (() => undefined);
  let uart: Uint8Array[] = [];
  let lastAt = 0;
  await t.onUart((p) => {
    if (!P.verifyUart(p)) return void errors.push(`pacote UART com checksum inválido descartado (${P.hex(p)})`);
    uart.push(p);
    lastAt = Date.now();
  });
  /** Espera até `quietMs` sem pacotes novos depois do primeiro, no máximo `maxMs`. */
  const settle = async (has: () => boolean, maxMs = timing.maxMs) => {
    const t0 = Date.now();
    while (Date.now() - t0 < maxMs) {
      await sleep(50);
      if (has() && Date.now() - lastAt >= timing.quietMs) return;
    }
  };
  const uartRequest = async (cmd: number, packet: Uint8Array, context: Record<string, unknown>, maxMs?: number) => {
    uart = [];
    await t.writeUart(packet);
    await settle(() => uart.some((p) => p[0] === cmd || p[0] === (cmd | 0x80)), maxMs);
    const got = uart.filter((p) => p[0] === cmd || p[0] === (cmd | 0x80));
    if (got.some((p) => p[0] === (cmd | 0x80))) errors.push(`pulseira respondeu 'não suportado' ao cmd ${cmd}`);
    for (const p of got) raw.push({ channel: 'uart', command: String(cmd), payload_hex: P.hex(p), context });
    if (!got.length) errors.push(`sem resposta ao cmd ${cmd} (${JSON.stringify(context)})`);
    return got.filter((p) => p[0] === cmd);
  };

  const iso = (w: P.Wall) => P.isoUtc(P.wallToUtc(w, o.tz));
  const batch = { heart_rate: [] as unknown[], hrv: [] as unknown[], steps: [] as unknown[], oxygen: [] as unknown[], sleep_sessions: [] as unknown[] };
  const today = P.wallToday(o.now ?? new Date(), o.tz);
  const device: Record<string, unknown> = await t.readDeviceInfo();
  const capabilities: Record<string, unknown> = { uart_channel: true, bc_channel: false };

  progress('Lendo bateria…');
  const bat = P.parseBattery((await uartRequest(P.CMD_BATTERY, P.uartPacket(P.CMD_BATTERY), {}, 1500))[0]);
  if (bat) capabilities.battery_percent_at_sync = bat.level;

  for (let d = o.days; d >= 0; d--) {
    if (!t.isConnected()) {
      errors.push('conexão BLE perdida durante a sincronização');
      break;
    }
    const mid = P.addWallDays(today, -d);
    const ctx = { day_offset: d, local_midnight: iso(mid) };
    const label = d === 0 ? 'hoje' : d === 1 ? 'ontem' : `${d} dias atrás`;
    progress(`Frequência cardíaca de ${label}…`);
    for (const s of P.parseHrHistory(await uartRequest(P.CMD_HR_HISTORY, P.hrHistoryRequest(mid), ctx), mid))
      batch.heart_rate.push({ measured_at: iso(s.at), value: s.value, collection_method: 'ppg_periodic' });
    progress(`HRV de ${label}…`);
    for (const s of P.parseSlotHistory(await uartRequest(P.CMD_HRV_HISTORY, P.hrvHistoryRequest(d), ctx), P.CMD_HRV_HISTORY, mid))
      batch.hrv.push({ measured_at: iso(s.at), value: s.value, metric: 'vendor_unspecified', collection_method: 'device_algorithm' });
    progress(`Passos e calorias de ${label}…`);
    for (const st of P.parseSteps(await uartRequest(P.CMD_STEPS_HISTORY, P.stepsHistoryRequest(d), ctx)))
      batch.steps.push({ start_at: iso(st.start), interval_minutes: st.intervalMinutes, steps: st.steps, energy_kcal: Math.round(st.caloriesRaw) / 100, distance_m: st.distanceM, collection_method: 'accelerometer' });
  }

  if (o.bcAccount && t.isConnected()) {
    const reasm = new P.BcReassembler();
    let frames: [number, Uint8Array][] = [];
    const ok = await t.onBc((chunk) => {
      frames.push(...reasm.feed(chunk));
      lastAt = Date.now();
    });
    if (!ok) errors.push('canal bc indisponível neste firmware');
    else {
      capabilities.bc_channel = true;
      const bcRequest = async (typ: number, body: Uint8Array, context: Record<string, unknown>) => {
        frames = [];
        await t.writeBc(P.bcFrame(typ, body));
        await settle(() => frames.some(([ty]) => ty === typ), timing.bcMaxMs);
        const got = frames.filter(([ty]) => ty === typ).map(([, b]) => b);
        for (const b of got) raw.push({ channel: 'bc', command: `0x${typ.toString(16).padStart(2, '0')}`, payload_hex: P.hex(b), context });
        return got.sort((a, b) => b.length - a.length)[0] ?? null;
      };
      await t.writeBc(P.bcFrame(P.BC_LOGIN, P.bcLoginBody(o.bcAccount)));
      await sleep(timing.gapMs);
      await t.writeBc(P.bcFrame(P.BC_INIT));
      await sleep(timing.gapMs);
      progress('Sono…');
      const sleepBody = await bcRequest(P.BC_SLEEP, Uint8Array.from([0xff, 0x01]), { note: 'blob com todas as noites' });
      if (sleepBody)
        for (const r of P.parseSleepBlob(sleepBody, today))
          batch.sleep_sessions.push({
            start_at: iso(r.start),
            end_at: iso(r.end),
            collection_method: 'device_algorithm',
            quality: r.onsetBeforeMidnightUnconfirmed ? 'limited' : null,
            stages: r.stages.map((s) => ({ stage: s.stage, start_at: iso(s.start), end_at: iso(s.end) })),
          });
      for (let d = o.days; d >= 0; d--) {
        progress(`Oxigênio (SpO2) de ${d === 0 ? 'hoje' : d === 1 ? 'ontem' : `${d} dias atrás`}…`);
        const mid = P.addWallDays(today, -d);
        for (const h of P.parseSpo2Body((await bcRequest(P.BC_SPO2, Uint8Array.from([(-d) & 0xff]), { day_offset: d })) ?? new Uint8Array(), mid))
          batch.oxygen.push({ measured_at: iso(h.start), value: h.max, value_min: h.min, value_max: h.max, aggregation: 'hourly_range', collection_method: 'device_algorithm' });
      }
    }
  }

  return {
    helper_version: WEB_HELPER_VERSION,
    parser_version: P.PARSER_VERSION,
    device: { ...device, capabilities },
    ...batch,
    raw_records: raw,
    helper_errors: errors.slice(0, 20),
  };
}
