import { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import {
    Navigation,
    Plus,
    Info,
    AlertCircle,
    CheckCircle,
    XCircle,
    Trash2,
    Edit2
} from 'lucide-react';
import { supabase } from '../lib/supabase';
import useAuthStore from '../store/authStore';
import { format } from 'date-fns';
import { sendVisitNotification, triggerPushDispatch } from '../services/pushNotificationService';
import { MobileExpandableCard, ResponsiveDataTable } from '../components/responsive';

interface AssistidaItem {
    id: string;
    nome_completo: string;
    latitude_residencia: number | null;
    longitude_residencia: number | null;
    unvisited: boolean;
}

interface EquipeItem {
    id: string;
    nome: string;
}

interface VisitAssistida {
    nome_completo: string;
    latitude_residencia: number | null;
    longitude_residencia: number | null;
}

interface VisitAdmin {
    nome: string;
}

interface Visit {
    id: string;
    assistida_id: string;
    admin_id: string;
    data_programada: string;
    hora_programada?: string;
    status: 'pendente' | 'em_rota' | 'aguardando_avaliacao' | 'concluida' | 'cancelada';
    assistida?: VisitAssistida;
    admin?: VisitAdmin;
    created_at: string;
}

export default function VisitasPage() {
    const { profile, selectedCityId, isMaster, isCoordenador } = useAuthStore();
    const navigate = useNavigate();

    const [assistidas, setAssistidas] = useState<AssistidaItem[]>([]);
    const [equipe, setEquipe] = useState<EquipeItem[]>([]);
    const [visitas, setVisitas] = useState<Visit[]>([]);
    const [isLoading, setIsLoading] = useState(false);
    const [showScheduleModal, setShowScheduleModal] = useState(false);

    // Form state
    const [newVisit, setNewVisit] = useState({
        assistida_id: '',
        admin_id: '',
        data_programada: format(new Date(), 'yyyy-MM-dd'),
        hora_programada: '08:00'
    });
    const [editingVisitId, setEditingVisitId] = useState<string | null>(null);

    const getDateInputValue = (value: string) => value?.includes('T') ? value.split('T')[0] : value;
    const normalizeTimeValue = (value?: string | null) => (value || '').slice(0, 5);
    const buildDateTimeValue = (dateValue: string, timeValue: string) => `${dateValue}T${normalizeTimeValue(timeValue) || '08:00'}:00`;
    const formatDateLabel = (value: string) => {
        const parsed = new Date(value?.includes('T') ? value : `${value}T12:00:00`);
        if (Number.isNaN(parsed.getTime())) return value || '-';
        return format(parsed, 'dd/MM/yyyy');
    };
    const getVisitTime = (visit: Pick<Visit, 'data_programada' | 'hora_programada'>) => {
        const byColumn = normalizeTimeValue(visit.hora_programada);
        if (byColumn) return byColumn;
        if (!visit.data_programada?.includes('T')) return '';
        return normalizeTimeValue(visit.data_programada.split('T')[1] || '');
    };
    const isMissingHoraProgramadaColumn = (error: { message?: string } | null) => {
        const msg = (error?.message || '').toLowerCase();
        return msg.includes('hora_programada') && (
            msg.includes('could not find the') ||
            msg.includes('schema cache') ||
            msg.includes('column')
        );
    };

    const handleEditVisit = (v: Visit) => {
        setNewVisit({
            assistida_id: v.assistida_id,
            admin_id: v.admin_id,
            data_programada: getDateInputValue(v.data_programada),
            hora_programada: getVisitTime(v) || '08:00'
        });
        setEditingVisitId(v.id);
        setShowScheduleModal(true);
    };

    const canManage = isMaster() || isCoordenador();
    const targetCityId = (isMaster() || isCoordenador()) ? (selectedCityId || profile?.cidade_id) : profile?.cidade_id;

    const fetchAssistidas = useCallback(async () => {
        const { data } = await supabase
            .from('assistidas')
            .select('id, nome_completo, latitude_residencia, longitude_residencia')
            .eq('cidade_id', targetCityId)
            .eq('ativa', true)
            .order('nome_completo');

        // Check which have been visited in last 24h for the "Unvisited" logic check
        const cycleStart = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
        const { data: cknData } = await supabase
            .from('checkins_ronda')
            .select('assistida_id')
            .eq('cidade_id', targetCityId)
            .gte('data_hora', cycleStart);

        const visitedIds = Array.from(new Set((cknData || []).map(c => c.assistida_id)));

        const mapped = (data || []).map(a => ({
            ...a,
            unvisited: !visitedIds.includes(a.id)
        })) as AssistidaItem[];

        setAssistidas(mapped);
    }, [targetCityId]);

    const fetchEquipe = useCallback(async () => {
        const { data } = await supabase
            .from('usuarios')
            .select('id, nome')
            .eq('cidade_id', targetCityId)
            .in('tipo', ['admin', 'coordenador'])
            .eq('ativo', true);
        setEquipe((data || []) as EquipeItem[]);
    }, [targetCityId]);

    const fetchVisitas = useCallback(async () => {
        setIsLoading(true);
        try {
            const { data, error } = await supabase
                .from('visitas_agendadas')
                .select('*, assistida:assistida_id(nome_completo, latitude_residencia, longitude_residencia), admin:admin_id(nome)')
                .eq('cidade_id', targetCityId)
                .not('status', 'in', '(concluida,cancelada)')
                .order('data_programada', { ascending: false })
                .order('hora_programada', { ascending: false });

            if (error) throw error;
            setVisitas((data || []) as Visit[]);
        } catch (err) {
            console.error(err);
        } finally {
            setIsLoading(false);
        }
    }, [targetCityId]);

    useEffect(() => {
        if (targetCityId) {
            fetchAssistidas();
            fetchEquipe();
            fetchVisitas();
        }
    }, [targetCityId, fetchAssistidas, fetchEquipe, fetchVisitas]);

    useEffect(() => {
        if (!targetCityId) return;

        const channel = supabase
            .channel(`visitas-page-${targetCityId}`)
            .on('postgres_changes', {
                event: '*',
                schema: 'public',
                table: 'visitas_agendadas',
                filter: `cidade_id=eq.${targetCityId}`
            }, () => {
                fetchVisitas();
            })
            .on('postgres_changes', {
                event: '*',
                schema: 'public',
                table: 'checkins_ronda',
                filter: `cidade_id=eq.${targetCityId}`
            }, () => {
                fetchAssistidas();
            })
            .subscribe();

        return () => {
            supabase.removeChannel(channel);
        };
    }, [targetCityId, fetchVisitas, fetchAssistidas]);

    const handleSchedule = async () => {
        if (!newVisit.assistida_id || !newVisit.admin_id || !newVisit.data_programada) {
            alert("Preencha assistida, operador designado e data.");
            return;
        }

        const assistida = assistidas.find(a => a.id === newVisit.assistida_id);
        if (!assistida?.unvisited) {
            if (!confirm("Esta assistida já foi visitada recentemente. Deseja agendar uma nova visita mesmo assim?")) {
                return;
            }
        }

        try {
            const scheduledDateTime = buildDateTimeValue(newVisit.data_programada, newVisit.hora_programada);
            const basePayload = {
                assistida_id: newVisit.assistida_id,
                admin_id: newVisit.admin_id,
                data_programada: scheduledDateTime
            };
            const readableDate = format(new Date(scheduledDateTime), 'dd/MM/yyyy');

            if (editingVisitId) {
                let result = await supabase.from('visitas_agendadas').update({
                    ...basePayload,
                    hora_programada: newVisit.hora_programada
                }).eq('id', editingVisitId);

                if (result.error && isMissingHoraProgramadaColumn(result.error)) {
                    result = await supabase.from('visitas_agendadas').update(basePayload).eq('id', editingVisitId);
                }

                if (result.error) throw result.error;
                await sendVisitNotification(
                    newVisit.assistida_id,
                    'Visita Atualizada',
                    `Sua visita foi atualizada para ${readableDate} às ${newVisit.hora_programada}.`
                );
                triggerPushDispatch();
            } else {
                let result = await supabase.from('visitas_agendadas').insert({
                    ...basePayload,
                    hora_programada: newVisit.hora_programada,
                    cidade_id: targetCityId,
                    status: 'pendente'
                });

                if (result.error && isMissingHoraProgramadaColumn(result.error)) {
                    result = await supabase.from('visitas_agendadas').insert({
                        ...basePayload,
                        cidade_id: targetCityId,
                        status: 'pendente'
                    });
                }

                if (result.error) throw result.error;
                // Notificação enviada automaticamente pelo trigger do banco de dados
                triggerPushDispatch();
            }

            setShowScheduleModal(false);
            setEditingVisitId(null);
            setNewVisit({ assistida_id: '', admin_id: '', data_programada: format(new Date(), 'yyyy-MM-dd'), hora_programada: '08:00' });
            fetchVisitas();
        } catch (err: unknown) {
            const message = err instanceof Error ? err.message : String(err);
            alert("Erro ao salvar: " + message);
        }
    };

    const handleStartVisit = async (visit: Visit) => {
        const role = profile?.tipo || '';
        const canOperate = role === 'admin' || role === 'operador' || role === 'coordenador';
        const isDesignatedOperator = canOperate && visit.admin_id === profile?.id;
        if (!isDesignatedOperator) {
            alert("Apenas o operador designado pode iniciar esta visita.");
            return;
        }

        if (visit.status !== 'pendente') {
            alert("Esta visita não está mais disponível para início.");
            return;
        }

        const { data, error } = await supabase
            .from('visitas_agendadas')
            .update({ status: 'em_rota', iniciada_em: new Date().toISOString() })
            .eq('id', visit.id)
            .eq('admin_id', profile!.id)
            .eq('status', 'pendente')
            .select('id')
            .maybeSingle();

        if (error || !data) {
            alert("Não foi possível iniciar a visita. Verifique se você continua designado.");
            fetchVisitas();
            return;
        }

        localStorage.setItem('patrol_targets', JSON.stringify([visit.assistida_id]));
        localStorage.setItem('active_visit_id', visit.id); // Mark this is a scheduled visit

        navigate('/mapa');
    };

    const handleCancelVisit = async (visitId: string) => {
        if (!confirm("Tem certeza que deseja cancelar esta visita?")) return;

        const { error } = await supabase.from('visitas_agendadas')
            .update({ status: 'cancelada' })
            .eq('id', visitId);

        if (error) {
            alert("Erro ao cancelar visita: " + error.message);
        } else {
            fetchVisitas();
        }
    };

    const handleDeleteVisit = async (visitId: string) => {
        if (!confirm("Tem certeza que deseja apagar permanentemente esta visita? Esta ação não pode ser desfeita.")) return;

        const { error } = await supabase.from('visitas_agendadas')
            .delete()
            .eq('id', visitId);

        if (error) {
            alert("Erro ao apagar visita: " + error.message);
        } else {
            fetchVisitas();
        }
    };

    const handleOpenVisitReport = (visit: Visit) => {
        localStorage.setItem('active_visit_id', visit.id);
        localStorage.setItem('pending_visit_report_id', visit.id);
        navigate('/mapa');
    };

    const getStatusBadge = (status: string) => {
        switch (status) {
            case 'pendente': return 'badge-secondary';
            case 'em_rota': return 'badge-primary pulse';
            case 'aguardando_avaliacao': return 'badge-warning';
            case 'concluida': return 'badge-success';
            case 'cancelada': return 'badge-neutral';
            default: return '';
        }
    };

    const getStatusLabel = (status: string) => {
        switch (status) {
            case 'pendente': return 'Agendada';
            case 'em_rota': return 'Em Rota';
            case 'aguardando_avaliacao': return 'Aguardando Avaliação';
            case 'concluida': return 'Finalizada';
            case 'cancelada': return 'Cancelada';
            default: return status;
        }
    };

    return (
        <div className="fade-in pb-10">
            <div className="header">
                <div>
                    <h1 className="header-title">Visitas Agendadas</h1>
                    <p className="text-muted text-sm mt-1">
                        Gerenciamento de visitas domiciliares programadas.
                    </p>
                </div>
                {canManage && (
                    <button className="btn btn-primary" onClick={() => setShowScheduleModal(true)}>
                        <Plus size={18} /> Novo Agendamento
                    </button>
                )}
            </div>

            <div className="page-content" style={{ maxWidth: 1000, margin: '0 auto' }}>

                <div className="grid grid-cols-1 gap-6">

                    <div className="card">
                        <div className="card-header flex justify-between items-center">
                            <h3 className="card-title">Agenda de Visitas</h3>
                            <div className="text-xs text-muted flex items-center gap-2">
                                <Info size={14} /> Somente visitas ativas são mostradas aqui.
                            </div>
                        </div>

                        <ResponsiveDataTable
                            mobileCards={
                                isLoading ? (
                                    <div className="card text-center text-muted">Carregando agenda...</div>
                                ) : visitas.length === 0 ? (
                                    <div className="card text-center text-muted">Nenhuma visita agendada.</div>
                                ) : (
                                    <div className="mobile-expandable-list">
                                        {visitas.map(v => {
                                            const canStartToday = v.status === 'pendente' && format(new Date(), 'yyyy-MM-dd') === getDateInputValue(v.data_programada);
                                            const assignedToOther = canStartToday && !((profile?.tipo === 'admin' || profile?.tipo === 'coordenador') && v.admin_id === profile?.id);

                                            return (
                                                <MobileExpandableCard
                                                    key={v.id}
                                                    title={v.assistida?.nome_completo || 'Assistida'}
                                                    subtitle={v.admin?.nome || 'Qualquer Agente'}
                                                    status={
                                                        <span className={`badge ${getStatusBadge(v.status)}`}>
                                                            {getStatusLabel(v.status)}
                                                        </span>
                                                    }
                                                    primaryInfo={[
                                                        {
                                                            label: 'Data',
                                                            value: getVisitTime(v)
                                                                ? `${formatDateLabel(v.data_programada)} as ${getVisitTime(v)}`
                                                                : formatDateLabel(v.data_programada),
                                                        },
                                                        { label: 'Designado', value: v.admin?.nome || 'Qualquer Agente' },
                                                    ]}
                                                    expandedInfo={[
                                                        { label: 'Assistida', value: v.assistida?.nome_completo || '-' },
                                                        { label: 'Status', value: getStatusLabel(v.status) },
                                                        { label: 'Ação disponível', value: assignedToOther ? 'Atribuida a outro operador' : 'Disponivel conforme status' },
                                                    ]}
                                                    actions={[
                                                        ...(canStartToday && !assignedToOther ? [{
                                                            label: 'Iniciar visita',
                                                            onClick: () => handleStartVisit(v),
                                                            primary: true,
                                                            icon: <Navigation size={16} />,
                                                        }] : []),
                                                        ...(v.status === 'em_rota' ? [{
                                                            label: 'Ver no mapa',
                                                            onClick: () => navigate('/mapa'),
                                                            primary: true,
                                                            icon: <Navigation size={16} />,
                                                        }] : []),
                                                        ...(v.status === 'aguardando_avaliacao' && (profile?.tipo === 'admin' || profile?.tipo === 'coordenador') && v.admin_id === profile?.id ? [{
                                                            label: 'Relatorio',
                                                            onClick: () => handleOpenVisitReport(v),
                                                            primary: true,
                                                            icon: <Edit2 size={16} />,
                                                        }] : []),
                                                        ...(canManage && v.status === 'pendente' ? [
                                                            { label: 'Editar', onClick: () => handleEditVisit(v), icon: <Edit2 size={16} /> },
                                                            { label: 'Cancelar', onClick: () => handleCancelVisit(v.id), icon: <XCircle size={16} /> },
                                                        ] : []),
                                                        ...(canManage ? [
                                                            { label: 'Apagar', onClick: () => handleDeleteVisit(v.id), destructive: true, icon: <Trash2 size={16} /> },
                                                        ] : []),
                                                    ]}
                                                />
                                            );
                                        })}
                                    </div>
                                )
                            }
                        >
                        <div className="table-container">
                            <table className="table">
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
                                    {isLoading ? (
                                        <tr><td colSpan={5} className="p-10 text-center text-muted">Carregando agenda...</td></tr>
                                    ) : visitas.length === 0 ? (
                                        <tr><td colSpan={5} className="p-10 text-center text-muted">Nenhuma visita agendada.</td></tr>
                                    ) : (
                                        visitas.map(v => (
                                            <tr key={v.id} className="border-top hover:bg-[rgba(0,0,0,0.02)] transition-colors">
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
                                                    <div className="flex items-center justify-end gap-2">
                                                        {v.status === 'pendente' && format(new Date(), 'yyyy-MM-dd') === getDateInputValue(v.data_programada) && (
                                                            !((profile?.tipo === 'admin' || profile?.tipo === 'coordenador') && v.admin_id === profile?.id) ? (
                                                                <span className="text-xs text-muted" title="Apenas o operador designado pode iniciar a visita">Atribuída a outro</span>
                                                            ) : (
                                                                <button
                                                                    className="btn btn-sm btn-success"
                                                                    style={{ gap: '0.25rem' }}
                                                                    onClick={() => handleStartVisit(v)}
                                                                >
                                                                    <Navigation size={14} /> Iniciar Visita
                                                                </button>
                                                            )
                                                        )}
                                                        {v.status === 'em_rota' && (
                                                            <button className="btn btn-sm btn-primary" onClick={() => navigate('/mapa')}>
                                                                Ver no Mapa
                                                            </button>
                                                        )}
                                                        {v.status === 'aguardando_avaliacao' && (profile?.tipo === 'admin' || profile?.tipo === 'coordenador') && v.admin_id === profile?.id && (
                                                            <button
                                                                className="btn btn-sm btn-primary"
                                                                onClick={() => handleOpenVisitReport(v)}
                                                                title="Preencher relatório da visita"
                                                            >
                                                                <Edit2 size={14} /> Relatório
                                                            </button>
                                                        )}
                                                        {canManage && v.status === 'pendente' && (
                                                            <button
                                                                className="btn btn-sm btn-ghost text-primary-600 hover:bg-primary-50"
                                                                onClick={() => handleEditVisit(v)}
                                                                title="Editar Visita"
                                                            >
                                                                <Edit2 size={16} />
                                                            </button>
                                                        )}
                                                        {canManage && v.status === 'pendente' && (
                                                            <button
                                                                className="btn btn-sm btn-ghost text-warning-600 hover:bg-warning-50"
                                                                onClick={() => handleCancelVisit(v.id)}
                                                                title="Cancelar Visita"
                                                            >
                                                                <XCircle size={16} />
                                                            </button>
                                                        )}
                                                        {canManage && (
                                                            <button
                                                                className="btn btn-sm btn-ghost text-danger-600 hover:bg-danger-50"
                                                                onClick={() => handleDeleteVisit(v.id)}
                                                                title="Apagar Visita"
                                                            >
                                                                <Trash2 size={16} />
                                                            </button>
                                                        )}
                                                    </div>
                                                </td>
                                            </tr>
                                        ))
                                    )}
                                </tbody>
                            </table>
                        </div>
                        </ResponsiveDataTable>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                        <div className="card p-6">
                            <h4 className="font-bold mb-4 flex items-center gap-2">
                                <AlertCircle size={18} className="text-warning-500" /> Assistidas Pendentes (24h)
                            </h4>
                            <div className="space-y-3">
                                {assistidas.filter(a => a.unvisited).slice(0, 6).map(a => (
                                    <div key={a.id} className="p-3 bg-tertiary rounded-lg flex justify-between items-center">
                                        <span className="text-sm font-medium">{a.nome_completo}</span>
                                        <button
                                            className="btn btn-ghost btn-sm text-xs"
                                            onClick={() => {
                                                setNewVisit({ ...newVisit, assistida_id: a.id });
                                                setShowScheduleModal(true);
                                            }}
                                        >
                                            Agendar
                                        </button>
                                    </div>
                                ))}
                                {assistidas.filter(a => a.unvisited).length === 0 && (
                                    <div className="text-center py-4 text-muted text-sm">
                                        <CheckCircle size={24} className="text-success-500 mx-auto mb-2" />
                                        Nenhuma pendência de cobertura total.
                                    </div>
                                )}
                            </div>
                        </div>

                        <div className="card p-6 flex flex-col justify-center text-center">
                            <h4 className="font-bold mb-2">Protocolo de Visita</h4>
                            <p className="text-sm text-muted mb-4">
                                Visitas agendadas exigem permanência mínima de 5 minutos no local para abertura do relatório.
                            </p>
                            <div className="flex justify-center gap-4">
                                <div className="text-center">
                                    <div className="text-2xl font-bold text-primary">5m</div>
                                    <div className="text-[10px] uppercase text-muted">Dwell Time</div>
                                </div>
                                <div className="border-left px-4 text-center">
                                    <div className="text-2xl font-bold text-primary">40m</div>
                                    <div className="text-[10px] uppercase text-muted">Raio GPS</div>
                                </div>
                            </div>
                        </div>
                    </div>

                </div>
            </div>

            {/* Modal Agendamento */}
            {showScheduleModal && (
                <div className="modal-overlay" onClick={() => setShowScheduleModal(false)}>
                    <div className="modal" onClick={e => e.stopPropagation()} style={{ maxWidth: 450 }}>
                        <div className="modal-header">
                            <h2 className="modal-title">Novo Agendamento</h2>
                        </div>
                        <div className="modal-body space-y-4">
                            <div className="form-group">
                                <label className="form-label">Assistida *</label>
                                <select
                                    className="form-input"
                                    value={newVisit.assistida_id}
                                    onChange={e => setNewVisit({ ...newVisit, assistida_id: e.target.value })}
                                >
                                    <option value="">Selecione...</option>
                                    {assistidas.map(a => (
                                        <option key={a.id} value={a.id}>
                                            {a.nome_completo} {a.unvisited ? '(Pendente)' : ''}
                                        </option>
                                    ))}
                                </select>
                                {newVisit.assistida_id && !assistidas.find(a => a.id === newVisit.assistida_id)?.unvisited && (
                                    <div className="text-xs text-warning-600 mt-1 flex items-center gap-1">
                                        <AlertCircle size={10} /> Esta pessoa já foi visitada recentemente.
                                    </div>
                                )}
                            </div>

                            <div className="form-group">
                                <label className="form-label">Operador Designado *</label>
                                <select
                                    className="form-input"
                                    value={newVisit.admin_id}
                                    onChange={e => setNewVisit({ ...newVisit, admin_id: e.target.value })}
                                >
                                    <option value="">Selecione o operador...</option>
                                    {equipe.map(e => (
                                        <option key={e.id} value={e.id}>{e.nome}</option>
                                    ))}
                                </select>
                            </div>

                            <div className="form-group">
                                <label className="form-label">Data da Visita *</label>
                                <input
                                    type="date"
                                    className="form-input"
                                    min={format(new Date(), 'yyyy-MM-dd')}
                                    value={newVisit.data_programada}
                                    onChange={e => setNewVisit({ ...newVisit, data_programada: e.target.value })}
                                />
                            </div>

                            <div className="form-group">
                                <label className="form-label">Horário da Visita *</label>
                                <input
                                    type="time"
                                    className="form-input"
                                    value={newVisit.hora_programada}
                                    onChange={e => setNewVisit({ ...newVisit, hora_programada: e.target.value })}
                                />
                            </div>
                        </div>
                        <div className="modal-footer flex gap-3">
                            <button className="btn btn-secondary flex-1" onClick={() => setShowScheduleModal(false)}>Cancelar</button>
                            <button className="btn btn-primary flex-1" onClick={handleSchedule}>Confirmar</button>
                        </div>
                    </div>
                </div>
            )}

        </div>
    );
}
