-- Pulse AI: configuração completa do banco (as migrações, em ordem).
-- Cole tudo no SQL Editor do Supabase e clique em Run. Rode uma única vez em um projeto novo.
-- Projeto já configurado: rode só os arquivos novos de migrations/.

-- =====================================================================
-- Pulse AI — esquema inicial
--
-- Princípios
--  * Cada linha pertence a um usuário (user_id) e o RLS isola os dados.
--  * Dados originais (medições) são imutáveis para o cliente: o app só pode
--    inserir registros MANUAIS; registros de dispositivo chegam apenas pela
--    função ingest_device_batch, autenticada por token de dispositivo.
--  * O banco nunca armazena dados de demonstração ("demo" não é origem válida).
--  * Nenhuma função ou política depende da chave service_role.
-- =====================================================================

create extension if not exists pgcrypto with schema extensions;

-- ---------------------------------------------------------------------
-- Domínios compartilhados (validação)
-- ---------------------------------------------------------------------
create domain public.data_source as text
  check (value in ('device_history', 'device_realtime', 'manual', 'import'));

create domain public.collection_method as text
  check (value in ('ppg_periodic', 'ppg_on_demand', 'accelerometer', 'device_algorithm', 'user_entry'));

create domain public.quality_level as text
  check (value in ('good', 'limited', 'suspect', 'insufficient'));

-- ---------------------------------------------------------------------
-- 1. profiles
-- ---------------------------------------------------------------------
create table public.profiles (
  id            uuid primary key references auth.users (id) on delete cascade,
  display_name  text check (char_length(display_name) <= 80),
  birth_year    int  check (birth_year between 1900 and 2100),
  timezone      text not null default 'UTC' check (char_length(timezone) between 1 and 64),
  preferences   jsonb not null default '{}'::jsonb check (jsonb_typeof(preferences) = 'object' and pg_column_size(preferences) < 4096),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id) values (new.id) on conflict do nothing;
  return new;
end $$;

create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

create function public.touch_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin new.updated_at := now(); return new; end $$;

create trigger profiles_touch before update on public.profiles
  for each row execute function public.touch_updated_at();

-- ---------------------------------------------------------------------
-- 2. devices  (genérico: qualquer adaptador, não só H59)
-- ---------------------------------------------------------------------
create table public.devices (
  id                uuid primary key default gen_random_uuid(),
  user_id           uuid not null default auth.uid() references auth.users (id) on delete cascade,
  adapter           text not null check (adapter ~ '^[a-z0-9_]{2,32}$'),
  display_name      text not null check (char_length(display_name) between 1 and 80),
  vendor            text check (char_length(vendor) <= 80),
  model             text check (char_length(model) <= 80),
  hardware_version  text check (char_length(hardware_version) <= 80),
  firmware_version  text check (char_length(firmware_version) <= 80),
  capabilities      jsonb not null default '{}'::jsonb check (jsonb_typeof(capabilities) = 'object'),
  status            text not null default 'pending_identification'
                    check (status in ('pending_identification', 'active', 'retired')),
  last_seen_at      timestamptz,
  created_at        timestamptz not null default now(),
  unique (id, user_id)
);

-- Tokens de ingestão do serviço auxiliar. Só o hash SHA-256 é armazenado.
create table public.device_ingest_tokens (
  id            uuid primary key default gen_random_uuid(),
  device_id     uuid not null,
  user_id       uuid not null,
  token_hash    bytea not null unique,
  token_prefix  text not null,
  created_at    timestamptz not null default now(),
  last_used_at  timestamptz,
  revoked_at    timestamptz,
  foreign key (device_id, user_id) references public.devices (id, user_id) on delete cascade
);

-- ---------------------------------------------------------------------
-- 10. synchronization_logs  (antes das medições, que o referenciam)
-- ---------------------------------------------------------------------
create table public.synchronization_logs (
  id                 uuid primary key default gen_random_uuid(),
  user_id            uuid not null references auth.users (id) on delete cascade,
  device_id          uuid,
  started_at         timestamptz not null default now(),
  finished_at        timestamptz,
  status             text not null default 'running' check (status in ('running', 'success', 'partial', 'failed')),
  records_received   int not null default 0 check (records_received >= 0),
  records_inserted   int not null default 0 check (records_inserted >= 0),
  records_duplicate  int not null default 0 check (records_duplicate >= 0),
  records_rejected   int not null default 0 check (records_rejected >= 0),
  errors             jsonb not null default '[]'::jsonb check (jsonb_typeof(errors) = 'array'),
  helper_version     text check (char_length(helper_version) <= 40),
  parser_version     text check (char_length(parser_version) <= 40),
  unique (id, user_id),
  foreign key (device_id, user_id) references public.devices (id, user_id) on delete cascade
);

-- ---------------------------------------------------------------------
-- Medições (colunas comuns: usuário, dispositivo, data/hora, valor,
-- unidade, origem, qualidade, método de coleta)
-- ---------------------------------------------------------------------
create table public.heart_rate_measurements (
  id                 uuid primary key default gen_random_uuid(),
  user_id            uuid not null default auth.uid() references auth.users (id) on delete cascade,
  device_id          uuid,
  measured_at        timestamptz not null check (measured_at > '2000-01-01' and measured_at < now() + interval '1 day'),
  value              numeric(5,1) not null check (value between 20 and 250),
  unit               text not null default 'bpm' check (unit = 'bpm'),
  source             public.data_source not null,
  quality            public.quality_level,
  collection_method  public.collection_method not null,
  sync_log_id        uuid references public.synchronization_logs (id) on delete set null,
  created_at         timestamptz not null default now(),
  foreign key (device_id, user_id) references public.devices (id, user_id) on delete cascade,
  unique nulls not distinct (user_id, device_id, measured_at, source)
);

-- 4. HRV — o método (metric) faz parte da identidade da medição
create table public.hrv_measurements (
  id                 uuid primary key default gen_random_uuid(),
  user_id            uuid not null default auth.uid() references auth.users (id) on delete cascade,
  device_id          uuid,
  measured_at        timestamptz not null check (measured_at > '2000-01-01' and measured_at < now() + interval '1 day'),
  metric             text not null check (metric in ('rmssd', 'sdnn', 'vendor_unspecified')),
  value              numeric(6,1) not null check (value between 1 and 500),
  unit               text not null default 'ms' check (unit = 'ms'),
  source             public.data_source not null,
  quality            public.quality_level,
  collection_method  public.collection_method not null,
  sync_log_id        uuid references public.synchronization_logs (id) on delete set null,
  created_at         timestamptz not null default now(),
  foreign key (device_id, user_id) references public.devices (id, user_id) on delete cascade,
  unique nulls not distinct (user_id, device_id, measured_at, metric, source)
);

-- 7. SpO2
create table public.oxygen_measurements (
  id                 uuid primary key default gen_random_uuid(),
  user_id            uuid not null default auth.uid() references auth.users (id) on delete cascade,
  device_id          uuid,
  measured_at        timestamptz not null check (measured_at > '2000-01-01' and measured_at < now() + interval '1 day'),
  value              numeric(4,1) not null check (value between 50 and 100),
  value_min          numeric(4,1) check (value_min between 50 and 100),
  value_max          numeric(4,1) check (value_max between 50 and 100),
  aggregation        text not null default 'point' check (aggregation in ('point', 'hourly_range')),
  unit               text not null default '%' check (unit = '%'),
  source             public.data_source not null,
  quality            public.quality_level,
  collection_method  public.collection_method not null,
  sync_log_id        uuid references public.synchronization_logs (id) on delete set null,
  created_at         timestamptz not null default now(),
  check (value_min is null or value_min <= value),
  check (value_max is null or value_max >= value),
  foreign key (device_id, user_id) references public.devices (id, user_id) on delete cascade,
  unique nulls not distinct (user_id, device_id, measured_at, source)
);

-- 5. sono
create table public.sleep_sessions (
  id                 uuid primary key default gen_random_uuid(),
  user_id            uuid not null default auth.uid() references auth.users (id) on delete cascade,
  device_id          uuid,
  start_at           timestamptz not null check (start_at > '2000-01-01'),
  end_at             timestamptz not null check (end_at < now() + interval '1 day'),
  stages_available   boolean not null default false,
  source             public.data_source not null,
  quality            public.quality_level,
  collection_method  public.collection_method not null,
  sync_log_id        uuid references public.synchronization_logs (id) on delete set null,
  created_at         timestamptz not null default now(),
  check (end_at > start_at and end_at - start_at <= interval '20 hours'),
  unique (id, user_id),
  foreign key (device_id, user_id) references public.devices (id, user_id) on delete cascade,
  unique nulls not distinct (user_id, device_id, start_at, source)
);

-- 6. estágios do sono
create table public.sleep_stages (
  id          uuid primary key default gen_random_uuid(),
  session_id  uuid not null,
  user_id     uuid not null default auth.uid(),
  stage       text not null check (stage in ('light', 'deep', 'rem', 'awake')),
  start_at    timestamptz not null,
  end_at      timestamptz not null,
  check (end_at > start_at),
  foreign key (session_id, user_id) references public.sleep_sessions (id, user_id) on delete cascade,
  unique (session_id, start_at)
);

-- 8. atividades
create table public.activities (
  id                  uuid primary key default gen_random_uuid(),
  user_id             uuid not null default auth.uid() references auth.users (id) on delete cascade,
  device_id           uuid,
  activity_type       text not null check (activity_type in ('boxing', 'strength', 'running', 'walking', 'other')),
  start_at            timestamptz not null check (start_at > '2000-01-01'),
  end_at              timestamptz not null check (end_at < now() + interval '1 day'),
  avg_heart_rate      numeric(5,1) check (avg_heart_rate between 20 and 250),
  max_heart_rate      numeric(5,1) check (max_heart_rate between 20 and 250),
  distance_m          numeric(9,1) check (distance_m >= 0 and distance_m < 1000000),
  perceived_exertion  smallint check (perceived_exertion between 1 and 10),
  notes               text check (char_length(notes) <= 500),
  source              public.data_source not null,
  sync_log_id         uuid references public.synchronization_logs (id) on delete set null,
  created_at          timestamptz not null default now(),
  check (end_at > start_at and end_at - start_at <= interval '24 hours'),
  foreign key (device_id, user_id) references public.devices (id, user_id) on delete cascade
);

-- Passos (intervalos; a H59 entrega blocos de 15 min)
create table public.step_counts (
  id                 uuid primary key default gen_random_uuid(),
  user_id            uuid not null default auth.uid() references auth.users (id) on delete cascade,
  device_id          uuid,
  start_at           timestamptz not null check (start_at > '2000-01-01' and start_at < now() + interval '1 day'),
  interval_minutes   smallint not null check (interval_minutes between 1 and 1440),
  steps              int not null check (steps between 0 and 100000),
  unit               text not null default 'steps' check (unit = 'steps'),
  source             public.data_source not null,
  collection_method  public.collection_method not null,
  sync_log_id        uuid references public.synchronization_logs (id) on delete set null,
  created_at         timestamptz not null default now(),
  foreign key (device_id, user_id) references public.devices (id, user_id) on delete cascade,
  unique nulls not distinct (user_id, device_id, start_at, source)
);

-- Registros brutos do dispositivo (rastreabilidade e reprocessamento futuro)
create table public.device_raw_records (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null references auth.users (id) on delete cascade,
  device_id       uuid not null,
  sync_log_id     uuid references public.synchronization_logs (id) on delete set null,
  received_at     timestamptz not null default now(),
  channel         text not null check (channel ~ '^[a-z0-9_]{1,24}$'),
  command         text not null check (char_length(command) <= 32),
  payload_hex     text not null check (payload_hex ~ '^[0-9a-f]*$' and char_length(payload_hex) <= 16384),
  parser_version  text check (char_length(parser_version) <= 40),
  context         jsonb not null default '{}'::jsonb check (jsonb_typeof(context) = 'object'),
  foreign key (device_id, user_id) references public.devices (id, user_id) on delete cascade,
  unique (device_id, channel, command, payload_hex, context)
);

-- 9. avaliações de recuperação (índice experimental, calculado pelo app)
create table public.recovery_assessments (
  id                 uuid primary key default gen_random_uuid(),
  user_id            uuid not null default auth.uid() references auth.users (id) on delete cascade,
  assessed_for       date not null,
  status             text not null check (status in ('scored', 'insufficient_data')),
  score              smallint check (score between 0 and 100),
  confidence         text check (confidence in ('high', 'moderate', 'low')),
  components         jsonb not null default '[]'::jsonb,
  missing            jsonb not null default '[]'::jsonb,
  algorithm_version  text not null check (char_length(algorithm_version) <= 40),
  created_at         timestamptz not null default now(),
  check ((status = 'scored') = (score is not null)),
  unique (user_id, assessed_for, algorithm_version)
);

-- 11. linhas de base pessoais
create table public.personal_baselines (
  id                 uuid primary key default gen_random_uuid(),
  user_id            uuid not null default auth.uid() references auth.users (id) on delete cascade,
  metric             text not null check (metric in ('resting_hr', 'hrv', 'sleep_duration', 'sleep_midpoint', 'daily_steps', 'active_minutes')),
  hrv_metric         text check (hrv_metric in ('rmssd', 'sdnn', 'vendor_unspecified')),
  window_from        date not null,
  window_to          date not null,
  n_days             int not null check (n_days >= 0),
  required_days      int not null check (required_days > 0),
  status             text not null check (status in ('established', 'building')),
  center             numeric,
  spread             numeric,
  unit               text not null,
  algorithm_version  text not null,
  computed_at        timestamptz not null default now(),
  check (window_to >= window_from),
  check ((status = 'established') = (center is not null)),
  unique (user_id, metric, window_to, algorithm_version)
);

-- Índices de leitura (consultas por usuário e período)
create index on public.heart_rate_measurements (user_id, measured_at);
create index on public.hrv_measurements (user_id, measured_at);
create index on public.oxygen_measurements (user_id, measured_at);
create index on public.sleep_sessions (user_id, end_at);
create index on public.sleep_stages (session_id);
create index on public.activities (user_id, start_at);
create index on public.step_counts (user_id, start_at);
create index on public.synchronization_logs (user_id, started_at desc);
create index on public.device_raw_records (user_id, received_at);
create index on public.device_ingest_tokens (device_id);

-- =====================================================================
-- Pulse AI — Row Level Security, privilégios e funções de API
-- =====================================================================

-- ---------------------------------------------------------------------
-- Privilégios: começa fechado e libera o mínimo.
-- anon (não autenticado) não lê nem escreve nenhuma tabela.
-- ---------------------------------------------------------------------
revoke all on all tables in schema public from anon, authenticated;
revoke all on all functions in schema public from anon, authenticated, public;
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke execute on functions from anon, authenticated, public;

alter table public.profiles                enable row level security;
alter table public.devices                 enable row level security;
alter table public.device_ingest_tokens    enable row level security;
alter table public.synchronization_logs    enable row level security;
alter table public.heart_rate_measurements enable row level security;
alter table public.hrv_measurements        enable row level security;
alter table public.oxygen_measurements     enable row level security;
alter table public.sleep_sessions          enable row level security;
alter table public.sleep_stages            enable row level security;
alter table public.activities              enable row level security;
alter table public.step_counts             enable row level security;
alter table public.device_raw_records      enable row level security;
alter table public.recovery_assessments    enable row level security;
alter table public.personal_baselines      enable row level security;


-- profiles: ler e editar o próprio perfil (criação via gatilho)
grant select, update (display_name, birth_year, timezone, preferences) on public.profiles to authenticated;
create policy profiles_select on public.profiles for select to authenticated using (id = (select auth.uid()));
create policy profiles_update on public.profiles for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));

-- devices: ver, renomear/aposentar e excluir os próprios
grant select, delete, update (display_name, status) on public.devices to authenticated;
create policy devices_select on public.devices for select to authenticated using (user_id = (select auth.uid()));
create policy devices_update on public.devices for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy devices_delete on public.devices for delete to authenticated using (user_id = (select auth.uid()));

-- tokens: o hash NUNCA é legível pelo cliente (privilégio por coluna)
grant select (id, device_id, token_prefix, created_at, last_used_at, revoked_at) on public.device_ingest_tokens to authenticated;
grant update (revoked_at) on public.device_ingest_tokens to authenticated;
create policy tokens_select on public.device_ingest_tokens for select to authenticated using (user_id = (select auth.uid()));
create policy tokens_revoke on public.device_ingest_tokens for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()) and revoked_at is not null);

-- logs de sincronização e registros brutos: somente leitura para o dono
grant select on public.synchronization_logs, public.device_raw_records to authenticated;
create policy sync_select on public.synchronization_logs for select to authenticated using (user_id = (select auth.uid()));
create policy raw_select on public.device_raw_records for select to authenticated using (user_id = (select auth.uid()));

-- Medições: o cliente lê as próprias, insere SOMENTE registros manuais
-- (origem de dispositivo só pela ingestão autenticada) e pode excluí-las.
do $$
declare t text;
begin
  foreach t in array array['heart_rate_measurements', 'hrv_measurements', 'oxygen_measurements', 'step_counts', 'sleep_sessions'] loop
    execute format('grant select, insert, delete on public.%I to authenticated', t);
    execute format('create policy %I on public.%I for select to authenticated using (user_id = (select auth.uid()))', t || '_select', t);
    execute format('create policy %I on public.%I for delete to authenticated using (user_id = (select auth.uid()))', t || '_delete', t);
    execute format($p$create policy %I on public.%I for insert to authenticated
      with check (user_id = (select auth.uid()) and source = 'manual' and collection_method = 'user_entry'
                  and sync_log_id is null
                  and (device_id is null or exists (select 1 from public.devices d where d.id = device_id and d.user_id = (select auth.uid()))))$p$,
      t || '_insert_manual', t);
  end loop;
end $$;

grant select, insert, delete on public.sleep_stages to authenticated;
create policy sleep_stages_select on public.sleep_stages for select to authenticated using (user_id = (select auth.uid()));
create policy sleep_stages_delete on public.sleep_stages for delete to authenticated using (user_id = (select auth.uid()));
create policy sleep_stages_insert on public.sleep_stages for insert to authenticated
  with check (user_id = (select auth.uid()) and exists (
    select 1 from public.sleep_sessions s where s.id = session_id and s.user_id = (select auth.uid()) and s.source = 'manual'));

-- atividades: CRUD das próprias atividades manuais
grant select, insert, delete, update (activity_type, start_at, end_at, avg_heart_rate, max_heart_rate, distance_m, perceived_exertion, notes)
  on public.activities to authenticated;
create policy activities_select on public.activities for select to authenticated using (user_id = (select auth.uid()));
create policy activities_insert on public.activities for insert to authenticated
  with check (user_id = (select auth.uid()) and source = 'manual' and sync_log_id is null
              and (device_id is null or exists (select 1 from public.devices d where d.id = device_id and d.user_id = (select auth.uid()))));
create policy activities_update on public.activities for update to authenticated
  using (user_id = (select auth.uid()) and source = 'manual') with check (user_id = (select auth.uid()) and source = 'manual');
create policy activities_delete on public.activities for delete to authenticated using (user_id = (select auth.uid()));

-- dados processados: o app grava os resultados dos algoritmos do próprio usuário
grant select, insert, update, delete on public.recovery_assessments, public.personal_baselines to authenticated;
create policy recovery_all on public.recovery_assessments for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy baselines_all on public.personal_baselines for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- =====================================================================
-- API: cadastro de dispositivo + token de ingestão
-- =====================================================================
create function public.register_device(p_adapter text, p_display_name text)
returns table (device_id uuid, token text)
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_token text;
  v_device uuid;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = '28000'; end if;
  if (select count(*) from public.devices d where d.user_id = v_uid and d.status <> 'retired') >= 10 then
    raise exception 'device_limit_reached' using errcode = 'P0001';
  end if;
  insert into public.devices (user_id, adapter, display_name)
    values (v_uid, p_adapter, p_display_name) returning id into v_device;
  v_token := 'pulse_dev_' || encode(extensions.gen_random_bytes(32), 'hex');
  insert into public.device_ingest_tokens (device_id, user_id, token_hash, token_prefix)
    values (v_device, v_uid, extensions.digest(v_token, 'sha256'), left(v_token, 18));
  return query select v_device, v_token;
end $$;

create function public.rotate_device_token(p_device_id uuid)
returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_token text;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = '28000'; end if;
  if not exists (select 1 from public.devices where id = p_device_id and user_id = v_uid) then
    raise exception 'device_not_found' using errcode = 'P0002';
  end if;
  update public.device_ingest_tokens set revoked_at = now() where device_id = p_device_id and revoked_at is null;
  v_token := 'pulse_dev_' || encode(extensions.gen_random_bytes(32), 'hex');
  insert into public.device_ingest_tokens (device_id, user_id, token_hash, token_prefix)
    values (p_device_id, v_uid, extensions.digest(v_token, 'sha256'), left(v_token, 18));
  return v_token;
end $$;

-- =====================================================================
-- API: ingestão do serviço auxiliar (Windows/BLE)
--
-- Autenticação: token de dispositivo (não usa sessão de usuário nem service_role).
-- Cada registro é validado individualmente; registros inválidos são rejeitados
-- e listados no log, sem derrubar o lote. Duplicados são ignorados (idempotente).
-- =====================================================================
create function public.ingest_device_batch(p_token text, p_batch jsonb)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_tok       public.device_ingest_tokens%rowtype;
  v_log       uuid;
  v_received  int := 0;
  v_inserted  int := 0;
  v_dup       int := 0;
  v_rejected  int := 0;
  v_errors    jsonb := '[]'::jsonb;
  v_rows      int;
  v_rec       jsonb;
  v_idx       int;
  v_kind      text;
  v_session   uuid;
  v_stage     jsonb;
  v_status    text;
begin
  if p_token is null or p_token !~ '^pulse_dev_[0-9a-f]{64}$' then
    raise exception 'invalid_token' using errcode = '28000';
  end if;
  select * into v_tok from public.device_ingest_tokens
    where token_hash = extensions.digest(p_token, 'sha256') and revoked_at is null;
  if not found then raise exception 'invalid_token' using errcode = '28000'; end if;

  if jsonb_typeof(p_batch) <> 'object' then raise exception 'invalid_batch' using errcode = '22023'; end if;
  if pg_column_size(p_batch) > 2000000 then raise exception 'batch_too_large' using errcode = '54000'; end if;

  update public.device_ingest_tokens set last_used_at = now() where id = v_tok.id;
  update public.devices set
      last_seen_at = now(),
      status = case when status = 'retired' then status else 'active' end,
      model = coalesce(left(p_batch #>> '{device,model}', 80), model),
      hardware_version = coalesce(left(p_batch #>> '{device,hardware_version}', 80), hardware_version),
      firmware_version = coalesce(left(p_batch #>> '{device,firmware_version}', 80), firmware_version),
      capabilities = case when jsonb_typeof(p_batch #> '{device,capabilities}') = 'object'
                          then p_batch #> '{device,capabilities}' else capabilities end
    where id = v_tok.device_id;

  insert into public.synchronization_logs (user_id, device_id, helper_version, parser_version)
    values (v_tok.user_id, v_tok.device_id, left(p_batch ->> 'helper_version', 40), left(p_batch ->> 'parser_version', 40))
    returning id into v_log;

  foreach v_kind in array array['heart_rate', 'hrv', 'oxygen', 'steps', 'sleep_sessions', 'raw_records'] loop
    if p_batch ? v_kind and jsonb_typeof(p_batch -> v_kind) <> 'array' then
      v_rejected := v_rejected + 1;
      v_errors := v_errors || jsonb_build_object('kind', v_kind, 'error', 'not_an_array');
      continue;
    end if;
    v_idx := -1;
    for v_rec in select * from jsonb_array_elements(coalesce(p_batch -> v_kind, '[]'::jsonb)) loop
      v_idx := v_idx + 1;
      v_received := v_received + 1;
      if v_received > 20000 then raise exception 'batch_too_large' using errcode = '54000'; end if;
      begin
        if (v_rec ->> 'source') is not null and (v_rec ->> 'source') not in ('device_history', 'device_realtime') then
          raise exception 'source_not_allowed';
        end if;
        if v_kind = 'heart_rate' then
          insert into public.heart_rate_measurements (user_id, device_id, measured_at, value, source, collection_method, quality, sync_log_id)
          values (v_tok.user_id, v_tok.device_id, (v_rec ->> 'measured_at')::timestamptz, (v_rec ->> 'value')::numeric,
                  coalesce(v_rec ->> 'source', 'device_history'), v_rec ->> 'collection_method', v_rec ->> 'quality', v_log)
          on conflict do nothing;
          get diagnostics v_rows = row_count;
        elsif v_kind = 'hrv' then
          insert into public.hrv_measurements (user_id, device_id, measured_at, metric, value, source, collection_method, quality, sync_log_id)
          values (v_tok.user_id, v_tok.device_id, (v_rec ->> 'measured_at')::timestamptz, v_rec ->> 'metric', (v_rec ->> 'value')::numeric,
                  coalesce(v_rec ->> 'source', 'device_history'), v_rec ->> 'collection_method', v_rec ->> 'quality', v_log)
          on conflict do nothing;
          get diagnostics v_rows = row_count;
        elsif v_kind = 'oxygen' then
          insert into public.oxygen_measurements (user_id, device_id, measured_at, value, value_min, value_max, aggregation, source, collection_method, quality, sync_log_id)
          values (v_tok.user_id, v_tok.device_id, (v_rec ->> 'measured_at')::timestamptz, (v_rec ->> 'value')::numeric,
                  (v_rec ->> 'value_min')::numeric, (v_rec ->> 'value_max')::numeric, coalesce(v_rec ->> 'aggregation', 'point'),
                  coalesce(v_rec ->> 'source', 'device_history'), v_rec ->> 'collection_method', v_rec ->> 'quality', v_log)
          on conflict do nothing;
          get diagnostics v_rows = row_count;
        elsif v_kind = 'steps' then
          insert into public.step_counts (user_id, device_id, start_at, interval_minutes, steps, source, collection_method, sync_log_id)
          values (v_tok.user_id, v_tok.device_id, (v_rec ->> 'start_at')::timestamptz, (v_rec ->> 'interval_minutes')::smallint,
                  (v_rec ->> 'steps')::int, coalesce(v_rec ->> 'source', 'device_history'), v_rec ->> 'collection_method', v_log)
          on conflict do nothing;
          get diagnostics v_rows = row_count;
        elsif v_kind = 'sleep_sessions' then
          insert into public.sleep_sessions (user_id, device_id, start_at, end_at, stages_available, source, collection_method, quality, sync_log_id)
          values (v_tok.user_id, v_tok.device_id, (v_rec ->> 'start_at')::timestamptz, (v_rec ->> 'end_at')::timestamptz,
                  jsonb_array_length(coalesce(v_rec -> 'stages', '[]'::jsonb)) > 0,
                  coalesce(v_rec ->> 'source', 'device_history'), v_rec ->> 'collection_method', v_rec ->> 'quality', v_log)
          on conflict do nothing
          returning id into v_session;
          v_rows := case when v_session is null then 0 else 1 end;
          if v_session is not null then
            for v_stage in select * from jsonb_array_elements(coalesce(v_rec -> 'stages', '[]'::jsonb)) loop
              if (v_stage ->> 'start_at')::timestamptz < (v_rec ->> 'start_at')::timestamptz
                 or (v_stage ->> 'end_at')::timestamptz > (v_rec ->> 'end_at')::timestamptz then
                raise exception 'stage_outside_session';
              end if;
              insert into public.sleep_stages (session_id, user_id, stage, start_at, end_at)
              values (v_session, v_tok.user_id, v_stage ->> 'stage', (v_stage ->> 'start_at')::timestamptz, (v_stage ->> 'end_at')::timestamptz);
            end loop;
          end if;
          v_session := null;
        elsif v_kind = 'raw_records' then
          insert into public.device_raw_records (user_id, device_id, sync_log_id, channel, command, payload_hex, parser_version, context)
          values (v_tok.user_id, v_tok.device_id, v_log, v_rec ->> 'channel', v_rec ->> 'command', lower(v_rec ->> 'payload_hex'),
                  left(p_batch ->> 'parser_version', 40), coalesce(v_rec -> 'context', '{}'::jsonb))
          on conflict do nothing;
          get diagnostics v_rows = row_count;
        else
          v_rows := 0;
        end if;
        if v_rows > 0 then v_inserted := v_inserted + 1; else v_dup := v_dup + 1; end if;
      exception when others then
        v_rejected := v_rejected + 1;
        if jsonb_array_length(v_errors) < 50 then
          v_errors := v_errors || jsonb_build_object('kind', v_kind, 'index', v_idx, 'error', left(sqlerrm, 200));
        end if;
      end;
    end loop;
  end loop;

  -- Erros reportados pelo próprio serviço auxiliar (desconexões, timeouts)
  if jsonb_typeof(p_batch -> 'helper_errors') = 'array' then
    v_errors := v_errors || coalesce((
      select jsonb_agg(jsonb_build_object('kind', 'helper', 'error', left(e #>> '{}', 200)))
      from (select e from jsonb_array_elements(p_batch -> 'helper_errors') e limit 20) x), '[]'::jsonb);
  end if;

  v_status := case
    when v_rejected = 0 and jsonb_array_length(v_errors) = 0 then 'success'
    when v_inserted + v_dup > 0 then 'partial'
    else 'failed' end;

  update public.synchronization_logs set
      finished_at = now(), status = v_status, records_received = v_received, records_inserted = v_inserted,
      records_duplicate = v_dup, records_rejected = v_rejected, errors = v_errors
    where id = v_log;

  return jsonb_build_object('sync_log_id', v_log, 'status', v_status, 'received', v_received,
    'inserted', v_inserted, 'duplicates', v_dup, 'rejected', v_rejected, 'errors', v_errors);
end $$;

grant execute on function public.register_device(text, text) to authenticated;
grant execute on function public.rotate_device_token(uuid) to authenticated;
grant execute on function public.ingest_device_batch(text, jsonb) to anon, authenticated;

-- =====================================================================
-- Pulse AI — 08/12/2026: energia (kcal) e distância medidas pela pulseira.
--
-- A H59 entrega, junto com os passos de cada hora, a energia estimada pelo
-- algoritmo do fabricante (unidade bruta 0,01 kcal; conferida com o app
-- oficial: 672,9 → 672 kcal) e a distância em metros. O Pulse AI guarda
-- esses valores como vieram e os rotula como "calculados pela pulseira".
--
-- Também corrige o reenvio: o bloco da hora corrente chega incompleto; agora
-- é atualizado quando um envio posterior traz valores maiores.
--
-- Idempotente: pode ser executada mais de uma vez.
-- =====================================================================

alter table public.step_counts
  add column if not exists energy_kcal numeric(7,2) check (energy_kcal between 0 and 5000),
  add column if not exists distance_m  int          check (distance_m between 0 and 200000);

comment on column public.step_counts.energy_kcal is 'Energia do intervalo estimada pelo algoritmo do dispositivo (kcal). Não é medida clínica.';
comment on column public.step_counts.distance_m  is 'Distância do intervalo estimada pelo dispositivo (m).';

create or replace function public.ingest_device_batch(p_token text, p_batch jsonb)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_tok       public.device_ingest_tokens%rowtype;
  v_log       uuid;
  v_received  int := 0;
  v_inserted  int := 0;
  v_dup       int := 0;
  v_rejected  int := 0;
  v_errors    jsonb := '[]'::jsonb;
  v_rows      int;
  v_rec       jsonb;
  v_idx       int;
  v_kind      text;
  v_session   uuid;
  v_stage     jsonb;
  v_status    text;
begin
  if p_token is null or p_token !~ '^pulse_dev_[0-9a-f]{64}$' then
    raise exception 'invalid_token' using errcode = '28000';
  end if;
  select * into v_tok from public.device_ingest_tokens
    where token_hash = extensions.digest(p_token, 'sha256') and revoked_at is null;
  if not found then raise exception 'invalid_token' using errcode = '28000'; end if;

  if jsonb_typeof(p_batch) <> 'object' then raise exception 'invalid_batch' using errcode = '22023'; end if;
  if pg_column_size(p_batch) > 2000000 then raise exception 'batch_too_large' using errcode = '54000'; end if;

  update public.device_ingest_tokens set last_used_at = now() where id = v_tok.id;
  update public.devices set
      last_seen_at = now(),
      status = case when status = 'retired' then status else 'active' end,
      model = coalesce(left(p_batch #>> '{device,model}', 80), model),
      hardware_version = coalesce(left(p_batch #>> '{device,hardware_version}', 80), hardware_version),
      firmware_version = coalesce(left(p_batch #>> '{device,firmware_version}', 80), firmware_version),
      capabilities = case when jsonb_typeof(p_batch #> '{device,capabilities}') = 'object'
                          then p_batch #> '{device,capabilities}' else capabilities end
    where id = v_tok.device_id;

  insert into public.synchronization_logs (user_id, device_id, helper_version, parser_version)
    values (v_tok.user_id, v_tok.device_id, left(p_batch ->> 'helper_version', 40), left(p_batch ->> 'parser_version', 40))
    returning id into v_log;

  foreach v_kind in array array['heart_rate', 'hrv', 'oxygen', 'steps', 'sleep_sessions', 'raw_records'] loop
    if p_batch ? v_kind and jsonb_typeof(p_batch -> v_kind) <> 'array' then
      v_rejected := v_rejected + 1;
      v_errors := v_errors || jsonb_build_object('kind', v_kind, 'error', 'not_an_array');
      continue;
    end if;
    v_idx := -1;
    for v_rec in select * from jsonb_array_elements(coalesce(p_batch -> v_kind, '[]'::jsonb)) loop
      v_idx := v_idx + 1;
      v_received := v_received + 1;
      if v_received > 20000 then raise exception 'batch_too_large' using errcode = '54000'; end if;
      begin
        if (v_rec ->> 'source') is not null and (v_rec ->> 'source') not in ('device_history', 'device_realtime') then
          raise exception 'source_not_allowed';
        end if;
        if v_kind = 'heart_rate' then
          insert into public.heart_rate_measurements (user_id, device_id, measured_at, value, source, collection_method, quality, sync_log_id)
          values (v_tok.user_id, v_tok.device_id, (v_rec ->> 'measured_at')::timestamptz, (v_rec ->> 'value')::numeric,
                  coalesce(v_rec ->> 'source', 'device_history'), v_rec ->> 'collection_method', v_rec ->> 'quality', v_log)
          on conflict do nothing;
          get diagnostics v_rows = row_count;
        elsif v_kind = 'hrv' then
          insert into public.hrv_measurements (user_id, device_id, measured_at, metric, value, source, collection_method, quality, sync_log_id)
          values (v_tok.user_id, v_tok.device_id, (v_rec ->> 'measured_at')::timestamptz, v_rec ->> 'metric', (v_rec ->> 'value')::numeric,
                  coalesce(v_rec ->> 'source', 'device_history'), v_rec ->> 'collection_method', v_rec ->> 'quality', v_log)
          on conflict do nothing;
          get diagnostics v_rows = row_count;
        elsif v_kind = 'oxygen' then
          insert into public.oxygen_measurements (user_id, device_id, measured_at, value, value_min, value_max, aggregation, source, collection_method, quality, sync_log_id)
          values (v_tok.user_id, v_tok.device_id, (v_rec ->> 'measured_at')::timestamptz, (v_rec ->> 'value')::numeric,
                  (v_rec ->> 'value_min')::numeric, (v_rec ->> 'value_max')::numeric, coalesce(v_rec ->> 'aggregation', 'point'),
                  coalesce(v_rec ->> 'source', 'device_history'), v_rec ->> 'collection_method', v_rec ->> 'quality', v_log)
          on conflict do nothing;
          get diagnostics v_rows = row_count;
        elsif v_kind = 'steps' then
          -- O bloco da hora corrente chega incompleto e cresce até a hora terminar: o
          -- reenvio só ATUALIZA quando traz mais passos/energia (nunca diminui nem duplica).
          insert into public.step_counts (user_id, device_id, start_at, interval_minutes, steps, energy_kcal, distance_m,
                                          source, collection_method, sync_log_id)
          values (v_tok.user_id, v_tok.device_id, (v_rec ->> 'start_at')::timestamptz, (v_rec ->> 'interval_minutes')::smallint,
                  (v_rec ->> 'steps')::int, (v_rec ->> 'energy_kcal')::numeric, (v_rec ->> 'distance_m')::int,
                  coalesce(v_rec ->> 'source', 'device_history'), v_rec ->> 'collection_method', v_log)
          on conflict (user_id, device_id, start_at, source) do update set
              steps       = greatest(public.step_counts.steps, excluded.steps),
              energy_kcal = greatest(public.step_counts.energy_kcal, excluded.energy_kcal),
              distance_m  = greatest(public.step_counts.distance_m, excluded.distance_m),
              sync_log_id = excluded.sync_log_id
            where excluded.steps > public.step_counts.steps
               or excluded.energy_kcal is distinct from public.step_counts.energy_kcal and excluded.energy_kcal > coalesce(public.step_counts.energy_kcal, -1)
               or excluded.distance_m > coalesce(public.step_counts.distance_m, -1);
          get diagnostics v_rows = row_count;
        elsif v_kind = 'sleep_sessions' then
          insert into public.sleep_sessions (user_id, device_id, start_at, end_at, stages_available, source, collection_method, quality, sync_log_id)
          values (v_tok.user_id, v_tok.device_id, (v_rec ->> 'start_at')::timestamptz, (v_rec ->> 'end_at')::timestamptz,
                  jsonb_array_length(coalesce(v_rec -> 'stages', '[]'::jsonb)) > 0,
                  coalesce(v_rec ->> 'source', 'device_history'), v_rec ->> 'collection_method', v_rec ->> 'quality', v_log)
          on conflict do nothing
          returning id into v_session;
          v_rows := case when v_session is null then 0 else 1 end;
          if v_session is not null then
            for v_stage in select * from jsonb_array_elements(coalesce(v_rec -> 'stages', '[]'::jsonb)) loop
              if (v_stage ->> 'start_at')::timestamptz < (v_rec ->> 'start_at')::timestamptz
                 or (v_stage ->> 'end_at')::timestamptz > (v_rec ->> 'end_at')::timestamptz then
                raise exception 'stage_outside_session';
              end if;
              insert into public.sleep_stages (session_id, user_id, stage, start_at, end_at)
              values (v_session, v_tok.user_id, v_stage ->> 'stage', (v_stage ->> 'start_at')::timestamptz, (v_stage ->> 'end_at')::timestamptz);
            end loop;
          end if;
          v_session := null;
        elsif v_kind = 'raw_records' then
          insert into public.device_raw_records (user_id, device_id, sync_log_id, channel, command, payload_hex, parser_version, context)
          values (v_tok.user_id, v_tok.device_id, v_log, v_rec ->> 'channel', v_rec ->> 'command', lower(v_rec ->> 'payload_hex'),
                  left(p_batch ->> 'parser_version', 40), coalesce(v_rec -> 'context', '{}'::jsonb))
          on conflict do nothing;
          get diagnostics v_rows = row_count;
        else
          v_rows := 0;
        end if;
        if v_rows > 0 then v_inserted := v_inserted + 1; else v_dup := v_dup + 1; end if;
      exception when others then
        v_rejected := v_rejected + 1;
        if jsonb_array_length(v_errors) < 50 then
          v_errors := v_errors || jsonb_build_object('kind', v_kind, 'index', v_idx, 'error', left(sqlerrm, 200));
        end if;
      end;
    end loop;
  end loop;

  -- Erros reportados pelo próprio serviço auxiliar (desconexões, timeouts)
  if jsonb_typeof(p_batch -> 'helper_errors') = 'array' then
    v_errors := v_errors || coalesce((
      select jsonb_agg(jsonb_build_object('kind', 'helper', 'error', left(e #>> '{}', 200)))
      from (select e from jsonb_array_elements(p_batch -> 'helper_errors') e limit 20) x), '[]'::jsonb);
  end if;

  v_status := case
    when v_rejected = 0 and jsonb_array_length(v_errors) = 0 then 'success'
    when v_inserted + v_dup > 0 then 'partial'
    else 'failed' end;

  update public.synchronization_logs set
      finished_at = now(), status = v_status, records_received = v_received, records_inserted = v_inserted,
      records_duplicate = v_dup, records_rejected = v_rejected, errors = v_errors
    where id = v_log;

  return jsonb_build_object('sync_log_id', v_log, 'status', v_status, 'received', v_received,
    'inserted', v_inserted, 'duplicates', v_dup, 'rejected', v_rejected, 'errors', v_errors);
end $$;

grant execute on function public.ingest_device_batch(text, jsonb) to anon, authenticated;

-- =====================================================================
-- Pulse AI — 08/12/2026: sincronização direto do iPhone (Web Bluetooth).
--
-- O app, já logado, pode enviar o lote lido da pulseira SEM token de
-- dispositivo: ingest_my_device_batch confere que o dispositivo pertence ao
-- usuário da sessão (auth.uid()). A validação dos registros é a mesma do
-- helper: ambos chamam a função interna _ingest_batch, que não é exposta.
--
-- Idempotente: pode ser executada mais de uma vez.
-- =====================================================================

create or replace function public._ingest_batch(p_user uuid, p_device uuid, p_batch jsonb)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_log       uuid;
  v_received  int := 0;
  v_inserted  int := 0;
  v_dup       int := 0;
  v_rejected  int := 0;
  v_errors    jsonb := '[]'::jsonb;
  v_rows      int;
  v_rec       jsonb;
  v_idx       int;
  v_kind      text;
  v_session   uuid;
  v_stage     jsonb;
  v_status    text;
begin
  if jsonb_typeof(p_batch) <> 'object' then raise exception 'invalid_batch' using errcode = '22023'; end if;
  if pg_column_size(p_batch) > 2000000 then raise exception 'batch_too_large' using errcode = '54000'; end if;

  update public.devices set
      last_seen_at = now(),
      status = case when status = 'retired' then status else 'active' end,
      model = coalesce(left(p_batch #>> '{device,model}', 80), model),
      hardware_version = coalesce(left(p_batch #>> '{device,hardware_version}', 80), hardware_version),
      firmware_version = coalesce(left(p_batch #>> '{device,firmware_version}', 80), firmware_version),
      capabilities = case when jsonb_typeof(p_batch #> '{device,capabilities}') = 'object'
                          then p_batch #> '{device,capabilities}' else capabilities end
    where id = p_device;

  insert into public.synchronization_logs (user_id, device_id, helper_version, parser_version)
    values (p_user, p_device, left(p_batch ->> 'helper_version', 40), left(p_batch ->> 'parser_version', 40))
    returning id into v_log;

  foreach v_kind in array array['heart_rate', 'hrv', 'oxygen', 'steps', 'sleep_sessions', 'raw_records'] loop
    if p_batch ? v_kind and jsonb_typeof(p_batch -> v_kind) <> 'array' then
      v_rejected := v_rejected + 1;
      v_errors := v_errors || jsonb_build_object('kind', v_kind, 'error', 'not_an_array');
      continue;
    end if;
    v_idx := -1;
    for v_rec in select * from jsonb_array_elements(coalesce(p_batch -> v_kind, '[]'::jsonb)) loop
      v_idx := v_idx + 1;
      v_received := v_received + 1;
      if v_received > 20000 then raise exception 'batch_too_large' using errcode = '54000'; end if;
      begin
        if (v_rec ->> 'source') is not null and (v_rec ->> 'source') not in ('device_history', 'device_realtime') then
          raise exception 'source_not_allowed';
        end if;
        if v_kind = 'heart_rate' then
          insert into public.heart_rate_measurements (user_id, device_id, measured_at, value, source, collection_method, quality, sync_log_id)
          values (p_user, p_device, (v_rec ->> 'measured_at')::timestamptz, (v_rec ->> 'value')::numeric,
                  coalesce(v_rec ->> 'source', 'device_history'), v_rec ->> 'collection_method', v_rec ->> 'quality', v_log)
          on conflict do nothing;
          get diagnostics v_rows = row_count;
        elsif v_kind = 'hrv' then
          insert into public.hrv_measurements (user_id, device_id, measured_at, metric, value, source, collection_method, quality, sync_log_id)
          values (p_user, p_device, (v_rec ->> 'measured_at')::timestamptz, v_rec ->> 'metric', (v_rec ->> 'value')::numeric,
                  coalesce(v_rec ->> 'source', 'device_history'), v_rec ->> 'collection_method', v_rec ->> 'quality', v_log)
          on conflict do nothing;
          get diagnostics v_rows = row_count;
        elsif v_kind = 'oxygen' then
          insert into public.oxygen_measurements (user_id, device_id, measured_at, value, value_min, value_max, aggregation, source, collection_method, quality, sync_log_id)
          values (p_user, p_device, (v_rec ->> 'measured_at')::timestamptz, (v_rec ->> 'value')::numeric,
                  (v_rec ->> 'value_min')::numeric, (v_rec ->> 'value_max')::numeric, coalesce(v_rec ->> 'aggregation', 'point'),
                  coalesce(v_rec ->> 'source', 'device_history'), v_rec ->> 'collection_method', v_rec ->> 'quality', v_log)
          on conflict do nothing;
          get diagnostics v_rows = row_count;
        elsif v_kind = 'steps' then
          -- O bloco da hora corrente chega incompleto e cresce até a hora terminar: o
          -- reenvio só ATUALIZA quando traz mais passos/energia (nunca diminui nem duplica).
          insert into public.step_counts (user_id, device_id, start_at, interval_minutes, steps, energy_kcal, distance_m,
                                          source, collection_method, sync_log_id)
          values (p_user, p_device, (v_rec ->> 'start_at')::timestamptz, (v_rec ->> 'interval_minutes')::smallint,
                  (v_rec ->> 'steps')::int, (v_rec ->> 'energy_kcal')::numeric, (v_rec ->> 'distance_m')::int,
                  coalesce(v_rec ->> 'source', 'device_history'), v_rec ->> 'collection_method', v_log)
          on conflict (user_id, device_id, start_at, source) do update set
              steps       = greatest(public.step_counts.steps, excluded.steps),
              energy_kcal = greatest(public.step_counts.energy_kcal, excluded.energy_kcal),
              distance_m  = greatest(public.step_counts.distance_m, excluded.distance_m),
              sync_log_id = excluded.sync_log_id
            where excluded.steps > public.step_counts.steps
               or excluded.energy_kcal is distinct from public.step_counts.energy_kcal and excluded.energy_kcal > coalesce(public.step_counts.energy_kcal, -1)
               or excluded.distance_m > coalesce(public.step_counts.distance_m, -1);
          get diagnostics v_rows = row_count;
        elsif v_kind = 'sleep_sessions' then
          insert into public.sleep_sessions (user_id, device_id, start_at, end_at, stages_available, source, collection_method, quality, sync_log_id)
          values (p_user, p_device, (v_rec ->> 'start_at')::timestamptz, (v_rec ->> 'end_at')::timestamptz,
                  jsonb_array_length(coalesce(v_rec -> 'stages', '[]'::jsonb)) > 0,
                  coalesce(v_rec ->> 'source', 'device_history'), v_rec ->> 'collection_method', v_rec ->> 'quality', v_log)
          on conflict do nothing
          returning id into v_session;
          v_rows := case when v_session is null then 0 else 1 end;
          if v_session is not null then
            for v_stage in select * from jsonb_array_elements(coalesce(v_rec -> 'stages', '[]'::jsonb)) loop
              if (v_stage ->> 'start_at')::timestamptz < (v_rec ->> 'start_at')::timestamptz
                 or (v_stage ->> 'end_at')::timestamptz > (v_rec ->> 'end_at')::timestamptz then
                raise exception 'stage_outside_session';
              end if;
              insert into public.sleep_stages (session_id, user_id, stage, start_at, end_at)
              values (v_session, p_user, v_stage ->> 'stage', (v_stage ->> 'start_at')::timestamptz, (v_stage ->> 'end_at')::timestamptz);
            end loop;
          end if;
          v_session := null;
        elsif v_kind = 'raw_records' then
          insert into public.device_raw_records (user_id, device_id, sync_log_id, channel, command, payload_hex, parser_version, context)
          values (p_user, p_device, v_log, v_rec ->> 'channel', v_rec ->> 'command', lower(v_rec ->> 'payload_hex'),
                  left(p_batch ->> 'parser_version', 40), coalesce(v_rec -> 'context', '{}'::jsonb))
          on conflict do nothing;
          get diagnostics v_rows = row_count;
        else
          v_rows := 0;
        end if;
        if v_rows > 0 then v_inserted := v_inserted + 1; else v_dup := v_dup + 1; end if;
      exception when others then
        v_rejected := v_rejected + 1;
        if jsonb_array_length(v_errors) < 50 then
          v_errors := v_errors || jsonb_build_object('kind', v_kind, 'index', v_idx, 'error', left(sqlerrm, 200));
        end if;
      end;
    end loop;
  end loop;

  -- Erros reportados pelo próprio serviço auxiliar (desconexões, timeouts)
  if jsonb_typeof(p_batch -> 'helper_errors') = 'array' then
    v_errors := v_errors || coalesce((
      select jsonb_agg(jsonb_build_object('kind', 'helper', 'error', left(e #>> '{}', 200)))
      from (select e from jsonb_array_elements(p_batch -> 'helper_errors') e limit 20) x), '[]'::jsonb);
  end if;

  v_status := case
    when v_rejected = 0 and jsonb_array_length(v_errors) = 0 then 'success'
    when v_inserted + v_dup > 0 then 'partial'
    else 'failed' end;

  update public.synchronization_logs set
      finished_at = now(), status = v_status, records_received = v_received, records_inserted = v_inserted,
      records_duplicate = v_dup, records_rejected = v_rejected, errors = v_errors
    where id = v_log;

  return jsonb_build_object('sync_log_id', v_log, 'status', v_status, 'received', v_received,
    'inserted', v_inserted, 'duplicates', v_dup, 'rejected', v_rejected, 'errors', v_errors);
end $$;

revoke all on function public._ingest_batch(uuid, uuid, jsonb) from public, anon, authenticated;

-- Caminho do serviço auxiliar (notebook): token de dispositivo.
create or replace function public.ingest_device_batch(p_token text, p_batch jsonb)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_tok public.device_ingest_tokens%rowtype;
begin
  if p_token is null or p_token !~ '^pulse_dev_[0-9a-f]{64}$' then
    raise exception 'invalid_token' using errcode = '28000';
  end if;
  select * into v_tok from public.device_ingest_tokens
    where token_hash = extensions.digest(p_token, 'sha256') and revoked_at is null;
  if not found then raise exception 'invalid_token' using errcode = '28000'; end if;

  update public.device_ingest_tokens set last_used_at = now() where id = v_tok.id;
  return public._ingest_batch(v_tok.user_id, v_tok.device_id, p_batch);
end $$;

grant execute on function public.ingest_device_batch(text, jsonb) to anon, authenticated;

-- Caminho do app (iPhone/navegador com Web Bluetooth): sessão do usuário.
create or replace function public.ingest_my_device_batch(p_device_id uuid, p_batch jsonb)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := auth.uid();
begin
  if v_user is null then raise exception 'not_authenticated' using errcode = '28000'; end if;
  if not exists (select 1 from public.devices where id = p_device_id and user_id = v_user and status <> 'retired') then
    raise exception 'device_not_found' using errcode = '42501';
  end if;
  return public._ingest_batch(v_user, p_device_id, p_batch);
end $$;

revoke all on function public.ingest_my_device_batch(uuid, jsonb) from public, anon;
grant execute on function public.ingest_my_device_batch(uuid, jsonb) to authenticated;


-- =====================================================================
-- Pulse AI — 09/12/2026: dados do app Saúde do iPhone (via app Atalhos).
--
-- O QWatch Pro exporta passos e frequência cardíaca para o app Saúde.
-- Um atalho do iPhone lê essas amostras e envia em TEXTO simples, uma por
-- linha:  tipo;início;fim;valor   (datas ISO 8601; tipo "fc" ou "passos").
--
-- Autenticação: token de um dispositivo do tipo "apple_health" (cadastrado
-- no Perfil, mostrado uma única vez). Tudo é gravado com origem "import".
-- Reenviar as mesmas amostras não duplica (mesmas chaves únicas das tabelas).
-- Idempotente: pode ser executada mais de uma vez.
-- =====================================================================

create or replace function public.ingest_apple_health(p_token text, p_lines text)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_tok       public.device_ingest_tokens%rowtype;
  v_log       uuid;
  v_line      text;
  v_idx       int := 0;
  v_kind      text;
  v_start     timestamptz;
  v_end       timestamptz;
  v_value     numeric;
  v_rows      int;
  v_received  int := 0;
  v_inserted  int := 0;
  v_dup       int := 0;
  v_rejected  int := 0;
  v_errors    jsonb := '[]'::jsonb;
  v_status    text;
begin
  if p_token is null or p_token !~ '^pulse_dev_[0-9a-f]{64}$' then
    raise exception 'invalid_token' using errcode = '28000';
  end if;
  select * into v_tok from public.device_ingest_tokens
    where token_hash = extensions.digest(p_token, 'sha256') and revoked_at is null;
  if not found then raise exception 'invalid_token' using errcode = '28000'; end if;
  if not exists (select 1 from public.devices where id = v_tok.device_id and adapter = 'apple_health' and status <> 'retired') then
    raise exception 'token_is_not_apple_health' using errcode = '42501';
  end if;
  if p_lines is null or char_length(p_lines) > 2000000 then raise exception 'batch_too_large' using errcode = '54000'; end if;

  update public.device_ingest_tokens set last_used_at = now() where id = v_tok.id;
  update public.devices set last_seen_at = now(), status = 'active' where id = v_tok.device_id;
  insert into public.synchronization_logs (user_id, device_id, helper_version, parser_version)
    values (v_tok.user_id, v_tok.device_id, 'atalhos-1', 'apple-health-1')
    returning id into v_log;

  for v_line in select l from regexp_split_to_table(p_lines, E'\r?\n') as l loop
    v_line := btrim(v_line);
    continue when v_line = '';
    v_idx := v_idx + 1;
    v_received := v_received + 1;
    if v_received > 20000 then raise exception 'batch_too_large' using errcode = '54000'; end if;
    begin
      v_kind  := lower(btrim(split_part(v_line, ';', 1)));
      v_start := btrim(split_part(v_line, ';', 2))::timestamptz;
      v_end   := nullif(btrim(split_part(v_line, ';', 3)), '')::timestamptz;
      -- O iPhone em português pode escrever "72,0": vírgula decimal vira ponto.
      v_value := replace(regexp_replace(btrim(split_part(v_line, ';', 4)), '[^0-9,.\-]', '', 'g'), ',', '.')::numeric;
      if v_kind in ('fc', 'hr', 'heart_rate') then
        insert into public.heart_rate_measurements (user_id, device_id, measured_at, value, source, collection_method, sync_log_id)
        values (v_tok.user_id, v_tok.device_id, v_start, round(v_value, 1), 'import', 'ppg_periodic', v_log)
        on conflict do nothing;
        get diagnostics v_rows = row_count;
      elsif v_kind in ('passos', 'steps') then
        if v_end is null or v_end <= v_start then raise exception 'end_before_start'; end if;
        insert into public.step_counts (user_id, device_id, start_at, interval_minutes, steps, source, collection_method, sync_log_id)
        values (v_tok.user_id, v_tok.device_id, v_start,
                greatest(1, least(1440, round(extract(epoch from (v_end - v_start)) / 60)))::smallint,
                round(v_value)::int, 'import', 'accelerometer', v_log)
        on conflict (user_id, device_id, start_at, source) do update set
            steps = greatest(public.step_counts.steps, excluded.steps),
            interval_minutes = excluded.interval_minutes,
            sync_log_id = excluded.sync_log_id
          where excluded.steps > public.step_counts.steps;
        get diagnostics v_rows = row_count;
      else
        raise exception 'unknown_kind';
      end if;
      if v_rows > 0 then v_inserted := v_inserted + 1; else v_dup := v_dup + 1; end if;
    exception when others then
      v_rejected := v_rejected + 1;
      if jsonb_array_length(v_errors) < 50 then
        v_errors := v_errors || jsonb_build_object('line', v_idx, 'error', left(sqlerrm, 200));
      end if;
    end;
  end loop;

  v_status := case
    when v_rejected = 0 then 'success'
    when v_inserted + v_dup > 0 then 'partial'
    else 'failed' end;
  update public.synchronization_logs set
      finished_at = now(), status = v_status, records_received = v_received, records_inserted = v_inserted,
      records_duplicate = v_dup, records_rejected = v_rejected, errors = v_errors
    where id = v_log;

  return jsonb_build_object('status', v_status, 'received', v_received, 'inserted', v_inserted,
                            'duplicates', v_dup, 'rejected', v_rejected, 'errors', v_errors);
end $$;

revoke all on function public.ingest_apple_health(text, text) from public;
grant execute on function public.ingest_apple_health(text, text) to anon, authenticated;
