-- Add 'modo' column to rotas_ronda so we know if patrol is assistidas or postos_fixos
ALTER TABLE public.rotas_ronda
    ADD COLUMN IF NOT EXISTS modo TEXT NOT NULL DEFAULT 'assistidas';

-- Make assistida_id nullable in patrulha_fila so we can store postos too
ALTER TABLE public.patrulha_fila
    ALTER COLUMN assistida_id DROP NOT NULL;

-- Add posto_id column for posto_fixo patrol entries
ALTER TABLE public.patrulha_fila
    ADD COLUMN IF NOT EXISTS posto_id UUID REFERENCES public.postos_fixos(id) ON DELETE CASCADE;

-- Ensure at least one of assistida_id or posto_id is set
ALTER TABLE public.patrulha_fila
    DROP CONSTRAINT IF EXISTS patrulha_fila_target_check;
ALTER TABLE public.patrulha_fila
    ADD CONSTRAINT patrulha_fila_target_check
    CHECK (assistida_id IS NOT NULL OR posto_id IS NOT NULL);

-- Drop old unique constraint and create a more flexible one
ALTER TABLE public.patrulha_fila
    DROP CONSTRAINT IF EXISTS patrulha_fila_rota_id_assistida_id_key;

CREATE UNIQUE INDEX IF NOT EXISTS idx_patrulha_fila_rota_assistida
    ON public.patrulha_fila(rota_id, assistida_id)
    WHERE assistida_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_patrulha_fila_rota_posto
    ON public.patrulha_fila(rota_id, posto_id)
    WHERE posto_id IS NOT NULL;

-- Index for efficient queries
CREATE INDEX IF NOT EXISTS idx_patrulha_fila_posto ON public.patrulha_fila(posto_id)
    WHERE posto_id IS NOT NULL;
