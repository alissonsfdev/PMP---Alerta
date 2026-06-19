-- Migration: patrulha_fila — Fila dinâmica de assistidas persistida no DB
-- Fase 4 da evolução incremental da arquitetura
-- Serve como backup da fila in-memory e visibilidade para coordenadores

CREATE TABLE IF NOT EXISTS patrulha_fila (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    rota_id UUID NOT NULL REFERENCES rotas_ronda(id) ON DELETE CASCADE,
    assistida_id UUID NOT NULL REFERENCES assistidas(id) ON DELETE CASCADE,
    admin_id UUID NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
    ordem INTEGER NOT NULL,
    status VARCHAR(20) NOT NULL DEFAULT 'pendente'
        CHECK (status IN ('pendente', 'em_atendimento', 'visitada', 'cancelada')),
    atualizado_em TIMESTAMPTZ DEFAULT NOW(),
    UNIQUE(rota_id, assistida_id)
);

CREATE INDEX IF NOT EXISTS idx_patrulha_fila_rota_ordem ON patrulha_fila(rota_id, ordem);
CREATE INDEX IF NOT EXISTS idx_patrulha_fila_rota_status ON patrulha_fila(rota_id, status);
CREATE INDEX IF NOT EXISTS idx_patrulha_fila_admin ON patrulha_fila(admin_id);

-- RLS
ALTER TABLE patrulha_fila ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Authenticated users can read fila"
    ON patrulha_fila FOR SELECT
    TO authenticated
    USING (true);

CREATE POLICY "Operators can manage their own fila"
    ON patrulha_fila FOR ALL
    TO authenticated
    USING (admin_id = auth.uid())
    WITH CHECK (admin_id = auth.uid());

CREATE POLICY "Master and coordinators can manage all fila"
    ON patrulha_fila FOR ALL
    TO authenticated
    USING (
        EXISTS (
            SELECT 1 FROM usuarios
            WHERE usuarios.id = auth.uid()
            AND usuarios.tipo IN ('master', 'coordenador')
        )
    );

-- Função para sincronizar fila em lote (upsert)
CREATE OR REPLACE FUNCTION sync_patrulha_fila(
    p_rota_id UUID,
    p_admin_id UUID,
    p_items JSONB  -- Array de {assistida_id, ordem, status}
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
    item JSONB;
BEGIN
    FOR item IN SELECT * FROM jsonb_array_elements(p_items)
    LOOP
        INSERT INTO patrulha_fila (rota_id, admin_id, assistida_id, ordem, status, atualizado_em)
        VALUES (
            p_rota_id,
            p_admin_id,
            (item->>'assistida_id')::UUID,
            (item->>'ordem')::INTEGER,
            COALESCE(item->>'status', 'pendente'),
            NOW()
        )
        ON CONFLICT (rota_id, assistida_id)
        DO UPDATE SET
            ordem = EXCLUDED.ordem,
            status = EXCLUDED.status,
            atualizado_em = NOW();
    END LOOP;
END;
$$;
