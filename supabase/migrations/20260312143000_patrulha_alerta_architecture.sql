-- 1. Tabela para Posição Atual (Sombra Profissional)
-- Armazena apenas UM registro por viatura (UPSERT constante)
CREATE TABLE IF NOT EXISTS viaturas_posicao_atual (
    admin_id UUID PRIMARY KEY REFERENCES usuarios(id),
    latitude NUMERIC NOT NULL,
    longitude NUMERIC NOT NULL,
    direcao_graus NUMERIC DEFAULT 0,
    velocidade_kmh NUMERIC DEFAULT 0,
    status VARCHAR(50) DEFAULT 'disponivel', -- 'em_patrulha', 'em_sos', 'pausado', 'disponivel'
    ultima_atualizacao TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- Habilitar Realtime para esta tabela
ALTER PUBLICATION supabase_realtime ADD TABLE viaturas_posicao_atual;

-- Índices para busca rápida se a central buscar por região (opcional, mas bom pra escalabilidade)
CREATE INDEX IF NOT EXISTS idx_viaturas_posicao_coords ON viaturas_posicao_atual (latitude, longitude);

-- 2. Tabela para Eventos de Patrulha (Log Operacional)
-- Usada para auditoria e linha do tempo
CREATE TABLE IF NOT EXISTS patrulha_eventos (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    viatura_id UUID NOT NULL REFERENCES usuarios(id),
    assistida_id UUID REFERENCES assistidas(id),
    tipo_evento VARCHAR(50) NOT NULL, -- 'INICIO_ PATRULHA', 'CHECKIN_ENTRADA', 'CHECKIN_SAIDA', 'SOS_SOLICITADO', 'SOS_ATENDIDO', 'FIM_PATRULHA'
    latitude NUMERIC,
    longitude NUMERIC,
    metadados JSONB DEFAULT '{}', -- Para dados extras (ex: bateria, precisão GPS)
    criado_em TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_patrulha_eventos_viatura ON patrulha_eventos (viatura_id, criado_em DESC);

-- 3. Tabela para Histórico de Rotas Compactas (JSONB)
-- Reduz armazenamento de milhares de pontos para um único objeto LineString
CREATE TABLE IF NOT EXISTS patrulha_historico_rotas (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    viatura_id UUID NOT NULL REFERENCES usuarios(id),
    inicio_em TIMESTAMP WITH TIME ZONE NOT NULL,
    fim_em TIMESTAMP WITH TIME ZONE NOT NULL,
    rota_geojson JSONB NOT NULL, -- Armazena a geometria simplificada (Douglas-Peucker) do trajeto completo
    distancia_total_metros NUMERIC,
    total_assistidas_visitadas INTEGER,
    criado_em TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_patrulha_historico_viatura ON patrulha_historico_rotas (viatura_id, inicio_em DESC);

-- 4. Função para facilitar o UPSERT de posição atual (Batch-friendly)
CREATE OR REPLACE FUNCTION upsert_viatura_posicao(
    p_admin_id UUID,
    p_lat NUMERIC,
    p_lng NUMERIC,
    p_direcao NUMERIC,
    p_velocidade NUMERIC,
    p_status VARCHAR
) RETURNS VOID AS $$
BEGIN
    INSERT INTO viaturas_posicao_atual (admin_id, latitude, longitude, direcao_graus, velocidade_kmh, status, ultima_atualizacao)
    VALUES (p_admin_id, p_lat, p_lng, p_direcao, p_velocidade, p_status, NOW())
    ON CONFLICT (admin_id) DO UPDATE SET
        latitude = EXCLUDED.latitude,
        longitude = EXCLUDED.longitude,
        direcao_graus = EXCLUDED.direcao_graus,
        velocidade_kmh = EXCLUDED.velocidade_kmh,
        status = EXCLUDED.status,
        ultima_atualizacao = EXCLUDED.ultima_atualizacao;
END;
$$ LANGUAGE plpgsql;

-- Políticas de RLS (Hardening inicial)
ALTER TABLE viaturas_posicao_atual ENABLE ROW LEVEL SECURITY;
ALTER TABLE patrulha_eventos ENABLE ROW LEVEL SECURITY;
ALTER TABLE patrulha_historico_rotas ENABLE ROW LEVEL SECURITY;

-- Exemplo: Qualquer admin logado pode ver as posições
CREATE POLICY "Admins podem ver as posições" ON viaturas_posicao_atual
    FOR SELECT USING (auth.role() = 'authenticated');

-- Apenas o próprio admin (ou sistema via service_role) pode atualizar sua posição
CREATE POLICY "Admins podem atualizar sua própria posição" ON viaturas_posicao_atual
    FOR ALL USING (auth.uid() = admin_id);
