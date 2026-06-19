// ============================================================
// Patrulha Alerta — Tipos do Sistema
// ============================================================

export type UserRole = 'master' | 'coordenador' | 'admin' | 'operador' | 'assistida' | 'posto_fixo';

export interface Cidade {
  id: string;
  nome: string;
  estado: string;
  bloqueada: boolean;
  created_at: string;
}

export interface Usuario {
  id: string;
  nome: string;
  email: string;
  senha_hash?: string;
  tipo: UserRole;
  cidade_id: string | null;
  avatar_url?: string;
  fcm_token?: string;
  ativo: boolean;
  created_at: string;
  updated_at: string;
  cidade?: Cidade;
}

export interface Assistida {
  id: string;
  usuario_id: string;
  cidade_id: string;
  nome_completo: string;
  cpf: string;
  telefone: string;
  foto_url?: string;
  documento_oficial_url?: string;
  endereco: string;
  latitude_residencia: number;
  longitude_residencia: number;
  medida_inicio: string;
  medida_fim: string | null;
  medida_indeterminada: boolean;
  ativa: boolean;
  created_at: string;
  updated_at: string;
  // Computed
  medida_valida?: boolean;
  agressores?: Agressor[];
}

export interface Agressor {
  id: string;
  assistida_id: string;
  cidade_id: string;
  nome_completo?: string;
  cpf?: string;
  telefone?: string;
  endereco?: string;
  foto_url?: string;
  possui_medida_restritiva: boolean;
  distancia_minima_restricao_metros: number;
  nivel_risco: 'baixo' | 'medio' | 'alto' | 'critico';
  observacoes?: string;
  ativo: boolean;
  created_at: string;
  updated_at: string;
}

export type SOSStatus = 'ativo' | 'confirmado' | 'em_deslocamento' | 'no_local' | 'finalizado' | 'cancelado';

export interface AlertaSOS {
  id: string;
  assistida_id: string;
  cidade_id: string;
  latitude_inicial: number;
  longitude_inicial: number;
  fora_residencia: boolean;
  status: SOSStatus;
  admin_responsavel_id?: string;
  confirmado_em?: string;
  em_deslocamento_em?: string;
  chegou_local_em?: string;
  finalizado_em?: string;
  relatorio?: string;
  created_at: string;
  // Joined
  assistida?: Assistida;
  admin_responsavel?: Usuario;
}

export interface CheckinRonda {
  id: string;
  assistida_id: string;
  admin_id: string;
  cidade_id: string;
  data_hora: string;
  latitude: number;
  longitude: number;
  distancia_residencia: number;
  created_at: string;
  // Joined
  assistida?: Assistida;
}

export type GeofenceTipo = 'zona_agressor' | 'area_judicial' | 'zona_critica';

export interface Geofence {
  id: string;
  cidade_id: string;
  tipo: GeofenceTipo;
  latitude: number;
  longitude: number;
  raio_metros: number;
  ativo: boolean;
  criado_por: string;
  descricao?: string;
  created_at: string;
}

export type NotificacaoTipo = 'sos' | 'medida' | 'ronda' | 'sistema' | 'discreta';
export type NotificacaoPrioridade = 'baixa' | 'normal' | 'alta' | 'urgente';
export type NotificacaoStatus = 'pendente' | 'enviada' | 'entregue' | 'lida' | 'falha';

export interface NotificacaoPersonalizada {
  id: string;
  assistida_id?: string;
  cidade_id: string;
  titulo: string;
  mensagem: string;
  imagem_url?: string;
  tipo: NotificacaoTipo;
  prioridade: NotificacaoPrioridade;
  status: NotificacaoStatus;
  enviada_por: string;
  agendada_para?: string;
  enviada_em?: string;
  entregue_em?: string;
  lida_em?: string;
  created_at: string;
}

export interface RondaRoute {
  id: string;
  admin_id: string;
  cidade_id: string;
  assistidas_ids: string[];
  waypoints: { lat: number; lng: number; assistida_id: string }[];
  status: 'pendente' | 'ativa' | 'finalizada';
  iniciada_em?: string;
  finalizada_em?: string;
  created_at: string;
}

export interface DashboardStats {
  totalAssistidas: number;
  assistidasAtivas: number;
  medidasVencendo: number;
  sosAtivos: number;
  rondasHoje: number;
  checkinsHoje: number;
  assistidasPendentes: number;
  tempoMedioRonda: number;
}

export interface DashboardStatsMaster extends DashboardStats {
  totalCidades: number;
  rankingCidades: { cidade: Cidade; stats: DashboardStats }[];
  taxaCumprimentoRonda: number;
  tempoMedioRespostaSOS: number;
  reincidenciaAgressor: number;
}

// Audit Log
export type AuditAction =
  | 'login'
  | 'logout'
  | 'sos_criado'
  | 'sos_confirmado'
  | 'sos_finalizado'
  | 'assistida_criada'
  | 'assistida_editada'
  | 'assistida_desativada'
  | 'agressor_criado'
  | 'agressor_editado'
  | 'notificacao_enviada'
  | 'notificacao_escalada'
  | 'ronda_iniciada'
  | 'ronda_finalizada'
  | 'checkin_realizado'
  | 'visita_agendada'
  | 'visita_concluida'
  | 'usuario_criado'
  | 'usuario_editado'
  | 'config_alterada'
  | 'relatorio_gerado';

export interface AuditLog {
  id: string;
  usuario_id: string;
  cidade_id: string | null;
  acao: AuditAction;
  entidade_tipo: string;
  entidade_id: string | null;
  detalhes: Record<string, unknown> | null;
  ip_address: string | null;
  created_at: string;
  // Joined
  usuario?: { nome: string; tipo: string };
}

// Notification escalation
export type EscalationLevel = 'normal' | 'elevado' | 'critico' | 'emergencia';

export interface NotificacaoEscalada extends NotificacaoPersonalizada {
  nivel_escalacao: EscalationLevel;
  escalada_em?: string;
  escalada_para?: string;
  tempo_sem_resposta_min?: number;
}

// Auth
export interface AuthSession {
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
}

export interface UserProfile {
  id: string;
  email: string;
  nome: string;
  tipo: UserRole;
  cidade_id: string | null;
  cidade_nome?: string;
  avatar_url?: string;
}
