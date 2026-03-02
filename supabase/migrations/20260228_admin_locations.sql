-- ============================================================
-- TABELA: admin_locations  (posição em tempo real dos agentes)
-- ============================================================
CREATE TABLE IF NOT EXISTS public.admin_locations (
    admin_id UUID PRIMARY KEY REFERENCES public.usuarios(id) ON DELETE CASCADE,
    cidade_id UUID REFERENCES public.cidades(id),
    nome TEXT,
    latitude NUMERIC(10, 6) NOT NULL,
    longitude NUMERIC(10, 6) NOT NULL,
    is_patrolling BOOLEAN DEFAULT false,
    last_updated_at TIMESTAMP WITH TIME ZONE DEFAULT now()
);

ALTER TABLE public.admin_locations ENABLE ROW LEVEL SECURITY;

CREATE POLICY "admin_loc_self_write" ON public.admin_locations
    FOR ALL TO authenticated
    USING (auth.uid() = admin_id)
    WITH CHECK (auth.uid() = admin_id);

CREATE POLICY "admin_loc_read_city" ON public.admin_locations
    FOR SELECT TO authenticated
    USING (true);

-- Trigger para atualizar timestamp
CREATE OR REPLACE FUNCTION update_admin_loc_ts()
RETURNS trigger AS $$
BEGIN NEW.last_updated_at = now(); RETURN NEW; END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_admin_loc_ts
    BEFORE UPDATE ON public.admin_locations
    FOR EACH ROW EXECUTE FUNCTION update_admin_loc_ts();

-- Realtime para admin_locations
ALTER PUBLICATION supabase_realtime ADD TABLE public.admin_locations;

-- ============================================================
-- COLUNAS: assistidas — localização temporária
-- ============================================================
ALTER TABLE public.assistidas
    ADD COLUMN IF NOT EXISTS temp_latitude NUMERIC(10,6),
    ADD COLUMN IF NOT EXISTS temp_longitude NUMERIC(10,6),
    ADD COLUMN IF NOT EXISTS temp_location_until TIMESTAMP WITH TIME ZONE;
