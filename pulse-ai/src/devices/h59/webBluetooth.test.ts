import { describe, expect, it } from 'vitest';
import * as P from './protocol';
import { readH59History, type BandTransport } from './webBluetooth';

const HRV = ['3900051e00000000000000000000005c', '390100220030002f002f0032002b0047', '39022e0026002b00200031000000000b', '3903000000000000000000000000003c'];
const STEPS = ['4326120836000f8d028f0068000000', '4326120838010f0d08ce014b010000'].map((h) => h + '00');

/** Pulseira simulada: responde só aos comandos de leitura conhecidos, com pacotes reais. */
function fakeBand(opts: { bc?: boolean } = {}) {
  const written: { ch: string; hex: string }[] = [];
  let uartCb: (d: Uint8Array) => void = () => undefined;
  let bcCb: (d: Uint8Array) => void = () => undefined;
  const pkt = (...b: number[]) => {
    const p = new Uint8Array(16);
    p.set(b);
    p[15] = P.checksum(p);
    return p;
  };
  const t: BandTransport = {
    async writeUart(d) {
      written.push({ ch: 'uart', hex: P.hex(d) });
      const cmd = d[0];
      setTimeout(() => {
        if (cmd === P.CMD_BATTERY) uartCb(pkt(3, 82, 0));
        if (cmd === P.CMD_HR_HISTORY) [pkt(21, 0, 24, 5), pkt(21, 1, 0, 0, 0, 0, 60, 0, 62), pkt(21, 2, ...Array(13).fill(70))].forEach(uartCb);
        if (cmd === P.CMD_HRV_HISTORY) (d[1] === 0 ? HRV : ['39ff']).map((h) => (h.length === 4 ? pkt(0x39, 0xff) : P.fromHex(h))).forEach(uartCb);
        if (cmd === P.CMD_STEPS_HISTORY && d[1] === 0) STEPS.map(P.fromHex).forEach((p) => uartCb(Uint8Array.from([...p, 0].slice(0, 16)).map((x, i, a) => (i === 15 ? P.checksum(a) : x))));
      }, 5);
    },
    async writeBc(d) {
      written.push({ ch: 'bc', hex: P.hex(d) });
      const typ = d[1];
      setTimeout(() => {
        if (typ === P.BC_SPO2 && d[6] === 0) {
          const f = P.bcFrame(P.BC_SPO2, Uint8Array.from([0, 97, 97, 98, 98, ...Array(44).fill(0)]));
          bcCb(f.slice(0, 7));
          bcCb(f.slice(7)); // fragmentado, como no BLE real
        }
        if (typ === P.BC_SLEEP) {
          const s = 39;
          const e = 39 + 537;
          bcCb(P.bcFrame(P.BC_SLEEP, Uint8Array.from([1, 0, 0, s & 0xff, s >> 8, e & 0xff, e >> 8, 2, 200, 3, 103, 2, 162, 4, 66, 5, 6])));
        }
      }, 5);
    },
    async onUart(cb) {
      uartCb = cb;
    },
    async onBc(cb) {
      bcCb = cb;
      return opts.bc ?? true;
    },
    readDeviceInfo: async () => ({ firmware_version: 'H59_2.00.16_260429', hardware_version: 'H59_V2.0' }),
    isConnected: () => true,
    disconnect: () => undefined,
  };
  return { t, written };
}

const now = new Date('2026-12-08T13:30:00Z');
const timing = { quietMs: 30, maxMs: 300, bcMaxMs: 300, gapMs: 10 };

describe('leitura pelo app (Web Bluetooth)', () => {
  it('lê FC, HRV, passos, sono e SpO2 no formato do servidor', async () => {
    const { t } = fakeBand();
    const b = (await readH59History(t, { tz: 'America/Sao_Paulo', days: 1, bcAccount: 'usuario', now, timing })) as Record<string, any>;
    expect(b.helper_version).toBe('web-0.1.0');
    expect(b.parser_version).toBe('h59-0.2.0');
    expect(b.device).toMatchObject({ firmware_version: 'H59_2.00.16_260429', capabilities: { battery_percent_at_sync: 82, bc_channel: true } });
    expect(b.heart_rate[0]).toEqual({ measured_at: '2026-12-07T03:00:00Z', value: 60, collection_method: 'ppg_periodic' });
    expect(b.hrv.slice(0, 2).map((x: any) => [x.measured_at, x.value])).toEqual([['2026-12-08T03:00:00Z', 34], ['2026-12-08T04:00:00Z', 48]]);
    expect(b.steps.map((x: any) => [x.start_at, x.interval_minutes, x.steps])).toEqual([['2026-12-08T16:30:00Z', 30, 143], ['2026-12-08T17:00:00Z', 30, 462]]);
    expect(b.steps[0].energy_kcal).toBe(6.53); // bruto 653 × 0,01 kcal
    const [night] = b.sleep_sessions;
    expect([night.start_at, night.end_at]).toEqual(['2026-12-08T03:39:00Z', '2026-12-08T12:36:00Z']);
    expect(night.stages).toHaveLength(5);
    expect(b.oxygen.map((x: any) => [x.measured_at, x.value])).toEqual([['2026-12-08T03:00:00Z', 97], ['2026-12-08T04:00:00Z', 98]]);
    expect(b.raw_records.length).toBeGreaterThan(5);
  });

  it('só envia comandos da lista de leitura', async () => {
    const { t, written } = fakeBand();
    await readH59History(t, { tz: 'America/Sao_Paulo', days: 2, bcAccount: 'usuario', now, timing });
    const uart = new Set(written.filter((w) => w.ch === 'uart').map((w) => parseInt(w.hex.slice(0, 2), 16)));
    const bc = new Set(written.filter((w) => w.ch === 'bc').map((w) => parseInt(w.hex.slice(2, 4), 16)));
    expect([...uart].sort((a, b) => a - b)).toEqual([3, 21, 57, 67]);
    expect([...bc].sort((a, b) => a - b)).toEqual([0x27, 0x2a, 0x30, 0x4a]);
  });

  it('sem usuário do QWatch: não usa o canal bc', async () => {
    const { t, written } = fakeBand();
    const b = (await readH59History(t, { tz: 'America/Sao_Paulo', days: 0, bcAccount: null, now, timing })) as Record<string, any>;
    expect(written.some((w) => w.ch === 'bc')).toBe(false);
    expect(b.sleep_sessions).toEqual([]);
    expect(b.oxygen).toEqual([]);
  });
});
