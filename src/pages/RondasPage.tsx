import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { Route, Navigation, Shield, CheckSquare, Square, Radio } from 'lucide-react';
import { supabase } from '../lib/supabase';
import useAuthStore from '../store/authStore';
import { isPatrolling } from '../services/patrolService';
import { Clock, ExternalLink, Info, MapPin } from 'lucide-react';
import { format } from 'date-fns';
import { ptBR } from 'date-fns/locale';

export default function RondasPage() {
    const { profile, selectedCityId, isMaster, isCoordenador } = useAuthStore();
    const navigate = useNavigate();

    // Lista de assistidas ativas retornadas do banco
    const [assistidas, setAssistidas] = useState<any[]>([]);
    const [isLoading, setIsLoading] = useState(false);

    // IDs das assistidas selecionadas para a nova rota de ronda
    const [selectedIds, setSelectedIds] = useState<string[]>([]);

    // Histórico de rotas
    const [historico, setHistorico] = useState<any[]>([]);
    const [isLoadingHistorico, setIsLoadingHistorico] = useState(false);
    const [selectedRoute, setSelectedRoute] = useState<any>(null);
    const [showDetails, setShowDetails] = useState(false);
    const [routeCheckins, setRouteCheckins] = useState<any[]>([]);

    useEffect(() => {
        fetchAssistidas();
        fetchHistorico();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [selectedCityId, profile?.cidade_id]);

    const fetchAssistidas = async () => {
        setIsLoading(true);
        try {
            // Traz apenas assistidas ativas
            let query = supabase
                .from('assistidas')
                .select('id, nome_completo, latitude_residencia, longitude_residencia, cidade_id, agressores(nivel_risco)')
                .eq('ativa', true)
                .order('nome_completo');

            const targetCityId = (isMaster() || isCoordenador()) ? (selectedCityId || profile?.cidade_id) : profile?.cidade_id;

            if (targetCityId) {
                query = query.eq('cidade_id', targetCityId);
            }

            const { data, error } = await query;
            if (error) throw error;

            // Mapeia o risco a partir dos agressores e filtra as que têm coordenadas residenciais (local fixo) configuradas
            const valid = (data || [])
                .map((a: any) => ({
                    ...a,
                    risco: a.agressores && a.agressores.length > 0 ? a.agressores[0].nivel_risco : 'baixo'
                }))
                .filter((a: any) => a.latitude_residencia && a.longitude_residencia);

            setAssistidas(valid);

            // Auto seleciona todas por padrão
            setSelectedIds(valid.map(a => a.id));
        } catch (err: any) {
            console.error('Erro ao buscar assistidas:', err);
        } finally {
            setIsLoading(false);
        }
    };

    const fetchHistorico = async () => {
        setIsLoadingHistorico(true);
        try {
            let query = supabase
                .from('rotas_ronda')
                .select('*, admin_responsavel:admin_id(nome)')
                .order('created_at', { ascending: false })
                .limit(20);

            const targetCityId = (isMaster() || isCoordenador()) ? (selectedCityId || profile?.cidade_id) : profile?.cidade_id;
            if (targetCityId) {
                query = query.eq('cidade_id', targetCityId);
            }
            if (!isMaster() && !isCoordenador()) {
                query = query.eq('admin_id', profile?.id);
            }

            const { data, error } = await query;
            if (error) throw error;
            setHistorico(data || []);
        } catch (err) {
            console.error('Erro ao buscar histórico:', err);
        } finally {
            setIsLoadingHistorico(false);
        }
    };

    const handleViewDetails = async (route: any) => {
        setSelectedRoute(route);
        setShowDetails(true);

        // Fetch checkins that happened during this route
        if (route.iniciada_em && route.finalizada_em) {
            try {
                const { data } = await supabase
                    .from('checkins_ronda')
                    .select('*, assistida:assistida_id(nome_completo)')
                    .eq('admin_id', route.admin_id)
                    .gte('data_hora', route.iniciada_em)
                    .lte('data_hora', route.finalizada_em);
                setRouteCheckins(data || []);
            } catch (e) {
                console.error(e);
            }
        } else {
            setRouteCheckins([]);
        }
    };

    const toggleSelection = (id: string) => {
        setSelectedIds(prev =>
            prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]
        );
    };

    const toggleAll = () => {
        if (selectedIds.length === assistidas.length) {
            setSelectedIds([]);
        } else {
            setSelectedIds(assistidas.map(a => a.id));
        }
    };

    const handleCreateRoute = () => {
        if (selectedIds.length === 0) {
            alert("Selecione pelo menos uma assistida para gerar a rota.");
            return;
        }

        // Armazena os IDs no localStorage para o mapa entender
        localStorage.setItem('patrol_targets', JSON.stringify(selectedIds));

        // Redireciona para o mapa via react-router
        navigate('/mapa');
    };

    return (
        <div className="fade-in pb-8">
            <div className="header">
                <div>
                    <h1 className="header-title">Gerenciar Rondas</h1>
                    <p className="text-muted text-sm mt-1">
                        Selecione as assistidas da cidade para gerar uma rota personalizada de patrulha.
                    </p>
                </div>
            </div>

            <div className="page-content" style={{ maxWidth: '800px', margin: '0 auto' }}>
                <div className="card mb-6" style={{ padding: '2rem', background: 'var(--card-bg)' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '1rem', marginBottom: '1.5rem' }}>
                        <div style={{
                            width: '48px', height: '48px', borderRadius: '50%', background: 'var(--primary-100)',
                            display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--primary-600)'
                        }}>
                            <Route size={24} />
                        </div>
                        <div>
                            <h2 style={{ fontSize: '1.25rem', fontWeight: 600 }}>Criar Nova Patrulha</h2>
                            <p className="text-muted text-sm mt-1">
                                O sistema criará a rota no mapa inteligente, abrindo relatórios automaticamente ao se aproximar de cada casa.
                            </p>
                        </div>
                    </div>

                    {isPatrolling() ? (
                        <div style={{ padding: '2rem', background: 'var(--bg-secondary)', borderRadius: '12px', border: '1px solid var(--primary-500)', textAlign: 'center' }}>
                            <div style={{ color: 'var(--primary-600)', marginBottom: '1rem' }}>
                                <Radio size={48} className="pulse mx-auto" />
                            </div>
                            <h3 style={{ fontSize: '1.25rem', fontWeight: 600, color: 'var(--text-color)' }}>Patrulhamento em Andamento</h3>
                            <p className="text-muted mt-2 mb-6">
                                Você já possui uma patrulha oficialmente iniciada. Vá para o mapa para continuar reportando os PBs nas assistidas, ou para encerrar a patrulha.
                            </p>
                            <button
                                className="btn btn-primary btn-lg w-full"
                                onClick={() => navigate('/mapa')}
                                style={{ justifyContent: 'center' }}
                            >
                                <Navigation size={18} /> Acompanhar no Mapa
                            </button>
                        </div>
                    ) : (
                        <div style={{ background: 'var(--bg-secondary)', borderRadius: '12px', overflow: 'hidden', border: '1px solid var(--border-color)' }}>
                            <div style={{
                                padding: '1rem', borderBottom: '1px solid var(--border-color)',
                                display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                                background: 'var(--card-bg)'
                            }}>
                                <div className="font-medium">Assistidas Ativas com Localização ({assistidas.length})</div>
                                <button className="btn btn-ghost btn-sm" onClick={toggleAll} disabled={isLoading || assistidas.length === 0}>
                                    {selectedIds.length === assistidas.length ? "Desmarcar Todas" : "Selecionar Todas"}
                                </button>
                            </div>

                            <div style={{ maxHeight: '400px', overflowY: 'auto' }}>
                                {isLoading ? (
                                    <div className="p-8 text-center text-muted">Carregando dados...</div>
                                ) : assistidas.length === 0 ? (
                                    <div className="p-8 text-center text-muted">A cidade não possui assistidas ativas com GPS ou todas foram desativadas.</div>
                                ) : (
                                    <div style={{ display: 'flex', flexDirection: 'column' }}>
                                        {assistidas.map(a => {
                                            const isSelected = selectedIds.includes(a.id);
                                            return (
                                                <div
                                                    key={a.id}
                                                    onClick={() => toggleSelection(a.id)}
                                                    style={{
                                                        padding: '1rem',
                                                        borderBottom: '1px solid var(--border-color)',
                                                        display: 'flex', alignItems: 'center', gap: '1rem',
                                                        cursor: 'pointer',
                                                        background: isSelected ? 'rgba(66, 99, 235, 0.05)' : 'transparent',
                                                        transition: 'all 0.2s ease'
                                                    }}
                                                    className="hover:bg-[rgba(66,99,235,0.02)]"
                                                >
                                                    <div style={{ color: isSelected ? 'var(--primary-500)' : 'var(--text-muted)' }}>
                                                        {isSelected ? <CheckSquare size={20} /> : <Square size={20} />}
                                                    </div>
                                                    <div style={{ flex: 1 }}>
                                                        <div style={{ fontWeight: 500, color: 'var(--text-color)' }}>{a.nome_completo}</div>
                                                        <div className="text-xs text-muted mt-1" style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                                                            <Shield size={10} style={{
                                                                color:
                                                                    a.risco === 'alto' ? '#fa5252' :
                                                                        a.risco === 'medio' ? '#fd7e14' :
                                                                            a.risco === 'baixo' ? '#fab005' : 'var(--text-muted)'
                                                            }} />
                                                            Risco: <span style={{ textTransform: 'capitalize' }}>{a.risco || 'Não medido'}</span>
                                                            <span style={{ margin: '0 4px' }}>•</span>
                                                            <span>Válida para Rota</span>
                                                        </div>
                                                    </div>
                                                </div>
                                            );
                                        })}
                                    </div>
                                )}
                            </div>

                            {!isLoading && assistidas.length > 0 && (
                                <div style={{ padding: '1rem', background: 'var(--card-bg)', borderTop: '1px solid var(--border-color)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '1rem' }}>
                                    <span className="text-sm font-medium text-muted">
                                        {selectedIds.length} selecionadas
                                    </span>
                                    <button
                                        className="btn btn-primary"
                                        onClick={handleCreateRoute}
                                        disabled={selectedIds.length === 0}
                                        style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}
                                    >
                                        <Navigation size={18} />
                                        Iniciar Patrulha no Mapa
                                    </button>
                                </div>
                            )}

                        </div>
                    )}
                </div>

                <div className="header mt-12 mb-4">
                    <h2 className="header-title" style={{ fontSize: '1.25rem' }}>Histórico de Patrulhas</h2>
                </div>

                <div className="table-container">
                    {isLoadingHistorico ? (
                        <div className="p-8 text-center text-muted">Carregando histórico...</div>
                    ) : historico.length === 0 ? (
                        <div className="p-8 text-center text-muted">Nenhuma patrulha registrada ainda.</div>
                    ) : (
                        <table className="table">
                            <thead>
                                <tr>
                                    <th>Data/Hora</th>
                                    <th>Operador</th>
                                    <th>Status</th>
                                    <th className="text-center">PBs</th>
                                    <th></th>
                                </tr>
                            </thead>
                            <tbody>
                                {historico.map((h) => (
                                    <tr key={h.id}>
                                        <td>
                                            <div className="font-medium">
                                                {format(new Date(h.created_at), "dd/MM/yy 'às' HH:mm", { locale: ptBR })}
                                            </div>
                                        </td>
                                        <td>{h.admin_responsavel?.nome || 'Agente'}</td>
                                        <td>
                                            <span className={`badge ${h.status === 'finalizada' ? 'badge-success' : h.status === 'ativa' ? 'badge-primary' : 'badge-secondary'}`}>
                                                {h.status === 'finalizada' ? 'Concluída' : h.status === 'ativa' ? 'Em Andamento' : 'Pendente'}
                                            </span>
                                        </td>
                                        <td className="text-center font-bold">
                                            {h.assistidas_ids?.length || 0}
                                        </td>
                                        <td className="text-right">
                                            <button className="btn btn-ghost btn-sm" onClick={() => handleViewDetails(h)}>
                                                <Info size={16} /> Detalhes
                                            </button>
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    )}
                </div>
            </div>

            {/* Modal de Detalhes da Rota */}
            {showDetails && selectedRoute && (
                <div className="modal-overlay" onClick={() => setShowDetails(false)}>
                    <div className="modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 650 }}>
                        <div className="modal-header">
                            <h2 className="modal-title">Detalhes da Patrulha</h2>
                            <button className="btn btn-ghost btn-icon" onClick={() => setShowDetails(false)}>
                                <Info size={18} />
                            </button>
                        </div>
                        <div className="modal-body">
                            <div className="flex justify-between mb-6 text-sm">
                                <div>
                                    <span className="text-muted">Início:</span> {selectedRoute.iniciada_em ? format(new Date(selectedRoute.iniciada_em), "HH:mm:ss", { locale: ptBR }) : '--:--'}
                                </div>
                                <div>
                                    <span className="text-muted">Fim:</span> {selectedRoute.finalizada_em ? format(new Date(selectedRoute.finalizada_em), "HH:mm:ss", { locale: ptBR }) : '--:--'}
                                </div>
                                <div className={`font-bold ${selectedRoute.status === 'finalizada' ? 'text-success' : 'text-primary'}`}>
                                    {selectedRoute.status.toUpperCase()}
                                </div>
                            </div>

                            <h3 className="text-sm font-bold mb-3 border-bottom pb-2">Assistidas na Rota</h3>
                            <div style={{ maxHeight: '350px', overflowY: 'auto' }}>
                                {assistidas.length > 0 ? (
                                    selectedRoute.assistidas_ids.map((id: string) => {
                                        const assistida = assistidas.find(a => a.id === id);
                                        const checkinDone = routeCheckins.find(c => c.assistida_id === id);

                                        return (
                                            <div key={id} className="p-3 mb-2 rounded border flex items-center justify-between" style={{ background: checkinDone ? 'rgba(40, 167, 69, 0.05)' : 'rgba(0,0,0,0.02)' }}>
                                                <div className="flex items-center gap-3">
                                                    <div className={`p-2 rounded-full ${checkinDone ? 'bg-success text-white' : 'bg-secondary text-muted'}`}>
                                                        {checkinDone ? <CheckSquare size={14} /> : <MapPin size={14} />}
                                                    </div>
                                                    <div>
                                                        <div className="font-bold text-sm">{assistida?.nome_completo || 'Assistida Excluída'}</div>
                                                        <div className="text-xs text-muted">
                                                            {checkinDone
                                                                ? <>
                                                                    PB Realizado às {format(new Date(checkinDone.data_hora), 'HH:mm')}
                                                                    {checkinDone.tempo_permanencia_minutos != null && (
                                                                        <span className="ml-2 badge badge-success badge-sm">{checkinDone.tempo_permanencia_minutos} min</span>
                                                                    )}
                                                                </>
                                                                : 'Não visitada nesta rota'}
                                                        </div>
                                                    </div>
                                                </div>
                                                {checkinDone && (
                                                    <div className="badge badge-success">Visitada</div>
                                                )}
                                                {!checkinDone && selectedRoute.status === 'finalizada' && (
                                                    <div className="badge badge-secondary">Cancelada/Pulada</div>
                                                )}
                                                {!checkinDone && selectedRoute.status === 'ativa' && (
                                                    <div className="badge badge-warning">Pendente</div>
                                                )}
                                            </div>
                                        );
                                    })
                                ) : (
                                    <p className="text-center text-muted p-4">Carregando nomes das assistidas...</p>
                                )}
                            </div>
                        </div>
                        <div className="modal-footer">
                            <button className="btn btn-secondary w-full" onClick={() => setShowDetails(false)}>Fechar</button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}
