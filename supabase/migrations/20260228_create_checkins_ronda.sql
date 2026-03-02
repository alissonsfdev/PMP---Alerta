CREATE TABLE IF NOT EXISTS public.checkins_ronda (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    assistida_id UUID REFERENCES public.assistidas(id) ON DELETE CASCADE,
    admin_id UUID REFERENCES public.usuarios(id) ON DELETE CASCADE,
    cidade_id UUID REFERENCES public.cidades(id) ON DELETE CASCADE,
    tipo TEXT DEFAULT 'automatico',
    latitude NUMERIC,
    longitude NUMERIC,
    distancia_residencia NUMERIC,
    tempo_permanencia_minutos NUMERIC,
    relatorio TEXT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL
);

-- Habilitar RLS
ALTER TABLE public.checkins_ronda ENABLE ROW LEVEL SECURITY;

-- Políticas de acesso
CREATE POLICY "Permitir leitura de checkins_ronda para usuários autenticados" 
ON public.checkins_ronda FOR SELECT 
TO authenticated 
USING (true);

CREATE POLICY "Permitir inserção de checkins_ronda para usuários autenticados" 
ON public.checkins_ronda FOR INSERT 
TO authenticated 
WITH CHECK (true);

CREATE POLICY "Permitir atualização de checkins_ronda para usuários autenticados" 
ON public.checkins_ronda FOR UPDATE
TO authenticated 
USING (true);
