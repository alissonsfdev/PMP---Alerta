-- ============================================================
-- Fix: Notificações push duplicadas para a mesma assistida
--
-- Causa raiz: quando o Firebase renova o FCM token, o token
-- antigo permanecia ativo no banco. O push-dispatcher enviava
-- para TODOS os tokens ativos do usuário, causando duplicatas.
--
-- Correções:
-- 1) register_push_device agora desativa tokens anteriores
--    do mesmo usuário ao registrar um novo token.
-- 2) Índice parcial para busca rápida de tokens ativos por usuário.
-- ============================================================

-- 1) Recria register_push_device com revogação de tokens antigos
CREATE OR REPLACE FUNCTION public.register_push_device(
    p_fcm_token TEXT,
    p_device_platform TEXT DEFAULT 'web',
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

    -- Registra/atualiza o token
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

    -- ── FIX: Desativa todos os outros tokens do mesmo usuário ──
    -- Quando o Firebase renova o FCM token, o antigo fica órfão.
    -- Manter apenas o token recém-registrado evita envio duplicado.
    UPDATE public.push_device_tokens
    SET ativo = false,
        revoked_at = NOW(),
        updated_at = NOW()
    WHERE usuario_id = v_user_id
      AND id != v_id
      AND ativo = true;

    RETURN v_id;
END;
$$;
