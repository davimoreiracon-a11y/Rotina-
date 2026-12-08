-- Testes de autenticação simulada, gravação, leitura, ingestão e isolamento entre usuários.
-- Executado por run_local.sh. Qualquer falha interrompe a execução (ON_ERROR_STOP).

create schema t;
grant usage on schema t to anon, authenticated;
-- Executa SQL e exige que falhe com mensagem contendo `pattern`.
create function t.expect_error(sql text, pattern text) returns void language plpgsql as $$
begin
  execute sql;
  raise exception 'ESPERAVA ERRO (%) e não houve: %', pattern, sql;
exception when others then
  if sqlerrm like 'ESPERAVA ERRO%' or sqlerrm not ilike '%' || pattern || '%' then
    raise exception 'erro inesperado em [%]: % (esperado: %)', sql, sqlerrm, pattern;
  end if;
end $$;
create function t.eq(actual bigint, expected bigint, what text) returns void language plpgsql as $$
begin
  if actual is distinct from expected then raise exception 'FALHOU %: obtido %, esperado %', what, actual, expected; end if;
  raise notice 'ok: %', what;
end $$;
grant execute on all functions in schema t to anon, authenticated;
set client_min_messages = notice;

-- Usuários (o Supabase Auth cria linhas em auth.users; o gatilho cria o perfil)
insert into auth.users (id, email) values
  ('aaaaaaaa-0000-0000-0000-000000000001', 'a@test.local'),
  ('bbbbbbbb-0000-0000-0000-000000000002', 'b@test.local');
select t.eq((select count(*) from public.profiles), 2, 'gatilho cria perfis');

-- ===================== Usuário A =====================
set role authenticated;
select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-0000-0000-0000-000000000001","role":"authenticated"}', false);

select t.eq((select count(*) from public.profiles), 1, 'A vê só o próprio perfil');
update public.profiles set display_name = 'A', birth_year = 1990, timezone = 'America/Sao_Paulo';
select t.eq((select count(*) from public.profiles where display_name = 'A'), 1, 'A atualiza o próprio perfil');
select t.expect_error($$update public.profiles set id = gen_random_uuid()$$, 'permission denied');

select device_id as dev_a, token as tok_a from public.register_device('h59', 'Minha H59') \gset
select t.eq((select count(*) from public.devices), 1, 'A cadastra dispositivo');
select t.expect_error($$select token_hash from public.device_ingest_tokens$$, 'permission denied');
select t.eq((select count(*) from public.device_ingest_tokens where token_prefix like 'pulse_dev_%'), 1, 'A lê metadados do token (sem hash)');

-- Gravação manual permitida
insert into public.activities (activity_type, start_at, end_at, perceived_exertion, source)
  values ('boxing', now() - interval '2 hours', now() - interval '1 hour', 8, 'manual');
insert into public.heart_rate_measurements (measured_at, value, source, collection_method)
  values (now() - interval '3 hours', 62, 'manual', 'user_entry');
select t.eq((select count(*) from public.activities), 1, 'A grava atividade manual');
-- Sono manual (tela "Registrar sono"): permitido, sem estágios; forjar origem de dispositivo é recusado
insert into public.sleep_sessions (start_at, end_at, stages_available, source, collection_method)
  values (now() - interval '9 hours', now() - interval '1 hour', false, 'manual', 'user_entry');
select t.eq((select count(*) from public.sleep_sessions where source = 'manual'), 1, 'A grava sono manual');
select t.expect_error($$insert into public.sleep_sessions (start_at, end_at, source, collection_method)
  values (now() - interval '20 hours', now() - interval '12 hours', 'device_history', 'device_algorithm')$$, 'row-level security');
select t.expect_error($$insert into public.sleep_sessions (start_at, end_at, source, collection_method)
  values (now() - interval '2 hours', now() - interval '3 hours', 'manual', 'user_entry')$$, 'violates check constraint');
delete from public.sleep_sessions where source = 'manual';
select t.eq((select count(*) from public.sleep_sessions where source = 'manual'), 0, 'A exclui o próprio sono manual');

-- Cliente NÃO pode forjar origem de dispositivo
select t.expect_error($$insert into public.heart_rate_measurements (measured_at, value, source, collection_method)
  values (now(), 60, 'device_history', 'ppg_periodic')$$, 'row-level security');
select t.expect_error($$insert into public.activities (activity_type, start_at, end_at, source)
  values ('running', now() - interval '1 hour', now(), 'device_history')$$, 'row-level security');
-- Medições originais são imutáveis para o cliente
select t.expect_error($$update public.heart_rate_measurements set value = 70$$, 'permission denied');
-- Demonstração nunca vai ao banco
select t.expect_error($$insert into public.heart_rate_measurements (measured_at, value, source, collection_method)
  values (now(), 60, 'demo', 'user_entry')$$, 'violates check constraint');
-- Validação de faixa e unidade
select t.expect_error($$insert into public.heart_rate_measurements (measured_at, value, source, collection_method)
  values (now(), 400, 'manual', 'user_entry')$$, 'violates check constraint');
select t.expect_error($$insert into public.heart_rate_measurements (measured_at, value, unit, source, collection_method)
  values (now(), 60, 'bps', 'manual', 'user_entry')$$, 'violates check constraint');
select t.expect_error($$insert into public.recovery_assessments (assessed_for, status, algorithm_version)
  values (current_date, 'scored', 'x')$$, 'violates check constraint');

-- ===================== Serviço auxiliar (anon + token) =====================
reset role;
set role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', false);
select t.expect_error($$select * from public.heart_rate_measurements$$, 'permission denied');
select t.expect_error($$select public.ingest_device_batch('pulse_dev_' || repeat('0', 64), '{}')$$, 'invalid_token');
select t.expect_error($$select public.ingest_device_batch('qualquer', '{}')$$, 'invalid_token');

\set batch '{"helper_version":"0.1.0","parser_version":"h59-0.1.0","device":{"model":"H59","firmware_version":"H59_2.00.14_test"},"heart_rate":[{"measured_at":"2026-12-01T03:00:00Z","value":54,"collection_method":"ppg_periodic"},{"measured_at":"2026-12-01T03:05:00Z","value":55,"collection_method":"ppg_periodic"},{"measured_at":"2026-12-01T03:10:00Z","value":400,"collection_method":"ppg_periodic"},{"measured_at":"2026-12-01T03:15:00Z","value":56,"collection_method":"ppg_periodic","source":"manual"}],"hrv":[{"measured_at":"2026-12-01T03:00:00Z","metric":"vendor_unspecified","value":44,"collection_method":"device_algorithm"},{"measured_at":"2026-12-01T03:30:00Z","metric":"xyz","value":44,"collection_method":"device_algorithm"}],"oxygen":[{"measured_at":"2026-12-01T03:00:00Z","value":98,"value_min":96,"value_max":98,"aggregation":"hourly_range","collection_method":"device_algorithm"}],"steps":[{"start_at":"2026-12-01T12:00:00Z","interval_minutes":15,"steps":812,"collection_method":"accelerometer"}],"sleep_sessions":[{"start_at":"2026-12-01T02:41:00Z","end_at":"2026-12-01T03:41:00Z","collection_method":"device_algorithm","stages":[{"stage":"light","start_at":"2026-12-01T02:41:00Z","end_at":"2026-12-01T03:11:00Z"},{"stage":"deep","start_at":"2026-12-01T03:11:00Z","end_at":"2026-12-01T03:41:00Z"}]}],"raw_records":[{"channel":"uart","command":"21","payload_hex":"1500180500000000000000000000002d","context":{"day_offset":0}}],"helper_errors":["timeout aguardando cmd 55"]}'

select public.ingest_device_batch(:'tok_a', :'batch') as r1 \gset
\echo :r1
select t.eq((:'r1'::jsonb ->> 'received')::int, 10, 'ingestão: recebidos');
select t.eq((:'r1'::jsonb ->> 'inserted')::int, 7, 'ingestão: inseridos');
select t.eq((:'r1'::jsonb ->> 'rejected')::int, 3, 'ingestão: rejeitados (FC 400, origem manual, métrica HRV inválida)');
select t.eq(((:'r1'::jsonb ->> 'status') = 'partial')::int, 1, 'ingestão: status parcial com erros');

select public.ingest_device_batch(:'tok_a', :'batch') as r2 \gset
select t.eq((:'r2'::jsonb ->> 'inserted')::int, 0, 'reenvio idempotente: nada novo');
select t.eq((:'r2'::jsonb ->> 'duplicates')::int, 7, 'reenvio idempotente: duplicados detectados');

-- ===================== Leitura e isolamento =====================
reset role;
set role authenticated;
select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-0000-0000-0000-000000000001","role":"authenticated"}', false);
select t.eq((select count(*) from public.heart_rate_measurements), 3, 'A lê suas FC (1 manual + 2 dispositivo)');
select t.eq((select count(*) from public.heart_rate_measurements where source = 'device_history' and device_id = :'dev_a'), 2, 'origem e dispositivo preservados');
select t.eq((select count(*) from public.sleep_stages), 2, 'A lê estágios do sono');
select t.eq((select count(*) from public.hrv_measurements where metric = 'vendor_unspecified'), 1, 'HRV guarda o método');
select t.eq((select count(*) from public.synchronization_logs), 2, 'A lê seus logs de sincronização');
select t.eq((select count(*) from public.device_raw_records), 1, 'registro bruto gravado uma única vez');
select t.eq((select count(*) from public.devices where firmware_version = 'H59_2.00.14_test' and status = 'active'), 1, 'metadados do dispositivo atualizados');

-- ===================== Usuário B =====================
reset role;
set role authenticated;
select set_config('request.jwt.claims', '{"sub":"bbbbbbbb-0000-0000-0000-000000000002","role":"authenticated"}', false);
select t.eq((select count(*) from public.heart_rate_measurements), 0, 'B não vê FC de A');
select t.eq((select count(*) from public.activities), 0, 'B não vê atividades de A');
select t.eq((select count(*) from public.sleep_sessions) + (select count(*) from public.sleep_stages), 0, 'B não vê sono de A');
select t.eq((select count(*) from public.devices) + (select count(*) from public.synchronization_logs) + (select count(*) from public.device_raw_records), 0, 'B não vê dispositivos/logs/brutos de A');
select t.eq((select count(*) from public.profiles), 1, 'B vê só o próprio perfil');

-- B tenta gravar em nome de A
select t.expect_error($$insert into public.activities (user_id, activity_type, start_at, end_at, source)
  values ('aaaaaaaa-0000-0000-0000-000000000001', 'running', now() - interval '1 hour', now(), 'manual')$$, 'row-level security');
-- B tenta usar o dispositivo de A
select t.expect_error(format($$insert into public.heart_rate_measurements (device_id, measured_at, value, source, collection_method)
  values (%L, now(), 60, 'manual', 'user_entry')$$, :'dev_a'), 'violates');
-- B tenta rotacionar token de A
select t.expect_error(format($$select public.rotate_device_token(%L)$$, :'dev_a'), 'device_not_found');

with d as (delete from public.heart_rate_measurements returning 1) select t.eq((select count(*) from d), 0, 'B não apaga dados de A');
with u as (update public.profiles set display_name = 'hack' where id = 'aaaaaaaa-0000-0000-0000-000000000001' returning 1)
  select t.eq((select count(*) from u), 0, 'B não altera perfil de A');

-- ===================== Revogação =====================
reset role;
set role authenticated;
select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-0000-0000-0000-000000000001","role":"authenticated"}', false);
select public.rotate_device_token(:'dev_a') as tok_a2 \gset
reset role;
set role anon;
select t.expect_error(format($$select public.ingest_device_batch(%L, '{}')$$, :'tok_a'), 'invalid_token');
select t.eq((public.ingest_device_batch(:'tok_a2', '{"heart_rate":[]}') ->> 'status' = 'success')::int, 1, 'token novo funciona; antigo revogado');

-- Exclusão de conta remove tudo em cascata
reset role;
delete from auth.users where id = 'aaaaaaaa-0000-0000-0000-000000000001';
select t.eq((select count(*) from public.heart_rate_measurements) + (select count(*) from public.devices) + (select count(*) from public.synchronization_logs), 0, 'exclusão de conta apaga dados em cascata');
