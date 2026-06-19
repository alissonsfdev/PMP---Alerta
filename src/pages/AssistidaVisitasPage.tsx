import { useState, useEffect, useCallback } from 'react';
import { supabase } from '../lib/supabase';
import useAuthStore from '../store/authStore';
import { format } from 'date-fns';
import { Star } from 'lucide-react';

export default function AssistidaVisitasPage() {
    const { profile, isAssistida } = useAuthStore();
    const [visitas, setVisitas] = useState<any[]>([]);
    const [loading, setLoading] = useState(true);
    const [showEvalModal, setShowEvalModal] = useState(false);
    const [currentVisit, setCurrentVisit] = useState<any>(null);
    const [rating, setRating] = useState(0);
    const [comment, setComment] = useState('');
    const [isSubmittingEval, setIsSubmittingEval] = useState(false);

    const formatDateLabel = (value: string) => {
        const parsed = new Date(value?.includes('T') ? value : `${value}T12:00:00`);
        if (Number.isNaN(parsed.getTime())) return value || '-';
        return format(parsed, 'dd/MM/yyyy');
    };

    const getVisitTime = (visit: { data_programada?: string; hora_programada?: string }) => {
        const byColumn = (visit.hora_programada || '').slice(0, 5);
        if (byColumn) return byColumn;
        if (!visit.data_programada?.includes('T')) return '';
        return (visit.data_programada.split('T')[1] || '').slice(0, 5);
    };

    const getVisitRating = (visit: any): number | null => {
        const candidates = [
            visit?.avaliacao,
            visit?.avaliacao_assistida,
            visit?.nota_avaliacao,
            visit?.nota_assistida,
            visit?.nota,
        ];
        const value = candidates.find(v => typeof v === 'number' && !Number.isNaN(v));
        return typeof value === 'number' ? value : null;
    };

    const fetchVisitas = useCallback(async () => {
        setLoading(true);
        try {
            let userAssistidaId = null;

            if (isAssistida()) {
                // Find the assistida record linked to this user profile
                const { data: assistidaData, error: astError } = await supabase
                    .from('assistidas')
                    .select('id')
                    .eq('usuario_id', profile?.id)
                    .single();

                if (astError) throw astError;
                userAssistidaId = assistidaData?.id;
            }

            let query = supabase
                .from('visitas_agendadas')
                .select('*, assistida:assistida_id(nome_completo), admin:admin_id(nome)');

            if (isAssistida()) {
                if (!userAssistidaId) return; // No assistida found for this user
                query = query.eq('assistida_id', userAssistidaId);
            }

            const { data, error } = await query
                .order('data_programada', { ascending: false })
                .order('hora_programada', { ascending: false });
            if (error) throw error;
            setVisitas(data || []);
        } catch (e) {
            console.error('Erro ao buscar visitas:', e);
        } finally {
            setLoading(false);
        }
    }, [isAssistida, profile?.id]);

    useEffect(() => {
        if (profile) fetchVisitas();
    }, [profile, fetchVisitas]);

    useEffect(() => {
        if (!profile?.id) return;

        const subscribe = async () => {
            let assistidaId = '';
            if (isAssistida()) {
                const { data } = await supabase
                    .from('assistidas')
                    .select('id')
                    .eq('usuario_id', profile.id)
                    .maybeSingle();
                assistidaId = data?.id || '';
                if (!assistidaId) return null;
            }

            const channelName = assistidaId
                ? `assistida-visitas-${assistidaId}`
                : `assistida-visitas-user-${profile.id}`;

            const channel = supabase
                .channel(channelName)
                .on('postgres_changes', {
                    event: '*',
                    schema: 'public',
                    table: 'visitas_agendadas',
                    ...(assistidaId ? { filter: `assistida_id=eq.${assistidaId}` } : {})
                }, (payload) => {
                    console.log('Realtime update received:', payload);
                    fetchVisitas();
                })
                .subscribe((status) => {
                    console.log('Realtime subscription status:', status);
                });

            return channel;
        };

        let activeChannel: ReturnType<typeof supabase.channel> | null = null;
        subscribe().then((ch) => {
            activeChannel = ch;
        });

        return () => {
            if (activeChannel) {
                supabase.removeChannel(activeChannel);
            }
        };
    }, [profile?.id, isAssistida, fetchVisitas]);

    const openEval = (visit: any) => {
        setCurrentVisit(visit);
        setRating(0);
        setComment('');
        setShowEvalModal(true);
    };

    const canAssistidaEvaluate = (visit: any) =>
        (visit.status === 'aguardando_avaliacao' || (visit.status === 'concluida' && !getVisitRating(visit)))
        && visit.observacao;

    const getStatusBadge = (status: string) => {
        switch (status) {
            case 'pendente':
                return 'badge-secondary';
            case 'em_rota':
                return 'badge-primary pulse';
            case 'aguardando_avaliacao':
                return 'badge-warning';
            case 'concluida':
                return 'badge-success';
            case 'cancelada':
                return 'badge-neutral';
            default:
                return 'badge-neutral';
        }
    };

    const getStatusLabel = (status: string) => {
        switch (status) {
            case 'pendente':
                return 'Agendada';
            case 'em_rota':
                return 'Em Rota';
            case 'aguardando_avaliacao':
                return 'Aguardando Confirmação';
            case 'concluida':
                return 'Concluída';
            case 'cancelada':
                return 'Cancelada';
            default:
                return status;
        }
    };

    const submitEval = async () => {
        if (!currentVisit) return;
        if (rating === 0) {
            alert('Selecione uma avaliação em estrelas.');
            return;
        }

        setIsSubmittingEval(true);

        try {
            const { error } = await supabase
                .from('visitas_agendadas')
                .update({
                    nota: rating,
                    comentario_assistida: comment || null,
                    status: 'concluida',
                    concluida_em: new Date().toISOString()
                })
                .eq('id', currentVisit.id);

            if (error) {
                console.error('Erro ao salvar avaliação:', error);
                alert('Erro ao enviar avaliação: ' + error.message);
            } else {
                setShowEvalModal(false);
                await fetchVisitas();
            }
        } catch (err) {
            console.error('Erro ao salvar avaliação:', err);
            alert('Erro ao enviar avaliação. Tente novamente.');
        } finally {
            setIsSubmittingEval(false);
        }
    };

    return (
        <div className="fade-in pb-10">
            <div className="header">
                <h1 className="header-title">Visitas Agendadas</h1>
                <p className="text-muted text-sm mt-1">Suas visitas programadas.</p>
            </div>
            <div className="page-content" style={{ maxWidth: 1000, margin: '0 auto' }}>
                {loading ? (
                    <p className="text-center text-muted">Carregando...</p>
                ) : (
                    <>
                        <div className="assistida-visitas-desktop table-container">
                            <table className="w-full">
                                <thead>
                                    <tr className="bg-tertiary text-left">
                                        <th className="p-4 text-xs uppercase font-bold text-muted">Data</th>
                                        <th className="p-4 text-xs uppercase font-bold text-muted">Assistida</th>
                                        <th className="p-4 text-xs uppercase font-bold text-muted">Designado</th>
                                        <th className="p-4 text-xs uppercase font-bold text-muted">Status</th>
                                        <th className="p-4 text-xs uppercase font-bold text-muted text-right">Ação</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {visitas.map(v => (
                                        <tr key={v.id} className="border-t hover:bg-[rgba(0,0,0,0.02)] transition-colors">
                                            <td className="p-4">
                                                <div className="font-bold">
                                                    {formatDateLabel(v.data_programada)}
                                                    {getVisitTime(v) && <div className="text-xs text-muted mt-1">{getVisitTime(v)}</div>}
                                                </div>
                                            </td>
                                            <td className="p-4">
                                                <div className="font-medium text-primary-600">{v.assistida?.nome_completo}</div>
                                            </td>
                                            <td className="p-4 text-sm">
                                                {v.admin?.nome || 'Qualquer Agente'}
                                            </td>
                                            <td className="p-4">
                                                <span className={`badge ${getStatusBadge(v.status)}`}>
                                                    {getStatusLabel(v.status)}
                                                </span>
                                            </td>
                                            <td className="p-4 text-right">
                                                {canAssistidaEvaluate(v) && !getVisitRating(v) && (
                                                    <button className="btn btn-sm btn-success" onClick={() => openEval(v)}>
                                                        Confirmar & Avaliar
                                                    </button>
                                                )}
                                                {!v.observacao && v.status === 'aguardando_avaliacao' && (
                                                    <span className="text-sm text-muted">
                                                        Aguardando relatório do operador
                                                    </span>
                                                )}
                                                {getVisitRating(v) && (
                                                    <span className="text-sm font-medium text-success-600">
                                                        Avaliada
                                                    </span>
                                                )}
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>

                        <div className="assistida-visitas-mobile">
                            {visitas.map(v => (
                                <div key={v.id} className="card assistida-visita-card">
                                    <div className="assistida-visita-row">
                                        <span className="text-xs text-muted">Data</span>
                                        <div className="font-bold">
                                            {formatDateLabel(v.data_programada)}
                                            {getVisitTime(v) && <div className="text-xs text-muted mt-1">{getVisitTime(v)}</div>}
                                        </div>
                                    </div>
                                    <div className="assistida-visita-row">
                                        <span className="text-xs text-muted">Assistida</span>
                                        <div className="font-medium text-primary-600">{v.assistida?.nome_completo}</div>
                                    </div>
                                    <div className="assistida-visita-row">
                                        <span className="text-xs text-muted">Designado</span>
                                        <div className="text-sm">{v.admin?.nome || 'Qualquer Agente'}</div>
                                    </div>
                                    <div className="assistida-visita-row">
                                        <span className="text-xs text-muted">Status</span>
                                        <span className={`badge ${getStatusBadge(v.status)}`}>
                                            {getStatusLabel(v.status)}
                                        </span>
                                    </div>
                                    <div className="assistida-visita-actions">
                                        {canAssistidaEvaluate(v) && !getVisitRating(v) && (
                                            <button className="btn btn-success w-full" onClick={() => openEval(v)}>
                                                Confirmar & Avaliar
                                            </button>
                                        )}
                                        {!v.observacao && v.status === 'aguardando_avaliacao' && (
                                            <span className="text-sm text-muted text-center w-full">
                                                Aguardando relatório do operador
                                            </span>
                                        )}
                                        {getVisitRating(v) && (
                                            <span className="text-sm font-medium text-success-600">
                                                Avaliada
                                            </span>
                                        )}
                                    </div>
                                </div>
                            ))}
                        </div>
                    </>
                )}
            </div>

            {/* Avaliação Modal */}
            {showEvalModal && (
                <div className="modal-overlay" onClick={() => setShowEvalModal(false)}>
                    <div className="modal" onClick={e => e.stopPropagation()} style={{ maxWidth: 400 }}>
                        <div className="modal-header">
                            <h2 className="modal-title">Avaliar Visita</h2>
                        </div>
                        <div className="modal-body space-y-4">
                            <div>
                                <label className="block text-sm font-medium mb-2">
                                    Quantas estrelas você dá para esta visita?
                                </label>
                                <div className="flex items-center gap-2">
                                    {[1, 2, 3, 4, 5].map(st => (
                                        <Star
                                            key={st}
                                            size={32}
                                            fill={st <= rating ? '#ffd700' : 'none'}
                                            stroke={st <= rating ? '#ffd700' : '#999'}
                                            onClick={() => setRating(st)}
                                            style={{ cursor: 'pointer' }}
                                        />
                                    ))}
                                </div>
                            </div>

                            <div>
                                <label className="block text-sm font-medium mb-2">
                                    Deseja deixar um comentário? (Opcional)
                                </label>
                                <textarea
                                    className="form-input"
                                    rows={4}
                                    placeholder="Digite seu comentário aqui..."
                                    value={comment}
                                    onChange={e => setComment(e.target.value)}
                                />
                            </div>
                        </div>
                        <div className="modal-footer flex gap-3">
                            <button className="btn btn-secondary flex-1" onClick={() => setShowEvalModal(false)}>
                                Cancelar
                            </button>
                            <button className="btn btn-primary flex-1" onClick={submitEval} disabled={rating === 0 || isSubmittingEval}>
                                {isSubmittingEval ? 'Enviando...' : 'Enviar Avaliação'}
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}

