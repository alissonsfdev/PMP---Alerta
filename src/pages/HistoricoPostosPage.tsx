import { useState, useEffect, Fragment } from 'react';
import {
    History,
    FileText,
    Download,
    Calendar,
    Search,
    Clock,
    Building2,
    AlertTriangle,
    User,
    ChevronDown,
    ChevronUp,
    MapPin
} from 'lucide-react';
import { supabase } from '../lib/supabase';
import useAuthStore from '../store/authStore';
import { format } from 'date-fns';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';

interface PostoPatrolHistory {
    id: string;
    created_at: string;
    iniciada_em: string | null;
    finalizada_em: string | null;
    status: string;
    modo: string;
    admin: { nome: string } | null;
    encerrado_por_user: { nome: string } | null;
    tipo_encerramento?: string;
    pausas_count?: number;
}

interface PostoSosHistory {
    id: string;
    created_at: string;
    status: string;
    relatorio: string | null;
    confirmado_em: string | null;
    em_deslocamento_em: string | null;
    chegou_local_em: string | null;
    finalizado_em: string | null;
    posto: { nome: string; tipo: string } | null;
    admin_responsavel: { nome: string } | null;
}

const statusLabel: Record<string, string> = {
    ativo: 'ATIVO',
    confirmado: 'CONFIRMADO',
    em_deslocamento: 'EM DESLOCAMENTO',
    no_local: 'NO LOCAL',
    finalizado: 'FINALIZADO',
    cancelado: 'CANCELADO',
};

const statusBadge: Record<string, string> = {
    ativo: 'badge-danger',
    confirmado: 'badge-warning',
    em_deslocamento: 'badge-primary',
    no_local: 'badge-primary',
    finalizado: 'badge-success',
    cancelado: 'badge-secondary',
    pendente: 'badge-secondary',
    ativa: 'badge-primary',
    finalizada: 'badge-success',
};

export default function HistoricoPostosPage() {
    const { profile, selectedCityId, isMaster, isCoordenador } = useAuthStore();
    const [activeTab, setActiveTab] = useState<'patrulhas' | 'sos'>('patrulhas');
    const [isLoading, setIsLoading] = useState(false);
    const [patrulhas, setPatrulhas] = useState<PostoPatrolHistory[]>([]);
    const [sosAlerts, setSosAlerts] = useState<PostoSosHistory[]>([]);
    const [searchTerm, setSearchTerm] = useState('');
    const [dateFilter, setDateFilter] = useState('');
    const [expandedPatrol, setExpandedPatrol] = useState<string | null>(null);
    const [patrolPostos, setPatrolPostos] = useState<Record<string, any[]>>({});

    const targetCityId = (isMaster() || isCoordenador()) ? (selectedCityId || profile?.cidade_id) : profile?.cidade_id;

    useEffect(() => {
        if (targetCityId) fetchData();
    }, [targetCityId, activeTab]);

    const fetchData = async () => {
        setIsLoading(true);
        try {
            if (activeTab === 'patrulhas') {
                let query = supabase
                    .from('rotas_ronda')
                    .select('*, admin:admin_id(nome), encerrado_por_user:encerrado_por(nome)')
                    .eq('cidade_id', targetCityId)
                    .eq('modo', 'postos_fixos')
                    .order('created_at', { ascending: false });

                if (dateFilter) {
                    const nextDay = new Date(dateFilter);
                    nextDay.setDate(nextDay.getDate() + 1);
                    query = query.gte('created_at', dateFilter).lt('created_at', nextDay.toISOString().split('T')[0]);
                }

                const { data } = await query;
                setPatrulhas(data || []);
            } else {
                let query = supabase
                    .from('alertas_sos_postos')
                    .select('*, posto:posto_fixo_id(nome, tipo), admin_responsavel:admin_responsavel_id(nome)')
                    .eq('cidade_id', targetCityId)
                    .order('created_at', { ascending: false });

                if (dateFilter) {
                    const nextDay = new Date(dateFilter);
                    nextDay.setDate(nextDay.getDate() + 1);
                    query = query.gte('created_at', dateFilter).lt('created_at', nextDay.toISOString().split('T')[0]);
                }

                const { data } = await query;
                setSosAlerts(data || []);
            }
        } catch (err) {
            console.error(err);
        } finally {
            setIsLoading(false);
        }
    };

    const filteredPatrulhas = patrulhas.filter(p =>
        p.admin?.nome?.toLowerCase().includes(searchTerm.toLowerCase())
    );

    const filteredSos = sosAlerts.filter(s =>
        s.posto?.nome?.toLowerCase().includes(searchTerm.toLowerCase()) ||
        s.admin_responsavel?.nome?.toLowerCase().includes(searchTerm.toLowerCase())
    );

    const exportToPDF = () => {
        const dataToExport = activeTab === 'patrulhas' ? filteredPatrulhas : filteredSos;
        if (dataToExport.length === 0) return;

        const doc = new jsPDF();
        const title = activeTab === 'patrulhas' ? 'Relatório de Patrulhas - Postos Fixos' : 'Relatório de SOS - Postos Fixos';

        doc.setFontSize(18);
        doc.setTextColor(66, 99, 235);
        doc.text('Patrulha Alerta - Gestão Operacional', 14, 20);

        doc.setFontSize(14);
        doc.setTextColor(100);
        doc.text(title, 14, 28);

        doc.setFontSize(10);
        doc.text(`Emitido em: ${format(new Date(), "dd/MM/yyyy 'às' HH:mm")}`, 14, 35);
        if (dateFilter) doc.text(`Filtro de Data: ${format(new Date(dateFilter + 'T12:00:00'), 'dd/MM/yyyy')}`, 14, 40);

        const tableColumn = activeTab === 'patrulhas'
            ? ['Criação', 'Agente', 'Início', 'Fim', 'Pausas', 'Status']
            : ['Data', 'Posto', 'Tipo', 'Agente Responsável', 'Status', 'Relatório'];

        const tableRows = dataToExport.map((item: any) => {
            if (activeTab === 'patrulhas') {
                return [
                    format(new Date(item.created_at), 'dd/MM/yy HH:mm'),
                    item.admin?.nome || 'Agente',
                    item.iniciada_em ? format(new Date(item.iniciada_em), 'HH:mm') : '-',
                    item.finalizada_em ? format(new Date(item.finalizada_em), 'HH:mm') : '-',
                    item.pausas_count || 0,
                    item.status.toUpperCase()
                ];
            } else {
                return [
                    format(new Date(item.created_at), 'dd/MM/yy HH:mm'),
                    item.posto?.nome || '-',
                    item.posto?.tipo || '-',
                    item.admin_responsavel?.nome || 'Nenhum',
                    statusLabel[item.status] || item.status.toUpperCase(),
                    item.relatorio || '-'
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

        doc.save(`relatorio_postos_${activeTab}_${format(new Date(), 'dd-MM-yyyy')}.pdf`);
    };

    const exportToCSV = () => {
        const dataToExport = activeTab === 'patrulhas' ? filteredPatrulhas : filteredSos;
        if (dataToExport.length === 0) return;

        let csvContent = 'data:text/csv;charset=utf-8,';

        if (activeTab === 'patrulhas') {
            csvContent += 'Data Criacao,Agente,Status,Inicio,Fim,Pausas\n';
            filteredPatrulhas.forEach(p => {
                csvContent += `${format(new Date(p.created_at), 'yyyy-MM-dd HH:mm')},${p.admin?.nome || ''},${p.status},${p.iniciada_em || ''},${p.finalizada_em || ''},${p.pausas_count || 0}\n`;
            });
        } else {
            csvContent += 'Data,Posto,Tipo,Agente Responsavel,Status,Relatorio\n';
            filteredSos.forEach(s => {
                const relSafe = (s.relatorio || '').replace(/[,\n]/g, ' ');
                csvContent += `${format(new Date(s.created_at), 'yyyy-MM-dd HH:mm')},${s.posto?.nome || ''},${s.posto?.tipo || ''},${s.admin_responsavel?.nome || ''},${s.status},${relSafe}\n`;
            });
        }

        const encodedUri = encodeURI(csvContent);
        const link = document.createElement('a');
        link.setAttribute('href', encodedUri);
        link.setAttribute('download', `historico_postos_${activeTab}_${format(new Date(), 'dd-MM-yyyy')}.csv`);
        document.body.appendChild(link);
        link.click();
        link.remove();
    };

    const formatTs = (val: string | null) => {
        if (!val) return '-';
        return format(new Date(val), 'dd/MM/yy HH:mm');
    };

    return (
        <div className="fade-in pb-10">
            <div className="header">
                <div>
                    <h1 className="header-title flex items-center gap-2">
                        <Building2 size={24} className="text-primary" /> Histórico Postos Fixos
                    </h1>
                    <p className="text-muted text-sm mt-1">
                        Consulte e exporte registros de patrulhas e alertas SOS dos postos fixos.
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
                        className={`pb-3 px-4 text-sm font-bold transition-all ${activeTab === 'patrulhas' ? 'border-primary text-primary' : 'text-muted'}`}
                        style={{ borderBottom: activeTab === 'patrulhas' ? '2px solid' : 'none' }}
                        onClick={() => setActiveTab('patrulhas')}
                    >
                        Patrulhas de Postos
                    </button>
                    <button
                        className={`pb-3 px-4 text-sm font-bold transition-all ${activeTab === 'sos' ? 'border-primary text-primary' : 'text-muted'}`}
                        style={{ borderBottom: activeTab === 'sos' ? '2px solid' : 'none' }}
                        onClick={() => setActiveTab('sos')}
                    >
                        Alertas SOS de Postos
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
                                placeholder={activeTab === 'patrulhas' ? 'Buscar por agente...' : 'Buscar por posto ou agente...'}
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

                {/* Table */}
                <div className="table-container">
                    <table className="table">
                        <thead>
                            <tr>
                                {activeTab === 'patrulhas' ? (
                                    <>
                                        <th>Criação</th>
                                        <th>Agente Responsável</th>
                                        <th>Duração</th>
                                        <th className="text-center">Pausas</th>
                                        <th>Encerramento</th>
                                        <th>Status</th>
                                        <th></th>
                                    </>
                                ) : (
                                    <>
                                        <th>Data</th>
                                        <th>Posto Fixo</th>
                                        <th>Tipo</th>
                                        <th>Agente Responsável</th>
                                        <th>Linha do Tempo</th>
                                        <th>Status</th>
                                        <th>Relatório</th>
                                    </>
                                )}
                            </tr>
                        </thead>
                        <tbody>
                            {isLoading ? (
                                <tr><td colSpan={7} className="p-10 text-center text-muted">Carregando histórico...</td></tr>
                            ) : (activeTab === 'patrulhas' ? filteredPatrulhas : filteredSos).length === 0 ? (
                                <tr><td colSpan={7} className="p-10 text-center text-muted">Nenhum registro encontrado.</td></tr>
                            ) : activeTab === 'patrulhas' ? (
                                filteredPatrulhas.map((item) => (
                                    <Fragment key={item.id}>
                                        <tr className="border-top hover:bg-[rgba(0,0,0,0.01)] transition-colors">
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
                                                ) : item.iniciada_em ? (
                                                    <div className="flex items-center gap-1">
                                                        <Clock size={10} /> {format(new Date(item.iniciada_em), 'HH:mm')} - em andamento
                                                    </div>
                                                ) : '-'}
                                            </td>
                                            <td className="text-center">
                                                {item.pausas_count && item.pausas_count > 0 ? (
                                                    <span className="badge badge-warning badge-sm">{item.pausas_count}x</span>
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
                                                <span className={`badge badge-sm ${statusBadge[item.status] || 'badge-secondary'}`}>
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
                                                            if (!patrolPostos[item.id]) {
                                                                const { data } = await supabase
                                                                    .from('patrulha_fila')
                                                                    .select('*, posto:posto_id(nome, tipo)')
                                                                    .eq('rota_id', item.id)
                                                                    .not('posto_id', 'is', null)
                                                                    .order('ordem', { ascending: true });
                                                                setPatrolPostos(prev => ({ ...prev, [item.id]: data || [] }));
                                                            }
                                                        }
                                                    }}
                                                >
                                                    {expandedPatrol === item.id ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                                                </button>
                                            </td>
                                        </tr>
                                        {expandedPatrol === item.id && (
                                            <tr>
                                                <td colSpan={7} className="p-0">
                                                    <div className="bg-tertiary p-4">
                                                        <h4 className="font-bold text-sm mb-3 flex items-center gap-2">
                                                            <MapPin size={14} /> Postos desta Patrulha
                                                        </h4>
                                                        {patrolPostos[item.id]?.length > 0 ? (
                                                            <div className="grid gap-2">
                                                                {patrolPostos[item.id].map((fp: any, idx: number) => (
                                                                    <div key={fp.id} className="bg-white p-3 rounded-lg flex items-center justify-between">
                                                                        <div className="flex items-center gap-3">
                                                                            <span className="badge badge-primary badge-sm">{idx + 1}</span>
                                                                            <div>
                                                                                <div className="font-medium text-sm">{fp.posto?.nome || 'Posto'}</div>
                                                                                <div className="text-xs text-muted">{fp.posto?.tipo || ''}</div>
                                                                            </div>
                                                                        </div>
                                                                        <span className={`badge badge-sm ${statusBadge[fp.status] || 'badge-secondary'}`}>
                                                                            {fp.status.toUpperCase()}
                                                                        </span>
                                                                    </div>
                                                                ))}
                                                            </div>
                                                        ) : (
                                                            <p className="text-sm text-muted">Nenhum posto registrado nesta patrulha.</p>
                                                        )}
                                                    </div>
                                                </td>
                                            </tr>
                                        )}
                                    </Fragment>
                                ))
                            ) : (
                                filteredSos.map((item) => (
                                    <tr key={item.id} className="border-top hover:bg-[rgba(0,0,0,0.01)] transition-colors">
                                        <td className="text-sm font-medium">
                                            {format(new Date(item.created_at), 'dd/MM/yy HH:mm')}
                                        </td>
                                        <td className="text-sm font-bold text-primary">
                                            {item.posto?.nome || '-'}
                                        </td>
                                        <td className="text-xs text-muted capitalize">
                                            {item.posto?.tipo?.replace('_', ' ') || '-'}
                                        </td>
                                        <td className="text-sm">
                                            {item.admin_responsavel?.nome || <span className="text-muted">Nenhum</span>}
                                        </td>
                                        <td className="text-xs text-muted">
                                            <div className="flex flex-col gap-0.5">
                                                {item.confirmado_em && (
                                                    <span>Confirmado: {formatTs(item.confirmado_em)}</span>
                                                )}
                                                {item.em_deslocamento_em && (
                                                    <span>Deslocamento: {formatTs(item.em_deslocamento_em)}</span>
                                                )}
                                                {item.chegou_local_em && (
                                                    <span>No local: {formatTs(item.chegou_local_em)}</span>
                                                )}
                                                {item.finalizado_em && (
                                                    <span>Finalizado: {formatTs(item.finalizado_em)}</span>
                                                )}
                                                {!item.confirmado_em && !item.em_deslocamento_em && !item.chegou_local_em && !item.finalizado_em && (
                                                    <span>-</span>
                                                )}
                                            </div>
                                        </td>
                                        <td>
                                            <span className={`badge badge-sm ${statusBadge[item.status] || 'badge-secondary'}`}>
                                                {statusLabel[item.status] || item.status.toUpperCase()}
                                            </span>
                                        </td>
                                        <td className="text-xs text-muted max-w-[200px] truncate" title={item.relatorio || ''}>
                                            {item.relatorio || '-'}
                                        </td>
                                    </tr>
                                ))
                            )}
                        </tbody>
                    </table>
                </div>
            </div>
        </div>
    );
}
