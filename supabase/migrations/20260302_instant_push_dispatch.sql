-- ============================================================
-- Disparo instantâneo de push via pg_net
-- Ao inserir na outbox, chama a Edge Function imediatamente
-- via net.http_post (pg_net). O cron continua como fallback.
-- ============================================================

-- 1) Função que dispara a Edge Function via pg_net
CREATE OR REPLACE FUNCTION public.tg_instant_push_dispatch()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
BEGIN
    -- Dispara HTTP POST assíncrono para a Edge Function (não bloqueia o INSERT)
    PERFORM net.http_post(
        url    := 'https://yirhhgziksqnqhdobewc.supabase.co/functions/v1/push-dispatcher',
        headers := jsonb_build_object(
            'Content-Type', 'application/json',
            'Authorization', 'Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InlpcmhoZ3ppa3NxbnFoZG9iZXdjIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImlhdCI6MTc3MjExNjAzMSwiZXhwIjoyMDg3NjkyMDMxfQ.9cROwUjy5B0JxkwpwSL-pQCS-blJaMRvdi0uNwDDYoU'
        ),
        body   := jsonb_build_object('limit', 10)
    );
    RETURN NEW;
END;
$$;

-- 2) Trigger na outbox: dispara após INSERT
DROP TRIGGER IF EXISTS trg_instant_push_dispatch ON public.push_notification_outbox;

CREATE TRIGGER trg_instant_push_dispatch
    AFTER INSERT ON public.push_notification_outbox
    FOR EACH ROW
    EXECUTE FUNCTION public.tg_instant_push_dispatch();

-- 3) Atualizar cron para cada 30 segundos (pg_cron suporta interval)
SELECT cron.unschedule(jobid) FROM cron.job WHERE jobname = 'push_dispatcher_every_minute';

SELECT cron.schedule(
    'push_dispatcher_every_30s',
    '30 seconds',
    $$
    SELECT net.http_post(
        url := 'https://yirhhgziksqnqhdobewc.supabase.co/functions/v1/push-dispatcher',
        headers := jsonb_build_object(
            'Content-Type', 'application/json',
            'x-cron-secret', 'MPM-CRON-20260302',
            'Authorization', 'Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InlpcmhoZ3ppa3NxbnFoZG9iZXdjIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImlhdCI6MTc3MjExNjAzMSwiZXhwIjoyMDg3NjkyMDMxfQ.9cROwUjy5B0JxkwpwSL-pQCS-blJaMRvdi0uNwDDYoU'
        ),
        body := '{"runSchedulers":true,"limit":30}'::jsonb
    ) AS request_id;
    $$
);
