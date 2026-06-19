-- ============================================================
-- Fix: Recupera push notifications presas + limpeza de flood
-- 
-- Problemas corrigidos:
-- 1) Itens presos em 'processing' por timeout da Edge Function  
-- 2) Flood de escalação duplicada na outbox
-- 3) Função de auto-recovery para itens stuck
-- ============================================================

-- 1) Recuperar itens presos em 'processing' há mais de 5 minutos
-- (indica que a Edge Function falhou/expirou)
UPDATE push_notification_outbox
SET status = 'pending',
    updated_at = NOW()
WHERE status = 'processing'
  AND updated_at < NOW() - INTERVAL '5 minutes';

-- 2) Limpar flood de escalação duplicada
-- Remove entradas de escalação pendentes com event_type = 'notificacao_escalada'
-- que foram criadas em excesso (mantém apenas a mais recente por notificação original)
DELETE FROM push_notification_outbox
WHERE id IN (
    SELECT id FROM (
        SELECT id,
               ROW_NUMBER() OVER (
                   PARTITION BY payload->>'notificacao_original_id', payload->>'nivel'
                   ORDER BY created_at DESC
               ) as rn
        FROM push_notification_outbox
        WHERE event_type = 'notificacao_escalada'
          AND status IN ('pending', 'retry')
    ) ranked
    WHERE rn > 1
);

-- 3) Criar função de auto-recovery para itens stuck
-- Chamada pelo cron a cada execução
CREATE OR REPLACE FUNCTION public.recover_stuck_push_items()
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
    v_count INTEGER;
BEGIN
    -- Recuperar itens em 'processing' há mais de 5 minutos
    UPDATE push_notification_outbox
    SET status = CASE 
            WHEN attempts < max_attempts THEN 'retry'
            ELSE 'failed'
        END,
        last_error = 'Recuperado automaticamente: item preso em processing por timeout',
        next_retry_at = NOW(),
        updated_at = NOW()
    WHERE status = 'processing'
      AND updated_at < NOW() - INTERVAL '5 minutes';
    
    GET DIAGNOSTICS v_count = ROW_COUNT;
    RETURN v_count;
END;
$$;

-- 4) Atualizar claim_push_outbox_items para chamar recovery antes
CREATE OR REPLACE FUNCTION public.claim_push_outbox_items(p_limit INT DEFAULT 25)
RETURNS SETOF push_notification_outbox
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
BEGIN
    -- Auto-recovery de itens stuck
    PERFORM public.recover_stuck_push_items();
    
    RETURN QUERY
    WITH claimed AS (
        SELECT id
        FROM public.push_notification_outbox
        WHERE status IN ('pending', 'retry')
          AND scheduled_for <= NOW()
          AND next_retry_at <= NOW()
        ORDER BY 
            CASE prioridade 
                WHEN 'urgente' THEN 0 
                WHEN 'alta' THEN 1 
                WHEN 'normal' THEN 2 
                ELSE 3 
            END,
            scheduled_for ASC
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
