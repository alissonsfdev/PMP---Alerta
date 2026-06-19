-- ============================================================
-- MIGRAÇÃO: Hardening RLS (pausas, configs e posições)
-- Objetivo: remover policies permissivas (USING/WITH CHECK true)
-- sem quebrar os fluxos atuais do app.
-- ============================================================

-- ─────────────────────────────────────────────────────────────
-- 1) patrulha_pausas
-- ─────────────────────────────────────────────────────────────
DO $$
BEGIN
  IF to_regclass('public.patrulha_pausas') IS NOT NULL THEN
    EXECUTE 'ALTER TABLE public.patrulha_pausas ENABLE ROW LEVEL SECURITY';

    EXECUTE 'DROP POLICY IF EXISTS "Permitir leitura de pausas para usuários autenticados" ON public.patrulha_pausas';
    EXECUTE 'DROP POLICY IF EXISTS "Permitir inserção de pausas para usuários autenticados" ON public.patrulha_pausas';
    EXECUTE 'DROP POLICY IF EXISTS "Permitir atualização de pausas para usuários autenticados" ON public.patrulha_pausas';

    EXECUTE 'DROP POLICY IF EXISTS "patrulha_pausas_select" ON public.patrulha_pausas';
    EXECUTE 'DROP POLICY IF EXISTS "patrulha_pausas_insert" ON public.patrulha_pausas';
    EXECUTE 'DROP POLICY IF EXISTS "patrulha_pausas_update" ON public.patrulha_pausas';

    EXECUTE $sql$
      CREATE POLICY "patrulha_pausas_select" ON public.patrulha_pausas
        FOR SELECT TO authenticated
        USING (
          admin_id = auth.uid()
          OR public.get_user_role() = 'master'
          OR (
            public.get_user_role() IN ('coordenador', 'admin')
            AND EXISTS (
              SELECT 1
              FROM public.usuarios me
              JOIN public.usuarios u ON u.id = public.patrulha_pausas.admin_id
              WHERE me.id = auth.uid()
                AND u.cidade_id = me.cidade_id
            )
          )
        )
    $sql$;

    EXECUTE 'CREATE POLICY "patrulha_pausas_insert" ON public.patrulha_pausas FOR INSERT TO authenticated WITH CHECK (admin_id = auth.uid())';
    EXECUTE 'CREATE POLICY "patrulha_pausas_update" ON public.patrulha_pausas FOR UPDATE TO authenticated USING (admin_id = auth.uid()) WITH CHECK (admin_id = auth.uid())';
  END IF;
END $$;

-- ─────────────────────────────────────────────────────────────
-- 2) configuracao_rondas
-- ─────────────────────────────────────────────────────────────
DO $$
BEGIN
  IF to_regclass('public.configuracao_rondas') IS NOT NULL THEN
    EXECUTE 'ALTER TABLE public.configuracao_rondas ENABLE ROW LEVEL SECURITY';

    EXECUTE 'DROP POLICY IF EXISTS "config_select" ON public.configuracao_rondas';
    EXECUTE 'DROP POLICY IF EXISTS "config_insert" ON public.configuracao_rondas';
    EXECUTE 'DROP POLICY IF EXISTS "config_update" ON public.configuracao_rondas';

    EXECUTE $sql$
      CREATE POLICY "config_select" ON public.configuracao_rondas
        FOR SELECT TO authenticated
        USING (
          public.get_user_role() = 'master'
          OR cidade_id = public.get_cidade_id()
        )
    $sql$;

    EXECUTE $sql$
      CREATE POLICY "config_insert" ON public.configuracao_rondas
        FOR INSERT TO authenticated
        WITH CHECK (
          public.get_user_role() = 'master'
          OR (
            public.get_user_role() = 'coordenador'
            AND cidade_id = public.get_cidade_id()
          )
        )
    $sql$;

    EXECUTE $sql$
      CREATE POLICY "config_update" ON public.configuracao_rondas
        FOR UPDATE TO authenticated
        USING (
          public.get_user_role() = 'master'
          OR (
            public.get_user_role() = 'coordenador'
            AND cidade_id = public.get_cidade_id()
          )
        )
        WITH CHECK (
          public.get_user_role() = 'master'
          OR (
            public.get_user_role() = 'coordenador'
            AND cidade_id = public.get_cidade_id()
          )
        )
    $sql$;
  END IF;
END $$;

-- ─────────────────────────────────────────────────────────────
-- 3) viaturas_posicao_atual
-- ─────────────────────────────────────────────────────────────
DO $$
BEGIN
  IF to_regclass('public.viaturas_posicao_atual') IS NOT NULL THEN
    EXECUTE 'ALTER TABLE public.viaturas_posicao_atual ENABLE ROW LEVEL SECURITY';

    EXECUTE 'DROP POLICY IF EXISTS "Admins podem ver as posições" ON public.viaturas_posicao_atual';
    EXECUTE 'DROP POLICY IF EXISTS "Admins podem atualizar sua própria posição" ON public.viaturas_posicao_atual';

    EXECUTE 'DROP POLICY IF EXISTS "viaturas_posicao_select" ON public.viaturas_posicao_atual';
    EXECUTE 'DROP POLICY IF EXISTS "viaturas_posicao_insert_own" ON public.viaturas_posicao_atual';
    EXECUTE 'DROP POLICY IF EXISTS "viaturas_posicao_update_own" ON public.viaturas_posicao_atual';
    EXECUTE 'DROP POLICY IF EXISTS "viaturas_posicao_delete_own" ON public.viaturas_posicao_atual';

    EXECUTE $sql$
      CREATE POLICY "viaturas_posicao_select" ON public.viaturas_posicao_atual
        FOR SELECT TO authenticated
        USING (
          public.get_user_role() = 'master'
          OR (
            public.get_user_role() IN ('coordenador', 'admin', 'operador')
            AND EXISTS (
              SELECT 1
              FROM public.usuarios me
              JOIN public.usuarios u ON u.id = public.viaturas_posicao_atual.admin_id
              WHERE me.id = auth.uid()
                AND u.cidade_id = me.cidade_id
            )
          )
        )
    $sql$;

    EXECUTE 'CREATE POLICY "viaturas_posicao_insert_own" ON public.viaturas_posicao_atual FOR INSERT TO authenticated WITH CHECK (admin_id = auth.uid())';
    EXECUTE 'CREATE POLICY "viaturas_posicao_update_own" ON public.viaturas_posicao_atual FOR UPDATE TO authenticated USING (admin_id = auth.uid()) WITH CHECK (admin_id = auth.uid())';
    EXECUTE 'CREATE POLICY "viaturas_posicao_delete_own" ON public.viaturas_posicao_atual FOR DELETE TO authenticated USING (admin_id = auth.uid())';
  END IF;
END $$;
