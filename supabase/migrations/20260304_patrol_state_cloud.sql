-- ============================================================
-- MIGRAÇÃO: Persistir estado da patrulha no banco (cross-device)
-- Adiciona colunas patrol_state e pending_reports à admin_locations
-- para que o operador possa trocar de dispositivo e continuar.
-- ============================================================

-- Coluna JSONB para estado completo da patrulha
ALTER TABLE public.admin_locations
    ADD COLUMN IF NOT EXISTS patrol_state JSONB DEFAULT NULL;

-- Coluna JSONB para relatórios pendentes
ALTER TABLE public.admin_locations
    ADD COLUMN IF NOT EXISTS pending_reports JSONB DEFAULT NULL;

COMMENT ON COLUMN public.admin_locations.patrol_state IS
    'Estado completo da patrulha ativa: targets, progresso, opções. NULL quando não patrulhando.';

COMMENT ON COLUMN public.admin_locations.pending_reports IS
    'Relatórios de check-in pendentes de preenchimento. NULL quando não há pendentes.';
