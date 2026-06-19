import { useState, useEffect } from 'react';
import { supabase } from '../lib/supabase';
import useAuthStore from '../store/authStore';
import { format } from 'date-fns';
import { Star, MessageSquare, X } from 'lucide-react';

export default function VisitasHistoricoPage() {
    const { profile, selectedCityId, isMaster, isCoordenador, isAdmin } = useAuthStore();
    const [visitas, setVisitas] = useState<any[]>([]);
    const [loading, setLoading] = useState(true);
    const [selectedComments, setSelectedComments] = useState<{ operador: string | null, assistida: string | null } | null>(null);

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

    const getVisitComment = (visit: any): { operador: string | null, assistida: string | null } => {
        const operador = visit?.observacao ?? null;
        const assistida = visit?.comentario_assistida ?? null;
        return { operador, assistida };
    };

    const getStatusBadge = (status: string) => {
        switch (status) {
            case 'concluida':
                return 'badge-success';
            case 'aguardando_avaliacao':
                return 'badge-warning';
            case 'cancelada':
                return 'badge-neutral';
            default:
                return 'badge-secondary';
        }
    };

    const getStatusLabel = (status: string) => {
        switch (status) {
            case 'concluida':
                return 'Concluída';
            case 'aguardando_avaliacao':
                return 'Aguardando Avaliação';
            case 'cancelada':
                return 'Cancelada';
            default:
                return status;
        }
    };

    const fetchVisitas = async () => {
        setLoading(true);
        try {
            const canViewHistory = isMaster() || isCoordenador() || isAdmin();
            if (!canViewHistory) {
                setVisitas([]);
                return;
            }

            const targetCityId = (isMaster() || isCoordenador())
                ? (selectedCityId || profile?.cidade_id)
                : profile?.cidade_id;

            let query = supabase
                .from('visitas_agendadas')
                .select('*, assistida:assistida_id(nome_completo), admin:admin_id(nome)')
                .in('status', ['concluida', 'aguardando_avaliacao'])
                .order('data_programada', { ascending: false })
                .order('hora_programada', { ascending: false });

            if (targetCityId) {
                query = query.eq('cidade_id', targetCityId);
            }

            const { data, error } = await query;
            if (error) throw error;
            setVisitas(data || []);
        } catch (e) {
            console.error('Erro ao buscar visitas:', e);
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        if (profile && (isMaster() || isCoordenador() || isAdmin())) fetchVisitas();
    }, [profile, selectedCityId]);

    return (
        <div className="fade-in pb-10">
            <div className="header">
                <h1 className="header-title">Histórico de Visitas</h1>
                <p className="text-muted text-sm mt-1">Visitas concluídas e avaliações.</p>
            </div>
            <div className="page-content" style={{ maxWidth: 1000, margin: '0 auto' }}>
                {loading ? (
                    <p className="text-center text-muted">Carregando...</p>
                ) : visitas.length === 0 ? (
                    <div className="p-10 text-center text-muted bg-tertiary rounded-lg">
                        <p>Nenhuma visita no histórico até o momento.</p>
                    </div>
                ) : (
                    <table className="w-full">
                        <thead>
                            <tr className="bg-tertiary text-left">
                                <th className="p-4 text-xs uppercase font-bold text-muted">Data</th>
                                <th className="p-4 text-xs uppercase font-bold text-muted">Assistida</th>
                                <th className="p-4 text-xs uppercase font-bold text-muted">Designado</th>
                                <th className="p-4 text-xs uppercase font-bold text-muted">Status</th>
                                <th className="p-4 text-xs uppercase font-bold text-muted">Avaliação</th>
                                <th className="p-4 text-xs uppercase font-bold text-muted">Comentário</th>
                            </tr>
                        </thead>
                        <tbody>
                            {visitas.map(v => {
                                const rating = getVisitRating(v);
                                const hasNegativeRating = typeof rating === 'number' && rating < 3;
                                const hasPositiveRating = rating === 5;
                                const rowStyle = hasNegativeRating
                                    ? { background: 'rgba(250, 82, 82, 0.08)', borderLeft: '3px solid var(--danger-500)' }
                                    : hasPositiveRating
                                        ? { background: 'rgba(64, 192, 87, 0.10)', borderLeft: '3px solid var(--success-500)' }
                                        : undefined;

                                return (
                                    <tr key={v.id} className="border-t hover:bg-[rgba(0,0,0,0.02)] transition-colors" style={rowStyle}>
                                        <td className="p-4">
                                            <div className="font-bold">
                                                {v.data_programada
                                                    ? (() => {
                                                        try {
                                                            return (
                                                                <>
                                                                    {format(new Date(v.data_programada + (v.data_programada.includes('T') ? '' : 'T12:00:00')), 'dd/MM/yyyy')}
                                                                    {v.hora_programada && <div className="text-xs text-muted mt-1">{v.hora_programada}</div>}
                                                                </>
                                                            );
                                                        } catch (e) {
                                                            return 'Data Inválida';
                                                        }
                                                    })()
                                                    : '-'}
                                            </div>
                                        </td>
                                        <td className="p-4">
                                            <div className="font-medium text-primary-600">{v.assistida?.nome_completo || 'Sem Assistida'}</div>
                                        </td>
                                        <td className="p-4 text-sm">
                                            {v.admin?.nome || 'Qualquer Agente'}
                                        </td>
                                        <td className="p-4">
                                            <span className={`badge ${getStatusBadge(v.status)}`}>
                                                {getStatusLabel(v.status)}
                                            </span>
                                        </td>
                                        <td className="p-4">
                                            {rating ? (
                                                <div className="flex items-center gap-1">
                                                    {[...Array(5)].map((_, i) => (
                                                        <Star key={i} size={16} fill={i < rating ? '#ffd700' : 'none'} stroke={i < rating ? '#ffd700' : '#999'} />
                                                    ))}
                                                </div>
                                            ) : '-'}
                                        </td>
                                        <td className="p-4">
                                            {(getVisitComment(v).operador || getVisitComment(v).assistida) ? (
                                                <button
                                                    className="btn btn-sm btn-outline text-primary-600 flex items-center gap-2"
                                                    onClick={() => setSelectedComments(getVisitComment(v))}
                                                    title="Ver Comentários"
                                                >
                                                    <MessageSquare size={14} /> Ler
                                                </button>
                                            ) : '-'}
                                        </td>
                                    </tr>
                                )
                            })}
                        </tbody>
                    </table>
                )}
            </div>

            {
                selectedComments && (
                    <div className="modal-overlay" onClick={() => setSelectedComments(null)}>
                        <div className="modal-content" style={{ maxWidth: 500 }} onClick={e => e.stopPropagation()}>
                            <div className="modal-header">
                                <h2 className="modal-title flex items-center gap-2">
                                    <MessageSquare size={20} /> Comentários da Visita
                                </h2>
                                <button className="btn btn-ghost" onClick={() => setSelectedComments(null)}>
                                    <X size={20} />
                                </button>
                            </div>
                            <div className="modal-body space-y-4">
                                <div>
                                    <h4 className="font-bold text-sm text-muted mb-1">Operador</h4>
                                    <div className="p-3 bg-secondary rounded-lg text-sm whitespace-pre-wrap text-foreground">
                                        {selectedComments.operador || <span className="text-muted italic">Sem comentário do operador.</span>}
                                    </div>
                                </div>
                                <div>
                                    <h4 className="font-bold text-sm text-muted mb-1">Assistida</h4>
                                    <div className="p-3 bg-secondary rounded-lg text-sm whitespace-pre-wrap text-foreground">
                                        {selectedComments.assistida || <span className="text-muted italic">Sem comentário da assistida.</span>}
                                    </div>
                                </div>
                            </div>
                        </div>
                    </div>
                )
            }
        </div >
    );
}
