"""Testes do protocolo H59 com bytes construídos a partir dos exemplos documentados no OpenH59.
Executar: python -m unittest discover -s tests   (não requer Bluetooth nem a biblioteca bleak)
"""
import struct
import sys
import unittest
from datetime import datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from pulse_helper import protocol as P  # noqa: E402

TZ = ZoneInfo("America/Sao_Paulo")
MID = datetime(2026, 12, 5, tzinfo=TZ)


def pkt(*b: int) -> bytes:
    p = bytearray(16)
    p[: len(b)] = bytes(b)
    p[15] = P.checksum(p)
    return bytes(p)


class Framing(unittest.TestCase):
    def test_packet_and_checksum(self):
        p = P.uart_packet(P.CMD_BATTERY)
        self.assertEqual(len(p), 16)
        self.assertEqual(p[0], 3)
        self.assertEqual(p[15], 3)
        self.assertTrue(P.verify_uart(p))
        self.assertFalse(P.verify_uart(p[:15] + b"\x00"))

    def test_write_commands_are_refused(self):
        for cmd in (1, 22, 105, 106, 0x99):  # ajustar hora, config. de FC, medição ativa, …
            with self.assertRaises(P.ProtocolError):
                P.uart_packet(cmd)
        with self.assertRaises(P.ProtocolError):
            P.bc_frame(0x55)

    def test_crc16_modbus_reference_vector(self):
        self.assertEqual(P.crc16_modbus(b"123456789"), 0x4B37)  # vetor padrão CRC-16/MODBUS

    def test_bc_reassembly_from_fragments(self):
        frame = P.bc_frame(P.BC_SPO2, bytes(range(20)))
        r = P.BcReassembler()
        self.assertEqual(r.feed(b"\x00\x01" + frame[:5]), [])
        self.assertEqual(r.feed(frame[5:]), [(P.BC_SPO2, bytes(range(20)))])
        corrupted = bytearray(P.bc_frame(P.BC_SPO2, b"\x01\x02")); corrupted[-1] ^= 0xFF
        self.assertEqual(r.feed(bytes(corrupted)), [])  # CRC inválido é descartado

    def test_naive_midnight_is_local_wallclock_as_utc(self):
        self.assertEqual(P.naive_local_midnight_ts(MID), int(datetime(2026, 12, 5).replace(tzinfo=ZoneInfo("UTC")).timestamp()))


class Decoders(unittest.TestCase):
    def test_battery(self):
        self.assertEqual(P.parse_battery(pkt(3, 87, 1)), (87, True))
        self.assertIsNone(P.parse_battery(pkt(3, 180, 0)))

    def test_hr_history(self):
        packets = [pkt(21, 0, 24, 5), pkt(21, 1, 0, 0, 0, 0, 60, 0, 62, 0, 0, 0, 0, 0, 0), pkt(21, 2, *([70] * 13))]
        s = P.parse_hr_history(packets, MID)
        self.assertEqual([x.value for x in s[:2]], [60, 62])
        self.assertEqual(s[0].at, MID)
        self.assertEqual(s[1].at, MID + timedelta(minutes=10))
        self.assertEqual(s[2].at, MID + timedelta(minutes=45))  # 10º valor = índice 9
        self.assertEqual(P.parse_hr_history([pkt(21, 0xFF)], MID), [])

    def test_hrv_slot_example_from_docs(self):
        # Exemplo documentado: bloco 4, posição 4 → slot 43 (21:30) com valor 44 ms.
        packets = [pkt(57, 0, 5, 0x1E), pkt(57, 4, 0, 0, 0, 0, 0x2C)]
        s = P.parse_slot_history(packets, 57, MID)
        self.assertEqual(len(s), 1)
        self.assertEqual(s[0].value, 44)
        self.assertEqual(s[0].at, MID + timedelta(hours=21, minutes=30))

    def test_steps(self):
        p = pkt(67, 0x26, 0x12, 0x05, 34, 0, 0, 0x10, 0x00, 0x2C, 0x03, 0x58, 0x02)
        [s] = P.parse_steps([p], TZ)
        self.assertEqual(s.start, datetime(2026, 12, 5, 8, 30, tzinfo=TZ))
        self.assertEqual((s.steps, s.distance_m), (812, 600))

    def test_spo2_hourly_pairs(self):
        body = bytes([0]) + bytes([0, 0] * 7) + bytes([97, 99, 96, 97]) + bytes([0, 0] * 15)
        h = P.parse_spo2_body(body, MID)
        self.assertEqual([(x.start.hour, x.min, x.max) for x in h], [(7, 97, 99), (8, 96, 97)])

    def test_sleep_blob_example_from_docs(self):
        # Exemplo documentado: início 00:41, leve 352, profundo 90, REM 63, acordado 2 → 8h27.
        start, total = 41, 352 + 90 + 63 + 2
        rec = bytes([0, 0]) + struct.pack("<HH", start, start + total)
        pairs = bytes([2, 200, 3, 90, 2, 152, 4, 63, 5, 2])
        [r] = P.parse_sleep_blob(bytes([1]) + rec + pairs, MID)
        self.assertEqual(r.start, MID + timedelta(minutes=41))
        self.assertEqual(r.end - r.start, timedelta(hours=8, minutes=27))
        mins = {}
        for st, a, b in r.stages:
            mins[st] = mins.get(st, 0) + (b - a).seconds // 60
        self.assertEqual(mins, {"light": 352, "deep": 90, "rem": 63, "awake": 2})
        self.assertFalse(r.onset_before_midnight_unconfirmed)

    def test_sleep_before_midnight_is_flagged(self):
        rec = bytes([0, 0]) + struct.pack("<HH", 23 * 60 + 30, 7 * 60)
        [r] = P.parse_sleep_blob(bytes([1]) + rec + bytes([2, 240, 3, 210]), MID)
        self.assertEqual(r.start, MID - timedelta(minutes=30))
        self.assertTrue(r.onset_before_midnight_unconfirmed)


class Target(unittest.TestCase):
    def test_band_address_or_name_is_normalized(self):
        from pulse_helper.adapter import normalize_target as n
        self.assertEqual(n(" 31:31:46:37:82:04 "), "31:31:46:37:82:04")
        self.assertEqual(n('"31-31-46-37-82-04"'), "31:31:46:37:82:04")
        self.assertEqual(n("h59_8204"), "H59_8204")


if __name__ == "__main__":
    unittest.main()
