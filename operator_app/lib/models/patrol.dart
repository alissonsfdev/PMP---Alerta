enum PatrolStatus { pendente, ativa, finalizada }

enum PatrolFilaStatus { pendente, emAtendimento, visitada, cancelada }

class Patrol {
  final String id;
  final String adminId;
  final String cidadeId;
  final List<String> assistidasIds;
  final String modo;
  final PatrolStatus status;
  final DateTime? iniciadaEm;
  final DateTime? finalizadaEm;
  final int pausasCount;
  final int tempoPausadoMs;
  final String? encerradoPor;
  final String? tipoEncerramento;

  Patrol({
    required this.id,
    required this.adminId,
    required this.cidadeId,
    required this.assistidasIds,
    this.modo = 'assistidas',
    required this.status,
    this.iniciadaEm,
    this.finalizadaEm,
    this.pausasCount = 0,
    this.tempoPausadoMs = 0,
    this.encerradoPor,
    this.tipoEncerramento,
  });

  bool get isPostoMode => modo == 'postos_fixos';

  factory Patrol.fromJson(Map<String, dynamic> json) {
    return Patrol(
      id: json['id'] as String,
      adminId: json['admin_id'] as String,
      cidadeId: json['cidade_id'] as String,
      assistidasIds: (json['assistidas_ids'] as List<dynamic>?)
              ?.map((e) => e as String)
              .toList() ??
          [],
      modo: json['modo'] as String? ?? 'assistidas',
      status: _parseStatus(json['status'] as String?),
      iniciadaEm: json['iniciada_em'] != null
          ? DateTime.tryParse(json['iniciada_em'] as String)
          : null,
      finalizadaEm: json['finalizada_em'] != null
          ? DateTime.tryParse(json['finalizada_em'] as String)
          : null,
      pausasCount: json['pausas_count'] as int? ?? 0,
      tempoPausadoMs: json['tempo_pausado_ms'] as int? ?? 0,
      encerradoPor: json['encerrado_por'] as String?,
      tipoEncerramento: json['tipo_encerramento'] as String?,
    );
  }

  static PatrolStatus _parseStatus(String? s) {
    switch (s) {
      case 'ativa':
        return PatrolStatus.ativa;
      case 'finalizada':
        return PatrolStatus.finalizada;
      default:
        return PatrolStatus.pendente;
    }
  }

  bool get isActive => status == PatrolStatus.ativa;
}

class PatrolFilaItem {
  final String id;
  final String rotaId;
  final String? assistidaId;
  final String? postoId;
  final String adminId;
  final int ordem;
  final PatrolFilaStatus status;
  final DateTime? atualizadoEm;
  final String? nome;

  PatrolFilaItem({
    required this.id,
    required this.rotaId,
    this.assistidaId,
    this.postoId,
    required this.adminId,
    required this.ordem,
    required this.status,
    this.atualizadoEm,
    this.nome,
  });

  String get targetId => assistidaId ?? postoId ?? '';

  factory PatrolFilaItem.fromJson(Map<String, dynamic> json) {
    final assistida = json['assistida'] as Map<String, dynamic>?;
    final posto = json['posto'] as Map<String, dynamic>?;
    return PatrolFilaItem(
      id: json['id'] as String,
      rotaId: json['rota_id'] as String,
      assistidaId: json['assistida_id'] as String?,
      postoId: json['posto_id'] as String?,
      adminId: json['admin_id'] as String,
      ordem: json['ordem'] as int? ?? 0,
      status: _parseFilaStatus(json['status'] as String?),
      atualizadoEm: json['atualizado_em'] != null
          ? DateTime.tryParse(json['atualizado_em'] as String)
          : null,
      nome: assistida?['nome_completo'] as String? ?? posto?['nome'] as String?,
    );
  }

  static PatrolFilaStatus _parseFilaStatus(String? s) {
    switch (s) {
      case 'em_atendimento':
        return PatrolFilaStatus.emAtendimento;
      case 'visitada':
        return PatrolFilaStatus.visitada;
      case 'cancelada':
        return PatrolFilaStatus.cancelada;
      default:
        return PatrolFilaStatus.pendente;
    }
  }
}
