import { createClient } from '@supabase/supabase-js';

const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL;
const SERVICE_ROLE = import.meta.env.VITE_SUPABASE_SERVICE_ROLE_KEY || 'DUMMY_KEY_PLEASE_SET_IN_ENV';

export const supabaseAdmin = createClient(SUPABASE_URL, SERVICE_ROLE, {
    auth: {
        autoRefreshToken: false,
        persistSession: false
    }
});
