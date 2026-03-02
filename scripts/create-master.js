import { createClient } from '@supabase/supabase-js';

// Hardcoded for the script
const SUPABASE_URL = 'https://yirhhgziksqnqhdobewc.supabase.co';
const SERVICE_ROLE = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InlpcmhoZ3ppa3NxbnFoZG9iZXdjIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImlhdCI6MTc3MjExNjAzMSwiZXhwIjoyMDg3NjkyMDMxfQ.9cROwUjy5B0JxkwpwSL-pQCS-blJaMRvdi0uNwDDYoU';

const supabaseAdmin = createClient(SUPABASE_URL, SERVICE_ROLE, {
    auth: {
        autoRefreshToken: false,
        persistSession: false
    }
});

async function createMasterUser() {
    const email = 'alisson.maceio1@gmail.com';
    const password = 'PMP_alerta_master2026';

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
