-- Adiciona a coluna 'nota' na tabela visitas_agendadas
ALTER TABLE public.visitas_agendadas ADD COLUMN IF NOT EXISTS nota integer;
-- Adiciona a coluna 'observacao' na tabela visitas_agendadas
ALTER TABLE public.visitas_agendadas ADD COLUMN IF NOT EXISTS observacao text;
