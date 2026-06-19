import { Client } from 'pg';
import { existsSync, readFileSync } from 'fs';
import { join } from 'path';

const envFiles = ['.env.local', '.env'];
for (const name of envFiles) {
  const filePath = join(process.cwd(), name);
  if (!existsSync(filePath)) continue;
  const content = readFileSync(filePath, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const idx = line.indexOf('=');
    if (idx < 1) continue;
    const key = line.slice(0, idx).trim();
    let value = line.slice(idx + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (!process.env[key]) process.env[key] = value;
  }
}

const client = new Client({
  host: process.env.PGHOST,
  port: Number(process.env.PGPORT || '5432'),
  user: process.env.PGUSER,
  password: process.env.PGPASSWORD,
  database: process.env.PGDATABASE || 'postgres',
  ssl: { rejectUnauthorized: false },
});

const queries = [
  `
  ALTER TABLE public.visitas_agendadas
      ADD COLUMN IF NOT EXISTS hora_programada time without time zone;

  UPDATE public.visitas_agendadas
  SET hora_programada = COALESCE(hora_programada, (data_programada::time))
  WHERE data_programada IS NOT NULL;
  `,
  `
  CREATE OR REPLACE FUNCTION public.tg_queue_visit_notifications()
  RETURNS TRIGGER
  LANGUAGE plpgsql
  SECURITY DEFINER
  AS $$
  DECLARE
      v_nome TEXT;
      v_key TEXT;
  BEGIN
      SELECT nome_completo INTO v_nome
      FROM public.assistidas
      WHERE id = NEW.assistida_id;

      IF TG_OP = 'INSERT' THEN
          v_key := 'visita:new:assistida:' || NEW.id::TEXT;

          PERFORM public.queue_push_notification(
              'visita_agendada',
              'Visita agendada',
              'Você tem uma visita agendada para ' || to_char(NEW.data_programada::TIMESTAMPTZ, 'DD/MM/YYYY') || ' às ' || to_char(NEW.data_programada::TIMESTAMPTZ, 'HH24:MI') || '.',
              NEW.cidade_id,
              NEW.assistida_id,
              ARRAY['assistida'],
              NULL,
              '/minhas-visitas',
              jsonb_build_object('visita_id', NEW.id, 'assistida_id', NEW.assistida_id, 'assistida_nome', COALESCE(v_nome, 'assistida')),
              'normal',
              NOW(),
              v_key
          );
      END IF;

      RETURN NEW;
  END;
  $$;

  DO $$
  BEGIN
      IF to_regclass('public.visitas_agendadas') IS NOT NULL THEN
          EXECUTE 'DROP TRIGGER IF EXISTS trg_queue_visit_notifications ON public.visitas_agendadas';
          EXECUTE 'CREATE TRIGGER trg_queue_visit_notifications AFTER INSERT ON public.visitas_agendadas FOR EACH ROW EXECUTE FUNCTION public.tg_queue_visit_notifications()';
      END IF;
  END $$;
  `,
];

try {
  await client.connect();
  for (const query of queries) {
    await client.query(query);
  }
  console.log('Migrações de visita aplicadas com sucesso.');
} catch (error) {
  console.error('Falha ao aplicar migrações de visita:', error?.message || error);
  if (error?.code) console.error('Código:', error.code);
  if (error?.detail) console.error('Detalhe:', error.detail);
  if (error?.hint) console.error('Hint:', error.hint);
  if (error?.stack) console.error(error.stack);
  process.exit(1);
} finally {
  await client.end().catch(() => {});
}
