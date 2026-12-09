import { useEffect, useState } from 'react';
import { publicApi } from '../lib/supabase';
import { useApp } from '../state/AppState';
import { EmptyState, MetricRow, Section, Sheet } from '../ui/primitives';
import type { Device, SyncLog } from '../domain/types';
import { fmtDateTime } from '../lib/format';
import { defaultTimezone } from '../metrics/time';
import { ADAPTERS, CONFIRMATION_LABEL } from '../devices/integration';
import { Disclosure } from '../ui/primitives';

const SYNC_LABEL: Record<SyncLog['status'], string> = { running: 'Em andamento', success: 'Concluída', partial: 'Parcial', failed: 'Falhou' };

export default function ProfileSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { mode, session, data, repo, signOut, exitDemo, setProfile, refresh } = useApp();
  const profile = data.profile;
  const [name, setName] = useState('');
  const [birthYear, setBirthYear] = useState('');
  const [weight, setWeight] = useState('');
  const [sex, setSex] = useState<'' | 'male' | 'female'>('');
  const [bandAccount, setBandAccount] = useState('');
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [devices, setDevices] = useState<Device[] | null>(null);
  const [logs, setLogs] = useState<SyncLog[] | null>(null);
  const [newToken, setNewToken] = useState<string | null>(null);
  const [tokenKind, setTokenKind] = useState<'h59' | 'apple_health'>('h59');
  const [devErr, setDevErr] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !profile) return;
    setName(profile.displayName ?? '');
    setBirthYear(profile.birthYear ? String(profile.birthYear) : '');
    setWeight(profile.preferences.bodyWeightKg != null ? String(profile.preferences.bodyWeightKg).replace('.', ',') : '');
    setSex(profile.preferences.sexForEstimates ?? '');
    setBandAccount(profile.preferences.bandAccount ?? '');
    setMsg(null);
    setNewToken(null);
    if (repo) {
      repo.listDevices().then(setDevices).catch(() => setDevices([]));
      repo.listSyncLogs(10).then(setLogs).catch(() => setLogs([]));
    }
  }, [open, profile, repo]);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!repo || !profile) return;
    const y = birthYear ? Number(birthYear) : null;
    if (y !== null && !(Number.isInteger(y) && y >= 1900 && y <= new Date().getFullYear())) return setMsg('Ano de nascimento inválido.');
    const w = weight.trim() ? Number(weight.replace(',', '.')) : null;
    if (w !== null && !(w >= 30 && w <= 250)) return setMsg('Peso entre 30 e 250 kg.');
    setSaving(true);
    try {
      const p = await repo.updateProfile({
        displayName: name.trim() || null,
        birthYear: y,
        timezone: profile.timezone === 'UTC' ? defaultTimezone() : profile.timezone,
        preferences: {
          ...profile.preferences,
          bodyWeightKg: w === null ? null : Math.round(w * 10) / 10,
          sexForEstimates: sex || null,
          bandAccount: bandAccount.trim().replace(/@.*$/, '') || null,
        },
      });
      setProfile(p);
      setMsg('Salvo.');
    } catch (e2) {
      setMsg(e2 instanceof Error ? e2.message : 'Falha ao salvar.');
    } finally {
      setSaving(false);
    }
  }

  async function addH59() {
    if (!repo) return;
    setDevErr(null);
    try {
      const r = await repo.registerDevice({ adapter: 'h59', displayName: 'H59 Smart Band' });
      setTokenKind('h59');
      setNewToken(r.token);
      setDevices(await repo.listDevices());
    } catch (e) {
      setDevErr(e instanceof Error ? e.message : 'Falha ao cadastrar.');
    }
  }

  async function addAppleHealth() {
    if (!repo) return;
    setDevErr(null);
    try {
      const r = await repo.registerDevice({ adapter: 'apple_health', displayName: 'App Saúde do iPhone' });
      setTokenKind('apple_health');
      setNewToken(r.token);
      setDevices(await repo.listDevices());
    } catch (e) {
      setDevErr(e instanceof Error ? e.message : 'Falha ao cadastrar.');
    }
  }

  return (
    <Sheet open={open} onClose={onClose} title="Perfil">
      {mode === 'live' && session?.user.email && <p className="text-[13px] text-mist-500">{session.user.email}</p>}
      {mode === 'demo' && <p className="text-[13px] text-amber-400">Modo demonstração · alterações não são salvas.</p>}

      <form onSubmit={save} className="mt-4 space-y-3">
        <label className="block">
          <span className="label">Nome</span>
          <input className="field mt-1.5" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} autoComplete="name" />
        </label>
        <label className="block">
          <span className="label">Ano de nascimento</span>
          <input className="field mt-1.5" inputMode="numeric" value={birthYear} onChange={(e) => setBirthYear(e.target.value)} placeholder="opcional" />
          <span className="mt-1.5 block text-[12px] text-mist-600">Usado na necessidade de sono (calculada pelo app) e nas estimativas de calorias.</span>
        </label>
        <div className="grid grid-cols-2 gap-3">
          <label className="block">
            <span className="label">Peso (kg)</span>
            <input className="field mt-1.5" inputMode="decimal" value={weight} onChange={(e) => setWeight(e.target.value)} placeholder="opcional" />
          </label>
          <label className="block">
            <span className="label">Sexo</span>
            <select className="field mt-1.5" value={sex} onChange={(e) => setSex(e.target.value as '' | 'male' | 'female')}>
              <option value="">Não informar</option>
              <option value="male">Masculino</option>
              <option value="female">Feminino</option>
            </select>
          </label>
        </div>
        <label className="block">
          <span className="label">Usuário do QWatch Pro</span>
          <input className="field mt-1.5" autoCapitalize="none" autoCorrect="off" spellCheck={false} value={bandAccount} onChange={(e) => setBandAccount(e.target.value)} placeholder="parte antes do @ do seu e-mail" />
          <span className="mt-1.5 block text-[12px] text-mist-600">Necessário para ler sono e oxigênio ao sincronizar pelo iPhone. Não é senha.</span>
        </label>
        <p className="text-[11px] leading-relaxed text-mist-600">
          Ano de nascimento, peso e sexo são opcionais e usados só em estimativas: FC máxima (carga de treino) e calorias das atividades. Sem eles, essas estimativas não são calculadas.
        </p>
        {msg && <p role="status" className="text-[13px] text-mist-300">{msg}</p>}
        <button className="btn-primary" disabled={saving || !repo}>
          {saving ? 'Salvando…' : 'Salvar perfil'}
        </button>
      </form>

      <Section label="Dispositivos" className="!px-0">
        {devices === null ? (
          <p className="text-[13px] text-mist-500">Carregando…</p>
        ) : devices.length === 0 ? (
          <EmptyState title="Nenhum dispositivo">Cadastre sua H59 para gerar o token usado pelo serviço auxiliar.</EmptyState>
        ) : (
          devices.map((d) => (
            <MetricRow
              key={d.id}
              label={d.displayName}
              value=""
              context={[
                d.status === 'pending_identification' ? 'Aguardando primeira sincronização' : d.status === 'active' ? 'Ativo' : 'Aposentado',
                d.firmwareVersion && `firmware ${d.firmwareVersion}`,
                d.lastSeenAt && `visto em ${fmtDateTime(d.lastSeenAt, profile?.timezone ?? 'UTC')}`,
              ]
                .filter(Boolean)
                .join(' · ')}
            />
          ))
        )}
        {mode === 'live' && (
          <>
            <button onClick={addH59} className="btn-ghost mt-3 w-full border border-white/[0.07]">
              Cadastrar H59
            </button>
            <button onClick={addAppleHealth} className="btn-ghost mt-2 w-full border border-white/[0.07]">
              Conectar app Saúde do iPhone
            </button>
          </>
        )}
        {devErr && <p className="mt-2 text-[13px] text-rose-400">{devErr}</p>}
        <div className="mt-4 rounded-xl bg-ink-850 px-4 py-3">
          <Disclosure summary={<span className="text-[13px] text-mist-300">Compatibilidade da H59</span>}>
            <p className="mt-2 text-[12px] leading-relaxed text-mist-500">{ADAPTERS.h59!.summary}</p>
            <ul className="mt-3 space-y-2">
              {ADAPTERS.h59!.capabilities.map((c) => (
                <li key={c.data} className="text-[12px]">
                  <span className="text-mist-200">{c.data}</span> <span className="text-mist-500">· {CONFIRMATION_LABEL[c.level]}</span>
                  <span className="block text-mist-600">{c.note}</span>
                </li>
              ))}
            </ul>
            <p className="mt-3 text-[11px] text-mist-600">{ADAPTERS.h59!.transport}</p>
          </Disclosure>
        </div>
        {newToken && tokenKind === 'apple_health' && <AppleHealthSetup token={newToken} />}
        {newToken && tokenKind === 'h59' && (
          <div className="mt-3 rounded-xl border border-pulse-500/30 bg-pulse-900/40 p-4">
            <p className="text-[13px] font-medium text-pulse-300">Token do serviço auxiliar — copie agora</p>
            <p className="mt-1 text-[12px] text-mist-400">Ele não será exibido novamente. Guarde-o apenas no computador que fará a ponte Bluetooth (arquivo .env do serviço auxiliar).</p>
            <code className="mt-3 block select-all break-all rounded-lg bg-ink-950 p-3 font-mono text-[11px] text-mist-200">{newToken}</code>
          </div>
        )}
      </Section>

      <Section label="Sincronizações" className="!px-0">
        {!logs || logs.length === 0 ? (
          <p className="text-[13px] text-mist-500">Nenhuma sincronização registrada.</p>
        ) : (
          logs.map((l) => (
            <MetricRow
              key={l.id}
              label={fmtDateTime(l.startedAt, profile?.timezone ?? 'UTC')}
              value={SYNC_LABEL[l.status]}
              tone={l.status === 'success' ? 'neutral' : 'muted'}
              context={`${l.recordsInserted} novos · ${l.recordsRejected} rejeitados${l.errors.length ? ` · ${l.errors[0]!.message}` : ''}`}
            />
          ))
        )}
        <button className="tap mt-2 text-[13px] text-pulse-400" onClick={() => void refresh()}>
          Atualizar dados
        </button>
      </Section>

      <div className="mt-8 space-y-2">
        {mode === 'demo' ? (
          <button className="btn-ghost w-full border border-white/[0.07]" onClick={() => { onClose(); exitDemo(); }}>
            Sair da demonstração
          </button>
        ) : (
          <button className="btn-ghost w-full border border-white/[0.07] text-rose-400" onClick={() => { onClose(); void signOut(); }}>
            Sair da conta
          </button>
        )}
        <p className="pt-2 text-center text-[11px] text-mist-600">Ao sair, os dados guardados para uso offline são apagados deste aparelho.</p>
      </div>
    </Sheet>
  );
}

function CopyField({ label, value }: { label: string; value: string }) {
  const [ok, setOk] = useState(false);
  return (
    <div className="mt-3">
      <div className="flex items-center justify-between">
        <span className="text-[12px] text-mist-400">{label}</span>
        <button
          type="button"
          className="tap text-[12px] font-medium text-pulse-400"
          onClick={() => void navigator.clipboard?.writeText(value).then(() => { setOk(true); setTimeout(() => setOk(false), 1500); })}
        >
          {ok ? 'Copiado' : 'Copiar'}
        </button>
      </div>
      <code className="mt-1 block select-all break-all rounded-lg bg-ink-950 p-2.5 font-mono text-[11px] text-mist-200">{value}</code>
    </div>
  );
}

/** Dados que o atalho do iPhone precisa (o token aparece uma única vez). */
function AppleHealthSetup({ token }: { token: string }) {
  return (
    <div className="mt-3 rounded-xl border border-pulse-500/30 bg-pulse-900/40 p-4">
      <p className="text-[13px] font-medium text-pulse-300">App Saúde conectado: copie estes dados para o atalho</p>
      <p className="mt-1 text-[12px] text-mist-400">O token não será exibido novamente. Use-o só no atalho do seu iPhone.</p>
      <CopyField label="Endereço (URL)" value={`${publicApi.url}/rest/v1/rpc/ingest_apple_health`} />
      <CopyField label="Chave pública (cabeçalho apikey)" value={publicApi.anonKey} />
      <CopyField label="Token (campo p_token)" value={token} />
    </div>
  );
}
