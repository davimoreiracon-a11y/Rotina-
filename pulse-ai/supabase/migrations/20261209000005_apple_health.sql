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
