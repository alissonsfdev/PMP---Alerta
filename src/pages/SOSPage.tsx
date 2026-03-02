import { useState, useEffect, useRef } from 'react';
import { AlertTriangle, Clock, CheckCircle, MapPin, User, Check, X, Volume2, VolumeX, Navigation, FileText } from 'lucide-react';
import { supabase } from '../lib/supabase';
import useAuthStore from '../store/authStore';
import type { AlertaSOS, SOSStatus } from '../types';

export default function SOSPage() {
    const { profile, selectedCityId, isMaster } = useAuthStore();
    const [filter, setFilter] = useState<'todos' | 'ativo' | 'finalizado'>('todos');
    const [alertas, setAlertas] = useState<AlertaSOS[]>([]);
    const [isLoading, setIsLoading] = useState(false);
    const [sireneMuted, setSireneMuted] = useState(false);
    const sireneRef = useRef<HTMLAudioElement | null>(null);
    const prevAtivosRef = useRef<number>(0);

    // Inicializar audio de sirene
    useEffect(() => {
        // Usar Web Audio API para gerar um som de sirene
        const audioCtx = new (window.AudioContext || (window as any).webkitAudioContext)();
        const sampleRate = audioCtx.sampleRate;
        const duration = 3; // 3 segundos
        const buffer = audioCtx.createBuffer(1, sampleRate * duration, sampleRate);
        const data = buffer.getChannelData(0);

        for (let i = 0; i < data.length; i++) {
            const t = i / sampleRate;
            // Som de sirene: oscilação entre 600Hz e 1200Hz
            const freq = 600 + 600 * Math.sin(2 * Math.PI * 1.5 * t);
            data[i] = 0.3 * Math.sin(2 * Math.PI * freq * t);
        }

        // Guardar contexto e buffer para tocar depois
        (sireneRef as any).audioCtx = audioCtx;
        (sireneRef as any).buffer = buffer;

        return () => { audioCtx.close(); };
    }, []);

    const statusConfig: Record<SOSStatus, { label: string; badge: string; icon: any }> = {
        ativo: { label: 'Ativo', badge: 'badge-danger', icon: AlertTriangle },
        confirmado: { label: 'Confirmado', badge: 'badge-warning', icon: Clock },
        em_deslocamento: { label: 'Em Deslocamento', badge: 'badge-info', icon: Navigation },
        no_local: { label: 'No Local', badge: 'badge-primary', icon: MapPin },
        finalizado: { label: 'Finalizado', badge: 'badge-success', icon: CheckCircle },
        cancelado: { label: 'Cancelado', badge: 'badge-secondary', icon: X },
    };

    useEffect(() => {
        fetchAlertas();

        // Subscribe to real-time SOS updates
        const channel = supabase
            .channel('alertas_sos_changes')
            .on(
                'postgres_changes',
                {
                    event: '*',
                    schema: 'public',
                    table: 'alertas_sos',
                },
                () => {
                    fetchAlertas();
                }
            )
            .subscribe();

        return () => {
            supabase.removeChannel(channel);
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [selectedCityId, profile?.cidade_id]);

    const fetchAlertas = async () => {
        setIsLoading(true);
        let query = supabase
            .from('alertas_sos')
            .select(`
                *,
                assistida:assistida_id (nome_completo, telefone),
                admin_responsavel:admin_responsavel_id (nome)
            `)
            .order('created_at', { ascending: false })
            .limit(50);

        const targetCityId = isMaster() ? selectedCityId || profile?.cidade_id : profile?.cidade_id;

        if (targetCityId) {
            query = query.eq('cidade_id', targetCityId);
        }

        const { data, error } = await query;
        setIsLoading(false);

        if (!error && data) {
            const newAlertas = data as unknown as AlertaSOS[];
            const newAtivos = newAlertas.filter(a => ['ativo', 'confirmado', 'em_deslocamento'].includes(a.status)).length;

            // Tocar sirene se há novos alertas ativos
            if (newAtivos > prevAtivosRef.current && prevAtivosRef.current >= 0 && !sireneMuted) {
                playSirene();
            }
            prevAtivosRef.current = newAtivos;

            setAlertas(newAlertas);
        }
    };

    const playSirene = () => {
        try {
            const audioCtx = (sireneRef as any).audioCtx as AudioContext;
            const buffer = (sireneRef as any).buffer as AudioBuffer;
            if (!audioCtx || !buffer) return;

            // Resumir contexto (necessário após interação do usuário)
            if (audioCtx.state === 'suspended') audioCtx.resume();

            const source = audioCtx.createBufferSource();
            source.buffer = buffer;
            source.connect(audioCtx.destination);
            source.start();
        } catch (err) {
            console.error('Erro ao tocar sirene:', err);
        }
    };

    const handleUpdateStatus = async (id: string, newStatus: SOSStatus, relatorio?: string, lat?: number, lng?: number) => {
        try {
            const updates: any = { status: newStatus, admin_responsavel_id: profile?.id };

            if (newStatus === 'confirmado') updates.confirmado_em = new Date().toISOString();
            if (newStatus === 'em_deslocamento') {
                updates.em_deslocamento_em = new Date().toISOString();
                if (lat && lng) {
                    setNavChoiceCoords({ lat, lng });
                    setShowNavChoice(true);
                }
            }
            if (newStatus === 'no_local') updates.chegou_local_em = new Date().toISOString();
            if (newStatus === 'finalizado') {
                updates.finalizado_em = new Date().toISOString();
                if (relatorio) updates.relatorio = relatorio;
            }

            const { error } = await supabase
                .from('alertas_sos')
                .update(updates)
                .eq('id', id);

            if (error) throw error;

            fetchAlertas();
        } catch (error: any) {
            alert('Erro ao atualizar status do alerta: ' + error.message);
        }
    };

    // Report modal state
    const [showReportModal, setShowReportModal] = useState(false);
    const [reportAlertaId, setReportAlertaId] = useState<string | null>(null);
    const [reportText, setReportText] = useState('');
    const [isSavingReport, setIsSavingReport] = useState(false);

    // Modal de escolha de Navegação SOS
    const [showNavChoice, setShowNavChoice] = useState(false);
    const [navChoiceCoords, setNavChoiceCoords] = useState<{ lat: number, lng: number } | null>(null);

    const handleOpenReport = (alertaId: string) => {
        setReportAlertaId(alertaId);
        setReportText('');
        setShowReportModal(true);
    };

    const handleSubmitReport = async () => {
        if (!reportAlertaId) return;
        if (!reportText.trim()) {
            alert('O relatório não pode estar vazio.');
            return;
        }
        setIsSavingReport(true);
        await handleUpdateStatus(reportAlertaId, 'finalizado', reportText);
        setIsSavingReport(false);
        setShowReportModal(false);
        setReportAlertaId(null);
        setReportText('');
    };

    const filtered = alertas.filter(
        (a) => filter === 'todos' ||
            a.status === filter ||
            (filter === 'ativo' && ['ativo', 'confirmado', 'em_deslocamento', 'no_local'].includes(a.status)) ||
            (filter === 'finalizado' && ['finalizado', 'cancelado'].includes(a.status))
    );

    const tempoDecorrido = (created: string) => {
        const diff = Date.now() - new Date(created).getTime();
        const min = Math.floor(diff / 60000);
        if (min < 60) return `${min}min`;
        return `${Math.floor(min / 60)}h ${min % 60}min`;
    };

    const ativosCount = alertas.filter(a => ['ativo', 'confirmado', 'em_deslocamento', 'no_local'].includes(a.status)).length;

    return (
        <div className="fade-in">
            <div className="header">
                <h1 className="header-title">Alertas SOS</h1>
                <div className="header-actions">
                    <button
                        className={`btn btn-sm ${sireneMuted ? 'btn-secondary' : 'btn-danger'}`}
                        onClick={() => setSireneMuted(!sireneMuted)}
                        title={sireneMuted ? 'Ativar sirene' : 'Silenciar sirene'}
                    >
                        {sireneMuted ? <VolumeX size={14} /> : <Volume2 size={14} />}
                        {sireneMuted ? 'Som Off' : 'Som On'}
                    </button>
                    <span className="badge badge-danger" style={{ fontSize: 'var(--font-size-sm)' }}>
                        <AlertTriangle size={14} />
                        {ativosCount} ativos
                    </span>
                </div>
            </div>

            <div className="page-content">
                {/* Filters */}
                <div className="flex items-center gap-2 mb-4">
                    {(['todos', 'ativo', 'finalizado'] as const).map((f) => (
                        <button
                            key={f}
                            className={`btn btn-sm ${filter === f ? 'btn-primary' : 'btn-secondary'}`}
                            onClick={() => setFilter(f)}
                        >
                            {f.charAt(0).toUpperCase() + f.slice(1)}
                        </button>
                    ))}
                    {isLoading && <span className="text-sm text-muted ml-2">Atualizando...</span>}
                </div>

                {/* SOS Cards */}
                <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                    {filtered.map((alerta) => {
                        const cfg = statusConfig[alerta.status] || statusConfig['ativo'];
                        const StatusIcon = cfg.icon;
                        const isActive = ['ativo', 'confirmado', 'em_deslocamento', 'no_local'].includes(alerta.status);

                        return (
                            <div
                                key={alerta.id}
                                className="card"
                                style={{
                                    borderLeft: `4px solid ${isActive ? 'var(--danger-500)' : alerta.status === 'finalizado' ? 'var(--success-500)' : 'var(--warning-500)'}`,
                                    animation: alerta.status === 'ativo' ? 'sosPulse 2s ease-in-out infinite' : 'none',
                                }}
                            >
                                <div className="flex items-center justify-between" style={{ flexWrap: 'wrap', gap: '0.75rem' }}>
                                    <div className="flex items-center gap-3">
                                        <div
                                            className={`stat-icon ${alerta.status === 'ativo' ? 'red' : alerta.status === 'finalizado' ? 'green' : 'yellow'}`}
                                        >
                                            <StatusIcon size={22} />
                                        </div>
                                        <div>
                                            <div style={{ fontWeight: 700, fontSize: 'var(--font-size-base)' }}>
                                                {alerta.assistida?.nome_completo || 'Assistida Excluída ou Desconhecida'}
                                            </div>
                                            <div className="text-xs text-muted flex items-center gap-2" style={{ marginTop: '0.25rem' }}>
                                                <Clock size={12} />
                                                {tempoDecorrido(alerta.created_at)} atrás
                                                {alerta.fora_residencia && (
                                                    <span className="badge badge-warning" style={{ marginLeft: '0.25rem' }}>
                                                        Fora da residência
                                                    </span>
                                                )}
                                                {alerta.assistida?.telefone && (
                                                    <span style={{ marginLeft: '0.5rem' }}>📞 {alerta.assistida.telefone}</span>
                                                )}
                                            </div>
                                        </div>
                                    </div>

                                    <div className="flex items-center gap-3">
                                        <span className={`badge ${cfg.badge}`}>
                                            <StatusIcon size={12} />
                                            {cfg.label}
                                        </span>

                                        {alerta.status === 'ativo' && (
                                            <button className="btn btn-warning btn-sm" onClick={() => handleUpdateStatus(alerta.id, 'confirmado')}>
                                                <Check size={14} /> Recebido
                                            </button>
                                        )}
                                        {alerta.status === 'confirmado' && (
                                            <button className="btn btn-info btn-sm" onClick={() => handleUpdateStatus(alerta.id, 'em_deslocamento', undefined, alerta.latitude_inicial, alerta.longitude_inicial)}>
                                                <Navigation size={14} /> Em Deslocamento
                                            </button>
                                        )}
                                        {alerta.status === 'em_deslocamento' && (
                                            <button className="btn btn-primary btn-sm" onClick={() => handleUpdateStatus(alerta.id, 'no_local')}>
                                                <MapPin size={14} /> Cheguei no Local
                                            </button>
                                        )}
                                        {alerta.status === 'no_local' && (
                                            <button className="btn btn-success btn-sm" onClick={() => handleOpenReport(alerta.id)}>
                                                <FileText size={14} /> Fazer Relatório & Encerrar
                                            </button>
                                        )}

                                        {/* Master: Encerrar direto (pula etapas) */}
                                        {isMaster() && isActive && alerta.status !== 'no_local' && (
                                            <button
                                                className="btn btn-sm"
                                                style={{
                                                    background: 'var(--success-500)',
                                                    color: 'white',
                                                    border: 'none',
                                                }}
                                                onClick={() => handleOpenReport(alerta.id)}
                                                title="Encerrar SOS diretamente (Master)"
                                            >
                                                <CheckCircle size={14} /> Encerrar Direto
                                            </button>
                                        )}

                                        {/* Master: Cancelar SOS */}
                                        {isMaster() && isActive && (
                                            <button
                                                className="btn btn-ghost btn-sm"
                                                style={{ color: 'var(--text-muted)' }}
                                                onClick={() => {
                                                    if (window.confirm('Tem certeza que deseja CANCELAR este acionamento SOS? Esta ação não pode ser desfeita.')) {
                                                        handleUpdateStatus(alerta.id, 'cancelado');
                                                    }
                                                }}
                                                title="Cancelar SOS (Master)"
                                            >
                                                <X size={14} /> Cancelar
                                            </button>
                                        )}
                                    </div>
                                </div>

                                {/* Timeline de Status */}
                                {(alerta.confirmado_em || alerta.em_deslocamento_em || alerta.chegou_local_em || alerta.finalizado_em) && (
                                    <div style={{ marginTop: '0.75rem', paddingTop: '0.75rem', borderTop: '1px solid var(--border-color)' }}>
                                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', fontSize: 'var(--font-size-xs)', color: 'var(--text-muted)' }}>
                                            <span>📩 SOS: {new Date(alerta.created_at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</span>
                                            {alerta.confirmado_em && <span>→ ✅ Recebido: {new Date(alerta.confirmado_em).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</span>}
                                            {alerta.em_deslocamento_em && <span>→ 🚔 Deslocando: {new Date(alerta.em_deslocamento_em).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</span>}
                                            {alerta.chegou_local_em && <span>→ 📍 No Local: {new Date(alerta.chegou_local_em).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</span>}
                                            {alerta.finalizado_em && <span>→ ✔️ Encerrado: {new Date(alerta.finalizado_em).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</span>}
                                        </div>
                                    </div>
                                )}

                                {/* Relatório (se finalizado) */}
                                {alerta.relatorio && (
                                    <div style={{ marginTop: '0.5rem', padding: '0.75rem', background: 'var(--bg-tertiary)', borderRadius: 'var(--radius-md)', fontSize: 'var(--font-size-sm)' }}>
                                        <div style={{ fontWeight: 600, marginBottom: '0.25rem', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                                            <FileText size={14} /> Relatório
                                        </div>
                                        <p style={{ margin: 0, whiteSpace: 'pre-wrap', color: 'var(--text-secondary)' }}>{alerta.relatorio}</p>
                                    </div>
                                )}

                                {alerta.admin_responsavel && (
                                    <div className="text-sm text-muted flex items-center gap-1 mt-3" style={{ borderTop: '1px solid var(--border-color)', paddingTop: '0.5rem' }}>
                                        <User size={12} />
                                        Atendido por: <b>{alerta.admin_responsavel.nome}</b>
                                    </div>
                                )}
                            </div>
                        );
                    })}

                    {filtered.length === 0 && (
                        <div className="card">
                            <div className="empty-state">
                                <CheckCircle size={48} style={{ color: 'var(--success-500)', marginBottom: '0.75rem' }} />
                                <div className="empty-state-title">Nenhum alerta encontrado</div>
                                <div className="empty-state-text">
                                    {filter === 'ativo'
                                        ? 'Nenhum SOS pendente no momento. Tudo tranquilo.'
                                        : 'Nenhum alerta corresponde ao filtro selecionado.'}
                                </div>
                            </div>
                        </div>
                    )}
                </div>
            </div>

            {/* Modal de Relatório */}
            {showReportModal && (
                <div className="modal-overlay" onClick={() => setShowReportModal(false)}>
                    <div className="modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 520 }}>
                        <div className="modal-header">
                            <h2 className="modal-title">Relatório de Ocorrência SOS</h2>
                            <button className="btn btn-ghost btn-icon" onClick={() => setShowReportModal(false)}>
                                <X size={18} />
                            </button>
                        </div>
                        <div className="modal-body">
                            <p className="text-sm text-muted" style={{ marginBottom: '1rem' }}>
                                Descreva o que foi encontrado no local, a situação da assistida, providências tomadas e demais observações relevantes.
                            </p>
                            <div className="form-group">
                                <label className="form-label">Relatório da Ocorrência *</label>
                                <textarea
                                    className="form-input"
                                    style={{ minHeight: '180px', resize: 'vertical' }}
                                    placeholder="Ex: Ao chegar no local, a assistida informou que o agressor tentou forçar entrada na residência por volta das 14h. Viatura permaneceu no local por 30 minutos. Assistida orientada a procurar delegacia para registro de ocorrência..."
                                    value={reportText}
                                    onChange={(e) => setReportText(e.target.value)}
                                    autoFocus
                                />
                            </div>
                            <div style={{ display: 'flex', gap: '0.75rem', marginTop: '1.5rem' }}>
                                <button
                                    className="btn btn-secondary"
                                    style={{ flex: 1, justifyContent: 'center' }}
                                    onClick={() => setShowReportModal(false)}
                                >
                                    Cancelar
                                </button>
                                <button
                                    className="btn btn-success"
                                    style={{ flex: 2, justifyContent: 'center' }}
                                    disabled={isSavingReport || !reportText.trim()}
                                    onClick={handleSubmitReport}
                                >
                                    <CheckCircle size={16} />
                                    {isSavingReport ? 'Encerrando...' : 'Encerrar SOS com Relatório'}
                                </button>
                            </div>
                        </div>
                    </div>
                </div>
            )}
            {/* Modal de Escolha de Navegação SOS */}
            {showNavChoice && navChoiceCoords && (
                <div className="modal-overlay" onClick={() => setShowNavChoice(false)} style={{ zIndex: 10000 }}>
                    <div className="modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 400, textAlign: 'center' }}>
                        <div className="modal-header" style={{ justifyContent: 'center' }}>
                            <h2 className="modal-title">Iniciar Navegação</h2>
                        </div>
                        <div className="modal-body">
                            <p className="text-sm text-muted mb-4">
                                Escolha o aplicativo para navegar até o local da ocorrência:
                            </p>
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                                <a
                                    href={`https://www.google.com/maps/dir/?api=1&destination=${navChoiceCoords.lat},${navChoiceCoords.lng}`}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="btn btn-primary"
                                    style={{ height: '54px', fontSize: '1.1rem', justifyContent: 'center', background: '#4285F4', textDecoration: 'none', color: 'white' }}
                                    onClick={() => setShowNavChoice(false)}
                                >
                                    <MapPin size={24} /> Google Maps
                                </a>
                                <a
                                    href={`https://www.waze.com/ul?ll=${navChoiceCoords.lat},${navChoiceCoords.lng}&navigate=yes`}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="btn btn-primary"
                                    style={{ height: '54px', fontSize: '1.1rem', justifyContent: 'center', background: '#33CCFF', textDecoration: 'none', color: 'white' }}
                                    onClick={() => setShowNavChoice(false)}
                                >
                                    <Navigation size={24} /> Waze
                                </a>
                                <button
                                    className="btn btn-ghost"
                                    onClick={() => setShowNavChoice(false)}
                                    style={{ marginTop: '0.5rem' }}
                                >
                                    Voltar
                                </button>
                            </div>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}

