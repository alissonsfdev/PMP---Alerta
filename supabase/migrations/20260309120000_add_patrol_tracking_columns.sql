-- ============================================================
-- MIGRAÇÃO: Adicionar colunas de rastreamento de patrulha
-- Adiciona campos para pausas, tempo pausado e encerramento
-- ============================================================

-- Adicionar colunas à tabela rotas_ronda
ALTER TABLE public.rotas_ronda
    ADD COLUMN IF NOT EXISTS pausas_count INTEGER DEFAULT 0,
    ADD COLUMN IF NOT EXISTS tempo_pausado_ms BIGINT DEFAULT 0,
    ADD COLUMN IF NOT EXISTS encerrado_por UUID REFERENCES public.usuarios(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS tipo_encerramento TEXT CHECK (tipo_encerramento IN ('operador', 'coordenador', 'master'));

-- Criar índice para busca por quem encerrou
CREATE INDEX IF NOT EXISTS idx_rotas_ronda_encerrado_por ON public.rotas_ronda(encerrado_por);

-- Comentários
COMMENT ON COLUMN public.rotas_ronda.pausas_count IS 'Quantidade de pausas realizadas durante a patrulha';
COMMENT ON COLUMN public.rotas_ronda.tempo_pausado_ms IS 'Tempo total pausado em milissegundos';
COMMENT ON COLUMN public.rotas_ronda.encerrado_por IS 'ID do usuário que encerrou a patrulha';
COMMENT ON COLUMN public.rotas_ronda.tipo_encerramento IS 'Tipo de usuário que encerrou: operador, coordenador ou master';

-- Criar tabela patrulha_pausas se não existir
CREATE TABLE IF NOT EXISTS public.patrulha_pausas (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    rota_id UUID REFERENCES public.rotas_ronda(id) ON DELETE CASCADE,
    admin_id UUID REFERENCES public.usuarios(id) ON DELETE CASCADE,
    pausado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    retomado_em TIMESTAMPTZ,
    motivo TEXT,
    periodo TEXT CHECK (periodo IN ('manha', 'tarde')),
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Habilitar RLS
ALTER TABLE public.patrulha_pausas ENABLE ROW LEVEL SECURITY;

-- Remover políticas antigas se existirem
DROP POLICY IF EXISTS "Permitir leitura de pausas para usuários autenticados" ON public.patrulha_pausas;
DROP POLICY IF EXISTS "Permitir inserção de pausas para usuários autenticados" ON public.patrulha_pausas;
DROP POLICY IF EXISTS "Permitir atualização de pausas para usuários autenticados" ON public.patrulha_pausas;

-- Políticas de acesso
CREATE POLICY "Permitir leitura de pausas para usuários autenticados" 
ON public.patrulha_pausas FOR SELECT 
TO authenticated 
USING (true);

CREATE POLICY "Permitir inserção de pausas para usuários autenticados" 
ON public.patrulha_pausas FOR INSERT 
TO authenticated 
WITH CHECK (true);

CREATE POLICY "Permitir atualização de pausas para usuários autenticados" 
ON public.patrulha_pausas FOR UPDATE
TO authenticated 
USING (true);

-- Índices
CREATE INDEX IF NOT EXISTS idx_patrulha_pausas_rota ON public.patrulha_pausas(rota_id);
CREATE INDEX IF NOT EXISTS idx_patrulha_pausas_admin ON public.patrulha_pausas(admin_id);
CREATE INDEX IF NOT EXISTS idx_patrulha_pausas_periodo ON public.patrulha_pausas(admin_id, periodo, pausado_em);

-- Habilitar realtime
ALTER PUBLICATION supabase_realtime ADD TABLE public.patrulha_pausas;

-- ============================================================
-- PARTE 2: Configurações Avançadas de Rondas
-- ============================================================

-- Criar tabela configuracao_rondas se não existir
CREATE TABLE IF NOT EXISTS public.configuracao_rondas (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    cidade_id UUID NOT NULL REFERENCES public.cidades(id) ON DELETE CASCADE UNIQUE,
    
    -- Horários
    horario_inicio TIME DEFAULT '08:00:00',
    horario_fim TIME DEFAULT '22:00:00',
    almoco_inicio TIME,
    almoco_fim TIME,
    assistidas_por_rota INTEGER DEFAULT 5,
    intervalo_ciclo_horas INTEGER DEFAULT 24,
    ativo BOOLEAN DEFAULT true,
    
    -- Raios (metros)
    raio_checkin_patrulha_m INTEGER DEFAULT 30 CHECK (raio_checkin_patrulha_m >= 10 AND raio_checkin_patrulha_m <= 100),
    raio_checkin_visita_m INTEGER DEFAULT 30 CHECK (raio_checkin_visita_m >= 10 AND raio_checkin_visita_m <= 100),
    
    -- Tempos de permanência (segundos)
    tempo_permanencia_baixo_s INTEGER DEFAULT 60 CHECK (tempo_permanencia_baixo_s >= 30 AND tempo_permanencia_baixo_s <= 600),
    tempo_permanencia_medio_s INTEGER DEFAULT 90 CHECK (tempo_permanencia_medio_s >= 30 AND tempo_permanencia_medio_s <= 600),
    tempo_permanencia_alto_s INTEGER DEFAULT 120 CHECK (tempo_permanencia_alto_s >= 30 AND tempo_permanencia_alto_s <= 600),
    tempo_permanencia_critico_s INTEGER DEFAULT 120 CHECK (tempo_permanencia_critico_s >= 30 AND tempo_permanencia_critico_s <= 600),
    tempo_permanencia_visita_s INTEGER DEFAULT 300 CHECK (tempo_permanencia_visita_s >= 60 AND tempo_permanencia_visita_s <= 1800),
    
    -- Controle de pausas
    max_pausas_por_periodo INTEGER DEFAULT 1 CHECK (max_pausas_por_periodo >= 0 AND max_pausas_por_periodo <= 5),
    
    -- Relatório final
    minutos_antes_fim_relatorio INTEGER DEFAULT 10 CHECK (minutos_antes_fim_relatorio >= 5 AND minutos_antes_fim_relatorio <= 30),
    relatorio_final_obrigatorio BOOLEAN DEFAULT false,
    
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE public.configuracao_rondas ENABLE ROW LEVEL SECURITY;

-- Remover políticas antigas se existirem
DROP POLICY IF EXISTS "config_select" ON public.configuracao_rondas;
DROP POLICY IF EXISTS "config_insert" ON public.configuracao_rondas;
DROP POLICY IF EXISTS "config_update" ON public.configuracao_rondas;

-- Criar políticas
CREATE POLICY "config_select" ON public.configuracao_rondas FOR SELECT TO authenticated USING (true);
CREATE POLICY "config_insert" ON public.configuracao_rondas FOR INSERT TO authenticated WITH CHECK (EXISTS (SELECT 1 FROM public.usuarios WHERE id = auth.uid() AND tipo IN ('master', 'coordenador')));
CREATE POLICY "config_update" ON public.configuracao_rondas FOR UPDATE TO authenticated USING (EXISTS (SELECT 1 FROM public.usuarios WHERE id = auth.uid() AND tipo IN ('master', 'coordenador')));

CREATE INDEX IF NOT EXISTS idx_configuracao_rondas_cidade ON public.configuracao_rondas(cidade_id);

CREATE OR REPLACE FUNCTION update_configuracao_rondas_updated_at() RETURNS TRIGGER AS $$ BEGIN NEW.updated_at = NOW(); RETURN NEW; END; $$ LANGUAGE plpgsql;
CREATE TRIGGER trg_configuracao_rondas_updated_at BEFORE UPDATE ON public.configuracao_rondas FOR EACH ROW EXECUTE FUNCTION update_configuracao_rondas_updated_at();

ALTER PUBLICATION supabase_realtime ADD TABLE public.configuracao_rondas;
