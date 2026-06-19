-- ============================================================
-- Patrulha Alerta — Push Notifications Multiplataforma (FCM)
-- Data: 2026-03-02
-- ============================================================

CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- ============================================================
-- 1) Configuração de Notificações (parametrizável)
-- ============================================================
CREATE TABLE IF NOT EXISTS public.notification_config (
    key TEXT PRIMARY KEY,
    value JSONB NOT NULL,
    description TEXT,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO public.notification_config (key, value, description)
VALUES
    ('sos_radius_m', '{"value":100}'::jsonb, 'Raio em metros para alerta de saída do perímetro no SOS'),
    ('visit_reminder_enabled', '{"value":true}'::jsonb, 'Habilita lembrete antes da visita agendada'),
    ('visit_reminder_minutes', '{"value":60}'::jsonb, 'Minutos antes da visita para lembrete automático')
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION public.get_notification_config_number(p_key TEXT, p_default NUMERIC)
RETURNS NUMERIC
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
AS $$
DECLARE
    cfg NUMERIC;
BEGIN
    SELECT NULLIF(value->>'value', '')::NUMERIC INTO cfg
    FROM public.notification_config
    WHERE key = p_key;

    RETURN COALESCE(cfg, p_default);
END;
$$;

CREATE OR REPLACE FUNCTION public.get_notification_config_bool(p_key TEXT, p_default BOOLEAN)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
AS $$
DECLARE
    cfg BOOLEAN;
BEGIN
    SELECT NULLIF(value->>'value', '')::BOOLEAN INTO cfg
    FROM public.notification_config
    WHERE key = p_key;

    RETURN COALESCE(cfg, p_default);
END;
$$;

-- ============================================================
-- 2) Tokens por usuário/dispositivo (FCM)
-- ============================================================
CREATE TABLE IF NOT EXISTS public.push_device_tokens (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    usuario_id UUID NOT NULL REFERENCES public.usuarios(id) ON DELETE CASCADE,
    cidade_id UUID REFERENCES public.cidades(id) ON DELETE SET NULL,
    device_platform TEXT NOT NULL CHECK (device_platform IN ('web', 'web_mobile', 'android', 'ios', 'pwa')),
    device_name TEXT,
    user_agent TEXT,
    fcm_token TEXT NOT NULL UNIQUE,
    ativo BOOLEAN NOT NULL DEFAULT true,
    last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    revoked_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_push_device_tokens_usuario ON public.push_device_tokens(usuario_id);
CREATE INDEX IF NOT EXISTS idx_push_device_tokens_cidade ON public.push_device_tokens(cidade_id);
CREATE INDEX IF NOT EXISTS idx_push_device_tokens_ativo ON public.push_device_tokens(ativo) WHERE ativo = true;

CREATE OR REPLACE FUNCTION public.trg_update_push_device_tokens_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_push_device_tokens_updated_at ON public.push_device_tokens;
CREATE TRIGGER trg_push_device_tokens_updated_at
BEFORE UPDATE ON public.push_device_tokens
FOR EACH ROW
EXECUTE FUNCTION public.trg_update_push_device_tokens_updated_at();

-- ============================================================
-- 3) Outbox + logs + retry + deduplicação
-- ============================================================
CREATE TABLE IF NOT EXISTS public.push_notification_outbox (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    event_type TEXT NOT NULL,
    titulo TEXT NOT NULL,
    mensagem TEXT NOT NULL,
    prioridade TEXT NOT NULL DEFAULT 'normal' CHECK (prioridade IN ('baixa', 'normal', 'alta', 'urgente')),
    cidade_id UUID REFERENCES public.cidades(id) ON DELETE SET NULL,
    assistida_id UUID REFERENCES public.assistidas(id) ON DELETE SET NULL,
    recipient_profiles TEXT[] NULL,
    recipient_user_ids UUID[] NULL,
    deep_link TEXT,
    payload JSONB NOT NULL DEFAULT '{}'::jsonb,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processing', 'sent', 'failed', 'retry')),
    attempts INTEGER NOT NULL DEFAULT 0,
    max_attempts INTEGER NOT NULL DEFAULT 5,
    scheduled_for TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    next_retry_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    sent_at TIMESTAMPTZ,
    last_error TEXT,
    idempotency_key TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_push_notification_outbox_idempotency UNIQUE (idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_outbox_status_retry ON public.push_notification_outbox(status, next_retry_at);
CREATE INDEX IF NOT EXISTS idx_outbox_scheduled ON public.push_notification_outbox(scheduled_for);
CREATE INDEX IF NOT EXISTS idx_outbox_cidade ON public.push_notification_outbox(cidade_id);

DROP TRIGGER IF EXISTS trg_push_notification_outbox_updated_at ON public.push_notification_outbox;
CREATE TRIGGER trg_push_notification_outbox_updated_at
BEFORE UPDATE ON public.push_notification_outbox
FOR EACH ROW
EXECUTE FUNCTION public.trg_update_push_device_tokens_updated_at();

CREATE TABLE IF NOT EXISTS public.push_notification_delivery_logs (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    outbox_id UUID NOT NULL REFERENCES public.push_notification_outbox(id) ON DELETE CASCADE,
    usuario_id UUID REFERENCES public.usuarios(id) ON DELETE SET NULL,
    device_token_id UUID REFERENCES public.push_device_tokens(id) ON DELETE SET NULL,
    provider TEXT NOT NULL DEFAULT 'fcm',
    provider_message_id TEXT,
    attempt INTEGER NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('sent', 'failed', 'skipped')),
    error_message TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_push_delivery_logs_outbox ON public.push_notification_delivery_logs(outbox_id);
CREATE INDEX IF NOT EXISTS idx_push_delivery_logs_status ON public.push_notification_delivery_logs(status);

-- ============================================================
-- 4) Funções de registro/revogação de token
-- ============================================================
CREATE OR REPLACE FUNCTION public.register_push_device(
    p_fcm_token TEXT,
    p_device_platform TEXT,
    p_device_name TEXT DEFAULT NULL,
    p_user_agent TEXT DEFAULT NULL
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
    v_user_id UUID;
    v_cidade_id UUID;
    v_id UUID;
BEGIN
    v_user_id := auth.uid();
    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'Usuário não autenticado';
    END IF;

    SELECT cidade_id INTO v_cidade_id
    FROM public.usuarios
    WHERE id = v_user_id;

    INSERT INTO public.push_device_tokens (
        usuario_id,
        cidade_id,
        device_platform,
        device_name,
        user_agent,
        fcm_token,
        ativo,
        revoked_at,
        last_seen_at
    ) VALUES (
        v_user_id,
        v_cidade_id,
        p_device_platform,
        p_device_name,
        p_user_agent,
        p_fcm_token,
        true,
        NULL,
        NOW()
    )
    ON CONFLICT (fcm_token)
    DO UPDATE SET
        usuario_id = EXCLUDED.usuario_id,
        cidade_id = EXCLUDED.cidade_id,
        device_platform = EXCLUDED.device_platform,
        device_name = COALESCE(EXCLUDED.device_name, public.push_device_tokens.device_name),
        user_agent = COALESCE(EXCLUDED.user_agent, public.push_device_tokens.user_agent),
        ativo = true,
        revoked_at = NULL,
        last_seen_at = NOW(),
        updated_at = NOW()
    RETURNING id INTO v_id;

    RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.revoke_push_device(
    p_fcm_token TEXT
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
    v_user_id UUID;
BEGIN
    v_user_id := auth.uid();
    IF v_user_id IS NULL THEN
        RETURN false;
    END IF;

    UPDATE public.push_device_tokens
    SET ativo = false,
        revoked_at = NOW(),
        updated_at = NOW()
    WHERE usuario_id = v_user_id
      AND fcm_token = p_fcm_token;

    RETURN FOUND;
END;
$$;

-- ============================================================
-- 5) Função central de enfileiramento (com idempotência)
-- ============================================================
CREATE OR REPLACE FUNCTION public.queue_push_notification(
    p_event_type TEXT,
    p_titulo TEXT,
    p_mensagem TEXT,
    p_cidade_id UUID DEFAULT NULL,
    p_assistida_id UUID DEFAULT NULL,
    p_recipient_profiles TEXT[] DEFAULT NULL,
    p_recipient_user_ids UUID[] DEFAULT NULL,
    p_deep_link TEXT DEFAULT NULL,
    p_payload JSONB DEFAULT '{}'::jsonb,
    p_prioridade TEXT DEFAULT 'normal',
    p_scheduled_for TIMESTAMPTZ DEFAULT NOW(),
    p_idempotency_key TEXT DEFAULT NULL
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
    v_id UUID;
    v_idempotency TEXT;
BEGIN
    v_idempotency := COALESCE(p_idempotency_key, uuid_generate_v4()::TEXT);

    INSERT INTO public.push_notification_outbox (
        event_type,
        titulo,
        mensagem,
        prioridade,
        cidade_id,
        assistida_id,
        recipient_profiles,
        recipient_user_ids,
        deep_link,
        payload,
        scheduled_for,
        next_retry_at,
        idempotency_key,
        status
    ) VALUES (
        p_event_type,
        p_titulo,
        p_mensagem,
        p_prioridade,
        p_cidade_id,
        p_assistida_id,
        p_recipient_profiles,
        p_recipient_user_ids,
        p_deep_link,
        COALESCE(p_payload, '{}'::jsonb),
        COALESCE(p_scheduled_for, NOW()),
        COALESCE(p_scheduled_for, NOW()),
        v_idempotency,
        'pending'
    )
    ON CONFLICT (idempotency_key)
    DO UPDATE SET updated_at = NOW()
    RETURNING id INTO v_id;

    RETURN v_id;
END;
$$;

-- ============================================================
-- 6) Enfileirar notificação de vencimento de medida
-- ============================================================
CREATE OR REPLACE FUNCTION public.enqueue_medida_expiration_notifications(p_ref_date DATE DEFAULT CURRENT_DATE)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
    rec RECORD;
    v_total INTEGER := 0;
    v_key TEXT;
BEGIN
    FOR rec IN
        SELECT
            a.id AS assistida_id,
            a.nome_completo,
            a.medida_fim,
            a.cidade_id,
            a.usuario_id
        FROM public.assistidas a
        WHERE a.ativa = true
          AND a.medida_indeterminada = false
          AND a.medida_fim IS NOT NULL
          AND a.medida_fim IN (p_ref_date, p_ref_date + INTERVAL '10 day')
    LOOP
        IF rec.medida_fim = p_ref_date + INTERVAL '10 day' THEN
            v_key := 'medida:assistida:10d:' || rec.assistida_id::TEXT || ':' || rec.medida_fim::TEXT;
            IF rec.usuario_id IS NOT NULL THEN
                PERFORM public.queue_push_notification(
                    'medida_10_dias_assistida',
                    'Medida protetiva próxima do vencimento',
                    'Sua medida protetiva está próxima do vencimento. Procure o órgão responsável para solicitar a renovação.',
                    rec.cidade_id,
                    rec.assistida_id,
                    NULL,
                    ARRAY[rec.usuario_id],
                    '/perfil',
                    jsonb_build_object('assistida_id', rec.assistida_id, 'medida_fim', rec.medida_fim),
                    'alta',
                    NOW(),
                    v_key
                );
                v_total := v_total + 1;
            END IF;

            v_key := 'medida:admins:10d:' || rec.assistida_id::TEXT || ':' || rec.medida_fim::TEXT;
            PERFORM public.queue_push_notification(
                'medida_10_dias_admin',
                'Medida protetiva próxima do vencimento',
                'Medida protetiva da assistida ' || rec.nome_completo || ' vence em 10 dias.',
                rec.cidade_id,
                rec.assistida_id,
                ARRAY['master', 'coordenador', 'admin'],
                NULL,
                '/assistidas?id=' || rec.assistida_id::TEXT,
                jsonb_build_object('assistida_id', rec.assistida_id, 'medida_fim', rec.medida_fim),
                'normal',
                NOW(),
                v_key
            );
            v_total := v_total + 1;
        END IF;

        IF rec.medida_fim = p_ref_date THEN
            v_key := 'medida:assistida:hoje:' || rec.assistida_id::TEXT || ':' || rec.medida_fim::TEXT;
            IF rec.usuario_id IS NOT NULL THEN
                PERFORM public.queue_push_notification(
                    'medida_vencimento_assistida',
                    'Medida protetiva vence hoje',
                    'Sua medida protetiva vence hoje. Solicite imediatamente a renovação para manter sua proteção.',
                    rec.cidade_id,
                    rec.assistida_id,
                    NULL,
                    ARRAY[rec.usuario_id],
                    '/perfil',
                    jsonb_build_object('assistida_id', rec.assistida_id, 'medida_fim', rec.medida_fim),
                    'urgente',
                    NOW(),
                    v_key
                );
                v_total := v_total + 1;
            END IF;

            v_key := 'medida:admins:hoje:' || rec.assistida_id::TEXT || ':' || rec.medida_fim::TEXT;
            PERFORM public.queue_push_notification(
                'medida_vencimento_admin',
                'Medida protetiva vencida hoje',
                'Medida protetiva da assistida ' || rec.nome_completo || ' venceu hoje.',
                rec.cidade_id,
                rec.assistida_id,
                ARRAY['master', 'coordenador', 'admin'],
                NULL,
                '/assistidas?id=' || rec.assistida_id::TEXT,
                jsonb_build_object('assistida_id', rec.assistida_id, 'medida_fim', rec.medida_fim),
                'alta',
                NOW(),
                v_key
            );
            v_total := v_total + 1;
        END IF;
    END LOOP;

    RETURN v_total;
END;
$$;

-- ============================================================
-- 7) Lembrete de visita 1h antes (configurável)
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
    v_scheduled TIMESTAMPTZ;
    v_key TEXT;
    v_target_users UUID[];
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
            a.nome_completo
        FROM public.visitas_agendadas v
        LEFT JOIN public.assistidas a ON a.id = v.assistida_id
        WHERE v.status = 'pendente'
    LOOP
        v_scheduled := (rec.data_programada::TIMESTAMPTZ - make_interval(mins => v_minutes));

        IF v_scheduled <= p_now THEN
            IF rec.admin_id IS NOT NULL THEN
                v_target_users := ARRAY[rec.admin_id];
            ELSE
                v_target_users := NULL;
            END IF;

            v_key := 'visita:lembrete:' || rec.id::TEXT || ':' || v_minutes::TEXT;

            PERFORM public.queue_push_notification(
                'visita_lembrete',
                'Lembrete de visita agendada',
                'Visita agendada para ' || COALESCE(rec.nome_completo, 'assistida') || ' em ' || to_char(rec.data_programada::TIMESTAMPTZ, 'DD/MM/YYYY') || ' às ' || to_char(rec.data_programada::TIMESTAMPTZ, 'HH24:MI') || '.',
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

-- ============================================================
-- 8) Triggers de eventos de negócio (SOS + visita)
-- ============================================================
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

DROP TRIGGER IF EXISTS trg_queue_sos_notifications ON public.alertas_sos;
CREATE TRIGGER trg_queue_sos_notifications
AFTER INSERT OR UPDATE ON public.alertas_sos
FOR EACH ROW
EXECUTE FUNCTION public.tg_queue_sos_notifications();

CREATE OR REPLACE FUNCTION public.tg_queue_visit_notifications()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
    v_nome TEXT;
    v_key TEXT;
BEGIN
    SELECT nome_completo INTO v_nome
    FROM public.assistidas
    WHERE id = NEW.assistida_id;

    IF TG_OP = 'INSERT' THEN
        v_key := 'visita:new:' || NEW.id::TEXT;

        PERFORM public.queue_push_notification(
            'visita_agendada',
            'Visita agendada',
            'Visita agendada para ' || COALESCE(v_nome, 'assistida') || ' em ' || to_char(NEW.data_programada::TIMESTAMPTZ, 'DD/MM/YYYY') || ' às ' || to_char(NEW.data_programada::TIMESTAMPTZ, 'HH24:MI') || '.',
            NEW.cidade_id,
            NEW.assistida_id,
            CASE WHEN NEW.admin_id IS NULL THEN ARRAY['operador', 'coordenador'] ELSE NULL END,
            CASE WHEN NEW.admin_id IS NOT NULL THEN ARRAY[NEW.admin_id] ELSE NULL END,
            '/visitas',
            jsonb_build_object('visita_id', NEW.id, 'assistida_id', NEW.assistida_id),
            'normal',
            NOW(),
            v_key
        );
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

-- ============================================================
-- 9) APIs para painel de reenvio (admin/coordenador/master)
-- ============================================================
CREATE OR REPLACE FUNCTION public.list_push_failures(p_limit INTEGER DEFAULT 50)
RETURNS TABLE (
    id UUID,
    event_type TEXT,
    titulo TEXT,
    mensagem TEXT,
    status TEXT,
    attempts INTEGER,
    max_attempts INTEGER,
    last_error TEXT,
    cidade_id UUID,
    assistida_id UUID,
    deep_link TEXT,
    created_at TIMESTAMPTZ,
    updated_at TIMESTAMPTZ
)
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
    v_tipo TEXT;
    v_cidade_id UUID;
BEGIN
    SELECT tipo, cidade_id INTO v_tipo, v_cidade_id
    FROM public.usuarios
    WHERE id = auth.uid();

    IF v_tipo IS NULL OR v_tipo NOT IN ('master', 'coordenador', 'admin') THEN
        RAISE EXCEPTION 'Sem permissão';
    END IF;

    RETURN QUERY
    SELECT
        o.id,
        o.event_type,
        o.titulo,
        o.mensagem,
        o.status,
        o.attempts,
        o.max_attempts,
        o.last_error,
        o.cidade_id,
        o.assistida_id,
        o.deep_link,
        o.created_at,
        o.updated_at
    FROM public.push_notification_outbox o
    WHERE o.status IN ('failed', 'retry')
      AND (v_tipo = 'master' OR o.cidade_id = v_cidade_id)
    ORDER BY o.updated_at DESC
    LIMIT GREATEST(1, LEAST(200, p_limit));
END;
$$;

CREATE OR REPLACE FUNCTION public.request_push_resend(p_outbox_id UUID)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
    v_tipo TEXT;
    v_cidade_id UUID;
    v_outbox_city UUID;
BEGIN
    SELECT tipo, cidade_id INTO v_tipo, v_cidade_id
    FROM public.usuarios
    WHERE id = auth.uid();

    IF v_tipo IS NULL OR v_tipo NOT IN ('master', 'coordenador', 'admin') THEN
        RAISE EXCEPTION 'Sem permissão';
    END IF;

    SELECT cidade_id INTO v_outbox_city
    FROM public.push_notification_outbox
    WHERE id = p_outbox_id;

    IF NOT FOUND THEN
        RETURN false;
    END IF;

    IF v_tipo <> 'master' AND v_outbox_city IS DISTINCT FROM v_cidade_id THEN
        RAISE EXCEPTION 'Sem permissão para reenviar notificação de outra cidade';
    END IF;

    UPDATE public.push_notification_outbox
    SET status = 'retry',
        attempts = 0,
        next_retry_at = NOW(),
        last_error = NULL,
        updated_at = NOW()
    WHERE id = p_outbox_id;

    RETURN FOUND;
END;
$$;

-- ============================================================
-- 10) RLS
-- ============================================================
ALTER TABLE public.notification_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.push_device_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.push_notification_outbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.push_notification_delivery_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS push_device_tokens_select_own ON public.push_device_tokens;
CREATE POLICY push_device_tokens_select_own
ON public.push_device_tokens
FOR SELECT TO authenticated
USING (usuario_id = auth.uid());

DROP POLICY IF EXISTS push_device_tokens_insert_own ON public.push_device_tokens;
CREATE POLICY push_device_tokens_insert_own
ON public.push_device_tokens
FOR INSERT TO authenticated
WITH CHECK (usuario_id = auth.uid());

DROP POLICY IF EXISTS push_device_tokens_update_own ON public.push_device_tokens;
CREATE POLICY push_device_tokens_update_own
ON public.push_device_tokens
FOR UPDATE TO authenticated
USING (usuario_id = auth.uid())
WITH CHECK (usuario_id = auth.uid());

DROP POLICY IF EXISTS push_device_tokens_delete_own ON public.push_device_tokens;
CREATE POLICY push_device_tokens_delete_own
ON public.push_device_tokens
FOR DELETE TO authenticated
USING (usuario_id = auth.uid());

-- Outbox e logs ficam acessíveis apenas por SECURITY DEFINER / service role.
DROP POLICY IF EXISTS outbox_no_direct_access ON public.push_notification_outbox;
CREATE POLICY outbox_no_direct_access
ON public.push_notification_outbox
FOR ALL TO authenticated
USING (false)
WITH CHECK (false);

DROP POLICY IF EXISTS logs_no_direct_access ON public.push_notification_delivery_logs;
CREATE POLICY logs_no_direct_access
ON public.push_notification_delivery_logs
FOR ALL TO authenticated
USING (false)
WITH CHECK (false);

DROP POLICY IF EXISTS notification_config_no_direct_access ON public.notification_config;
CREATE POLICY notification_config_no_direct_access
ON public.notification_config
FOR ALL TO authenticated
USING (false)
WITH CHECK (false);

GRANT EXECUTE ON FUNCTION public.register_push_device(TEXT, TEXT, TEXT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.revoke_push_device(TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.enqueue_medida_expiration_notifications(DATE) TO authenticated;
GRANT EXECUTE ON FUNCTION public.enqueue_visit_reminder_notifications(TIMESTAMPTZ) TO authenticated;
GRANT EXECUTE ON FUNCTION public.list_push_failures(INTEGER) TO authenticated;
GRANT EXECUTE ON FUNCTION public.request_push_resend(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.queue_push_notification(TEXT, TEXT, TEXT, UUID, UUID, TEXT[], UUID[], TEXT, JSONB, TEXT, TIMESTAMPTZ, TEXT) TO authenticated;
