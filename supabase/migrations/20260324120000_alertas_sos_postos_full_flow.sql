-- Add missing columns to alertas_sos_postos for full SOS flow parity with alertas_sos
ALTER TABLE public.alertas_sos_postos
  ADD COLUMN IF NOT EXISTS relatorio TEXT,
  ADD COLUMN IF NOT EXISTS confirmado_em TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS em_deslocamento_em TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS finalizado_em TIMESTAMPTZ;
