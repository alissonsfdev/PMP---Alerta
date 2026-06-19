-- Adiciona a coluna 'hora_programada' na tabela visitas_agendadas
ALTER TABLE public.visitas_agendadas ADD COLUMN IF NOT EXISTS hora_programada time without time zone;
