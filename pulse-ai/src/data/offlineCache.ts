import type { Dataset, Profile } from '../domain/types';

/**
 * Cache offline dos dados JÁ sincronizados, por usuário, em IndexedDB
 * (armazenamento privado da origem — não é o Cache Storage do service worker).
 * É apagado no logout. Dados de demonstração nunca são gravados aqui.
 */
const DB = 'pulse-ai-offline';
const STORE = 'snapshots';

export interface Snapshot {
  userId: string;
  savedAt: string;
  dataset: Dataset;
  profile: Profile;
}

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'userId' });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const r = fn(db.transaction(STORE, mode).objectStore(STORE));
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
  } finally {
    db.close();
  }
}

export const offlineCache = {
  available: () => typeof indexedDB !== 'undefined',
  save: (s: Snapshot) => tx('readwrite', (st) => st.put(s)).then(() => undefined),
  load: (userId: string) => tx<Snapshot | undefined>('readonly', (st) => st.get(userId)),
  clearAll: () => tx('readwrite', (st) => st.clear()).then(() => undefined),
};
