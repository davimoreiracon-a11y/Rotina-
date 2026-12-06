import { useState } from 'react';
import { supabase, supabaseConfigured } from '../lib/supabase';
import { useApp } from '../state/AppState';

type View = 'login' | 'signup' | 'reset';

const MSG: Record<string, string> = {
  'Invalid login credentials': 'E-mail ou senha incorretos.',
  'Email not confirmed': 'Confirme seu e-mail antes de entrar.',
  'User already registered': 'Já existe uma conta com este e-mail.',
};
const translate = (m: string) => MSG[m] ?? (/rate limit/i.test(m) ? 'Muitas tentativas. Aguarde alguns minutos.' : /fetch|network/i.test(m) ? 'Sem conexão. Verifique a internet.' : m);

function Brand() {
  return (
    <div className="mb-12">
      <div className="flex items-center gap-2.5">
        <svg width="28" height="28" viewBox="0 0 32 32" aria-hidden>
          <circle cx="16" cy="16" r="13" fill="none" stroke="#3dba78" strokeWidth="1.6" strokeDasharray="61 82" strokeLinecap="round" transform="rotate(135 16 16)" />
          <path d="M8 16h4l2-4 4 8 2-4h4" fill="none" stroke="#eef1ef" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        <span className="font-display text-[22px] font-semibold tracking-tight">Pulse AI</span>
      </div>
      <p className="mt-4 max-w-[28ch] text-[15px] leading-relaxed text-mist-400">Sono, recuperação e treino, comparados com você mesmo.</p>
    </div>
  );
}

export default function AuthScreen() {
  const { enterDemo } = useApp();
  const [view, setView] = useState<View>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!supabase) return;
    setErr(null);
    setInfo(null);
    if (view !== 'reset' && password.length < 8) return setErr('A senha deve ter ao menos 8 caracteres.');
    setBusy(true);
    try {
      const redirectTo = window.location.origin + window.location.pathname;
      if (view === 'login') {
        const { error } = await supabase.auth.signInWithPassword({ email, password });
        if (error) throw error;
      } else if (view === 'signup') {
        const { data, error } = await supabase.auth.signUp({ email, password, options: { emailRedirectTo: redirectTo } });
        if (error) throw error;
        if (!data.session) setInfo('Conta criada. Enviamos um link de confirmação para o seu e-mail.');
      } else {
        const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo });
        if (error) throw error;
        setInfo('Se houver uma conta com este e-mail, você receberá um link para criar uma nova senha.');
      }
    } catch (e2) {
      setErr(translate(e2 instanceof Error ? e2.message : String(e2)));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="screen-enter mx-auto flex min-h-[100dvh] max-w-md flex-col px-6 pb-[calc(24px+var(--safe-bottom))] pt-[calc(56px+var(--safe-top))]">
      <Brand />
      {!supabaseConfigured ? (
        <div className="rounded-2xl border border-white/[0.07] px-5 py-5">
          <p className="text-[15px] font-medium">Servidor não configurado</p>
          <p className="mt-1.5 text-[13px] leading-relaxed text-mist-500">
            Este build não tem as variáveis do Supabase. Contas e sincronização ficam indisponíveis, mas você pode explorar a interface com dados de demonstração.
          </p>
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-3" noValidate>
          <h1 className="mb-2 font-display text-[22px] font-semibold">{view === 'login' ? 'Entrar' : view === 'signup' ? 'Criar conta' : 'Recuperar senha'}</h1>
          <input className="field" type="email" autoComplete="email" placeholder="E-mail" value={email} onChange={(e) => setEmail(e.target.value)} required aria-label="E-mail" />
          {view !== 'reset' && (
            <input
              className="field"
              type="password"
              autoComplete={view === 'login' ? 'current-password' : 'new-password'}
              placeholder="Senha"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              aria-label="Senha"
            />
          )}
          {err && <p role="alert" className="text-[13px] text-rose-400">{err}</p>}
          {info && <p role="status" className="text-[13px] text-pulse-300">{info}</p>}
          <button className="btn-primary !mt-5" disabled={busy || !email}>
            {busy ? 'Aguarde…' : view === 'login' ? 'Entrar' : view === 'signup' ? 'Criar conta' : 'Enviar link'}
          </button>
          <div className="flex justify-between pt-2 text-[13px]">
            {view === 'login' ? (
              <>
                <button type="button" className="tap text-mist-400" onClick={() => setView('reset')}>
                  Esqueci a senha
                </button>
                <button type="button" className="tap font-medium text-mist-100" onClick={() => setView('signup')}>
                  Criar conta
                </button>
              </>
            ) : (
              <button type="button" className="tap text-mist-400" onClick={() => setView('login')}>
                ← Voltar para entrar
              </button>
            )}
          </div>
        </form>
      )}
      <div className="mt-auto pt-10">
        <button className="btn-ghost w-full border border-white/[0.07]" onClick={enterDemo}>
          Explorar demonstração
        </button>
        <p className="mt-3 text-center text-[11px] text-mist-600">A demonstração usa dados simulados, gerados no aparelho e nunca salvos.</p>
      </div>
    </main>
  );
}

export function NewPasswordScreen() {
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  return (
    <main className="mx-auto flex min-h-[100dvh] max-w-md flex-col px-6 pt-[calc(56px+var(--safe-top))]">
      <Brand />
      <form
        className="space-y-3"
        onSubmit={async (e) => {
          e.preventDefault();
          if (password.length < 8) return setErr('A senha deve ter ao menos 8 caracteres.');
          setBusy(true);
          setErr(null);
          const { error } = await supabase!.auth.updateUser({ password });
          setBusy(false);
          if (error) setErr(translate(error.message));
          else {
            setDone(true);
            setTimeout(() => window.location.replace(window.location.pathname), 1200);
          }
        }}
      >
        <h1 className="mb-2 font-display text-[22px] font-semibold">Nova senha</h1>
        <input className="field" type="password" autoComplete="new-password" placeholder="Nova senha (mín. 8 caracteres)" value={password} onChange={(e) => setPassword(e.target.value)} aria-label="Nova senha" />
        {err && <p role="alert" className="text-[13px] text-rose-400">{err}</p>}
        {done && <p role="status" className="text-[13px] text-pulse-300">Senha atualizada.</p>}
        <button className="btn-primary" disabled={busy || done}>
          {busy ? 'Salvando…' : 'Salvar nova senha'}
        </button>
      </form>
    </main>
  );
}
