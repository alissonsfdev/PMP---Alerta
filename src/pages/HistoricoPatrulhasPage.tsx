import { useState, useEffect } from 'react';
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
    MapPin
} from 'lucide-react';
import { supabase } from '../lib/supabase';
import useAuthStore from '../store/authStore';
import { format } from 'date-fns';
import { ptBR } from 'date-fns/locale';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';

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
    created_at: string;
    iniciada_em: string;
    finalizada_em: string;
    status: string;
    admin: { nome: string };
    assistidas_ids: string[];
}

export default function HistoricoPatrulhasPage() {
    const { profile, selectedCityId, isMaster, isCoordenador } = useAuthStore();
    const [activeTab, setActiveTab] = useState<'visitas' | 'patrulhas'>('visitas');
    const [isLoading, setIsLoading] = useState(false);
    const [visitas, setVisitas] = useState<VisitHistory[]>([]);
    const [patrulhas, setPatrulhas] = useState<PatrolHistory[]>([]);
    const [searchTerm, setSearchTerm] = useState('');
    const [dateFilter, setDateFilter] = useState('');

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
                    .order('data_programada', { ascending: false });

                if (dateFilter) query = query.eq('data_programada', dateFilter);

                const { data } = await query;
                setVisitas(data || []);
            } else {
                let query = supabase
                    .from('rotas_ronda')
                    .select('*, admin:admin_id(nome)')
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
        doc.text('PMPA - Gestão Operacional', 14, 20);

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
                    format(new Date(item.data_programada + 'T12:00:00'), 'dd/MM/yyyy'),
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

                <div className="card overflow-hidden">
                    <table className="w-full">
                        <thead>
                            <tr className="bg-tertiary text-left">
                                {activeTab === 'visitas' ? (
                                    <>
                                        <th className="p-4 text-xs uppercase font-bold text-muted">Data Programada</th>
                                        <th className="p-4 text-xs uppercase font-bold text-muted">Assistida</th>
                                        <th className="p-4 text-xs uppercase font-bold text-muted">Agente</th>
                                        <th className="p-4 text-xs uppercase font-bold text-muted">Execução</th>
                                        <th className="p-4 text-xs uppercase font-bold text-muted">Status</th>
                                    </>
                                ) : (
                                    <>
                                        <th className="p-4 text-xs uppercase font-bold text-muted">Criação</th>
                                        <th className="p-4 text-xs uppercase font-bold text-muted">Agente Responsável</th>
                                        <th className="p-4 text-xs uppercase font-bold text-muted">Duração</th>
                                        <th className="p-4 text-xs uppercase font-bold text-muted text-center">PBs</th>
                                        <th className="p-4 text-xs uppercase font-bold text-muted">Status</th>
                                    </>
                                )}
                            </tr>
                        </thead>
                        <tbody>
                            {isLoading ? (
                                <tr><td colSpan={5} className="p-10 text-center text-muted">Carregando histórico...</td></tr>
                            ) : (activeTab === 'visitas' ? filteredVisitas : filteredPatrulhas).length === 0 ? (
                                <tr><td colSpan={5} className="p-10 text-center text-muted">Nenhum registro encontrado.</td></tr>
                            ) : (
                                (activeTab === 'visitas' ? filteredVisitas : filteredPatrulhas).map((item: any) => (
                                    <tr key={item.id} className="border-top hover:bg-[rgba(0,0,0,0.01)] transition-colors">
                                        {activeTab === 'visitas' ? (
                                            <>
                                                <td className="p-4 text-sm font-medium">
                                                    {format(new Date(item.data_programada + 'T12:00:00'), 'dd/MM/yyyy')}
                                                </td>
                                                <td className="p-4 text-sm font-bold text-primary">
                                                    {item.assistida?.nome_completo}
                                                </td>
                                                <td className="p-4 text-sm">
                                                    {item.admin?.nome || 'Não designado'}
                                                </td>
                                                <td className="p-4 text-xs text-muted">
                                                    {item.iniciada_em ? (
                                                        <div>
                                                            <div className="flex items-center gap-1"><Clock size={10} /> {format(new Date(item.iniciada_em), 'HH:mm')} - {item.concluida_em ? format(new Date(item.concluida_em), 'HH:mm') : '...'}</div>
                                                        </div>
                                                    ) : 'Não iniciada'}
                                                </td>
                                                <td className="p-4">
                                                    <span className={`badge badge-sm ${item.status === 'concluida' ? 'badge-success' :
                                                        item.status === 'em_rota' ? 'badge-primary' : 'badge-secondary'
                                                        }`}>
                                                        {item.status.toUpperCase()}
                                                    </span>
                                                </td>
                                            </>
                                        ) : (
                                            <>
                                                <td className="p-4 text-sm font-medium">
                                                    {format(new Date(item.created_at), 'dd/MM/yy HH:mm')}
                                                </td>
                                                <td className="p-4 text-sm font-bold">
                                                    {item.admin?.nome || 'Agente'}
                                                </td>
                                                <td className="p-4 text-xs text-muted">
                                                    {item.iniciada_em && item.finalizada_em ? (
                                                        <div className="flex items-center gap-1">
                                                            <Clock size={10} /> {format(new Date(item.iniciada_em), 'HH:mm')} até {format(new Date(item.finalizada_em), 'HH:mm')}
                                                        </div>
                                                    ) : '-'}
                                                </td>
                                                <td className="p-4 text-center font-bold text-primary">
                                                    {item.assistidas_ids?.length || 0}
                                                </td>
                                                <td className="p-4">
                                                    <span className={`badge badge-sm ${item.status === 'finalizada' ? 'badge-success' : 'badge-primary'
                                                        }`}>
                                                        {item.status.toUpperCase()}
                                                    </span>
                                                </td>
                                            </>
                                        )}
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
