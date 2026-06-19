import { supabase } from '../lib/supabase';
import type { AuditAction } from '../types';

/**
 * Registra uma ação no log de auditoria.
 * Silencia erros se a tabela não existir (migration não aplicada).
 */
export async function logAuditAction(params: {
  acao: AuditAction;
  entidade_tipo: string;
  entidade_id?: string;
  detalhes?: Record<string, unknown>;
  cidade_id?: string;
  usuario_id?: string;
}) {
  try {
    const { error } = await supabase.from('audit_logs').insert([{
      usuario_id: params.usuario_id,
      cidade_id: params.cidade_id || null,
      acao: params.acao,
      entidade_tipo: params.entidade_tipo,
      entidade_id: params.entidade_id || null,
      detalhes: params.detalhes || null,
    }]);
    if (error) {
      // Silencia erros de tabela inexistente
      if (error.code === '42P01' || error.message?.includes('does not exist') || error.message?.includes('relation')) {
        return;
      }
      console.error('[Audit] Erro ao gravar log:', error);
    }
  } catch {
    // Auditoria nunca deve quebrar o fluxo principal
  }
}

/**
 * Verifica se a tabela audit_logs existe
 */
async function checkAuditTableExists(): Promise<boolean> {
  try {
    const { error } = await supabase.from('audit_logs').select('id').limit(1);
    if (error && (error.code === '42P01' || error.message?.includes('does not exist') || error.message?.includes('relation'))) {
      return false;
    }
    return !error;
  } catch {
    return false;
  }
}

/**
 * Busca logs de auditoria com filtros.
 * Se a tabela não existir, gera uma auditoria virtual das tabelas existentes.
 */
export async function fetchAuditLogs(opts: {
  cidadeId?: string | null;
  usuarioId?: string | null;
  acao?: AuditAction | null;
  dataInicio?: string | null;
  dataFim?: string | null;
  limit?: number;
  offset?: number;
}): Promise<{ data: any[]; count: number; isVirtual: boolean }> {
  // Tentar tabela real primeiro
  const tableExists = await checkAuditTableExists();

  if (tableExists) {
    let query = supabase
      .from('audit_logs')
      .select('*, usuario:usuario_id(nome, tipo)', { count: 'exact' })
      .order('created_at', { ascending: false });

    if (opts.cidadeId) query = query.eq('cidade_id', opts.cidadeId);
    if (opts.usuarioId) query = query.eq('usuario_id', opts.usuarioId);
    if (opts.acao) query = query.eq('acao', opts.acao);
    if (opts.dataInicio) query = query.gte('created_at', opts.dataInicio);
    if (opts.dataFim) query = query.lte('created_at', opts.dataFim);

    const limit = opts.limit || 50;
    const offset = opts.offset || 0;
    query = query.range(offset, offset + limit - 1);

    const { data, error, count } = await query;
    if (!error && data && data.length > 0) {
      return { data: data, count: count || 0, isVirtual: false };
    }
    // Se a tabela existe mas está vazia, cai no fallback virtual
  }

  // Fallback: auditoria virtual a partir das tabelas existentes
  const result = await fetchVirtualAuditLogs(opts);
  return { ...result, isVirtual: true };
}

/**
 * Gera logs de auditoria "virtuais" extraídos das tabelas existentes.
 */
async function fetchVirtualAuditLogs(opts: {
  cidadeId?: string | null;
  acao?: AuditAction | null;
  dataInicio?: string | null;
  dataFim?: string | null;
  limit?: number;
  offset?: number;
}): Promise<{ data: any[]; count: number }> {
  const addDateFilter = (query: any, dateField = 'created_at') => {
    if (opts.dataInicio) query = query.gte(dateField, opts.dataInicio);
    if (opts.dataFim) query = query.lte(dateField, opts.dataFim + 'T23:59:59');
    return query;
  };

  const addCidadeFilter = (query: any) => {
    if (opts.cidadeId) query = query.eq('cidade_id', opts.cidadeId);
    return query;
  };

  const virtualLogs: any[] = [];
  const acaoFilter = opts.acao;
  const shouldFetch = (acoes: AuditAction[]) => !acaoFilter || acoes.includes(acaoFilter);

  try {
    const promises: Promise<void>[] = [];

    // SOS
    if (shouldFetch(['sos_criado', 'sos_confirmado', 'sos_finalizado'])) {
      promises.push((async () => {
        const { data: sosData } = await addCidadeFilter(addDateFilter(
          supabase.from('alertas_sos')
            .select('id, status, created_at, confirmado_em, finalizado_em, assistida:assistida_id(nome_completo), admin_responsavel:admin_responsavel_id(nome)')
            .order('created_at', { ascending: false })
            .limit(100)
        ));
        (sosData || []).forEach((s: any) => {
          virtualLogs.push({
            id: `sos-c-${s.id}`, acao: 'sos_criado', entidade_tipo: 'alertas_sos',
            entidade_id: s.id, created_at: s.created_at,
            usuario: { nome: s.assistida?.nome_completo || 'Assistida', tipo: 'assistida' },
            detalhes: { status: s.status },
          });
          if (s.confirmado_em) {
            virtualLogs.push({
              id: `sos-f-${s.id}`, acao: 'sos_confirmado', entidade_tipo: 'alertas_sos',
              entidade_id: s.id, created_at: s.confirmado_em,
              usuario: { nome: s.admin_responsavel?.nome || 'Admin', tipo: 'admin' },
              detalhes: { status: s.status },
            });
          }
          if (s.finalizado_em) {
            virtualLogs.push({
              id: `sos-d-${s.id}`, acao: 'sos_finalizado', entidade_tipo: 'alertas_sos',
              entidade_id: s.id, created_at: s.finalizado_em,
              usuario: { nome: s.admin_responsavel?.nome || 'Admin', tipo: 'admin' },
              detalhes: { status: s.status },
            });
          }
        });
      })());
    }

    // Check-ins
    if (shouldFetch(['checkin_realizado'])) {
      promises.push((async () => {
        const { data: checkinsData } = await addCidadeFilter(addDateFilter(
          supabase.from('checkins_ronda')
            .select('id, created_at, assistida:assistida_id(nome_completo), admin:admin_id(nome)')
            .order('created_at', { ascending: false })
            .limit(100)
        ));
        (checkinsData || []).forEach((c: any) => {
          virtualLogs.push({
            id: `ci-${c.id}`, acao: 'checkin_realizado', entidade_tipo: 'checkins_ronda',
            entidade_id: c.id, created_at: c.created_at,
            usuario: { nome: c.admin?.nome || 'Admin', tipo: 'admin' },
            detalhes: { assistida: c.assistida?.nome_completo },
          });
        });
      })());
    }

    // Notificações
    if (shouldFetch(['notificacao_enviada'])) {
      promises.push((async () => {
        const { data: notifsData } = await addCidadeFilter(addDateFilter(
          supabase.from('notificacoes_personalizadas')
            .select('id, titulo, tipo, prioridade, status, created_at')
            .order('created_at', { ascending: false })
            .limit(100)
        ));
        (notifsData || []).forEach((n: any) => {
          virtualLogs.push({
            id: `notif-${n.id}`, acao: 'notificacao_enviada', entidade_tipo: 'notificacoes',
            entidade_id: n.id, created_at: n.created_at,
            usuario: { nome: 'Admin', tipo: 'admin' },
            detalhes: { titulo: n.titulo, tipo: n.tipo, prioridade: n.prioridade },
          });
        });
      })());
    }

    // Rondas
    if (shouldFetch(['ronda_iniciada', 'ronda_finalizada'])) {
      promises.push((async () => {
        const { data: rondasData } = await addCidadeFilter(addDateFilter(
          supabase.from('rotas_ronda')
            .select('id, status, iniciada_em, finalizada_em, created_at, admin:admin_id(nome)')
            .order('created_at', { ascending: false })
            .limit(100)
        ));
        (rondasData || []).forEach((r: any) => {
          if (r.iniciada_em) {
            virtualLogs.push({
              id: `ronda-s-${r.id}`, acao: 'ronda_iniciada', entidade_tipo: 'rotas_ronda',
              entidade_id: r.id, created_at: r.iniciada_em,
              usuario: { nome: r.admin?.nome || 'Admin', tipo: 'admin' },
              detalhes: { status: r.status },
            });
          }
          if (r.finalizada_em) {
            virtualLogs.push({
              id: `ronda-e-${r.id}`, acao: 'ronda_finalizada', entidade_tipo: 'rotas_ronda',
              entidade_id: r.id, created_at: r.finalizada_em,
              usuario: { nome: r.admin?.nome || 'Admin', tipo: 'admin' },
              detalhes: { status: r.status },
            });
          }
        });
      })());
    }

    // Assistidas
    if (shouldFetch(['assistida_criada'])) {
      promises.push((async () => {
        const { data: assistidasData } = await addCidadeFilter(addDateFilter(
          supabase.from('assistidas')
            .select('id, nome_completo, created_at, ativa')
            .order('created_at', { ascending: false })
            .limit(100)
        ));
        (assistidasData || []).forEach((a: any) => {
          virtualLogs.push({
            id: `assist-${a.id}`, acao: 'assistida_criada', entidade_tipo: 'assistidas',
            entidade_id: a.id, created_at: a.created_at,
            usuario: { nome: 'Admin', tipo: 'admin' },
            detalhes: { nome: a.nome_completo, ativa: a.ativa },
          });
        });
      })());
    }

    // Agressores
    if (shouldFetch(['agressor_criado'])) {
      promises.push((async () => {
        const { data: agressoresData } = await addCidadeFilter(addDateFilter(
          supabase.from('agressores')
            .select('id, nome_completo, nivel_risco, created_at')
            .order('created_at', { ascending: false })
            .limit(100)
        ));
        (agressoresData || []).forEach((a: any) => {
          virtualLogs.push({
            id: `agr-${a.id}`, acao: 'agressor_criado', entidade_tipo: 'agressores',
            entidade_id: a.id, created_at: a.created_at,
            usuario: { nome: 'Admin', tipo: 'admin' },
            detalhes: { nome: a.nome_completo, risco: a.nivel_risco },
          });
        });
      })());
    }

    await Promise.allSettled(promises);

  } catch (err) {
    console.error('[Audit Virtual] Erro ao gerar logs:', err);
  }

  // Ordenar por data decrescente
  virtualLogs.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());

  // Filtrar por ação se necessário
  const filtered = acaoFilter
    ? virtualLogs.filter(l => l.acao === acaoFilter)
    : virtualLogs;

  const limit = opts.limit || 50;
  const offset = opts.offset || 0;

  return {
    data: filtered.slice(offset, offset + limit),
    count: filtered.length,
  };
}

/**
 * Labels legíveis para cada ação de auditoria
 */
export const auditActionLabels: Record<AuditAction, string> = {
  login: 'Login',
  logout: 'Logout',
  sos_criado: 'SOS Criado',
  sos_confirmado: 'SOS Confirmado',
  sos_finalizado: 'SOS Finalizado',
  assistida_criada: 'Assistida Cadastrada',
  assistida_editada: 'Assistida Editada',
  assistida_desativada: 'Assistida Desativada',
  agressor_criado: 'Agressor Cadastrado',
  agressor_editado: 'Agressor Editado',
  notificacao_enviada: 'Notificação Enviada',
  notificacao_escalada: 'Notificação Escalada',
  ronda_iniciada: 'Ronda Iniciada',
  ronda_finalizada: 'Ronda Finalizada',
  checkin_realizado: 'Check-in Realizado',
  visita_agendada: 'Visita Agendada',
  visita_concluida: 'Visita Concluída',
  usuario_criado: 'Usuário Criado',
  usuario_editado: 'Usuário Editado',
  config_alterada: 'Configuração Alterada',
  relatorio_gerado: 'Relatório Gerado',
};

/**
 * Cores para cada ação
 */
export const auditActionColors: Record<string, string> = {
  login: 'blue',
  logout: 'neutral',
  sos_criado: 'red',
  sos_confirmado: 'yellow',
  sos_finalizado: 'green',
  assistida_criada: 'blue',
  assistida_editada: 'yellow',
  assistida_desativada: 'red',
  agressor_criado: 'red',
  agressor_editado: 'yellow',
  notificacao_enviada: 'blue',
  notificacao_escalada: 'red',
  ronda_iniciada: 'green',
  ronda_finalizada: 'green',
  checkin_realizado: 'green',
  visita_agendada: 'blue',
  visita_concluida: 'green',
  usuario_criado: 'blue',
  usuario_editado: 'yellow',
  config_alterada: 'yellow',
  relatorio_gerado: 'blue',
};
