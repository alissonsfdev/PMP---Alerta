-- ============================================================
-- Fix: Push notifications — Android não recebe + iOS duplicada
--
-- Causa raiz:
-- 1) register_push_device desativava TODOS os tokens do usuário
--    ao registrar um novo. Com múltiplos dispositivos (2 Android + 1 iOS),
--    o último a registrar "matava" os tokens dos outros → só 1 recebia.
-- 2) Tokens órfãos (Firebase renovou) devem ser limpos, mas tokens
--    de dispositivos DIFERENTES devem ser mantidos ativos.
--
-- Solução: desativar apenas tokens antigos da MESMA plataforma+user_agent
-- (mesmo dispositivo que renovou token) em vez de TODOS os tokens.
-- Tokens de dispositivos diferentes (platform ou user_agent distintos)
-- permanecem ativos.
-- ============================================================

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

    -- ── FIX: Desativa tokens ANTIGOS do MESMO dispositivo ──
    -- Quando o Firebase renova o FCM token, o anterior ficava órfão.
    -- Agora desativamos apenas tokens:
    --   • do mesmo usuário
    --   • da mesma plataforma (ex: ambos 'android' ou ambos 'web')
    --   • com mesmo user_agent (= mesmo navegador/dispositivo físico)
    --   • que NÃO são o token recém-registrado
    -- Tokens de OUTROS dispositivos permanecem ativos (multi-device).
    UPDATE public.push_device_tokens
    SET ativo = false,
        revoked_at = NOW(),
        updated_at = NOW()
    WHERE usuario_id = v_user_id
      AND id != v_id
      AND ativo = true
      AND device_platform = p_device_platform
      AND user_agent IS NOT DISTINCT FROM p_user_agent;

    -- Limpeza: desativar tokens que não receberam heartbeat há mais de 30 dias
    -- (provável token expirado/invalidado pelo Firebase)
    UPDATE public.push_device_tokens
    SET ativo = false,
        revoked_at = NOW(),
        updated_at = NOW()
    WHERE usuario_id = v_user_id
      AND id != v_id
      AND ativo = true
      AND last_seen_at < NOW() - INTERVAL '30 days';

    RETURN v_id;
END;
$$;

-- ── Reativar tokens Android que foram indevidamente desativados ──
-- A migration anterior desativou todos os tokens exceto o último.
-- Reativa tokens Android que estavam ativos antes da aplicação da fix.
UPDATE public.push_device_tokens
SET ativo = true,
    revoked_at = NULL,
    updated_at = NOW()
WHERE ativo = false
  AND revoked_at IS NOT NULL
  AND revoked_at > NOW() - INTERVAL '7 days'
  AND device_platform IN ('android', 'web_mobile', 'pwa')
  AND fcm_token NOT IN (
      -- Não reativar tokens que o FCM já marcou como inválidos
      SELECT DISTINCT dt.fcm_token
      FROM public.push_notification_delivery_logs dl
      JOIN public.push_device_tokens dt ON dt.id = dl.device_token_id
      WHERE dl.error_message ILIKE '%NOT_FOUND%'
         OR dl.error_message ILIKE '%UNREGISTERED%'
         OR dl.error_message ILIKE '%INVALID_ARGUMENT%'
         OR dl.error_message ILIKE '%NotRegistered%'
  );
