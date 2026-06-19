import { createClient } from '@supabase/supabase-js';
import 'dotenv/config';

const SUPABASE_URL = process.env.VITE_SUPABASE_URL;
const SERVICE_ROLE = process.env.VITE_SUPABASE_SERVICE_ROLE_KEY;

if (!SUPABASE_URL || !SERVICE_ROLE) {
    console.error('\u274c Erro: VITE_SUPABASE_URL e VITE_SUPABASE_SERVICE_ROLE_KEY devem estar configurados no arquivo .env');
    process.exit(1);
}

const supabase = createClient(SUPABASE_URL, SERVICE_ROLE);

async function run() {
    const { data, error } = await supabase.from('cidades').select('*');
    if (error) {
        return console.error(error);
    }

    if (!data || data.length === 0) {
        console.log('Nenhuma cidade encontrada. Criando Maceió...');
        const { data: newData, error: insertError } = await supabase.from('cidades').insert([{ nome: 'Maceió', estado: 'AL' }]).select();
        if (insertError) {
            console.error(insertError);
        } else {
            console.log('Cidade criada:', newData);
        }
    } else {
        console.log('Cidades existentes:', data);
    }
}
run();
