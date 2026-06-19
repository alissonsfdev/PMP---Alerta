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

  // 1. Check outbox
  const outbox = await client.query(`
    SELECT id, event_type, titulo, status, attempts, last_error, sent_at, created_at, updated_at
    FROM push_notification_outbox
    ORDER BY created_at DESC
    LIMIT 5
  `);
  console.log('=== OUTBOX (últimos 5) ===');
  console.log(JSON.stringify(outbox.rows, null, 2));

  // 2. Check delivery logs
  const logs = await client.query(`
    SELECT id, outbox_id, usuario_id, provider_message_id, attempt, status, error_message, created_at
    FROM push_notification_delivery_logs
    ORDER BY created_at DESC
    LIMIT 10
  `);
  console.log('\n=== DELIVERY LOGS (últimos 10) ===');
  console.log(JSON.stringify(logs.rows, null, 2));

  // 3. Check device tokens
  const tokens = await client.query(`
    SELECT id, usuario_id, device_platform, ativo, created_at
    FROM push_device_tokens
    ORDER BY created_at DESC
    LIMIT 10
  `);
  console.log('\n=== DEVICE TOKENS ===');
  console.log(JSON.stringify(tokens.rows, null, 2));

} catch (error) {
  console.error('Erro:', error.message);
  process.exit(1);
} finally {
  await client.end().catch(() => {});
}
