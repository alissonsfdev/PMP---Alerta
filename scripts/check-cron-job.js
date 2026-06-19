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
  const { rows } = await client.query("select jobid, jobname, schedule, active from cron.job where jobname = 'push_dispatcher_every_minute'");
  console.log(JSON.stringify(rows, null, 2));
} catch (error) {
  console.error(error.message);
  process.exit(1);
} finally {
  await client.end().catch(() => {});
}
