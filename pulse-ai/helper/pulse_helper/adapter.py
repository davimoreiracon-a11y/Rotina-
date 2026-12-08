"""
H59Adapter — implementação isolada do adaptador da H59 para a camada Device Integration.

Responsabilidades: descobrir dispositivo compatível, conectar, identificar, ler o
histórico disponível, interpretar mensagens (via protocol.py) e converter para o
formato interno do Pulse AI (lote aceito por ingest_device_batch).

Garantias de segurança:
  * só envia comandos da lista de LEITURA (protocol.READ_ONLY_COMMANDS / BC_READ_TYPES);
  * não altera relógio, configuração, firmware ou calibração;
  * não tenta comandos desconhecidos;
  * o canal "bc" (sono e SpO2) exige login com a conta do app oficial e fica
    DESLIGADO por padrão (opt-in explícito).
"""
from __future__ import annotations

import asyncio
import logging
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from typing import Any
from zoneinfo import ZoneInfo

from . import protocol as P
from . import HELPER_VERSION

log = logging.getLogger("pulse.h59")


class AdapterError(RuntimeError):
    pass


@dataclass
class ConnectionState:
    status: str = "idle"  # idle | scanning | connecting | connected | disconnected | error
    address: str | None = None
    last_error: str | None = None
    errors: list[str] = field(default_factory=list)

    def fail(self, msg: str) -> None:
        self.last_error = msg
        self.errors.append(msg)
        log.warning(msg)


def _iso(dt: datetime) -> str:
    return dt.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")


def normalize_target(value: str) -> str:
    """Endereço/nome configurado → forma comparável (sem aspas, espaços, e em maiúsculas)."""
    return value.strip().strip('"').strip("'").strip().replace("-", ":").upper()


class H59Adapter:
    adapter_id = "h59"

    def __init__(self, band_tz: str, *, enable_bc: bool = False, bc_account: str | None = None,
                 timeout: float = 20.0) -> None:
        self.tz = ZoneInfo(band_tz)
        self.enable_bc = enable_bc
        self.bc_account = bc_account
        self.timeout = timeout
        self.state = ConnectionState()
        self.client: Any = None
        self.device_info: dict[str, Any] = {}
        self._uart: list[bytes] = []
        self._bc = P.BcReassembler()
        self._bc_frames: list[tuple[int, bytes]] = []
        self.raw: list[dict[str, Any]] = []

    # ---------- descoberta e conexão ----------
    @staticmethod
    async def discover(timeout: float = 10.0) -> list[dict[str, Any]]:
        """Lista dispositivos BLE próximos cujo nome começa com 'H59' (padrão observado no OpenH59)."""
        from bleak import BleakScanner
        found = await BleakScanner.discover(timeout=timeout, return_adv=True)
        out = []
        for dev, adv in found.values():
            name = dev.name or adv.local_name or ""
            out.append({"address": dev.address, "name": name, "rssi": adv.rssi,
                        "likely_h59": name.upper().startswith("H59"),
                        "advertises_uart": P.UART_SERVICE in [u.lower() for u in adv.service_uuids]})
        return sorted(out, key=lambda d: (not d["likely_h59"], -(d["rssi"] or -999)))

    async def connect(self, address: str) -> None:
        from bleak import BleakClient, BleakScanner
        self.state = ConnectionState(status="scanning", address=address)
        wanted = normalize_target(address)

        def match(dev: Any, adv: Any) -> bool:
            name = (dev.name or getattr(adv, "local_name", None) or "").strip().upper()
            return normalize_target(dev.address) == wanted or (name != "" and name == wanted)

        # Varredura com filtro (endereço sem diferença de maiúsculas/espaços, ou o nome anunciado,
        # ex. "H59_8204"). Duas tentativas: a pulseira anuncia em intervalos.
        device = None
        for _ in range(2):
            device = await BleakScanner.find_device_by_filter(match, timeout=self.timeout / 2)
            if device is not None:
                break
        if device is None:
            self.state.status = "error"
            raise AdapterError(f"Pulseira {wanted!r} não encontrada. Confira BAND_ADDRESS no .env "
                               "(endereço do scan ou o nome, ex. H59_8204) e se o Bluetooth do celular está desligado.")
        self.state.status = "connecting"
        self.client = BleakClient(device, timeout=self.timeout, disconnected_callback=self._on_disconnect)
        await self.client.connect()
        self.state.status = "connected"

    def _on_disconnect(self, _client: Any) -> None:
        if self.state.status == "connected":
            self.state.status = "disconnected"
            self.state.fail("conexão BLE perdida durante a sincronização")

    async def disconnect(self) -> None:
        if self.client is not None:
            # Desconexão pedida pelo programa: não é falha (o callback só registra quedas inesperadas).
            self.state.status = "disconnecting"
            try:
                await self.client.disconnect()
            finally:
                self.state.status = "idle"

    # ---------- identificação (somente leitura) ----------
    async def inspect(self) -> dict[str, Any]:
        """Enumera serviços/características e lê o Device Information Service padrão, se existir."""
        services = []
        for s in self.client.services:
            services.append({"uuid": s.uuid, "characteristics": [{"uuid": c.uuid, "properties": c.properties} for c in s.characteristics]})
        uuids = {c["uuid"].lower() for s in services for c in s["characteristics"]}
        info: dict[str, Any] = {}
        for key, uuid in (("model", P.DIS_MODEL), ("firmware_version", P.DIS_FIRMWARE), ("hardware_version", P.DIS_HARDWARE)):
            if uuid in uuids:
                try:
                    info[key] = bytes(await self.client.read_gatt_char(uuid)).decode("utf-8", "replace").strip("\x00 ")
                except Exception as e:  # noqa: BLE001
                    self.state.fail(f"leitura de {key} falhou: {e}")
        info["capabilities"] = {
            "uart_channel": P.UART_RX_WRITE in uuids and P.UART_TX_NOTIFY in uuids,
            "bc_channel": P.BC_WRITE in uuids and P.BC_NOTIFY in uuids,
        }
        self.device_info = info
        return {"services": services, "device_info": info}

    # ---------- transporte ----------
    def _on_uart(self, _h: Any, data: bytearray) -> None:
        pkt = bytes(data)
        if not P.verify_uart(pkt):
            self.state.fail(f"pacote UART com checksum inválido descartado ({pkt.hex()})")
            return
        self._uart.append(pkt)

    def _on_bc(self, _h: Any, data: bytearray) -> None:
        self._bc_frames.extend(self._bc.feed(bytes(data)))

    async def _uart_request(self, cmd: int, packet: bytes, context: dict[str, Any], wait: float = 3.5) -> list[bytes]:
        self._uart.clear()
        await self.client.write_gatt_char(P.UART_RX_WRITE, packet, response=False)
        await asyncio.sleep(wait)
        got = [p for p in self._uart if p[0] in (cmd, cmd | 0x80)]
        if any(p[0] == cmd | 0x80 for p in got):
            self.state.fail(f"pulseira respondeu 'não suportado' ao cmd {cmd}")
        for p in got:
            self.raw.append({"channel": "uart", "command": str(cmd), "payload_hex": p.hex(), "context": context})
        if not got:
            self.state.fail(f"sem resposta ao cmd {cmd} ({context})")
        return [p for p in got if p[0] == cmd]

    async def _bc_request(self, typ: int, body: bytes, context: dict[str, Any], wait: float = 4.0) -> bytes | None:
        self._bc_frames.clear()
        await self.client.write_gatt_char(P.BC_WRITE, P.bc_frame(typ, body), response=False)
        await asyncio.sleep(wait)
        frames = [b for t, b in self._bc_frames if t == typ]
        for b in frames:
            self.raw.append({"channel": "bc", "command": f"0x{typ:02x}", "payload_hex": b.hex(), "context": context})
        return max(frames, key=len) if frames else None

    # ---------- leitura de histórico ----------
    async def read_history(self, days: int) -> dict[str, Any]:
        """Lê até `days` dias anteriores + hoje e devolve o lote no formato interno."""
        if self.state.status != "connected":
            raise AdapterError("não conectado")
        await self.client.start_notify(P.UART_TX_NOTIFY, self._on_uart)
        batch: dict[str, Any] = {"heart_rate": [], "hrv": [], "steps": [], "oxygen": [], "sleep_sessions": []}
        today = datetime.now(self.tz).replace(hour=0, minute=0, second=0, microsecond=0)

        bat = P.parse_battery((await self._uart_request(P.CMD_BATTERY, P.uart_packet(P.CMD_BATTERY), {}, wait=1.0) or [b""])[0])
        if bat:
            self.device_info.setdefault("capabilities", {})["battery_percent_at_sync"] = bat[0]

        for d in range(days, -1, -1):
            if self.state.status != "connected":
                break
            midnight = today - timedelta(days=d)
            ctx = {"day_offset": d, "local_midnight": midnight.isoformat()}
            for s in P.parse_hr_history(await self._uart_request(P.CMD_HR_HISTORY, P.hr_history_request(midnight), ctx), midnight):
                batch["heart_rate"].append({"measured_at": _iso(s.at), "value": s.value, "collection_method": "ppg_periodic"})
            for s in P.parse_slot_history(await self._uart_request(P.CMD_HRV_HISTORY, P.hrv_history_request(d), ctx), P.CMD_HRV_HISTORY, midnight):
                # O valor é entregue pronto pelo firmware; o método (RMSSD/SDNN/…) NÃO é declarado.
                batch["hrv"].append({"measured_at": _iso(s.at), "value": s.value, "metric": "vendor_unspecified", "collection_method": "device_algorithm"})
            for st in P.parse_steps(await self._uart_request(P.CMD_STEPS_HISTORY, P.steps_history_request(d), ctx), self.tz):
                batch["steps"].append({"start_at": _iso(st.start), "interval_minutes": st.interval_minutes, "steps": st.steps,
                                       # energia do algoritmo da pulseira: unidade bruta 0,01 kcal (conferido com o app oficial)
                                       "energy_kcal": round(st.calories_raw / 100, 2), "distance_m": st.distance_m,
                                       "collection_method": "accelerometer"})

        if self.enable_bc and self.state.status == "connected":
            await self._read_bc(batch, today, days)
        return batch

    async def _read_bc(self, batch: dict[str, Any], today: datetime, days: int) -> None:
        if not self.bc_account:
            self.state.fail("canal bc habilitado sem BAND_ACCOUNT; sono e SpO2 não lidos")
            return
        try:
            await self.client.start_notify(P.BC_NOTIFY, self._on_bc)
        except Exception as e:  # noqa: BLE001 — firmware sem o canal
            self.state.fail(f"canal bc indisponível neste firmware: {e}")
            return
        await self.client.write_gatt_char(P.BC_WRITE, P.bc_frame(P.BC_LOGIN, b"\x01\x01\x00" + self.bc_account.encode("utf-16")), response=False)
        await asyncio.sleep(0.4)
        await self.client.write_gatt_char(P.BC_WRITE, P.bc_frame(P.BC_INIT), response=False)
        await asyncio.sleep(0.4)
        body = await self._bc_request(P.BC_SLEEP, bytes([0xFF, 0x01]), {"note": "blob com todas as noites"})
        if body:
            for rec in P.parse_sleep_blob(body, today):
                batch["sleep_sessions"].append({
                    "start_at": _iso(rec.start), "end_at": _iso(rec.end), "collection_method": "device_algorithm",
                    "quality": "limited" if rec.onset_before_midnight_unconfirmed else None,
                    "stages": [{"stage": s, "start_at": _iso(a), "end_at": _iso(b)} for s, a, b in rec.stages],
                })
        for d in range(days, -1, -1):
            midnight = today - timedelta(days=d)
            body = await self._bc_request(P.BC_SPO2, bytes([(-d) & 0xFF]), {"day_offset": d})
            for h in P.parse_spo2_body(body or b"", midnight):
                batch["oxygen"].append({"measured_at": _iso(h.start), "value": h.max, "value_min": h.min, "value_max": h.max,
                                        "aggregation": "hourly_range", "collection_method": "device_algorithm"})

    def to_ingest_batch(self, data: dict[str, Any]) -> dict[str, Any]:
        """Formato interno do Pulse AI aceito por public.ingest_device_batch."""
        return {
            "helper_version": HELPER_VERSION,
            "parser_version": P.PARSER_VERSION,
            "device": {k: v for k, v in self.device_info.items() if k in ("model", "firmware_version", "hardware_version", "capabilities")},
            **data,
            "raw_records": self.raw,
            "helper_errors": self.state.errors[:20],
        }
