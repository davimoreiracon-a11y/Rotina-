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
