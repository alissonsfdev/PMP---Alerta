-- ============================================================
-- Adicionar status 'aguardando_avaliacao' ao constraint
-- Data: 2026-03-09
-- 
-- Problema: O constraint da tabela visitas_agendadas não incluía
-- o status 'aguardando_avaliacao', impedindo que o relatório do
-- operador mudasse o status corretamente.
-- ============================================================

ALTER TABLE visitas_agendadas 
DROP CONSTRAINT IF EXISTS visitas_agendadas_status_check;

ALTER TABLE visitas_agendadas 
ADD CONSTRAINT visitas_agendadas_status_check 
CHECK (status = ANY (ARRAY['pendente'::text, 'em_rota'::text, 'aguardando_avaliacao'::text, 'concluida'::text, 'cancelada'::text]));
