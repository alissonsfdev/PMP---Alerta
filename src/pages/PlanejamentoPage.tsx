import { useState, useEffect, useRef, useCallback } from 'react';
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
    MapPin,
    Radio,
    StopCircle,
    Navigation,
    Shield,
    Map as MapIcon,
    History,
    Trophy,
    Zap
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
    // Configurações avançadas
    raio_checkin_patrulha_m?: number;
    raio_checkin_visita_m?: number;
    tempo_permanencia_baixo_s?: number;
    tempo_permanencia_medio_s?: number;
    tempo_permanencia_alto_s?: number;
    tempo_permanencia_critico_s?: number;
    tempo_permanencia_visita_s?: number;
    max_pausas_por_periodo?: number;
    minutos_antes_fim_relatorio?: number;
    relatorio_final_obrigatorio?: boolean;
}

interface ActivePatrol {
    id: string;
    admin_id: string;
    admin_nome: string;
    cidade_id: string;
    cidade_nome?: string;
    assistidas_ids: string[];
    status: string;
    iniciada_em: string;
    checkins_feitos: number;
}

interface CycleHistory {
    id: string;
    ciclo_numero: number;
    total_assistidas: number;
    total_checkins: number;
    iniciado_em: string;
    concluido_em: string;
    duracao_minutos: number;
    operadores: { id: string; nome: string }[];
}

export default function PlanejamentoPage() {
    const { profile, selectedCityId, isMaster, isCoordenador } = useAuthStore();
    const navigate = useNavigate();

    const [config, setConfig] = useState<PatrolConfig | null>(null);
    const [assistidas, setAssistidas] = useState<any[]>([]);
    const [checkinsCycle, setCheckinsCycle] = useState<string[]>([]);
    const [isLoading, setIsLoading] = useState(true);
    const [isSaving, setIsSaving] = useState(false);
    const [activePatrols, setActivePatrols] = useState<ActivePatrol[]>([]);
    const [endingAdmins, setEndingAdmins] = useState<Set<string>>(new Set());
    const [cycleHistory, setCycleHistory] = useState<CycleHistory[]>([]);
    const [cycleStartTime, setCycleStartTime] = useState<string | null>(null);
    const prevProgressRef = useRef<number>(0);
    const cycleCheckInProgress = useRef(false);

    // Edit states
    const [editMode, setEditMode] = useState(false);
    const [tempConfig, setTempConfig] = useState<Partial<PatrolConfig>>({});

    const canEdit = isMaster() || isCoordenador();
    const targetCityId = (isMaster() || isCoordenador()) ? (selectedCityId || profile?.cidade_id) : profile?.cidade_id;
    const parseMinutesToSeconds = (rawValue: string, fallbackSeconds: number, minSeconds = 30, maxSeconds = 600): number => {
        const normalized = String(rawValue ?? '').replace(',', '.').trim();
        const minutes = Number.parseFloat(normalized);
        if (!Number.isFinite(minutes)) return fallbackSeconds;
        const seconds = Math.round(minutes * 60);
        return Math.max(minSeconds, Math.min(maxSeconds, seconds));
    };
    const formatSecondsToMinutesLabel = (seconds?: number): string => {
        const s = typeof seconds === 'number' ? seconds : Number(seconds);
        if (!Number.isFinite(s) || s <= 0) return '0';
        const rounded = Math.round((s / 60) * 10) / 10;
        if (Number.isInteger(rounded)) return String(rounded);
        return String(rounded).replace('.', ',');
    };

    // Estado de patrulha do operador logado (sincronizado com o banco)
    const [myPatrolActive, setMyPatrolActive] = useState(false);

    useEffect(() => {
        if (!profile?.id) return;

        // Buscar estado inicial
        const fetchMyPatrolStatus = async () => {
            const { data } = await supabase.from('admin_locations').select('is_patrolling').eq('admin_id', profile.id).maybeSingle();
            setMyPatrolActive(!!data?.is_patrolling);
        };
        fetchMyPatrolStatus();

        // Realtime: atualizar quando mudar
        const ch = supabase
            .channel('my_patrol_status_planejamento')
            .on('postgres_changes', {
                event: 'UPDATE',
                schema: 'public',
                table: 'admin_locations',
                filter: `admin_id=eq.${profile.id}`
            }, (payload) => {
                setMyPatrolActive(!!payload.new?.is_patrolling);
            })
            .subscribe();

        return () => { supabase.removeChannel(ch); };
    }, [profile?.id]);

    useEffect(() => {
        if (targetCityId) {
            fetchData();
            fetchActivePatrols();
        } else {
            setIsLoading(false);
        }
    }, [targetCityId]);

    // Polling real-time para patrulhas ativas
    useEffect(() => {
        if (!targetCityId) return;

        const channel = supabase
            .channel('planejamento_patrulhas_ativas')
            .on('postgres_changes', { event: '*', schema: 'public', table: 'rotas_ronda' }, () => { fetchActivePatrols(); })
            .on('postgres_changes', { event: '*', schema: 'public', table: 'checkins_ronda' }, () => { fetchActivePatrols(); fetchData(); })
            .on('postgres_changes', { event: '*', schema: 'public', table: 'admin_locations' }, () => { fetchActivePatrols(); })
            .subscribe();

        const intv = setInterval(fetchActivePatrols, 10000);

        return () => { supabase.removeChannel(channel); clearInterval(intv); };
    }, [targetCityId]);

    const fetchActivePatrols = async () => {
        try {
            type RotaRondaRow = {
                id: string;
                admin_id: string;
                cidade_id: string;
                assistidas_ids: string[] | null;
                status: string;
                iniciada_em: string;
            };
            type LiveLocationRow = {
                admin_id: string;
                nome?: string | null;
                cidade_id: string;
                is_patrolling: boolean;
                updated_at?: string | null;
            };

            // Master vê patrulhas de todas as cidades; coordenador/admin vê só da sua cidade
            let query = supabase
                .from('rotas_ronda')
                .select('id, admin_id, cidade_id, assistidas_ids, status, iniciada_em')
                .eq('status', 'ativa')
                .order('iniciada_em', { ascending: false });

            if (!isMaster()) {
                if (!targetCityId) return;
                query = query.eq('cidade_id', targetCityId);
            }

            const [{ data: routes }, { data: liveLocations }] = await Promise.all([
                query,
                (() => {
                    let locQuery = supabase
                        .from('admin_locations')
                        .select('admin_id, nome, cidade_id, is_patrolling, updated_at')
                        .eq('is_patrolling', true);
                    if (!isMaster()) {
                        if (!targetCityId) return Promise.resolve({ data: [] as LiveLocationRow[] });
                        locQuery = locQuery.eq('cidade_id', targetCityId);
                    }
                    return locQuery;
                })(),
            ]);

            const routeList = (routes || []) as RotaRondaRow[];
            const activeLocationList = ((liveLocations || []) as LiveLocationRow[]).filter((l) => !!l?.admin_id);
            const routeAdminIds = new Set(routeList.map((r) => r.admin_id));
            const mergedAdminIds = [...new Set([
                ...routeList.map((r) => r.admin_id),
                ...activeLocationList.map((l) => l.admin_id),
            ])];
            const cidadeIds = [...new Set([
                ...routeList.map((r) => r.cidade_id).filter(Boolean),
                ...activeLocationList.map((l) => l.cidade_id).filter(Boolean),
            ])];

            const [{ data: admins }, { data: cidades }] = await Promise.all([
                mergedAdminIds.length > 0
                    ? supabase.from('usuarios').select('id, nome').in('id', mergedAdminIds)
                    : Promise.resolve({ data: [] as Array<{ id: string; nome: string }> }),
                cidadeIds.length > 0
                    ? supabase.from('cidades').select('id, nome').in('id', cidadeIds)
                    : Promise.resolve({ data: [] as Array<{ id: string; nome: string }> }),
            ]);

            const adminMap = new Map((admins || []).map(a => [a.id, a.nome]));
            const cidadeMap = new Map((cidades || []).map(c => [c.id, c.nome]));

            const enriched: ActivePatrol[] = [];
            for (const r of routeList) {
                const ids = r.assistidas_ids || [];
                let checkinCount = 0;

                if (ids.length > 0) {
                    const { count } = await supabase
                        .from('checkins_ronda')
                        .select('id', { count: 'exact', head: true })
                        .eq('admin_id', r.admin_id)
                        .gte('data_hora', r.iniciada_em)
                        .in('assistida_id', ids);
                    checkinCount = count || 0;
                }

                enriched.push({
                    id: r.id,
                    admin_id: r.admin_id,
                    admin_nome: adminMap.get(r.admin_id) || 'Agente',
                    cidade_id: r.cidade_id,
                    cidade_nome: cidadeMap.get(r.cidade_id),
                    assistidas_ids: ids,
                    status: r.status,
                    iniciada_em: r.iniciada_em,
                    checkins_feitos: checkinCount,
                });
            }

            for (const loc of activeLocationList) {
                if (routeAdminIds.has(loc.admin_id)) continue;
                const fallbackStartedAt = loc.updated_at || new Date().toISOString();
                enriched.push({
                    id: `live-${loc.admin_id}`,
                    admin_id: loc.admin_id,
                    admin_nome: adminMap.get(loc.admin_id) || loc.nome || 'Agente',
                    cidade_id: loc.cidade_id,
                    cidade_nome: cidadeMap.get(loc.cidade_id),
                    assistidas_ids: [],
                    status: 'ativa',
                    iniciada_em: fallbackStartedAt,
                    checkins_feitos: 0,
                });
            }

            setActivePatrols(enriched);
        } catch (err) {
            console.error('Erro ao buscar patrulhas ativas:', err);
        }
    };

    const canEndPatrol = (patrol: ActivePatrol) => {
        // Master pode encerrar qualquer patrulha de qualquer cidade
        if (isMaster()) return true;
        // Coordenador pode encerrar patrulhas da sua cidade
        if (isCoordenador() && patrol.cidade_id === (selectedCityId || profile?.cidade_id)) return true;
        return false;
    };

    const handleEndPatrol = async (patrol: ActivePatrol) => {
        if (endingAdmins.has(patrol.admin_id)) return;

        if (!canEndPatrol(patrol)) {
            alert('Você não tem permissão para encerrar esta patrulha.');
            return;
        }

        const allDone = patrol.assistidas_ids.length > 0 && patrol.checkins_feitos >= patrol.assistidas_ids.length;
        const pendingCount = patrol.assistidas_ids.length - patrol.checkins_feitos;

        if (!allDone && pendingCount > 0) {
            if (!confirm(`Atenção: faltam ${pendingCount} de ${patrol.assistidas_ids.length} check-ins.\nDeseja forçar o encerramento mesmo assim?`)) return;
        } else {
            if (!confirm(`Encerrar patrulha de ${patrol.admin_nome}? ${patrol.checkins_feitos} PBs computados.`)) return;
        }

        try {
            setEndingAdmins(prev => new Set(prev).add(patrol.admin_id));
            const endedAt = new Date().toISOString();

            // Finalizar imediatamente qualquer rota ativa do operador (evita "patrulha fantasma" em outros clientes)
            const { error: routeErr } = await supabase
                .from('rotas_ronda')
                .update({
                    status: 'finalizada',
                    finalizada_em: endedAt
                })
                .eq('admin_id', patrol.admin_id)
                .eq('status', 'ativa');

            if (routeErr) throw routeErr;

            // Sinalizar para o agente e para todas as telas que a patrulha foi encerrada
            const { error: locErr } = await supabase
                .from('admin_locations')
                .update({
                    is_patrolling: false,
                    is_paused: false,
                    current_target_assistida_id: null,
                    patrol_state: null,
                    pending_reports: null
                })
                .eq('admin_id', patrol.admin_id);

            if (locErr) throw locErr;

            // Remover imediatamente do estado local para evitar que continue aparecendo
            setActivePatrols(prev => prev.filter(p => p.admin_id !== patrol.admin_id));

            alert(`Patrulha de ${patrol.admin_nome} encerrada com sucesso!`);
            // Re-fetch imediato como confirmação de estado
            await fetchActivePatrols();
            await fetchData();
        } catch (err: any) {
            alert('Erro ao encerrar patrulha: ' + (err.message || JSON.stringify(err)));
        } finally {
            setEndingAdmins(prev => {
                const next = new Set(prev);
                next.delete(patrol.admin_id);
                return next;
            });
        }
    };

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
            const cycleHours = configData?.intervalo_ciclo_horas || 24;
            const cycleStart = new Date(Date.now() - cycleHours * 60 * 60 * 1000).toISOString();

            const { data: cknData } = await supabase
                .from('checkins_ronda')
                .select('assistida_id, data_hora')
                .eq('cidade_id', targetCityId)
                .gte('data_hora', cycleStart)
                .order('data_hora', { ascending: false });

            const visitedIds = Array.from(new Set((cknData || []).map(c => c.assistida_id)));
            setCheckinsCycle(visitedIds);

            // Determinar quando o ciclo atual começou (primeiro checkin ou início do período)
            if (cknData && cknData.length > 0) {
                setCycleStartTime(cknData[0].data_hora);
            } else {
                setCycleStartTime(cycleStart);
            }

            // 4. Fetch cycle history
            const { data: histData } = await supabase
                .from('ciclos_patrulha')
                .select('*')
                .eq('cidade_id', targetCityId)
                .order('concluido_em', { ascending: false })
                .limit(10);
            setCycleHistory((histData || []) as CycleHistory[]);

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
                    ativo: tempConfig.ativo,
                    // Configurações avançadas
                    raio_checkin_patrulha_m: tempConfig.raio_checkin_patrulha_m,
                    raio_checkin_visita_m: tempConfig.raio_checkin_visita_m,
                    tempo_permanencia_baixo_s: tempConfig.tempo_permanencia_baixo_s,
                    tempo_permanencia_medio_s: tempConfig.tempo_permanencia_medio_s,
                    tempo_permanencia_alto_s: tempConfig.tempo_permanencia_alto_s,
                    tempo_permanencia_critico_s: tempConfig.tempo_permanencia_critico_s,
                    tempo_permanencia_visita_s: tempConfig.tempo_permanencia_visita_s,
                    max_pausas_por_periodo: tempConfig.max_pausas_por_periodo,
                    minutos_antes_fim_relatorio: tempConfig.minutos_antes_fim_relatorio,
                    relatorio_final_obrigatorio: tempConfig.relatorio_final_obrigatorio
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

    // ── Registrar ciclo concluído no histórico ──
    const registerCompletedCycle = useCallback(async () => {
        if (!targetCityId || !config || cycleCheckInProgress.current) return;
        cycleCheckInProgress.current = true;

        try {
            // Buscar quantos ciclos já existem hoje
            const todayStart = new Date();
            todayStart.setHours(0, 0, 0, 0);
            const { count: existingCount } = await supabase
                .from('ciclos_patrulha')
                .select('id', { count: 'exact', head: true })
                .eq('cidade_id', targetCityId)
                .gte('concluido_em', todayStart.toISOString());

            const cycleNum = (existingCount || 0) + 1;

            // Buscar operadores que participaram deste ciclo
            const cycleHours = config.intervalo_ciclo_horas || 24;
            const cycleStartISO = cycleStartTime || new Date(Date.now() - cycleHours * 60 * 60 * 1000).toISOString();

            const { data: routesData } = await supabase
                .from('rotas_ronda')
                .select('admin_id')
                .eq('cidade_id', targetCityId)
                .gte('iniciada_em', cycleStartISO);

            const uniqueAdminIds = [...new Set((routesData || []).map(r => r.admin_id))];

            let operadores: { id: string; nome: string }[] = [];
            if (uniqueAdminIds.length > 0) {
                const { data: admins } = await supabase
                    .from('usuarios')
                    .select('id, nome')
                    .in('id', uniqueAdminIds);
                operadores = (admins || []).map(a => ({ id: a.id, nome: a.nome }));
            }

            const startDate = new Date(cycleStartISO);
            const durationMin = Math.round((Date.now() - startDate.getTime()) / 60000);

            await supabase.from('ciclos_patrulha').insert({
                cidade_id: targetCityId,
                ciclo_numero: cycleNum,
                total_assistidas: assistidas.length,
                total_checkins: checkinsCycle.length,
                iniciado_em: cycleStartISO,
                concluido_em: new Date().toISOString(),
                duracao_minutos: durationMin,
                operadores,
            });

            console.log(`[Planejamento] ✅ Ciclo ${cycleNum} registrado no histórico (${assistidas.length} assistidas, ${durationMin}min)`);
        } catch (err) {
            console.error('Erro ao registrar ciclo:', err);
        } finally {
            cycleCheckInProgress.current = false;
        }
    }, [targetCityId, config, assistidas, checkinsCycle, cycleStartTime]);

    // ── Verificar tempo restante no expediente ──
    const getTimeRemainingMinutes = useCallback((): number => {
        if (!config?.horario_fim) return 999; // sem limite
        const now = new Date();
        const [h, m] = config.horario_fim.substring(0, 5).split(':').map(Number);
        const endTime = new Date();
        endTime.setHours(h, m, 0, 0);

        // Se tem horário de almoço e estamos antes dele, considerar pausa
        if (config.almoço_inicio && config.almoço_fim) {
            const currentTimeStr = format(now, 'HH:mm:ss');
            if (currentTimeStr < config.almoço_inicio) {
                // Antes do almoço — descontar tempo de almoço
                const [lh1, lm1] = config.almoço_inicio.substring(0, 5).split(':').map(Number);
                const [lh2, lm2] = config.almoço_fim.substring(0, 5).split(':').map(Number);
                const lunchDuration = (lh2 * 60 + lm2) - (lh1 * 60 + lm1);
                return Math.max(0, Math.round((endTime.getTime() - now.getTime()) / 60000) - lunchDuration);
            }
        }

        return Math.max(0, Math.round((endTime.getTime() - now.getTime()) / 60000));
    }, [config]);

    // ── Estimar tempo necessário para um ciclo completo ──
    const estimateCycleTimeMinutes = useCallback((): number => {
        const perAssistida = 15; // ~15 min por assistida (deslocamento + permanência)
        return assistidas.length * perAssistida;
    }, [assistidas]);

    // ── Auto-detectar ciclo 100% e iniciar novo ──
    useEffect(() => {
        if (!config?.ativo || assistidas.length === 0) return;

        const progress = assistidas.length > 0
            ? (checkinsCycle.length / assistidas.length) * 100
            : 0;

        // Detectar transição para 100%
        if (progress >= 100 && prevProgressRef.current < 100) {
            console.log('[Planejamento] 🎉 Ciclo atingiu 100%! Registrando e verificando auto-reinício...');

            // Registrar ciclo concluído
            registerCompletedCycle();

            // Verificar se ainda está no horário e se dá tempo de outro ciclo
            const currentTimeStr = format(new Date(), 'HH:mm:ss');
            const hasLunch = !!(config.almoço_inicio && config.almoço_fim);
            const isLunch = hasLunch && currentTimeStr >= config.almoço_inicio && currentTimeStr <= config.almoço_fim;
            const isInHours = (!config.horario_inicio || !config.horario_fim ||
                (currentTimeStr >= config.horario_inicio && currentTimeStr <= config.horario_fim)) && !isLunch;

            if (isInHours) {
                const timeRemaining = getTimeRemainingMinutes();
                const estimatedTime = estimateCycleTimeMinutes();
                const minTimeForNewCycle = Math.min(estimatedTime, 30); // No mínimo 30min ou o tempo estimado

                if (timeRemaining >= minTimeForNewCycle) {
                    console.log(`[Planejamento] ⏰ Restam ${timeRemaining}min, novo ciclo estimado em ${estimatedTime}min. Reiniciando!`);
                    // Refresh data que vai resetar o progress na próxima renderização
                    setTimeout(() => fetchData(), 2000);
                } else {
                    console.log(`[Planejamento] ⏰ Restam apenas ${timeRemaining}min. Não há tempo para novo ciclo (${estimatedTime}min).`);
                }
            }
        }

        prevProgressRef.current = progress;
    }, [checkinsCycle, assistidas, config]);

    // Navegar para o mapa para iniciar patrulha
    // A lógica de seleção uma-por-uma é feita pelo patrolService
    const generateRoute = () => {
        if (!assistidas.length) return;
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
        config.almoço_inicio && config.almoço_fim &&
        currentTime >= config.almoço_inicio &&
        currentTime <= config.almoço_fim;

    const isWithinHours = config && (
        !config.horario_inicio || !config.horario_fim || (
            currentTime >= config.horario_inicio &&
            currentTime <= config.horario_fim
        )
    ) && !isLunchBreak;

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

                {/* Patrulhas Ativas em Tempo Real */}
                {activePatrols.length > 0 && (
                    <div className="card mb-6" style={{ border: '2px solid var(--primary-500)', overflow: 'hidden' }}>
                        <div style={{
                            padding: '1rem 1.5rem',
                            background: 'linear-gradient(135deg, var(--primary-600) 0%, var(--primary-800) 100%)',
                            color: 'white',
                            display: 'flex', alignItems: 'center', gap: '0.75rem'
                        }}>
                            <Radio size={20} className="pulse" />
                            <h3 style={{ fontWeight: 700, fontSize: '1rem' }}>Patrulhas em Andamento ({activePatrols.length})</h3>
                        </div>
                        <div className="p-4 space-y-3">
                            {activePatrols.map(p => {
                                const hasTargets = p.assistidas_ids.length > 0;
                                const allDone = hasTargets && p.checkins_feitos >= p.assistidas_ids.length;
                                const progressPct = hasTargets
                                    ? Math.round((p.checkins_feitos / p.assistidas_ids.length) * 100)
                                    : 0;
                                const elapsed = p.iniciada_em
                                    ? Math.round((Date.now() - new Date(p.iniciada_em).getTime()) / 60000)
                                    : 0;
                                const canEnd = canEndPatrol(p);

                                return (
                                    <div key={p.id} style={{
                                        padding: '1rem',
                                        borderRadius: '12px',
                                        background: 'var(--bg-tertiary)',
                                        border: allDone ? '2px solid var(--success-500)' : '1px solid var(--border-color)',
                                    }}>
                                        <div className="flex items-center justify-between mb-2">
                                            <div className="flex items-center gap-2">
                                                <Shield size={16} style={{ color: 'var(--primary-500)' }} />
                                                <span className="font-bold">{p.admin_nome}</span>
                                                {isMaster() && p.cidade_nome && (
                                                    <span className="badge badge-secondary" style={{ fontSize: '0.65rem' }}>{p.cidade_nome}</span>
                                                )}
                                                <span className="text-xs text-muted">há {elapsed}min</span>
                                            </div>
                                            <span className={`badge ${allDone ? 'badge-success' : 'badge-primary'}`}>
                                                {p.checkins_feitos} / {p.assistidas_ids.length} PBs
                                            </span>
                                        </div>

                                        {/* Barra de progresso */}
                                        {hasTargets && (
                                            <div style={{ height: 6, background: 'var(--bg-secondary)', borderRadius: 3, overflow: 'hidden', marginBottom: '0.75rem' }}>
                                                <div style={{
                                                    height: '100%',
                                                    width: `${progressPct}%`,
                                                    background: allDone ? 'var(--success-500)' : 'var(--primary-500)',
                                                    transition: 'width 0.5s ease',
                                                    borderRadius: 3,
                                                }} />
                                            </div>
                                        )}

                                        <div className="flex items-center justify-between">
                                            {allDone ? (
                                                <span style={{ color: 'var(--success-500)', fontWeight: 600, fontSize: '0.8rem' }}>
                                                    ✅ Todos os PBs computados
                                                </span>
                                            ) : !hasTargets ? (
                                                <span style={{ color: 'var(--text-muted)', fontSize: '0.8rem' }}>
                                                    ⚠️ Nenhuma assistida na rota
                                                </span>
                                            ) : (
                                                <span style={{ color: 'var(--text-muted)', fontSize: '0.8rem' }}>
                                                ⏱️ Permanência mínima: {formatSecondsToMinutesLabel(config?.tempo_permanencia_baixo_s)} min (raio {config?.raio_checkin_patrulha_m ?? 30}m)
                                                </span>
                                            )}

                                            {canEnd && (
                                                <div className="flex gap-2">
                                                    <button
                                                        className="btn btn-sm btn-ghost"
                                                        onClick={() => navigate('/mapa')}
                                                        style={{ fontSize: '0.75rem' }}
                                                    >
                                                        <Navigation size={12} /> Ver Mapa
                                                    </button>
                                                    <button
                                                        className={`btn btn-sm ${allDone ? 'btn-success' : 'btn-danger'}`}
                                                        onClick={() => handleEndPatrol(p)}
                                                        disabled={endingAdmins.has(p.admin_id)}
                                                        style={{ fontSize: '0.75rem' }}
                                                        title={allDone ? 'Encerrar patrulha e liberar relatórios' : 'Forçar encerramento da patrulha'}
                                                    >
                                                        <StopCircle size={12} /> {endingAdmins.has(p.admin_id) ? 'Encerrando...' : 'Encerrar'}
                                                    </button>
                                                </div>
                                            )}
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    </div>
                )}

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

                        {/* Configurações Avançadas */}
                        <div className="p-4 border-top" style={{ background: 'var(--bg-secondary)' }}>
                            <h4 className="font-bold text-sm mb-4 flex items-center gap-2">
                                <Settings size={16} /> Configurações Avançadas
                            </h4>

                            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                                {/* Raios de Check-in */}
                                <div>
                                    <h5 className="text-xs uppercase font-bold text-muted mb-3">📍 Raios de Check-in</h5>
                                    <div className="space-y-3">
                                        <div className="form-group mb-0">
                                            <label className="form-label text-xs">Raio Patrulha (metros)</label>
                                            <input
                                                type="number"
                                                className="form-input"
                                                min="10"
                                                max="100"
                                                value={tempConfig.raio_checkin_patrulha_m ?? 30}
                                                onChange={e => setTempConfig({ ...tempConfig, raio_checkin_patrulha_m: parseInt(e.target.value) })}
                                            />
                                            <div className="text-xs text-muted mt-1">Padrão: 30m (10-100m)</div>
                                        </div>
                                        <div className="form-group mb-0">
                                            <label className="form-label text-xs">Raio Visitas (metros)</label>
                                            <input
                                                type="number"
                                                className="form-input"
                                                min="10"
                                                max="100"
                                                value={tempConfig.raio_checkin_visita_m ?? 30}
                                                onChange={e => setTempConfig({ ...tempConfig, raio_checkin_visita_m: parseInt(e.target.value) })}
                                            />
                                            <div className="text-xs text-muted mt-1">Padrão: 30m (10-100m)</div>
                                        </div>
                                    </div>
                                </div>

                                {/* Tempos de Permanência */}
                                <div>
                                    <h5 className="text-xs uppercase font-bold text-muted mb-3">⏱️ Tempo de Permanência</h5>
                                    <div className="space-y-3">
                                        <div className="grid grid-cols-2 gap-2">
                                            <div className="form-group mb-0">
                                                <label className="form-label text-xs">Risco Baixo (min)</label>
                                                <input
                                                    type="number"
                                                    className="form-input"
                                                    min="0.5"
                                                    max="10"
                                                    step="0.5"
                                                    value={(tempConfig.tempo_permanencia_baixo_s ?? 60) / 60}
                                                    onChange={e => setTempConfig({ ...tempConfig, tempo_permanencia_baixo_s: parseMinutesToSeconds(e.target.value, tempConfig.tempo_permanencia_baixo_s ?? 60) })}
                                                />
                                            </div>
                                            <div className="form-group mb-0">
                                                <label className="form-label text-xs">Risco Médio (min)</label>
                                                <input
                                                    type="number"
                                                    className="form-input"
                                                    min="0.5"
                                                    max="10"
                                                    step="0.5"
                                                    value={(tempConfig.tempo_permanencia_medio_s ?? 90) / 60}
                                                    onChange={e => setTempConfig({ ...tempConfig, tempo_permanencia_medio_s: parseMinutesToSeconds(e.target.value, tempConfig.tempo_permanencia_medio_s ?? 90) })}
                                                />
                                            </div>
                                        </div>
                                        <div className="grid grid-cols-2 gap-2">
                                            <div className="form-group mb-0">
                                                <label className="form-label text-xs">Risco Alto (min)</label>
                                                <input
                                                    type="number"
                                                    className="form-input"
                                                    min="0.5"
                                                    max="10"
                                                    step="0.5"
                                                    value={(tempConfig.tempo_permanencia_alto_s ?? 120) / 60}
                                                    onChange={e => setTempConfig({ ...tempConfig, tempo_permanencia_alto_s: parseMinutesToSeconds(e.target.value, tempConfig.tempo_permanencia_alto_s ?? 120) })}
                                                />
                                            </div>
                                            <div className="form-group mb-0">
                                                <label className="form-label text-xs">Risco Crítico (min)</label>
                                                <input
                                                    type="number"
                                                    className="form-input"
                                                    min="0.5"
                                                    max="10"
                                                    step="0.5"
                                                    value={(tempConfig.tempo_permanencia_critico_s ?? 120) / 60}
                                                    onChange={e => setTempConfig({ ...tempConfig, tempo_permanencia_critico_s: parseMinutesToSeconds(e.target.value, tempConfig.tempo_permanencia_critico_s ?? 120) })}
                                                />
                                            </div>
                                        </div>
                                        <div className="form-group mb-0">
                                            <label className="form-label text-xs">Visitas Agendadas (min)</label>
                                            <input
                                                type="number"
                                                className="form-input"
                                                min="1"
                                                max="30"
                                                value={(tempConfig.tempo_permanencia_visita_s ?? 300) / 60}
                                                onChange={e => setTempConfig({ ...tempConfig, tempo_permanencia_visita_s: parseMinutesToSeconds(e.target.value, tempConfig.tempo_permanencia_visita_s ?? 300, 60, 1800) })}
                                            />
                                            <div className="text-xs text-muted mt-1">Padrão: 5min (1-30min)</div>
                                        </div>
                                    </div>
                                </div>

                                {/* Controle de Pausas */}
                                <div>
                                    <h5 className="text-xs uppercase font-bold text-muted mb-3">⏸️ Controle de Pausas</h5>
                                    <div className="form-group mb-0">
                                        <label className="form-label text-xs">Máx. Pausas/Período (Operadores)</label>
                                        <input
                                            type="number"
                                            className="form-input"
                                            min="0"
                                            max="5"
                                            value={tempConfig.max_pausas_por_periodo ?? 1}
                                            onChange={e => setTempConfig({ ...tempConfig, max_pausas_por_periodo: parseInt(e.target.value) })}
                                        />
                                        <div className="text-xs text-muted mt-1">
                                            Master/Coordenador: ilimitado. Padrão: 1 (0-5)
                                        </div>
                                    </div>
                                </div>

                                {/* Relatório Final */}
                                <div>
                                    <h5 className="text-xs uppercase font-bold text-muted mb-3">📝 Relatório Final</h5>
                                    <div className="space-y-3">
                                        <div className="form-group mb-0">
                                            <label className="form-label text-xs">Minutos antes do fim</label>
                                            <input
                                                type="number"
                                                className="form-input"
                                                min="5"
                                                max="30"
                                                value={tempConfig.minutos_antes_fim_relatorio ?? 10}
                                                onChange={e => setTempConfig({ ...tempConfig, minutos_antes_fim_relatorio: parseInt(e.target.value) })}
                                            />
                                            <div className="text-xs text-muted mt-1">Padrão: 10min (5-30min)</div>
                                        </div>
                                        <div className="form-group mb-0">
                                            <label className="flex items-center gap-2 cursor-pointer">
                                                <input
                                                    type="checkbox"
                                                    className="form-checkbox"
                                                    checked={tempConfig.relatorio_final_obrigatorio ?? false}
                                                    onChange={e => setTempConfig({ ...tempConfig, relatorio_final_obrigatorio: e.target.checked })}
                                                />
                                                <span className="text-xs">Relatório final obrigatório</span>
                                            </label>
                                            <div className="text-xs text-muted mt-1">
                                                Se marcado, operador não pode encerrar sem preencher relatório
                                            </div>
                                        </div>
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
                                        <div className="text-center py-6">
                                            <Trophy className="text-success-500 mx-auto mb-2" size={32} />
                                            <p style={{ color: 'var(--success-500)', fontWeight: 600 }}>
                                                🎉 Ciclo concluído! Todas visitadas!
                                            </p>
                                            {isWithinHours && getTimeRemainingMinutes() >= 30 && (
                                                <p className="text-xs text-muted mt-2">
                                                    <Zap size={12} style={{ display: 'inline', marginRight: 4 }} />
                                                    Novo ciclo será iniciado automaticamente
                                                </p>
                                            )}
                                        </div>
                                    )}
                                </div>
                            </div>
                        </div>
                    </div>

                    {/* Action Column */}
                    <div className="space-y-6">
                        <div className={`card ${myPatrolActive ? 'border-primary' : isWithinHours ? 'border-success' : 'opacity-70'}`} style={{ padding: '1.5rem', textAlign: 'center' }}>
                            <div className={`stat-icon ${myPatrolActive ? 'blue' : isWithinHours ? 'green' : 'yellow'} mb-4`} style={{ margin: '0 auto' }}>
                                {myPatrolActive ? <Radio size={32} className="pulse" /> : <Play size={32} />}
                            </div>
                            <h3 className="font-bold mb-2">
                                {myPatrolActive ? '🛡️ Patrulha em Andamento' : 'Iniciar Próxima Rota'}
                            </h3>
                            <p className="text-sm text-muted mb-6">
                                {myPatrolActive
                                    ? "Você está em patrulha ativa. Acesse o mapa para acompanhar a rota e check-ins."
                                    : isLunchBreak
                                        ? "Pausa para almoço. A geração de rotas automáticas está suspensa."
                                        : isWithinHours
                                            ? "O sistema irá priorizar as assistidas que ainda não receberam PB hoje."
                                            : "Fora da janela de atendimento configurada para patrulhamento."}
                            </p>

                            {myPatrolActive ? (
                                <button
                                    className="btn btn-lg w-full btn-primary"
                                    onClick={() => navigate('/mapa')}
                                    style={{ justifyContent: 'center', gap: '0.5rem' }}
                                >
                                    <MapIcon size={18} /> Ver Mapa da Patrulha
                                </button>
                            ) : (
                                <button
                                    className={`btn btn-lg w-full ${isWithinHours ? 'btn-primary' : 'btn-secondary'}`}
                                    onClick={generateRoute}
                                    disabled={!isWithinHours || assistidas.length === 0}
                                    style={{ justifyContent: 'center' }}
                                >
                                    Gerar Rota Automática <ArrowRight size={18} />
                                </button>
                            )}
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

                {/* Histórico de Ciclos Concluídos */}
                {cycleHistory.length > 0 && (
                    <div className="card mt-6">
                        <div className="card-header">
                            <div className="flex items-center gap-2">
                                <History size={20} className="text-primary-500" />
                                <h3 className="card-title">Ciclos Concluídos</h3>
                            </div>
                        </div>
                        <div className="table-container">
                            <table className="table">
                                <thead>
                                    <tr>
                                        <th style={{ padding: '0.75rem', fontSize: '0.75rem', textTransform: 'uppercase', color: 'var(--text-muted)' }}>Ciclo</th>
                                        <th style={{ padding: '0.75rem', fontSize: '0.75rem', textTransform: 'uppercase', color: 'var(--text-muted)' }}>Cobertura</th>
                                        <th style={{ padding: '0.75rem', fontSize: '0.75rem', textTransform: 'uppercase', color: 'var(--text-muted)' }}>Duração</th>
                                        <th style={{ padding: '0.75rem', fontSize: '0.75rem', textTransform: 'uppercase', color: 'var(--text-muted)' }}>Concluído em</th>
                                        <th style={{ padding: '0.75rem', fontSize: '0.75rem', textTransform: 'uppercase', color: 'var(--text-muted)' }}>Operadores</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {cycleHistory.map(c => (
                                        <tr key={c.id} style={{ borderTop: '1px solid var(--border-color)' }}>
                                            <td style={{ padding: '0.75rem' }}>
                                                <span className="badge badge-primary" style={{ fontWeight: 700 }}>
                                                    #{c.ciclo_numero}
                                                </span>
                                            </td>
                                            <td style={{ padding: '0.75rem' }}>
                                                <span style={{ fontWeight: 600 }}>
                                                    {c.total_checkins}/{c.total_assistidas}
                                                </span>
                                                <span className="text-xs text-muted ml-1">
                                                    ({Math.round((c.total_checkins / Math.max(c.total_assistidas, 1)) * 100)}%)
                                                </span>
                                            </td>
                                            <td style={{ padding: '0.75rem' }}>
                                                <div className="flex items-center gap-1 text-sm">
                                                    <Clock size={12} className="text-muted" />
                                                    {c.duracao_minutos >= 60
                                                        ? `${Math.floor(c.duracao_minutos / 60)}h ${c.duracao_minutos % 60}min`
                                                        : `${c.duracao_minutos}min`
                                                    }
                                                </div>
                                            </td>
                                            <td style={{ padding: '0.75rem', fontSize: '0.85rem' }}>
                                                {format(new Date(c.concluido_em), "dd/MM HH:mm", { locale: ptBR })}
                                            </td>
                                            <td style={{ padding: '0.75rem' }}>
                                                <div className="flex flex-wrap gap-1">
                                                    {(c.operadores || []).map((op, i) => (
                                                        <span key={i} className="badge badge-secondary" style={{ fontSize: '0.65rem' }}>
                                                            {op.nome}
                                                        </span>
                                                    ))}
                                                </div>
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    </div>
                )}
            </div>
        </div>
    );
}
