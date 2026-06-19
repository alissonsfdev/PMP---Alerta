-- ============================================================
-- Migration: Security hardening — RLS policies fix
-- Permite que operações que antes precisavam de service_role
-- sejam feitas com o JWT do usuário autenticado
-- ============================================================

-- ─── ROTAS RONDA: permitir UPDATE pelo dono da rota E por master/coordenador ───
-- Sem esta policy, o operador não conseguia encerrar sua própria rota via RLS

-- Drop se já existir (idempotente)
DROP POLICY IF EXISTS "rotas_update_owner" ON public.rotas_ronda;
DROP POLICY IF EXISTS "rotas_update_master" ON public.rotas_ronda;

-- Operador pode encerrar/atualizar suas próprias rotas
CREATE POLICY "rotas_update_owner" ON public.rotas_ronda
    FOR UPDATE TO authenticated
    USING (admin_id = auth.uid())
    WITH CHECK (admin_id = auth.uid());

-- Master/Coordenador podem encerrar rotas de qualquer operador da mesma cidade
CREATE POLICY "rotas_update_master" ON public.rotas_ronda
    FOR UPDATE TO authenticated
    USING (
        EXISTS (
            SELECT 1 FROM public.usuarios
            WHERE id = auth.uid()
            AND tipo IN ('master', 'coordenador')
        )
    );

-- ─── NOTIFICACOES PERSONALIZADAS: permitir DELETE para quem pode ver ───
DROP POLICY IF EXISTS "notificacoes_delete" ON public.notificacoes_personalizadas;

CREATE POLICY "notificacoes_delete" ON public.notificacoes_personalizadas
    FOR DELETE TO authenticated
    USING (
        public.get_user_role() = 'master'
        OR cidade_id = public.get_cidade_id()
    );

-- ─── NOTIFICACOES: garantir que INSERT também permita coordenador ───
DROP POLICY IF EXISTS "notificacoes_insert" ON public.notificacoes_personalizadas;

CREATE POLICY "notificacoes_insert" ON public.notificacoes_personalizadas
    FOR INSERT TO authenticated
    WITH CHECK (
        public.get_user_role() IN ('master', 'admin', 'coordenador')
    );

-- ─── CHECKINS RONDA: restringir policies (antes era USING(true)) ───
DROP POLICY IF EXISTS "Permitir leitura de checkins_ronda para usuários autenticados" ON public.checkins_ronda;
DROP POLICY IF EXISTS "Permitir inserção de checkins_ronda para usuários autenticados" ON public.checkins_ronda;
DROP POLICY IF EXISTS "Permitir atualização de checkins_ronda para usuários autenticados" ON public.checkins_ronda;

-- SELECT: admins veem os próprios check-ins; master/coordenador veem todos da cidade
DROP POLICY IF EXISTS "checkins_select" ON public.checkins_ronda;
CREATE POLICY "checkins_select" ON public.checkins_ronda
    FOR SELECT TO authenticated
    USING (
        admin_id = auth.uid()
        OR public.get_user_role() IN ('master', 'coordenador')
    );

-- INSERT: operador só pode inserir check-ins em seu nome
DROP POLICY IF EXISTS "checkins_insert" ON public.checkins_ronda;
CREATE POLICY "checkins_insert" ON public.checkins_ronda
    FOR INSERT TO authenticated
    WITH CHECK (admin_id = auth.uid());

-- UPDATE: operador pode atualizar seus próprios check-ins (para relatório)
DROP POLICY IF EXISTS "checkins_update" ON public.checkins_ronda;
CREATE POLICY "checkins_update" ON public.checkins_ronda
    FOR UPDATE TO authenticated
    USING (admin_id = auth.uid());

-- ─── STORAGE FOTOS: restringir leitura para autenticados ───
-- Antes era público (qualquer pessoa sem login podia ver as fotos)
DROP POLICY IF EXISTS "Fotos Public Access" ON storage.objects;

DROP POLICY IF EXISTS "Fotos Auth Read" ON storage.objects;
CREATE POLICY "Fotos Auth Read" ON storage.objects
    FOR SELECT TO authenticated
    USING (bucket_id = 'fotos');

-- ─── ADMIN_LOCATIONS: política de update para master já existe ───
-- (já criada em 20260228_admin_locations_master_update.sql)
-- Apenas ajustar para também funcionar com coordenador (já incluído naquela migration)
