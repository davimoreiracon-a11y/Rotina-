"""Gera um lote completo pelo caminho real do adaptador (parsers + to_ingest_batch), sem Bluetooth.
Usado por supabase/tests/run_local.sh para provar que o formato é aceito pela API."""
import json
import struct
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from pulse_helper import protocol as P  # noqa: E402
from pulse_helper.adapter import H59Adapter, _iso  # noqa: E402

tz = ZoneInfo("America/Sao_Paulo")
mid = datetime.now(tz).replace(hour=0, minute=0, second=0, microsecond=0) - timedelta(days=1)
pk = lambda *b: bytes(b) + bytes(15 - len(b)) + bytes([sum(b) & 0xFF])  # noqa: E731
a = H59Adapter("America/Sao_Paulo")
a.device_info = {"model": "H59", "firmware_version": "fixture", "capabilities": {"uart_channel": True}}
hr = P.parse_hr_history([pk(21, 0, 24, 5), pk(21, 1, 0, 0, 0, 0, *([58] * 9))], mid)
hrv = P.parse_slot_history([pk(57, 0, 5, 30), pk(57, 1, *([45] * 13))], 57, mid)
sleep = P.parse_sleep_blob(bytes([1, 1, 0]) + struct.pack("<HH", 1410, 400) + bytes([2, 200, 3, 120, 4, 90, 5, 20]), mid + timedelta(days=1))
data = {
    "heart_rate": [{"measured_at": _iso(s.at), "value": s.value, "collection_method": "ppg_periodic"} for s in hr],
    "hrv": [{"measured_at": _iso(s.at), "value": s.value, "metric": "vendor_unspecified", "collection_method": "device_algorithm"} for s in hrv],
    "steps": [], "oxygen": [],
    "sleep_sessions": [{"start_at": _iso(r.start), "end_at": _iso(r.end), "collection_method": "device_algorithm",
                        "stages": [{"stage": s, "start_at": _iso(x), "end_at": _iso(y)} for s, x, y in r.stages]} for r in sleep],
}
a.raw = [{"channel": "uart", "command": "21", "payload_hex": pk(21, 0, 24, 5).hex(), "context": {"day_offset": 1}}]
print(json.dumps(a.to_ingest_batch(data)))
