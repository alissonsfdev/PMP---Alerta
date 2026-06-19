import { supabase } from '../lib/supabase';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { format } from 'date-fns';
import { ptBR } from 'date-fns/locale';
import { logAuditAction } from './auditService';

// ─── Tipos de relatório ───
export type ReportType =
  | 'assistidas'
  | 'sos'
  | 'checkins'
  | 'rondas'
  | 'notificacoes'
  | 'agressores'
  | 'auditoria';

export interface ReportFilters {
  type: ReportType;
  cidadeId?: string | null;
  dataInicio?: string;
  dataFim?: string;
  formato: 'pdf' | 'csv';
}

// ─── Buscar dados para relatório ───
async function fetchReportData(filters: ReportFilters) {
  const { type, cidadeId, dataInicio, dataFim } = filters;

  const addFilters = (query: any) => {
    if (cidadeId) query = query.eq('cidade_id', cidadeId);
    if (dataInicio) query = query.gte('created_at', dataInicio);
    if (dataFim) query = query.lte('created_at', dataFim + 'T23:59:59');
    return query;
  };

  switch (type) {
    case 'assistidas': {
      const { data } = await addFilters(
        supabase.from('assistidas').select('nome_completo, cpf, telefone, endereco, ativa, medida_inicio, medida_fim, medida_indeterminada, created_at')
      ).order('nome_completo');
      return data || [];
    }
    case 'sos': {
      const { data } = await addFilters(
        supabase.from('alertas_sos').select('id, status, fora_residencia, created_at, confirmado_em, finalizado_em, assistida:assistida_id(nome_completo)')
      ).order('created_at', { ascending: false });
      return data || [];
    }
    case 'checkins': {
      const { data } = await addFilters(
        supabase.from('checkins_ronda').select('data_hora, distancia_residencia, created_at, assistida:assistida_id(nome_completo), admin:admin_id(nome)')
      ).order('created_at', { ascending: false }).limit(500);
      return data || [];
    }
    case 'rondas': {
      const { data } = await addFilters(
        supabase.from('rotas_ronda').select('status, assistidas_ids, iniciada_em, finalizada_em, created_at, admin:admin_id(nome)')
      ).order('created_at', { ascending: false }).limit(200);
      return data || [];
    }
    case 'notificacoes': {
      const { data } = await addFilters(
        supabase.from('notificacoes_personalizadas').select('titulo, mensagem, tipo, prioridade, status, enviada_em, created_at')
      ).order('created_at', { ascending: false }).limit(500);
      return data || [];
    }
    case 'agressores': {
      const { data } = await addFilters(
        supabase.from('agressores').select('nome_completo, cpf, nivel_risco, possui_medida_restritiva, distancia_minima_restricao_metros, ativo, created_at, assistida:assistida_id(nome_completo)')
      ).order('created_at', { ascending: false });
      return data || [];
    }
    case 'auditoria': {
      try {
        const { data } = await addFilters(
          supabase.from('audit_logs').select('acao, entidade_tipo, entidade_id, detalhes, created_at, usuario:usuario_id(nome)')
        ).order('created_at', { ascending: false }).limit(500);
        return data || [];
      } catch {
        // Tabela pode não existir — retornar vazio
        return [];
      }
    }
    default:
      return [];
  }
}

// ─── Configuração de colunas por tipo ───
const reportConfigs: Record<ReportType, { title: string; columns: string[]; headers: string[] }> = {
  assistidas: {
    title: 'Relatório de Assistidas',
    columns: ['nome_completo', 'cpf', 'telefone', 'endereco', 'ativa', 'medida_inicio', 'medida_fim', 'created_at'],
    headers: ['Nome', 'CPF', 'Telefone', 'Endereço', 'Ativa', 'Início Medida', 'Fim Medida', 'Cadastro'],
  },
  sos: {
    title: 'Relatório de Alertas SOS',
    columns: ['assistida_nome', 'status', 'fora_residencia', 'created_at', 'confirmado_em', 'finalizado_em', 'tempo_resposta'],
    headers: ['Assistida', 'Status', 'Fora Resid.', 'Criado', 'Confirmado', 'Finalizado', 'Tempo Resp.'],
  },
  checkins: {
    title: 'Relatório de Check-ins',
    columns: ['assistida_nome', 'admin_nome', 'data_hora', 'distancia_residencia'],
    headers: ['Assistida', 'Responsável', 'Data/Hora', 'Distância (m)'],
  },
  rondas: {
    title: 'Relatório de Rondas',
    columns: ['admin_nome', 'status', 'qtd_assistidas', 'iniciada_em', 'finalizada_em', 'duracao'],
    headers: ['Responsável', 'Status', 'Qtd Assistidas', 'Início', 'Fim', 'Duração'],
  },
  notificacoes: {
    title: 'Relatório de Notificações',
    columns: ['titulo', 'tipo', 'prioridade', 'status', 'enviada_em'],
    headers: ['Título', 'Tipo', 'Prioridade', 'Status', 'Enviada em'],
  },
  agressores: {
    title: 'Relatório de Agressores',
    columns: ['nome_completo', 'cpf', 'nivel_risco', 'possui_medida', 'distancia_minima', 'assistida_nome', 'ativo'],
    headers: ['Nome', 'CPF', 'Risco', 'Medida Restritiva', 'Dist. Mín. (m)', 'Assistida', 'Ativo'],
  },
  auditoria: {
    title: 'Relatório de Auditoria',
    columns: ['usuario_nome', 'acao', 'entidade_tipo', 'entidade_id', 'created_at'],
    headers: ['Usuário', 'Ação', 'Entidade', 'ID Entidade', 'Data'],
  },
};

// ─── Formatadores ───
function fmtDate(val: string | null | undefined): string {
  if (!val) return '—';
  try {
    return format(new Date(val), 'dd/MM/yyyy HH:mm', { locale: ptBR });
  } catch {
    return val;
  }
}

function fmtDateShort(val: string | null | undefined): string {
  if (!val) return '—';
  try {
    return format(new Date(val), 'dd/MM/yyyy', { locale: ptBR });
  } catch {
    return val;
  }
}

function calcTimeDiff(start: string | null, end: string | null): string {
  if (!start || !end) return '—';
  const diff = new Date(end).getTime() - new Date(start).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 60) return `${mins}min`;
  return `${Math.floor(mins / 60)}h ${mins % 60}min`;
}

// ─── Transformar dados em linhas ───
function transformRows(type: ReportType, rawData: any[]): string[][] {
  switch (type) {
    case 'assistidas':
      return rawData.map(r => [
        r.nome_completo || '',
        r.cpf || '',
        r.telefone || '',
        (r.endereco || '').substring(0, 30),
        r.ativa ? 'Sim' : 'Não',
        fmtDateShort(r.medida_inicio),
        r.medida_indeterminada ? 'Indeterminda' : fmtDateShort(r.medida_fim),
        fmtDateShort(r.created_at),
      ]);
    case 'sos':
      return rawData.map(r => [
        r.assistida?.nome_completo || '—',
        (r.status || '').toUpperCase(),
        r.fora_residencia ? 'Sim' : 'Não',
        fmtDate(r.created_at),
        fmtDate(r.confirmado_em),
        fmtDate(r.finalizado_em),
        calcTimeDiff(r.created_at, r.confirmado_em),
      ]);
    case 'checkins':
      return rawData.map(r => [
        r.assistida?.nome_completo || '—',
        r.admin?.nome || '—',
        fmtDate(r.data_hora),
        Math.round(r.distancia_residencia || 0).toString(),
      ]);
    case 'rondas':
      return rawData.map(r => [
        r.admin?.nome || '—',
        (r.status || '').toUpperCase(),
        (r.assistidas_ids?.length || 0).toString(),
        fmtDate(r.iniciada_em),
        fmtDate(r.finalizada_em),
        calcTimeDiff(r.iniciada_em, r.finalizada_em),
      ]);
    case 'notificacoes':
      return rawData.map(r => [
        (r.titulo || '').substring(0, 40),
        (r.tipo || '').toUpperCase(),
        (r.prioridade || '').toUpperCase(),
        (r.status || '').toUpperCase(),
        fmtDate(r.enviada_em),
      ]);
    case 'agressores':
      return rawData.map(r => [
        r.nome_completo || '—',
        r.cpf || '—',
        (r.nivel_risco || '').toUpperCase(),
        r.possui_medida_restritiva ? 'Sim' : 'Não',
        (r.distancia_minima_restricao_metros || 0).toString(),
        r.assistida?.nome_completo || '—',
        r.ativo ? 'Sim' : 'Não',
      ]);
    case 'auditoria':
      return rawData.map(r => [
        r.usuario?.nome || '—',
        r.acao || '',
        r.entidade_tipo || '',
        (r.entidade_id || '').substring(0, 8),
        fmtDate(r.created_at),
      ]);
    default:
      return [];
  }
}

// ─── Gerar PDF ───
function generatePDF(type: ReportType, rows: string[][], filters: ReportFilters) {
  const config = reportConfigs[type];
  const doc = new jsPDF({ orientation: rows[0]?.length > 5 ? 'landscape' : 'portrait' });

  // Header
  doc.setFontSize(18);
  doc.setFont('helvetica', 'bold');
  doc.text(config.title, 14, 22);

  doc.setFontSize(10);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(100);
  const periodoText = filters.dataInicio || filters.dataFim
    ? `Período: ${filters.dataInicio ? fmtDateShort(filters.dataInicio) : 'Início'} até ${filters.dataFim ? fmtDateShort(filters.dataFim) : 'Hoje'}`
    : 'Período: Todos os registros';
  doc.text(periodoText, 14, 30);
  doc.text(`Gerado em: ${fmtDate(new Date().toISOString())}`, 14, 36);
  doc.text(`Total de registros: ${rows.length}`, 14, 42);

  doc.setTextColor(0);

  // Table
  autoTable(doc, {
    startY: 48,
    head: [config.headers],
    body: rows,
    styles: {
      fontSize: 7,
      cellPadding: 2,
    },
    headStyles: {
      fillColor: [92, 124, 250],
      textColor: 255,
      fontStyle: 'bold',
    },
    alternateRowStyles: {
      fillColor: [245, 247, 250],
    },
    margin: { left: 14, right: 14 },
  });

  // Footer
  const pageCount = doc.getNumberOfPages();
  for (let i = 1; i <= pageCount; i++) {
    doc.setPage(i);
    doc.setFontSize(8);
    doc.setTextColor(150);
    doc.text(
      `Patrulha Alerta — ${config.title} — Página ${i}/${pageCount}`,
      14,
      doc.internal.pageSize.height - 10
    );
  }

  const fileName = `${type}_${format(new Date(), 'yyyy-MM-dd_HHmm')}.pdf`;
  doc.save(fileName);
  return fileName;
}

// ─── Gerar CSV ───
function generateCSV(type: ReportType, rows: string[][]) {
  const config = reportConfigs[type];
  const BOM = '\uFEFF'; // UTF-8 BOM for Excel compatibility
  const header = config.headers.join(';');
  const body = rows.map(r => r.map(cell => `"${(cell || '').replace(/"/g, '""')}"`).join(';')).join('\n');
  const csv = BOM + header + '\n' + body;

  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${type}_${format(new Date(), 'yyyy-MM-dd_HHmm')}.csv`;
  a.click();
  URL.revokeObjectURL(url);
  return a.download;
}

// ─── Gerar relatório ───
export async function generateReport(
  filters: ReportFilters,
  userId?: string,
  cidadeId?: string,
): Promise<{ fileName: string; rows: number }> {
  const rawData = await fetchReportData(filters);
  const rows = transformRows(filters.type, rawData);

  let fileName: string;
  if (filters.formato === 'pdf') {
    fileName = generatePDF(filters.type, rows, filters);
  } else {
    fileName = generateCSV(filters.type, rows);
  }

  // Log audit
  if (userId) {
    logAuditAction({
      acao: 'relatorio_gerado',
      entidade_tipo: 'relatorio',
      detalhes: { tipo: filters.type, formato: filters.formato, registros: rows.length },
      cidade_id: cidadeId,
      usuario_id: userId,
    });
  }

  return { fileName, rows: rows.length };
}

export { reportConfigs };
