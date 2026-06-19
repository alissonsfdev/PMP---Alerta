-- ============================================================
-- Migration: Bloqueio de inserções por cidade + DELETE policy para assistidas
-- ============================================================

-- 1. Coluna de bloqueio na tabela cidades
ALTER TABLE cidades ADD COLUMN IF NOT EXISTS bloqueada BOOLEAN NOT NULL DEFAULT FALSE;

COMMENT ON COLUMN cidades.bloqueada IS 'Quando TRUE, impede inserções de novos dados nesta cidade';

-- 2. DELETE policy para assistidas (corrige bug onde delete parecia funcionar mas não executava)
DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE tablename = 'assistidas' AND policyname = 'assistidas_delete'
  ) THEN
    CREATE POLICY "assistidas_delete" ON assistidas FOR DELETE TO authenticated
      USING (public.get_user_role() IN ('master', 'admin'));
  END IF;
END $$;

-- 3. DELETE policy para agressores (mesmo caso)
DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE tablename = 'agressores' AND policyname = 'agressores_delete'
  ) THEN
    CREATE POLICY "agressores_delete" ON agressores FOR DELETE TO authenticated
      USING (public.get_user_role() IN ('master', 'admin'));
  END IF;
END $$;

-- 4. UPDATE policy para cidades (permitir master alterar bloqueada)
-- Já existe cidades_update_master, mas recriar se necessário
DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE tablename = 'cidades' AND policyname = 'cidades_update_master'
  ) THEN
    CREATE POLICY "cidades_update_master" ON cidades FOR UPDATE TO authenticated
      USING (public.get_user_role() = 'master');
  END IF;
END $$;
