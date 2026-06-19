import { useState, useEffect } from 'react';
import { Bell, Send, Clock, Check, CheckCheck, X, AlertTriangle, RefreshCw, Plus, Search, Trash2, ShieldAlert, TrendingUp } from 'lucide-react';
import { supabase } from '../lib/supabase';
import useAuthStore from '../store/authStore';
import type { NotificacaoPersonalizada, NotificacaoTipo, NotificacaoPrioridade } from '../types';
import { fetchPushFailures, requestPushResend, type PushFailureItem } from '../services/notificationAdminService';
import { triggerPushDispatch } from '../services/pushNotificationService';
import { getEscalationLevel, escalationLevelConfig, priorityConfig, checkAndEscalateNotifications } from '../services/notificationEscalationService';
import { logAuditAction } from '../services/auditService';
import { useCityBlock } from '../hooks/useCityBlock';

export default function NotificacoesPage() {
    const { profile, selectedCityId, isMaster } = useAuthStore();
    const { checkBlock } = useCityBlock();
    const [notificacoes, setNotificacoes] = useState<NotificacaoPersonalizada[]>([]);
    const [isLoading, setIsLoading] = useState(false);
    const [search, setSearch] = useState('');
    const [showModal, setShowModal] = useState(false);

    // Form state
    const [titulo, setTitulo] = useState('');
    const [mensagem, setMensagem] = useState('');
    const [tipo, setTipo] = useState<NotificacaoTipo>('sistema');
    const [prioridade, setPrioridade] = useState<NotificacaoPrioridade>('normal');
    const [destinatarioTipo, setDestinatarioTipo] = useState<'todas_assistidas' | 'assistida' | 'admin' | 'coordenador' | 'todos_admins' | 'todos_coordenadores'>('todas_assistidas');
    const [destinatarioId, setDestinatarioId] = useState('');
    const [modalCidadeId, setModalCidadeId] = useState('');
    const [assistidaId, setAssistidaId] = useState('');
    const [assistidasList, setAssistidasList] = useState<{ id: string; nome_completo: string }[]>([]);
    const [usuariosList, setUsuariosList] = useState<{ id: string; nome: string; tipo: string; cidade_id: string | null }[]>([]);
    const [cidadesList, setCidadesList] = useState<{ id: string; nome: string }[]>([]);
    const [isSaving, setIsSaving] = useState(false);
    const [pushFailures, setPushFailures] = useState<PushFailureItem[]>([]);
    const [isLoadingFailures, setIsLoadingFailures] = useState(false);
    const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
    const [isDeleting, setIsDeleting] = useState(false);

    useEffect(() => {
        fetchNotificacoes();
        fetchAssistidas();
        fetchFailures();
        if (isMaster()) {
            fetchCidades();
            fetchUsuarios();
        }
        // Check escalations periodically
        const targetCityId = isMaster() ? selectedCityId || profile?.cidade_id : profile?.cidade_id;
        checkAndEscalateNotifications(targetCityId || undefined);
        const escalationInterval = setInterval(() => {
            checkAndEscalateNotifications(targetCityId || undefined);
        }, 120_000); // Check every 2 minutes
        return () => clearInterval(escalationInterval);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [selectedCityId, profile?.cidade_id]);

    const fetchFailures = async () => {
        setIsLoadingFailures(true);
        try {
            const data = await fetchPushFailures(40);
            setPushFailures(data);
        } catch (err) {
            console.error('Erro ao buscar falhas de push:', err);
        } finally {
            setIsLoadingFailures(false);
        }
    };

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

    const fetchAssistidas = async (cidadeOverride?: string) => {
        const cid = cidadeOverride || (isMaster() ? selectedCityId || profile?.cidade_id : profile?.cidade_id);
        let query = supabase.from('assistidas').select('id, nome_completo').eq('ativa', true);
        if (cid) query = query.eq('cidade_id', cid);
        const { data } = await query;
        if (data) setAssistidasList(data);
    };

    const fetchCidades = async () => {
        const { data } = await supabase.from('cidades').select('id, nome').order('nome');
        if (data) setCidadesList(data);
    };

    const fetchUsuarios = async (cidadeOverride?: string) => {
        let query = supabase.from('usuarios').select('id, nome, tipo, cidade_id').eq('ativo', true).in('tipo', ['admin', 'coordenador']);
        const cid = cidadeOverride || selectedCityId;
        if (cid) query = query.eq('cidade_id', cid);
        const { data } = await query;
        if (data) setUsuariosList(data);
    };

    const handleSendNotification = async () => {
        if (checkBlock()) return;
        if (!titulo.trim() || !mensagem.trim()) {
            alert('Preencha o título e a mensagem.');
            return;
        }

        setIsSaving(true);
        try {
            const targetCityId = isMaster()
                ? (modalCidadeId || selectedCityId || profile?.cidade_id)
                : profile?.cidade_id;
            if (!targetCityId) {
                alert('Selecione uma cidade.');
                return;
            }

            // Determinar destinatário para o registro e para o push
            let recipientProfiles: string[] | null = null;
            let recipientUserIds: string[] | null = null;
            let assistidaIdFinal: string | null = null;
            let deepLink = '/minhas-notificacoes';
            let paraLabel = '';

            switch (destinatarioTipo) {
                case 'todas_assistidas':
                    recipientProfiles = ['assistida'];
                    paraLabel = 'Todas as assistidas';
                    deepLink = '/minhas-notificacoes';
                    break;
                case 'assistida':
                    assistidaIdFinal = destinatarioId || null;
                    paraLabel = assistidasList.find(a => a.id === destinatarioId)?.nome_completo || 'Assistida';
                    deepLink = `/minhas-notificacoes`;
                    break;
                case 'todos_admins':
                    recipientProfiles = ['admin'];
                    paraLabel = 'Todos os admins';
                    deepLink = '/notificacoes';
                    break;
                case 'todos_coordenadores':
                    recipientProfiles = ['coordenador'];
                    paraLabel = 'Todos os coordenadores';
                    deepLink = '/notificacoes';
                    break;
                case 'admin':
                case 'coordenador':
                    if (!destinatarioId) { alert('Selecione o destinatário.'); setIsSaving(false); return; }
                    recipientUserIds = [destinatarioId];
                    paraLabel = usuariosList.find(u => u.id === destinatarioId)?.nome || 'Usuário';
                    deepLink = '/notificacoes';
                    break;
            }

            const { error } = await supabase.from('notificacoes_personalizadas').insert([{
                titulo,
                mensagem,
                tipo,
                prioridade,
                cidade_id: targetCityId,
                assistida_id: assistidaIdFinal,
                enviada_por: profile?.id,
                status: 'enviada',
                enviada_em: new Date().toISOString(),
            }]);

            if (error) throw error;

            const { error: queueError } = await supabase.rpc('queue_push_notification', {
                p_event_type: 'notificacao_manual',
                p_titulo: titulo,
                p_mensagem: mensagem,
                p_cidade_id: targetCityId,
                p_assistida_id: assistidaIdFinal,
                p_recipient_profiles: recipientProfiles,
                p_recipient_user_ids: recipientUserIds,
                p_deep_link: deepLink,
                p_payload: {
                    tipo,
                    prioridade,
                    origem: 'notificacoes_page',
                    para: paraLabel,
                },
                p_prioridade: prioridade,
                p_scheduled_for: new Date().toISOString(),
                p_idempotency_key: `manual:${profile?.id}:${Date.now()}`,
            });

            if (queueError) throw queueError;

            triggerPushDispatch();

            // Registrar no audit log
            logAuditAction({
                acao: 'notificacao_enviada',
                entidade_tipo: 'notificacoes',
                usuario_id: profile?.id,
                cidade_id: targetCityId,
                detalhes: { titulo, tipo, prioridade, para: paraLabel },
            });

            setShowModal(false);
            setTitulo('');
            setMensagem('');
            setTipo('sistema');
            setPrioridade('normal');
            setDestinatarioTipo('todas_assistidas');
            setDestinatarioId('');
            setAssistidaId('');
            setModalCidadeId('');
            fetchNotificacoes();
            fetchFailures();
        } catch (error: any) {
            alert('Erro ao enviar notificação: ' + error.message);
        } finally {
            setIsSaving(false);
        }
    };

    const handleDeleteSelected = async () => {
        if (selectedIds.size === 0) return;
        if (!confirm(`Excluir ${selectedIds.size} notificação(ões)? Esta ação não pode ser desfeita.`)) return;
        setIsDeleting(true);
        try {
            const { error } = await supabase
                .from('notificacoes_personalizadas')
                .delete()
                .in('id', Array.from(selectedIds));
            if (error) throw error;
            setSelectedIds(new Set());
            fetchNotificacoes();
        } catch (err: any) {
            alert('Erro ao excluir: ' + (err.message || JSON.stringify(err)));
        } finally {
            setIsDeleting(false);
        }
    };

    const handleDeleteSingle = async (id: string) => {
        if (!confirm('Excluir esta notificação?')) return;
        setIsDeleting(true);
        try {
            const { error } = await supabase
                .from('notificacoes_personalizadas')
                .delete()
                .eq('id', id);
            if (error) throw error;
            setNotificacoes(prev => prev.filter(n => n.id !== id));
            setSelectedIds(prev => { const s = new Set(prev); s.delete(id); return s; });
        } catch (err: any) {
            alert('Erro ao excluir: ' + (err.message || JSON.stringify(err)));
        } finally {
            setIsDeleting(false);
        }
    };

    const toggleSelect = (id: string) => {
        setSelectedIds(prev => {
            const s = new Set(prev);
            if (s.has(id)) s.delete(id); else s.add(id);
            return s;
        });
    };

    const toggleSelectAll = () => {
        if (selectedIds.size === filtered.length) {
            setSelectedIds(new Set());
        } else {
            setSelectedIds(new Set(filtered.map(n => n.id)));
        }
    };

    const handleResend = async (outboxId: string) => {
        try {
            await requestPushResend(outboxId);
            await triggerPushDispatch();
            fetchFailures();
        } catch (error: any) {
            alert('Erro ao solicitar reenvio: ' + error.message);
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

                {/* Search + Delete controls */}
                <div style={{ display: 'flex', alignItems: 'center', gap: '1rem', marginBottom: '1.5rem', flexWrap: 'wrap' }}>
                <div style={{ position: 'relative', maxWidth: 400, flex: 1, minWidth: 200 }}>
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
                {isMaster() && filtered.length > 0 && (
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                        <label style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', cursor: 'pointer', fontSize: 'var(--font-size-sm)', color: 'var(--text-muted)' }}>
                            <input
                                type="checkbox"
                                checked={selectedIds.size === filtered.length && filtered.length > 0}
                                onChange={toggleSelectAll}
                                style={{ accentColor: 'var(--danger-500)' }}
                            />
                            Selecionar tudo
                        </label>
                        {selectedIds.size > 0 && (
                            <button
                                className="btn btn-sm"
                                style={{ background: 'var(--danger-500)', color: '#fff', gap: '0.35rem' }}
                                onClick={handleDeleteSelected}
                                disabled={isDeleting}
                            >
                                <Trash2 size={14} />
                                Excluir ({selectedIds.size})
                            </button>
                        )}
                    </div>
                )}
                </div>

                {/* Notificações List */}
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                    {filtered.map((n) => {
                        const tipoInfo = tipoLabels[n.tipo] || tipoLabels.sistema;
                        const prioInfo = prioridadeLabels[n.prioridade] || prioridadeLabels.normal;
                        const assistidaNome = (n as any).assistida?.nome_completo;
                        const escalation = getEscalationLevel(n.prioridade, n.status, n.created_at);
                        const escConfig = escalationLevelConfig[escalation];
                        const prioConfig = priorityConfig[n.prioridade];
                        const isEscalated = escalation !== 'normal';

                        return (
                            <div key={n.id} className="card flex items-center gap-3" style={{
                                padding: '1rem 1.25rem',
                                borderLeft: isEscalated
                                    ? `3px solid ${escConfig.color}`
                                    : selectedIds.has(n.id) ? '3px solid var(--danger-500)' : undefined,
                            }}>
                                {isMaster() && (
                                    <input
                                        type="checkbox"
                                        checked={selectedIds.has(n.id)}
                                        onChange={() => toggleSelect(n.id)}
                                        style={{ accentColor: 'var(--danger-500)', flexShrink: 0, cursor: 'pointer' }}
                                    />
                                )}
                                <div className={`stat-icon ${tipoInfo.color}`} style={{ width: 42, height: 42, flexShrink: 0 }}>
                                    {isEscalated ? <ShieldAlert size={18} /> : <Bell size={18} />}
                                </div>
                                <div style={{ flex: 1, minWidth: 0 }}>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.25rem', flexWrap: 'wrap' }}>
                                        <span style={{ fontWeight: 600, fontSize: 'var(--font-size-sm)' }}>
                                            {n.titulo}
                                        </span>
                                        {/* Priority indicator */}
                                        <span title={`Prioridade: ${prioConfig.label}`} style={{
                                            fontSize: '0.7rem', color: prioConfig.color, fontWeight: 700,
                                        }}>
                                            {prioConfig.icon}
                                        </span>
                                        <span className={`badge ${prioInfo.badge}`} style={{ fontSize: '0.65rem' }}>
                                            {prioInfo.label}
                                        </span>
                                        {/* Escalation badge */}
                                        {isEscalated && (
                                            <span className={`badge ${escConfig.badge}`} style={{
                                                fontSize: '0.6rem', display: 'flex', alignItems: 'center', gap: '0.2rem',
                                                animation: escalation === 'emergencia' ? 'pulse 1.5s infinite' : undefined,
                                            }}>
                                                <TrendingUp size={10} />
                                                {escConfig.label}
                                            </span>
                                        )}
                                    </div>
                                    <div className="text-xs text-muted" style={{ marginBottom: '0.25rem' }}>
                                        {n.mensagem.length > 100 ? n.mensagem.slice(0, 100) + '…' : n.mensagem}
                                    </div>
                                    <div className="text-xs text-muted">
                                        {assistidaNome ? `Para: ${assistidaNome}` : 'Para: Todas'}
                                        {' • '}
                                        {new Date(n.created_at).toLocaleString('pt-BR')}
                                        {isEscalated && (
                                            <span style={{ color: escConfig.color, fontWeight: 600 }}>
                                                {' • '} Escalação: {escConfig.label}
                                            </span>
                                        )}
                                    </div>
                                </div>
                                <div className="flex items-center gap-2" style={{ flexShrink: 0 }}>
                                    {statusIcons[n.status]}
                                    <span className={`badge ${statusBadges[n.status]}`} style={{ textTransform: 'capitalize', fontSize: '0.7rem' }}>
                                        {n.status}
                                    </span>
                                    {isMaster() && (
                                        <button
                                            className="btn btn-ghost btn-icon"
                                            title="Excluir notificação"
                                            onClick={() => handleDeleteSingle(n.id)}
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

                <div className="card" style={{ marginTop: '1.5rem' }}>
                    <div className="card-header flex justify-between items-center">
                        <h3 className="card-title">Falhas de Push (Reenvio Manual)</h3>
                        <button className="btn btn-secondary btn-sm" onClick={fetchFailures} disabled={isLoadingFailures}>
                            <RefreshCw size={14} className={isLoadingFailures ? 'spin' : ''} />
                            Atualizar
                        </button>
                    </div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                        {pushFailures.map((failure) => (
                            <div key={failure.id} className="card" style={{ padding: '0.75rem 1rem', border: '1px solid var(--border-color)' }}>
                                <div className="flex items-center justify-between" style={{ gap: '1rem' }}>
                                    <div>
                                        <div style={{ fontWeight: 600 }}>{failure.titulo}</div>
                                        <div className="text-xs text-muted" style={{ marginTop: '0.25rem' }}>
                                            {failure.event_type} • Tentativas {failure.attempts}/{failure.max_attempts}
                                        </div>
                                        {failure.last_error && (
                                            <div className="text-xs" style={{ color: 'var(--danger-500)', marginTop: '0.25rem' }}>
                                                {failure.last_error}
                                            </div>
                                        )}
                                    </div>
                                    <button className="btn btn-primary btn-sm" onClick={() => handleResend(failure.id)}>
                                        Reenviar
                                    </button>
                                </div>
                            </div>
                        ))}

                        {!isLoadingFailures && pushFailures.length === 0 && (
                            <div className="text-sm text-muted" style={{ padding: '0.5rem 0.25rem' }}>
                                Nenhuma falha pendente para reenvio.
                            </div>
                        )}
                    </div>
                </div>
            </div>

            {/* Modal — Nova Notificação */}
            {showModal && (
                <div className="modal-overlay" onClick={() => setShowModal(false)}>
                    <div className="modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 560 }}>
                        <div className="modal-header">
                            <h2 className="modal-title">Nova Notificação</h2>
                            <button className="btn btn-ghost btn-icon" onClick={() => setShowModal(false)}>
                                <X size={18} />
                            </button>
                        </div>
                        <div className="modal-body">
                            {/* Cidade (master) */}
                            {isMaster() && (
                                <div className="form-group">
                                    <label className="form-label">Cidade *</label>
                                    <select
                                        className="form-input"
                                        value={modalCidadeId}
                                        onChange={(e) => {
                                            setModalCidadeId(e.target.value);
                                            setDestinatarioId('');
                                            if (e.target.value) {
                                                fetchAssistidas(e.target.value);
                                                fetchUsuarios(e.target.value);
                                            }
                                        }}
                                    >
                                        <option value="">Selecione a cidade</option>
                                        {cidadesList.map(c => (
                                            <option key={c.id} value={c.id}>{c.nome}</option>
                                        ))}
                                    </select>
                                </div>
                            )}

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

                            {/* Destinatário */}
                            <div className="form-group">
                                <label className="form-label">Enviar para</label>
                                <select
                                    className="form-input"
                                    value={destinatarioTipo}
                                    onChange={(e) => {
                                        setDestinatarioTipo(e.target.value as any);
                                        setDestinatarioId('');
                                    }}
                                >
                                    <option value="todas_assistidas">📱 Todas as Assistidas</option>
                                    <option value="assistida">👩 Assistida específica</option>
                                    {isMaster() && <option value="todos_admins">👮 Todos os Admins</option>}
                                    {isMaster() && <option value="todos_coordenadores">🎯 Todos os Coordenadores</option>}
                                    {isMaster() && <option value="admin">👮 Admin específico</option>}
                                    {isMaster() && <option value="coordenador">🎯 Coordenador específico</option>}
                                </select>
                            </div>

                            {/* Seletor de pessoa específica */}
                            {destinatarioTipo === 'assistida' && (
                                <div className="form-group">
                                    <label className="form-label">Assistida</label>
                                    <select className="form-input" value={destinatarioId} onChange={(e) => setDestinatarioId(e.target.value)}>
                                        <option value="">Selecione...</option>
                                        {assistidasList.map((a) => (
                                            <option key={a.id} value={a.id}>{a.nome_completo}</option>
                                        ))}
                                    </select>
                                </div>
                            )}

                            {(destinatarioTipo === 'admin' || destinatarioTipo === 'coordenador') && (
                                <div className="form-group">
                                    <label className="form-label">{destinatarioTipo === 'admin' ? 'Admin' : 'Coordenador'}</label>
                                    <select className="form-input" value={destinatarioId} onChange={(e) => setDestinatarioId(e.target.value)}>
                                        <option value="">Selecione...</option>
                                        {usuariosList
                                            .filter(u => u.tipo === destinatarioTipo)
                                            .map((u) => (
                                                <option key={u.id} value={u.id}>{u.nome}</option>
                                            ))}
                                    </select>
                                </div>
                            )}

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

