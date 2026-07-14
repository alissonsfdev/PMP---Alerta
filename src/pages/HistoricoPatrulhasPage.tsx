import { useState, useEffect, Fragment } from 'react';
import {
    History,
    FileText,
    Download,
    Calendar,
    Navigation,
    User,
    CheckCircle,
    Clock,
    Search,
    Filter,
    ChevronDown,
    ChevronUp,
    MapPin
} from 'lucide-react';
import { supabase } from '../lib/supabase';
import useAuthStore from '../store/authStore';
import { format } from 'date-fns';
import { ptBR } from 'date-fns/locale';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { MobileExpandableCard, ResponsiveDataTable } from '../components/responsive';

interface VisitHistory {
    id: string;
    data_programada: string;
    status: string;
    assistida: { nome_completo: string };
    admin: { nome: string };
    iniciada_em: string;
    concluida_em: string;
}

interface PatrolHistory {
    id: string;
    admin_id: string;
    created_at: string;
    iniciada_em: string;
    finalizada_em: string;
    status: string;
    admin: { nome: string };
    assistidas_ids: string[];
    pausas_count?: number;
    tempo_pausado_ms?: number;
    encerrado_por?: string;
    tipo_encerramento?: string;
    encerrado_por_user?: { nome: string };
}

export default function HistoricoPatrulhasPage() {
    const { profile, selectedCityId, isMaster, isCoordenador } = useAuthStore();
    const [activeTab, setActiveTab] = useState<'visitas' | 'patrulhas'>('visitas');
    const [isLoading, setIsLoading] = useState(false);
    const [visitas, setVisitas] = useState<VisitHistory[]>([]);
    const [patrulhas, setPatrulhas] = useState<PatrolHistory[]>([]);
    const [searchTerm, setSearchTerm] = useState('');
    const [dateFilter, setDateFilter] = useState('');
    const [expandedPatrol, setExpandedPatrol] = useState<string | null>(null);
    const [patrolCheckins, setPatrolCheckins] = useState<Record<string, any[]>>({});
    const formatVisitDate = (value: string) => {
        const parsed = new Date(value?.includes('T') ? value : `${value}T12:00:00`);
        if (Number.isNaN(parsed.getTime())) return value || '-';
        return format(parsed, 'dd/MM/yyyy');
    };

    const targetCityId = (isMaster() || isCoordenador()) ? (selectedCityId || profile?.cidade_id) : profile?.cidade_id;

    useEffect(() => {
        if (targetCityId) {
            fetchData();
        }
    }, [targetCityId, activeTab]);

    const fetchData = async () => {
        setIsLoading(true);
        try {
            if (activeTab === 'visitas') {
                let query = supabase
                    .from('visitas_agendadas')
                    .select('*, assistida:assistida_id(nome_completo), admin:admin_id(nome)')
                    .eq('cidade_id', targetCityId)
                    .order('data_programada', { ascending: false })
                    .order('hora_programada', { ascending: false });

                if (dateFilter) {
                    const nextDay = new Date(dateFilter);
                    nextDay.setDate(nextDay.getDate() + 1);
                    query = query.gte('data_programada', dateFilter).lt('data_programada', nextDay.toISOString().split('T')[0]);
                }

                const { data } = await query;
                setVisitas(data || []);
            } else {
                let query = supabase
                    .from('rotas_ronda')
                    .select('*, admin:admin_id(nome), encerrado_por_user:encerrado_por(nome)')
                    .eq('cidade_id', targetCityId)
                    .order('created_at', { ascending: false });

                if (dateFilter) {
                    const nextDay = new Date(dateFilter);
                    nextDay.setDate(nextDay.getDate() + 1);
                    query = query.gte('created_at', dateFilter).lt('created_at', nextDay.toISOString().split('T')[0]);
                }

                const { data } = await query;
                setPatrulhas(data || []);
            }
        } catch (err) {
            console.error(err);
        } finally {
            setIsLoading(false);
        }
    };

    const exportToPDF = () => {
        const dataToExport = activeTab === 'visitas' ? filteredVisitas : filteredPatrulhas;
        if (dataToExport.length === 0) return;

        const doc = new jsPDF();
        const title = activeTab === 'visitas' ? 'Relatório de Visitas Agendadas' : 'Relatório de Rotas de Patrulha';

        // Header
        doc.setFontSize(18);
        doc.setTextColor(66, 99, 235);
        doc.text('Patrulha Alerta - Gestão Operacional', 14, 20);

        doc.setFontSize(14);
        doc.setTextColor(100);
        doc.text(title, 14, 28);

        doc.setFontSize(10);
        doc.text(`Emitido em: ${format(new Date(), "dd/MM/yyyy 'às' HH:mm")}`, 14, 35);
        if (dateFilter) doc.text(`Filtro de Data: ${format(new Date(dateFilter + 'T12:00:00'), 'dd/MM/yyyy')}`, 14, 40);

        const tableColumn = activeTab === 'visitas'
            ? ["Data", "Assistida", "Agente", "Horário", "Status"]
            : ["Criação", "Agente", "Início", "Fim", "PBs", "Status"];

        const tableRows = dataToExport.map((item: any) => {
            if (activeTab === 'visitas') {
                return [
                    formatVisitDate(item.data_programada),
                    item.assistida?.nome_completo,
                    item.admin?.nome || 'Não designado',
                    item.iniciada_em ? `${format(new Date(item.iniciada_em), 'HH:mm')} - ${item.concluida_em ? format(new Date(item.concluida_em), 'HH:mm') : '...'}` : 'N/A',
                    item.status.toUpperCase()
                ];
            } else {
                return [
                    format(new Date(item.created_at), 'dd/MM/yy HH:mm'),
                    item.admin?.nome || 'Agente',
                    item.iniciada_em ? format(new Date(item.iniciada_em), 'HH:mm') : '-',
                    item.finalizada_em ? format(new Date(item.finalizada_em), 'HH:mm') : '-',
                    item.assistidas_ids?.length || 0,
                    item.status.toUpperCase()
                ];
            }
        });

        autoTable(doc, {
            head: [tableColumn],
            body: tableRows,
            startY: 45,
            theme: 'grid',
            headStyles: { fillColor: [66, 99, 235] },
            styles: { fontSize: 8 }
        });

        doc.save(`relatorio_${activeTab}_${format(new Date(), 'dd-MM-yyyy')}.pdf`);
    };

    const exportToCSV = () => {
        const dataToExport = activeTab === 'visitas' ? visitas : patrulhas;
        if (dataToExport.length === 0) return;

        let csvContent = "data:text/csv;charset=utf-8,";

        if (activeTab === 'visitas') {
            csvContent += "Data Programada,Assistida,Agente,Status,Inicio,Fim\n";
            visitas.forEach(v => {
                csvContent += `${v.data_programada},${v.assistida?.nome_completo},${v.admin?.nome},${v.status},${v.iniciada_em || ''},${v.concluida_em || ''}\n`;
            });
        } else {
            csvContent += "Data Craicao,Agente,Status,Inicio,Fim,Qtd Assistidas\n";
            patrulhas.forEach(p => {
                csvContent += `${format(new Date(p.created_at), 'yyyy-MM-dd HH:mm')},${p.admin?.nome},${p.status},${p.iniciada_em || ''},${p.finalizada_em || ''},${p.assistidas_ids?.length || 0}\n`;
            });
        }

        const encodedUri = encodeURI(csvContent);
        const link = document.createElement("a");
        link.setAttribute("href", encodedUri);
        link.setAttribute("download", `historico_${activeTab}_${format(new Date(), 'dd-MM-yyyy')}.csv`);
        document.body.appendChild(link);
        link.click();
    };

    const filteredVisitas = visitas.filter(v =>
        v.assistida?.nome_completo.toLowerCase().includes(searchTerm.toLowerCase()) ||
        v.admin?.nome?.toLowerCase().includes(searchTerm.toLowerCase())
    );

    const filteredPatrulhas = patrulhas.filter(p =>
        p.admin?.nome?.toLowerCase().includes(searchTerm.toLowerCase())
    );

    const mobileHistoryCards = activeTab === 'visitas' ? (
        <div className="mobile-expandable-list">
            {isLoading ? (
                <div className="card text-center text-muted">Carregando histórico...</div>
            ) : filteredVisitas.length === 0 ? (
                <div className="card text-center text-muted">Nenhum registro encontrado.</div>
            ) : (
                filteredVisitas.map((item) => (
                    <MobileExpandableCard
                        key={item.id}
                        title={item.assistida?.nome_completo || 'Assistida'}
                        subtitle={item.admin?.nome || 'Não designado'}
                        status={
                            <span className={`badge badge-sm ${item.status === 'concluida' ? 'badge-success' :
                                item.status === 'em_rota' ? 'badge-primary' : 'badge-secondary'
                                }`}>
                                {item.status.toUpperCase()}
                            </span>
                        }
                        primaryInfo={[
                            { label: 'Data', value: formatVisitDate(item.data_programada) },
                            {
                                label: 'Execução',
                                value: item.iniciada_em
                                    ? `${format(new Date(item.iniciada_em), 'HH:mm')} - ${item.concluida_em ? format(new Date(item.concluida_em), 'HH:mm') : '...'}`
                                    : 'Não iniciada',
                            },
                        ]}
                        expandedInfo={[
                            { label: 'Assistida', value: item.assistida?.nome_completo || '-' },
                            { label: 'Agente', value: item.admin?.nome || 'Não designado' },
                            { label: 'Status', value: item.status.toUpperCase() },
                        ]}
                    />
                ))
            )}
        </div>
    ) : (
        <div className="mobile-expandable-list">
            {isLoading ? (
                <div className="card text-center text-muted">Carregando histórico...</div>
            ) : filteredPatrulhas.length === 0 ? (
                <div className="card text-center text-muted">Nenhum registro encontrado.</div>
            ) : (
                filteredPatrulhas.map((item) => (
                    <MobileExpandableCard
                        key={item.id}
                        title={item.admin?.nome || 'Agente'}
                        subtitle={format(new Date(item.created_at), 'dd/MM/yy HH:mm')}
                        status={
                            <span className={`badge badge-sm ${item.status === 'finalizada' ? 'badge-success' : 'badge-primary'}`}>
                                {item.status.toUpperCase()}
                            </span>
                        }
                        primaryInfo={[
                            { label: 'PBs', value: item.assistidas_ids?.length || 0 },
                            {
                                label: 'Duração',
                                value: item.iniciada_em && item.finalizada_em
                                    ? `${format(new Date(item.iniciada_em), 'HH:mm')} até ${format(new Date(item.finalizada_em), 'HH:mm')}`
                                    : '-',
                            },
                        ]}
                        expandedInfo={[
                            { label: 'Pausas', value: item.pausas_count > 0 ? `${item.pausas_count}x` : '-' },
                            { label: 'Encerramento', value: item.encerrado_por_user?.nome || '-' },
                            { label: 'Tipo', value: item.tipo_encerramento || 'Operador' },
                        ]}
                        actions={[
                            {
                                label: expandedPatrol === item.id ? 'Ocultar checkins' : 'Ver checkins',
                                primary: true,
                                icon: expandedPatrol === item.id ? <ChevronUp size={16} /> : <ChevronDown size={16} />,
                                onClick: async () => {
                                    if (expandedPatrol === item.id) {
                                        setExpandedPatrol(null);
                                    } else {
                                        setExpandedPatrol(item.id);
                                        if (!patrolCheckins[item.id]) {
                                            const { data } = await supabase
                                                .from('checkins_ronda')
                                                .select('*, assistida:assistida_id(nome_completo)')
                                                .eq('admin_id', item.admin_id)
                                                .gte('data_hora', item.iniciada_em)
                                                .lte('data_hora', item.finalizada_em || new Date().toISOString())
                                                .order('data_hora', { ascending: true });
                                            setPatrolCheckins(prev => ({ ...prev, [item.id]: data || [] }));
                                        }
                                    }
                                },
                            },
                        ]}
                    />
                ))
            )}
            {expandedPatrol && patrolCheckins[expandedPatrol] && (
                <div className="card">
                    <h4 className="font-bold text-sm mb-3 flex items-center gap-2">
                        <MapPin size={14} /> Checkins da patrulha
                    </h4>
                    <div className="mobile-expandable-list">
                        {patrolCheckins[expandedPatrol].map((checkin: any, idx: number) => (
                            <div key={checkin.id} className="bg-tertiary rounded-lg p-3">
                                <div className="font-medium text-sm">{idx + 1}. {checkin.assistida?.nome_completo || 'Assistida'}</div>
                                <div className="text-xs text-muted mt-1">{format(new Date(checkin.data_hora), 'dd/MM HH:mm')}</div>
                            </div>
                        ))}
                    </div>
                </div>
            )}
        </div>
    );

    return (
        <div className="fade-in pb-10">
            <div className="header">
                <div>
                    <h1 className="header-title flex items-center gap-2">
                        <History size={24} className="text-primary" /> Histórico Operacional
                    </h1>
                    <p className="text-muted text-sm mt-1">
                        Consulte e exporte os registros de visitas agendadas e rotas inteligentes.
                    </p>
                </div>
                <div className="flex gap-2">
                    <button className="btn btn-secondary btn-sm" onClick={exportToCSV} disabled={isLoading}>
                        <Download size={16} /> CSV
                    </button>
                    <button className="btn btn-primary btn-sm" onClick={exportToPDF} disabled={isLoading}>
                        <FileText size={16} /> Relatório PDF
                    </button>
                </div>
            </div>

            <div className="page-content">
                {/* Tabs */}
                <div className="flex gap-4 mb-6 border-bottom">
                    <button
                        className={`pb-3 px-4 text-sm font-bold transition-all ${activeTab === 'visitas' ? 'border-primary text-primary' : 'text-muted'}`}
                        style={{ borderBottom: activeTab === 'visitas' ? '2px solid' : 'none' }}
                        onClick={() => setActiveTab('visitas')}
                    >
                        Visitas Agendadas
                    </button>
                    <button
                        className={`pb-3 px-4 text-sm font-bold transition-all ${activeTab === 'patrulhas' ? 'border-primary text-primary' : 'text-muted'}`}
                        style={{ borderBottom: activeTab === 'patrulhas' ? '2px solid' : 'none' }}
                        onClick={() => setActiveTab('patrulhas')}
                    >
                        Rotas Inteligentes
                    </button>
                </div>

                {/* Filters */}
                <div className="flex flex-col md:flex-row gap-4 mb-6">
                    <div className="form-group flex-1">
                        <div className="relative">
                            <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-muted" size={18} />
                            <input
                                type="text"
                                className="form-input"
                                style={{ paddingLeft: '2.5rem' }}
                                placeholder="Buscar por agente ou assistida..."
                                value={searchTerm}
                                onChange={(e) => setSearchTerm(e.target.value)}
                            />
                        </div>
                    </div>
                    <div className="form-group" style={{ minWidth: 200 }}>
                        <div className="relative">
                            <Calendar className="absolute left-3 top-1/2 -translate-y-1/2 text-muted" size={18} />
                            <input
                                type="date"
                                className="form-input"
                                style={{ paddingLeft: '2.5rem' }}
                                value={dateFilter}
                                onChange={(e) => setDateFilter(e.target.value)}
                            />
                        </div>
                    </div>
                    <button className="btn btn-ghost" onClick={() => { setSearchTerm(''); setDateFilter(''); }}>
                        Limpar
                    </button>
                </div>

                <ResponsiveDataTable mobileCards={mobileHistoryCards}>
                <div className="table-container">
                    <table className="table">
                        <thead>
                            <tr>
                                {activeTab === 'visitas' ? (
                                    <>
                                        <th>Data Programada</th>
                                        <th>Assistida</th>
                                        <th>Agente</th>
                                        <th>Execução</th>
                                        <th>Status</th>
                                    </>
                                ) : (
                                    <>
                                        <th>Criação</th>
                                        <th>Agente Responsável</th>
                                        <th>Duração</th>
                                        <th className="text-center">PBs</th>
                                        <th className="text-center">Pausas</th>
                                        <th>Encerramento</th>
                                        <th>Status</th>
                                        <th></th>
                                    </>
                                )}
                            </tr>
                        </thead>
                        <tbody>
                            {isLoading ? (
                                <tr><td colSpan={activeTab === 'visitas' ? 5 : 8} className="p-10 text-center text-muted">Carregando histórico...</td></tr>
                            ) : (activeTab === 'visitas' ? filteredVisitas : filteredPatrulhas).length === 0 ? (
                                <tr><td colSpan={activeTab === 'visitas' ? 5 : 8} className="p-10 text-center text-muted">Nenhum registro encontrado.</td></tr>
                            ) : (
                                (activeTab === 'visitas' ? filteredVisitas : filteredPatrulhas).map((item: any) => (
                                    <Fragment key={item.id}>
                                        <tr className="border-top hover:bg-[rgba(0,0,0,0.01)] transition-colors">
                                            {activeTab === 'visitas' ? (
                                                <>
                                                    <td className="text-sm font-medium">
                                                        {formatVisitDate(item.data_programada)}
                                                    </td>
                                                    <td className="text-sm font-bold text-primary">
                                                        {item.assistida?.nome_completo}
                                                    </td>
                                                    <td className="text-sm">
                                                        {item.admin?.nome || 'Não designado'}
                                                    </td>
                                                    <td className="text-xs text-muted">
                                                        {item.iniciada_em ? (
                                                            <div>
                                                                <div className="flex items-center gap-1"><Clock size={10} /> {format(new Date(item.iniciada_em), 'HH:mm')} - {item.concluida_em ? format(new Date(item.concluida_em), 'HH:mm') : '...'}</div>
                                                            </div>
                                                        ) : 'Não iniciada'}
                                                    </td>
                                                    <td>
                                                        <span className={`badge badge-sm ${item.status === 'concluida' ? 'badge-success' :
                                                            item.status === 'em_rota' ? 'badge-primary' : 'badge-secondary'
                                                            }`}>
                                                            {item.status.toUpperCase()}
                                                        </span>
                                                    </td>
                                                </>
                                            ) : (
                                                <>
                                                    <td className="text-sm font-medium">
                                                        {format(new Date(item.created_at), 'dd/MM/yy HH:mm')}
                                                    </td>
                                                    <td className="text-sm font-bold">
                                                        {item.admin?.nome || 'Agente'}
                                                    </td>
                                                    <td className="text-xs text-muted">
                                                        {item.iniciada_em && item.finalizada_em ? (
                                                            <div className="flex items-center gap-1">
                                                                <Clock size={10} /> {format(new Date(item.iniciada_em), 'HH:mm')} até {format(new Date(item.finalizada_em), 'HH:mm')}
                                                            </div>
                                                        ) : '-'}
                                                    </td>
                                                    <td className="text-center font-bold text-primary">
                                                        {item.assistidas_ids?.length || 0}
                                                    </td>
                                                    <td className="text-center">
                                                        {item.pausas_count > 0 ? (
                                                            <span className="badge badge-warning badge-sm">
                                                                {item.pausas_count}x
                                                            </span>
                                                        ) : (
                                                            <span className="text-muted">-</span>
                                                        )}
                                                    </td>
                                                    <td className="text-xs">
                                                        {item.encerrado_por_user?.nome ? (
                                                            <div>
                                                                <div className="font-medium">{item.encerrado_por_user.nome}</div>
                                                                {item.tipo_encerramento === 'master' || item.tipo_encerramento === 'coordenador' ? (
                                                                    <div className="flex items-center gap-1 text-warning">
                                                                        <User size={10} />
                                                                        <span className="text-xs">{item.tipo_encerramento.toUpperCase()}</span>
                                                                    </div>
                                                                ) : (
                                                                    <span className="text-muted text-xs">Operador</span>
                                                                )}
                                                            </div>
                                                        ) : (
                                                            <span className="text-muted">-</span>
                                                        )}
                                                    </td>
                                                    <td>
                                                        <span className={`badge badge-sm ${item.status === 'finalizada' ? 'badge-success' : 'badge-primary'
                                                            }`}>
                                                            {item.status.toUpperCase()}
                                                        </span>
                                                    </td>
                                                    <td>
                                                        <button
                                                            className="btn btn-ghost btn-sm"
                                                            onClick={async () => {
                                                                if (expandedPatrol === item.id) {
                                                                    setExpandedPatrol(null);
                                                                } else {
                                                                    setExpandedPatrol(item.id);
                                                                    if (!patrolCheckins[item.id]) {
                                                                        const { data } = await supabase
                                                                            .from('checkins_ronda')
                                                                            .select('*, assistida:assistida_id(nome_completo)')
                                                                            .eq('admin_id', item.admin_id)
                                                                            .gte('data_hora', item.iniciada_em)
                                                                            .lte('data_hora', item.finalizada_em || new Date().toISOString())
                                                                            .order('data_hora', { ascending: true });
                                                                        setPatrolCheckins(prev => ({ ...prev, [item.id]: data || [] }));
                                                                    }
                                                                }
                                                            }}
                                                        >
                                                            {expandedPatrol === item.id ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                                                        </button>
                                                    </td>
                                                </>
                                            )}
                                        </tr>
                                        {activeTab === 'patrulhas' && expandedPatrol === item.id && (
                                            <tr>
                                                <td colSpan={8} className="p-0">
                                                    <div className="bg-tertiary p-4">
                                                        <h4 className="font-bold text-sm mb-3 flex items-center gap-2">
                                                            <MapPin size={14} /> Checkins desta Patrulha
                                                        </h4>
                                                        {patrolCheckins[item.id]?.length > 0 ? (
                                                            <div className="grid gap-2">
                                                                {patrolCheckins[item.id].map((checkin: any, idx: number) => (
                                                                    <div key={checkin.id} className="bg-white p-3 rounded-lg flex items-center justify-between">
                                                                        <div className="flex items-center gap-3">
                                                                            <span className="badge badge-primary badge-sm">{idx + 1}</span>
                                                                            <div>
                                                                                <div className="font-medium text-sm">{checkin.assistida?.nome_completo || 'Assistida'}</div>
                                                                                <div className="text-xs text-muted flex items-center gap-1">
                                                                                    <Clock size={10} /> {format(new Date(checkin.data_hora), 'dd/MM HH:mm')}
                                                                                </div>
                                                                            </div>
                                                                        </div>
                                                                        <div className="flex items-center gap-3">
                                                                            <div className="text-xs text-muted">
                                                                                {checkin.tempo_permanencia_minutos != null
                                                                                    ? <span className="badge badge-success badge-sm">{checkin.tempo_permanencia_minutos} min</span>
                                                                                    : <span className="badge badge-secondary badge-sm">--</span>}
                                                                            </div>
                                                                            <div className="text-xs text-muted">
                                                                                {checkin.distancia_residencia ? `${checkin.distancia_residencia}m` : '-'}
                                                                            </div>
                                                                        </div>
                                                                    </div>
                                                                ))}
                                                            </div>
                                                        ) : (
                                                            <p className="text-sm text-muted">Carregando checkins...</p>
                                                        )}
                                                    </div>
                                                </td>
                                            </tr>
                                        )}
                                    </Fragment>
                                ))
                            )}
                        </tbody>
                    </table>
                </div>
                </ResponsiveDataTable>
            </div>
        </div>
    );
}
