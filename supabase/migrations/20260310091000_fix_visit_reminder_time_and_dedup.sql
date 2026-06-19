-- ============================================================
-- Ajuste de lembrete de visita agendada
-- Data: 2026-03-10
--
-- Correções:
-- 1) Usa hora_programada para evitar exibição/agenda em 00:00.
-- 2) Evita lembrete "atrasado" disparando junto com a criação da visita,
--    limitando envio à janela curta após o horário previsto do lembrete.
-- ============================================================

CREATE OR REPLACE FUNCTION public.enqueue_visit_reminder_notifications(p_now TIMESTAMPTZ DEFAULT NOW())
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
    rec RECORD;
    v_total INTEGER := 0;
    v_reminder_enabled BOOLEAN;
    v_minutes INTEGER;
    v_visit_time TIME;
    v_visit_ts TIMESTAMPTZ;
    v_scheduled TIMESTAMPTZ;
    v_key TEXT;
    v_target_users UUID[];
    v_hora_display TEXT;
BEGIN
    v_reminder_enabled := public.get_notification_config_bool('visit_reminder_enabled', true);
    IF NOT v_reminder_enabled THEN
        RETURN 0;
    END IF;

    v_minutes := COALESCE(public.get_notification_config_number('visit_reminder_minutes', 60)::INTEGER, 60);

    IF to_regclass('public.visitas_agendadas') IS NULL THEN
        RETURN 0;
    END IF;

    FOR rec IN
        SELECT
            v.id,
            v.cidade_id,
            v.assistida_id,
            v.admin_id,
            v.data_programada,
            v.hora_programada,
            a.nome_completo
        FROM public.visitas_agendadas v
        LEFT JOIN public.assistidas a ON a.id = v.assistida_id
        WHERE v.status = 'pendente'
    LOOP
        v_visit_time := COALESCE(rec.hora_programada, '08:00:00'::time);

        -- Monta datetime da visita usando data + hora para evitar 00:00 indevido
        v_visit_ts := ((rec.data_programada::date + v_visit_time)::timestamp AT TIME ZONE 'America/Sao_Paulo');
        v_hora_display := to_char(v_visit_time, 'HH24:MI');

        v_scheduled := v_visit_ts - make_interval(mins => v_minutes);

        -- Evita lembrete retroativo muito atrasado (que aparenta duplicidade)
        IF v_scheduled <= p_now AND p_now < (v_scheduled + INTERVAL '5 minutes') THEN
            IF rec.admin_id IS NOT NULL THEN
                v_target_users := ARRAY[rec.admin_id];
            ELSE
                v_target_users := NULL;
            END IF;

            v_key := 'visita:lembrete:' || rec.id::TEXT || ':' || v_minutes::TEXT;

            PERFORM public.queue_push_notification(
                'visita_lembrete',
                'Lembrete de visita agendada',
                'Visita agendada para ' || COALESCE(rec.nome_completo, 'assistida') || ' em '
                    || to_char(rec.data_programada::date, 'DD/MM/YYYY') || ' às ' || v_hora_display || '.',
                rec.cidade_id,
                rec.assistida_id,
                CASE WHEN rec.admin_id IS NULL THEN ARRAY['operador', 'coordenador'] ELSE NULL END,
                v_target_users,
                '/visitas',
                jsonb_build_object('visita_id', rec.id, 'assistida_id', rec.assistida_id),
                'normal',
                NOW(),
                v_key
            );

            v_total := v_total + 1;
        END IF;
    END LOOP;

    RETURN v_total;
END;
$$;
