ALTER TABLE public.visitas_agendadas
    ADD COLUMN IF NOT EXISTS hora_programada time without time zone;

UPDATE public.visitas_agendadas
SET hora_programada = COALESCE(hora_programada, '08:00:00'::time)
WHERE hora_programada IS NULL;
