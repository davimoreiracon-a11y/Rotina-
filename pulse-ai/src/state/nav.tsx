import { createContext, useContext } from 'react';

export type Tab = 'hoje' | 'sono' | 'saude' | 'atividade' | 'inteligencia';
export const TABS: Tab[] = ['hoje', 'sono', 'saude', 'atividade', 'inteligencia'];

export interface Nav {
  tab: Tab;
  go: (t: Tab) => void;
  openProfile: () => void;
}

export const NavCtx = createContext<Nav>({ tab: 'hoje', go: () => undefined, openProfile: () => undefined });
export const useNav = () => useContext(NavCtx);

export function tabFromHash(hash: string): Tab {
  const t = hash.replace(/^#\/?/, '') as Tab;
  return TABS.includes(t) ? t : 'hoje';
}
