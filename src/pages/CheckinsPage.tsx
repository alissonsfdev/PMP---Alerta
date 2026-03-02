import { useState, useEffect } from 'react';
import { ClipboardCheck, MapPin, Clock, User, RefreshCw, Calendar, Search } from 'lucide-react';
import { supabase } from '../lib/supabase';
import useAuthStore from '../store/authStore';

interface CheckinRow {
    id: string;
    assistida_id: string;
    admin_id: string;
    cidade_id: string;
    latitude: number;
    longitude: number;
    distancia_residencia: number;
    data_hora: string;
    created_at: string;
    tipo?: string;
    tempo_permanencia_minutos?: number;
    relatorio?: string;
    assistida?: { nome_completo: string };
    admin?: { nome: string };
}

export default function CheckinsPage() {
    const { profile, selectedCityId, isMaster } = useAuthStore();
    const [checkins, setCheckins] = useState<CheckinRow[]>([]);
    const [isLoading, setIsLoading] = useState(false);
    const [search, setSearch] = useState('');
    const [dateFilter, setDateFilter] = useState('');
    const [viewReport, setViewReport] = useState<{ texto: string, admin: string, data: string } | null>(null);

    useEffect(() => {
        fetchCheckins();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [selectedCityId, profile?.cidade_id]);

    const fetchCheckins = async () => {
        setIsLoading(true);
        try {
            let query = supabase
                .from('checkins_ronda')
                .select(`
                    *,
                    assistida:assistida_id (nome_completo),
                    admin:admin_id (nome)
                `)
                .order('created_at', { ascending: false })
                .limit(100);

            const targetCityId = isMaster() ? selectedCityId || profile?.cidade_id : profile?.cidade_id;
            if (targetCityId) {
                query = query.eq('cidade_id', targetCityId);
            }

            const { data, error } = await query;
            if (error) {
                if (error.code === '42P01') {
                    console.warn('Tabela checkins_ronda não existe ainda.');
                } else {
                    console.error('Erro ao buscar checkins:', error);
                }
            } else {
                setCheckins((data as unknown as CheckinRow[]) || []);
            }
        } catch (err) {
            console.error('Erro:', err);
        } finally {
            setIsLoading(false);
        }
    };

    const filtered = checkins.filter((c) => {
        const matchesSearch =
            !search ||
            (c.assistida?.nome_completo || '').toLowerCase().includes(search.toLowerCase()) ||
            (c.admin?.nome || '').toLowerCase().includes(search.toLowerCase());

        const matchesDate =
            !dateFilter ||
            new Date(c.created_at).toISOString().slice(0, 10) === dateFilter;

        return matchesSearch && matchesDate;
    });

    const totalHoje = checkins.filter(c => {
        const today = new Date().toISOString().slice(0, 10);
        return new Date(c.created_at).toISOString().slice(0, 10) === today;
    }).length;

    const mediaDistancia = checkins.length > 0
        ? (checkins.reduce((sum, c) => sum + (c.distancia_residencia || 0), 0) / checkins.length).toFixed(0)
        : '0';

    return (
        <div className="fade-in">
            <div className="header">
                <h1 className="header-title">Check-ins de Ronda</h1>
                <div className="header-actions">
                    <button
                        className="btn btn-secondary btn-sm"
                        onClick={fetchCheckins}
                        disabled={isLoading}
                    >
                        <RefreshCw size={14} className={isLoading ? 'spin' : ''} />
                        Atualizar
                    </button>
                </div>
            </div>
            <div className="page-content">
                <div className="page-header">
                    <h2 className="page-title">Registros de Visitas</h2>
                    <p className="page-description">Check-ins registrados automaticamente quando o admin se aproxima (≤50m) da residência da assistida.</p>
                </div>

                {/* Stats cards */}
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '1rem', marginBottom: '1.5rem' }}>
                    <div className="card" style={{ padding: '1.25rem', display: 'flex', alignItems: 'center', gap: '1rem' }}>
                        <div className="stat-icon green" style={{ width: 42, height: 42 }}>
                            <ClipboardCheck size={20} />
                        </div>
                        <div>
                            <div className="text-xs text-muted">Hoje</div>
                            <div style={{ fontSize: '1.5rem', fontWeight: 700 }}>{totalHoje}</div>
                        </div>
                    </div>
                    <div className="card" style={{ padding: '1.25rem', display: 'flex', alignItems: 'center', gap: '1rem' }}>
                        <div className="stat-icon blue" style={{ width: 42, height: 42 }}>
                            <MapPin size={20} />
                        </div>
                        <div>
                            <div className="text-xs text-muted">Total Registrado</div>
                            <div style={{ fontSize: '1.5rem', fontWeight: 700 }}>{checkins.length}</div>
                        </div>
                    </div>
                    <div className="card" style={{ padding: '1.25rem', display: 'flex', alignItems: 'center', gap: '1rem' }}>
                        <div className="stat-icon yellow" style={{ width: 42, height: 42 }}>
                            <MapPin size={20} />
                        </div>
                        <div>
                            <div className="text-xs text-muted">Distância Média</div>
                            <div style={{ fontSize: '1.5rem', fontWeight: 700 }}>{mediaDistancia}m</div>
                        </div>
                    </div>
                </div>

                {/* Filters */}
                <div className="flex items-center gap-3 mb-4" style={{ flexWrap: 'wrap' }}>
                    <div style={{ position: 'relative', flex: '1 1 220px', maxWidth: 300 }}>
                        <Search
                            size={16}
                            style={{
                                position: 'absolute',
                                left: '0.75rem',
                                top: '50%',
                                transform: 'translateY(-50%)',
                                color: 'var(--text-muted)',
                            }}
                        />
                        <input
                            className="form-input"
                            placeholder="Buscar por assistida ou admin..."
                            value={search}
                            onChange={(e) => setSearch(e.target.value)}
                            style={{ paddingLeft: '2.25rem' }}
                        />
                    </div>
                    <div className="flex items-center gap-2">
                        <Calendar size={16} style={{ color: 'var(--text-muted)' }} />
                        <input
                            type="date"
                            className="form-input"
                            value={dateFilter}
                            onChange={(e) => setDateFilter(e.target.value)}
                            style={{ maxWidth: 180 }}
                        />
                        {dateFilter && (
                            <button className="btn btn-ghost btn-sm" onClick={() => setDateFilter('')}>
                                Limpar
                            </button>
                        )}
                    </div>
                </div>

                {/* Table */}
                <div className="table-wrapper">
                    <table className="table">
                        <thead>
                            <tr>
                                <th>Assistida</th>
                                <th>Admin</th>
                                <th>Duração / Tipo</th>
                                <th>Data/Hora</th>
                                <th>Relatório</th>
                            </tr>
                        </thead>
                        <tbody>
                            {filtered.map((c) => (
                                <tr key={c.id}>
                                    <td>
                                        <div className="flex items-center gap-2">
                                            <User size={14} style={{ color: 'var(--primary-500)' }} />
                                            <span style={{ fontWeight: 500 }}>{c.assistida?.nome_completo || 'Desconhecida'}</span>
                                        </div>
                                    </td>
                                    <td>
                                        <div className="flex items-center gap-1 text-sm">
                                            <ClipboardCheck size={12} style={{ color: 'var(--text-muted)' }} />
                                            {c.admin?.nome || 'Admin'}
                                        </div>
                                    </td>
                                    <td>
                                        <div className="flex flex-col gap-1">
                                            <span className={`badge ${c.tipo === 'automatico' ? 'badge-primary' : 'badge-neutral'}`}>
                                                {c.tipo === 'automatico' ? 'Auto (PB)' : 'Manual'}
                                            </span>
                                            {c.tipo === 'automatico' && c.tempo_permanencia_minutos !== undefined && (
                                                <span className="text-xs text-muted font-medium">
                                                    ~ {c.tempo_permanencia_minutos} min
                                                </span>
                                            )}
                                        </div>
                                    </td>
                                    <td>
                                        <div className="flex items-center gap-1 text-sm text-nowrap">
                                            <Clock size={12} style={{ color: 'var(--text-muted)' }} />
                                            {new Date(c.created_at).toLocaleString('pt-BR')}
                                        </div>
                                    </td>
                                    <td>
                                        {c.relatorio ? (
                                            <button
                                                className="btn btn-ghost btn-sm"
                                                onClick={() => setViewReport({ texto: c.relatorio!, admin: c.admin?.nome || 'Admin', data: new Date(c.created_at).toLocaleString('pt-BR') })}
                                            >
                                                Ver
                                            </button>
                                        ) : (
                                            <span className="text-xs text-muted">—</span>
                                        )}
                                    </td>
                                </tr>
                            ))}
                            {filtered.length === 0 && (
                                <tr>
                                    <td colSpan={5}>
                                        <div className="empty-state">
                                            <ClipboardCheck size={40} style={{ color: 'var(--text-muted)', marginBottom: '0.5rem' }} />
                                            <div className="empty-state-title">Nenhum check-in encontrado</div>
                                            <div className="empty-state-text">
                                                {isLoading ? 'Carregando...' : 'Nenhum check-in registrado com os filtros aplicados.'}
                                            </div>
                                        </div>
                                    </td>
                                </tr>
                            )}
                        </tbody>
                    </table>
                </div>

                {/* Footer info */}
                <div className="flex items-center justify-between mt-4">
                    <span className="text-sm text-muted">
                        Mostrando {filtered.length} de {checkins.length} check-ins
                    </span>
                </div>
            </div>

            {/* Modal para Visualizar Relatório */}
            {viewReport && (
                <div className="modal-overlay" onClick={() => setViewReport(null)} style={{ zIndex: 9999 }}>
                    <div className="modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 500 }}>
                        <div className="modal-header">
                            <h2 className="modal-title">Relatório de Patrulha</h2>
                            <button className="btn btn-ghost btn-icon" onClick={() => setViewReport(null)}>
                                <span style={{ fontSize: '1.2rem', lineHeight: 1 }}>&times;</span>
                            </button>
                        </div>
                        <div className="modal-body">
                            <div className="text-sm text-muted mb-4 pb-2" style={{ borderBottom: '1px solid var(--border-color)' }}>
                                Realizado por <b>{viewReport.admin}</b> em {viewReport.data}
                            </div>
                            <div style={{ whiteSpace: 'pre-wrap', lineHeight: 1.6, color: 'var(--text-color)', background: 'var(--bg-secondary)', padding: '1rem', borderRadius: '8px' }}>
                                {viewReport.texto}
                            </div>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}
