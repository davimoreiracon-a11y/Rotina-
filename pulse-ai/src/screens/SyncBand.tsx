import { useEffect, useRef, useState } from 'react';
import { useApp } from '../state/AppState';
import { Sheet } from '../ui/primitives';
import { connectH59, readH59History, webBluetoothAvailable, type BandTransport } from '../devices/h59/webBluetooth';
import type { IngestResult } from '../data/repository';

type Phase = { k: 'idle' } | { k: 'running'; msg: string } | { k: 'done'; r: IngestResult; warn: string[] } | { k: 'error'; msg: string } | { k: 'howto' };

const APP_URL = 'https://davimoreiracon-a11y.github.io/Rotina-/pulse/';
const LAST_OK = 'pulse.lastBandSync';
const LAST_TRY = 'pulse.lastBandAttempt';
/** Dentro do app Pulse AI para iPhone (Bluetooth nativo, sem seletor do navegador). */
export const isNativeApp = () => typeof navigator !== 'undefined' && !!(navigator as unknown as { bluetooth?: { __native?: boolean } }).bluetooth?.__native;
const lsNum = (k: string) => {
  try {
    return Number(localStorage.getItem(k) || 0);
  } catch {
    return 0;
  }
};
const lsSet = (k: string) => {
  try {
    localStorage.setItem(k, String(Date.now()));
  } catch {
    /* sem armazenamento */
  }
};

/** Sincroniza a H59 direto deste aparelho (Web Bluetooth; no iPhone, pelo navegador Bluefy). */
export function SyncBandButton() {
  const { repo, data, refresh } = useApp();
  const [phase, setPhase] = useState<Phase>({ k: 'idle' });
  const busy = phase.k === 'running';
  const runRef = useRef<(showAll?: boolean) => Promise<void>>();
  const busyRef = useRef(false);
  busyRef.current = busy;
  const ready = !!repo && repo.kind !== 'demo' && data.status === 'ready' && !!data.profile;

  // No app do iPhone: sincroniza sozinho ao abrir/voltar ao app (no máximo a cada 30 min).
  useEffect(() => {
    if (!ready || !isNativeApp()) return;
    const maybe = () => {
      if (busyRef.current || Date.now() - lsNum(LAST_TRY) < 30 * 60_000) return;
      void runRef.current?.(false);
    };
    const t = setTimeout(maybe, 1200);
    window.addEventListener('pulse-native-active', maybe);
    return () => {
      clearTimeout(t);
      window.removeEventListener('pulse-native-active', maybe);
    };
  }, [ready]);

  if (!repo || repo.kind === 'demo') return null;

  async function run(showAll = false) {
    if (!webBluetoothAvailable()) return setPhase({ k: 'howto' });
    if (!repo || !data.profile) return;
    let transport: BandTransport | null = null;
    lsSet(LAST_TRY);
    // Mais de 1 dia e meio sem sincronizar por aqui: lê a semana toda (o que a pulseira guarda).
    const days = Date.now() - lsNum(LAST_OK) < 36 * 3_600_000 ? 2 : 7;
    try {
      setPhase({ k: 'running', msg: isNativeApp() && !showAll ? 'Procurando a pulseira…' : showAll ? 'Escolha a pulseira na lista (pode aparecer com outro nome)…' : 'Escolha a pulseira H59 na lista…' });
      // O seletor de Bluetooth precisa vir direto do toque: conectar antes de qualquer outra espera.
      transport = (await connectH59({ showAll })).transport;
      setPhase({ k: 'running', msg: 'Conectado. Lendo a pulseira…' });
      const prefs = data.profile.preferences;
      const batch = await readH59History(transport, {
        tz: data.profile.timezone,
        days,
        bcAccount: prefs.bandAccount?.trim() || null,
        onProgress: (msg) => setPhase({ k: 'running', msg }),
      });
      transport.disconnect();
      transport = null;
      setPhase({ k: 'running', msg: 'Enviando ao Pulse AI…' });
      // Mesmo dispositivo do notebook: assim nada é duplicado entre os dois caminhos.
      const devices = (await repo.listDevices()).filter((d) => d.adapter === 'h59' && d.status !== 'retired');
      devices.sort((a, b) => (b.lastSeenAt ?? '').localeCompare(a.lastSeenAt ?? ''));
      const deviceId = devices[0]?.id ?? (await repo.registerDevice({ adapter: 'h59', displayName: 'H59' })).deviceId;
      const r = await repo.ingestFromApp(deviceId, batch);
      const warn = [...((batch.helper_errors as string[]) ?? [])];
      if (!prefs.bandAccount?.trim()) warn.unshift('Sono e oxigênio não foram lidos: informe o usuário do QWatch Pro no Perfil.');
      if (r.status !== 'failed') lsSet(LAST_OK);
      setPhase({ k: 'done', r, warn });
      void refresh();
    } catch (e) {
      transport?.disconnect();
      const msg = e instanceof Error ? e.message : String(e);
      if (/cancel|User cancelled|chooser/i.test(msg)) return setPhase({ k: 'idle' });
      setPhase({ k: 'error', msg: /not found|NotFound/i.test(msg) ? 'Pulseira não encontrada. Deixe-a perto do celular e confira se o QWatch Pro e o notebook não estão conectados a ela agora.' : msg });
    }
  }

  runRef.current = run;

  return (
    <>
      <button onClick={() => void run()} disabled={busy} className="tap flex w-full items-center justify-center gap-2 rounded-xl border border-white/[0.07] bg-ink-850 py-2.5 text-[14px] font-medium text-pulse-400 disabled:opacity-60">
        <span className={`inline-block h-2 w-2 rounded-full bg-pulse-500 ${busy ? 'animate-pulse' : ''}`} />
        {busy ? 'Sincronizando…' : 'Sincronizar pulseira'}
      </button>
      {!busy && webBluetoothAvailable() && (
        <button onClick={() => void run(true)} className="tap mt-1.5 w-full py-1 text-center text-[12px] text-mist-500 underline">
          A pulseira não aparece? Procurar todos os aparelhos
        </button>
      )}
      <Sheet open={phase.k !== 'idle'} onClose={() => !busy && setPhase({ k: 'idle' })} title={phase.k === 'howto' ? 'Sincronizar pelo iPhone' : 'Pulseira H59'}>
        {phase.k === 'running' && (
          <div className="py-6 text-center">
            <span className="mx-auto block h-3 w-3 animate-pulse rounded-full bg-pulse-500" />
            <p className="mt-4 text-[15px] text-mist-200">{phase.msg}</p>
            <p className="mt-2 text-[12px] text-mist-500">Leva cerca de 1 minuto. Mantenha a tela aberta e a pulseira perto.</p>
          </div>
        )}
        {phase.k === 'done' && (
          <div className="py-4">
            <p className="text-[17px] text-mist-100">{phase.r.status === 'success' ? 'Sincronizado' : phase.r.status === 'partial' ? 'Sincronizado em parte' : 'Falhou'}</p>
            <p className="mt-2 text-[14px] text-mist-400">
              {phase.r.inserted} novo(s) · {phase.r.duplicates} já existia(m){phase.r.rejected ? ` · ${phase.r.rejected} recusado(s)` : ''}
            </p>
            {phase.warn.map((w) => (
              <p key={w} className="mt-2 text-[12px] text-amber-400">{w}</p>
            ))}
            <button onClick={() => setPhase({ k: 'idle' })} className="tap mt-5 w-full rounded-xl bg-pulse-500 py-3 text-[15px] font-semibold text-ink-950">Ok</button>
          </div>
        )}
        {phase.k === 'error' && (
          <div className="py-4">
            <p className="text-[15px] text-rose-400">{phase.msg}</p>
            <button onClick={() => void run(true)} className="tap mt-5 w-full rounded-xl border border-white/10 py-3 text-[14px] text-pulse-400">Não aparece? Procurar todos os aparelhos</button>
            <button onClick={() => setPhase({ k: 'idle' })} className="tap mt-5 w-full rounded-xl bg-ink-700 py-3 text-[15px] text-mist-100">Fechar</button>
          </div>
        )}
        {phase.k === 'howto' && (
          <div className="space-y-3 py-2 text-[14px] leading-relaxed text-mist-300">
            <p>O Safari do iPhone não deixa páginas usarem o Bluetooth. Use o navegador gratuito <b className="text-mist-100">Bluefy</b>, que permite:</p>
            <ol className="list-decimal space-y-1.5 pl-5">
              <li>Instale o <b className="text-mist-100">Bluefy – Web BLE Browser</b> na App Store.</li>
              <li>Abra o Bluefy e entre neste endereço (copie abaixo).</li>
              <li>Faça login e toque em <b className="text-mist-100">Sincronizar pulseira</b>.</li>
            </ol>
            <button onClick={() => void navigator.clipboard?.writeText(APP_URL)} className="tap w-full rounded-xl border border-white/10 py-2.5 text-[13px] text-pulse-400">
              Copiar endereço do Pulse AI
            </button>
            <p className="text-[12px] text-mist-500">No notebook, a sincronização automática continua funcionando normalmente.</p>
          </div>
        )}
      </Sheet>
    </>
  );
}
