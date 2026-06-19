/**
 * Admin API service — calls Supabase Edge Functions server-side
 * instead of using service_role key on the client.
 *
 * This replaces the insecure `supabaseAdmin` pattern.
 */
import { supabase, supabaseUrl, supabaseAnonKey } from './supabase';

interface CreateUserParams {
    email: string;
    password: string;
    nome: string;
    role?: 'admin' | 'coordenador' | 'assistida' | 'posto_fixo';
    cidade_id?: string | null;
}

interface CreateUserResult {
    success: boolean;
    user?: {
        id: string;
        email: string;
        nome: string;
        tipo: string;
        cidade_id: string | null;
    };
    error?: string;
}

interface DeleteUserResult {
    success: boolean;
    error?: string;
}

const ADMIN_FUNCTION_CANDIDATES = ['admin-user-manage', 'admin-user-manage-v3', 'admin-user-manage-v2'] as const;

async function invokeAdminFunction(body: Record<string, unknown>) {
    let lastErrorMessage = '';

    // Get a fresh session token
    const { data: { session } } = await supabase.auth.getSession();
    const accessToken = session?.access_token || '';
    if (!accessToken) {
        return {
            data: null,
            error: { message: 'Sessão expirada. Faça login novamente.' }
        };
    }

    const functionsBaseUrl = `${supabaseUrl}/functions/v1`;

    for (const fnName of ADMIN_FUNCTION_CANDIDATES) {
        console.log(`[adminApi] Invoking ${fnName} via direct fetch`);
        try {
            const response = await fetch(`${functionsBaseUrl}/${fnName}`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${accessToken}`,
                    'apikey': supabaseAnonKey,
                },
                body: JSON.stringify(body),
            });

            const data = await response.json().catch(() => null);

            if (response.ok) {
                console.log(`[adminApi] ✓ ${fnName} succeeded`);
                return { data, error: null };
            }

            // Build error message from response
            const message = data?.error || data?.msg || `HTTP ${response.status}`;
            lastErrorMessage = message;

            // 404 = function not found → try next candidate
            if (response.status === 404) {
                console.log(`[adminApi] ${fnName} not found (404), trying next...`);
                continue;
            }

            // 401 from relay (verify_jwt rejection) — try next candidate
            // This happens when the function has verify_jwt=true configured
            if (response.status === 401) {
                console.log(`[adminApi] ${fnName} rejected (401 verify_jwt), trying next...`);
                continue;
            }

            // Real error — log and stop
            console.error(`[adminApi] ${fnName} failed:`, response.status, data);

            // Any other error — stop fallback and report
            return { data: data ?? null, error: { message: lastErrorMessage } };

        } catch (fetchError: any) {
            console.error(`[adminApi] ${fnName} fetch error:`, fetchError);
            lastErrorMessage = fetchError.message || 'Erro de rede ao chamar Edge Function';
            // Network error — try next candidate
            continue;
        }
    }

    return {
        data: null,
        error: { message: lastErrorMessage || 'Erro ao chamar serviço de gerenciamento de usuários' }
    };
}

/**
 * Creates a user via the admin-user-manage Edge Function (server-side).
 * The Edge Function uses the service_role key securely.
 */
export async function adminCreateUser(params: CreateUserParams): Promise<CreateUserResult> {
    const requestBody = {
        action: 'create',
        email: params.email,
        password: params.password,
        nome: params.nome,
        role: params.role || 'admin',
        cidade_id: params.cidade_id,
    };
    let { data, error } = await invokeAdminFunction(requestBody);

    if (
        params.role === 'posto_fixo' &&
        error?.message?.includes('Role inválida')
    ) {
        const fallback = await invokeAdminFunction({
            ...requestBody,
            role: 'assistida',
        });
        data = fallback.data;
        error = fallback.error;
    }

    if (error) {
        // Edge Function invocation error
        return { success: false, error: error.message || 'Erro ao chamar serviço de criação de usuário' };
    }

    if (data?.error) {
        // Application-level error returned by the Edge Function
        return { success: false, error: data.error };
    }

    return { success: true, user: data?.user };
}

/**
 * Deletes a user via the admin-user-manage Edge Function (server-side).
 */
export async function adminDeleteUser(userId: string): Promise<DeleteUserResult> {
    const { data, error } = await invokeAdminFunction({
        action: 'delete',
        userId: userId,
    });

    if (error) {
        return { success: false, error: error.message || 'Erro ao chamar serviço de exclusão de usuário' };
    }

    if (data?.error) {
        return { success: false, error: data.error };
    }

    return { success: true };
}
