import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { AuthSession, UserProfile, UserRole } from '../types';
import { supabase } from '../lib/supabase';
import { revokeCurrentPushToken } from '../services/pushNotificationService';
import { logAuditAction } from '../services/auditService';

function withTimeout<T>(promise: PromiseLike<T>, ms = 8000): Promise<T> {
    return new Promise<T>((resolve, reject) => {
        const timer = setTimeout(() => {
            reject(new Error('timeout'));
        }, ms);
        Promise.resolve(promise)
            .then((result) => {
                clearTimeout(timer);
                resolve(result);
            })
            .catch((error) => {
                clearTimeout(timer);
                reject(error);
            });
    });
}

async function fetchUserProfile(userId: string) {
    const { data: usuario, error: usuarioError } = await withTimeout(
        supabase
            .from('usuarios')
            .select('id, email, nome, tipo, cidade_id')
            .eq('id', userId)
            .maybeSingle(),
        8000
    );
    if (usuarioError) {
        throw new Error('Falha ao carregar perfil.');
    }
    if (!usuario) {
        throw new Error('Perfil não encontrado para este usuário.');
    }

    let cidadeNome = '';
    if (usuario.cidade_id) {
        const { data: cidade, error: cidadeError } = await withTimeout(
            supabase
                .from('cidades')
                .select('nome')
                .eq('id', usuario.cidade_id)
                .maybeSingle(),
            8000
        );
        if (cidadeError) {
            throw new Error('Falha ao carregar cidade do perfil.');
        }
        cidadeNome = cidade?.nome || '';
    }

    return {
        id: usuario.id,
        email: usuario.email,
        nome: usuario.nome,
        tipo: usuario.tipo,
        cidade_id: usuario.cidade_id,
        cidade_nome: cidadeNome,
    };
}

interface AuthState {
    session: AuthSession | null;
    profile: UserProfile | null;
    isAuthenticated: boolean;
    isLoading: boolean;

    setSession: (session: AuthSession | null) => void;
    setProfile: (profile: UserProfile | null) => void;
    setLoading: (loading: boolean) => void;

    login: (email: string, password: string) => Promise<void>;
    logout: () => Promise<void>;
    checkSession: () => Promise<void>;

    hasRole: (role: UserRole) => boolean;
    isMaster: () => boolean;
    isCoordenador: () => boolean;
    isAdmin: () => boolean;
    isAssistida: () => boolean;
    isPostoFixo: () => boolean;

    selectedCityId: string | null;
    setSelectedCityId: (cityId: string | null) => void;
}

const useAuthStore = create<AuthState>()(
    persist(
        (set, get) => ({
            session: null,
            profile: null,
            isAuthenticated: false,
            isLoading: true,

            setSession: (session) =>
                set({ session, isAuthenticated: !!session }),

            setProfile: (profile) => set({ profile }),

            setLoading: (isLoading) => set({ isLoading }),

            selectedCityId: null,
            setSelectedCityId: (cityId) => set({ selectedCityId: cityId }),

            login: async (email: string, password: string) => {
                set({ isLoading: true });
                try {
                    // Real Supabase login
                    const { data, error } = await withTimeout(
                        supabase.auth.signInWithPassword({
                            email,
                            password,
                        }),
                        10000
                    );
                    if (error) throw error;

                    if (data.session) {
                        const profile = await fetchUserProfile(data.user!.id);

                        // Setar TUDO atomicamente em um único set()
                        set({
                            session: {
                                accessToken: data.session.access_token,
                                refreshToken: data.session.refresh_token,
                                expiresAt: data.session.expires_at
                                    ? data.session.expires_at * 1000
                                    : Date.now() + 3600000,
                            },
                            isAuthenticated: true,
                            profile,
                            selectedCityId: profile.tipo === 'master' ? null : (profile.cidade_id || null)
                        });

                        // Registrar login no audit log
                        logAuditAction({
                            acao: 'login',
                            entidade_tipo: 'usuarios',
                            entidade_id: profile.id,
                            usuario_id: profile.id,
                            cidade_id: profile.cidade_id || undefined,
                            detalhes: { email, tipo: profile.tipo },
                        });
                    }
                } catch (error: any) {
                    await supabase.auth.signOut();
                    set({
                        session: null,
                        profile: null,
                        isAuthenticated: false,
                        selectedCityId: null,
                    });
                    if (error?.message === 'timeout') {
                        throw new Error('Tempo de resposta excedido. Tente novamente.');
                    }
                    throw error;
                } finally {
                    set({ isLoading: false });
                }
            },

            logout: async () => {
                const currentProfile = get().profile;
                // Registrar logout no audit log antes de limpar sessão
                if (currentProfile) {
                    logAuditAction({
                        acao: 'logout',
                        entidade_tipo: 'usuarios',
                        entidade_id: currentProfile.id,
                        usuario_id: currentProfile.id,
                        cidade_id: currentProfile.cidade_id || undefined,
                    });
                }
                await revokeCurrentPushToken();
                await supabase.auth.signOut();
                set({
                    session: null,
                    profile: null,
                    isAuthenticated: false,
                });
            },

            checkSession: async () => {
                set({ isLoading: true });
                try {
                    const {
                        data: { session },
                    } = await withTimeout(supabase.auth.getSession(), 6000);
                    if (session) {
                        const profile = await fetchUserProfile(session.user.id);
                        set({
                            session: {
                                accessToken: session.access_token,
                                refreshToken: session.refresh_token,
                                expiresAt: session.expires_at
                                    ? session.expires_at * 1000
                                    : Date.now() + 3600000,
                            },
                            isAuthenticated: true,
                            profile,
                            selectedCityId: profile.tipo === 'master' ? null : (profile.cidade_id || null),
                        });
                    } else {
                        set({ session: null, profile: null, isAuthenticated: false });
                    }
                } catch {
                    await supabase.auth.signOut();
                    set({ session: null, profile: null, isAuthenticated: false, selectedCityId: null });
                } finally {
                    set({ isLoading: false });
                }
            },

            hasRole: (role: UserRole) => get().profile?.tipo === role,
            isMaster: () => get().profile?.tipo === 'master',
            isCoordenador: () => get().profile?.tipo === 'coordenador',
            isAdmin: () => get().profile?.tipo === 'admin',
            isAssistida: () => get().profile?.tipo === 'assistida',
            isPostoFixo: () => get().profile?.tipo === 'posto_fixo',
        }),
        {
            name: 'pmp-alerta-auth',
            partialize: (state) => ({
                session: state.session,
                profile: state.profile,
                isAuthenticated: state.isAuthenticated,
            }),
        }
    )
);

export default useAuthStore;
