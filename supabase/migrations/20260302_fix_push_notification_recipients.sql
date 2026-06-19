-- ============================================================
-- Fix: Assistidas só recebem push de vencimento de medida protetiva
-- Fix: sos_patrulha_no_local → notifica a ASSISTIDA (msg discreta)
-- Fix: sos_fora_raio → raio padrão 40m (era 100m)
-- Fix: Garante cidade_id em todas as notificações
-- ============================================================

-- Recria o trigger SOS com as correções
CREATE OR REPLACE FUNCTION public.tg_queue_sos_notifications()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
    v_nome TEXT;
    v_usuario_id UUID;
    v_distance NUMERIC;
    v_radius NUMERIC;
    v_key TEXT;
BEGIN
    SELECT nome_completo, usuario_id INTO v_nome, v_usuario_id
    FROM public.assistidas
    WHERE id = NEW.assistida_id;

    -- Novo acionamento SOS → notifica master/coordenador/admin da cidade
    IF TG_OP = 'INSERT' AND NEW.status = 'ativo' THEN
        PERFORM public.queue_push_notification(
            'sos_novo_acionamento',
            '🚨 Novo acionamento SOS',
            '🚨 Novo acionamento SOS – Assistida ' || COALESCE(v_nome, 'N/A'),
            NEW.cidade_id,
            NEW.assistida_id,
            ARRAY['master', 'coordenador', 'admin'],
            NULL,
            '/mapa?sosId=' || NEW.id::TEXT || '&assistidaId=' || NEW.assistida_id::TEXT || '&highlight=1',
            jsonb_build_object('sos_id', NEW.id, 'assistida_id', NEW.assistida_id),
            'urgente',
            NOW(),
            'sos:new:' || NEW.id::TEXT
        );
    END IF;

    -- Equipe no local → notifica a ASSISTIDA com mensagem discreta
    IF TG_OP = 'UPDATE' AND NEW.status = 'no_local' AND (OLD.status IS DISTINCT FROM NEW.status) THEN
        IF v_usuario_id IS NOT NULL THEN
            PERFORM public.queue_push_notification(
                'sos_patrulha_no_local',
                'Segurança',
                'Apoio está no local. Fique tranquila.',
                NEW.cidade_id,
                NEW.assistida_id,
                NULL,
                ARRAY[v_usuario_id],
                '/dashboard',
                jsonb_build_object('sos_id', NEW.id, 'assistida_id', NEW.assistida_id),
                'normal',
                NOW(),
                'sos:no_local:' || NEW.id::TEXT
            );
        END IF;
    END IF;

    -- Assistida fora do perímetro (40m) → notifica master/coordenador/admin
    IF TG_OP = 'UPDATE'
       AND NEW.status IN ('ativo', 'confirmado', 'em_deslocamento', 'no_local')
       AND NEW.latitude_atual IS NOT NULL
       AND NEW.longitude_atual IS NOT NULL
       AND (OLD.latitude_atual IS DISTINCT FROM NEW.latitude_atual OR OLD.longitude_atual IS DISTINCT FROM NEW.longitude_atual)
    THEN
        v_radius := public.get_notification_config_number('sos_radius_m', 40);
        v_distance := public.haversine_distance(
            NEW.latitude_inicial,
            NEW.longitude_inicial,
            NEW.latitude_atual,
            NEW.longitude_atual
        );

        IF v_distance > v_radius THEN
            v_key := 'sos:fora_raio:' || NEW.id::TEXT || ':' || FLOOR(EXTRACT(EPOCH FROM NOW()) / 300)::TEXT;

            PERFORM public.queue_push_notification(
                'sos_fora_raio',
                '⚠ Assistida fora do perímetro',
                '⚠ Assistida ' || COALESCE(v_nome, 'N/A') || ' fora do perímetro do acionamento SOS.',
                NEW.cidade_id,
                NEW.assistida_id,
                ARRAY['master', 'coordenador', 'admin'],
                NULL,
                '/mapa?sosId=' || NEW.id::TEXT || '&assistidaId=' || NEW.assistida_id::TEXT || '&highlight=outside',
                jsonb_build_object(
                    'sos_id', NEW.id,
                    'assistida_id', NEW.assistida_id,
                    'origem', jsonb_build_object('lat', NEW.latitude_inicial, 'lng', NEW.longitude_inicial),
                    'atual', jsonb_build_object('lat', NEW.latitude_atual, 'lng', NEW.longitude_atual),
                    'distancia_m', ROUND(v_distance)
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
