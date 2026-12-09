import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

/** Endereço e chave PÚBLICA (para o atalho do iPhone chamar o banco). */
export const publicApi = { url: url ?? '', anonKey: anonKey ?? '' };

/** true quando o build tem URL + chave pública configuradas. */
export const supabaseConfigured = Boolean(url && anonKey);

/**
 * Cliente único. Somente a chave pública (anon) existe no frontend: a proteção
 * dos dados vem do RLS no banco. A chave service_role nunca é usada pelo app.
 */
export const supabase: SupabaseClient | null = supabaseConfigured
  ? createClient(url!, anonKey!, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, storageKey: 'pulse-ai-auth' },
    })
  : null;
