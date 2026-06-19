-- Corrige o CHECK do campo tipo para aceitar 'operador'
ALTER TABLE public.usuarios 
    DROP CONSTRAINT IF EXISTS usuarios_tipo_check;
ALTER TABLE public.usuarios 
    ADD CONSTRAINT usuarios_tipo_check CHECK (tipo IN ('master', 'admin', 'assistida', 'operador'));
