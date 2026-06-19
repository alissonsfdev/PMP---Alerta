CREATE OR REPLACE FUNCTION public.tg_queue_visit_notifications()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
    v_nome TEXT;
    v_usuario_id UUID;
    v_key TEXT;
BEGIN
    SELECT nome_completo, usuario_id INTO v_nome, v_usuario_id
    FROM public.assistidas
    WHERE id = NEW.assistida_id;

    IF TG_OP = 'INSERT' THEN
        v_key := 'visita:new:assistida:' || NEW.id::TEXT;

        IF v_usuario_id IS NOT NULL THEN
            PERFORM public.queue_push_notification(
                'visita_agendada',
                'Visita agendada',
                'Você tem uma visita agendada para ' || to_char(NEW.data_programada::date, 'DD/MM/YYYY') || ' às ' || to_char(COALESCE(NEW.hora_programada, '08:00:00'::time), 'HH24:MI') || '.',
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
    END IF;

    RETURN NEW;
END;
$$;

DO $$
BEGIN
    IF to_regclass('public.visitas_agendadas') IS NOT NULL THEN
        EXECUTE 'DROP TRIGGER IF EXISTS trg_queue_visit_notifications ON public.visitas_agendadas';
        EXECUTE 'CREATE TRIGGER trg_queue_visit_notifications AFTER INSERT ON public.visitas_agendadas FOR EACH ROW EXECUTE FUNCTION public.tg_queue_visit_notifications()';
    END IF;
END $$;
