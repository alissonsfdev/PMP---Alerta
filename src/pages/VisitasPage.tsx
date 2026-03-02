import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import {
    Route,
    Navigation,
    Shield,
    CheckSquare,
    Square,
    Radio,
    Calendar,
    Plus,
    User,
    Clock,
    Info,
    MapPin,
    AlertCircle,
    CheckCircle
} from 'lucide-react';
import { supabase } from '../lib/supabase';
import useAuthStore from '../store/authStore';
import { isPatrolling } from '../services/patrolService';
import { format } from 'date-fns';
import { ptBR } from 'date-fns/locale';

interface Visit {
    id: string;
    assistida_id: string;
    admin_id: string;
    data_programada: string;
    status: 'pendente' | 'em_rota' | 'concluida' | 'cancelada';
    assistida?: any;
    admin?: any;
    created_at: string;
}

export default function VisitasPage() {
    const { profile, selectedCityId, isMaster, isCoordenador } = useAuthStore();
    const navigate = useNavigate();

    const [assistidas, setAssistidas] = useState<any[]>([]);
    const [equipe, setEquipe] = useState<any[]>([]);
    const [visitas, setVisitas] = useState<Visit[]>([]);
    const [isLoading, setIsLoading] = useState(false);
    const [showScheduleModal, setShowScheduleModal] = useState(false);

    // Form state
    const [newVisit, setNewVisit] = useState({
        assistida_id: '',
        admin_id: '',
        data_programada: format(new Date(), 'yyyy-MM-dd')
    });

    const canManage = isMaster() || isCoordenador();
    const targetCityId = (isMaster() || isCoordenador()) ? (selectedCityId || profile?.cidade_id) : profile?.cidade_id;

    useEffect(() => {
        if (targetCityId) {
            fetchAssistidas();
            fetchEquipe();
            fetchVisitas();
        }
    }, [targetCityId]);

    const fetchAssistidas = async () => {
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

        setAssistidas((data || []).map(a => ({
            ...a,
            unvisited: !visitedIds.includes(a.id)
        })));
    };

    const fetchEquipe = async () => {
        const { data } = await supabase
            .from('usuarios')
            .select('id, nome')
            .eq('cidade_id', targetCityId)
            .in('tipo', ['admin', 'master', 'coordenador'])
            .eq('ativo', true);
        setEquipe(data || []);
    };

    const fetchVisitas = async () => {
        setIsLoading(true);
        try {
            const { data, error } = await supabase
                .from('visitas_agendadas')
                .select('*, assistida:assistida_id(nome_completo, latitude_residencia, longitude_residencia), admin:admin_id(nome)')
                .eq('cidade_id', targetCityId)
                .order('data_programada', { ascending: true });

            if (error) throw error;
            setVisitas(data || []);
        } catch (err) {
            console.error(err);
        } finally {
            setIsLoading(false);
        }
    };

    const handleSchedule = async () => {
        if (!newVisit.assistida_id || !newVisit.data_programada) {
            alert("Preencha assistida e data.");
            return;
        }

        const assistida = assistidas.find(a => a.id === newVisit.assistida_id);
        if (!assistida?.unvisited) {
            if (!confirm("Esta assistida já foi visitada recentemente. Deseja agendar uma nova visita mesmo assim?")) {
                return;
            }
        }

        try {
            const { error } = await supabase.from('visitas_agendadas').insert({
                ...newVisit,
                cidade_id: targetCityId,
                status: 'pendente'
            });

            if (error) throw error;
            setShowScheduleModal(false);
            fetchVisitas();
        } catch (err: any) {
            alert("Erro ao agendar: " + err.message);
        }
    };

    const handleStartVisit = async (visit: Visit) => {
        localStorage.setItem('patrol_targets', JSON.stringify([visit.assistida_id]));
        localStorage.setItem('active_visit_id', visit.id); // Mark this is a scheduled visit

        await supabase.from('visitas_agendadas')
            .update({ status: 'em_rota', iniciada_em: new Date().toISOString() })
            .eq('id', visit.id);

        navigate('/mapa');
    };

    const getStatusBadge = (status: string) => {
        switch (status) {
            case 'pendente': return 'badge-secondary';
            case 'em_rota': return 'badge-primary pulse';
            case 'concluida': return 'badge-success';
            case 'cancelada': return 'badge-neutral';
            default: return '';
        }
    };

    const getStatusLabel = (status: string) => {
        switch (status) {
            case 'pendente': return 'Agendada';
            case 'em_rota': return 'Em Rota';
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

                        <div className="overflow-x-auto">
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
                                    {isLoading ? (
                                        <tr><td colSpan={5} className="p-10 text-center text-muted">Carregando agenda...</td></tr>
                                    ) : visitas.length === 0 ? (
                                        <tr><td colSpan={5} className="p-10 text-center text-muted">Nenhuma visita agendada.</td></tr>
                                    ) : (
                                        visitas.map(v => (
                                            <tr key={v.id} className="border-top hover:bg-[rgba(0,0,0,0.02)] transition-colors">
                                                <td className="p-4">
                                                    <div className="font-bold">
                                                        {format(new Date(v.data_programada + 'T12:00:00'), 'dd/MM/yyyy')}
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
                                                    {v.status === 'pendente' && format(new Date(), 'yyyy-MM-dd') === v.data_programada && (
                                                        <button
                                                            className="btn btn-sm btn-success"
                                                            style={{ gap: '0.25rem' }}
                                                            onClick={() => handleStartVisit(v)}
                                                        >
                                                            <Navigation size={14} /> Iniciar Visita
                                                        </button>
                                                    )}
                                                    {v.status === 'em_rota' && (
                                                        <button className="btn btn-sm btn-primary" onClick={() => navigate('/mapa')}>
                                                            Ver no Mapa
                                                        </button>
                                                    )}
                                                </td>
                                            </tr>
                                        ))
                                    )}
                                </tbody>
                            </table>
                        </div>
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
                                Visitas agendadas exigem permanência mínima de 10 minutos no local para abertura do relatório.
                            </p>
                            <div className="flex justify-center gap-4">
                                <div className="text-center">
                                    <div className="text-2xl font-bold text-primary">10m</div>
                                    <div className="text-[10px] uppercase text-muted">Dwell Time</div>
                                </div>
                                <div className="border-left px-4 text-center">
                                    <div className="text-2xl font-bold text-primary">50m</div>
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
                                <label className="form-label">Agente Designado (Opcional)</label>
                                <select
                                    className="form-input"
                                    value={newVisit.admin_id}
                                    onChange={e => setNewVisit({ ...newVisit, admin_id: e.target.value })}
                                >
                                    <option value="">Qualquer Disponível</option>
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
