import { createClient } from '@supabase/supabase-js';

const supabase = createClient(
    'https://yirhhgziksqnqhdobewc.supabase.co',
    'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InlpcmhoZ3ppa3NxbnFoZG9iZXdjIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImlhdCI6MTc3MjExNjAzMSwiZXhwIjoyMDg3NjkyMDMxfQ.9cROwUjy5B0JxkwpwSL-pQCS-blJaMRvdi0uNwDDYoU'
);

async function run() {
    const { data, error } = await supabase.auth.admin.listUsers();
    if (error) {
        return console.error(error);
    }

    const user = data.users.find(u => u.email === 'alisson.maceio1@gmail.com');
    if (user) {
        const { error: updateError } = await supabase.auth.admin.updateUserById(user.id, { password: '07212616' });
        if (updateError) {
            console.error(updateError);
        } else {
            console.log('Senha atualizada com sucesso para 07212616');
        }
    } else {
        console.log('Usuario nao encontrado');
    }
}
run();
