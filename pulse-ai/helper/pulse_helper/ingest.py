"""Envio do lote para a API do Pulse AI (RPC ingest_device_batch no Supabase)."""
from __future__ import annotations

import json
import time
import urllib.error
import urllib.request
from typing import Any

MAX_RECORDS_PER_REQUEST = 4000


def _chunks(batch: dict[str, Any]) -> list[dict[str, Any]]:
    """Divide lotes grandes respeitando o limite da API; metadados vão em todos."""
    kinds = ["heart_rate", "hrv", "oxygen", "steps", "sleep_sessions", "raw_records"]
    meta = {k: v for k, v in batch.items() if k not in kinds}
    out, cur, size = [], {**meta}, 0
    for k in kinds:
        for rec in batch.get(k, []):
            if size >= MAX_RECORDS_PER_REQUEST:
                out.append(cur)
                cur, size = {**meta, "helper_errors": []}, 0
            cur.setdefault(k, []).append(rec)
            size += 1
    out.append(cur)
    return out


def send(supabase_url: str, anon_key: str, device_token: str, batch: dict[str, Any], retries: int = 3) -> list[dict[str, Any]]:
    """
    Usa SOMENTE a chave pública (anon) + token do dispositivo. Nunca a service_role.
    Reenvio é seguro: a API ignora duplicados.
    """
    url = supabase_url.rstrip("/") + "/rest/v1/rpc/ingest_device_batch"
    if not url.startswith("https://") and "localhost" not in url and "127.0.0.1" not in url:
        raise ValueError("SUPABASE_URL deve usar https")
    results = []
    for part in _chunks(batch):
        body = json.dumps({"p_token": device_token, "p_batch": part}).encode()
        for attempt in range(retries + 1):
            req = urllib.request.Request(url, data=body, method="POST", headers={
                "apikey": anon_key, "Authorization": f"Bearer {anon_key}", "Content-Type": "application/json"})
            try:
                with urllib.request.urlopen(req, timeout=60) as r:
                    results.append(json.loads(r.read()))
                    break
            except urllib.error.HTTPError as e:
                detail = e.read().decode(errors="replace")[:300]
                if e.code < 500 or attempt == retries:
                    raise RuntimeError(f"API recusou o lote ({e.code}): {detail}") from None
            except urllib.error.URLError as e:
                if attempt == retries:
                    raise RuntimeError(f"Sem conexão com a API: {e.reason}") from None
            time.sleep(2 ** attempt)
    return results
