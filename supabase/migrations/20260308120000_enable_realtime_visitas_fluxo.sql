DO $$
BEGIN
    IF to_regclass('public.visitas_agendadas') IS NOT NULL THEN
        BEGIN
            ALTER PUBLICATION supabase_realtime ADD TABLE public.visitas_agendadas;
        EXCEPTION WHEN duplicate_object THEN
            NULL;
        END;
    END IF;

    IF to_regclass('public.checkins_ronda') IS NOT NULL THEN
        BEGIN
            ALTER PUBLICATION supabase_realtime ADD TABLE public.checkins_ronda;
        EXCEPTION WHEN duplicate_object THEN
            NULL;
        END;
    END IF;

    IF to_regclass('public.rotas_ronda') IS NOT NULL THEN
        BEGIN
            ALTER PUBLICATION supabase_realtime ADD TABLE public.rotas_ronda;
        EXCEPTION WHEN duplicate_object THEN
            NULL;
        END;
    END IF;
END $$;
