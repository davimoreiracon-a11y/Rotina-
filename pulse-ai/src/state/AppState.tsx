import { preferDeviceData } from '../metrics/sources';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Session } from '@supabase/supabase-js';
import { DemoRepository } from '../data/demo';
import { offlineCache } from '../data/offlineCache';
import type { HealthRepository } from '../data/repository';
import { SupabaseRepository } from '../data/supabaseRepository';
import { EMPTY_DATASET, type Dataset, type Profile } from '../domain/types';
import { analyze, type Analysis } from '../intelligence/analyze';
import { supabase } from '../lib/supabase';

/** Janela de dados carregada: cobre 28 dias de linha de base + a semana avaliada + margem. */
const LOAD_DAYS = 45;

export type Mode = 'booting' | 'signed_out' | 'password_recovery' | 'demo' | 'live';

interface DataState {
  status: 'idle' | 'loading' | 'ready' | 'error';
  dataset: Dataset;
  profile: Profile | null;
  error: string | null;
  /** Preenchido quando os dados exibidos vêm do cache offline. */
  cachedAt: string | null;
}

interface AppContextValue {
  mode: Mode;
  session: Session | null;
  repo: HealthRepository | null;
  data: DataState;
  analysis: Analysis | null;
  online: boolean;
  refresh: () => Promise<void>;
  enterDemo: () => void;
  exitDemo: () => void;
  signOut: () => Promise<void>;
  setProfile: (p: Profile) => void;
}

const Ctx = createContext<AppContextValue | null>(null);

export function useApp() {
  const v = useContext(Ctx);
  if (!v) throw new Error('useApp fora do AppProvider');
  return v;
}

const INITIAL: DataState = { status: 'idle', dataset: EMPTY_DATASET, profile: null, error: null, cachedAt: null };

export function AppProvider({ children }: { children: ReactNode }) {
  const [mode, setMode] = useState<Mode>('booting');
  const [session, setSession] = useState<Session | null>(null);
  const [data, setData] = useState<DataState>(INITIAL);
  const [online, setOnline] = useState(() => (typeof navigator === 'undefined' ? true : navigator.onLine));
  const demoRepo = useRef<DemoRepository | null>(null);

  // Sessão do Supabase
  useEffect(() => {
    if (!supabase) {
      setMode('signed_out');
      return;
    }
    supabase.auth.getSession().then(({ data: { session: s } }) => {
      setSession(s);
      setMode((m) => (m === 'booting' ? (s ? 'live' : 'signed_out') : m));
    });
    const { data: sub } = supabase.auth.onAuthStateChange((event, s) => {
      setSession(s);
      if (event === 'PASSWORD_RECOVERY') setMode('password_recovery');
      else if (event === 'SIGNED_OUT') {
        // Logout manual OU expiração/revogação da sessão: remove dados locais.
        void offlineCache.clearAll().catch(() => undefined);
        setData(INITIAL);
        setMode((m) => (m === 'demo' ? m : 'signed_out'));
      } else if (s) setMode((m) => (m === 'demo' || m === 'password_recovery' ? m : 'live'));
    });
    return () => sub.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);

  const userId = session?.user.id ?? null;
  const repo = useMemo<HealthRepository | null>(() => {
    if (mode === 'demo') return (demoRepo.current ??= new DemoRepository());
    if (mode === 'live' && supabase && userId) return new SupabaseRepository(supabase, userId);
    return null;
  }, [mode, userId]);

  const refresh = useCallback(async () => {
    if (!repo) return;
    setData((d) => ({ ...d, status: d.status === 'ready' ? 'ready' : 'loading', error: null }));
    const since = new Date(Date.now() - LOAD_DAYS * 86_400_000).toISOString();
    try {
      const [dataset, profile] = await Promise.all([repo.loadDataset(since), repo.getProfile()]);
      setData({ status: 'ready', dataset: profile ? preferDeviceData(dataset, profile.timezone) : dataset, profile, error: null, cachedAt: null });
      if (repo.kind === 'supabase' && userId && offlineCache.available()) {
        void offlineCache.save({ userId, savedAt: new Date().toISOString(), dataset, profile }).catch(() => undefined);
      }
    } catch (e) {
      const message = e instanceof Error ? e.message : 'Falha ao carregar dados.';
      // Offline: usa o último retrato sincronizado deste usuário, se existir.
      const snap = repo.kind === 'supabase' && userId && offlineCache.available() ? await offlineCache.load(userId).catch(() => undefined) : undefined;
      if (snap) setData({ status: 'ready', dataset: snap.profile ? preferDeviceData(snap.dataset, snap.profile.timezone) : snap.dataset, profile: snap.profile, error: null, cachedAt: snap.savedAt });
      else setData((d) => ({ ...d, status: 'error', error: message }));
    }
  }, [repo, userId]);

  useEffect(() => {
    setData(INITIAL);
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (online && data.cachedAt) void refresh();
  }, [online]); // eslint-disable-line react-hooks/exhaustive-deps

  const analysis = useMemo(
    () => (data.status === 'ready' && data.profile ? analyze(data.dataset, data.profile) : null),
    [data.status, data.dataset, data.profile],
  );

  // Grava o resultado processado do dia (somente dados reais, online e não vindos do cache).
  useEffect(() => {
    if (!analysis || !repo?.saveAnalysis || data.cachedAt || !online || analysis.isDemo) return;
    repo.saveAnalysis(analysis).catch(() => undefined);
  }, [analysis, repo, data.cachedAt, online]);

  const value: AppContextValue = {
    mode,
    session,
    repo,
    data,
    analysis,
    online,
    refresh,
    enterDemo: () => setMode('demo'),
    exitDemo: () => {
      demoRepo.current = null;
      setData(INITIAL);
      setMode(session ? 'live' : 'signed_out');
    },
    signOut: async () => {
      await offlineCache.clearAll().catch(() => undefined);
      setData(INITIAL);
      if (supabase) await supabase.auth.signOut();
      setMode('signed_out');
    },
    setProfile: (p) => setData((d) => ({ ...d, profile: p })),
  };

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
