-- ============================================================
-- Patrulha Alerta — Tabela de Logs de Auditoria
-- Registra todas as ações realizadas no sistema
-- ============================================================

CREATE TABLE IF NOT EXISTS audit_logs (
    id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    usuario_id      UUID REFERENCES usuarios(id) ON DELETE SET NULL,
    cidade_id       UUID REFERENCES cidades(id) ON DELETE SET NULL,
    acao            VARCHAR(50) NOT NULL,
    entidade_tipo   VARCHAR(50) NOT NULL,
    entidade_id     UUID,
    detalhes        JSONB,
    ip_address      INET,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Índices para consultas rápidas
CREATE INDEX IF NOT EXISTS idx_audit_logs_usuario ON audit_logs(usuario_id);
CREATE INDEX IF NOT EXISTS idx_audit_logs_cidade ON audit_logs(cidade_id);
CREATE INDEX IF NOT EXISTS idx_audit_logs_acao ON audit_logs(acao);
CREATE INDEX IF NOT EXISTS idx_audit_logs_entidade ON audit_logs(entidade_tipo, entidade_id);
CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON audit_logs(created_at DESC);

-- Índice composto para buscas filtradas por cidade + data
CREATE INDEX IF NOT EXISTS idx_audit_logs_cidade_date ON audit_logs(cidade_id, created_at DESC);

-- RLS
ALTER TABLE audit_logs ENABLE ROW LEVEL SECURITY;

-- Admins, coordenadores e master podem ver os logs da sua cidade
CREATE POLICY "audit_logs_select" ON audit_logs FOR SELECT TO authenticated
  USING (
    public.get_user_role() = 'master'
    OR cidade_id = public.get_cidade_id()
  );

-- Qualquer usuário autenticado pode inserir (o sistema grava automaticamente)
CREATE POLICY "audit_logs_insert" ON audit_logs FOR INSERT TO authenticated
  WITH CHECK (true);

-- Ninguém pode atualizar ou deletar logs (imutável)
-- (Não criamos políticas de UPDATE/DELETE intencionalmente)

-- ============================================================
-- Trigger para registrar ações automaticamente em tabelas críticas
-- ============================================================

-- Trigger function genérica de auditoria
CREATE OR REPLACE FUNCTION audit_trigger_func()
RETURNS TRIGGER AS $$
DECLARE
    v_acao TEXT;
    v_entidade_tipo TEXT;
    v_entidade_id UUID;
    v_detalhes JSONB;
    v_usuario_id UUID;
    v_cidade_id UUID;
BEGIN
    v_entidade_tipo := TG_TABLE_NAME;
    v_usuario_id := COALESCE(
        (current_setting('request.jwt.claims', true)::json->>'sub')::uuid,
        NULL
    );

    IF TG_OP = 'INSERT' THEN
        v_acao := v_entidade_tipo || '_criado';
        v_entidade_id := NEW.id;
        v_cidade_id := CASE WHEN TG_TABLE_NAME IN ('assistidas', 'agressores', 'alertas_sos', 'checkins_ronda')
                            THEN NEW.cidade_id ELSE NULL END;
        v_detalhes := jsonb_build_object('operacao', 'INSERT');
    ELSIF TG_OP = 'UPDATE' THEN
        v_acao := v_entidade_tipo || '_editado';
        v_entidade_id := NEW.id;
        v_cidade_id := CASE WHEN TG_TABLE_NAME IN ('assistidas', 'agressores', 'alertas_sos', 'checkins_ronda')
                            THEN NEW.cidade_id ELSE NULL END;
        v_detalhes := jsonb_build_object('operacao', 'UPDATE');
    ELSIF TG_OP = 'DELETE' THEN
        v_acao := v_entidade_tipo || '_removido';
        v_entidade_id := OLD.id;
        v_cidade_id := CASE WHEN TG_TABLE_NAME IN ('assistidas', 'agressores', 'alertas_sos', 'checkins_ronda')
                            THEN OLD.cidade_id ELSE NULL END;
        v_detalhes := jsonb_build_object('operacao', 'DELETE');
    END IF;

    INSERT INTO audit_logs (usuario_id, cidade_id, acao, entidade_tipo, entidade_id, detalhes)
    VALUES (v_usuario_id, v_cidade_id, v_acao, v_entidade_tipo, v_entidade_id, v_detalhes);

    IF TG_OP = 'DELETE' THEN
        RETURN OLD;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- Aplicar triggers de auditoria nas tabelas principais
DO $$
DECLARE
    tbl TEXT;
BEGIN
    FOR tbl IN
        SELECT unnest(ARRAY[
            'assistidas',
            'agressores',
            'alertas_sos',
            'notificacoes_personalizadas',
            'rotas_ronda'
        ])
    LOOP
        EXECUTE format(
            'DROP TRIGGER IF EXISTS trg_audit_%I ON %I;
             CREATE TRIGGER trg_audit_%I
             AFTER INSERT OR UPDATE OR DELETE ON %I
             FOR EACH ROW EXECUTE FUNCTION audit_trigger_func();',
            tbl, tbl, tbl, tbl
        );
    END LOOP;
END $$;

-- ============================================================
-- Política de retenção: função para limpar logs antigos
-- Executar periodicamente via cron job
-- ============================================================
CREATE OR REPLACE FUNCTION cleanup_old_audit_logs(p_days INTEGER DEFAULT 365)
RETURNS INTEGER AS $$
DECLARE
    v_deleted INTEGER;
BEGIN
    DELETE FROM audit_logs
    WHERE created_at < NOW() - (p_days || ' days')::INTERVAL;

    GET DIAGNOSTICS v_deleted = ROW_COUNT;
    RETURN v_deleted;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;
