import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import {
    Users,
    AlertTriangle,
    Navigation,
    ClipboardCheck,
    Shield,
    Clock,
    MapPin,
    Activity,
    Calendar,
    Edit
} from 'lucide-react';
import { format } from 'date-fns';
import { supabase } from '../lib/supabase';
import useAuthStore from '../store/authStore';
import type { DashboardStats } from '../types';
import AssistidaFormModal from '../components/AssistidaFormModal';

export default function DashboardPage() {
    const navigate = useNavigate();
    const { profile, selectedCityId } = useAuthStore();
    const isMaster = profile?.tipo === 'master';
    const [cidadeNome, setCidadeNome] = useState<string>('');
    const [stats, setStats] = useState<DashboardStats>({
        totalAssistidas: 0,
        assistidasAtivas: 0,
        medidasVencendo: 0,
        sosAtivos: 0,
        rondasHoje: 0,
        checkinsHoje: 0,
        assistidasPendentes: 0,
        tempoMedioRonda: 0,
    });
    const [recentSOS, setRecentSOS] = useState<any[]>([]);
    const [pendingAssistidas, setPendingAssistidas] = useState<any[]>([]);
    const [expiringMeasures, setExpiringMeasures] = useState<any[]>([]);
    const [visitsToday, setVisitsToday] = useState<any[]>([]);
    const [totalCidades, setTotalCidades] = useState(0);
    const [showEditModal, setShowEditModal] = useState(false);
    const [editingAssistidaId, setEditingAssistidaId] = useState<string | null>(null);

    const targetCityId = isMaster ? (selectedCityId || profile?.cidade_id) : profile?.cidade_id;

    useEffect(() => {
        if (selectedCityId && isMaster) {
            supabase.from('cidades').select('nome').eq('id', selectedCityId).single().then(({ data }) => {
                if (data) setCidadeNome(data.nome);
            });
        }
    }, [selectedCityId, isMaster]);

    useEffect(() => {
        if (profile) fetchDashboardData();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [selectedCityId, profile?.cidade_id, profile?.id]);

    const fetchDashboardData = async () => {
        console.log('[Dashboard] Fetching data... targetCityId:', targetCityId);
        const now = new Date();
        const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).toISOString();
        const in7Days = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
        const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString();

        // Helper to add city filter
        const withCity = (query: any) => targetCityId ? query.eq('cidade_id', targetCityId) : query;

        // Run all queries in parallel with individual error handling
        const [
            assistidasResult,
            sosResult,
            checkinsRecentResult,
            checkinsTodayResult,
            rondasResult,
            cidadesResult,
        ] = await Promise.allSettled([
            // 1. Assistidas
            withCity(supabase.from('assistidas').select('id, ativa, medida_fim, medida_indeterminada, nome_completo, updated_at', { count: 'exact' })),
            // 2. SOS Ativos
            withCity(supabase.from('alertas_sos').select('id, status, created_at, assistida:assistida_id(nome_completo, telefone)').in('status', ['ativo', 'confirmado', 'em_deslocamento', 'no_local'])),
            // 3. Checkins últimos 7 dias
            withCity(supabase.from('checkins_ronda').select('id, assistida_id').gte('created_at', sevenDaysAgo)),
            // 4. Checkins hoje
            withCity(supabase.from('checkins_ronda').select('id', { count: 'exact', head: true }).gte('created_at', todayStart)),
            // 5. Rondas hoje
            withCity(supabase.from('rotas_ronda').select('id', { count: 'exact', head: true }).gte('created_at', todayStart)),
            // 6. Total cidades
            isMaster ? supabase.from('cidades').select('id', { count: 'exact' }) : Promise.resolve({ data: null, count: 0 }),
            // 7. Visitas de hoje
            withCity(supabase.from('visitas_agendadas').select('*, assistida:assistida_id(nome_completo), admin:admin_id(nome)').eq('data_programada', todayStart.split('T')[0]))
        ]);

        // Extract data safely
        const assistidasData = assistidasResult.status === 'fulfilled' ? (assistidasResult.value?.data || []) : [];
        const assistidasCount = assistidasResult.status === 'fulfilled' ? (assistidasResult.value?.count || 0) : 0;
        const sosData = sosResult.status === 'fulfilled' ? (sosResult.value?.data || []) : [];
        const recentCheckinsData = checkinsRecentResult.status === 'fulfilled' ? (checkinsRecentResult.value?.data || []) : [];
        const checkinsHojeCount = checkinsTodayResult.status === 'fulfilled' ? (checkinsTodayResult.value?.count || 0) : 0;
        const rondasHojeCount = rondasResult.status === 'fulfilled' ? (rondasResult.value?.count || 0) : 0;
        const cidadesCount = cidadesResult.status === 'fulfilled' ? (cidadesResult.value?.count || 0) : 0;
        const visitsTodayData = (arguments[0] as any)[6]?.status === 'fulfilled' ? (arguments[0] as any)[6].value?.data || [] : [];

        // Log errors for debugging
        [assistidasResult, sosResult, checkinsRecentResult, checkinsTodayResult, rondasResult].forEach((r, i) => {
            if (r.status === 'rejected') console.error(`[Dashboard] Query ${i} failed:`, r.reason);
            if (r.status === 'fulfilled' && r.value?.error) console.error(`[Dashboard] Query ${i} error:`, r.value.error);
        });

        // Process assistidas
        const assistidasAtivas = assistidasData.filter((a: any) => a.ativa).length;

        const expiring = assistidasData.filter((a: any) => {
            if (!a.medida_fim || a.medida_indeterminada) return false;
            const fim = new Date(a.medida_fim);
            // Expired OR expires in 7 days
            return fim <= in7Days;
        }).sort((a: any, b: any) => new Date(a.medida_fim).getTime() - new Date(b.medida_fim).getTime());

        const medidasVencendo = expiring.filter((a: any) => new Date(a.medida_fim) > now).length;
        setExpiringMeasures(expiring.slice(0, 5));

        console.log('[Dashboard] Ativas:', assistidasAtivas, 'de', assistidasCount, 'total');

        // Pending visits (not visited in 7 days)
        const visitedIds = new Set(recentCheckinsData.map((c: any) => c.assistida_id));
        const pending = assistidasData.filter((a: any) => a.ativa && !visitedIds.has(a.id)).slice(0, 5);
        setPendingAssistidas(pending.map((a: any) => ({ id: a.id, nome_completo: a.nome_completo, updated_at: a.updated_at })));

        // SOS
        const sosAtivos = sosData.length;
        setRecentSOS(sosData.slice(0, 3));
        setVisitsToday(visitsTodayData);

        // Cidades
        if (isMaster) setTotalCidades(cidadesCount);

        setStats({
            totalAssistidas: assistidasCount,
            assistidasAtivas,
            medidasVencendo,
            sosAtivos,
            rondasHoje: rondasHojeCount,
            checkinsHoje: checkinsHojeCount,
            assistidasPendentes: pending.length,
            tempoMedioRonda: 0,
        });
    };

    const tempoDecorrido = (created: string) => {
        const diff = Date.now() - new Date(created).getTime();
        const min = Math.floor(diff / 60000);
        if (min < 60) return `${min}min`;
        return `${Math.floor(min / 60)}h ${min % 60}min`;
    };

    const statCards = [
        {
            label: 'Assistidas Ativas',
            value: stats.assistidasAtivas,
            icon: Users,
            color: 'blue',
            change: `${stats.totalAssistidas} cadastradas`,
            positive: true,
        },
        {
            label: 'SOS Ativos',
            value: stats.sosAtivos,
            icon: AlertTriangle,
            color: stats.sosAtivos > 0 ? 'red' : 'green',
            change: stats.sosAtivos > 0 ? 'Atenção imediata' : 'Nenhum ativo',
            positive: stats.sosAtivos === 0,
        },
        {
            label: 'Medidas Vencendo',
            value: stats.medidasVencendo,
            icon: Clock,
            color: 'yellow',
            change: 'Próximos 7 dias',
            positive: stats.medidasVencendo === 0,
        },
        {
            label: 'Check-ins Hoje',
            value: stats.checkinsHoje,
            icon: ClipboardCheck,
            color: 'blue',
            change: `${stats.rondasHoje} rotas hoje`,
            positive: true,
        },
    ];

    const masterCards = [
        {
            label: 'Total de Cidades',
            value: totalCidades,
            icon: MapPin,
            color: 'info',
        },
        {
            label: 'Taxa Cumprimento',
            value: stats.totalAssistidas > 0
                ? `${Math.round(((stats.totalAssistidas - stats.assistidasPendentes) / stats.totalAssistidas) * 100)}%`
                : '0%',
            icon: Activity,
            color: 'green',
        },
        {
            label: 'Pendentes Visita',
            value: stats.assistidasPendentes,
            icon: Navigation,
            color: stats.assistidasPendentes > 0 ? 'yellow' : 'green',
        },
        {
            label: 'Total Assistidas',
            value: stats.totalAssistidas,
            icon: Shield,
            color: 'blue',
        },
    ];

    const now = new Date();
    const greeting =
        now.getHours() < 12 ? 'Bom dia' : now.getHours() < 18 ? 'Boa tarde' : 'Boa noite';

    return (
        <>
            <div className="header">
                <h1 className="header-title">Dashboard</h1>
                <div className="header-actions">
                    <span className="text-sm text-muted flex items-center gap-2">
                        <Calendar size={14} />
                        {now.toLocaleDateString('pt-BR', {
                            weekday: 'long',
                            day: '2-digit',
                            month: 'long',
                        })}
                    </span>
                </div>
            </div>

            <div className="page-content">
                <div className="page-header">
                    <h2 className="page-title">
                        {greeting}, {profile?.nome?.split(' ')[0] || 'Usuário'} 👋
                    </h2>
                    <p className="page-description">
                        {isMaster
                            ? (selectedCityId ? `Resumo operacional — ${cidadeNome}` : 'Visão geral de todas as cidades monitoradas.')
                            : `Resumo operacional — ${profile?.cidade_nome || 'Sua cidade'}`}
                    </p>
                </div>

                {/* Stats Grid */}
                <div className="stats-grid">
                    {statCards.map((card) => (
                        <div className="stat-card" key={card.label}>
                            <div className={`stat-icon ${card.color}`}>
                                <card.icon size={22} />
                            </div>
                            <div className="stat-info">
                                <div className="stat-label">{card.label}</div>
                                <div className="stat-value">{card.value}</div>
                                {card.change && (
                                    <div className={`stat-change ${card.positive ? 'positive' : 'negative'}`}>
                                        {card.change}
                                    </div>
                                )}
                            </div>
                        </div>
                    ))}
                </div>

                {/* Master extra stats */}
                {isMaster && (
                    <>
                        <h3 style={{ margin: '1.5rem 0 1rem', fontWeight: 700, fontSize: 'var(--font-size-lg)' }}>
                            Visão Estratégica
                        </h3>
                        <div className="stats-grid">
                            {masterCards.map((card) => (
                                <div className="stat-card" key={card.label}>
                                    <div className={`stat-icon ${card.color}`}>
                                        <card.icon size={22} />
                                    </div>
                                    <div className="stat-info">
                                        <div className="stat-label">{card.label}</div>
                                        <div className="stat-value">{card.value}</div>
                                    </div>
                                </div>
                            ))}
                        </div>
                    </>
                )}

                {/* Recent Activity */}
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: '1rem', marginTop: '1.5rem' }}>
                    <div className="card">
                        <div className="card-header">
                            <h3 className="card-title">Validade de Medidas</h3>
                            <span className="badge badge-warning">Atenção</span>
                        </div>
                        {expiringMeasures.length === 0 ? (
                            <div className="empty-state" style={{ padding: '1.5rem 0' }}>
                                <Shield size={32} style={{ color: 'var(--success-500)', marginBottom: '0.5rem' }} />
                                <div className="empty-state-title" style={{ fontSize: 'var(--font-size-sm)' }}>
                                    Tudo em dia
                                </div>
                                <div className="empty-state-text">Nenhuma medida protetiva vencida ou próxima do vencimento.</div>
                            </div>
                        ) : (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                                {expiringMeasures.map((a) => {
                                    const isExpired = new Date(a.medida_fim) < now;
                                    return (
                                        <div
                                            key={a.id}
                                            style={{
                                                display: 'flex',
                                                alignItems: 'center',
                                                gap: '0.75rem',
                                                padding: '0.75rem',
                                                background: isExpired ? 'rgba(250, 82, 82, 0.08)' : 'rgba(253, 126, 20, 0.08)',
                                                borderRadius: 'var(--radius-md)',
                                                cursor: 'pointer',
                                            }}
                                            onClick={() => navigate('/assistidas')}
                                        >
                                            <div style={{
                                                width: 8, height: 8, borderRadius: '50%',
                                                background: isExpired ? '#fa5252' : '#fd7e14'
                                            }} />
                                            <div style={{ flex: 1 }}>
                                                <div style={{ fontWeight: 600, fontSize: 'var(--font-size-sm)' }}>
                                                    {a.nome_completo}
                                                </div>
                                                <div className="text-xs text-muted">
                                                    {isExpired ? 'Vencida em: ' : 'Vence em: '}
                                                    {format(new Date(a.medida_fim), 'dd/MM/yyyy')}
                                                </div>
                                            </div>
                                            <div className="flex items-center gap-2">
                                                <button
                                                    className="btn btn-ghost btn-icon btn-sm"
                                                    title="Editar"
                                                    onClick={(e) => {
                                                        e.stopPropagation();
                                                        setEditingAssistidaId(a.id);
                                                        setShowEditModal(true);
                                                    }}
                                                >
                                                    <Edit size={14} />
                                                </button>
                                                <span className={`badge ${isExpired ? 'badge-danger' : 'badge-warning'}`} style={{ fontSize: '10px' }}>
                                                    {isExpired ? 'VENCIDA' : 'EM BREVE'}
                                                </span>
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>
                        )}
                    </div>

                    <div className="card">
                        <div className="card-header">
                            <h3 className="card-title">Pendentes de Visita (7d)</h3>
                            <span className="badge badge-warning">{stats.assistidasPendentes}</span>
                        </div>
                        {pendingAssistidas.length === 0 ? (
                            <div className="empty-state" style={{ padding: '1.5rem 0' }}>
                                <ClipboardCheck size={32} style={{ color: 'var(--success-500)', marginBottom: '0.5rem' }} />
                                <div className="empty-state-title" style={{ fontSize: 'var(--font-size-sm)' }}>
                                    Todas visitadas
                                </div>
                                <div className="empty-state-text">Todas as assistidas ativas foram visitadas nos últimos 7 dias.</div>
                            </div>
                        ) : (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                                {pendingAssistidas.map((a, i) => (
                                    <div
                                        key={a.id}
                                        style={{
                                            display: 'flex',
                                            alignItems: 'center',
                                            gap: '0.75rem',
                                            padding: '0.5rem 0',
                                            borderBottom: i < pendingAssistidas.length - 1 ? '1px solid var(--border-color)' : 'none',
                                            cursor: 'pointer',
                                        }}
                                        onClick={() => navigate('/assistidas')}
                                    >
                                        <div
                                            style={{
                                                width: 32,
                                                height: 32,
                                                borderRadius: 'var(--radius-full)',
                                                background: 'var(--primary-50)',
                                                color: 'var(--primary-500)',
                                                display: 'flex',
                                                alignItems: 'center',
                                                justifyContent: 'center',
                                                fontSize: 'var(--font-size-xs)',
                                                fontWeight: 700,
                                                flexShrink: 0,
                                            }}
                                        >
                                            {a.nome_completo?.split(' ').map((n: string) => n[0]).join('').slice(0, 2).toUpperCase() || '?'}
                                        </div>
                                        <div style={{ flex: 1, minWidth: 0 }}>
                                            <div
                                                className="truncate"
                                                style={{ fontWeight: 500, fontSize: 'var(--font-size-sm)' }}
                                            >
                                                {a.nome_completo}
                                            </div>
                                            <div className="text-xs text-muted">
                                                Sem visita nos últimos 7 dias
                                            </div>
                                        </div>
                                    </div>
                                ))}
                            </div>
                        )}
                    </div>

                    <div className="card">
                        <div className="card-header">
                            <h3 className="card-title">Visitas de Hoje</h3>
                            <span className="badge badge-primary">{visitsToday.length}</span>
                        </div>
                        {visitsToday.length === 0 ? (
                            <div className="empty-state" style={{ padding: '1.5rem 0' }}>
                                <Navigation size={32} style={{ color: 'var(--text-muted)', marginBottom: '0.5rem' }} />
                                <div className="empty-state-title" style={{ fontSize: 'var(--font-size-sm)' }}>
                                    Nenhuma visita
                                </div>
                                <div className="empty-state-text">Nenhuma visita agendada para hoje.</div>
                            </div>
                        ) : (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                                {visitsToday.map((v) => (
                                    <div
                                        key={v.id}
                                        style={{
                                            display: 'flex',
                                            alignItems: 'center',
                                            gap: '0.75rem',
                                            padding: '0.75rem',
                                            background: 'var(--bg-tertiary)',
                                            borderRadius: 'var(--radius-md)',
                                        }}
                                    >
                                        <div style={{ flex: 1, minWidth: 0 }}>
                                            <div style={{ fontWeight: 600, fontSize: 'var(--font-size-sm)' }} className="truncate">
                                                {v.assistida?.nome_completo}
                                            </div>
                                            <div className="text-xs text-muted truncate">
                                                Responsável: {v.admin?.nome || 'N/A'}
                                            </div>
                                        </div>
                                        <span className={`badge badge-sm ${v.status === 'concluida' ? 'badge-success' :
                                                v.status === 'em_rota' ? 'badge-primary' : 'badge-neutral'
                                            }`}>
                                            {v.status === 'concluida' ? 'OK' : v.status === 'em_rota' ? 'EM ROTA' : 'PENDENTE'}
                                        </span>
                                    </div>
                                ))}
                                <button className="btn btn-ghost btn-sm w-full" onClick={() => navigate('/visitas')}>Ver Agenda Completa</button>
                            </div>
                        )}
                    </div>
                </div>
            </div>

            {showEditModal && (
                <AssistidaFormModal
                    assistidaId={editingAssistidaId}
                    onClose={() => setShowEditModal(false)}
                    onSave={() => fetchDashboardData()}
                />
            )}
        </>
    );
}

