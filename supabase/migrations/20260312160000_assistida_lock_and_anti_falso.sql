-- Migration: assistida_lock + suporte anti-falso check-in
-- Fase 3 da evolução incremental da arquitetura

-- ── Tabela assistida_lock ────────────────────────────────────────────────
-- Evita que duas viaturas atendam a mesma assistida simultaneamente.
-- Lock com expiração automática (10 minutos).

CREATE TABLE IF NOT EXISTS assistida_lock (
    assistida_id UUID PRIMARY KEY REFERENCES assistidas(id) ON DELETE CASCADE,
    viatura_id UUID NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
    criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    expira_em TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '10 minutes')
);

CREATE INDEX IF NOT EXISTS idx_assistida_lock_expira ON assistida_lock(expira_em);
CREATE INDEX IF NOT EXISTS idx_assistida_lock_viatura ON assistida_lock(viatura_id);

-- RLS
ALTER TABLE assistida_lock ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Authenticated users can read locks"
    ON assistida_lock FOR SELECT
    TO authenticated
    USING (true);

CREATE POLICY "Operators can manage their own locks"
    ON assistida_lock FOR ALL
    TO authenticated
    USING (viatura_id = auth.uid())
    WITH CHECK (viatura_id = auth.uid());

CREATE POLICY "Master and coordinators can manage all locks"
    ON assistida_lock FOR ALL
    TO authenticated
    USING (
        EXISTS (
            SELECT 1 FROM usuarios
            WHERE usuarios.id = auth.uid()
            AND usuarios.tipo IN ('master', 'coordenador')
        )
    );

-- ── Função RPC para adquirir lock atomicamente ──────────────────────────
CREATE OR REPLACE FUNCTION acquire_assistida_lock(
    p_assistida_id UUID,
    p_viatura_id UUID,
    p_ttl_minutes INTEGER DEFAULT 10
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
    v_existing UUID;
BEGIN
    -- Limpar locks expirados primeiro
    DELETE FROM assistida_lock WHERE expira_em < NOW();

    -- Verificar se já existe lock válido de OUTRA viatura
    SELECT viatura_id INTO v_existing
    FROM assistida_lock
    WHERE assistida_id = p_assistida_id
    AND expira_em > NOW()
    AND viatura_id != p_viatura_id;

    IF v_existing IS NOT NULL THEN
        RETURN FALSE; -- Lock pertence a outra viatura
    END IF;

    -- Upsert: criar ou renovar lock
    INSERT INTO assistida_lock (assistida_id, viatura_id, criado_em, expira_em)
    VALUES (p_assistida_id, p_viatura_id, NOW(), NOW() + (p_ttl_minutes || ' minutes')::INTERVAL)
    ON CONFLICT (assistida_id)
    DO UPDATE SET
        viatura_id = p_viatura_id,
        criado_em = NOW(),
        expira_em = NOW() + (p_ttl_minutes || ' minutes')::INTERVAL;

    RETURN TRUE;
END;
$$;

-- ── Função RPC para liberar lock ─────────────────────────────────────────
CREATE OR REPLACE FUNCTION release_assistida_lock(
    p_assistida_id UUID,
    p_viatura_id UUID
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
BEGIN
    DELETE FROM assistida_lock
    WHERE assistida_id = p_assistida_id
    AND viatura_id = p_viatura_id;
END;
$$;

-- ── Função para limpar locks expirados (pode ser chamada periodicamente) ──
CREATE OR REPLACE FUNCTION cleanup_expired_locks()
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
    v_count INTEGER;
BEGIN
    DELETE FROM assistida_lock WHERE expira_em < NOW();
    GET DIAGNOSTICS v_count = ROW_COUNT;
    RETURN v_count;
END;
$$;
