// Edge Function: admin-user-manage-v3
// Handles user creation and deletion securely server-side using service_role
// Version 3: Enhanced logging and error handling

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.57.2';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SUPABASE_ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const APP_BASE_URL = Deno.env.get('APP_BASE_URL') ?? '';
const APP_ALLOWED_ORIGINS = (Deno.env.get('APP_ALLOWED_ORIGINS') ?? '')
  .split(',')
  .map((item) => item.trim())
  .filter(Boolean);

const allowedOriginSet = new Set<string>([
  APP_BASE_URL,
  'https://patrulhaalerta.org',
  'http://localhost:3000',
  'http://localhost:5173',
  'http://127.0.0.1:3000',
  'http://127.0.0.1:5173',
  ...APP_ALLOWED_ORIGINS,
].filter(Boolean));

const resolveCorsHeaders = (req: Request) => {
  const origin = req.headers.get('origin') ?? '';
  const isLocalhostOrigin = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin);
  const allowOrigin = origin && (isLocalhostOrigin || allowedOriginSet.has(origin))
    ? origin
    : (APP_BASE_URL || 'https://patrulhaalerta.org');

  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Vary': 'Origin',
  };
};

const jsonResponse = (req: Request, body: Record<string, unknown>, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...resolveCorsHeaders(req), 'Content-Type': 'application/json' },
  });

Deno.serve(async (req: Request) => {
  const corsHeaders = resolveCorsHeaders(req);
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    if (req.method !== 'POST') {
      return jsonResponse(req, { error: 'Method not allowed' }, 405);
    }

    // Debug logging
    console.log(`[admin-user-manage-v3] Request received: ${req.method} ${req.url}`);
    
    const authHeader = req.headers.get('authorization');
    if (!authHeader) {
      console.error('[admin-user-manage-v3] Missing Authorization header');
      return jsonResponse(req, { error: 'Authorization header missing' }, 401);
    }

    // 1. Authenticate the caller
    // Use the anon key client but with the user's token
    const userClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      global: { headers: { Authorization: authHeader } },
    });

    const { data: { user: caller }, error: authError } = await userClient.auth.getUser();
    
    if (authError || !caller) {
      console.error('[admin-user-manage-v3] Auth failed:', authError);
      return jsonResponse(req, { error: 'Não autenticado', details: authError?.message }, 401);
    }

    console.log(`[admin-user-manage-v3] Authenticated caller: ${caller.id} (${caller.email})`);

    // 2. Verify caller is master or coordenador using Service Role
    const serviceClient = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
    
    const { data: callerProfile, error: profileError } = await serviceClient
      .from('usuarios')
      .select('id, tipo, cidade_id')
      .eq('id', caller.id)
      .single();

    if (profileError || !callerProfile) {
      console.error('[admin-user-manage-v3] Profile fetch failed:', profileError);
      return jsonResponse(req, { error: 'Perfil de usuário não encontrado', details: profileError?.message }, 403);
    }

    if (!['master', 'coordenador', 'admin'].includes(callerProfile.tipo)) {
      console.warn(`[admin-user-manage-v3] Forbidden role: ${callerProfile.tipo}`);
      return jsonResponse(req, { error: 'Sem permissão. Apenas master/coordenador/admin podem gerenciar usuários.' }, 403);
    }

    // 3. Parse request body
    const body = await req.json().catch(() => null);
    if (!body || !body.action) {
      return jsonResponse(req, { error: 'Corpo da requisição inválido' }, 400);
    }

    console.log(`[admin-user-manage-v3] Action: ${body.action}`);

    // ─── CREATE USER ────────────────────────────────────────
    if (body.action === 'create') {
      const { email, password, nome, role, cidade_id } = body;

      if (!email || !password || !nome) {
        return jsonResponse(req, { error: 'Campos obrigatórios: email, password, nome' }, 400);
      }

      // Validate role
      const allowedRoles = ['admin', 'coordenador', 'assistida', 'posto_fixo'];
      const targetRole = role || 'admin';
      if (!allowedRoles.includes(targetRole)) {
        return jsonResponse(req, { error: `Role inválida. Permitidas: ${allowedRoles.join(', ')}` }, 400);
      }

      // Create user using Service Role (Bypasses email confirm if needed, but here we just create)
      const { data: newUser, error: createError } = await serviceClient.auth.admin.createUser({
        email,
        password,
        email_confirm: true, // Auto-confirm
        user_metadata: { nome, tipo: targetRole, cidade_id }
      });

      if (createError) {
        console.error('[admin-user-manage-v3] Create user failed:', createError);
        return jsonResponse(req, { error: createError.message }, 400);
      }
      
      if (!newUser.user) {
         return jsonResponse(req, { error: 'Falha ao criar usuário (sem dados retornados)' }, 500);
      }

      console.log(`[admin-user-manage-v3] User created: ${newUser.user.id}`);

      // Insert into 'usuarios' table manually if triggers fail or just to be safe/return data
      // Note: We usually rely on triggers, but if we want to return the profile, we can fetch it or upsert it.
      // Assuming a trigger exists, let's just return success.
      // If we need to force insert/update profile:
      const { error: profileInsertError } = await serviceClient
        .from('usuarios')
        .upsert({
          id: newUser.user.id,
          email: email,
          nome: nome,
          tipo: targetRole,
          cidade_id: cidade_id || null,
          ativo: true,
          created_at: new Date().toISOString()
        });

      if (profileInsertError) {
         console.error('[admin-user-manage] Profile upsert failed:', profileInsertError);
         // CRITICAL: If profile insert fails, the assistida insert will fail with FK constraint
         return jsonResponse(req, { error: `Falha ao criar perfil do usuário: ${profileInsertError.message}` }, 500);
      }

      return jsonResponse(req, {
        success: true,
        user: {
          id: newUser.user.id,
          email: newUser.user.email,
          nome: nome,
          tipo: targetRole,
          cidade_id
        }
      });
    }

    // ─── DELETE USER ────────────────────────────────────────
    if (body.action === 'delete') {
      const { userId } = body;
      if (!userId) {
        return jsonResponse(req, { error: 'userId obrigatório' }, 400);
      }

      const { error: deleteError } = await serviceClient.auth.admin.deleteUser(userId);
      if (deleteError) {
        console.error('[admin-user-manage-v3] Delete user failed:', deleteError);
        return jsonResponse(req, { error: deleteError.message }, 400);
      }

      console.log(`[admin-user-manage-v3] User deleted: ${userId}`);
      return jsonResponse(req, { success: true });
    }

    return jsonResponse(req, { error: 'Ação desconhecida' }, 400);

  } catch (err) {
    console.error('[admin-user-manage-v3] Unexpected error:', err);
    return jsonResponse(req, { error: 'Erro interno do servidor', details: err instanceof Error ? err.message : String(err) }, 500);
  }
});
