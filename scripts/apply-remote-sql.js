import fs from 'node:fs';
import path from 'node:path';
import dns from 'node:dns';
import { Client } from 'pg';

// Necessário para resolver IPv6 primeiro (Supabase)
dns.setDefaultResultOrder('verbatim');

const sqlFile = process.argv[2];
if (!sqlFile) {
  console.error('Uso: node scripts/apply-remote-sql.js <arquivo.sql>');
  process.exit(1);
}

const resolved = path.resolve(sqlFile);
const sql = fs.readFileSync(resolved, 'utf8');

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
  await client.query(sql);
  console.log('SQL aplicado com sucesso:', resolved);
} catch (error) {
  console.error('Falha ao aplicar SQL:', error.message);
  process.exit(1);
} finally {
  await client.end().catch(() => {});
}
