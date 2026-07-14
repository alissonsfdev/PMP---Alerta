import { useState, useEffect } from 'react';
import { supabase } from '../lib/supabase';
import useAuthStore from '../store/authStore';
import { format } from 'date-fns';
import { Star, MessageSquare, X } from 'lucide-react';
import { MobileExpandableCard, ResponsiveDataTable } from '../components/responsive';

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
                return 'Aguardando avaliação';
            case 'cancelada':
                return 'Cancelada';
            default:
                return status;
        }
    };

    const getDateLabel = (visit: any) => {
        if (!visit.data_programada) return '-';
        try {
            return format(
                new Date(visit.data_programada + (visit.data_programada.includes('T') ? '' : 'T12:00:00')),
                'dd/MM/yyyy',
            );
        } catch (e) {
            return 'Data inválida';
        }
    };

    const renderStars = (rating: number | null) => {
        if (!rating) return '-';
        return (
            <span className="flex items-center gap-1" aria-label={`Avaliação ${rating} de 5`}>
                {[...Array(5)].map((_, i) => (
                    <Star key={i} size={16} fill={i < rating ? '#ffd700' : 'none'} stroke={i < rating ? '#ffd700' : '#999'} />
                ))}
            </span>
        );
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
                    <ResponsiveDataTable
                        mobileCards={
                            <div className="mobile-expandable-list">
                                {visitas.map(v => {
                                    const rating = getVisitRating(v);
                                    const comments = getVisitComment(v);
                                    const dateLabel = getDateLabel(v);

                                    return (
                                        <MobileExpandableCard
                                            key={v.id}
                                            title={v.assistida?.nome_completo || 'Sem Assistida'}
                                            subtitle={v.admin?.nome || 'Qualquer Agente'}
                                            status={
                                                <span className={`badge ${getStatusBadge(v.status)}`}>
                                                    {getStatusLabel(v.status)}
                                                </span>
                                            }
                                            primaryInfo={[
                                                { label: 'Data', value: v.hora_programada ? `${dateLabel} às ${v.hora_programada}` : dateLabel },
                                                { label: 'Designado', value: v.admin?.nome || 'Qualquer Agente' },
                                            ]}
                                            expandedInfo={[
                                                { label: 'Status', value: getStatusLabel(v.status) },
                                                { label: 'Avaliação', value: renderStars(rating) },
                                                { label: 'Comentário do operador', value: comments.operador || '-' },
                                                { label: 'Comentário da assistida', value: comments.assistida || '-' },
                                            ]}
                                            actions={(comments.operador || comments.assistida) ? [
                                                {
                                                    label: 'Ler comentários',
                                                    onClick: () => setSelectedComments(comments),
                                                    primary: true,
                                                    icon: <MessageSquare size={16} />,
                                                },
                                            ] : []}
                                        />
                                    );
                                })}
                            </div>
                        }
                    >
                        <div className="table-container">
                            <table className="table">
                                <thead>
                                    <tr>
                                        <th>Data</th>
                                        <th>Assistida</th>
                                        <th>Designado</th>
                                        <th>Status</th>
                                        <th>Avaliação</th>
                                        <th>Comentário</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {visitas.map(v => {
                                        const rating = getVisitRating(v);
                                        const comments = getVisitComment(v);
                                        const hasNegativeRating = typeof rating === 'number' && rating < 3;
                                        const hasPositiveRating = rating === 5;
                                        const rowStyle = hasNegativeRating
                                            ? { background: 'rgba(250, 82, 82, 0.08)', borderLeft: '3px solid var(--danger-500)' }
                                            : hasPositiveRating
                                                ? { background: 'rgba(64, 192, 87, 0.10)', borderLeft: '3px solid var(--success-500)' }
                                                : undefined;

                                        return (
                                            <tr key={v.id} style={rowStyle}>
                                                <td>
                                                    <div className="font-bold">
                                                        {getDateLabel(v)}
                                                        {v.hora_programada && <div className="text-xs text-muted mt-1">{v.hora_programada}</div>}
                                                    </div>
                                                </td>
                                                <td>
                                                    <div className="font-medium text-primary-600">{v.assistida?.nome_completo || 'Sem Assistida'}</div>
                                                </td>
                                                <td className="text-sm">{v.admin?.nome || 'Qualquer Agente'}</td>
                                                <td>
                                                    <span className={`badge ${getStatusBadge(v.status)}`}>
                                                        {getStatusLabel(v.status)}
                                                    </span>
                                                </td>
                                                <td>{renderStars(rating)}</td>
                                                <td>
                                                    {(comments.operador || comments.assistida) ? (
                                                        <button
                                                            className="btn btn-sm btn-outline text-primary-600 flex items-center gap-2"
                                                            onClick={() => setSelectedComments(comments)}
                                                            title="Ver comentários"
                                                        >
                                                            <MessageSquare size={14} /> Ler
                                                        </button>
                                                    ) : '-'}
                                                </td>
                                            </tr>
                                        );
                                    })}
                                </tbody>
                            </table>
                        </div>
                    </ResponsiveDataTable>
                )}
            </div>

            {selectedComments && (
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
            )}
        </div>
    );
}
