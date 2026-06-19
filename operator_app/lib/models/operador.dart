class Operador {
  final String id;
  final String nome;
  final double latitude;
  final double longitude;
  final double? direcao;
  final double? velocidade;
  final bool isPatrolling;
  final String? status; // disponivel, em_patrulha, em_sos, pausado
  final DateTime? lastUpdate;

  // Patrol progress
  final int? patrolCycle;
  final int? patrolVisited;
  final int? patrolTotal;
  final String? patrolAssistidaAtualId;

  Operador({
    required this.id,
    required this.nome,
    required this.latitude,
    required this.longitude,
    this.direcao,
    this.velocidade,
    this.isPatrolling = false,
    this.status,
    this.lastUpdate,
    this.patrolCycle,
    this.patrolVisited,
    this.patrolTotal,
    this.patrolAssistidaAtualId,
  });

  factory Operador.fromAdminLocation(Map<String, dynamic> json) {
    return Operador(
      id: json['admin_id'] as String,
      nome: json['nome'] as String? ?? '',
      latitude: (json['latitude'] as num?)?.toDouble() ?? 0,
      longitude: (json['longitude'] as num?)?.toDouble() ?? 0,
      direcao: (json['direcao'] as num?)?.toDouble(),
      velocidade: (json['velocidade'] as num?)?.toDouble(),
      isPatrolling: json['is_patrolling'] as bool? ?? false,
      status: json['status'] as String?,
      lastUpdate: json['last_updated_at'] != null
          ? DateTime.tryParse(json['last_updated_at'] as String)
          : null,
      patrolCycle: json['patrol_cycle'] as int?,
      patrolVisited: json['patrol_visited'] as int?,
      patrolTotal: json['patrol_total'] as int?,
      patrolAssistidaAtualId: json['patrol_assistida_atual_id'] as String?,
    );
  }

  factory Operador.fromViaturaPosition(Map<String, dynamic> json) {
    return Operador(
      id: json['admin_id'] as String,
      nome: '',
      latitude: (json['latitude'] as num?)?.toDouble() ?? 0,
      longitude: (json['longitude'] as num?)?.toDouble() ?? 0,
      direcao: (json['direcao_graus'] as num?)?.toDouble(),
      velocidade: (json['velocidade_kmh'] as num?)?.toDouble(),
      isPatrolling: json['status'] == 'em_patrulha',
      status: json['status'] as String?,
      lastUpdate: json['ultima_atualizacao'] != null
          ? DateTime.tryParse(json['ultima_atualizacao'] as String)
          : null,
    );
  }

  bool get isStale {
    if (lastUpdate == null) return true;
    return DateTime.now().difference(lastUpdate!).inSeconds > 120;
  }
}
