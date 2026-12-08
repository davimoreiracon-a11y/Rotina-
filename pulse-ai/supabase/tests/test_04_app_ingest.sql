-- Envio direto do app (Web Bluetooth): ingest_my_device_batch (migração 20261208000004).
insert into auth.users (id, email) values ('eeeeeeee-0000-0000-0000-000000000005', 'e@test.local'), ('ffffffff-0000-0000-0000-000000000006', 'f@test.local');
set role authenticated;
select set_config('request.jwt.claims', '{"sub":"eeeeeeee-0000-0000-0000-000000000005"}', false);
select device_id as dev_e from public.register_device('h59', 'H59 do iPhone') \gset
select public.ingest_my_device_batch(:'dev_e', '{"helper_version":"web-0.1.0","parser_version":"h59-0.2.0",
  "device":{"firmware_version":"H59_2.00.16_260429"},
  "heart_rate":[{"measured_at":"2026-12-08T12:00:00Z","value":61,"collection_method":"ppg_periodic"}],
  "steps":[{"start_at":"2026-12-08T12:00:00Z","interval_minutes":60,"steps":98,"energy_kcal":4.2,"collection_method":"accelerometer"}]}'::jsonb) as r \gset
select t.eq(((:'r'::jsonb ->> 'status') = 'success')::int, 1, 'app envia lote do próprio dispositivo');
select t.eq((select count(*) from public.heart_rate_measurements where source = 'device_history'), 1, 'medição gravada como histórico do dispositivo');
select t.eq((select count(*) from public.devices where id = :'dev_e' and status = 'active' and firmware_version like 'H59_2.00.16%'), 1, 'dispositivo ativo e identificado');
select t.eq((select count(*) from public.synchronization_logs where device_id = :'dev_e' and helper_version = 'web-0.1.0'), 1, 'log de sincronização do app');
select t.eq(((public.ingest_my_device_batch(:'dev_e', '{"heart_rate":[{"measured_at":"2026-12-08T12:00:00Z","value":61,"collection_method":"ppg_periodic"}]}'::jsonb)) ->> 'duplicates')::int, 1, 'reenvio pelo app não duplica');
select t.eq(((public.ingest_my_device_batch(:'dev_e', '{"heart_rate":[{"measured_at":"2026-12-08T12:05:00Z","value":61,"source":"manual","collection_method":"ppg_periodic"}]}'::jsonb)) ->> 'rejected')::int, 1, 'app não forja origem manual');
-- outro usuário não envia para o dispositivo de E
select set_config('request.jwt.claims', '{"sub":"ffffffff-0000-0000-0000-000000000006"}', false);
select t.expect_error(format($$select public.ingest_my_device_batch(%L, '{}'::jsonb)$$, :'dev_e'), 'device_not_found');
-- função interna não é exposta
select t.expect_error(format($$select public._ingest_batch(%L, %L, '{}'::jsonb)$$, 'ffffffff-0000-0000-0000-000000000006', :'dev_e'), 'permission denied');
reset role;
set role anon;
select t.expect_error(format($$select public.ingest_my_device_batch(%L, '{}'::jsonb)$$, :'dev_e'), 'permission denied');
reset role;
