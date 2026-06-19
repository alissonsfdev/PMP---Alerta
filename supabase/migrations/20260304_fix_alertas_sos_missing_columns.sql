-- ============================================================
-- Fix: Adiciona colunas faltantes na tabela alertas_sos
-- 
-- Erro: "column alertas_sos.admin_responsavel_id does not exist"
-- A tabela no banco pode não ter essas colunas que o código utiliza.
-- ============================================================

-- 1) Coluna admin_responsavel_id — quem está atendendo o SOS
ALTER TABLE public.alertas_sos
    ADD COLUMN IF NOT EXISTS admin_responsavel_id UUID REFERENCES public.usuarios(id) ON DELETE SET NULL;

-- 2) Colunas de tracking de posição atual (usadas pelo sosTrackingService)
ALTER TABLE public.alertas_sos
    ADD COLUMN IF NOT EXISTS latitude_atual DOUBLE PRECISION;

ALTER TABLE public.alertas_sos
    ADD COLUMN IF NOT EXISTS longitude_atual DOUBLE PRECISION;

-- 3) Timestamp de chegada no local
ALTER TABLE public.alertas_sos
    ADD COLUMN IF NOT EXISTS chegou_local_em TIMESTAMPTZ;

-- 4) Relatório de finalização
ALTER TABLE public.alertas_sos
    ADD COLUMN IF NOT EXISTS relatorio TEXT;

-- 5) Atualizar CHECK constraint para incluir 'no_local' como status válido
DO $$
BEGIN
    BEGIN
        ALTER TABLE public.alertas_sos DROP CONSTRAINT IF EXISTS alertas_sos_status_check;
    EXCEPTION WHEN undefined_object THEN NULL;
    END;
    BEGIN
        ALTER TABLE public.alertas_sos DROP CONSTRAINT IF EXISTS alertas_sos_status_check1;
    EXCEPTION WHEN undefined_object THEN NULL;
    END;
    ALTER TABLE public.alertas_sos
        ADD CONSTRAINT alertas_sos_status_check
        CHECK (status IN ('ativo', 'confirmado', 'em_deslocamento', 'no_local', 'finalizado', 'cancelado'));
END;
$$;

-- 6) Índice para admin_responsavel_id
CREATE INDEX IF NOT EXISTS idx_alertas_sos_admin ON public.alertas_sos(admin_responsavel_id);
