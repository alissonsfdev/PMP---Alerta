-- ============================================================
-- MIGRAÇÃO: Adicionar colunas de progresso de patrulha em admin_locations
-- Para que Master/Coordenador vejam o progresso dos operadores no mapa
-- ============================================================

ALTER TABLE public.admin_locations
    ADD COLUMN IF NOT EXISTS patrol_visited INTEGER DEFAULT 0,
    ADD COLUMN IF NOT EXISTS patrol_total INTEGER DEFAULT 0,
    ADD COLUMN IF NOT EXISTS patrol_cycle INTEGER DEFAULT 1,
    ADD COLUMN IF NOT EXISTS patrol_dwell_start TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS patrol_dwell_required_s INTEGER DEFAULT 0,
    ADD COLUMN IF NOT EXISTS patrol_target_name TEXT;

COMMENT ON COLUMN public.admin_locations.patrol_visited IS 'Quantidade de assistidas visitadas no ciclo atual';
COMMENT ON COLUMN public.admin_locations.patrol_total IS 'Total de assistidas no ciclo atual';
COMMENT ON COLUMN public.admin_locations.patrol_cycle IS 'Número do ciclo atual';
COMMENT ON COLUMN public.admin_locations.patrol_dwell_start IS 'Início da contagem de permanência no alvo atual (null se fora do raio)';
COMMENT ON COLUMN public.admin_locations.patrol_dwell_required_s IS 'Tempo de permanência requerido em segundos para o alvo atual';
COMMENT ON COLUMN public.admin_locations.patrol_target_name IS 'Nome da assistida alvo atual';
