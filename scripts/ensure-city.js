import { createClient } from '@supabase/supabase-js';

const supabase = createClient(
    'https://yirhhgziksqnqhdobewc.supabase.co',
    'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InlpcmhoZ3ppa3NxbnFoZG9iZXdjIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImlhdCI6MTc3MjExNjAzMSwiZXhwIjoyMDg3NjkyMDMxfQ.9cROwUjy5B0JxkwpwSL-pQCS-blJaMRvdi0uNwDDYoU'
);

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
