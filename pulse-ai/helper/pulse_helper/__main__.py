"""
Uso (Windows, macOS ou Linux com Bluetooth LE):

  python -m pulse_helper scan                  # lista dispositivos próximos (nada é enviado à pulseira)
  python -m pulse_helper inspect               # conecta e lista serviços GATT + informações do dispositivo
  python -m pulse_helper sync --days 2 --dry-run   # lê o histórico e mostra o lote, sem enviar
  python -m pulse_helper sync --days 2         # lê e envia ao Pulse AI

Configuração por variáveis de ambiente ou arquivo .env (veja .env.example).
"""
from __future__ import annotations

import argparse
import asyncio
import json
import logging
import os
import sys
from pathlib import Path

from .adapter import H59Adapter
from . import ingest


def load_env(path: Path) -> None:
    if not path.exists():
        # O Bloco de Notas às vezes salva ".env" como ".env.txt".
        alt = path.with_name(path.name + ".txt")
        if not alt.exists():
            return
        path = alt
    # utf-8-sig: aceita arquivos salvos com BOM pelo Bloco de Notas.
    for line in path.read_text(encoding="utf-8-sig").splitlines():
        line = line.strip()
        if line and not line.startswith("#") and "=" in line:
            k, v = line.split("=", 1)
            os.environ.setdefault(k.strip(), v.strip())


def env(name: str, required: bool = True) -> str | None:
    v = os.environ.get(name) or None
    if required and not v:
        here = Path.cwd()
        if not (here / ".env").exists() and not (here / ".env.txt").exists():
            hint = f"não existe arquivo .env na pasta {here}"
        elif name in os.environ:
            hint = "a linha existe no .env, mas está vazia depois do ="
        else:
            hint = "a linha não foi encontrada no .env"
        sys.exit(f"Variável {name} não definida: {hint} (veja .env.example).")
    return v


async def main() -> None:
    load_env(Path.cwd() / ".env")
    ap = argparse.ArgumentParser(prog="pulse_helper")
    sub = ap.add_subparsers(dest="cmd", required=True)
    sub.add_parser("scan")
    sub.add_parser("inspect")
    s = sub.add_parser("sync")
    s.add_argument("--days", type=int, default=1, help="dias anteriores a hoje (máx. 7, buffer da pulseira)")
    s.add_argument("--dry-run", action="store_true")
    ap.add_argument("-v", "--verbose", action="store_true")
    args = ap.parse_args()
    logging.basicConfig(level=logging.DEBUG if args.verbose else logging.INFO, format="%(asctime)s %(levelname)s %(message)s")

    if args.cmd == "scan":
        for d in await H59Adapter.discover():
            print(json.dumps(d, ensure_ascii=False))
        return

    adapter = H59Adapter(env("BAND_TIMEZONE"), enable_bc=os.environ.get("ENABLE_BC_CHANNEL") == "1", bc_account=env("BAND_ACCOUNT", False))
    await adapter.connect(env("BAND_ADDRESS"))
    try:
        report = await adapter.inspect()
        if args.cmd == "inspect":
            print(json.dumps(report, indent=2, ensure_ascii=False))
            return
        data = await adapter.read_history(max(0, min(args.days, 7)))
    finally:
        await adapter.disconnect()

    batch = adapter.to_ingest_batch(data)
    counts = {k: len(v) for k, v in batch.items() if isinstance(v, list)}
    print(json.dumps({"lidos": counts, "erros": adapter.state.errors}, ensure_ascii=False, indent=2))
    if args.dry_run:
        Path("ultimo_lote.json").write_text(json.dumps(batch, indent=2, ensure_ascii=False), encoding="utf-8")
        print("Modo de teste: lote salvo em ultimo_lote.json, nada enviado.")
        return
    for r in ingest.send(env("SUPABASE_URL"), env("SUPABASE_ANON_KEY"), env("PULSE_DEVICE_TOKEN"), batch):
        print(json.dumps(r, ensure_ascii=False))


if __name__ == "__main__":
    asyncio.run(main())
