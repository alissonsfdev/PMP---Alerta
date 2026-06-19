create extension if not exists pg_cron;
create extension if not exists pg_net;

select cron.unschedule(jobid)
from cron.job
where jobname = 'push_dispatcher_every_minute';

-- ⚠️  NÃO armazene secrets diretamente neste arquivo.
--     Antes de executar, crie os secrets no Vault do Supabase:
--
--     INSERT INTO vault.secrets (name, secret) VALUES
--       ('push_dispatcher_cron_secret', '<GERE_UM_UUID_ALEATORIO>'),
--       ('supabase_service_role_key',   '<COLE_SUA_SERVICE_ROLE_KEY>');
--
--     E configure no Edge Function:
--     npx supabase secrets set PUSH_DISPATCHER_CRON_SECRET=<MESMO_UUID> --project-ref yirhhgziksqnqhdobewc

select cron.schedule(
  'push_dispatcher_every_minute',
  '* * * * *',
  $$
  select
    net.http_post(
      url := 'https://yirhhgziksqnqhdobewc.supabase.co/functions/v1/push-dispatcher',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'push_dispatcher_cron_secret' limit 1),
        'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'supabase_service_role_key' limit 1)
      ),
      body := '{"runSchedulers":true,"limit":30}'::jsonb
    ) as request_id;
  $$
);
