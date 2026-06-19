-- ============================================================
-- Patrulha Alerta — Setup Completo para Supabase
-- Execute este script no SQL Editor do Supabase
-- ============================================================

-- 1. Habilitar Extensões
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pg_trgm";

-- ============================================================
-- 2. CIDADES
-- ============================================================
CREATE TABLE IF NOT EXISTS cidades (
    id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    nome            VARCHAR(255) NOT NULL,
    estado          VARCHAR(2) NOT NULL,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_cidades_estado ON cidades(estado);

-- ============================================================
-- 3. USUARIOS
-- ============================================================
CREATE TABLE IF NOT EXISTS usuarios (
    id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    nome            VARCHAR(255) NOT NULL,
    email           VARCHAR(255) NOT NULL UNIQUE,
    senha_hash      TEXT NOT NULL,
    tipo            VARCHAR(20) NOT NULL DEFAULT 'admin'
                    CHECK (tipo IN ('master', 'admin', 'assistida')),
    cidade_id       UUID REFERENCES cidades(id) ON DELETE SET NULL,
    avatar_url      TEXT,
    fcm_token       TEXT,
    ativo           BOOLEAN NOT NULL DEFAULT true,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_usuarios_email ON usuarios(email);
CREATE INDEX IF NOT EXISTS idx_usuarios_cidade ON usuarios(cidade_id);
CREATE INDEX IF NOT EXISTS idx_usuarios_tipo ON usuarios(tipo);

-- ============================================================
-- 4. ASSISTIDAS
-- ============================================================
CREATE TABLE IF NOT EXISTS assistidas (
    id                      UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    usuario_id              UUID REFERENCES usuarios(id) ON DELETE SET NULL,
    cidade_id               UUID NOT NULL REFERENCES cidades(id) ON DELETE CASCADE,
    nome_completo           VARCHAR(255) NOT NULL,
    cpf                     VARCHAR(14) NOT NULL,
    telefone                VARCHAR(20),
    foto_url                TEXT,
    documento_oficial_url   TEXT,
    endereco                TEXT NOT NULL,
    latitude_residencia     DOUBLE PRECISION NOT NULL,
    longitude_residencia    DOUBLE PRECISION NOT NULL,
    medida_inicio           DATE NOT NULL,
    medida_fim              DATE,
    medida_indeterminada    BOOLEAN NOT NULL DEFAULT false,
    ativa                   BOOLEAN NOT NULL DEFAULT true,
    created_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at              TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_assistidas_cidade ON assistidas(cidade_id);
CREATE INDEX IF NOT EXISTS idx_assistidas_cpf ON assistidas(cpf);
CREATE INDEX IF NOT EXISTS idx_assistidas_ativa ON assistidas(ativa) WHERE ativa = true;

-- ============================================================
-- 5. AGRESSORES
-- ============================================================
CREATE TABLE IF NOT EXISTS agressores (
    id                              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    assistida_id                    UUID NOT NULL REFERENCES assistidas(id) ON DELETE CASCADE,
    cidade_id                       UUID NOT NULL REFERENCES cidades(id) ON DELETE CASCADE,
    nome_completo                   VARCHAR(255),
    cpf                             VARCHAR(14),
    telefone                        VARCHAR(20),
    endereco                        TEXT,
    foto_url                        TEXT,
    possui_medida_restritiva        BOOLEAN NOT NULL DEFAULT false,
    distancia_minima_restricao_metros INTEGER DEFAULT 0,
    nivel_risco                     VARCHAR(20) NOT NULL DEFAULT 'medio'
                                    CHECK (nivel_risco IN ('baixo', 'medio', 'alto', 'critico')),
    observacoes                     TEXT,
    ativo                           BOOLEAN NOT NULL DEFAULT true,
    created_at                      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at                      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_agressores_assistida ON agressores(assistida_id);
CREATE INDEX IF NOT EXISTS idx_agressores_cidade ON agressores(cidade_id);

-- ============================================================
-- 6. ALERTAS SOS
-- ============================================================
CREATE TABLE IF NOT EXISTS alertas_sos (
    id                      UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    assistida_id            UUID NOT NULL REFERENCES assistidas(id) ON DELETE CASCADE,
    cidade_id               UUID NOT NULL REFERENCES cidades(id) ON DELETE CASCADE,
    latitude_inicial        DOUBLE PRECISION NOT NULL,
    longitude_inicial       DOUBLE PRECISION NOT NULL,
    fora_residencia         BOOLEAN NOT NULL DEFAULT false,
    status                  VARCHAR(30) NOT NULL DEFAULT 'ativo'
                            CHECK (status IN ('ativo', 'confirmado', 'em_deslocamento', 'finalizado', 'cancelado')),
    admin_responsavel_id    UUID REFERENCES usuarios(id) ON DELETE SET NULL,
    confirmado_em           TIMESTAMPTZ,
    em_deslocamento_em      TIMESTAMPTZ,
    finalizado_em           TIMESTAMPTZ,
    created_at              TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_alertas_sos_cidade ON alertas_sos(cidade_id);
CREATE INDEX IF NOT EXISTS idx_alertas_sos_status ON alertas_sos(status);
CREATE INDEX IF NOT EXISTS idx_alertas_sos_assistida ON alertas_sos(assistida_id);
CREATE INDEX IF NOT EXISTS idx_alertas_sos_created ON alertas_sos(created_at DESC);

-- ============================================================
-- 7. CHECK-INS DE RONDA
-- ============================================================
CREATE TABLE IF NOT EXISTS checkins_ronda (
    id                      UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    assistida_id            UUID NOT NULL REFERENCES assistidas(id) ON DELETE CASCADE,
    admin_id                UUID NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
    cidade_id               UUID NOT NULL REFERENCES cidades(id) ON DELETE CASCADE,
    data_hora               TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    latitude                DOUBLE PRECISION NOT NULL,
    longitude               DOUBLE PRECISION NOT NULL,
    distancia_residencia    DOUBLE PRECISION NOT NULL,
    created_at              TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_checkins_ronda_assistida ON checkins_ronda(assistida_id);
CREATE INDEX IF NOT EXISTS idx_checkins_ronda_admin ON checkins_ronda(admin_id);
CREATE INDEX IF NOT EXISTS idx_checkins_ronda_cidade ON checkins_ronda(cidade_id);
CREATE INDEX IF NOT EXISTS idx_checkins_ronda_data ON checkins_ronda(data_hora DESC);

-- ============================================================
-- 8. GEOFENCES (Somente Master)
-- ============================================================
CREATE TABLE IF NOT EXISTS geofences (
    id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    cidade_id       UUID NOT NULL REFERENCES cidades(id) ON DELETE CASCADE,
    tipo            VARCHAR(30) NOT NULL
                    CHECK (tipo IN ('zona_agressor', 'area_judicial', 'zona_critica')),
    descricao       TEXT,
    latitude        DOUBLE PRECISION NOT NULL,
    longitude       DOUBLE PRECISION NOT NULL,
    raio_metros     INTEGER NOT NULL DEFAULT 200,
    ativo           BOOLEAN NOT NULL DEFAULT true,
    criado_por      UUID NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_geofences_cidade ON geofences(cidade_id);
CREATE INDEX IF NOT EXISTS idx_geofences_ativo ON geofences(ativo) WHERE ativo = true;

-- ============================================================
-- 9. NOTIFICAÇÕES PERSONALIZADAS
-- ============================================================
CREATE TABLE IF NOT EXISTS notificacoes_personalizadas (
    id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    assistida_id    UUID REFERENCES assistidas(id) ON DELETE SET NULL,
    cidade_id       UUID NOT NULL REFERENCES cidades(id) ON DELETE CASCADE,
    titulo          VARCHAR(255) NOT NULL,
    mensagem        TEXT NOT NULL,
    imagem_url      TEXT,
    tipo            VARCHAR(20) NOT NULL DEFAULT 'sistema'
                    CHECK (tipo IN ('sos', 'medida', 'ronda', 'sistema', 'discreta')),
    prioridade      VARCHAR(20) NOT NULL DEFAULT 'normal'
                    CHECK (prioridade IN ('baixa', 'normal', 'alta', 'urgente')),
    status          VARCHAR(20) NOT NULL DEFAULT 'pendente'
                    CHECK (status IN ('pendente', 'enviada', 'entregue', 'lida', 'falha')),
    enviada_por     UUID NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
    agendada_para   TIMESTAMPTZ,
    enviada_em      TIMESTAMPTZ,
    entregue_em     TIMESTAMPTZ,
    lida_em         TIMESTAMPTZ,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_notificacoes_cidade ON notificacoes_personalizadas(cidade_id);
CREATE INDEX IF NOT EXISTS idx_notificacoes_assistida ON notificacoes_personalizadas(assistida_id);
CREATE INDEX IF NOT EXISTS idx_notificacoes_status ON notificacoes_personalizadas(status);

-- ============================================================
-- 10. ROTAS DE RONDA
-- ============================================================
CREATE TABLE IF NOT EXISTS rotas_ronda (
    id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    admin_id        UUID NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
    cidade_id       UUID NOT NULL REFERENCES cidades(id) ON DELETE CASCADE,
    assistidas_ids  UUID[] NOT NULL DEFAULT '{}',
    waypoints       JSONB NOT NULL DEFAULT '[]',
    status          VARCHAR(20) NOT NULL DEFAULT 'pendente'
                    CHECK (status IN ('pendente', 'ativa', 'finalizada')),
    iniciada_em     TIMESTAMPTZ,
    finalizada_em   TIMESTAMPTZ,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_rotas_ronda_admin ON rotas_ronda(admin_id);
CREATE INDEX IF NOT EXISTS idx_rotas_ronda_cidade ON rotas_ronda(cidade_id);

-- ============================================================
-- 11. PUSH SUBSCRIPTIONS
-- ============================================================
CREATE TABLE IF NOT EXISTS push_subscriptions (
    id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    usuario_id      UUID NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
    cidade_id       UUID REFERENCES cidades(id),
    endpoint        TEXT NOT NULL,
    p256dh          TEXT NOT NULL,
    auth            TEXT NOT NULL,
    ativo           BOOLEAN NOT NULL DEFAULT true,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_push_subs_usuario ON push_subscriptions(usuario_id);
CREATE INDEX IF NOT EXISTS idx_push_subs_cidade ON push_subscriptions(cidade_id);

-- ============================================================
-- 12. FUNÇÕES AUXILIARES
-- ============================================================

-- Função para extrair cidade_id do JWT
CREATE OR REPLACE FUNCTION public.get_cidade_id()
RETURNS UUID AS $$
  SELECT COALESCE(
    (current_setting('request.jwt.claims', true)::json->>'cidade_id')::uuid,
    (current_setting('request.jwt.claims', true)::json->'app_metadata'->>'cidade_id')::uuid
  );
$$ LANGUAGE sql STABLE SECURITY DEFINER;

-- Função para extrair role do JWT
CREATE OR REPLACE FUNCTION public.get_user_role()
RETURNS TEXT AS $$
  SELECT COALESCE(
    current_setting('request.jwt.claims', true)::json->>'role',
    current_setting('request.jwt.claims', true)::json->'app_metadata'->>'role',
    'anon'
  );
$$ LANGUAGE sql STABLE SECURITY DEFINER;

-- Função para extrair user_id do JWT
CREATE OR REPLACE FUNCTION public.get_user_id()
RETURNS UUID AS $$
  SELECT COALESCE(
    (current_setting('request.jwt.claims', true)::json->>'sub')::uuid,
    (current_setting('request.jwt.claims', true)::json->>'user_id')::uuid
  );
$$ LANGUAGE sql STABLE SECURITY DEFINER;

-- Trigger updated_at
CREATE OR REPLACE FUNCTION update_updated_at_column()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Aplicar trigger
DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOR tbl IN
    SELECT unnest(ARRAY[
      'usuarios', 'assistidas', 'agressores'
    ])
  LOOP
    EXECUTE format(
      'DROP TRIGGER IF EXISTS trg_updated_at ON %I; CREATE TRIGGER trg_updated_at BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();',
      tbl, tbl
    );
  END LOOP;
END $$;

-- ============================================================
-- 13. RLS (Row Level Security)
-- ============================================================

-- CIDADES
ALTER TABLE cidades ENABLE ROW LEVEL SECURITY;
CREATE POLICY "cidades_select_all" ON cidades FOR SELECT TO authenticated USING (true);
CREATE POLICY "cidades_insert_master" ON cidades FOR INSERT TO authenticated
  WITH CHECK (public.get_user_role() = 'master');
CREATE POLICY "cidades_update_master" ON cidades FOR UPDATE TO authenticated
  USING (public.get_user_role() = 'master');
CREATE POLICY "cidades_delete_master" ON cidades FOR DELETE TO authenticated
  USING (public.get_user_role() = 'master');

-- USUARIOS
ALTER TABLE usuarios ENABLE ROW LEVEL SECURITY;
CREATE POLICY "usuarios_select" ON usuarios FOR SELECT TO authenticated
  USING (
    public.get_user_role() = 'master'
    OR cidade_id = public.get_cidade_id()
    OR id = public.get_user_id()
  );
CREATE POLICY "usuarios_insert" ON usuarios FOR INSERT TO authenticated
  WITH CHECK (public.get_user_role() IN ('master', 'admin'));
CREATE POLICY "usuarios_update" ON usuarios FOR UPDATE TO authenticated
  USING (
    public.get_user_role() = 'master'
    OR id = public.get_user_id()
  );

-- ASSISTIDAS
ALTER TABLE assistidas ENABLE ROW LEVEL SECURITY;
CREATE POLICY "assistidas_select" ON assistidas FOR SELECT TO authenticated
  USING (
    public.get_user_role() = 'master'
    OR cidade_id = public.get_cidade_id()
  );
CREATE POLICY "assistidas_insert" ON assistidas FOR INSERT TO authenticated
  WITH CHECK (public.get_user_role() IN ('master', 'admin'));
CREATE POLICY "assistidas_update" ON assistidas FOR UPDATE TO authenticated
  USING (public.get_user_role() IN ('master', 'admin'));

-- AGRESSORES
ALTER TABLE agressores ENABLE ROW LEVEL SECURITY;
CREATE POLICY "agressores_select" ON agressores FOR SELECT TO authenticated
  USING (
    public.get_user_role() = 'master'
    OR cidade_id = public.get_cidade_id()
  );
CREATE POLICY "agressores_insert" ON agressores FOR INSERT TO authenticated
  WITH CHECK (public.get_user_role() IN ('master', 'admin'));
CREATE POLICY "agressores_update" ON agressores FOR UPDATE TO authenticated
  USING (public.get_user_role() IN ('master', 'admin'));

-- ALERTAS SOS
ALTER TABLE alertas_sos ENABLE ROW LEVEL SECURITY;
CREATE POLICY "alertas_sos_select" ON alertas_sos FOR SELECT TO authenticated
  USING (
    public.get_user_role() = 'master'
    OR cidade_id = public.get_cidade_id()
  );
CREATE POLICY "alertas_sos_insert" ON alertas_sos FOR INSERT TO authenticated
  WITH CHECK (true);
CREATE POLICY "alertas_sos_update" ON alertas_sos FOR UPDATE TO authenticated
  USING (
    public.get_user_role() IN ('master', 'admin')
  );

-- CHECKINS_RONDA
ALTER TABLE checkins_ronda ENABLE ROW LEVEL SECURITY;
CREATE POLICY "checkins_select" ON checkins_ronda FOR SELECT TO authenticated
  USING (
    public.get_user_role() = 'master'
    OR cidade_id = public.get_cidade_id()
  );
CREATE POLICY "checkins_insert" ON checkins_ronda FOR INSERT TO authenticated
  WITH CHECK (admin_id = public.get_user_id());

-- GEOFENCES (Somente Master!)
ALTER TABLE geofences ENABLE ROW LEVEL SECURITY;
CREATE POLICY "geofences_select_master" ON geofences FOR SELECT TO authenticated
  USING (public.get_user_role() = 'master');
CREATE POLICY "geofences_insert_master" ON geofences FOR INSERT TO authenticated
  WITH CHECK (public.get_user_role() = 'master');
CREATE POLICY "geofences_update_master" ON geofences FOR UPDATE TO authenticated
  USING (public.get_user_role() = 'master');
CREATE POLICY "geofences_delete_master" ON geofences FOR DELETE TO authenticated
  USING (public.get_user_role() = 'master');

-- NOTIFICAÇÕES
ALTER TABLE notificacoes_personalizadas ENABLE ROW LEVEL SECURITY;
CREATE POLICY "notificacoes_select" ON notificacoes_personalizadas FOR SELECT TO authenticated
  USING (
    public.get_user_role() = 'master'
    OR cidade_id = public.get_cidade_id()
  );
CREATE POLICY "notificacoes_insert" ON notificacoes_personalizadas FOR INSERT TO authenticated
  WITH CHECK (public.get_user_role() IN ('master', 'admin'));

-- ROTAS RONDA
ALTER TABLE rotas_ronda ENABLE ROW LEVEL SECURITY;
CREATE POLICY "rotas_select" ON rotas_ronda FOR SELECT TO authenticated
  USING (
    public.get_user_role() = 'master'
    OR admin_id = public.get_user_id()
  );
CREATE POLICY "rotas_insert" ON rotas_ronda FOR INSERT TO authenticated
  WITH CHECK (public.get_user_role() IN ('master', 'admin'));

-- ============================================================
-- 14. FUNÇÃO HAVERSINE (Cálculo de distância)
-- ============================================================
CREATE OR REPLACE FUNCTION haversine_distance(
  lat1 DOUBLE PRECISION,
  lon1 DOUBLE PRECISION,
  lat2 DOUBLE PRECISION,
  lon2 DOUBLE PRECISION
)
RETURNS DOUBLE PRECISION AS $$
DECLARE
  R CONSTANT DOUBLE PRECISION := 6371000; -- raio da Terra em metros
  dlat DOUBLE PRECISION;
  dlon DOUBLE PRECISION;
  a DOUBLE PRECISION;
  c DOUBLE PRECISION;
BEGIN
  dlat := RADIANS(lat2 - lat1);
  dlon := RADIANS(lon2 - lon1);
  a := SIN(dlat/2) * SIN(dlat/2) + COS(RADIANS(lat1)) * COS(RADIANS(lat2)) * SIN(dlon/2) * SIN(dlon/2);
  c := 2 * ATAN2(SQRT(a), SQRT(1-a));
  RETURN R * c;
END;
$$ LANGUAGE plpgsql IMMUTABLE;

-- ============================================================
-- 15. INSERIR USUÁRIO MASTER INICIAL
-- ============================================================
-- Nota: A senha deve ser configurada via Supabase Auth.
-- Este insert é apenas referência, o hash real é feito pelo Supabase.
-- Email: configurado via variável de ambiente MASTER_EMAIL
-- Senha: configurada via variável de ambiente MASTER_PASSWORD (NUNCA commitar senhas no código)

-- IMPORTANTE: Crie o usuário pelo painel do Supabase Auth primeiro,
-- depois insira o registro na tabela usuarios com o mesmo UUID.
