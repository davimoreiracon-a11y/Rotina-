-- Reprodução mínima do ambiente Supabase para testes locais (NÃO aplicar em produção).
-- Espelha: papéis anon/authenticated/service_role, schema auth, auth.users, auth.uid()
-- e o schema "extensions" onde o Supabase instala o pgcrypto.
create role anon nologin noinherit;
create role authenticated nologin noinherit;
create role service_role nologin noinherit bypassrls;
create schema auth;
create schema extensions;
grant usage on schema auth, extensions, public to anon, authenticated, service_role;
create table auth.users (id uuid primary key, email text unique);
create function auth.uid() returns uuid language sql stable as $$
  select nullif(coalesce(current_setting('request.jwt.claim.sub', true),
         (current_setting('request.jwt.claims', true)::jsonb ->> 'sub')), '')::uuid
$$;
grant execute on function auth.uid() to anon, authenticated, service_role;
