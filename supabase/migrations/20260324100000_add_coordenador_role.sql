-- Add 'coordenador' to the usuarios.tipo constraint.
-- This role is widely used in the web app but was missing from the CHECK constraint.
ALTER TABLE public.usuarios
    DROP CONSTRAINT IF EXISTS usuarios_tipo_check;

ALTER TABLE public.usuarios
    ADD CONSTRAINT usuarios_tipo_check CHECK (tipo IN ('master', 'coordenador', 'admin', 'assistida', 'operador', 'posto_fixo'));
