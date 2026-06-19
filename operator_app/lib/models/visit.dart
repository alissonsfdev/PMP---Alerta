enum VisitStatus {
  pendente,
  emRota,
  aguardandoAvaliacao,
  concluida,
  cancelada,
}

class Visit {
  final String id;
  final String assistidaId;
  final String adminId;
  final String cidadeId;
  final DateTime dataProgramada;
  final String? horaProgramada;
  final VisitStatus status;
  final String? observacao;
  final DateTime? iniciadaEm;
  final DateTime? concluidaEm;
  final DateTime createdAt;

  // Joined
  final String? assistidaNome;
  final String? adminNome;

  Visit({
    required this.id,
    required this.assistidaId,
    required this.adminId,
    required this.cidadeId,
    required this.dataProgramada,
    this.horaProgramada,
    required this.status,
    this.observacao,
    this.iniciadaEm,
    this.concluidaEm,
    required this.createdAt,
    this.assistidaNome,
    this.adminNome,
  });

  factory Visit.fromJson(Map<String, dynamic> json) {
    return Visit(
      id: json['id'] as String,
      assistidaId: json['assistida_id'] as String,
      adminId: json['admin_id'] as String,
      cidadeId: json['cidade_id'] as String,
      dataProgramada:
          DateTime.tryParse(json['data_programada'] as String? ?? '') ??
              DateTime.now(),
      horaProgramada: json['hora_programada'] as String?,
      status: _parseStatus(json['status'] as String?),
      observacao: json['observacao'] as String?,
      iniciadaEm: json['iniciada_em'] != null
          ? DateTime.tryParse(json['iniciada_em'] as String)
          : null,
      concluidaEm: json['concluida_em'] != null
          ? DateTime.tryParse(json['concluida_em'] as String)
          : null,
      createdAt: DateTime.tryParse(json['created_at'] as String? ?? '') ??
          DateTime.now(),
      assistidaNome: _extractName(json, 'assistida', 'nome_completo'),
      adminNome: _extractName(json, 'admin', 'nome'),
    );
  }

  static String? _extractName(
      Map<String, dynamic> json, String key, String field) {
    final obj = json[key];
    if (obj is Map<String, dynamic>) {
      return obj[field] as String?;
    }
    return null;
  }

  static VisitStatus _parseStatus(String? s) {
    switch (s) {
      case 'em_rota':
        return VisitStatus.emRota;
      case 'aguardando_avaliacao':
        return VisitStatus.aguardandoAvaliacao;
      case 'concluida':
        return VisitStatus.concluida;
      case 'cancelada':
        return VisitStatus.cancelada;
      default:
        return VisitStatus.pendente;
    }
  }
}
