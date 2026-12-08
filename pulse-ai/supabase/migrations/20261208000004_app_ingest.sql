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
