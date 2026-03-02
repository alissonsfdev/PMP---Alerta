-- Habilitar acesso público para leitura das fotos
CREATE POLICY "Fotos Public Access"
ON storage.objects FOR SELECT
USING ( bucket_id = 'fotos' );

-- Permitir inserção de fotos para usuários autenticados (admin/master)
CREATE POLICY "Fotos Auth Insert"
ON storage.objects FOR INSERT
TO authenticated
WITH CHECK ( bucket_id = 'fotos' );

-- Permitir atualização
CREATE POLICY "Fotos Auth Update"
ON storage.objects FOR UPDATE
TO authenticated
USING ( bucket_id = 'fotos' );

-- Permitir exclusão
CREATE POLICY "Fotos Auth Delete"
ON storage.objects FOR DELETE
TO authenticated
USING ( bucket_id = 'fotos' );
