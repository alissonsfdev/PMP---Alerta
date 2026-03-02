import { useState, useEffect } from 'react';
import { Bell, Send, Clock, Check, CheckCheck, X, AlertTriangle, RefreshCw, Plus, Search } from 'lucide-react';
import { supabase } from '../lib/supabase';
import useAuthStore from '../store/authStore';
import type { NotificacaoPersonalizada, NotificacaoTipo, NotificacaoPrioridade } from '../types';

export default function NotificacoesPage() {
    const { profile, selectedCityId, isMaster } = useAuthStore();
    const [notificacoes, setNotificacoes] = useState<NotificacaoPersonalizada[]>([]);
    const [isLoading, setIsLoading] = useState(false);
    const [search, setSearch] = useState('');
    const [showModal, setShowModal] = useState(false);

    // Form state
    const [titulo, setTitulo] = useState('');
    const [mensagem, setMensagem] = useState('');
    const [tipo, setTipo] = useState<NotificacaoTipo>('sistema');
    const [prioridade, setPrioridade] = useState<NotificacaoPrioridade>('normal');
    const [assistidaId, setAssistidaId] = useState('');
    const [assistidasList, setAssistidasList] = useState<{ id: string; nome_completo: string }[]>([]);
    const [isSaving, setIsSaving] = useState(false);

    useEffect(() => {
        fetchNotificacoes();
        fetchAssistidas();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [selectedCityId, profile?.cidade_id]);

    const fetchNotificacoes = async () => {
        setIsLoading(true);
        try {
            let query = supabase
                .from('notificacoes_personalizadas')
                .select(`
                    *,
                    assistida:assistida_id (nome_completo)
                `)
                .order('created_at', { ascending: false })
                .limit(100);

            const targetCityId = isMaster() ? selectedCityId || profile?.cidade_id : profile?.cidade_id;
            if (targetCityId) {
                query = query.eq('cidade_id', targetCityId);
            }

            const { data, error } = await query;
            if (!error && data) {
                setNotificacoes(data as unknown as NotificacaoPersonalizada[]);
            } else if (error) {
                console.error('Erro ao buscar notificações:', error);
            }
        } finally {
            setIsLoading(false);
        }
    };

    const fetchAssistidas = async () => {
        const targetCityId = isMaster() ? selectedCityId || profile?.cidade_id : profile?.cidade_id;
        let query = supabase.from('assistidas').select('id, nome_completo').eq('ativa', true);
        if (targetCityId) query = query.eq('cidade_id', targetCityId);
        const { data } = await query;
        if (data) setAssistidasList(data);
    };

    const handleSendNotification = async () => {
        if (!titulo.trim() || !mensagem.trim()) {
            alert('Preencha o título e a mensagem.');
            return;
        }

        setIsSaving(true);
        try {
            const targetCityId = isMaster() ? selectedCityId || profile?.cidade_id : profile?.cidade_id;
            if (!targetCityId) {
                alert('Selecione uma cidade.');
                return;
            }

            const { error } = await supabase.from('notificacoes_personalizadas').insert([{
                titulo,
                mensagem,
                tipo,
                prioridade,
                cidade_id: targetCityId,
                assistida_id: assistidaId || null,
                enviada_por: profile?.id,
                status: 'enviada',
                enviada_em: new Date().toISOString(),
            }]);

            if (error) throw error;

            setShowModal(false);
            setTitulo('');
            setMensagem('');
            setTipo('sistema');
            setPrioridade('normal');
            setAssistidaId('');
            fetchNotificacoes();
        } catch (error: any) {
            alert('Erro ao enviar notificação: ' + error.message);
        } finally {
            setIsSaving(false);
        }
    };

    const statusIcons: Record<string, React.ReactNode> = {
        pendente: <Clock size={14} style={{ color: 'var(--text-muted)' }} />,
        enviada: <Send size={14} style={{ color: 'var(--info-500)' }} />,
        entregue: <Check size={14} style={{ color: 'var(--success-500)' }} />,
        lida: <CheckCheck size={14} style={{ color: 'var(--success-500)' }} />,
        falha: <AlertTriangle size={14} style={{ color: 'var(--danger-500)' }} />,
    };

    const statusBadges: Record<string, string> = {
        pendente: 'badge-neutral',
        enviada: 'badge-info',
        entregue: 'badge-success',
        lida: 'badge-success',
        falha: 'badge-danger',
    };

    const tipoLabels: Record<string, { label: string; color: string }> = {
        sos: { label: 'SOS', color: 'red' },
        medida: { label: 'Medida', color: 'yellow' },
        ronda: { label: 'Ronda', color: 'green' },
        sistema: { label: 'Sistema', color: 'blue' },
        discreta: { label: 'Discreta', color: 'purple' },
    };

    const prioridadeLabels: Record<string, { label: string; badge: string }> = {
        baixa: { label: 'Baixa', badge: 'badge-neutral' },
        normal: { label: 'Normal', badge: 'badge-info' },
        alta: { label: 'Alta', badge: 'badge-warning' },
        urgente: { label: 'Urgente', badge: 'badge-danger' },
    };

    const filtered = notificacoes.filter((n) => {
        if (!search) return true;
        const s = search.toLowerCase();
        return (
            n.titulo.toLowerCase().includes(s) ||
            n.mensagem.toLowerCase().includes(s) ||
            ((n as any).assistida?.nome_completo || '').toLowerCase().includes(s)
        );
    });

    return (
        <div className="fade-in">
            <div className="header">
                <h1 className="header-title">Notificações</h1>
                <div className="header-actions">
                    <button className="btn btn-secondary btn-sm" onClick={fetchNotificacoes} disabled={isLoading}>
                        <RefreshCw size={14} className={isLoading ? 'spin' : ''} />
                        Atualizar
                    </button>
                    <button className="btn btn-primary" onClick={() => setShowModal(true)}>
                        <Plus size={16} />
                        Nova Notificação
                    </button>
                </div>
            </div>
            <div className="page-content">
                <div className="page-header">
                    <h2 className="page-title">Central de Notificações</h2>
                    <p className="page-description">Notificações discretas enviadas às assistidas. Sem termos policiais para manter a segurança.</p>
                </div>

                {/* Search */}
                <div style={{ position: 'relative', marginBottom: '1.5rem', maxWidth: 400 }}>
                    <Search
                        size={16}
                        style={{
                            position: 'absolute',
                            left: '0.75rem',
                            top: '50%',
                            transform: 'translateY(-50%)',
                            color: 'var(--text-muted)',
                        }}
                    />
                    <input
                        className="form-input"
                        placeholder="Buscar por título, mensagem ou assistida..."
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                        style={{ paddingLeft: '2.25rem' }}
                    />
                </div>

                {/* Notificações List */}
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                    {filtered.map((n) => {
                        const tipoInfo = tipoLabels[n.tipo] || tipoLabels.sistema;
                        const prioInfo = prioridadeLabels[n.prioridade] || prioridadeLabels.normal;
                        const assistidaNome = (n as any).assistida?.nome_completo;

                        return (
                            <div key={n.id} className="card flex items-center gap-3" style={{ padding: '1rem 1.25rem' }}>
                                <div className={`stat-icon ${tipoInfo.color}`} style={{ width: 42, height: 42, flexShrink: 0 }}>
                                    <Bell size={18} />
                                </div>
                                <div style={{ flex: 1, minWidth: 0 }}>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.25rem', flexWrap: 'wrap' }}>
                                        <span style={{ fontWeight: 600, fontSize: 'var(--font-size-sm)' }}>
                                            {n.titulo}
                                        </span>
                                        <span className={`badge ${prioInfo.badge}`} style={{ fontSize: '0.65rem' }}>
                                            {prioInfo.label}
                                        </span>
                                    </div>
                                    <div className="text-xs text-muted" style={{ marginBottom: '0.25rem' }}>
                                        {n.mensagem.length > 100 ? n.mensagem.slice(0, 100) + '…' : n.mensagem}
                                    </div>
                                    <div className="text-xs text-muted">
                                        {assistidaNome ? `Para: ${assistidaNome}` : 'Para: Todas'}
                                        {' • '}
                                        {new Date(n.created_at).toLocaleString('pt-BR')}
                                    </div>
                                </div>
                                <div className="flex items-center gap-1" style={{ flexShrink: 0 }}>
                                    {statusIcons[n.status]}
                                    <span className={`badge ${statusBadges[n.status]}`} style={{ textTransform: 'capitalize', fontSize: '0.7rem' }}>
                                        {n.status}
                                    </span>
                                </div>
                            </div>
                        );
                    })}

                    {filtered.length === 0 && (
                        <div className="card">
                            <div className="empty-state">
                                <Bell size={40} style={{ color: 'var(--text-muted)', marginBottom: '0.5rem' }} />
                                <div className="empty-state-title">
                                    {isLoading ? 'Carregando...' : 'Nenhuma notificação encontrada'}
                                </div>
                                <div className="empty-state-text">
                                    {search ? 'Tente ajustar sua busca.' : 'Envie a primeira notificação clicando no botão acima.'}
                                </div>
                            </div>
                        </div>
                    )}
                </div>

                {/* Footer */}
                <div className="flex items-center justify-between mt-4">
                    <span className="text-sm text-muted">
                        Mostrando {filtered.length} de {notificacoes.length} notificações
                    </span>
                </div>
            </div>

            {/* Modal — Nova Notificação */}
            {showModal && (
                <div className="modal-overlay" onClick={() => setShowModal(false)}>
                    <div className="modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 520 }}>
                        <div className="modal-header">
                            <h2 className="modal-title">Nova Notificação</h2>
                            <button className="btn btn-ghost btn-icon" onClick={() => setShowModal(false)}>
                                <X size={18} />
                            </button>
                        </div>
                        <div className="modal-body">
                            <div className="form-group">
                                <label className="form-label">Título *</label>
                                <input
                                    className="form-input"
                                    placeholder="Ex: Visita agendada"
                                    value={titulo}
                                    onChange={(e) => setTitulo(e.target.value)}
                                />
                            </div>
                            <div className="form-group">
                                <label className="form-label">Mensagem *</label>
                                <textarea
                                    className="form-input"
                                    placeholder="Ex: Informamos que um de nossos agentes fará uma visita de acompanhamento..."
                                    value={mensagem}
                                    onChange={(e) => setMensagem(e.target.value)}
                                    style={{ minHeight: '100px', resize: 'vertical' }}
                                />
                            </div>
                            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem' }}>
                                <div className="form-group">
                                    <label className="form-label">Tipo</label>
                                    <select className="form-input" value={tipo} onChange={(e) => setTipo(e.target.value as NotificacaoTipo)}>
                                        <option value="sistema">Sistema</option>
                                        <option value="discreta">Discreta</option>
                                        <option value="medida">Medida</option>
                                        <option value="ronda">Ronda</option>
                                        <option value="sos">SOS</option>
                                    </select>
                                </div>
                                <div className="form-group">
                                    <label className="form-label">Prioridade</label>
                                    <select className="form-input" value={prioridade} onChange={(e) => setPrioridade(e.target.value as NotificacaoPrioridade)}>
                                        <option value="baixa">Baixa</option>
                                        <option value="normal">Normal</option>
                                        <option value="alta">Alta</option>
                                        <option value="urgente">Urgente</option>
                                    </select>
                                </div>
                            </div>
                            <div className="form-group">
                                <label className="form-label">Destinatária (opcional)</label>
                                <select className="form-input" value={assistidaId} onChange={(e) => setAssistidaId(e.target.value)}>
                                    <option value="">Todas as assistidas</option>
                                    {assistidasList.map((a) => (
                                        <option key={a.id} value={a.id}>{a.nome_completo}</option>
                                    ))}
                                </select>
                            </div>
                            <div style={{ display: 'flex', gap: '0.75rem', marginTop: '1.5rem' }}>
                                <button
                                    className="btn btn-secondary"
                                    style={{ flex: 1, justifyContent: 'center' }}
                                    onClick={() => setShowModal(false)}
                                >
                                    Cancelar
                                </button>
                                <button
                                    className="btn btn-primary"
                                    style={{ flex: 2, justifyContent: 'center' }}
                                    disabled={isSaving || !titulo.trim() || !mensagem.trim()}
                                    onClick={handleSendNotification}
                                >
                                    <Send size={16} />
                                    {isSaving ? 'Enviando...' : 'Enviar Notificação'}
                                </button>
                            </div>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}

