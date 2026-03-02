import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { AuthSession, UserProfile, UserRole } from '../types';
import { supabase } from '../lib/supabase';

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
                    const { data, error } = await supabase.auth.signInWithPassword({
                        email,
                        password,
                    });
                    if (error) throw error;

                    if (data.session) {
                        // Buscar perfil ANTES de setar isAuthenticated
                        // para evitar flash do dashboard admin ao logar como assistida
                        const { data: usuario } = await supabase
                            .from('usuarios')
                            .select('id, email, nome, tipo, cidade_id')
                            .eq('id', data.user!.id)
                            .maybeSingle();

                        let cidadeNome = '';
                        if (usuario?.cidade_id) {
                            const { data: cidade } = await supabase
                                .from('cidades')
                                .select('nome')
                                .eq('id', usuario.cidade_id)
                                .maybeSingle();
                            cidadeNome = cidade?.nome || '';
                        }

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
                            profile: {
                                id: usuario?.id || data.user!.id,
                                email: usuario?.email || data.user!.email || '',
                                nome: usuario?.nome || '',
                                tipo: usuario?.tipo || 'admin',
                                cidade_id: usuario?.cidade_id || null,
                                cidade_nome: cidadeNome,
                            },
                            selectedCityId: usuario?.tipo === 'master' ? null : (usuario?.cidade_id || null)
                        });
                    }
                } finally {
                    set({ isLoading: false });
                }
            },

            logout: async () => {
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
                    } = await supabase.auth.getSession();
                    if (session) {
                        set({
                            session: {
                                accessToken: session.access_token,
                                refreshToken: session.refresh_token,
                                expiresAt: session.expires_at
                                    ? session.expires_at * 1000
                                    : Date.now() + 3600000,
                            },
                            isAuthenticated: true,
                        });

                        const { data: usuario } = await supabase
                            .from('usuarios')
                            .select('id, email, nome, tipo, cidade_id')
                            .eq('id', session.user.id)
                            .maybeSingle();

                        if (usuario) {
                            let cidadeNome = '';
                            if (usuario.cidade_id) {
                                const { data: cidade } = await supabase
                                    .from('cidades')
                                    .select('nome')
                                    .eq('id', usuario.cidade_id)
                                    .maybeSingle();
                                cidadeNome = cidade?.nome || '';
                            }
                            set({
                                profile: {
                                    id: usuario.id,
                                    email: usuario.email,
                                    nome: usuario.nome,
                                    tipo: usuario.tipo,
                                    cidade_id: usuario.cidade_id,
                                    cidade_nome: cidadeNome,
                                },
                            });
                        }
                    } else {
                        set({ session: null, profile: null, isAuthenticated: false });
                    }
                } catch {
                    set({ session: null, profile: null, isAuthenticated: false });
                } finally {
                    set({ isLoading: false });
                }
            },

            hasRole: (role: UserRole) => get().profile?.tipo === role,
            isMaster: () => get().profile?.tipo === 'master',
            isCoordenador: () => get().profile?.tipo === 'coordenador',
            isAdmin: () => get().profile?.tipo === 'admin',
            isAssistida: () => get().profile?.tipo === 'assistida',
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
