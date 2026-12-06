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
