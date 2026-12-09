-- App Saúde do iPhone via Atalhos: ingest_apple_health (migração 20261209000005).
insert into auth.users (id, email) values ('12121212-0000-0000-0000-000000000007', 'g@test.local');
set role authenticated;
select set_config('request.jwt.claims', '{"sub":"12121212-0000-0000-0000-000000000007"}', false);
select device_id as dev_g, token as tok_g from public.register_device('apple_health', 'App Saúde (iPhone)') \gset
select token as tok_h59 from public.register_device('h59', 'H59') \gset
reset role;
set role anon;
-- linhas como o atalho envia: datas ISO com fuso, vírgula decimal, linha em branco e uma linha ruim
select public.ingest_apple_health(:'tok_g', E'fc;2026-12-08T10:00:00-03:00;2026-12-08T10:00:00-03:00;72,0\r\nfc;2026-12-08T10:05:00-03:00;2026-12-08T10:05:00-03:00;75\n\npassos;2026-12-08T10:00:00-03:00;2026-12-08T11:00:00-03:00;812\nxyz;2026-12-08T10:00:00-03:00;;1') as r \gset
reset role;
select t.eq(((:'r'::jsonb) ->> 'inserted')::int, 3, 'grava 2 FC e 1 bloco de passos');
select t.eq(((:'r'::jsonb) ->> 'rejected')::int, 1, 'tipo desconhecido é recusado');
select t.eq((select count(*) from public.heart_rate_measurements where device_id = :'dev_g' and source = 'import' and value = 72), 1, 'FC gravada como importada, vírgula decimal aceita');
select t.eq((select interval_minutes from public.step_counts where device_id = :'dev_g')::int, 60, 'intervalo de passos calculado pelas datas');
set role anon;
select public.ingest_apple_health(:'tok_g', E'fc;2026-12-08T10:00:00-03:00;2026-12-08T10:00:00-03:00;72\npassos;2026-12-08T10:00:00-03:00;2026-12-08T11:00:00-03:00;900') as r2 \gset
reset role;
select t.eq(((:'r2'::jsonb) ->> 'duplicates')::int, 1, 'reenvio de FC não duplica');
select t.eq((select steps from public.step_counts where device_id = :'dev_g'), 900, 'bloco de passos atualizado quando cresce');
select t.eq((select count(*) from public.step_counts where device_id = :'dev_g'), 1, 'sem bloco duplicado');
set role anon;
select t.expect_error(format($$select public.ingest_apple_health(%L, 'fc;2026-12-08T10:00:00Z;;70')$$, :'tok_h59'), 'token_is_not_apple_health');
select t.expect_error($$select public.ingest_apple_health('pulse_dev_' || repeat('0', 64), 'fc;2026-12-08T10:00:00Z;;70')$$, 'invalid_token');
reset role;
