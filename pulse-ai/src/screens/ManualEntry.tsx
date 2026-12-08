import { useState } from 'react';
import { useApp } from '../state/AppState';
import { Sheet } from '../ui/primitives';
import { IconPlus } from '../ui/icons';
import { fmtDateTime, fmtDuration, localInputValue } from '../lib/format';

/** Botão "Registrar" no padrão da tela Atividade. */
export function RegisterButton({ onClick, label = 'Registrar' }: { onClick: () => void; label?: string }) {
  return (
    <button type="button" onClick={onClick} className="tap inline-flex items-center gap-1 text-[13px] font-medium text-pulse-400">
      <IconPlus width={16} height={16} /> {label}
    </button>
  );
}

const MANUAL_NOTE = 'Fica marcado como "Registro manual", separado das medições da pulseira.';

function ManualList({ kind }: { kind: 'heart_rate' | 'sleep' }) {
  const { data, repo, refresh, analysis } = useApp();
  const [busy, setBusy] = useState<string | null>(null);
  const tz = analysis?.tz ?? 'UTC';
  const isManual = (m: { method: string }) => m.method === 'user_entry';
  const rows =
    kind === 'heart_rate'
      ? data.dataset.heartRate.filter(isManual).map((m) => ({ id: m.id, at: m.measuredAt, label: `${m.bpm} bpm` }))
      : data.dataset.sleep.filter(isManual).map((s) => ({ id: s.id, at: s.startAt, label: fmtDuration((Date.parse(s.endAt) - Date.parse(s.startAt)) / 60_000) }));
  const recent = rows.sort((a, b) => b.at.localeCompare(a.at)).slice(0, 5);
  if (recent.length === 0) return null;
  return (
    <div className="mt-6">
      <p className="label mb-1">Seus registros manuais</p>
      <ul>
        {recent.map((r) => (
          <li key={r.id} className="hairline flex items-center justify-between py-2.5 first:border-t-0">
            <span className="text-[13px] text-mist-300">
              {fmtDateTime(r.at, tz)} · <span className="text-mist-100">{r.label}</span>
            </span>
            <button
              type="button"
              disabled={busy !== null}
              onClick={async () => {
                setBusy(r.id);
                try {
                  await repo!.deleteManual(kind, r.id);
                  await refresh();
                } finally {
                  setBusy(null);
                }
              }}
              className="tap text-[13px] text-rose-400"
            >
              {busy === r.id ? 'Excluindo…' : 'Excluir'}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function ManualHeartRateSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { repo, refresh } = useApp();
  const [at, setAt] = useState(() => localInputValue(new Date()));
  const [bpm, setBpm] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setErr(null);
    const when = new Date(at);
    const v = Number(bpm);
    if (Number.isNaN(when.getTime())) return setErr('Informe data e hora válidas.');
    if (when.getTime() > Date.now()) return setErr('A medição não pode estar no futuro.');
    if (!(Number.isInteger(v) && v >= 30 && v <= 220)) return setErr('Frequência cardíaca deve ser um número inteiro entre 30 e 220 bpm.');
    setBusy(true);
    try {
      await repo!.addManualHeartRate({ measuredAt: when.toISOString(), bpm: v });
      await refresh();
      setBpm('');
      onClose();
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : 'Falha ao salvar.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet open={open} onClose={onClose} title="Registrar frequência cardíaca">
      <form onSubmit={submit} className="space-y-4 pt-2" noValidate>
        <label className="block">
          <span className="label">Data e hora</span>
          <input type="datetime-local" className="field mt-1.5" value={at} onChange={(e) => setAt(e.target.value)} required />
        </label>
        <label className="block">
          <span className="label">Frequência cardíaca (bpm)</span>
          <input inputMode="numeric" className="field mt-1.5" value={bpm} onChange={(e) => setBpm(e.target.value)} placeholder="ex.: 62" required />
        </label>
        <p className="text-[12px] leading-relaxed text-mist-500">{MANUAL_NOTE} Para FC de repouso, meça sentado e parado por alguns minutos.</p>
        {err && <p role="alert" className="text-[13px] text-rose-400">{err}</p>}
        <button className="btn-primary" disabled={busy}>
          {busy ? 'Salvando…' : 'Salvar'}
        </button>
      </form>
      <ManualList kind="heart_rate" />
    </Sheet>
  );
}

export function ManualSleepSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { repo, refresh } = useApp();
  const [start, setStart] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() - 1);
    d.setHours(23, 0, 0, 0);
    return localInputValue(d);
  });
  const [end, setEnd] = useState(() => {
    const d = new Date();
    d.setHours(7, 0, 0, 0);
    return localInputValue(d);
  });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setErr(null);
    const s = new Date(start);
    const f = new Date(end);
    if (Number.isNaN(s.getTime()) || Number.isNaN(f.getTime())) return setErr('Informe horários válidos.');
    if (f.getTime() > Date.now()) return setErr('O horário de acordar não pode estar no futuro.');
    const min = (f.getTime() - s.getTime()) / 60_000;
    if (min <= 0) return setErr('O horário de acordar deve ser depois do horário de dormir.');
    if (min < 30 || min > 20 * 60) return setErr('O sono registrado deve ter entre 30 minutos e 20 horas.');
    setBusy(true);
    try {
      await repo!.addManualSleep({ startAt: s.toISOString(), endAt: f.toISOString() });
      await refresh();
      onClose();
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : 'Falha ao salvar.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet open={open} onClose={onClose} title="Registrar sono">
      <form onSubmit={submit} className="space-y-4 pt-2" noValidate>
        <label className="block">
          <span className="label">Dormiu</span>
          <input type="datetime-local" className="field mt-1.5" value={start} onChange={(e) => setStart(e.target.value)} required />
        </label>
        <label className="block">
          <span className="label">Acordou</span>
          <input type="datetime-local" className="field mt-1.5" value={end} onChange={(e) => setEnd(e.target.value)} required />
        </label>
        <p className="text-[12px] leading-relaxed text-mist-500">{MANUAL_NOTE} Registros manuais não têm estágios (leve, profundo, REM).</p>
        {err && <p role="alert" className="text-[13px] text-rose-400">{err}</p>}
        <button className="btn-primary" disabled={busy}>
          {busy ? 'Salvando…' : 'Salvar'}
        </button>
      </form>
      <ManualList kind="sleep" />
    </Sheet>
  );
}
