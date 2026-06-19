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
    const { data, error } = await supabase.auth.admin.listUsers();
    if (error) {
        return console.error(error);
    }

    const user = data.users.find(u => u.email === 'alisson.maceio1@gmail.com');
    if (user) {
        const newPassword = process.env.MASTER_PASSWORD;
        if (!newPassword) {
            console.error('\u274c Erro: defina MASTER_PASSWORD no .env antes de executar');
            process.exit(1);
        }
        const { error: updateError } = await supabase.auth.admin.updateUserById(user.id, { password: newPassword });
        if (updateError) {
            console.error(updateError);
        } else {
            console.log('Senha atualizada com sucesso!');
        }
    } else {
        console.log('Usuario nao encontrado');
    }
}
run();
