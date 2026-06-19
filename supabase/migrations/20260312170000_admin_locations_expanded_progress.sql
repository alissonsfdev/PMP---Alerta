-- Migration: Expandir admin_locations com colunas de progresso detalhado
-- Fase 6 da evolução incremental da arquitetura

-- Novas colunas para visibilidade expandida do progresso da patrulha
ALTER TABLE admin_locations
    ADD COLUMN IF NOT EXISTS patrol_fila_restante INTEGER DEFAULT 0,
    ADD COLUMN IF NOT EXISTS patrol_checkins_realizados INTEGER DEFAULT 0,
    ADD COLUMN IF NOT EXISTS patrol_assistida_atual_id UUID REFERENCES assistidas(id) ON DELETE SET NULL;
