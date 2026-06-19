import { createClient } from '@supabase/supabase-js';
import 'dotenv/config';

// Credenciais carregadas do .env (NUNCA hardcode)
const SUPABASE_URL = process.env.VITE_SUPABASE_URL;
const SERVICE_ROLE = process.env.VITE_SUPABASE_SERVICE_ROLE_KEY;

if (!SUPABASE_URL || !SERVICE_ROLE) {
    console.error('\u274c Erro: VITE_SUPABASE_URL e VITE_SUPABASE_SERVICE_ROLE_KEY devem estar configurados no arquivo .env');
    process.exit(1);
}

const supabaseAdmin = createClient(SUPABASE_URL, SERVICE_ROLE, {
    auth: {
        autoRefreshToken: false,
        persistSession: false
    }
});

async function createMasterUser() {
    const email = process.env.MASTER_EMAIL || 'alisson.maceio1@gmail.com';
    const password = process.env.MASTER_PASSWORD;

    if (!password) {
        console.error('\u274c Erro: defina MASTER_PASSWORD no .env antes de executar este script.');
        process.exit(1);
    }

    console.log(`Buscando ou criando usuário master (${email})...`);

    try {
        const { data: { user }, error: authError } = await supabaseAdmin.auth.admin.createUser({
            email,
            password,
            email_confirm: true,
            user_metadata: { role: 'master', nome: 'Alisson Master' }
        });

        if (authError) {
            if (authError.code === 'email_exists' || authError.code === 'user_already_exists') {
                console.log('Usuário já existe no Auth. Vamos puxar as informações dele.');
                const { data: usersData, error: listError } = await supabaseAdmin.auth.admin.listUsers();
                if (listError) throw listError;

                const existingUser = usersData.users.find(u => u.email === email);
                if (existingUser) {
                    await linkToProfile(existingUser.id, email);
                    return;
                }
            } else {
                throw authError; // Error beyond already registered
            }
        } else {
            console.log('Usuário criado no Auth com ID:', user.id);
            await linkToProfile(user.id, email);
        }
    } catch (error) {
        console.error('Erro geral no Auth:', error);
    }
}

async function linkToProfile(userId, email) {
    console.log(`Vinculando ID ${userId} na tabela 'usuarios'...`);

    const { data: userProfile, error: profileError } = await supabaseAdmin
        .from('usuarios')
        .upsert({
            id: userId,
            nome: 'Alisson Master',
            email: email,
            tipo: 'master',
            senha_hash: 'auth.hash',
            ativo: true
        }, { onConflict: 'email' })
        .select()
        .single();

    if (profileError) {
        console.error('Erro ao adicionar perfil na tabela usuarios:', profileError);
    } else {
        console.log('Tabela "usuarios" populada com sucesso!');
        console.log('--- ✅ Master Cadastrado com Sucesso ✅ ---');
    }
}

createMasterUser();
