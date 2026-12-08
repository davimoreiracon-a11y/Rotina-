import { describe, expect, it } from 'vitest';
import * as P from './protocol';

const TZ = 'America/Sao_Paulo';
const MID: P.Wall = { y: 2026, m: 12, d: 5, min: 0 };
const pkt = (...b: number[]) => {
  const p = new Uint8Array(16);
  p.set(b);
  p[15] = P.checksum(p);
  return p;
};
const utc = (w: P.Wall) => P.isoUtc(P.wallToUtc(w, TZ));

describe('H59 (TS) — enquadramento', () => {
  it('pacote de 16 bytes com checksum', () => {
    const p = P.uartPacket(P.CMD_BATTERY);
    expect(p.length).toBe(16);
    expect(p[15]).toBe(3);
    expect(P.verifyUart(p)).toBe(true);
  });
  it('recusa comandos de escrita', () => {
    for (const c of [1, 22, 105, 106, 0x99]) expect(() => P.uartPacket(c)).toThrow(P.ProtocolError);
    expect(() => P.bcFrame(0x55)).toThrow(P.ProtocolError);
  });
  it('CRC-16/MODBUS vetor de referência', () => {
    expect(P.crc16Modbus(new TextEncoder().encode('123456789'))).toBe(0x4b37);
  });
  it('remonta quadro bc fragmentado e descarta CRC inválido', () => {
    const f = P.bcFrame(P.BC_SPO2, Uint8Array.from({ length: 20 }, (_, i) => i));
    const r = new P.BcReassembler();
    expect(r.feed(Uint8Array.from([0, 1, ...f.slice(0, 5)]))).toEqual([]);
    const [typ, body] = r.feed(f.slice(5))[0]!;
    expect(typ).toBe(P.BC_SPO2);
    expect(Array.from(body!)).toEqual(Array.from({ length: 20 }, (_, i) => i));
    const bad = P.bcFrame(P.BC_SPO2, Uint8Array.from([1, 2]));
    bad[bad.length - 1]! ^= 0xff;
    expect(r.feed(bad)).toEqual([]);
  });
  it('login bc igual ao Python (utf-16 com BOM)', () => {
    expect(P.hex(P.bcLoginBody('ab'))).toBe('010100fffe61006200');
  });
  it('meia-noite ingênua = parede local como UTC; fuso convertido certo', () => {
    expect(P.naiveMidnightTs(MID)).toBe(Date.UTC(2026, 11, 5) / 1000);
    expect(utc({ ...MID, min: 39 })).toBe('2026-12-05T03:39:00Z');
    expect(utc({ ...MID, min: -30 })).toBe('2026-12-05T02:30:00Z');
  });
});

describe('H59 (TS) — decodificadores conferidos na pulseira real', () => {
  it('bateria', () => {
    expect(P.parseBattery(pkt(3, 87, 1))).toEqual({ level: 87, charging: true });
    expect(P.parseBattery(pkt(3, 180, 0))).toBeNull();
  });
  it('FC histórico', () => {
    const s = P.parseHrHistory([pkt(21, 0, 24, 5), pkt(21, 1, 0, 0, 0, 0, 60, 0, 62, 0, 0, 0, 0, 0, 0), pkt(21, 2, ...Array(13).fill(70))], MID);
    expect(s.slice(0, 3).map((x) => [x.at.min, x.value])).toEqual([[0, 60], [10, 62], [45, 70]]);
    expect(P.parseHrHistory([pkt(21, 0xff)], MID)).toEqual([]);
  });
  it('HRV: captura real igual ao app oficial', () => {
    const raw = ['3900051e00000000000000000000005c', '390100220030002f002f0032002b0047', '39022e0026002b00200031000000000b', '3903000000000000000000000000003c'];
    const s = P.parseSlotHistory(raw.map(P.fromHex), 57, MID);
    expect(s.slice(0, 10).map((x) => [x.at.min / 60, x.value])).toEqual([[0, 34], [1, 48], [2, 47], [3, 47], [4, 50], [5, 43], [6, 46], [7, 38], [8, 43], [9, 32]]);
    expect(P.parseSlotHistory(['3900051e00000000000000000000005c', '3901010000000000000000000000003b'].map(P.fromHex), 57, MID)).toEqual([]);
  });
  it('passos: captura real de 07/12 (15.508 passos, 10,79 km, 672 kcal)', () => {
    const raw = ['4326120724000f8d028f0068000000', '4326120728010f0d08ce014b010000', '432612072c020f15066c01f9000000', '4326120730030fc70e60035f020000', '4326120734040f4c03c20087000000', '4326120738050f0c03ab007e000000', '432612073c060f9f0929028b010000', '4326120740070f7e177c05c4030000', '4326120744080f7a2fe80a9d070000', '4326120748090f41040101af000000', '432612074c0a0fb8080c0265010000', '43261207500b0fd029a509b5060000', '43261207540c0f4c31720be6070000', '43261207580d0ff20fc1038f020000', '432612075c0e0f70188c05eb030000'];
    const s = P.parseSteps(raw.map((h) => P.fromHex(h + '00')));
    expect(s.reduce((a, x) => a + x.steps, 0)).toBe(15508);
    expect(s.reduce((a, x) => a + x.distanceM, 0)).toBe(10789);
    expect(Math.round(s.reduce((a, x) => a + x.caloriesRaw, 0) / 100)).toBe(673);
    expect(s.every((x) => x.intervalMinutes === 60)).toBe(true);
    expect(utc(s[0]!.start)).toBe('2026-12-07T12:00:00Z');
  });
  it('SpO2 pares por hora', () => {
    const body = Uint8Array.from([0, ...Array(14).fill(0), 97, 99, 96, 97, ...Array(30).fill(0)]);
    expect(P.parseSpo2Body(body, MID).map((h) => [h.start.min / 60, h.min, h.max])).toEqual([[7, 97, 99], [8, 96, 97]]);
  });
  it('sono: exemplo documentado e início antes da meia-noite marcado', () => {
    const start = 41;
    const total = 352 + 90 + 63 + 2;
    const body = Uint8Array.from([1, 0, 0, start & 0xff, start >> 8, (start + total) & 0xff, (start + total) >> 8, 2, 200, 3, 90, 2, 152, 4, 63, 5, 2]);
    const [r] = P.parseSleepBlob(body, MID);
    expect(utc(r!.start)).toBe('2026-12-05T03:41:00Z');
    expect(r!.end.min - r!.start.min).toBe(507);
    const mins: Record<string, number> = {};
    for (const s of r!.stages) mins[s.stage] = (mins[s.stage] ?? 0) + s.end.min - s.start.min;
    expect(mins).toEqual({ light: 352, deep: 90, rem: 63, awake: 2 });
    const s2 = 23 * 60 + 30;
    const [r2] = P.parseSleepBlob(Uint8Array.from([1, 0, 0, s2 & 0xff, s2 >> 8, 420 & 0xff, 420 >> 8, 2, 240, 3, 210]), MID);
    expect(utc(r2!.start)).toBe('2026-12-05T02:30:00Z');
    expect(r2!.onsetBeforeMidnightUnconfirmed).toBe(true);
  });
});
