import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { useApp } from './state/AppState';
import { NavCtx, tabFromHash, type Tab } from './state/nav';
import TodayScreen from './screens/TodayScreen';
import AuthScreen, { NewPasswordScreen } from './screens/AuthScreen';
import { ScreenSkeleton, StatusBanner } from './ui/primitives';
import { IconActivity, IconHealth, IconIntel, IconSleep, IconToday } from './ui/icons';

// Telas secundárias (e a biblioteca de gráficos) carregam sob demanda.
const SleepScreen = lazy(() => import('./screens/SleepScreen'));
const HealthScreen = lazy(() => import('./screens/HealthScreen'));
const ActivityScreen = lazy(() => import('./screens/ActivityScreen'));
const IntelligenceScreen = lazy(() => import('./screens/IntelligenceScreen'));
const ProfileSheet = lazy(() => import('./screens/ProfileSheet'));

const TAB_ITEMS: { tab: Tab; label: string; Icon: typeof IconToday }[] = [
  { tab: 'hoje', label: 'Hoje', Icon: IconToday },
  { tab: 'sono', label: 'Sono', Icon: IconSleep },
  { tab: 'saude', label: 'Saúde', Icon: IconHealth },
  { tab: 'atividade', label: 'Atividade', Icon: IconActivity },
  { tab: 'inteligencia', label: 'Inteligência', Icon: IconIntel },
];

export default function App() {
  const { mode } = useApp();
  const [tab, setTab] = useState<Tab>(() => tabFromHash(window.location.hash));
  const [profileOpen, setProfileOpen] = useState(false);

  useEffect(() => {
    const onHash = () => setTab(tabFromHash(window.location.hash));
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  const go = useCallback((t: Tab) => {
    if (window.location.hash !== `#${t}`) window.location.hash = t;
    setTab(t);
    window.scrollTo({ top: 0 });
  }, []);
  const nav = useMemo(() => ({ tab, go, openProfile: () => setProfileOpen(true) }), [tab, go]);

  if (mode === 'booting') return <div className="min-h-[100dvh] bg-ink-950" />;
  if (mode === 'password_recovery') return <NewPasswordScreen />;
  if (mode === 'signed_out') return <AuthScreen />;

  return (
    <NavCtx.Provider value={nav}>
      <div className="mx-auto min-h-[100dvh] max-w-lg bg-ink-950">
        <div className="sticky top-0 z-30 bg-ink-950/85 pt-[var(--safe-top)] backdrop-blur-xl">
          <StatusBanner />
        </div>
        <main className="pb-[calc(var(--tabbar-h)+var(--safe-bottom)+16px)]">
          <Suspense fallback={<ScreenSkeleton />}>
            {tab === 'hoje' && <TodayScreen />}
            {tab === 'sono' && <SleepScreen />}
            {tab === 'saude' && <HealthScreen />}
            {tab === 'atividade' && <ActivityScreen />}
            {tab === 'inteligencia' && <IntelligenceScreen />}
          </Suspense>
        </main>
        <nav
          aria-label="Navegação principal"
          className="fixed inset-x-0 bottom-0 z-40 mx-auto max-w-lg border-t border-white/[0.06] bg-ink-950/80 pb-[var(--safe-bottom)] backdrop-blur-xl"
        >
          <ul className="flex h-[var(--tabbar-h)]">
            {TAB_ITEMS.map(({ tab: t, label, Icon }) => {
              const active = t === tab;
              return (
                <li key={t} className="flex-1">
                  <button
                    onClick={() => go(t)}
                    aria-current={active ? 'page' : undefined}
                    className={`flex h-full w-full flex-col items-center justify-center gap-1 transition-colors ${active ? 'text-mist-100' : 'text-mist-600'}`}
                  >
                    <Icon width={22} height={22} strokeWidth={active ? 1.9 : 1.5} className={active ? 'text-pulse-400' : ''} />
                    <span className="text-[10px] font-medium tracking-wide">{label}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </nav>
        <Suspense fallback={null}>{profileOpen && <ProfileSheet open={profileOpen} onClose={() => setProfileOpen(false)} />}</Suspense>
      </div>
    </NavCtx.Provider>
  );
}
