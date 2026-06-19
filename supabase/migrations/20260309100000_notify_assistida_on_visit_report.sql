-- ============================================================
-- Notificar assistida quando operador enviar relatório da visita
-- Data: 2026-03-09
-- 
-- Problema corrigido:
-- Quando o operador envia o relatório da visita, o status muda para
-- 'aguardando_avaliacao', mas a assistida não recebe notificação.
-- Ela só vê o botão se recarregar a página manualmente.
-- ============================================================

CREATE OR REPLACE FUNCTION public.tg_notify_assistida_visit_report()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
    v_nome_assistida TEXT;
    v_usuario_id UUID;
    v_key TEXT;
BEGIN
    -- Só processa quando o status muda para 'aguardando_avaliacao'
    IF NEW.status = 'aguardando_avaliacao' AND (OLD.status IS NULL OR OLD.status != 'aguardando_avaliacao') THEN
        
        -- Busca informações da assistida
        SELECT nome_completo, usuario_id INTO v_nome_assistida, v_usuario_id
        FROM public.assistidas
        WHERE id = NEW.assistida_id;

        -- Só envia notificação se a assistida tem conta de usuário
        IF v_usuario_id IS NOT NULL THEN
            v_key := 'visita:report:assistida:' || NEW.id::TEXT;
            
            PERFORM public.queue_push_notification(
                'visita_concluida',
                'Visita Concluída',
                'Sua visita foi concluída. Por favor, confirme e avalie o atendimento.',
                NEW.cidade_id,
                NEW.assistida_id,
                NULL,
                ARRAY[v_usuario_id],
                '/minhas-visitas',
                jsonb_build_object(
                    'visita_id', NEW.id,
                    'assistida_id', NEW.assistida_id,
                    'assistida_nome', COALESCE(v_nome_assistida, 'assistida'),
                    'action', 'avaliar'
                ),
                'alta',
                NOW(),
                v_key
            );
        END IF;
    END IF;

    RETURN NEW;
END;
$$;

-- Cria o trigger para notificar assistida quando relatório for enviado
DO $$
BEGIN
    IF to_regclass('public.visitas_agendadas') IS NOT NULL THEN
        DROP TRIGGER IF EXISTS trg_notify_assistida_visit_report ON public.visitas_agendadas;
        CREATE TRIGGER trg_notify_assistida_visit_report 
            AFTER UPDATE ON public.visitas_agendadas 
            FOR EACH ROW 
            EXECUTE FUNCTION public.tg_notify_assistida_visit_report();
    END IF;
END $$;
