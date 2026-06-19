import { supabase } from '../lib/supabase';
import type { EscalationLevel, NotificacaoPrioridade } from '../types';
import { logAuditAction } from './auditService';
import { triggerPushDispatch } from './pushNotificationService';

/**
 * Regras de escalação baseadas na prioridade e tempo sem resposta
 */
interface EscalationRule {
  prioridade: NotificacaoPrioridade;
  tempoMinutos: number;
  novoNivel: EscalationLevel;
  notificarPerfis: string[];
  acaoLabel: string;
}

export const escalationRules: EscalationRule[] = [
  // Urgente: escala em 5 min para coordenador, 15 min para master
  { prioridade: 'urgente', tempoMinutos: 5, novoNivel: 'critico', notificarPerfis: ['coordenador'], acaoLabel: 'Escalado para Coordenador' },
  { prioridade: 'urgente', tempoMinutos: 15, novoNivel: 'emergencia', notificarPerfis: ['master'], acaoLabel: 'Escalado para Master (EMERGÊNCIA)' },
  // Alta: escala em 15 min para coordenador, 30 min para master
  { prioridade: 'alta', tempoMinutos: 15, novoNivel: 'elevado', notificarPerfis: ['coordenador'], acaoLabel: 'Escalado para Coordenador' },
  { prioridade: 'alta', tempoMinutos: 30, novoNivel: 'critico', notificarPerfis: ['master'], acaoLabel: 'Escalado para Master' },
  // Normal: escala em 60 min para coordenador
  { prioridade: 'normal', tempoMinutos: 60, novoNivel: 'elevado', notificarPerfis: ['coordenador'], acaoLabel: 'Escalado para Coordenador' },
];

/**
 * Labels e cores para os níveis de escalação
 */
export const escalationLevelConfig: Record<EscalationLevel, { label: string; color: string; badge: string }> = {
  normal: { label: 'Normal', color: '#339af0', badge: 'badge-info' },
  elevado: { label: 'Elevado', color: '#fd7e14', badge: 'badge-warning' },
  critico: { label: 'Crítico', color: '#fa5252', badge: 'badge-danger' },
  emergencia: { label: 'EMERGÊNCIA', color: '#e03131', badge: 'badge-danger' },
};

/**
 * Labels e cores para prioridade
 */
export const priorityConfig: Record<NotificacaoPrioridade, { label: string; color: string; badge: string; icon: string }> = {
  baixa: { label: 'Baixa', color: '#868e96', badge: 'badge-neutral', icon: '○' },
  normal: { label: 'Normal', color: '#339af0', badge: 'badge-info', icon: '●' },
  alta: { label: 'Alta', color: '#fd7e14', badge: 'badge-warning', icon: '▲' },
  urgente: { label: 'Urgente', color: '#e03131', badge: 'badge-danger', icon: '◆' },
};

/**
 * Verifica notificações pendentes e aplica escalação conforme regras.
 * Usa cache local para evitar re-escalação repetida.
 */
const _escalatedCache = new Map<string, number>(); // key -> timestamp
const ESCALATION_COOLDOWN_MS = 10 * 60 * 1000; // 10 min entre re-escalações do mesmo nível

export async function checkAndEscalateNotifications(cidadeId?: string) {
  try {
    let query = supabase
      .from('notificacoes_personalizadas')
      .select('id, titulo, mensagem, tipo, prioridade, status, cidade_id, assistida_id, enviada_por, created_at')
      .in('status', ['pendente', 'enviada'])
      .in('prioridade', ['normal', 'alta', 'urgente']);

    if (cidadeId) query = query.eq('cidade_id', cidadeId);

    const { data: pendingNotifications, error } = await query;
    if (error || !pendingNotifications) return;

    const now = Date.now();
    let escalated = false;

    // Limpar cache antigo (>1h)
    for (const [key, ts] of _escalatedCache) {
      if (now - ts > 3600_000) _escalatedCache.delete(key);
    }

    for (const notif of pendingNotifications) {
      const elapsed = (now - new Date(notif.created_at).getTime()) / 60000; // minutos

      // Encontrar a regra de escalação aplicável (a mais alta)
      const applicableRules = escalationRules
        .filter(r => r.prioridade === notif.prioridade && elapsed >= r.tempoMinutos)
        .sort((a, b) => b.tempoMinutos - a.tempoMinutos);

      if (applicableRules.length === 0) continue;

      const rule = applicableRules[0];

      // Cache key estável: notificação + nível (NÃO inclui elapsed)
      const cacheKey = `${notif.id}:${rule.novoNivel}`;
      const lastEscalated = _escalatedCache.get(cacheKey);
      if (lastEscalated && (now - lastEscalated) < ESCALATION_COOLDOWN_MS) {
        continue; // Já escalou recentemente para este nível
      }

      // Idempotency key estável — mesmo nível = mesma key (ignora duplicata no DB)
      const idempotencyKey = `escalation:${notif.id}:${rule.novoNivel}`;

      // Enviar push de escalação
      const { error: queueError } = await supabase.rpc('queue_push_notification', {
        p_event_type: 'notificacao_escalada',
        p_titulo: `⚠️ ESCALAÇÃO: ${notif.titulo}`,
        p_mensagem: `${rule.acaoLabel} — ${notif.mensagem}`,
        p_cidade_id: notif.cidade_id,
        p_assistida_id: notif.assistida_id,
        p_recipient_profiles: rule.notificarPerfis,
        p_recipient_user_ids: null,
        p_deep_link: '/notificacoes',
        p_payload: {
          tipo: 'escalacao',
          nivel: rule.novoNivel,
          notificacao_original_id: notif.id,
          prioridade_original: notif.prioridade,
        },
        p_prioridade: 'urgente',
        p_scheduled_for: new Date().toISOString(),
        p_idempotency_key: idempotencyKey,
      });

      // Se erro de unicidade (23505), significa que já foi escalado — OK
      if (queueError && !queueError.message?.includes('duplicate') && !queueError.message?.includes('23505')) {
        console.error('[Escalation] Erro ao enfileirar:', queueError);
        continue;
      }

      _escalatedCache.set(cacheKey, now);
      escalated = true;

      // Log audit
      logAuditAction({
        acao: 'notificacao_escalada',
        entidade_tipo: 'notificacao',
        entidade_id: notif.id,
        detalhes: {
          nivel: rule.novoNivel,
          tempo_minutos: Math.round(elapsed),
          perfis_notificados: rule.notificarPerfis,
        },
        cidade_id: notif.cidade_id,
        usuario_id: notif.enviada_por,
      });
    }

    // Só dispara push se houve nova escalação
    if (escalated) {
      triggerPushDispatch();
    }
  } catch (err) {
    console.error('[Escalation] Erro:', err);
  }
}

/**
 * Retorna o nível de escalação atual de uma notificação
 */
export function getEscalationLevel(
  prioridade: NotificacaoPrioridade,
  status: string,
  createdAt: string,
): EscalationLevel {
  if (status === 'lida' || status === 'entregue') return 'normal';

  const elapsed = (Date.now() - new Date(createdAt).getTime()) / 60000;

  const applicableRules = escalationRules
    .filter(r => r.prioridade === prioridade && elapsed >= r.tempoMinutos)
    .sort((a, b) => b.tempoMinutos - a.tempoMinutos);

  return applicableRules.length > 0 ? applicableRules[0].novoNivel : 'normal';
}
