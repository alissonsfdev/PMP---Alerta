ALTER TABLE public.usuarios
    DROP CONSTRAINT IF EXISTS usuarios_tipo_check;

ALTER TABLE public.usuarios
    ADD CONSTRAINT usuarios_tipo_check CHECK (tipo IN ('master', 'admin', 'assistida', 'operador', 'posto_fixo'));

CREATE TABLE IF NOT EXISTS public.postos_fixos (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    usuario_id UUID UNIQUE REFERENCES public.usuarios(id) ON DELETE CASCADE,
    cidade_id UUID NOT NULL REFERENCES public.cidades(id) ON DELETE CASCADE,
    nome TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE,
    tipo TEXT NOT NULL CHECK (tipo IN ('escola', 'hospital', 'posto_saude', 'predio_publico')),
    latitude DOUBLE PRECISION NOT NULL,
    longitude DOUBLE PRECISION NOT NULL,
    ativo BOOLEAN NOT NULL DEFAULT true,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_postos_fixos_cidade ON public.postos_fixos(cidade_id);
CREATE INDEX IF NOT EXISTS idx_postos_fixos_tipo ON public.postos_fixos(tipo);
CREATE INDEX IF NOT EXISTS idx_postos_fixos_ativo ON public.postos_fixos(ativo);

CREATE OR REPLACE FUNCTION public.tg_set_updated_at_postos_fixos()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_set_updated_at_postos_fixos ON public.postos_fixos;
CREATE TRIGGER trg_set_updated_at_postos_fixos
    BEFORE UPDATE ON public.postos_fixos
    FOR EACH ROW
    EXECUTE FUNCTION public.tg_set_updated_at_postos_fixos();

ALTER TABLE public.postos_fixos ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS postos_fixos_select ON public.postos_fixos;
CREATE POLICY postos_fixos_select
ON public.postos_fixos
FOR SELECT TO authenticated
USING (
    EXISTS (
        SELECT 1
        FROM public.usuarios me
        WHERE me.id = auth.uid()
          AND (me.tipo = 'master' OR me.cidade_id = postos_fixos.cidade_id)
    )
);

DROP POLICY IF EXISTS postos_fixos_insert ON public.postos_fixos;
CREATE POLICY postos_fixos_insert
ON public.postos_fixos
FOR INSERT TO authenticated
WITH CHECK (
    EXISTS (
        SELECT 1
        FROM public.usuarios me
        WHERE me.id = auth.uid()
          AND me.tipo IN ('master', 'coordenador')
          AND (me.tipo = 'master' OR me.cidade_id = postos_fixos.cidade_id)
    )
);

DROP POLICY IF EXISTS postos_fixos_update ON public.postos_fixos;
CREATE POLICY postos_fixos_update
ON public.postos_fixos
FOR UPDATE TO authenticated
USING (
    EXISTS (
        SELECT 1
        FROM public.usuarios me
        WHERE me.id = auth.uid()
          AND me.tipo IN ('master', 'coordenador')
          AND (me.tipo = 'master' OR me.cidade_id = postos_fixos.cidade_id)
    )
)
WITH CHECK (
    EXISTS (
        SELECT 1
        FROM public.usuarios me
        WHERE me.id = auth.uid()
          AND me.tipo IN ('master', 'coordenador')
          AND (me.tipo = 'master' OR me.cidade_id = postos_fixos.cidade_id)
    )
);

DROP POLICY IF EXISTS postos_fixos_delete ON public.postos_fixos;
CREATE POLICY postos_fixos_delete
ON public.postos_fixos
FOR DELETE TO authenticated
USING (
    EXISTS (
        SELECT 1
        FROM public.usuarios me
        WHERE me.id = auth.uid()
          AND me.tipo IN ('master', 'coordenador')
          AND (me.tipo = 'master' OR me.cidade_id = postos_fixos.cidade_id)
    )
);

ALTER PUBLICATION supabase_realtime ADD TABLE public.postos_fixos;

CREATE TABLE IF NOT EXISTS public.alertas_sos_postos (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    posto_fixo_id UUID NOT NULL REFERENCES public.postos_fixos(id) ON DELETE CASCADE,
    cidade_id UUID NOT NULL REFERENCES public.cidades(id) ON DELETE CASCADE,
    status TEXT NOT NULL DEFAULT 'ativo' CHECK (status IN ('ativo', 'confirmado', 'em_deslocamento', 'no_local', 'finalizado', 'cancelado')),
    admin_responsavel_id UUID REFERENCES public.usuarios(id) ON DELETE SET NULL,
    chegou_local_em TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_alertas_sos_postos_cidade ON public.alertas_sos_postos(cidade_id);
CREATE INDEX IF NOT EXISTS idx_alertas_sos_postos_status ON public.alertas_sos_postos(status);

CREATE OR REPLACE FUNCTION public.tg_set_updated_at_alertas_sos_postos()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_set_updated_at_alertas_sos_postos ON public.alertas_sos_postos;
CREATE TRIGGER trg_set_updated_at_alertas_sos_postos
    BEFORE UPDATE ON public.alertas_sos_postos
    FOR EACH ROW
    EXECUTE FUNCTION public.tg_set_updated_at_alertas_sos_postos();

ALTER TABLE public.alertas_sos_postos ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS alertas_sos_postos_select ON public.alertas_sos_postos;
CREATE POLICY alertas_sos_postos_select
ON public.alertas_sos_postos
FOR SELECT TO authenticated
USING (
    EXISTS (
        SELECT 1
        FROM public.usuarios me
        WHERE me.id = auth.uid()
          AND (me.tipo = 'master' OR me.cidade_id = alertas_sos_postos.cidade_id)
    )
);

DROP POLICY IF EXISTS alertas_sos_postos_insert ON public.alertas_sos_postos;
CREATE POLICY alertas_sos_postos_insert
ON public.alertas_sos_postos
FOR INSERT TO authenticated
WITH CHECK (
    EXISTS (
        SELECT 1
        FROM public.usuarios me
        WHERE me.id = auth.uid()
          AND (me.tipo = 'master' OR me.cidade_id = alertas_sos_postos.cidade_id)
    )
);

DROP POLICY IF EXISTS alertas_sos_postos_update ON public.alertas_sos_postos;
CREATE POLICY alertas_sos_postos_update
ON public.alertas_sos_postos
FOR UPDATE TO authenticated
USING (
    EXISTS (
        SELECT 1
        FROM public.usuarios me
        WHERE me.id = auth.uid()
          AND (me.tipo = 'master' OR me.cidade_id = alertas_sos_postos.cidade_id)
    )
)
WITH CHECK (
    EXISTS (
        SELECT 1
        FROM public.usuarios me
        WHERE me.id = auth.uid()
          AND (me.tipo = 'master' OR me.cidade_id = alertas_sos_postos.cidade_id)
    )
);

ALTER PUBLICATION supabase_realtime ADD TABLE public.alertas_sos_postos;
