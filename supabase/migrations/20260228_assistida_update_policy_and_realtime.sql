-- Permitir que a própria assistida atualize seus dados (como as colunas temp_latitude)
CREATE POLICY "assistidas_update_self"
    ON public.assistidas
    FOR UPDATE
    USING (auth.uid() = usuario_id)
    WITH CHECK (auth.uid() = usuario_id);

-- Ativar Realtime para assistidas e alertas_sos para refletir instantaneamente
ALTER PUBLICATION supabase_realtime ADD TABLE assistidas;
ALTER PUBLICATION supabase_realtime ADD TABLE alertas_sos;
