-- ============================================================
-- Fix: Evita duplicação de push por race condition
-- Cria RPC atômico com FOR UPDATE SKIP LOCKED para "claim"
-- de itens da outbox. Mesmo com múltiplas chamadas simultâneas,
-- cada item é processado por apenas uma instância.
-- ============================================================

CREATE OR REPLACE FUNCTION public.claim_push_outbox_items(p_limit INT DEFAULT 25)
RETURNS SETOF push_notification_outbox
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
BEGIN
    RETURN QUERY
    WITH claimed AS (
        SELECT id
        FROM public.push_notification_outbox
        WHERE status IN ('pending', 'retry')
          AND scheduled_for <= NOW()
          AND next_retry_at <= NOW()
        ORDER BY scheduled_for ASC
        LIMIT p_limit
        FOR UPDATE SKIP LOCKED
    )
    UPDATE public.push_notification_outbox o
    SET status = 'processing', updated_at = NOW()
    FROM claimed c
    WHERE o.id = c.id
    RETURNING o.*;
END;
$$;
