"""
Protocolo H59 (família Colmi/QC Wireless) — codificação e decodificação PURAS.

Fonte: documentação técnica do projeto OpenH59 (github.com/LudovicoPiccolo/OpenH59),
obtida por engenharia reversa em UMA unidade (hardware "H59_V2.0", firmware
"H59_2.00.14_..."). O OpenH59 não publica licença; este módulo NÃO copia seu código:
reimplementa, de forma independente, os fatos de protocolo descritos lá.

Cada decodificador declara seu nível de confirmação:
  CONFIRMADO_EXTERNO  verificado pelo autor do OpenH59 contra o app oficial;
                      ainda NÃO verificado em uma unidade do usuário do Pulse AI.
  PARCIAL             o OpenH59 marca pontos em aberto.
Nada aqui foi testado em hardware pelo Pulse AI.
"""
from __future__ import annotations

import struct
from dataclasses import dataclass, field
from datetime import datetime, timedelta

PARSER_VERSION = "h59-0.2.0"

# --- UUIDs documentados pelo OpenH59 (não inventados) ---------------------
UART_SERVICE = "6e40fff0-b5a3-f393-e0a9-e50e24dcca9e"
UART_RX_WRITE = "6e400002-b5a3-f393-e0a9-e50e24dcca9e"
UART_TX_NOTIFY = "6e400003-b5a3-f393-e0a9-e50e24dcca9e"
BC_WRITE = "de5bf72a-d711-4e47-af26-65e3012a5dc7"
BC_NOTIFY = "de5bf729-d711-4e47-af26-65e3012a5dc7"

# --- UUIDs PADRÃO Bluetooth SIG (Device Information Service, somente leitura) ---
DIS_MODEL = "00002a24-0000-1000-8000-00805f9b34fb"
DIS_FIRMWARE = "00002a26-0000-1000-8000-00805f9b34fb"
DIS_HARDWARE = "00002a27-0000-1000-8000-00805f9b34fb"

# --- Comandos de LEITURA usados pelo Pulse AI (lista fechada) --------------
CMD_BATTERY = 3
CMD_HR_HISTORY = 21
CMD_HRV_HISTORY = 57
CMD_STEPS_HISTORY = 67
READ_ONLY_COMMANDS = frozenset({CMD_BATTERY, CMD_HR_HISTORY, CMD_HRV_HISTORY, CMD_STEPS_HISTORY})

BC_LOGIN = 0x4A
BC_INIT = 0x30
BC_SLEEP = 0x27
BC_SPO2 = 0x2A
BC_READ_TYPES = frozenset({BC_LOGIN, BC_INIT, BC_SLEEP, BC_SPO2})

SLEEP_STAGE = {2: "light", 3: "deep", 4: "rem", 5: "awake"}


class ProtocolError(ValueError):
    pass


# --- Enquadramento ---------------------------------------------------------
def checksum(data: bytes) -> int:
    """Soma dos 15 primeiros bytes, módulo 256."""
    return sum(data[:15]) & 0xFF


def uart_packet(cmd: int, payload: bytes = b"") -> bytes:
    """Quadro fixo de 16 bytes: [cmd][payload…14][checksum]. Só aceita comandos de leitura."""
    if cmd not in READ_ONLY_COMMANDS:
        raise ProtocolError(f"comando {cmd} fora da lista de leitura permitida")
    if len(payload) > 14:
        raise ProtocolError("payload maior que 14 bytes")
    p = bytearray(16)
    p[0] = cmd
    p[1:1 + len(payload)] = payload
    p[15] = checksum(p)
    return bytes(p)


def verify_uart(packet: bytes) -> bool:
    return len(packet) == 16 and packet[15] == checksum(packet)


def crc16_modbus(data: bytes) -> int:
    crc = 0xFFFF
    for b in data:
        crc ^= b
        for _ in range(8):
            crc = (crc >> 1) ^ 0xA001 if crc & 1 else crc >> 1
    return crc


def bc_frame(typ: int, body: bytes = b"") -> bytes:
    """Canal "bc": 0xBC | tipo | tamanho (u16 LE) | CRC16-Modbus do corpo (u16 LE) | corpo."""
    if typ not in BC_READ_TYPES:
        raise ProtocolError(f"tipo bc 0x{typ:02x} fora da lista permitida")
    return bytes([0xBC, typ]) + struct.pack("<HH", len(body), crc16_modbus(body)) + body


class BcReassembler:
    """Notificações do canal bc podem chegar fragmentadas: remonta quadros completos e confere o CRC."""

    def __init__(self) -> None:
        self.buf = bytearray()

    def feed(self, chunk: bytes) -> list[tuple[int, bytes]]:
        self.buf += chunk
        out: list[tuple[int, bytes]] = []
        while True:
            i = self.buf.find(0xBC)
            if i < 0:
                self.buf.clear()
                return out
            del self.buf[:i]
            if len(self.buf) < 6:
                return out
            ln, crc = struct.unpack_from("<HH", self.buf, 2)
            if len(self.buf) < 6 + ln:
                return out
            body = bytes(self.buf[6:6 + ln])
            typ = self.buf[1]
            del self.buf[:6 + ln]
            if crc16_modbus(body) == crc:
                out.append((typ, body))


# --- Requisições -----------------------------------------------------------
def naive_local_midnight_ts(day: datetime) -> int:
    """
    O relógio da pulseira é "ingênuo" (hora local sem fuso). O OpenH59 documenta que o
    histórico de FC é indexado pela meia-noite LOCAL codificada como se fosse UTC.
    """
    mid = day.replace(hour=0, minute=0, second=0, microsecond=0)
    return int((mid.replace(tzinfo=None) - datetime(1970, 1, 1)).total_seconds())


def hr_history_request(local_midnight: datetime) -> bytes:
    return uart_packet(CMD_HR_HISTORY, struct.pack("<L", naive_local_midnight_ts(local_midnight)))


def hrv_history_request(day_offset: int) -> bytes:
    return uart_packet(CMD_HRV_HISTORY, bytes([day_offset]))


def steps_history_request(day_offset: int) -> bytes:
    return uart_packet(CMD_STEPS_HISTORY, bytes([day_offset, 0x0F, 0x00, 0x5F, 0x01]))


# --- Decodificadores --------------------------------------------------------
@dataclass
class Sample:
    at: datetime          # sempre com fuso (local da pulseira)
    value: float


def parse_battery(p: bytes) -> tuple[int, bool] | None:
    """CONFIRMADO_EXTERNO. byte1 = nível %, byte2 = carregando."""
    if len(p) < 3 or p[0] != CMD_BATTERY or p[1] > 100:
        return None
    return p[1], bool(p[2])


def parse_hr_history(packets: list[bytes], local_midnight: datetime) -> list[Sample]:
    """
    CONFIRMADO_EXTERNO. Resposta multipacote do cmd 21:
      [21, 0x00, n, ...]          cabeçalho
      [21, 0x01, ?, ?, ?, ?, v×9]  primeiro bloco: 9 valores em bytes 6..14
      [21, k≥2, v×13]              demais blocos: 13 valores em bytes 2..14
      [21, 0xFF, ...]              sem dados
    Um valor a cada 5 min a partir da meia-noite local (288 por dia). 0 = sem leitura.
    """
    values: list[int] = []
    for p in sorted((p for p in packets if p and p[0] == CMD_HR_HISTORY), key=lambda p: p[1]):
        sub = p[1]
        if sub == 0xFF:
            return []
        if sub == 0:
            continue
        values.extend(p[6:15] if sub == 1 else p[2:15])
    return [Sample(local_midnight + timedelta(minutes=5 * i), v) for i, v in enumerate(values[:288]) if v]


def parse_slot_history(packets: list[bytes], cmd: int, local_midnight: datetime) -> list[Sample]:
    """
    HRV cmd 57. Cabeçalho [cmd, 0, n, intervalo_min], blocos [cmd, k≥1, 13 bytes].
    CONFIRMADO NA PULSEIRA (firmware H59_2.00.16, 08/12/2026, 10 de 10 valores iguais ao app oficial):
    o 1º byte de dados do bloco 1 não é medição, então slot = (k−1)·13 + posição − 1.
    (A leitura do OpenH59, slot = (k−1)·13 + posição, deixava tudo 1 intervalo atrasado
    e criava um valor falso no início do dia.) horário = meia-noite + slot·intervalo. 0 = sem medição.
    """
    interval = 30
    values: dict[int, int] = {}
    for p in packets:
        if not p or p[0] != cmd:
            continue
        if p[1] == 0xFF:
            return []
        if p[1] == 0:
            interval = p[3] or 30
            continue
        for pos, v in enumerate(p[2:15]):
            slot = (p[1] - 1) * 13 + pos - 1
            if v and slot >= 0:
                values[slot] = v
    return [Sample(local_midnight + timedelta(minutes=interval * s), v) for s, v in sorted(values.items()) if interval * s < 1440]


def _bcd(b: int) -> int:
    return (b >> 4) * 10 + (b & 0x0F)


@dataclass
class StepSlot:
    start: datetime
    steps: int
    calories_raw: int
    distance_m: int
    interval_minutes: int = 15


def parse_steps(packets: list[bytes], tz) -> list[StepSlot]:
    """
    CONFIRMADO_EXTERNO. Um pacote por bloco de 15 min:
    [67, AA(BCD), MM(BCD), DD(BCD), índice_15min, ?, ?, cal(u16 LE), passos(u16 LE), distância(u16 LE), ...]
    Calorias: unidade NÃO confirmada (guardadas apenas no registro bruto).
    """
    out: list[StepSlot] = []
    for p in packets:
        if len(p) < 13 or p[0] != CMD_STEPS_HISTORY or p[1] in (0xF0, 0xFF):
            continue
        try:
            t = datetime(2000 + _bcd(p[1]), _bcd(p[2]), _bcd(p[3]), p[4] // 4, (p[4] % 4) * 15, tzinfo=tz)
        except ValueError:
            continue
        out.append(StepSlot(t, p[9] | p[10] << 8, p[7] | p[8] << 8, p[11] | p[12] << 8))
    # O índice conta quartos de hora, mas o firmware H59_2.00.16 entrega um bloco por HORA
    # (índices de 4 em 4; total do dia igual ao app oficial, 15.508 passos em 08/12/2026).
    # A duração do bloco vem do espaçamento entre índices; com um bloco só, índice múltiplo
    # de 4 indica bloco de 1 h.
    idx = sorted({s.start.hour * 4 + s.start.minute // 15 for s in out})
    gaps = [b - a for a, b in zip(idx, idx[1:]) if b > a]
    quarters = min(gaps) if gaps else (4 if idx and idx[0] % 4 == 0 else 1)
    for s in out:
        s.interval_minutes = 15 * quarters
    return out


@dataclass
class OxygenHour:
    start: datetime
    min: int
    max: int


def parse_spo2_body(body: bytes, local_midnight: datetime) -> list[OxygenHour]:
    """CONFIRMADO_EXTERNO. Corpo bc 0x2A: [dia] + 24 pares (mín, máx), um por HORA. Par 00 00 = sem medição."""
    out: list[OxygenHour] = []
    pairs = body[1:]
    for h in range(min(24, len(pairs) // 2)):
        lo, hi = pairs[2 * h], pairs[2 * h + 1]
        if hi:
            out.append(OxygenHour(local_midnight + timedelta(hours=h), lo or hi, hi))
    return out


@dataclass
class SleepRecord:
    start: datetime
    end: datetime
    stages: list[tuple[str, datetime, datetime]] = field(default_factory=list)
    onset_before_midnight_unconfirmed: bool = False


def parse_sleep_blob(body: bytes, today_midnight: datetime) -> list[SleepRecord]:
    """
    PARCIAL. Corpo bc 0x27: [N] e N registros [idx][?][início u16 LE][fim u16 LE] + pares (estágio, minutos).
    idx 0 = noite mais recente (dia de hoje), k = hoje − k. Início/fim em minutos desde a meia-noite.
    Os pares somam a duração (fim − início) mod 1440 — é o que delimita os registros.
    EM ABERTO no OpenH59: início antes da meia-noite. Aqui, se início > fim, assumimos que o
    sono começou no dia anterior e marcamos o registro como não confirmado.
    """
    out: list[SleepRecord] = []
    if len(body) < 8:
        return out
    i = 1
    for _ in range(body[0]):
        if i + 6 > len(body):
            break
        idx = body[i]
        start_min, end_min = struct.unpack_from("<HH", body, i + 2)
        if start_min >= 1440 or end_min >= 1440:
            raise ProtocolError("horário de sono fora da faixa")
        duration = (end_min - start_min) % 1440
        i += 6
        base = today_midnight - timedelta(days=idx)
        crosses = start_min > end_min
        start = base + timedelta(minutes=start_min) - (timedelta(days=1) if crosses else timedelta())
        rec = SleepRecord(start, start + timedelta(minutes=duration), onset_before_midnight_unconfirmed=crosses)
        acc = 0
        t = start
        while i + 2 <= len(body) and acc < duration:
            code, minutes = body[i], body[i + 1]
            if code not in SLEEP_STAGE:
                break
            if minutes:
                rec.stages.append((SLEEP_STAGE[code], t, t + timedelta(minutes=minutes)))
                t += timedelta(minutes=minutes)
            acc += minutes
            i += 2
        if rec.stages:
            out.append(rec)
    return out
