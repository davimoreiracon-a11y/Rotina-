-- Ponta a ponta: lote gerado pelo H59Adapter (parsers reais, sem Bluetooth) aceito pela API.
insert into auth.users (id, email) values ('cccccccc-0000-0000-0000-000000000003', 'c@test.local');
set role authenticated;
select set_config('request.jwt.claims', '{"sub":"cccccccc-0000-0000-0000-000000000003"}', false);
select token as tok_c from public.register_device('h59', 'H59 fixture') \gset
reset role;
set role anon;
\set batch `cat "$PULSE_FIXTURE"`
select public.ingest_device_batch(:'tok_c', :'batch') as r \gset
\echo :r
select t.eq(((:'r'::jsonb ->> 'status') = 'success')::int, 1, 'lote do adaptador aceito sem rejeições');
reset role;
set role authenticated;
select set_config('request.jwt.claims', '{"sub":"cccccccc-0000-0000-0000-000000000003"}', false);
select t.eq((select count(*) from public.heart_rate_measurements), 9, 'FC do adaptador gravada');
-- 12, não 13: no bloco 1 o 1º byte não é medição (confirmado na pulseira real, parser h59-0.2.0)
select t.eq((select count(*) from public.hrv_measurements where metric = 'vendor_unspecified'), 12, 'HRV gravada como método do fabricante');
select t.eq((select count(*) from public.sleep_stages), 4, 'estágios do sono gravados');
select t.eq((select count(*) from public.sleep_sessions where end_at - start_at = interval '430 minutes'), 1, 'sono que cruza a meia-noite com duração correta');
reset role;

-- Persistência dos resultados processados (o que SupabaseRepository.saveAnalysis envia)
set role authenticated;
select set_config('request.jwt.claims', '{"sub":"cccccccc-0000-0000-0000-000000000003"}', false);
insert into public.recovery_assessments (user_id, assessed_for, status, missing, algorithm_version)
  values ('cccccccc-0000-0000-0000-000000000003', current_date, 'insufficient_data', '["Linha de base de HRV em construção (3/14 dias)."]', 'pulse-recovery-exp-1')
  on conflict (user_id, assessed_for, algorithm_version) do update set status = excluded.status, missing = excluded.missing;
insert into public.recovery_assessments (user_id, assessed_for, status, score, confidence, components, algorithm_version)
  values ('cccccccc-0000-0000-0000-000000000003', current_date, 'scored', 63, 'moderate', '[{"key":"hrv","z":0.4}]', 'pulse-recovery-exp-1')
  on conflict (user_id, assessed_for, algorithm_version) do update set status = excluded.status, score = excluded.score, missing = '[]';
select t.eq((select count(*) from public.recovery_assessments where score = 63), 1, 'recuperação: upsert idempotente por dia e versão');
insert into public.personal_baselines (user_id, metric, hrv_metric, window_from, window_to, n_days, required_days, status, center, spread, unit, algorithm_version)
  values ('cccccccc-0000-0000-0000-000000000003', 'hrv', 'vendor_unspecified', current_date - 28, current_date - 1, 3, 14, 'building', null, null, 'ms', 'pulse-baseline-1'),
         ('cccccccc-0000-0000-0000-000000000003', 'resting_hr', null, current_date - 28, current_date - 1, 20, 14, 'established', 55, 2, 'bpm', 'pulse-baseline-1');
select t.eq((select count(*) from public.personal_baselines), 2, 'linhas de base gravadas (em construção sem valor)');
select t.expect_error($$insert into public.personal_baselines (metric, window_from, window_to, n_days, required_days, status, center, unit, algorithm_version)
  values ('hrv', current_date, current_date, 1, 14, 'building', 50, 'ms', 'x')$$, 'violates check constraint');
reset role;
