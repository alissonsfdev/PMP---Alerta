-- Permite que usuários master ou coordenadores encerrem patrulhas de outros admins
CREATE POLICY "admin_loc_master_update" ON public.admin_locations
    FOR UPDATE
    TO authenticated
    USING (
        EXISTS (
            SELECT 1 FROM public.usuarios 
            WHERE id = auth.uid() AND tipo IN ('master', 'coordenador')
        )
    );
