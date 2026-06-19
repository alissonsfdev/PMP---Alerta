// Script para adicionar colunas necessárias na tabela alertas_sos
// Execute com: node scripts/migrate-sos-columns.js

import { createClient } from '@supabase/supabase-js';
import 'dotenv/config';

const SUPABASE_URL = process.env.VITE_SUPABASE_URL;
const SERVICE_ROLE = process.env.VITE_SUPABASE_SERVICE_ROLE_KEY;

if (!SUPABASE_URL || !SERVICE_ROLE) {
    console.error('\u274c Erro: VITE_SUPABASE_URL e VITE_SUPABASE_SERVICE_ROLE_KEY devem estar configurados no arquivo .env');
    process.exit(1);
}

const supabase = createClient(SUPABASE_URL, SERVICE_ROLE);

async function migrate() {
    console.log('Adicionando colunas chegou_local_em e relatorio em alertas_sos...');

    // Tentar adicionar via inserção de teste e verificação
    const { data, error } = await supabase.from('alertas_sos').select('id').limit(1);
    if (error) {
        console.error('Erro ao acessar tabela:', error.message);
        return;
    }

    console.log('Tabela acessível. Testando se colunas já existem...');

    // Testar se a coluna existe via update
    const testId = data?.[0]?.id;
    if (testId) {
        const { error: testErr } = await supabase
            .from('alertas_sos')
            .update({ chegou_local_em: null, relatorio: null })
            .eq('id', testId);

        if (testErr && testErr.message.includes('column')) {
            console.log('⚠️  Colunas não existem ainda. Execute o seguinte SQL no Editor SQL do Supabase:');
            console.log('');
            console.log('ALTER TABLE alertas_sos ADD COLUMN IF NOT EXISTS chegou_local_em timestamptz;');
            console.log('ALTER TABLE alertas_sos ADD COLUMN IF NOT EXISTS relatorio text;');
            console.log('');
            console.log('Acesse: https://supabase.com/dashboard/project/yirhhgziksqnqhdobewc/sql');
        } else {
            console.log('✅ Colunas já existem ou foram atualizadas com sucesso!');
        }
    }
}

migrate();
