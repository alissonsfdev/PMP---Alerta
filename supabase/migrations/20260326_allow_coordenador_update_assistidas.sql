-- ============================================================
-- Migration: Permitir coordenador atualizar assistidas (campo ativa)
-- O coordenador pode ativar/desativar assistidas da sua cidade
-- para incluir/excluir da patrulha.
-- ============================================================

-- Drop policy antiga (criada no supabase-setup.sql como assistidas_update)
DROP POLICY IF EXISTS "assistidas_update" ON public.assistidas;

-- Recriar com suporte a coordenador (scoped por cidade)
CREATE POLICY "assistidas_update" ON public.assistidas
    FOR UPDATE TO authenticated
    USING (
        auth.uid() = usuario_id
        OR EXISTS (
            SELECT 1
            FROM public.usuarios me
            WHERE me.id = auth.uid()
              AND me.tipo IN ('master', 'admin', 'coordenador')
              AND (me.tipo = 'master' OR me.cidade_id = assistidas.cidade_id)
        )
    )
    WITH CHECK (
        auth.uid() = usuario_id
        OR EXISTS (
            SELECT 1
            FROM public.usuarios me
            WHERE me.id = auth.uid()
              AND me.tipo IN ('master', 'admin', 'coordenador')
              AND (me.tipo = 'master' OR me.cidade_id = assistidas.cidade_id)
        )
    );
