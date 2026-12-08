-- Energia/distância da pulseira e atualização do bloco da hora corrente (migração 20261208000003).
insert into auth.users (id, email) values ('dddddddd-0000-0000-0000-000000000004', 'd@test.local');
set role authenticated;
select set_config('request.jwt.claims', '{"sub":"dddddddd-0000-0000-0000-000000000004"}', false);
select token as tok_d from public.register_device('h59', 'H59 energia') \gset
reset role;
set role anon;
select public.ingest_device_batch(:'tok_d', '{"steps":[
  {"start_at":"2026-12-07T12:00:00Z","interval_minutes":60,"steps":143,"energy_kcal":6.23,"distance_m":99,"collection_method":"accelerometer"},
  {"start_at":"2026-12-07T13:00:00Z","interval_minutes":60,"steps":100,"energy_kcal":4.10,"distance_m":70,"collection_method":"accelerometer"}]}'::jsonb) as r1 \gset
select t.eq(((:'r1'::jsonb ->> 'inserted'))::int, 2, 'passos com energia inseridos');
-- reenvio: hora fechada igual (duplicado), hora corrente cresceu (atualiza), valor menor (ignora)
select public.ingest_device_batch(:'tok_d', '{"steps":[
  {"start_at":"2026-12-07T12:00:00Z","interval_minutes":60,"steps":143,"energy_kcal":6.23,"distance_m":99,"collection_method":"accelerometer"},
  {"start_at":"2026-12-07T13:00:00Z","interval_minutes":60,"steps":462,"energy_kcal":19.55,"distance_m":320,"collection_method":"accelerometer"}]}'::jsonb) as r2 \gset
select t.eq(((:'r2'::jsonb ->> 'duplicates'))::int, 1, 'hora fechada reenviada conta como duplicada');
select t.eq(((:'r2'::jsonb ->> 'inserted'))::int, 1, 'hora corrente que cresceu é atualizada');
select public.ingest_device_batch(:'tok_d', '{"steps":[
  {"start_at":"2026-12-07T13:00:00Z","interval_minutes":60,"steps":300,"energy_kcal":10,"distance_m":200,"collection_method":"accelerometer"}]}'::jsonb) as r3 \gset
select t.eq(((:'r3'::jsonb ->> 'duplicates'))::int, 1, 'valor menor não sobrescreve');
select public.ingest_device_batch(:'tok_d', '{"steps":[
  {"start_at":"2026-12-07T14:00:00Z","interval_minutes":60,"steps":10,"energy_kcal":99999,"collection_method":"accelerometer"}]}'::jsonb) as r4 \gset
select t.eq(((:'r4'::jsonb ->> 'rejected'))::int, 1, 'energia absurda rejeitada');
-- lote antigo (sem energia) continua aceito
select public.ingest_device_batch(:'tok_d', '{"steps":[
  {"start_at":"2026-12-07T15:00:00Z","interval_minutes":60,"steps":864,"collection_method":"accelerometer"}]}'::jsonb) as r5 \gset
select t.eq(((:'r5'::jsonb ->> 'inserted'))::int, 1, 'lote sem energia (helper antigo) aceito');
reset role;
set role authenticated;
select set_config('request.jwt.claims', '{"sub":"dddddddd-0000-0000-0000-000000000004"}', false);
select t.eq((select steps from public.step_counts where start_at = '2026-12-07T13:00:00Z'), 462, 'hora corrente com o maior valor');
select t.eq((select (energy_kcal * 100)::int from public.step_counts where start_at = '2026-12-07T13:00:00Z'), 1955, 'energia da hora atualizada');
select t.eq((select count(*) from public.step_counts where energy_kcal is null), 1, 'energia ausente fica nula, não zero');
-- isolamento: outro usuário não vê
select set_config('request.jwt.claims', '{"sub":"cccccccc-0000-0000-0000-000000000003"}', false);
select t.eq((select count(*) from public.step_counts where energy_kcal is not null), 0, 'energia de outro usuário invisível');
reset role;
