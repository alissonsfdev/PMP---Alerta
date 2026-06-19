import { Client } from 'pg';

const client = new Client({
  host: process.env.PGHOST,
  port: Number(process.env.PGPORT || '5432'),
  user: process.env.PGUSER,
  password: process.env.PGPASSWORD,
  database: process.env.PGDATABASE || 'postgres',
  ssl: { rejectUnauthorized: false },
});

try {
  await client.connect();

  // 1. Cron job
  const cronResult = await client.query(
    "SELECT jobid, jobname, schedule, active FROM cron.job WHERE jobname LIKE 'push_%'"
  );
  console.log('\n=== CRON JOBS ===');
  console.log(JSON.stringify(cronResult.rows, null, 2));

  // 2. Tables
  const tablesResult = await client.query(`
    SELECT table_name FROM information_schema.tables 
    WHERE table_schema = 'public' 
    AND (table_name LIKE 'push_%' OR table_name = 'notification_config')
    ORDER BY table_name
  `);
  console.log('\n=== TABELAS PUSH ===');
  console.log(tablesResult.rows.map(r => r.table_name).join(', '));

  // 3. Contagens
  const counts = [
    'push_device_tokens',
    'push_notification_outbox',
    'push_notification_delivery_logs',
    'notification_config',
  ];
  console.log('\n=== CONTAGENS ===');
  for (const table of counts) {
    const r = await client.query(`SELECT count(*)::int as total FROM ${table}`);
    console.log(`  ${table}: ${r.rows[0].total}`);
  }

  // 4. Functions
  const funcsResult = await client.query(`
    SELECT routine_name FROM information_schema.routines 
    WHERE routine_schema = 'public' 
    AND (routine_name LIKE 'push_%' OR routine_name LIKE 'register_push%' 
         OR routine_name LIKE 'revoke_push%' OR routine_name LIKE 'queue_push%'
         OR routine_name LIKE 'enqueue_%' OR routine_name LIKE 'list_push%'
         OR routine_name LIKE 'request_push%')
    ORDER BY routine_name
  `);
  console.log('\n=== FUNÇOES PUSH ===');
  console.log(funcsResult.rows.map(r => r.routine_name).join(', '));

  // 5. Triggers
  const triggersResult = await client.query(`
    SELECT trigger_name, event_object_table, action_timing, event_manipulation 
    FROM information_schema.triggers 
    WHERE trigger_schema = 'public' 
    AND trigger_name LIKE 'trg_%'
    ORDER BY trigger_name
  `);
  console.log('\n=== TRIGGERS ===');
  console.log(JSON.stringify(triggersResult.rows, null, 2));

  // 6. RLS policies
  const policiesResult = await client.query(`
    SELECT tablename, policyname FROM pg_policies 
    WHERE schemaname = 'public' 
    AND (tablename LIKE 'push_%' OR tablename = 'notification_config')
    ORDER BY tablename, policyname
  `);
  console.log('\n=== RLS POLICIES ===');
  for (const p of policiesResult.rows) {
    console.log(`  ${p.tablename}: ${p.policyname}`);
  }

  // 7. Recent cron execution logs
  const cronLogsResult = await client.query(`
    SELECT jobid, job_pid, status, return_message, start_time, end_time
    FROM cron.job_run_details 
    WHERE jobid IN (SELECT jobid FROM cron.job WHERE jobname LIKE 'push_%')
    ORDER BY start_time DESC LIMIT 5
  `);
  console.log('\n=== ÚLTIMAS 5 EXECUÇÕES DO CRON ===');
  console.log(JSON.stringify(cronLogsResult.rows, null, 2));

  console.log('\n✓ Verificação completa!');
} catch (error) {
  console.error('Erro:', error.message);
  process.exit(1);
} finally {
  await client.end().catch(() => {});
}
