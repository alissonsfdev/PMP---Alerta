import { useState, useEffect } from 'react';
import { Bell, CheckCheck, Trash2, RefreshCw, Eye } from 'lucide-react';
import { supabase } from '../lib/supabase';
import useAuthStore from '../store/authStore';

interface MinhaNotificacao {
    id: string;
    titulo: string;
    mensagem: string;
    tipo: string;
    prioridade: string;
    created_at: string;
    lida: boolean;
}

export default function MinhasNotificacoesPage() {
    const { profile } = useAuthStore();
    const [notificacoes, setNotificacoes] = useState<MinhaNotificacao[]>([]);
    const [isLoading, setIsLoading] = useState(false);
    const [isDeleting, setIsDeleting] = useState(false);

    useEffect(() => {
        if (profile?.id) fetchNotificacoes();
    }, [profile?.id]);

    const fetchNotificacoes = async () => {
        if (!profile?.id) return;
        setIsLoading(true);
        try {
            // Buscar notificações do outbox que foram enviadas para esta assistida
            // via notificacoes_personalizadas (assistida_id = meu assistida.id OU broadcast para cidade)
            const { data: assistidaData } = await supabase
                .from('assistidas')
                .select('id, cidade_id')
                .eq('usuario_id', profile.id)
                .maybeSingle();

            if (!assistidaData) {
                setNotificacoes([]);
                return;
            }

            // Buscar notificações personalizadas que me incluem
            const { data, error } = await supabase
                .from('notificacoes_personalizadas')
                .select('*')
                .eq('cidade_id', assistidaData.cidade_id)
                .or(`assistida_id.eq.${assistidaData.id},assistida_id.is.null`)
                .order('created_at', { ascending: false })
                .limit(50);

            if (error) {
                console.error('Erro ao buscar notificações:', error);
                return;
            }

            // Buscar lidas do localStorage
            const lidasKey = `notif_lidas_${profile.id}`;
            const lidasRaw = localStorage.getItem(lidasKey);
            const lidas: string[] = lidasRaw ? JSON.parse(lidasRaw) : [];
            const apagadasKey = `notif_apagadas_${profile.id}`;
            const apagadasRaw = localStorage.getItem(apagadasKey);
            const apagadas: string[] = apagadasRaw ? JSON.parse(apagadasRaw) : [];

            const mapped: MinhaNotificacao[] = (data || [])
                .filter(n => !apagadas.includes(n.id))
                .map(n => ({
                    id: n.id,
                    titulo: n.titulo,
                    mensagem: n.mensagem,
                    tipo: n.tipo,
                    prioridade: n.prioridade,
                    created_at: n.created_at,
                    lida: lidas.includes(n.id),
                }));

            setNotificacoes(mapped);
        } catch (err) {
            console.error('Erro:', err);
        } finally {
            setIsLoading(false);
        }
    };

    const markAsRead = (id: string) => {
        if (!profile?.id) return;
        const lidasKey = `notif_lidas_${profile.id}`;
        const lidasRaw = localStorage.getItem(lidasKey);
        const lidas: string[] = lidasRaw ? JSON.parse(lidasRaw) : [];
        if (!lidas.includes(id)) {
            lidas.push(id);
            localStorage.setItem(lidasKey, JSON.stringify(lidas));
        }
        setNotificacoes(prev => prev.map(n => n.id === id ? { ...n, lida: true } : n));
    };

    const markAllAsRead = () => {
        if (!profile?.id) return;
        const lidasKey = `notif_lidas_${profile.id}`;
        const allIds = notificacoes.map(n => n.id);
        localStorage.setItem(lidasKey, JSON.stringify(allIds));
        setNotificacoes(prev => prev.map(n => ({ ...n, lida: true })));
    };

    const deleteNotification = (id: string) => {
        if (!profile?.id) return;
        const n = notificacoes.find(n => n.id === id);
        if (!n?.lida) {
            alert('Marque como lida antes de apagar.');
            return;
        }
        setIsDeleting(true);
        const apagadasKey = `notif_apagadas_${profile.id}`;
        const apagadasRaw = localStorage.getItem(apagadasKey);
        const apagadas: string[] = apagadasRaw ? JSON.parse(apagadasRaw) : [];
        if (!apagadas.includes(id)) {
            apagadas.push(id);
            localStorage.setItem(apagadasKey, JSON.stringify(apagadas));
        }
        setNotificacoes(prev => prev.filter(n => n.id !== id));
        setIsDeleting(false);
    };

    const deleteAllRead = () => {
        if (!profile?.id) return;
        const lidas = notificacoes.filter(n => n.lida);
        if (lidas.length === 0) {
            alert('Nenhuma notificação lida para apagar.');
            return;
        }
        if (!confirm(`Apagar ${lidas.length} notificação(ões) lida(s) do seu dispositivo?`)) return;
        const apagadasKey = `notif_apagadas_${profile.id}`;
        const apagadasRaw = localStorage.getItem(apagadasKey);
        const apagadas: string[] = apagadasRaw ? JSON.parse(apagadasRaw) : [];
        lidas.forEach(n => { if (!apagadas.includes(n.id)) apagadas.push(n.id); });
        localStorage.setItem(apagadasKey, JSON.stringify(apagadas));
        setNotificacoes(prev => prev.filter(n => !n.lida));
    };

    const unreadCount = notificacoes.filter(n => !n.lida).length;

    const prioridadeBadge: Record<string, { label: string; badge: string }> = {
        baixa: { label: 'Baixa', badge: 'badge-neutral' },
        normal: { label: 'Normal', badge: 'badge-info' },
        alta: { label: 'Alta', badge: 'badge-warning' },
        urgente: { label: 'Urgente', badge: 'badge-danger' },
    };

    return (
        <div className="fade-in">
            <div className="header">
                <h1 className="header-title">Minhas Notificações</h1>
                <div className="header-actions">
                    <button className="btn btn-secondary btn-sm" onClick={fetchNotificacoes} disabled={isLoading}>
                        <RefreshCw size={14} className={isLoading ? 'spin' : ''} />
                        Atualizar
                    </button>
                </div>
            </div>
            <div className="page-content">
                <div className="page-header">
                    <h2 className="page-title">
                        Notificações recebidas
                        {unreadCount > 0 && (
                            <span className="badge badge-danger" style={{ marginLeft: '0.5rem', fontSize: '0.75rem' }}>
                                {unreadCount} nova{unreadCount > 1 ? 's' : ''}
                            </span>
                        )}
                    </h2>
                    <p className="page-description">Mensagens enviadas pela equipe de apoio.</p>
                </div>

                {/* Ações em lote */}
                {notificacoes.length > 0 && (
                    <div style={{ display: 'flex', gap: '0.5rem', marginBottom: '1rem', flexWrap: 'wrap' }}>
                        {unreadCount > 0 && (
                            <button className="btn btn-sm btn-secondary" onClick={markAllAsRead}>
                                <CheckCheck size={14} />
                                Marcar tudo como lido
                            </button>
                        )}
                        {notificacoes.some(n => n.lida) && (
                            <button
                                className="btn btn-sm"
                                style={{ background: 'var(--danger-500)', color: '#fff', gap: '0.35rem' }}
                                onClick={deleteAllRead}
                            >
                                <Trash2 size={14} />
                                Apagar lidas
                            </button>
                        )}
                    </div>
                )}

                {/* Lista */}
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                    {notificacoes.map((n) => {
                        const prio = prioridadeBadge[n.prioridade] || prioridadeBadge.normal;
                        return (
                            <div
                                key={n.id}
                                className="card flex items-center gap-3"
                                style={{
                                    padding: '1rem 1.25rem',
                                    borderLeft: !n.lida ? '3px solid var(--primary-500)' : '3px solid transparent',
                                    opacity: n.lida ? 0.75 : 1,
                                    cursor: !n.lida ? 'pointer' : undefined,
                                }}
                                onClick={() => { if (!n.lida) markAsRead(n.id); }}
                            >
                                <div className={`stat-icon ${n.lida ? 'green' : 'blue'}`} style={{ width: 40, height: 40, flexShrink: 0 }}>
                                    {n.lida ? <CheckCheck size={18} /> : <Bell size={18} />}
                                </div>
                                <div style={{ flex: 1, minWidth: 0 }}>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.25rem', flexWrap: 'wrap' }}>
                                        <span style={{ fontWeight: n.lida ? 400 : 700, fontSize: 'var(--font-size-sm)' }}>
                                            {n.titulo}
                                        </span>
                                        <span className={`badge ${prio.badge}`} style={{ fontSize: '0.65rem' }}>
                                            {prio.label}
                                        </span>
                                        {!n.lida && (
                                            <span className="badge badge-info" style={{ fontSize: '0.6rem' }}>Nova</span>
                                        )}
                                    </div>
                                    <div className="text-xs text-muted" style={{ marginBottom: '0.25rem' }}>
                                        {n.mensagem}
                                    </div>
                                    <div className="text-xs text-muted">
                                        {new Date(n.created_at).toLocaleString('pt-BR')}
                                    </div>
                                </div>
                                <div className="flex items-center gap-2" style={{ flexShrink: 0 }}>
                                    {!n.lida && (
                                        <button
                                            className="btn btn-ghost btn-icon"
                                            title="Marcar como lida"
                                            onClick={(e) => { e.stopPropagation(); markAsRead(n.id); }}
                                            style={{ color: 'var(--primary-500)', padding: '0.25rem' }}
                                        >
                                            <Eye size={16} />
                                        </button>
                                    )}
                                    {n.lida && (
                                        <button
                                            className="btn btn-ghost btn-icon"
                                            title="Apagar do dispositivo"
                                            onClick={(e) => { e.stopPropagation(); deleteNotification(n.id); }}
                                            disabled={isDeleting}
                                            style={{ color: 'var(--danger-500)', padding: '0.25rem' }}
                                        >
                                            <Trash2 size={15} />
                                        </button>
                                    )}
                                </div>
                            </div>
                        );
                    })}

                    {notificacoes.length === 0 && !isLoading && (
                        <div className="card">
                            <div className="empty-state">
                                <Bell size={40} style={{ color: 'var(--text-muted)', marginBottom: '0.5rem' }} />
                                <div className="empty-state-title">Nenhuma notificação</div>
                                <div className="empty-state-text">
                                    Quando a equipe enviar uma notificação para você, ela aparecerá aqui.
                                </div>
                            </div>
                        </div>
                    )}

                    {isLoading && (
                        <div className="card" style={{ textAlign: 'center', padding: '2rem' }}>
                            <div className="spinner" style={{ width: 32, height: 32, margin: '0 auto' }} />
                            <div className="text-sm text-muted" style={{ marginTop: '0.5rem' }}>Carregando...</div>
                        </div>
                    )}
                </div>

                {notificacoes.length > 0 && (
                    <div className="flex items-center justify-between mt-4">
                        <span className="text-sm text-muted">
                            {notificacoes.length} notificação(ões) • {unreadCount} não lida(s)
                        </span>
                    </div>
                )}
            </div>
        </div>
    );
}
