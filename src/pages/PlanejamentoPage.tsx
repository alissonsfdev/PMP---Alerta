import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import {
    Calendar,
    Settings,
    Play,
    CheckCircle2,
    AlertCircle,
    ArrowRight,
    RotateCcw,
    Users,
    Clock,
    MapPin
} from 'lucide-react';
import { supabase } from '../lib/supabase';
import useAuthStore from '../store/authStore';
import { format } from 'date-fns';
import { ptBR } from 'date-fns/locale';

interface PatrolConfig {
    id: string;
    horario_inicio: string;
    horario_fim: string;
    almoço_inicio: string;
    almoço_fim: string;
    assistidas_por_rota: number;
    intervalo_ciclo_horas: number;
    ativo: boolean;
}

export default function PlanejamentoPage() {
    const { profile, selectedCityId, isMaster, isCoordenador } = useAuthStore();
    const navigate = useNavigate();

    const [config, setConfig] = useState<PatrolConfig | null>(null);
    const [assistidas, setAssistidas] = useState<any[]>([]);
    const [checkinsCycle, setCheckinsCycle] = useState<string[]>([]);
    const [isLoading, setIsLoading] = useState(true);
    const [isSaving, setIsSaving] = useState(false);

    // Edit states
    const [editMode, setEditMode] = useState(false);
    const [tempConfig, setTempConfig] = useState<Partial<PatrolConfig>>({});

    const canEdit = isMaster() || isCoordenador();
    const targetCityId = (isMaster() || isCoordenador()) ? (selectedCityId || profile?.cidade_id) : profile?.cidade_id;

    useEffect(() => {
        if (targetCityId) {
            fetchData();
        } else {
            setIsLoading(false);
        }
    }, [targetCityId]);

    const fetchData = async () => {
        if (!targetCityId) return;
        setIsLoading(true);
        try {
            // 1. Fetch Config
            const { data: configData, error: configError } = await supabase
                .from('configuracao_rondas')
                .select('*')
                .eq('cidade_id', targetCityId)
                .maybeSingle();

            if (configData) {
                setConfig(configData);
                setTempConfig(configData);
            } else if (canEdit && !configError) {
                // Initialize if not exists
                const newConfig = {
                    cidade_id: targetCityId,
                    horario_inicio: '08:00:00',
                    horario_fim: '22:00:00',
                    assistidas_por_rota: 5,
                    intervalo_ciclo_horas: 24
                };
                const { data: created } = await supabase.from('configuracao_rondas').insert(newConfig).select().maybeSingle();
                if (created) {
                    setConfig(created);
                    setTempConfig(created);
                }
            }

            // 2. Fetch Active Assistidas
            const { data: astData } = await supabase
                .from('assistidas')
                .select('id, nome_completo, latitude_residencia, longitude_residencia')
                .eq('cidade_id', targetCityId)
                .eq('ativa', true);
            setAssistidas(astData || []);

            // 3. Fetch recent checkins to determine cycle progress
            // Calculate cycle start (now - intervalo_ciclo_horas)
            const cycleHours = configData?.intervalo_ciclo_horas || 24;
            const cycleStart = new Date(Date.now() - cycleHours * 60 * 60 * 1000).toISOString();

            const { data: cknData } = await supabase
                .from('checkins_ronda')
                .select('assistida_id')
                .eq('cidade_id', targetCityId)
                .gte('data_hora', cycleStart);

            const visitedIds = Array.from(new Set((cknData || []).map(c => c.assistida_id)));
            setCheckinsCycle(visitedIds);

        } catch (error) {
            console.error('Error fetching planning data:', error);
        } finally {
            setIsLoading(false);
        }
    };

    const handleSaveConfig = async () => {
        if (!targetCityId || !config?.id) return;
        setIsSaving(true);
        try {
            const { error } = await supabase
                .from('configuracao_rondas')
                .update({
                    horario_inicio: tempConfig.horario_inicio,
                    horario_fim: tempConfig.horario_fim,
                    almoço_inicio: tempConfig.almoço_inicio,
                    almoço_fim: tempConfig.almoço_fim,
                    assistidas_por_rota: tempConfig.assistidas_por_rota,
                    intervalo_ciclo_horas: tempConfig.intervalo_ciclo_horas,
                    ativo: tempConfig.ativo
                })
                .eq('id', config.id);

            if (error) throw error;
            setEditMode(false);
            fetchData();
        } catch (error: any) {
            alert('Erro ao salvar configuração: ' + error.message);
        } finally {
            setIsSaving(false);
        }
    };

    // Algorithm to generate the next route
    const generateRoute = () => {
        if (!assistidas.length) return;

        // Unvisited ones in the current cycle
        const unvisited = assistidas.filter(a => !checkinsCycle.includes(a.id));

        let pool = unvisited;
        if (pool.length === 0) {
            if (confirm("Todas as assistidas já foram visitadas no ciclo atual. Deseja reiniciar o ciclo agora?")) {
                pool = assistidas;
            } else {
                return;
            }
        }

        // Limit by config
        const limit = config?.assistidas_por_rota || 5;
        const nextBatch = pool.slice(0, limit);

        localStorage.setItem('patrol_targets', JSON.stringify(nextBatch.map(b => b.id)));
        navigate('/mapa');
    };

    if (isLoading) return (
        <div className="p-20 text-center">
            <div className="spinner mx-auto mb-4" />
            <p className="text-muted">Carregando planejamento...</p>
        </div>
    );

    if (!targetCityId) return (
        <div className="p-20 text-center">
            <div className="p-8 bg-tertiary rounded-xl inline-block mb-4">
                <MapPin size={48} className="text-muted" />
            </div>
            <h2 className="font-bold text-xl mb-2">Nenhuma Cidade Selecionada</h2>
            <p className="text-muted">Por favor, selecione uma cidade no menu superior para visualizar o planejamento de patrulhas.</p>
        </div>
    );

    const unvisitedCount = assistidas.filter(a => !checkinsCycle.includes(a.id)).length;
    const progressPercent = assistidas.length > 0 ? ((assistidas.length - unvisitedCount) / assistidas.length) * 100 : 0;

    // Check if within hours
    const now = new Date();
    const currentTime = format(now, "HH:mm:ss");

    const isLunchBreak = config &&
        currentTime >= config.almoço_inicio &&
        currentTime <= config.almoço_fim;

    const isWithinHours = config &&
        currentTime >= config.horario_inicio &&
        currentTime <= config.horario_fim &&
        !isLunchBreak;

    return (
        <div className="fade-in pb-10">
            <div className="header">
                <div>
                    <h1 className="header-title">Patrulha Inteligente</h1>
                    <p className="text-muted text-sm mt-1">
                        Planejamento automático baseado em ciclos de cobertura total.
                    </p>
                </div>
                {canEdit && (
                    <button
                        className={`btn ${editMode ? 'btn-secondary' : 'btn-ghost'}`}
                        onClick={() => setEditMode(!editMode)}
                    >
                        <Settings size={18} />
                        {editMode ? 'Cancelar' : 'Configurar Horários'}
                    </button>
                )}
            </div>

            <div className="page-content" style={{ maxWidth: 900, margin: '0 auto' }}>

                {editMode && (
                    <div className="card mb-6 border-primary">
                        <div className="card-header">
                            <h3 className="card-title">Configurações do Ciclo</h3>
                        </div>
                        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 p-4">
                            <div className="form-group">
                                <label className="form-label text-xs uppercase font-bold text-muted">Janela de Operação</label>
                                <div className="flex items-center gap-2">
                                    <input
                                        type="time"
                                        className="form-input"
                                        value={tempConfig.horario_inicio?.substring(0, 5)}
                                        onChange={e => setTempConfig({ ...tempConfig, horario_inicio: e.target.value })}
                                    />
                                    <span className="text-muted">até</span>
                                    <input
                                        type="time"
                                        className="form-input"
                                        value={tempConfig.horario_fim?.substring(0, 5)}
                                        onChange={e => setTempConfig({ ...tempConfig, horario_fim: e.target.value })}
                                    />
                                </div>
                            </div>
                            <div className="form-group">
                                <label className="form-label text-xs uppercase font-bold text-muted">Intervalo (Almoço)</label>
                                <div className="flex items-center gap-2">
                                    <input
                                        type="time"
                                        className="form-input"
                                        value={tempConfig.almoço_inicio?.substring(0, 5)}
                                        onChange={e => setTempConfig({ ...tempConfig, almoço_inicio: e.target.value })}
                                    />
                                    <span className="text-muted">até</span>
                                    <input
                                        type="time"
                                        className="form-input"
                                        value={tempConfig.almoço_fim?.substring(0, 5)}
                                        onChange={e => setTempConfig({ ...tempConfig, almoço_fim: e.target.value })}
                                    />
                                </div>
                            </div>
                            <div className="form-group">
                                <label className="form-label text-xs uppercase font-bold text-muted">Configuração da Rota</label>
                                <div className="flex items-center gap-2">
                                    <div style={{ flex: 1 }}>
                                        <div className="text-[10px] text-muted mb-1">PBs/ROTA</div>
                                        <input
                                            type="number"
                                            className="form-input"
                                            value={tempConfig.assistidas_por_rota}
                                            onChange={e => setTempConfig({ ...tempConfig, assistidas_por_rota: parseInt(e.target.value) })}
                                        />
                                    </div>
                                    <div style={{ flex: 1 }}>
                                        <div className="text-[10px] text-muted mb-1">RESET (HRS)</div>
                                        <input
                                            type="number"
                                            className="form-input"
                                            value={tempConfig.intervalo_ciclo_horas}
                                            onChange={e => setTempConfig({ ...tempConfig, intervalo_ciclo_horas: parseInt(e.target.value) })}
                                        />
                                    </div>
                                </div>
                            </div>
                        </div>
                        <div className="p-4 border-top flex justify-end">
                            <button className="btn btn-primary" onClick={handleSaveConfig} disabled={isSaving}>
                                {isSaving ? 'Salvando...' : 'Salvar Alterações'}
                            </button>
                        </div>
                    </div>
                )}

                <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">

                    {/* Status Card */}
                    <div className="lg:col-span-2 space-y-6">
                        <div className="card" style={{ overflow: 'hidden' }}>
                            <div style={{
                                padding: '2rem',
                                background: 'linear-gradient(135deg, var(--primary-600) 0%, var(--primary-800) 100%)',
                                color: 'white'
                            }}>
                                <div className="flex justify-between items-start mb-6">
                                    <div>
                                        <div style={{ opacity: 0.8, fontSize: '0.875rem', fontWeight: 500 }}>PROGRESSO DO CICLO ATUAL</div>
                                        <div style={{ fontSize: '2.5rem', fontWeight: 700, marginTop: '0.25rem' }}>
                                            {Math.round(progressPercent)}%
                                        </div>
                                    </div>
                                    <div style={{ textAlign: 'right' }}>
                                        <div style={{ opacity: 0.8, fontSize: '0.875rem', fontWeight: 500 }}>COBERTURA</div>
                                        <div style={{ fontSize: '1.25rem', fontWeight: 600, marginTop: '0.25rem' }}>
                                            {assistidas.length - unvisitedCount} / {assistidas.length}
                                        </div>
                                    </div>
                                </div>
                                <div style={{ height: 8, background: 'rgba(255,255,255,0.2)', borderRadius: 4, overflow: 'hidden' }}>
                                    <div style={{
                                        height: '100%',
                                        width: `${progressPercent}%`,
                                        background: 'white',
                                        transition: 'width 1s ease'
                                    }} />
                                </div>
                            </div>
                            <div className="p-6 bg-card">
                                <div className="flex flex-wrap gap-4 text-sm text-muted">
                                    <div className="flex items-center gap-2">
                                        <Clock size={16} />
                                        Operação: {config?.horario_inicio.substring(0, 5)} - {config?.horario_fim.substring(0, 5)}
                                    </div>
                                    <div className="flex items-center gap-2 text-warning-600 font-medium">
                                        <div className="w-2 h-2 rounded-full bg-warning-500" />
                                        Almoço: {config?.almoço_inicio.substring(0, 5)} - {config?.almoço_fim.substring(0, 5)}
                                    </div>
                                    <div className="flex items-center gap-2">
                                        <RotateCcw size={16} />
                                        Reset: {config?.intervalo_ciclo_horas}h
                                    </div>
                                </div>
                            </div>
                        </div>

                        <div className="card">
                            <div className="p-6">
                                <div className="flex items-center gap-3 mb-6">
                                    <Users className="text-primary-500" size={24} />
                                    <h3 className="font-bold">Pendência de Visita</h3>
                                </div>

                                <div className="space-y-3">
                                    {assistidas.filter(a => !checkinsCycle.includes(a.id)).slice(0, 5).map(a => (
                                        <div key={a.id} className="flex items-center justify-between p-3 rounded bg-tertiary">
                                            <div className="flex items-center gap-3">
                                                <div className="p-2 rounded-full bg-danger-100 text-danger-600">
                                                    <AlertCircle size={14} />
                                                </div>
                                                <span className="font-medium text-sm">{a.nome_completo}</span>
                                            </div>
                                            <span className="text-xs text-muted">Aguardando PB</span>
                                        </div>
                                    ))}
                                    {unvisitedCount > 5 && (
                                        <p className="text-center text-xs text-muted mt-2">... e mais {unvisitedCount - 5} assistidas pendentes</p>
                                    )}
                                    {unvisitedCount === 0 && (
                                        <div className="text-center py-6 text-muted">
                                            <CheckCircle2 className="text-success-500 mx-auto mb-2" size={32} />
                                            <p>Todas as assistidas foram visitadas neste ciclo!</p>
                                        </div>
                                    )}
                                </div>
                            </div>
                        </div>
                    </div>

                    {/* Action Column */}
                    <div className="space-y-6">
                        <div className={`card ${isWithinHours ? 'border-success' : 'opacity-70'}`} style={{ padding: '1.5rem', textAlign: 'center' }}>
                            <div className={`stat-icon ${isWithinHours ? 'green' : 'yellow'} mb-4`} style={{ margin: '0 auto' }}>
                                <Play size={32} />
                            </div>
                            <h3 className="font-bold mb-2">Iniciar Próxima Rota</h3>
                            <p className="text-sm text-muted mb-6">
                                {isLunchBreak
                                    ? "Pausa para almoço. A geração de rotas automáticas está suspensa."
                                    : isWithinHours
                                        ? "O sistema irá priorizar as assistidas que ainda não receberam PB hoje."
                                        : "Fora da janela de atendimento configurada para patrulhamento."}
                            </p>

                            <button
                                className={`btn btn-lg w-full ${isWithinHours ? 'btn-primary' : 'btn-secondary'}`}
                                onClick={generateRoute}
                                disabled={!isWithinHours || assistidas.length === 0}
                                style={{ justifyContent: 'center' }}
                            >
                                Gerar Rota Automática <ArrowRight size={18} />
                            </button>
                        </div>

                        <div className="card" style={{ padding: '1.5rem' }}>
                            <h4 className="font-bold text-sm mb-4">COMO FUNCIONA</h4>
                            <ul className="text-xs space-y-4 text-muted">
                                <li className="flex gap-2">
                                    <div className="text-primary-500 font-bold">01</div>
                                    O sistema monitora a cobertura total. Uma assistida só é visitada novamente quando todas as outras já receberam PB.
                                </li>
                                <li className="flex gap-2">
                                    <div className="text-primary-500 font-bold">02</div>
                                    As rotas são limitadas a {config?.assistidas_por_rota} paradas para otimizar o tempo de deslocamento da viatura.
                                </li>
                                <li className="flex gap-2">
                                    <div className="text-primary-500 font-bold">03</div>
                                    Ao clicar em gerar rota, os pontos são abertos automaticamente no Google Maps.
                                </li>
                            </ul>
                        </div>
                    </div>

                </div>
            </div>
        </div>
    );
}
