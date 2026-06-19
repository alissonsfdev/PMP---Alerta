-- ============================================================
-- Correção de notificações de visitas agendadas
-- Data: 2026-03-08
-- 
-- Problemas corrigidos:
-- 1. Notificação deve ir apenas para assistida selecionada e operador designado
-- 2. Hora exibida incorretamente para operador devido a timezone
-- ============================================================

CREATE OR REPLACE FUNCTION public.tg_queue_visit_notifications()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
    v_nome TEXT;
    v_usuario_id UUID;
    v_admin_usuario_id UUID;
    v_key TEXT;
    v_hora_display TEXT;
BEGIN
    -- Busca informações da assistida
    SELECT nome_completo, usuario_id INTO v_nome, v_usuario_id
    FROM public.assistidas
    WHERE id = NEW.assistida_id;

    -- Busca o usuario_id do operador designado (se houver)
    IF NEW.admin_id IS NOT NULL THEN
        SELECT id INTO v_admin_usuario_id
        FROM public.usuarios
        WHERE id = NEW.admin_id;
    END IF;

    IF TG_OP = 'INSERT' THEN
        -- Determina a hora a ser exibida (usa hora_programada se disponível, senão extrai de data_programada)
        IF NEW.hora_programada IS NOT NULL THEN
            v_hora_display := to_char(NEW.hora_programada, 'HH24:MI');
        ELSE
            v_hora_display := to_char(COALESCE(NEW.hora_programada, '08:00:00'::time), 'HH24:MI');
        END IF;

        -- Notificação para a ASSISTIDA (se ela tem conta de usuário)
        IF v_usuario_id IS NOT NULL THEN
            v_key := 'visita:new:assistida:' || NEW.id::TEXT;
            
            PERFORM public.queue_push_notification(
                'visita_agendada',
                'Visita agendada',
                'Você tem uma visita agendada para ' || to_char(NEW.data_programada::date, 'DD/MM/YYYY') || ' às ' || v_hora_display || '.',
                NEW.cidade_id,
                NEW.assistida_id,
                NULL,
                ARRAY[v_usuario_id],
                '/minhas-visitas',
                jsonb_build_object('visita_id', NEW.id, 'assistida_id', NEW.assistida_id, 'assistida_nome', COALESCE(v_nome, 'assistida')),
                'normal',
                NOW(),
                v_key
            );
        END IF;

        -- Notificação para o OPERADOR DESIGNADO (se houver)
        IF v_admin_usuario_id IS NOT NULL THEN
            v_key := 'visita:new:operador:' || NEW.id::TEXT;
            
            PERFORM public.queue_push_notification(
                'visita_agendada',
                'Visita agendada',
                'Visita agendada para ' || COALESCE(v_nome, 'assistida') || ' em ' || to_char(NEW.data_programada::date, 'DD/MM/YYYY') || ' às ' || v_hora_display || '.',
                NEW.cidade_id,
                NEW.assistida_id,
                NULL,
                ARRAY[v_admin_usuario_id],
                '/visitas',
                jsonb_build_object('visita_id', NEW.id, 'assistida_id', NEW.assistida_id, 'assistida_nome', COALESCE(v_nome, 'assistida')),
                'normal',
                NOW(),
                v_key
            );
        END IF;
    END IF;

    RETURN NEW;
END;
$$;

-- Recria o trigger
DO $$
BEGIN
    IF to_regclass('public.visitas_agendadas') IS NOT NULL THEN
        EXECUTE 'DROP TRIGGER IF EXISTS trg_queue_visit_notifications ON public.visitas_agendadas';
        EXECUTE 'CREATE TRIGGER trg_queue_visit_notifications AFTER INSERT ON public.visitas_agendadas FOR EACH ROW EXECUTE FUNCTION public.tg_queue_visit_notifications()';
    END IF;
END $$;
